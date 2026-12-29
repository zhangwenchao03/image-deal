use std::io::Cursor;
use std::panic::{catch_unwind, AssertUnwindSafe};

use image::{DynamicImage, ImageFormat as ImgCrateFormat};
use rgb::FromSlice;

use crate::engine::metadata::{inject_metadata, reset_exif_orientation_to_normal, SourceMetadata};
use crate::engine::EngineError;
use crate::models::{CompressionConfig, ImageFormat};

/// Result of encoding an image in memory (including optional warning from target-size mode).
pub struct EncodedResult {
    pub bytes: Vec<u8>,
    pub warning: Option<String>,
}

/// Encode `img` according to `config` (supporting Target File Size binary search when enabled).
pub fn encode_with_config(
    img: &DynamicImage,
    target_format: ImageFormat,
    config: &CompressionConfig,
    metadata: &SourceMetadata,
) -> Result<EncodedResult, EngineError> {
    let exif_to_embed = if config.keep_exif {
        metadata
            .exif
            .as_deref()
            .map(reset_exif_orientation_to_normal)
    } else {
        None
    };
    let icc_to_embed = if config.keep_icc {
        metadata.icc.as_deref()
    } else {
        None
    };

    if config.target_size_enabled {
        let target_bytes = (config.target_size_kb.max(1) as usize).saturating_mul(1024);
        return encode_to_target_size(
            img,
            target_format,
            target_bytes,
            config.target_size_kb.max(1),
            exif_to_embed.as_deref(),
            icc_to_embed,
        );
    }

    let bytes = encode_single(
        img,
        target_format,
        config.quality.clamp(1, 100),
        config.lossless,
        config.png_lossy,
        exif_to_embed.as_deref(),
        icc_to_embed,
    )?;

    Ok(EncodedResult {
        bytes,
        warning: None,
    })
}

/// Binary search quality in `1..=100` (~7 iterations) to find the highest quality
/// whose encoded byte size is `<= target_bytes`.
fn encode_to_target_size(
    img: &DynamicImage,
    target_format: ImageFormat,
    target_bytes: usize,
    target_kb: u32,
    exif: Option<&[u8]>,
    icc: Option<&[u8]>,
) -> Result<EncodedResult, EngineError> {
    // Target size mode always uses lossy search (including PNG palette quantization).
    let mut low: u8 = 1;
    let mut high: u8 = 100;
    let mut best_under: Option<(u8, Vec<u8>)> = None;
    let mut smallest_seen: Option<Vec<u8>> = None;

    while low <= high {
        let mid = low + (high - low) / 2;
        let candidate = encode_single(img, target_format, mid, false, true, exif, icc)?;
        let len = candidate.len();

        let is_smaller = smallest_seen
            .as_ref()
            .is_none_or(|existing| len < existing.len());
        if is_smaller {
            smallest_seen = Some(candidate.clone());
        }

        if len <= target_bytes {
            let replace_best = best_under.as_ref().is_none_or(|(q, _)| mid > *q);
            if replace_best {
                best_under = Some((mid, candidate));
            }
            if mid == 100 {
                break;
            }
            low = mid + 1;
        } else {
            if mid == 1 {
                break;
            }
            high = mid - 1;
        }
    }

    if let Some((_, bytes)) = best_under {
        return Ok(EncodedResult {
            bytes,
            warning: None,
        });
    }

    // Guarantee we tested quality=1 as the absolute minimum if binary search stopped above 1.
    let min_candidate = encode_single(img, target_format, 1, false, true, exif, icc)?;
    let chosen = match smallest_seen {
        Some(prev) if prev.len() <= min_candidate.len() => prev,
        _ => min_candidate,
    };

    if chosen.len() <= target_bytes {
        return Ok(EncodedResult {
            bytes: chosen,
            warning: None,
        });
    }

    let achieved_kb = (chosen.len() as f64) / 1024.0;
    let warning = format!(
        "TARGET_SIZE_UNREACHABLE: target {} KB could not be met at minimum quality (achieved {:.1} KB). Try enabling resize.",
        target_kb, achieved_kb
    );

    Ok(EncodedResult {
        bytes: chosen,
        warning: Some(warning),
    })
}

/// Encode `img` at an explicit `(format, quality, lossless, png_lossy)` with optional metadata.
pub fn encode_single(
    img: &DynamicImage,
    target_format: ImageFormat,
    quality: u8,
    lossless: bool,
    png_lossy: bool,
    exif: Option<&[u8]>,
    icc: Option<&[u8]>,
) -> Result<Vec<u8>, EngineError> {
    let encoded = match target_format {
        ImageFormat::Jpeg => encode_jpeg(img, quality, lossless)?,
        ImageFormat::Png => {
            if lossless || !png_lossy {
                encode_png_lossless(img)?
            } else {
                encode_png_lossy(img, quality)?
            }
        }
        ImageFormat::Webp => encode_webp(img, quality, lossless)?,
        ImageFormat::Avif => encode_avif(img, quality, lossless, exif)?,
    };

    Ok(inject_metadata(encoded, target_format, exif, icc))
}

/// Determine whether an image actually uses non-opaque transparency.
fn has_non_opaque_alpha(img: &DynamicImage) -> bool {
    if !img.color().has_alpha() {
        return false;
    }
    let rgba = img.to_rgba8();
    rgba.pixels().any(|p| p.0[3] < 255)
}

/// Composite RGBA over solid white `#FFFFFF` to produce RGB8 bytes for JPEG.
fn flatten_to_rgb_on_white(img: &DynamicImage) -> (Vec<u8>, u32, u32) {
    if !img.color().has_alpha() {
        let rgb = img.to_rgb8();
        let (w, h) = rgb.dimensions();
        return (rgb.into_raw(), w, h);
    }

    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let mut rgb = Vec::with_capacity((w as usize) * (h as usize) * 3);
    for px in rgba.pixels() {
        let [r, g, b, a] = px.0;
        if a == 255 {
            rgb.push(r);
            rgb.push(g);
            rgb.push(b);
        } else if a == 0 {
            rgb.push(255);
            rgb.push(255);
            rgb.push(255);
        } else {
            let alpha = u16::from(a);
            let inv = 255 - alpha;
            rgb.push(((u16::from(r) * alpha + 255 * inv + 127) / 255) as u8);
            rgb.push(((u16::from(g) * alpha + 255 * inv + 127) / 255) as u8);
            rgb.push(((u16::from(b) * alpha + 255 * inv + 127) / 255) as u8);
        }
    }
    (rgb, w, h)
}

/// Encode JPEG with `mozjpeg` (optimized Huffman tables, progressive scans, 4:4:4 when lossless/high-Q).
fn encode_jpeg(img: &DynamicImage, quality: u8, lossless: bool) -> Result<Vec<u8>, EngineError> {
    let (rgb_bytes, width, height) = flatten_to_rgb_on_white(img);
    let q = if lossless {
        100.0
    } else {
        quality.clamp(1, 100) as f32
    };

    let result = catch_unwind(AssertUnwindSafe(|| -> Result<Vec<u8>, String> {
        let mut comp = mozjpeg::Compress::new(mozjpeg::ColorSpace::JCS_RGB);
        comp.set_size(width as usize, height as usize);
        comp.set_quality(q);
        comp.set_optimize_coding(true);
        comp.set_progressive_mode();
        comp.set_optimize_scans(true);
        if lossless || quality >= 90 {
            comp.set_chroma_sampling_pixel_sizes((1, 1), (1, 1));
        }

        let mut started = comp
            .start_compress(Vec::new())
            .map_err(|e| format!("mozjpeg start_compress failed: {e}"))?;
        started
            .write_scanlines(&rgb_bytes)
            .map_err(|e| format!("mozjpeg write_scanlines failed: {e}"))?;
        started
            .finish()
            .map_err(|e| format!("mozjpeg finish failed: {e}"))
    }));

    match result {
        Ok(Ok(bytes)) => Ok(bytes),
        Ok(Err(msg)) => Err(EngineError::Encode(msg)),
        Err(_) => Err(EngineError::Encode(
            "mozjpeg panicked during JPEG encoding".to_string(),
        )),
    }
}

/// Encode lossless PNG and squeeze with `oxipng` (preset level 2 balanced speed).
fn encode_png_lossless(img: &DynamicImage) -> Result<Vec<u8>, EngineError> {
    let (w, h) = (img.width(), img.height());
    let raw = if has_non_opaque_alpha(img) {
        let rgba = img.to_rgba8();
        oxipng::RawImage::new(
            w,
            h,
            oxipng::ColorType::RGBA,
            oxipng::BitDepth::Eight,
            rgba.into_raw(),
        )
    } else {
        let rgb = img.to_rgb8();
        oxipng::RawImage::new(
            w,
            h,
            oxipng::ColorType::RGB {
                transparent_color: None,
            },
            oxipng::BitDepth::Eight,
            rgb.into_raw(),
        )
    }
    .map_err(|e| EngineError::Encode(format!("oxipng RawImage creation failed: {e}")))?;

    let mut opts = oxipng::Options::from_preset(2);
    opts.strip = oxipng::StripChunks::Safe;

    raw.create_optimized_png(&opts)
        .map_err(|e| EngineError::Encode(format!("oxipng lossless compression failed: {e}")))
}

/// TinyPNG-style lossy PNG: palette quantization via `imagequant`, then indexed PLTE+tRNS
/// optimized through `oxipng`.
fn encode_png_lossy(img: &DynamicImage, quality: u8) -> Result<Vec<u8>, EngineError> {
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let pixels_rgba: Vec<imagequant::RGBA> = rgba
        .pixels()
        .map(|p| imagequant::RGBA::new(p.0[0], p.0[1], p.0[2], p.0[3]))
        .collect();

    let max_q = quality.clamp(1, 100);
    let min_q = max_q.saturating_sub(25);
    // Scale maximum palette size down smoothly at very low quality values so target-size mode
    // has real compression leverage on PNGs.
    let max_colors: u32 = if max_q >= 50 {
        256
    } else {
        (8 + ((max_q as u32) * 248) / 50).clamp(8, 256)
    };

    let run_quant = |min_quality: u8, max_quality: u8, colors: u32| -> Result<(Vec<imagequant::RGBA>, Vec<u8>), imagequant::Error> {
        let mut liq = imagequant::new();
        liq.set_speed(4)?;
        liq.set_max_colors(colors)?;
        liq.set_quality(min_quality, max_quality)?;
        let mut liq_img = liq.new_image_borrowed(&pixels_rgba, w as usize, h as usize, 0.0)?;
        let mut res = liq.quantize(&mut liq_img)?;
        res.set_dithering_level(0.85)?;
        res.remapped(&mut liq_img)
    };

    let (palette, indexed_pixels) = match run_quant(min_q, max_q, max_colors) {
        Ok(res) => res,
        Err(_) => run_quant(0, max_q, max_colors)
            .map_err(|e| EngineError::Encode(format!("imagequant quantization failed: {e}")))?,
    };

    let oxipng_palette: Vec<oxipng::RGBA8> = palette
        .into_iter()
        .map(|c| oxipng::RGBA8::new(c.r, c.g, c.b, c.a))
        .collect();

    let raw = oxipng::RawImage::new(
        w,
        h,
        oxipng::ColorType::Indexed {
            palette: oxipng_palette,
        },
        oxipng::BitDepth::Eight,
        indexed_pixels,
    )
    .map_err(|e| EngineError::Encode(format!("oxipng indexed RawImage failed: {e}")))?;

    let mut opts = oxipng::Options::from_preset(2);
    opts.strip = oxipng::StripChunks::Safe;

    raw.create_optimized_png(&opts)
        .map_err(|e| EngineError::Encode(format!("oxipng optimization of quantized PNG failed: {e}")))
}

/// Encode WebP via `webp` crate (supports lossless and lossy for both RGB and RGBA).
fn encode_webp(img: &DynamicImage, quality: u8, lossless: bool) -> Result<Vec<u8>, EngineError> {
    let q = if lossless {
        75.0
    } else {
        quality.clamp(1, 100) as f32
    };

    if has_non_opaque_alpha(img) {
        let rgba = img.to_rgba8();
        let (w, h) = rgba.dimensions();
        let encoder = webp::Encoder::from_rgba(rgba.as_raw(), w, h);
        let mem = encoder
            .encode_simple(lossless, q)
            .map_err(|e| EngineError::Encode(format!("WebP RGBA encode failed: {e:?}")))?;
        Ok(mem.to_vec())
    } else {
        let rgb = img.to_rgb8();
        let (w, h) = rgb.dimensions();
        let encoder = webp::Encoder::from_rgb(rgb.as_raw(), w, h);
        let mem = encoder
            .encode_simple(lossless, q)
            .map_err(|e| EngineError::Encode(format!("WebP RGB encode failed: {e:?}")))?;
        Ok(mem.to_vec())
    }
}

/// Encode AVIF via `ravif` crate (supports RGB & RGBA + optional EXIF embedding).
fn encode_avif(
    img: &DynamicImage,
    quality: u8,
    lossless: bool,
    exif: Option<&[u8]>,
) -> Result<Vec<u8>, EngineError> {
    let q = if lossless {
        100.0
    } else {
        quality.clamp(1, 100) as f32
    };
    let alpha_q = if lossless {
        100.0
    } else {
        (q * 0.9 + 10.0).clamp(1.0, 100.0)
    };

    let mut encoder = ravif::Encoder::new()
        .with_quality(q)
        .with_alpha_quality(alpha_q)
        .with_speed(6)
        .with_num_threads(Some(1));

    if let Some(exif_bytes) = exif {
        encoder = encoder.with_exif(exif_bytes);
    }

    let encoded = if has_non_opaque_alpha(img) {
        let rgba = img.to_rgba8();
        let (w, h) = rgba.dimensions();
        let buf = ravif::Img::new(rgba.as_raw().as_rgba(), w as usize, h as usize);
        encoder
            .encode_rgba(buf)
            .map_err(|e| EngineError::Encode(format!("AVIF RGBA encode failed: {e}")))?
    } else {
        let rgb = img.to_rgb8();
        let (w, h) = rgb.dimensions();
        let buf = ravif::Img::new(rgb.as_raw().as_rgb(), w as usize, h as usize);
        encoder
            .encode_rgb(buf)
            .map_err(|e| EngineError::Encode(format!("AVIF RGB encode failed: {e}")))?
    };

    Ok(encoded.avif_file)
}

/// Fast PNG encoding used strictly for rendering displayable preview data URLs (e.g. AVIF previews).
pub fn encode_display_png(img: &DynamicImage) -> Result<Vec<u8>, EngineError> {
    let mut cursor = Cursor::new(Vec::new());
    img.write_to(&mut cursor, ImgCrateFormat::Png)
        .map_err(|e| EngineError::Encode(format!("Preview PNG encode failed: {e}")))?;
    Ok(cursor.into_inner())
}
