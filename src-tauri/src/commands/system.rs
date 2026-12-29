use std::path::Path;
use std::process::Command;

use crate::models::SystemInfo;

#[cfg(windows)]
mod win_context_menu {
    use std::io::ErrorKind;
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    const SHELL_KEY_NAME: &str = "PixPress";
    const LEGACY_SHELL_KEY_NAME: &str = "ImageDeal";
    const MENU_LABEL: &str = "用 PixPress 压缩";
    const IMAGE_EXTENSIONS: &[&str] = &[".jpg", ".jpeg", ".png", ".webp", ".avif"];

    fn current_exe_string() -> Result<String, String> {
        let exe = std::env::current_exe()
            .map_err(|e| format!("Failed to locate current executable: {e}"))?;
        Ok(exe.to_string_lossy().into_owned())
    }

    fn shell_key_paths_for(key_name: &str) -> Vec<(String, &'static str)> {
        let mut keys = Vec::with_capacity(IMAGE_EXTENSIONS.len() + 2);
        for ext in IMAGE_EXTENSIONS {
            keys.push((
                format!("Software\\Classes\\SystemFileAssociations\\{ext}\\shell\\{key_name}"),
                "%1",
            ));
        }
        keys.push((
            format!("Software\\Classes\\Directory\\shell\\{key_name}"),
            "%1",
        ));
        keys.push((
            format!("Software\\Classes\\Directory\\Background\\shell\\{key_name}"),
            "%V",
        ));
        keys
    }

    fn delete_shell_keys(hkcu: &RegKey, key_name: &str) -> Result<(), String> {
        for (shell_path, _) in shell_key_paths_for(key_name) {
            match hkcu.delete_subkey_all(&shell_path) {
                Ok(()) => {}
                Err(e) if e.kind() == ErrorKind::NotFound => {}
                Err(e) => {
                    return Err(format!("Failed to delete registry key `{shell_path}`: {e}"))
                }
            }
        }
        Ok(())
    }

    pub fn set_enabled(enabled: bool) -> Result<bool, String> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        // Always clean up legacy ImageDeal context-menu entries so upgrading users never see duplicates.
        delete_shell_keys(&hkcu, LEGACY_SHELL_KEY_NAME)?;

        if enabled {
            let exe = current_exe_string()?;
            let icon_value = format!("{exe},0");

            for (shell_path, arg_placeholder) in shell_key_paths_for(SHELL_KEY_NAME) {
                let (shell_key, _) = hkcu
                    .create_subkey(&shell_path)
                    .map_err(|e| format!("Failed to create registry key `{shell_path}`: {e}"))?;
                shell_key
                    .set_value("", &MENU_LABEL)
                    .map_err(|e| format!("Failed to write menu label: {e}"))?;
                shell_key
                    .set_value("Icon", &icon_value)
                    .map_err(|e| format!("Failed to write menu icon: {e}"))?;

                let cmd_path = format!("{shell_path}\\command");
                let (cmd_key, _) = hkcu
                    .create_subkey(&cmd_path)
                    .map_err(|e| format!("Failed to create command key `{cmd_path}`: {e}"))?;
                let cmd_value = format!("\"{exe}\" \"{arg_placeholder}\"");
                cmd_key
                    .set_value("", &cmd_value)
                    .map_err(|e| format!("Failed to write command value: {e}"))?;
            }
            Ok(true)
        } else {
            delete_shell_keys(&hkcu, SHELL_KEY_NAME)?;
            Ok(false)
        }
    }

    pub fn is_enabled() -> Result<bool, String> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let exe = current_exe_string()?;
        let exe_lower = exe.to_ascii_lowercase();

        for (shell_path, arg_placeholder) in shell_key_paths_for(SHELL_KEY_NAME) {
            let cmd_path = format!("{shell_path}\\command");
            let Ok(cmd_key) = hkcu.open_subkey(&cmd_path) else {
                return Ok(false);
            };
            let Ok(cmd_val): Result<String, _> = cmd_key.get_value("") else {
                return Ok(false);
            };
            let expected = format!("\"{exe_lower}\" \"{arg_placeholder}\"");
            if cmd_val.to_ascii_lowercase() != expected {
                return Ok(false);
            }
        }
        Ok(true)
    }
}

/// Enable or disable Windows Explorer context menu integration (HKCU registry, no admin required).
#[tauri::command]
pub fn set_context_menu_enabled(enabled: bool) -> Result<bool, String> {
    #[cfg(windows)]
    {
        win_context_menu::set_enabled(enabled)
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Ok(false)
    }
}

/// Query whether Windows Explorer context menu integration is currently enabled.
#[tauri::command]
pub fn get_context_menu_status() -> Result<bool, String> {
    #[cfg(windows)]
    {
        win_context_menu::is_enabled()
    }
    #[cfg(not(windows))]
    {
        Ok(false)
    }
}

/// Reveal a file or folder in the native file manager (Windows Explorer / macOS Finder / Linux).
#[tauri::command]
pub fn reveal_in_explorer(path: String) -> Result<(), String> {
    let target = Path::new(&path);
    if !target.exists() {
        return Err(format!("Path does not exist: {path}"));
    }

    #[cfg(target_os = "windows")]
    {
        let normalized = path.replace('/', "\\");
        let mut cmd = Command::new("explorer");
        if target.is_dir() {
            cmd.arg(&normalized);
        } else {
            cmd.arg("/select,").arg(&normalized);
        }
        cmd.spawn()
            .map_err(|e| format!("Failed to launch Windows Explorer: {e}"))?;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg("-R")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Failed to reveal in Finder: {e}"))?;
        Ok(())
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        let dir = if target.is_dir() {
            target
        } else {
            target.parent().unwrap_or(target)
        };
        Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {e}"))?;
        Ok(())
    }
}

/// Return host CPU / platform capabilities for UI defaults.
#[tauri::command]
pub fn get_system_info() -> Result<SystemInfo, String> {
    let cpu_cores = std::thread::available_parallelism()
        .map(|n| n.get() as u32)
        .unwrap_or(4);
    Ok(SystemInfo {
        cpu_cores,
        default_concurrency: cpu_cores.clamp(1, 8),
        platform: std::env::consts::OS.to_string(),
        supports_context_menu: cfg!(target_os = "windows"),
    })
}
