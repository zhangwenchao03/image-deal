use std::io::Cursor;

use image::DynamicImage;
use img_parts::jpeg::Jpeg;
use img_parts::png::Png;
use img_parts::webp::WebP;
use img_parts::{Bytes, ImageEXIF, ImageICC};

use crate::models::ImageFormat;

const EXIF_HEADER_PREFIX: &[u8] = b"Exif\0\0";

#[derive(Debug, Clone, Default)]
pub struct SourceMetadata {
    /// Raw TIFF-encoded EXIF payload (without leading `Exif\0\0` prefix).
    pub exif: Option<Vec<u8>>,
    /// Raw ICC color profile bytes.
    pub icc: Option<Vec<u8>>,
    /// EXIF Orientation tag value (`1..=8`), defaults to `1` (normal).
    pub orientation: u16,
}

/// Strip optional `Exif\0\0` prefix so callers always work with raw TIFF bytes.
pub fn strip_exif_prefix(data: &[u8]) -> &[u8] {
    if data.starts_with(EXIF_HEADER_PREFIX) {
        &data[EXIF_HEADER_PREFIX.len()..]
    } else {
        data
    }
}

/// Extract EXIF bytes, ICC profile bytes, and EXIF orientation from encoded source bytes.
pub fn extract_metadata(bytes: &[u8], format: ImageFormat) -> SourceMetadata {
    let (raw_exif, icc) = match format {
        ImageFormat::Jpeg => match Jpeg::from_bytes(Bytes::copy_from_slice(bytes)) {
            Ok(jpeg) => (
                jpeg.exif().map(|b| strip_exif_prefix(&b).to_vec()),
                jpeg.icc_profile().map(|b| b.to_vec()),
            ),
            Err(_) => (None, None),
        },
        ImageFormat::Png => match Png::from_bytes(Bytes::copy_from_slice(bytes)) {
            Ok(png) => (
                png.exif().map(|b| strip_exif_prefix(&b).to_vec()),
                png.icc_profile().map(|b| b.to_vec()),
            ),
            Err(_) => (None, None),
        },
        ImageFormat::Webp => match WebP::from_bytes(Bytes::copy_from_slice(bytes)) {
            Ok(webp) => (
                webp.exif().map(|b| strip_exif_prefix(&b).to_vec()),
                webp.icc_profile().map(|b| b.to_vec()),
            ),
            Err(_) => (None, None),
        },
        ImageFormat::Avif => {
            let cfg = zenavif::DecoderConfig::new().prefer_8bit(true);
            match zenavif::ManagedAvifDecoder::new(bytes, &cfg)
                .and_then(|decoder| decoder.probe_info())
            {
                Ok(info) => (
                    info.exif.map(|b| strip_exif_prefix(&b).to_vec()),
                    info.icc_profile,
                ),
                Err(_) => (None, None),
            }
        }
    };

    let orientation = raw_exif
        .as_deref()
        .and_then(parse_exif_orientation_from_raw)
        .or_else(|| parse_exif_orientation_from_container(bytes))
        .unwrap_or(1);

    SourceMetadata {
        exif: raw_exif,
        icc,
        orientation,
    }
}

/// Parse EXIF Orientation tag (1..=8) from raw TIFF EXIF bytes.
pub fn parse_exif_orientation_from_raw(raw_exif: &[u8]) -> Option<u16> {
    let tiff = strip_exif_prefix(raw_exif);
    let exif = exif::Reader::new().read_raw(tiff.to_vec()).ok()?;
    let field = exif.get_field(exif::Tag::Orientation, exif::In::PRIMARY)?;
    let val = field.value.get_uint(0)?;
    if (1..=8).contains(&val) {
        Some(val as u16)
    } else {
        None
    }
}

/// Parse EXIF Orientation tag (1..=8) directly from a container stream (JPEG/PNG/WebP/TIFF).
pub fn parse_exif_orientation_from_container(bytes: &[u8]) -> Option<u16> {
    let mut cursor = Cursor::new(bytes);
    let exif = exif::Reader::new().read_from_container(&mut cursor).ok()?;
    let field = exif.get_field(exif::Tag::Orientation, exif::In::PRIMARY)?;
    let val = field.value.get_uint(0)?;
    if (1..=8).contains(&val) {
        Some(val as u16)
    } else {
        None
    }
}

/// Read EXIF Orientation quickly from a file path using `kamadak-exif` container parsing.
pub fn read_exif_orientation_from_file(path: &std::path::Path) -> u16 {
    let Ok(file) = std::fs::File::open(path) else {
        return 1;
    };
    let mut reader = std::io::BufReader::new(file);
    let Ok(exif) = exif::Reader::new().read_from_container(&mut reader) else {
        return 1;
    };
    exif.get_field(exif::Tag::Orientation, exif::In::PRIMARY)
        .and_then(|f| f.value.get_uint(0))
        .filter(|&v| (1..=8).contains(&v))
        .map(|v| v as u16)
        .unwrap_or(1)
}

/// Returns true if the EXIF orientation swaps width and height (orientations 5..=8).
pub fn orientation_swaps_dimensions(orientation: u16) -> bool {
    matches!(orientation, 5..=8)
}

/// Apply EXIF Orientation (1..=8) to a decoded `DynamicImage` so pixels are upright.
pub fn apply_exif_orientation(img: DynamicImage, orientation: u16) -> DynamicImage {
    match orientation {
        2 => img.fliph(),
        3 => img.rotate180(),
        4 => img.flipv(),
        5 => img.rotate90().fliph(),
        6 => img.rotate90(),
        7 => img.rotate270().fliph(),
        8 => img.rotate270(),
        _ => img,
    }
}

/// Reset the EXIF Orientation tag (0x0112) in raw TIFF bytes to `1` (normal),
/// because the pixel buffer has already been physically rotated upright.
pub fn reset_exif_orientation_to_normal(raw_exif: &[u8]) -> Vec<u8> {
    let mut data = strip_exif_prefix(raw_exif).to_vec();
    if data.len() < 8 {
        return data;
    }

    let is_le = match &data[0..2] {
        b"II" => true,
        b"MM" => false,
        _ => return data,
    };

    let read_u16 = |buf: &[u8], off: usize| -> Option<u16> {
        let slice: [u8; 2] = buf.get(off..off + 2)?.try_into().ok()?;
        Some(if is_le {
            u16::from_le_bytes(slice)
        } else {
            u16::from_be_bytes(slice)
        })
    };

    let read_u32 = |buf: &[u8], off: usize| -> Option<u32> {
        let slice: [u8; 4] = buf.get(off..off + 4)?.try_into().ok()?;
        Some(if is_le {
            u32::from_le_bytes(slice)
        } else {
            u32::from_be_bytes(slice)
        })
    };

    if read_u16(&data, 2) != Some(42) {
        return data;
    }

    let Some(ifd0_offset) = read_u32(&data, 4).map(|v| v as usize) else {
        return data;
    };

    let Some(entry_count) = read_u16(&data, ifd0_offset).map(|v| v as usize) else {
        return data;
    };

    let entries_start = ifd0_offset.saturating_add(2);
    for i in 0..entry_count {
        let entry_off = entries_start.saturating_add(i.saturating_mul(12));
        if entry_off.saturating_add(12) > data.len() {
            break;
        }
        let tag = read_u16(&data, entry_off);
        let field_type = read_u16(&data, entry_off + 2);
        let count = read_u32(&data, entry_off + 4);

        // Tag 0x0112 = Orientation, Type 3 = SHORT (u16), Count = 1
        if tag == Some(0x0112) && field_type == Some(3) && count == Some(1) {
            let one_bytes = if is_le {
                1u16.to_le_bytes()
            } else {
                1u16.to_be_bytes()
            };
            data[entry_off + 8] = one_bytes[0];
            data[entry_off + 9] = one_bytes[1];
            break;
        }
    }

    data
}

/// Re-inject preserved EXIF (already orientation-reset) and/or ICC profile into encoded output bytes.
/// Falls back cleanly to returning `encoded` unchanged if the container refuses the metadata.
pub fn inject_metadata(
    encoded: Vec<u8>,
    format: ImageFormat,
    exif: Option<&[u8]>,
    icc: Option<&[u8]>,
) -> Vec<u8> {
    if exif.is_none() && icc.is_none() {
        return encoded;
    }

    let exif_bytes = exif.map(Bytes::copy_from_slice);
    let icc_bytes = icc.map(Bytes::copy_from_slice);

    match format {
        ImageFormat::Jpeg => {
            if let Ok(mut jpeg) = Jpeg::from_bytes(Bytes::from(encoded.clone())) {
                if let Some(ex) = exif_bytes {
                    jpeg.set_exif(Some(ex));
                }
                if let Some(ic) = icc_bytes {
                    jpeg.set_icc_profile(Some(ic));
                }
                let mut out = Vec::with_capacity(encoded.len() + 1024);
                if jpeg.encoder().write_to(&mut out).is_ok() {
                    return out;
                }
            }
            encoded
        }
        ImageFormat::Png => {
            if let Ok(mut png) = Png::from_bytes(Bytes::from(encoded.clone())) {
                if let Some(ex) = exif_bytes {
                    png.set_exif(Some(ex));
                }
                if let Some(ic) = icc_bytes {
                    png.set_icc_profile(Some(ic));
                }
                let mut out = Vec::with_capacity(encoded.len() + 1024);
                if png.encoder().write_to(&mut out).is_ok() {
                    return out;
                }
            }
            encoded
        }
        ImageFormat::Webp => {
            if let Ok(mut webp) = WebP::from_bytes(Bytes::from(encoded.clone())) {
                if let Some(ex) = exif_bytes {
                    webp.set_exif(Some(ex));
                }
                if let Some(ic) = icc_bytes {
                    webp.set_icc_profile(Some(ic));
                }
                let mut out = Vec::with_capacity(encoded.len() + 1024);
                if webp.encoder().write_to(&mut out).is_ok() {
                    return out;
                }
            }
            encoded
        }
        // AVIF EXIF is injected directly via `ravif::Encoder::with_exif` during encoding.
        ImageFormat::Avif => encoded,
    }
}
