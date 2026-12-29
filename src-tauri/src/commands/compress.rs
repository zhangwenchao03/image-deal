use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Instant;

use rayon::prelude::*;
use tauri::{AppHandle, Emitter, State};
use uuid::Uuid;

use crate::engine;
use crate::models::{
    events, BatchCompleteEvent, BatchItemStatus, BatchProgressEvent, BatchStartResult,
    CompressionConfig, PreviewResult, ScannedFile,
};
use crate::state::AppState;
use crate::storage;

/// RAII guard that ensures `batch_running` is always cleared when the batch worker exits.
struct RunningGuard(Arc<AtomicBool>);

impl Drop for RunningGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Start a concurrent batch compression job emitting `batch:progress` and `batch:complete`.
#[tauri::command]
pub async fn start_batch(
    app: AppHandle,
    state: State<'_, AppState>,
    items: Vec<ScannedFile>,
    config: CompressionConfig,
    concurrency: u32,
) -> Result<BatchStartResult, String> {
    if state
        .batch_running
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("A compression batch is already in progress".to_string());
    }

    state.reset_cancel();

    let batch_id = Uuid::new_v4().to_string();
    let total = items.len();
    let cancel_flag = Arc::clone(&state.cancel_flag);
    let batch_running = Arc::clone(&state.batch_running);

    let max_cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);
    let clamped_concurrency = (concurrency as usize).clamp(1, max_cores.max(1).min(32));

    std::thread::spawn(move || {
        let _guard = RunningGuard(batch_running);
        let started_at = Instant::now();

        let succeeded = AtomicUsize::new(0);
        let skipped_larger = AtomicUsize::new(0);
        let failed = AtomicUsize::new(0);
        let total_original_bytes = AtomicU64::new(0);
        let total_compressed_bytes = AtomicU64::new(0);

        if !items.is_empty() {
            let pool = rayon::ThreadPoolBuilder::new()
                .num_threads(clamped_concurrency)
                .thread_name(|idx| format!("imagedeal-worker-{idx}"))
                .build();

            let run_work = || {
                items.par_iter().for_each(|item| {
                    if cancel_flag.load(Ordering::SeqCst) {
                        return;
                    }

                    // Emit processing state before starting work on this item.
                    let _ = app.emit(
                        events::BATCH_PROGRESS,
                        BatchProgressEvent {
                            id: item.id.clone(),
                            status: BatchItemStatus::Processing,
                            compressed_size: None,
                            output_path: None,
                            output_format: None,
                            width: None,
                            height: None,
                            saved_bytes: None,
                            saved_percent: None,
                            warning: None,
                            error: None,
                        },
                    );

                    match engine::compress_file(item, &config) {
                        Ok(res) => {
                            total_original_bytes.fetch_add(res.original_size, Ordering::Relaxed);
                            total_compressed_bytes
                                .fetch_add(res.compressed_size, Ordering::Relaxed);

                            match res.status {
                                BatchItemStatus::Done => {
                                    succeeded.fetch_add(1, Ordering::Relaxed);
                                }
                                BatchItemStatus::SkippedLarger => {
                                    skipped_larger.fetch_add(1, Ordering::Relaxed);
                                }
                                _ => {}
                            }

                            let _ = app.emit(
                                events::BATCH_PROGRESS,
                                BatchProgressEvent {
                                    id: item.id.clone(),
                                    status: res.status,
                                    compressed_size: Some(res.compressed_size),
                                    output_path: Some(res.output_path),
                                    output_format: Some(res.output_format),
                                    width: Some(res.width),
                                    height: Some(res.height),
                                    saved_bytes: Some(res.saved_bytes),
                                    saved_percent: Some(res.saved_percent),
                                    warning: res.warning,
                                    error: None,
                                },
                            );
                        }
                        Err(err) => {
                            failed.fetch_add(1, Ordering::Relaxed);
                            let _ = app.emit(
                                events::BATCH_PROGRESS,
                                BatchProgressEvent {
                                    id: item.id.clone(),
                                    status: BatchItemStatus::Error,
                                    compressed_size: None,
                                    output_path: None,
                                    output_format: None,
                                    width: None,
                                    height: None,
                                    saved_bytes: None,
                                    saved_percent: None,
                                    warning: None,
                                    error: Some(err.to_string()),
                                },
                            );
                        }
                    }
                });
            };

            match pool {
                Ok(p) => p.install(run_work),
                Err(_) => run_work(),
            }
        }

        let succeeded_count = succeeded.load(Ordering::Relaxed);
        let skipped_count = skipped_larger.load(Ordering::Relaxed);
        let failed_count = failed.load(Ordering::Relaxed);
        let orig_bytes = total_original_bytes.load(Ordering::Relaxed);
        let comp_bytes = total_compressed_bytes.load(Ordering::Relaxed);
        let total_saved_bytes = (orig_bytes as i64) - (comp_bytes as i64);
        let cancelled = cancel_flag.load(Ordering::SeqCst);
        let duration_ms = started_at.elapsed().as_millis() as u64;

        let lifetime_stats = storage::record_batch_stats(
            succeeded_count as u64,
            total_saved_bytes.max(0) as u64,
        );

        let _ = app.emit(
            events::BATCH_COMPLETE,
            BatchCompleteEvent {
                total,
                succeeded: succeeded_count,
                skipped_larger: skipped_count,
                failed: failed_count,
                cancelled,
                total_original_bytes: orig_bytes,
                total_compressed_bytes: comp_bytes,
                total_saved_bytes,
                duration_ms,
                lifetime_stats,
            },
        );
    });

    Ok(BatchStartResult { batch_id, total })
}

/// Signal cancellation to any active batch compression job.
#[tauri::command]
pub fn cancel_batch(state: State<'_, AppState>) -> Result<(), String> {
    state.request_cancel();
    Ok(())
}

/// Compress a single image in memory for before/after visual comparison.
#[tauri::command]
pub async fn preview_compress(
    path: String,
    config: CompressionConfig,
) -> Result<PreviewResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        engine::preview_file(&path, &config).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("Preview task failed: {e}"))?
}
