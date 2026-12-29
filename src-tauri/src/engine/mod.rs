pub mod decode;
pub mod encode;
pub mod metadata;
pub mod output;
pub mod resize;

use std::path::Path;

use base64::Engine as _;
use thiserror::Error;

use crate::models::{
    BatchItemStatus, CompressionConfig, ImageFormat, PreviewResult, ScannedFile,
};

#[derive(Debug, Error)]
pub enum EngineError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("Unsupported image format: {0}")]
    UnsupportedFormat(String),
    #[error("Decode error: {0}")]
    Decode(String),
    #[error("Resize error: {0}")]
    Resize(String),
    #[error("Encode error: {0}")]
    Encode(String),
    #[error("Output error: {0}")]
    Output(String),
}

pub struct FileCompressionResult {
    pub status: BatchItemStatus,
    pub output_path: String,
    pub output_format: ImageFormat,
    pub original_size: u64,
    pub compressed_size: u64,
    pub width: u32,
    pub height: u32,
    pub saved_bytes: i64,
    pub saved_percent: f64,
    pub warning: Option<String>,
}

pub struct MemoryCompressionResult {
    pub bytes: Vec<u8>,
    pub output_format: ImageFormat,
    pub original_width: u32,
    pub original_height: u32,
    pub width: u32,
    pub height: u32,
    pub warning: Option<String>,
}

/// Compress raw image bytes in memory (useful for previews and unit tests).
pub fn compress_bytes(
    source_bytes: &[u8],
    source_format: ImageFormat,
    config: &CompressionConfig,
) -> Result<MemoryCompressionResult, EngineError> {
    let (decoded, meta) = decode::decode_image_with_metadata(source_bytes, source_format)?;
    let original_width = decoded.width();
    let original_height = decoded.height();

    let (target_w, target_h) =
        resize::compute_target_dimensions(original_width, original_height, config);
    let processed = resize::resize_image(decoded, target_w, target_h)?;

    let out_w = processed.width();
    let out_h = processed.height();
    let target_format = config.target_format.resolve(source_format);

    let encoded = encode::encode_with_config(&processed, target_format, config, &meta)?;

    Ok(MemoryCompressionResult {
        bytes: encoded.bytes,
        output_format: target_format,
        original_width,
        original_height,
        width: out_w,
        height: out_h,
        warning: encoded.warning,
    })
}

/// Full end-to-end compression pipeline for a single queued file on disk.
pub fn compress_file(
    item: &ScannedFile,
    config: &CompressionConfig,
) -> Result<FileCompressionResult, EngineError> {
    let src_path = Path::new(&item.path);
    let source_bytes = std::fs::read(src_path)?;
    let actual_original_size = source_bytes.len() as u64;

    let source_format = decode::detect_format_from_bytes(&source_bytes)
        .or_else(|| decode::detect_format_from_path(src_path))
        .unwrap_or(item.format);

    let (decoded, meta) = decode::decode_image_with_metadata(&source_bytes, source_format)?;
    let orig_dims = (decoded.width(), decoded.height());

    let (target_w, target_h) = resize::compute_target_dimensions(orig_dims.0, orig_dims.1, config);
    let processed = resize::resize_image(decoded, target_w, target_h)?;
    let out_dims = (processed.width(), processed.height());

    let target_format = config.target_format.resolve(source_format);
    let encoded = encode::encode_with_config(&processed, target_format, config, &meta)?;

    let mut effective_item = item.clone();
    effective_item.original_size = actual_original_size;
    effective_item.format = source_format;

    let written = output::write_compressed_output(
        &effective_item,
        target_format,
        &encoded.bytes,
        orig_dims,
        out_dims,
        config,
    )?;

    let (saved_bytes, saved_percent) = compute_savings(actual_original_size, written.final_size);

    Ok(FileCompressionResult {
        status: written.status,
        output_path: written.output_path.to_string_lossy().into_owned(),
        output_format: if written.status == BatchItemStatus::SkippedLarger {
            source_format
        } else {
            target_format
        },
        original_size: actual_original_size,
        compressed_size: written.final_size,
        width: out_dims.0,
        height: out_dims.1,
        saved_bytes,
        saved_percent,
        warning: encoded.warning,
    })
}

/// Compress a single image in memory and return browser-renderable before/after data URLs.
pub fn preview_file(path: &str, config: &CompressionConfig) -> Result<PreviewResult, EngineError> {
    let src_path = Path::new(path);
    let source_bytes = std::fs::read(src_path)?;
    let original_size = source_bytes.len() as u64;

    let original_format = decode::detect_format_from_bytes(&source_bytes)
        .or_else(|| decode::detect_format_from_path(src_path))
        .ok_or_else(|| EngineError::UnsupportedFormat(path.to_string()))?;

    let (decoded, meta) = decode::decode_image_with_metadata(&source_bytes, original_format)?;
    let original_width = decoded.width();
    let original_height = decoded.height();

    // Generate a guaranteed browser-displayable original preview data URL.
    // Re-encode to PNG if source is AVIF (WebView2 may lack AV1 codec) or had non-normal EXIF orientation.
    let original_data_url = if original_format == ImageFormat::Avif || meta.orientation != 1 {
        let png_bytes = encode::encode_display_png(&decoded)?;
        to_data_url(ImageFormat::Png.mime_type(), &png_bytes)
    } else {
        to_data_url(original_format.mime_type(), &source_bytes)
    };

    let (target_w, target_h) =
        resize::compute_target_dimensions(original_width, original_height, config);
    let processed = resize::resize_image(decoded, target_w, target_h)?;
    let width = processed.width();
    let height = processed.height();

    let compressed_format = config.target_format.resolve(original_format);
    let encoded = encode::encode_with_config(&processed, compressed_format, config, &meta)?;
    let compressed_size = encoded.bytes.len() as u64;

    // For AVIF output, decode back and encode a lossless PNG for the visual comparison slider
    // so WebView2 always renders the real compressed pixels accurately while preserving true AVIF byte stats.
    let compressed_data_url = if compressed_format == ImageFormat::Avif {
        let (redecoded, _) = decode::decode_image_with_metadata(&encoded.bytes, ImageFormat::Avif)?;
        let display_png = encode::encode_display_png(&redecoded)?;
        to_data_url(ImageFormat::Png.mime_type(), &display_png)
    } else {
        to_data_url(compressed_format.mime_type(), &encoded.bytes)
    };

    let (saved_bytes, saved_percent) = compute_savings(original_size, compressed_size);

    Ok(PreviewResult {
        original_path: path.to_string(),
        original_data_url,
        compressed_data_url,
        original_format,
        compressed_format,
        original_size,
        compressed_size,
        original_width,
        original_height,
        width,
        height,
        saved_bytes,
        saved_percent,
        warning: encoded.warning,
    })
}

pub fn compute_savings(original_size: u64, compressed_size: u64) -> (i64, f64) {
    let saved_bytes = (original_size as i64) - (compressed_size as i64);
    let saved_percent = if original_size > 0 {
        ((saved_bytes as f64) / (original_size as f64)) * 100.0
    } else {
        0.0
    };
    (saved_bytes, saved_percent)
}

fn to_data_url(mime: &str, bytes: &[u8]) -> String {
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    format!("data:{mime};base64,{b64}")
}
