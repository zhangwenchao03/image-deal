use std::fs::{self, File};
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use uuid::Uuid;

use crate::engine::EngineError;
use crate::models::{BatchItemStatus, CompressionConfig, ImageFormat, OutputMode, ScannedFile, TargetFormat};

pub struct WrittenOutput {
    pub status: BatchItemStatus,
    pub output_path: PathBuf,
    pub final_size: u64,
}

/// Sanitize a relative path so it never escapes the target output directory.
fn sanitize_relative_parent(relative_path: &str) -> PathBuf {
    let rel = Path::new(relative_path);
    let mut clean = PathBuf::new();
    if let Some(parent) = rel.parent() {
        for comp in parent.components() {
            if let Component::Normal(part) = comp {
                clean.push(part);
            }
        }
    }
    clean
}

/// Resolve the destination file path for a compressed image given the output mode.
pub fn resolve_output_path(
    item: &ScannedFile,
    target_format: ImageFormat,
    config: &CompressionConfig,
) -> Result<PathBuf, EngineError> {
    let src_path = Path::new(&item.path);
    let stem = src_path
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("image");
    let ext = target_format.extension();

    match config.output_mode {
        OutputMode::Directory => {
            let base_dir = if config.output_dir.trim().is_empty() {
                let root = if !item.root_dir.trim().is_empty() {
                    PathBuf::from(&item.root_dir)
                } else {
                    src_path
                        .parent()
                        .map(Path::to_path_buf)
                        .unwrap_or_else(|| PathBuf::from("."))
                };
                root.join("compressed")
            } else {
                PathBuf::from(config.output_dir.trim())
            };

            let target_dir = if config.preserve_folder_structure {
                let sub = sanitize_relative_parent(&item.relative_path);
                if sub.as_os_str().is_empty() {
                    base_dir
                } else {
                    base_dir.join(sub)
                }
            } else {
                base_dir
            };

            Ok(target_dir.join(format!("{stem}.{ext}")))
        }
        OutputMode::Suffix => {
            let parent = src_path
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(|| PathBuf::from("."));
            let suffix = if config.suffix.is_empty() {
                if target_format == item.format {
                    "_min"
                } else {
                    ""
                }
            } else {
                config.suffix.as_str()
            };

            let mut candidate = parent.join(format!("{stem}{suffix}.{ext}"));
            // Guard against accidental collision with the source file in Suffix mode.
            if paths_equal(&candidate, src_path) {
                let mut counter = 1u32;
                loop {
                    let alt = parent.join(format!("{stem}{suffix}_{counter}.{ext}"));
                    if !paths_equal(&alt, src_path) && !alt.exists() {
                        candidate = alt;
                        break;
                    }
                    counter += 1;
                }
            }
            Ok(candidate)
        }
        OutputMode::Overwrite => {
            let parent = src_path
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(|| PathBuf::from("."));
            Ok(parent.join(format!("{stem}.{ext}")))
        }
    }
}

/// Case-insensitive path comparison on Windows, exact on Unix.
fn paths_equal(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    #[cfg(windows)]
    {
        a.to_string_lossy()
            .eq_ignore_ascii_case(&b.to_string_lossy())
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// Write encoded output safely with anti-bloat guard, atomic temp-file writes,
/// and optional recycle-bin protection in overwrite mode.
pub fn write_compressed_output(
    item: &ScannedFile,
    target_format: ImageFormat,
    encoded_bytes: &[u8],
    orig_dims: (u32, u32),
    out_dims: (u32, u32),
    config: &CompressionConfig,
) -> Result<WrittenOutput, EngineError> {
    let src_path = Path::new(&item.path);
    let dest_path = resolve_output_path(item, target_format, config)?;

    let dimensions_unchanged = orig_dims == out_dims;
    let same_format_requested = config.target_format == TargetFormat::Original;
    let is_larger_or_equal = (encoded_bytes.len() as u64) >= item.original_size;

    // Anti-bloat guard: keep smaller original when same format, same dimensions, and result did not shrink.
    if config.keep_original_if_larger
        && same_format_requested
        && dimensions_unchanged
        && is_larger_or_equal
    {
        return match config.output_mode {
            OutputMode::Overwrite => Ok(WrittenOutput {
                status: BatchItemStatus::SkippedLarger,
                output_path: src_path.to_path_buf(),
                final_size: item.original_size,
            }),
            OutputMode::Directory | OutputMode::Suffix => {
                if !paths_equal(&dest_path, src_path) {
                    if let Some(parent) = dest_path.parent() {
                        fs::create_dir_all(parent)?;
                    }
                    fs::copy(src_path, &dest_path)?;
                }
                Ok(WrittenOutput {
                    status: BatchItemStatus::SkippedLarger,
                    output_path: dest_path,
                    final_size: item.original_size,
                })
            }
        };
    }

    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent)?;
    }

    // Write to a sibling temporary file first so we never corrupt or lose files on failure.
    let tmp_name = format!(
        ".imagedeal_tmp_{}.tmp",
        Uuid::new_v4().simple()
    );
    let tmp_path = dest_path
        .parent()
        .map(|p| p.join(&tmp_name))
        .unwrap_or_else(|| PathBuf::from(&tmp_name));

    let write_res = (|| -> Result<(), EngineError> {
        let mut f = File::create(&tmp_path)?;
        f.write_all(encoded_bytes)?;
        f.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    let finalize_res = match config.output_mode {
        OutputMode::Overwrite => {
            if config.move_to_trash_on_overwrite && src_path.exists() {
                trash::delete(src_path)
                    .map_err(|e| EngineError::Output(format!("Failed to move original to trash: {e}")))?;
            }
            // On Windows, `fs::rename` fails if the destination file already exists.
            if dest_path.exists() {
                fs::remove_file(&dest_path)?;
            }
            fs::rename(&tmp_path, &dest_path)?;

            // If format changed (e.g., PNG -> WebP) and trash wasn't enabled, remove the old extension file
            // only AFTER the new output file is safely in place.
            if !config.move_to_trash_on_overwrite
                && !paths_equal(src_path, &dest_path)
                && src_path.exists()
            {
                let _ = fs::remove_file(src_path);
            }
            Ok(())
        }
        OutputMode::Directory | OutputMode::Suffix => {
            if dest_path.exists() {
                fs::remove_file(&dest_path)?;
            }
            fs::rename(&tmp_path, &dest_path)?;
            Ok(())
        }
    };

    if let Err(err) = finalize_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    Ok(WrittenOutput {
        status: BatchItemStatus::Done,
        output_path: dest_path,
        final_size: encoded_bytes.len() as u64,
    })
}
