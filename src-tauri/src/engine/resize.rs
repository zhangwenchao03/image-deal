use fast_image_resize::images::Image as FirImage;
use fast_image_resize::{FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};
use image::{DynamicImage, RgbImage, RgbaImage};

use crate::engine::EngineError;
use crate::models::{CompressionConfig, ResizeMode};

/// Compute target `(width, height)` for the given source dimensions and config.
pub fn compute_target_dimensions(
    orig_w: u32,
    orig_h: u32,
    config: &CompressionConfig,
) -> (u32, u32) {
    if !config.resize_enabled || orig_w == 0 || orig_h == 0 {
        return (orig_w, orig_h);
    }

    let raw_scale = match config.resize_mode {
        ResizeMode::MaxDimensions => {
            let w_scale = if config.max_width > 0 {
                Some(config.max_width as f64 / orig_w as f64)
            } else {
                None
            };
            let h_scale = if config.max_height > 0 {
                Some(config.max_height as f64 / orig_h as f64)
            } else {
                None
            };
            match (w_scale, h_scale) {
                (Some(ws), Some(hs)) => ws.min(hs),
                (Some(ws), None) => ws,
                (None, Some(hs)) => hs,
                (None, None) => 1.0,
            }
        }
        ResizeMode::Percentage => (config.scale_percent.clamp(1, 200) as f64) / 100.0,
    };

    let scale = if config.allow_upscale {
        raw_scale
    } else {
        raw_scale.min(1.0)
    };

    if (scale - 1.0).abs() < 1e-6 {
        return (orig_w, orig_h);
    }

    let target_w = ((orig_w as f64) * scale).round().max(1.0) as u32;
    let target_h = ((orig_h as f64) * scale).round().max(1.0) as u32;

    if !config.allow_upscale && target_w >= orig_w && target_h >= orig_h {
        return (orig_w, orig_h);
    }

    (target_w, target_h)
}

/// Returns true if the image's color type carries an alpha channel.
pub fn image_has_alpha(img: &DynamicImage) -> bool {
    img.color().has_alpha()
}

/// Resize a `DynamicImage` using `fast_image_resize` with Lanczos3 convolution
/// and proper alpha premultiplication/unpremultiplication (`mul_div_alpha: true`)
/// so transparent edges have no dark halos.
pub fn resize_image(
    img: DynamicImage,
    target_w: u32,
    target_h: u32,
) -> Result<DynamicImage, EngineError> {
    if img.width() == target_w && img.height() == target_h {
        return Ok(img);
    }

    let options = ResizeOptions::new()
        .resize_alg(ResizeAlg::Convolution(FilterType::Lanczos3))
        .use_alpha(true);
    let mut resizer = Resizer::new();

    if image_has_alpha(&img) {
        let rgba = img.to_rgba8();
        let src_w = rgba.width();
        let src_h = rgba.height();
        let src = FirImage::from_vec_u8(src_w, src_h, rgba.into_raw(), PixelType::U8x4)
            .map_err(|e| EngineError::Resize(format!("Failed to prepare RGBA resize source: {e}")))?;
        let mut dst = FirImage::new(target_w, target_h, PixelType::U8x4);
        resizer
            .resize(&src, &mut dst, Some(&options))
            .map_err(|e| EngineError::Resize(format!("RGBA resize failed: {e}")))?;
        let out = RgbaImage::from_raw(target_w, target_h, dst.into_vec())
            .ok_or_else(|| EngineError::Resize("Failed to construct resized RGBA image".to_string()))?;
        Ok(DynamicImage::ImageRgba8(out))
    } else {
        let rgb = img.to_rgb8();
        let src_w = rgb.width();
        let src_h = rgb.height();
        let src = FirImage::from_vec_u8(src_w, src_h, rgb.into_raw(), PixelType::U8x3)
            .map_err(|e| EngineError::Resize(format!("Failed to prepare RGB resize source: {e}")))?;
        let mut dst = FirImage::new(target_w, target_h, PixelType::U8x3);
        resizer
            .resize(&src, &mut dst, Some(&options))
            .map_err(|e| EngineError::Resize(format!("RGB resize failed: {e}")))?;
        let out = RgbImage::from_raw(target_w, target_h, dst.into_vec())
            .ok_or_else(|| EngineError::Resize("Failed to construct resized RGB image".to_string()))?;
        Ok(DynamicImage::ImageRgb8(out))
    }
}
