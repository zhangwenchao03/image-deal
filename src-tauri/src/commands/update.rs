use std::cmp::Ordering;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use native_tls::TlsConnector;
use serde::Deserialize;
use tauri::{AppHandle, Emitter};
use tauri_plugin_opener::OpenerExt;
use uuid::Uuid;

use crate::models::{
    events, UpdateCheckResult, UpdateDownloadProgressEvent, UpdateDownloadResult,
    UpdateInstallResult,
};

const GITHUB_LATEST_RELEASE_URL: &str =
    "https://api.github.com/repos/zhangwenchao03/image-deal/releases/latest";
const PROGRESS_EMIT_BYTE_INTERVAL: u64 = 64 * 1024;
const PROGRESS_EMIT_TIME_INTERVAL: Duration = Duration::from_millis(100);

#[derive(Debug, Clone, Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    body: Option<String>,
    html_url: String,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub(crate) struct GithubAsset {
    pub name: String,
    pub browser_download_url: String,
    pub size: u64,
}

/// Strip leading `v` or `V` prefix and whitespace from a release tag/version string.
pub fn normalize_version_str(raw: &str) -> String {
    raw.trim()
        .trim_start_matches(['v', 'V'])
        .trim()
        .to_string()
}

#[derive(Debug, PartialEq, Eq)]
struct ParsedVersion {
    core: Vec<u64>,
    prerelease: Option<Vec<String>>,
}

fn parse_version(raw: &str) -> Option<ParsedVersion> {
    let cleaned = normalize_version_str(raw);
    if cleaned.is_empty() {
        return None;
    }

    // Ignore optional SemVer build metadata (`+...`)
    let without_build = cleaned.split('+').next().unwrap_or(&cleaned);

    let (core_str, pre_str) = match without_build.split_once('-') {
        Some((c, p)) if !p.is_empty() => (c, Some(p)),
        _ => (without_build, None),
    };

    let mut core = Vec::new();
    for part in core_str.split('.') {
        let num = part.parse::<u64>().ok()?;
        core.push(num);
    }
    if core.is_empty() {
        return None;
    }
    while core.len() < 3 {
        core.push(0);
    }

    let prerelease = pre_str.map(|p| p.split('.').map(|s| s.to_string()).collect());
    Some(ParsedVersion { core, prerelease })
}

fn compare_prerelease(a: &[String], b: &[String]) -> Ordering {
    for (left, right) in a.iter().zip(b.iter()) {
        let ord = match (left.parse::<u64>(), right.parse::<u64>()) {
            (Ok(ln), Ok(rn)) => ln.cmp(&rn),
            // Per SemVer 2.0: numeric identifiers always have lower precedence than non-numeric.
            (Ok(_), Err(_)) => Ordering::Less,
            (Err(_), Ok(_)) => Ordering::Greater,
            (Err(_), Err(_)) => left.cmp(right),
        };
        if ord != Ordering::Equal {
            return ord;
        }
    }
    a.len().cmp(&b.len())
}

fn compare_versions(a: &ParsedVersion, b: &ParsedVersion) -> Ordering {
    let max_len = a.core.len().max(b.core.len());
    for i in 0..max_len {
        let av = *a.core.get(i).unwrap_or(&0);
        let bv = *b.core.get(i).unwrap_or(&0);
        let ord = av.cmp(&bv);
        if ord != Ordering::Equal {
            return ord;
        }
    }

    match (&a.prerelease, &b.prerelease) {
        (None, None) => Ordering::Equal,
        // Stable release has higher precedence than a prerelease of the same core version.
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(ap), Some(bp)) => compare_prerelease(ap, bp),
    }
}

/// Returns `true` strictly when `latest` represents a newer semantic version than `current`.
pub fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_version(current), parse_version(latest)) {
        (Some(cur), Some(lat)) => compare_versions(&lat, &cur) == Ordering::Greater,
        _ => false,
    }
}

/// Select the best release asset for the given `(target_os, target_arch)`.
pub(crate) fn select_best_asset<'a>(
    assets: &'a [GithubAsset],
    target_os: &str,
    target_arch: &str,
) -> Option<&'a GithubAsset> {
    match target_os {
        "windows" => {
            // 1. NSIS setup executable (*-setup.exe or *setup*.exe)
            if let Some(a) = assets.iter().find(|a| {
                let lower = a.name.to_ascii_lowercase();
                lower.ends_with("-setup.exe") || (lower.ends_with(".exe") && lower.contains("setup"))
            }) {
                return Some(a);
            }
            // 2. Any .exe
            if let Some(a) = assets
                .iter()
                .find(|a| a.name.to_ascii_lowercase().ends_with(".exe"))
            {
                return Some(a);
            }
            // 3. .msi installer
            if let Some(a) = assets
                .iter()
                .find(|a| a.name.to_ascii_lowercase().ends_with(".msi"))
            {
                return Some(a);
            }
            // 4. Windows portable zip
            assets.iter().find(|a| {
                let lower = a.name.to_ascii_lowercase();
                lower.ends_with(".zip") && (lower.contains("windows") || lower.contains("win"))
            })
        }
        "macos" => {
            let dmgs: Vec<&GithubAsset> = assets
                .iter()
                .filter(|a| a.name.to_ascii_lowercase().ends_with(".dmg"))
                .collect();
            if dmgs.is_empty() {
                return None;
            }

            let is_arm_name = |lower: &str| lower.contains("aarch64") || lower.contains("arm64");
            let is_x64_name = |lower: &str| {
                lower.contains("x86_64") || lower.contains("x64") || lower.contains("amd64")
            };

            if target_arch == "aarch64" {
                if let Some(a) = dmgs.iter().find(|a| is_arm_name(&a.name.to_ascii_lowercase())) {
                    return Some(*a);
                }
            } else if target_arch == "x86_64" {
                if let Some(a) = dmgs.iter().find(|a| is_x64_name(&a.name.to_ascii_lowercase())) {
                    return Some(*a);
                }
            }

            if let Some(a) = dmgs
                .iter()
                .find(|a| a.name.to_ascii_lowercase().contains("universal"))
            {
                return Some(*a);
            }

            dmgs.first().copied()
        }
        _ => None,
    }
}

/// Extract host from an HTTPS URL while rejecting userinfo spoofing (`@`) or control characters.
fn extract_https_host(url: &str) -> Result<String, String> {
    let trimmed = url.trim();
    if trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("URL contains invalid whitespace or control characters".to_string());
    }
    let rest = trimmed
        .strip_prefix("https://")
        .ok_or_else(|| "Only HTTPS URLs are permitted for update downloads".to_string())?;

    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return Err("Invalid URL authority".to_string());
    }

    let host = authority
        .split(':')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if host.is_empty() {
        return Err("URL host is empty".to_string());
    }
    Ok(host)
}

/// Validate that a download URL is `https://` on an allowlisted GitHub domain.
pub fn validate_github_download_url(url: &str) -> Result<(), String> {
    let host = extract_https_host(url)?;
    let allowed = host == "github.com"
        || host.ends_with(".github.com")
        || host == "githubusercontent.com"
        || host.ends_with(".githubusercontent.com");
    if !allowed {
        return Err(format!(
            "Download URL host `{host}` is not an allowed GitHub domain"
        ));
    }
    Ok(())
}

/// Validate that an external URL starts with `https://` or `http://`.
pub fn validate_external_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Invalid URL".to_string());
    }
    if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
        return Err("Only http:// and https:// URLs can be opened".to_string());
    }
    Ok(())
}

/// Sanitize a release asset filename to a safe basename (no path traversal or invalid characters).
pub fn sanitize_asset_filename(raw_name: &str) -> Result<String, String> {
    let trimmed = raw_name.trim();
    if trimmed.is_empty() {
        return Err("Asset filename cannot be empty".to_string());
    }

    // Reject path traversal components before taking basename.
    if trimmed.contains("..") {
        return Err("Asset filename contains invalid path traversal sequence".to_string());
    }

    let base = trimmed
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim();

    if base.is_empty() || base == "." || base == ".." {
        return Err("Asset filename is invalid".to_string());
    }

    let sanitized: String = base
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
                '_'
            } else {
                c
            }
        })
        .collect();

    let final_name = sanitized.trim_matches([' ', '.']).to_string();
    if final_name.is_empty() {
        return Err("Asset filename is invalid after sanitization".to_string());
    }

    Ok(final_name)
}

fn user_agent() -> String {
    format!("PixPress/{}", env!("CARGO_PKG_VERSION"))
}

fn build_http_agent(
    connect_timeout: Duration,
    read_timeout: Option<Duration>,
    total_timeout: Option<Duration>,
    redirects: u32,
) -> Result<ureq::Agent, String> {
    let tls = TlsConnector::new()
        .map_err(|e| format!("Failed to initialize OS TLS backend: {e}"))?;

    let mut builder = ureq::AgentBuilder::new()
        .tls_connector(Arc::new(tls))
        .try_proxy_from_env(true)
        .https_only(true)
        .timeout_connect(connect_timeout)
        .redirects(redirects);

    if let Some(rt) = read_timeout {
        builder = builder.timeout_read(rt);
    }
    if let Some(tt) = total_timeout {
        builder = builder.timeout(tt);
    }

    Ok(builder.build())
}

fn check_for_updates_sync() -> Result<UpdateCheckResult, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();

    let agent = build_http_agent(
        Duration::from_secs(10),
        None,
        Some(Duration::from_secs(15)),
        5,
    )?;

    let response = agent
        .get(GITHUB_LATEST_RELEASE_URL)
        .set("User-Agent", &user_agent())
        .set("Accept", "application/vnd.github+json")
        .call()
        .map_err(|err| match err {
            ureq::Error::Status(code, _) => {
                format!("GitHub API returned HTTP {code} while checking for updates")
            }
            ureq::Error::Transport(t) => format!("Network error checking for updates: {t}"),
        })?;

    let body_text = response
        .into_string()
        .map_err(|e| format!("Failed to read GitHub release response: {e}"))?;

    let release: GithubRelease = serde_json::from_str(&body_text)
        .map_err(|e| format!("Failed to parse GitHub release metadata: {e}"))?;

    let latest_version = normalize_version_str(&release.tag_name);
    let has_update = is_newer_version(&current_version, &latest_version);

    let best_asset = select_best_asset(
        &release.assets,
        std::env::consts::OS,
        std::env::consts::ARCH,
    );

    let release_name = release
        .name
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| release.tag_name.clone());

    Ok(UpdateCheckResult {
        current_version,
        latest_version,
        has_update,
        release_name,
        release_notes: release.body.unwrap_or_default(),
        release_url: release.html_url,
        published_at: release.published_at,
        download_url: best_asset.map(|a| a.browser_download_url.clone()),
        asset_name: best_asset.map(|a| a.name.clone()),
        asset_size: best_asset.map(|a| a.size),
    })
}

/// Check GitHub Releases (`releases/latest`) for a newer version of PixPress.
#[tauri::command]
pub async fn check_for_updates() -> Result<UpdateCheckResult, String> {
    tauri::async_runtime::spawn_blocking(check_for_updates_sync)
        .await
        .map_err(|e| format!("Update check task failed: {e}"))?
}

fn download_update_sync(
    app: &AppHandle,
    url: &str,
    asset_name: &str,
) -> Result<UpdateDownloadResult, String> {
    validate_github_download_url(url)?;
    let safe_name = sanitize_asset_filename(asset_name)?;

    let download_dir = dirs::download_dir().unwrap_or_else(std::env::temp_dir);
    fs::create_dir_all(&download_dir)
        .map_err(|e| format!("Failed to prepare download directory: {e}"))?;

    let dest_path = download_dir.join(&safe_name);
    let part_path = download_dir.join(format!("{safe_name}.part.{}", Uuid::new_v4().simple()));

    let agent = build_http_agent(
        Duration::from_secs(15),
        Some(Duration::from_secs(30)),
        None,
        10,
    )?;

    let response = agent
        .get(url)
        .set("User-Agent", &user_agent())
        .call()
        .map_err(|err| match err {
            ureq::Error::Status(code, _) => {
                format!("Update download failed with HTTP {code}")
            }
            ureq::Error::Transport(t) => format!("Network error downloading update: {t}"),
        })?;

    let total_bytes = response
        .header("Content-Length")
        .and_then(|v| v.trim().parse::<u64>().ok())
        .filter(|&n| n > 0);

    let mut reader = response.into_reader();
    let stream_res = (|| -> Result<u64, String> {
        let mut file = File::create(&part_path)
            .map_err(|e| format!("Failed to create temporary download file: {e}"))?;

        let mut buf = [0u8; 16 * 1024];
        let mut downloaded: u64 = 0;
        let mut last_emitted_bytes: u64 = 0;
        let mut last_emitted_at = Instant::now();

        // Emit initial 0% progress event.
        let _ = app.emit(
            events::UPDATE_DOWNLOAD_PROGRESS,
            UpdateDownloadProgressEvent {
                downloaded_bytes: 0,
                total_bytes,
                percent: total_bytes.map(|_| 0.0),
            },
        );

        loop {
            let n = reader
                .read(&mut buf)
                .map_err(|e| format!("Failed while reading update stream: {e}"))?;
            if n == 0 {
                break;
            }
            file.write_all(&buf[..n])
                .map_err(|e| format!("Failed writing update file: {e}"))?;
            downloaded += n as u64;

            let byte_delta = downloaded.saturating_sub(last_emitted_bytes);
            if byte_delta >= PROGRESS_EMIT_BYTE_INTERVAL
                || last_emitted_at.elapsed() >= PROGRESS_EMIT_TIME_INTERVAL
            {
                let percent = total_bytes
                    .map(|total| ((downloaded as f64 / total as f64) * 100.0).clamp(0.0, 100.0));
                let _ = app.emit(
                    events::UPDATE_DOWNLOAD_PROGRESS,
                    UpdateDownloadProgressEvent {
                        downloaded_bytes: downloaded,
                        total_bytes,
                        percent,
                    },
                );
                last_emitted_bytes = downloaded;
                last_emitted_at = Instant::now();
            }
        }

        file.sync_all()
            .map_err(|e| format!("Failed flushing downloaded update file: {e}"))?;
        Ok(downloaded)
    })();

    let size_bytes = match stream_res {
        Ok(size) => size,
        Err(err) => {
            let _ = fs::remove_file(&part_path);
            return Err(err);
        }
    };

    // Atomically commit downloaded file (overwrite existing file of the same release asset cleanly).
    if dest_path.exists() {
        let _ = fs::remove_file(&dest_path);
    }
    fs::rename(&part_path, &dest_path).map_err(|e| {
        let _ = fs::remove_file(&part_path);
        format!("Failed to finalize downloaded update file: {e}")
    })?;

    // Emit final 100% progress event.
    let _ = app.emit(
        events::UPDATE_DOWNLOAD_PROGRESS,
        UpdateDownloadProgressEvent {
            downloaded_bytes: size_bytes,
            total_bytes: total_bytes.or(Some(size_bytes)),
            percent: Some(100.0),
        },
    );

    Ok(UpdateDownloadResult {
        file_path: dest_path.to_string_lossy().into_owned(),
        file_name: safe_name,
        size_bytes,
    })
}

/// Download a GitHub release asset to the user's Downloads folder with throttled progress events.
#[tauri::command]
pub async fn download_update(
    app: AppHandle,
    url: String,
    asset_name: String,
) -> Result<UpdateDownloadResult, String> {
    tauri::async_runtime::spawn_blocking(move || download_update_sync(&app, &url, &asset_name))
        .await
        .map_err(|e| format!("Update download task failed: {e}"))?
}

/// Open an external `http://` or `https://` URL in the user's default browser.
#[tauri::command]
pub fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    validate_external_url(&url)?;
    app.opener()
        .open_url(url.trim(), None::<&str>)
        .map_err(|e| format!("Failed to open URL in browser: {e}"))
}

/// Normalize a canonicalized path for OS shell launchers (e.g. Windows `ShellExecuteW` rejects `\\?\` verbatim prefixes).
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn normalize_shell_open_path(path_str: &str) -> String {
    if let Some(unc) = path_str.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc}")
    } else if let Some(stripped) = path_str.strip_prefix(r"\\?\") {
        stripped.to_string()
    } else {
        path_str.to_string()
    }
}

/// Launch/open a downloaded installer or archive file with the OS default handler.
#[tauri::command]
pub fn open_downloaded_file(app: AppHandle, path: String) -> Result<(), String> {
    let open_target = resolve_existing_file_path(&path)?;
    app.opener()
        .open_path(open_target, None::<&str>)
        .map_err(|e| format!("Failed to open downloaded file: {e}"))
}

fn resolve_existing_file_path(path: &str) -> Result<String, String> {
    let trimmed = path.trim();
    let target = Path::new(trimmed);
    if trimmed.is_empty() || !target.exists() {
        return Err(format!("Downloaded file does not exist: {trimmed}"));
    }
    if !target.is_file() {
        return Err(format!("Target path is not a regular file: {trimmed}"));
    }

    let canonical: PathBuf = fs::canonicalize(target).unwrap_or_else(|_| target.to_path_buf());
    let raw_str = canonical.to_string_lossy();
    #[cfg(windows)]
    let open_target = normalize_shell_open_path(&raw_str);
    #[cfg(not(windows))]
    let open_target = raw_str.into_owned();
    Ok(open_target)
}

/// Detect whether the executable directory is a local Cargo dev/target output directory
/// (e.g., `.../target/debug`, `.../target/release`, or `.../target/<triple>/release`).
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn is_dev_build_dir(dir: &Path) -> bool {
    let parts: Vec<String> = dir
        .components()
        .filter_map(|c| match c {
            std::path::Component::Normal(os) => Some(os.to_string_lossy().to_ascii_lowercase()),
            _ => None,
        })
        .collect();

    let len = parts.len();
    let is_profile = |s: &str| s == "debug" || s == "release";
    if len >= 2 && parts[len - 2] == "target" && is_profile(&parts[len - 1]) {
        return true;
    }
    if len >= 3 && parts[len - 3] == "target" && is_profile(&parts[len - 1]) {
        return true;
    }
    false
}

/// Escape a string as a PowerShell single-quoted literal (doubles internal single quotes).
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn ps_single_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

/// Strip trailing path separators from an NSIS `/D=` target directory while keeping drive roots (`C:\`).
#[cfg_attr(not(windows), allow(dead_code))]
fn normalize_nsis_install_dir(dir: &str) -> String {
    let trimmed = dir.trim();
    if trimmed.len() <= 3 && trimmed.ends_with(['\\', '/']) {
        return trimmed.to_string();
    }
    trimmed.trim_end_matches(['\\', '/']).to_string()
}

#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum WindowsInstallerKind {
    NsisExe,
    Msi,
}

/// Generate a detached PowerShell 5.1 helper script that waits for the current process to exit,
/// runs the NSIS `.exe` or `.msi` installer silently into `$installDir`, relaunches PixPress,
/// and cleans up the temporary `.ps1` file.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn build_windows_updater_script(
    kind: WindowsInstallerKind,
    parent_pid: u32,
    installer_path: &str,
    install_dir: &str,
    current_exe_name: &str,
) -> String {
    let clean_install_dir = normalize_nsis_install_dir(install_dir);
    let ps_installer = ps_single_quote(installer_path);
    let ps_install_dir = ps_single_quote(&clean_install_dir);
    let ps_fallback_exe = ps_single_quote(current_exe_name);

    let (process_file_line, process_args_line) = match kind {
        WindowsInstallerKind::NsisExe => (
            "$psi.FileName = $installer",
            // CRITICAL NSIS rule: /D= MUST be the final argument and MUST NOT be quoted even with spaces.
            "$psi.Arguments = '/S /D=' + $installDir",
        ),
        WindowsInstallerKind::Msi => (
            "$psi.FileName = 'msiexec.exe'",
            "$psi.Arguments = '/i \"' + $installer + '\" /passive'",
        ),
    };

    format!(
        r#"$ErrorActionPreference = 'SilentlyContinue'
$parentPid = {parent_pid}
$installer = {ps_installer}
$installDir = {ps_install_dir}
$fallbackExeName = {ps_fallback_exe}

$deadline = (Get-Date).AddSeconds(15)
while ((Get-Date) -lt $deadline) {{
    $running = Get-Process -Id $parentPid -ErrorAction SilentlyContinue
    if (-not $running) {{
        break
    }}
    Start-Sleep -Milliseconds 250
}}
Start-Sleep -Milliseconds 300

$exitCode = -1
try {{
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    {process_file_line}
    {process_args_line}
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $proc = [System.Diagnostics.Process]::Start($psi)
    if ($null -ne $proc) {{
        $proc.WaitForExit()
        $exitCode = $proc.ExitCode
    }}
}} catch {{
    $exitCode = -1
}}

if ($exitCode -eq 0) {{
    $preferredExe = Join-Path $installDir 'pixpress.exe'
    $fallbackExe = Join-Path $installDir $fallbackExeName
    if (Test-Path -LiteralPath $preferredExe) {{
        Start-Process -FilePath $preferredExe -WorkingDirectory $installDir
    }} elseif (Test-Path -LiteralPath $fallbackExe) {{
        Start-Process -FilePath $fallbackExe -WorkingDirectory $installDir
    }}
}} else {{
    Start-Process -FilePath $installer
}}

Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue
"#
    )
}

#[cfg(windows)]
fn spawn_windows_auto_installer(
    kind: WindowsInstallerKind,
    installer_path: &str,
    install_dir: &str,
    current_exe_name: &str,
) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let script_content = build_windows_updater_script(
        kind,
        std::process::id(),
        installer_path,
        install_dir,
        current_exe_name,
    );

    let script_path =
        std::env::temp_dir().join(format!("pixpress-updater-{}.ps1", Uuid::new_v4().simple()));

    // Write UTF-8 with BOM so Windows PowerShell 5.1 reliably decodes non-ASCII / Chinese paths.
    let mut bytes = Vec::with_capacity(3 + script_content.len());
    bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
    bytes.extend_from_slice(script_content.as_bytes());
    fs::write(&script_path, bytes)
        .map_err(|e| format!("Failed to create updater helper script: {e}"))?;

    Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
        ])
        .arg(&script_path)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| {
            let _ = fs::remove_file(&script_path);
            format!("Failed to launch updater helper: {e}")
        })?;

    Ok(())
}

/// Automatically install a downloaded update into the current installation directory and relaunch
/// (on installed Windows `.exe`/`.msi`), or fall back cleanly to opening the downloaded file.
#[tauri::command]
pub fn install_update(app: AppHandle, path: String) -> Result<UpdateInstallResult, String> {
    let installer_path = resolve_existing_file_path(&path)?;

    #[cfg(windows)]
    {
        let current_exe = std::env::current_exe()
            .map_err(|e| format!("Failed to resolve current executable path: {e}"))?;
        let canonical_exe = fs::canonicalize(&current_exe).unwrap_or(current_exe);
        let normalized_exe = normalize_shell_open_path(&canonical_exe.to_string_lossy());
        let exe_path = Path::new(&normalized_exe);

        if let Some(install_dir_path) = exe_path.parent() {
            if !is_dev_build_dir(install_dir_path) {
                let ext = Path::new(&installer_path)
                    .extension()
                    .and_then(|s| s.to_str())
                    .map(|s| s.to_ascii_lowercase());

                let kind = match ext.as_deref() {
                    Some("exe") => Some(WindowsInstallerKind::NsisExe),
                    Some("msi") => Some(WindowsInstallerKind::Msi),
                    _ => None,
                };

                if let Some(installer_kind) = kind {
                    let install_dir =
                        normalize_nsis_install_dir(&install_dir_path.to_string_lossy());
                    let current_exe_name = exe_path
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("pixpress.exe");

                    spawn_windows_auto_installer(
                        installer_kind,
                        &installer_path,
                        &install_dir,
                        current_exe_name,
                    )?;

                    // Exit cleanly shortly after returning the IPC response so the frontend receives
                    // `UpdateInstallResult` before the process terminates.
                    let app_handle = app.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(500));
                        app_handle.exit(0);
                    });

                    return Ok(UpdateInstallResult {
                        mode: "auto_install_and_relaunch".to_string(),
                        install_dir: Some(install_dir),
                        will_exit: true,
                    });
                }
            }
        }
    }

    app.opener()
        .open_path(installer_path, None::<&str>)
        .map_err(|e| format!("Failed to open downloaded update file: {e}"))?;

    Ok(UpdateInstallResult {
        mode: "opened_manually".to_string(),
        install_dir: None,
        will_exit: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn asset(name: &str) -> GithubAsset {
        GithubAsset {
            name: name.to_string(),
            browser_download_url: format!(
                "https://github.com/zhangwenchao03/image-deal/releases/download/v1.1.0/{name}"
            ),
            size: 1_000_000,
        }
    }

    #[test]
    fn test_semver_comparison() {
        // Equal versions (including short 2-part tags and v/V prefix)
        assert!(!is_newer_version("1.0.0", "1.0"));
        assert!(!is_newer_version("1.0", "1.0.0"));
        assert!(!is_newer_version("1.0.0", "v1.0.0"));
        assert!(!is_newer_version("v1.0.0", "V1.0.0"));
        assert!(!is_newer_version("1.2.0", "1.1.9"));

        // Strictly newer versions
        assert!(is_newer_version("1.0.0", "1.0.1"));
        assert!(is_newer_version("1.0", "1.0.1"));
        assert!(is_newer_version("1.2.0", "1.10.0"));
        assert!(is_newer_version("1.9.9", "2.0.0"));
        assert!(is_newer_version("1.0.0", "v1.2.0"));

        // Prerelease precedence
        assert!(is_newer_version("1.0.0-beta.1", "1.0.0"));
        assert!(!is_newer_version("1.0.0", "1.0.0-beta.1"));
        assert!(is_newer_version("1.0.0-alpha.2", "1.0.0-alpha.10"));
        assert!(is_newer_version("1.0.0-alpha.1", "1.0.0-beta.1"));
        assert!(!is_newer_version("1.0.0-beta.1", "1.0.0-beta.1"));

        // Build metadata ignored
        assert!(!is_newer_version("1.0.0", "1.0.0+20261229"));
    }

    #[test]
    fn test_asset_selection_windows() {
        let all_win = vec![
            asset("SHA256SUMS.txt"),
            asset("PixPress-v1.2.0-windows-x64-portable.zip"),
            asset("PixPress_1.2.0_x64_en-US.msi"),
            asset("PixPress_1.2.0_x64-setup.exe"),
        ];
        assert_eq!(
            select_best_asset(&all_win, "windows", "x86_64").map(|a| a.name.as_str()),
            Some("PixPress_1.2.0_x64-setup.exe")
        );

        // Legacy ImageDeal release assets remain cleanly selectable
        let legacy_win = vec![
            asset("ImageDeal_1.1.0_x64_en-US.msi"),
            asset("ImageDeal_1.1.0_x64-setup.exe"),
        ];
        assert_eq!(
            select_best_asset(&legacy_win, "windows", "x86_64").map(|a| a.name.as_str()),
            Some("ImageDeal_1.1.0_x64-setup.exe")
        );

        // Fallback to MSI when no .exe exists
        let msi_and_zip = vec![
            asset("PixPress-v1.2.0-windows-x64-portable.zip"),
            asset("PixPress_1.2.0_x64_en-US.msi"),
        ];
        assert_eq!(
            select_best_asset(&msi_and_zip, "windows", "x86_64").map(|a| a.name.as_str()),
            Some("PixPress_1.2.0_x64_en-US.msi")
        );

        // Fallback to Windows portable zip
        let zip_only = vec![
            asset("SHA256SUMS.txt"),
            asset("PixPress-v1.2.0-windows-x64-portable.zip"),
        ];
        assert_eq!(
            select_best_asset(&zip_only, "windows", "x86_64").map(|a| a.name.as_str()),
            Some("PixPress-v1.2.0-windows-x64-portable.zip")
        );
    }

    #[test]
    fn test_asset_selection_macos_and_fallback() {
        let mac_assets = vec![
            asset("PixPress_1.2.0_x64-setup.exe"),
            asset("PixPress_1.2.0_x64.dmg"),
            asset("PixPress_1.2.0_aarch64.dmg"),
        ];
        assert_eq!(
            select_best_asset(&mac_assets, "macos", "aarch64").map(|a| a.name.as_str()),
            Some("PixPress_1.2.0_aarch64.dmg")
        );
        assert_eq!(
            select_best_asset(&mac_assets, "macos", "x86_64").map(|a| a.name.as_str()),
            Some("PixPress_1.2.0_x64.dmg")
        );

        // Fallback to any .dmg when arch-specific is absent
        let single_dmg = vec![asset("PixPress_1.2.0_universal.dmg")];
        assert_eq!(
            select_best_asset(&single_dmg, "macos", "aarch64").map(|a| a.name.as_str()),
            Some("PixPress_1.2.0_universal.dmg")
        );

        // Unsupported OS returns None
        assert_eq!(select_best_asset(&mac_assets, "linux", "x86_64"), None);
    }

    #[test]
    fn test_url_allowlist_and_filename_sanitization() {
        // Allowed GitHub download URLs (repo remains zhangwenchao03/image-deal)
        assert!(validate_github_download_url(
            "https://github.com/zhangwenchao03/image-deal/releases/download/v1.2.0/PixPress.exe"
        )
        .is_ok());
        assert!(validate_github_download_url(
            "https://objects.githubusercontent.com/github-production-release-asset/12345"
        )
        .is_ok());

        // Rejected URLs (http, non-GitHub, spoofing)
        assert!(validate_github_download_url("http://github.com/foo/bar.exe").is_err());
        assert!(validate_github_download_url("https://evil.com/github.com/file.exe").is_err());
        assert!(validate_github_download_url("https://notgithub.com/file.exe").is_err());
        assert!(validate_github_download_url("https://github.com@evil.com/file.exe").is_err());
        assert!(validate_github_download_url("file:///C:/Windows/System32/cmd.exe").is_err());

        // External URL validation
        assert!(validate_external_url("https://github.com/zhangwenchao03/image-deal/releases").is_ok());
        assert!(validate_external_url("http://example.com").is_ok());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("file:///etc/passwd").is_err());

        // Filename sanitization
        assert_eq!(
            sanitize_asset_filename("PixPress_1.2.0_x64-setup.exe").unwrap(),
            "PixPress_1.2.0_x64-setup.exe"
        );
        assert_eq!(
            sanitize_asset_filename("dir/sub/PixPress.msi").unwrap(),
            "PixPress.msi"
        );
        assert_eq!(
            sanitize_asset_filename("bad:name*?.exe").unwrap(),
            "bad_name__.exe"
        );
        assert!(sanitize_asset_filename("../evil.exe").is_err());
        assert!(sanitize_asset_filename("..\\..\\evil.exe").is_err());
        assert!(sanitize_asset_filename("").is_err());
        assert!(sanitize_asset_filename("...").is_err());
    }

    #[test]
    fn test_normalize_shell_open_path() {
        assert_eq!(
            normalize_shell_open_path(r"\\?\C:\Users\Alice\Downloads\PixPress_1.2.0_x64-setup.exe"),
            r"C:\Users\Alice\Downloads\PixPress_1.2.0_x64-setup.exe"
        );
        assert_eq!(
            normalize_shell_open_path(r"\\?\UNC\fileserver\share\PixPress.msi"),
            r"\\fileserver\share\PixPress.msi"
        );
        assert_eq!(
            normalize_shell_open_path(r"C:\Users\Alice\Downloads\PixPress.exe"),
            r"C:\Users\Alice\Downloads\PixPress.exe"
        );
        assert_eq!(
            normalize_shell_open_path("/Users/alice/Downloads/PixPress.dmg"),
            "/Users/alice/Downloads/PixPress.dmg"
        );
    }

    #[test]
    fn test_is_dev_build_dir() {
        assert!(is_dev_build_dir(Path::new(r"E:\gmn\image-deal\src-tauri\target\debug")));
        assert!(is_dev_build_dir(Path::new(r"E:\gmn\image-deal\src-tauri\target\release")));
        assert!(is_dev_build_dir(Path::new(
            r"E:\gmn\image-deal\src-tauri\target\x86_64-pc-windows-msvc\release"
        )));
        assert!(is_dev_build_dir(Path::new("/repo/src-tauri/target/debug")));
        assert!(is_dev_build_dir(Path::new(
            "/repo/src-tauri/target/aarch64-apple-darwin/release"
        )));

        assert!(!is_dev_build_dir(Path::new(r"E:\PixPress")));
        assert!(!is_dev_build_dir(Path::new(
            r"C:\Users\Foo\AppData\Local\PixPress"
        )));
        assert!(!is_dev_build_dir(Path::new(r"C:\Program Files\PixPress")));
        assert!(!is_dev_build_dir(Path::new("/Applications/PixPress.app")));
    }

    #[test]
    fn test_windows_updater_script_generation_and_escaping() {
        let dir_with_specials = r"D:\User's Apps\图片压缩\PixPress\";
        let installer = r"C:\Users\O'Brien\Downloads\PixPress_1.2.0_x64-setup.exe";

        let nsis_script = build_windows_updater_script(
            WindowsInstallerKind::NsisExe,
            4242,
            installer,
            dir_with_specials,
            "imagedeal.exe",
        );

        // Single quotes doubled cleanly for PowerShell literal safety
        assert!(nsis_script.contains(r"$installDir = 'D:\User''s Apps\图片压缩\PixPress'"));
        assert!(nsis_script.contains(r"$installer = 'C:\Users\O''Brien\Downloads\PixPress_1.2.0_x64-setup.exe'"));
        assert!(nsis_script.contains("$parentPid = 4242"));
        // NSIS /D= MUST be last parameter without surrounding quotes
        assert!(nsis_script.contains("$psi.Arguments = '/S /D=' + $installDir"));
        assert!(nsis_script.contains("$psi.UseShellExecute = $false"));
        // Prefers pixpress.exe then falls back to previous exe name
        assert!(nsis_script.contains("Join-Path $installDir 'pixpress.exe'"));
        assert!(nsis_script.contains("$fallbackExeName = 'imagedeal.exe'"));
        // Self-cleanup
        assert!(nsis_script.contains("Remove-Item -LiteralPath $MyInvocation.MyCommand.Path"));

        // MSI script uses msiexec /i "..." /passive
        let msi_script = build_windows_updater_script(
            WindowsInstallerKind::Msi,
            777,
            r"C:\Users\Alice\Downloads\PixPress_1.2.0_x64_en-US.msi",
            r"E:\PixPress",
            "pixpress.exe",
        );
        assert!(msi_script.contains("$psi.FileName = 'msiexec.exe'"));
        assert!(msi_script.contains(r#"$psi.Arguments = '/i "' + $installer + '" /passive'"#));
    }

    #[test]
    fn test_build_http_agent_has_tls() {
        let agent = build_http_agent(
            Duration::from_secs(10),
            None,
            Some(Duration::from_secs(15)),
            5,
        );
        assert!(agent.is_ok(), "Expected OS native-tls agent to initialize");
    }

    #[test]
    #[ignore = "Live HTTPS smoke test against GitHub Releases API"]
    fn test_live_github_latest_release() {
        let res = check_for_updates_sync().expect("live HTTPS check_for_updates_sync should succeed");
        println!(
            "live check OK: current={}, latest={}, has_update={}, release_url={}, asset_name={:?}, download_url={:?}",
            res.current_version,
            res.latest_version,
            res.has_update,
            res.release_url,
            res.asset_name,
            res.download_url
        );
        assert!(!res.latest_version.is_empty());
        assert!(res.release_url.starts_with("https://github.com/"));
    }
}
