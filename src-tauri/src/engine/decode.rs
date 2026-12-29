use std::path::Path;

use image::{DynamicImage, GrayImage, ImageFormat as ImgCrateFormat, ImageReader, RgbImage, RgbaImage};

use crate::engine::metadata::{
    apply_exif_orientation, extract_metadata, orientation_swaps_dimensions,
    read_exif_orientation_from_file, strip_exif_prefix, SourceMetadata,
};
use crate::engine::EngineError;
use crate::models::ImageFormat;

/// Detect supported `ImageFormat` from a file path's extension (case-insensitive).
pub fn detect_format_from_path(path: &Path) -> Option<ImageFormat> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    match ext.as_str() {
        "jpg" | "jpeg" => Some(ImageFormat::Jpeg),
        "png" => Some(ImageFormat::Png),
        "webp" => Some(ImageFormat::Webp),
        "avif" => Some(ImageFormat::Avif),
        _ => None,
    }
}

/// Detect supported `ImageFormat` from raw file magic bytes.
pub fn detect_format_from_bytes(bytes: &[u8]) -> Option<ImageFormat> {
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return Some(ImageFormat::Jpeg);
    }
    if bytes.len() >= 8 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        return Some(ImageFormat::Png);
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some(ImageFormat::Webp);
    }
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        let header_end = bytes.len().min(64);
        let brand_window = &bytes[8..header_end];
        if brand_window
            .windows(4)
            .any(|w| matches!(w, b"avif" | b"avis" | b"mif1" | b"miaf"))
        {
            return Some(ImageFormat::Avif);
        }
    }
    None
}

/// Efficiently probe upright image `(width, height)` without doing a full pixel decode where possible.
pub fn probe_dimensions(path: &Path, format: ImageFormat) -> Result<(u32, u32), EngineError> {
    match format {
        ImageFormat::Avif => {
            let bytes = std::fs::read(path)?;
            probe_avif_dimensions(&bytes)
        }
        ImageFormat::Jpeg | ImageFormat::Png | ImageFormat::Webp => {
            let reader = ImageReader::open(path)?
                .with_guessed_format()
                .map_err(|e| EngineError::Decode(format!("Failed to detect format: {e}")))?;
            let (w, h) = reader
                .into_dimensions()
                .map_err(|e| EngineError::Decode(format!("Failed to read image dimensions: {e}")))?;

            let orientation = read_exif_orientation_from_file(path);
            if orientation_swaps_dimensions(orientation) {
                Ok((h, w))
            } else {
                Ok((w, h))
            }
        }
    }
}

/// Probe upright dimensions from in-memory bytes (used for clipboard imports and tests).
pub fn probe_dimensions_from_bytes(
    bytes: &[u8],
    format: ImageFormat,
) -> Result<(u32, u32), EngineError> {
    match format {
        ImageFormat::Avif => probe_avif_dimensions(bytes),
        ImageFormat::Jpeg | ImageFormat::Png | ImageFormat::Webp => {
            let cursor = std::io::Cursor::new(bytes);
            let reader = ImageReader::new(cursor)
                .with_guessed_format()
                .map_err(|e| EngineError::Decode(format!("Failed to detect format: {e}")))?;
            let (w, h) = reader
                .into_dimensions()
                .map_err(|e| EngineError::Decode(format!("Failed to read image dimensions: {e}")))?;
            let meta = extract_metadata(bytes, format);
            if orientation_swaps_dimensions(meta.orientation) {
                Ok((h, w))
            } else {
                Ok((w, h))
            }
        }
    }
}

fn probe_avif_dimensions(bytes: &[u8]) -> Result<(u32, u32), EngineError> {
    let cfg = zenavif::DecoderConfig::new().prefer_8bit(true);
    let decoder = zenavif::ManagedAvifDecoder::new(bytes, &cfg)
        .map_err(|e| EngineError::Decode(format!("AVIF parse failed: {e}")))?;

    match decoder.probe_info() {
        Ok(info) => {
            let mut w = info.width;
            let mut h = info.height;
            if let Some(rot) = info.rotation {
                if rot.angle == 1 || rot.angle == 3 {
                    std::mem::swap(&mut w, &mut h);
                }
            } else if let Some(ref exif_bytes) = info.exif {
                if let Some(orient) =
                    crate::engine::metadata::parse_exif_orientation_from_raw(exif_bytes)
                {
                    if orientation_swaps_dimensions(orient) {
                        std::mem::swap(&mut w, &mut h);
                    }
                }
            }
            Ok((w, h))
        }
        Err(_) => {
            // Fallback to full decode if probe_info cannot parse sequence header directly
            let (img, _) = decode_avif(bytes)?;
            Ok((img.width(), img.height()))
        }
    }
}

/// Decode an image from raw bytes, extract its metadata, and auto-apply EXIF/container orientation.
pub fn decode_image_with_metadata(
    bytes: &[u8],
    format: ImageFormat,
) -> Result<(DynamicImage, SourceMetadata), EngineError> {
    match format {
        ImageFormat::Avif => decode_avif(bytes),
        ImageFormat::Jpeg | ImageFormat::Png | ImageFormat::Webp => {
            let metadata = extract_metadata(bytes, format);
            let img_fmt = match format {
                ImageFormat::Jpeg => ImgCrateFormat::Jpeg,
                ImageFormat::Png => ImgCrateFormat::Png,
                ImageFormat::Webp => ImgCrateFormat::WebP,
                ImageFormat::Avif => unreachable!(),
            };

            let decoded = image::load_from_memory_with_format(bytes, img_fmt)
                .or_else(|_| image::load_from_memory(bytes))
                .map_err(|e| EngineError::Decode(format!("Image decode failed: {e}")))?;

            let upright = apply_exif_orientation(decoded, metadata.orientation);
            Ok((upright, metadata))
        }
    }
}

fn decode_avif(bytes: &[u8]) -> Result<(DynamicImage, SourceMetadata), EngineError> {
    let cfg = zenavif::DecoderConfig::new().prefer_8bit(true);
    let mut decoder = zenavif::ManagedAvifDecoder::new(bytes, &cfg)
        .map_err(|e| EngineError::Decode(format!("AVIF decoder init failed: {e}")))?;
    let (pixel_buf, info) = decoder
        .decode_full(&zenavif::Unstoppable)
        .map_err(|e| EngineError::Decode(format!("AVIF decode failed: {e}")))?;

    let mut img = pixel_buf_to_dynamic_image(&pixel_buf)?;

    // Apply container-level AVIF spatial transforms (irot then imir per MIAF / ISO 23000-22)
    let has_container_transform = info.rotation.is_some() || info.mirror.is_some();
    if let Some(rot) = info.rotation {
        // AVIF irot angle is counter-clockwise in 90-degree increments:
        // 1 = 90° CCW (rotate270 CW), 2 = 180°, 3 = 270° CCW (rotate90 CW)
        img = match rot.angle {
            1 => img.rotate270(),
            2 => img.rotate180(),
            3 => img.rotate90(),
            _ => img,
        };
    }
    if let Some(mirror) = info.mirror {
        // AVIF imir axis: 0 = vertical axis (top-to-bottom flip), 1 = horizontal axis (left-to-right flip)
        img = match mirror.axis {
            0 => img.flipv(),
            1 => img.fliph(),
            _ => img,
        };
    }

    let raw_exif = info.exif.map(|b| strip_exif_prefix(&b).to_vec());
    let orientation = raw_exif
        .as_deref()
        .and_then(crate::engine::metadata::parse_exif_orientation_from_raw)
        .unwrap_or(1);

    // If AVIF has no container irot/imir, apply EXIF orientation so rotated AVIFs render upright.
    if !has_container_transform && orientation != 1 {
        img = apply_exif_orientation(img, orientation);
    }

    let metadata = SourceMetadata {
        exif: raw_exif,
        icc: info.icc_profile,
        orientation,
    };

    Ok((img, metadata))
}

fn pixel_buf_to_dynamic_image(buf: &zenavif::PixelBuf) -> Result<DynamicImage, EngineError> {
    let w = buf.width();
    let h = buf.height();
    let row_bytes = buf.row_bytes();
    if w == 0 || h == 0 {
        return Err(EngineError::Decode("Decoded AVIF has zero dimensions".to_string()));
    }

    let bpp = row_bytes / (w as usize);
    let mut tight = Vec::with_capacity(row_bytes * (h as usize));
    for row in buf.rows() {
        tight.extend_from_slice(&row[..row_bytes]);
    }

    match bpp {
        3 => RgbImage::from_raw(w, h, tight)
            .map(DynamicImage::ImageRgb8)
            .ok_or_else(|| EngineError::Decode("Invalid RGB8 buffer dimensions".to_string())),
        4 => RgbaImage::from_raw(w, h, tight)
            .map(DynamicImage::ImageRgba8)
            .ok_or_else(|| EngineError::Decode("Invalid RGBA8 buffer dimensions".to_string())),
        1 => GrayImage::from_raw(w, h, tight)
            .map(DynamicImage::ImageLuma8)
            .ok_or_else(|| EngineError::Decode("Invalid Gray8 buffer dimensions".to_string())),
        // 16-bit fallback if decoder produced 16-bit samples (6 = RGB16, 8 = RGBA16, 2 = Gray16)
        6 => {
            let mut rgb8 = Vec::with_capacity((w as usize) * (h as usize) * 3);
            for chunk in tight.chunks_exact(2) {
                let v = u16::from_ne_bytes([chunk[0], chunk[1]]);
                rgb8.push((v >> 8) as u8);
            }
            RgbImage::from_raw(w, h, rgb8)
                .map(DynamicImage::ImageRgb8)
                .ok_or_else(|| EngineError::Decode("Invalid RGB16->RGB8 buffer".to_string()))
        }
        8 => {
            let mut rgba8 = Vec::with_capacity((w as usize) * (h as usize) * 4);
            for chunk in tight.chunks_exact(2) {
                let v = u16::from_ne_bytes([chunk[0], chunk[1]]);
                rgba8.push((v >> 8) as u8);
            }
            RgbaImage::from_raw(w, h, rgba8)
                .map(DynamicImage::ImageRgba8)
                .ok_or_else(|| EngineError::Decode("Invalid RGBA16->RGBA8 buffer".to_string()))
        }
        2 => {
            let mut gray8 = Vec::with_capacity((w as usize) * (h as usize));
            for chunk in tight.chunks_exact(2) {
                let v = u16::from_ne_bytes([chunk[0], chunk[1]]);
                gray8.push((v >> 8) as u8);
            }
            GrayImage::from_raw(w, h, gray8)
                .map(DynamicImage::ImageLuma8)
                .ok_or_else(|| EngineError::Decode("Invalid Gray16->Gray8 buffer".to_string()))
        }
        other => Err(EngineError::Decode(format!(
            "Unsupported decoded AVIF pixel stride: {other} bytes/pixel"
        ))),
    }
}
