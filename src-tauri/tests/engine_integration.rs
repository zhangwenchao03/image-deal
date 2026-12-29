use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};

use base64::Engine as _;
use image::{DynamicImage, ImageFormat as ImgCrateFormat, Rgb, RgbImage, Rgba, RgbaImage};
use img_parts::jpeg::Jpeg;
use img_parts::{Bytes, ImageEXIF, ImageICC};
use uuid::Uuid;

use pixpress_lib::commands::scan::{import_clipboard_image_sync, scan_paths_sync};
use pixpress_lib::engine;
use pixpress_lib::engine::decode::{detect_format_from_bytes, probe_dimensions};
use pixpress_lib::engine::metadata::{
    extract_metadata, parse_exif_orientation_from_raw, reset_exif_orientation_to_normal,
};
use pixpress_lib::models::{
    builtin_preset_ids, AppSettings, BatchItemStatus, CompressionConfig, CompressionPreset,
    ImageFormat, Language, OutputMode, ResizeMode, ScannedFile, TargetFormat, ThemeMode,
};
use pixpress_lib::storage;

struct TempDirGuard(PathBuf);

impl TempDirGuard {
    fn new(label: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "pixpress_test_{}_{}",
            label,
            Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).expect("create temp test dir");
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Deterministic high-detail synthetic RGB image (smooth gradients + texture).
fn make_synthetic_rgb(width: u32, height: u32) -> DynamicImage {
    let mut img = RgbImage::new(width, height);
    for y in 0..height {
        for x in 0..width {
            let r = ((x * 255) / width.max(1)) as u8;
            let g = ((y * 255) / height.max(1)) as u8;
            let b = (((x ^ y) * 7 + (x.wrapping_mul(13) ^ y.wrapping_mul(17))) & 0xFF) as u8;
            img.put_pixel(x, y, Rgb([r, g, b]));
        }
    }
    DynamicImage::ImageRgb8(img)
}

/// Deterministic synthetic RGBA image with opaque, semi-transparent, and fully transparent regions
/// plus realistic multi-frequency texture (representing real photographic/UI PNG content).
fn make_synthetic_rgba(width: u32, height: u32) -> DynamicImage {
    let mut img = RgbaImage::new(width, height);
    let mut state: u64 = 0x1234_5678_9ABC_DEF0;
    let mut jitter = || -> i16 {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        ((state & 0x1F) as i16) - 16
    };
    for y in 0..height {
        for x in 0..width {
            let base_r = ((x * 255) / width.max(1)) as i16;
            let base_g = ((y * 255) / height.max(1)) as i16;
            let wave = (((x * 5 + y * 3) % 64) as i16) * 2;
            let r = (base_r + jitter()).clamp(0, 255) as u8;
            let g = (base_g + jitter()).clamp(0, 255) as u8;
            let b = (80 + wave + jitter()).clamp(0, 255) as u8;
            let a = if x < width / 4 {
                0u8
            } else if x < width / 2 {
                128u8
            } else {
                255u8
            };
            img.put_pixel(x, y, Rgba([r, g, b, a]));
        }
    }
    DynamicImage::ImageRgba8(img)
}

/// Deterministic pseudo-random high-entropy RGB image (hard to compress to tiny byte budgets).
fn make_noisy_rgb(width: u32, height: u32) -> DynamicImage {
    let mut img = RgbImage::new(width, height);
    let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut next_u8 = || -> u8 {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state & 0xFF) as u8
    };
    for y in 0..height {
        for x in 0..width {
            img.put_pixel(x, y, Rgb([next_u8(), next_u8(), next_u8()]));
        }
    }
    DynamicImage::ImageRgb8(img)
}

fn encode_test_png(img: &DynamicImage) -> Vec<u8> {
    let mut buf = Cursor::new(Vec::new());
    img.write_to(&mut buf, ImgCrateFormat::Png)
        .expect("encode test png");
    buf.into_inner()
}

/// Build a minimal valid little-endian TIFF EXIF block containing Orientation = `orientation`.
fn build_minimal_exif_tiff(orientation: u16) -> Vec<u8> {
    let mut tiff = Vec::new();
    // TIFF Header: Little-Endian "II", magic 42, IFD0 offset = 8
    tiff.extend_from_slice(b"II");
    tiff.extend_from_slice(&42u16.to_le_bytes());
    tiff.extend_from_slice(&8u32.to_le_bytes());
    // IFD0: 1 entry
    tiff.extend_from_slice(&1u16.to_le_bytes());
    // Tag 0x0112 (Orientation), Type 3 (SHORT), Count 1, Value = orientation
    tiff.extend_from_slice(&0x0112u16.to_le_bytes());
    tiff.extend_from_slice(&3u16.to_le_bytes());
    tiff.extend_from_slice(&1u32.to_le_bytes());
    tiff.extend_from_slice(&orientation.to_le_bytes());
    tiff.extend_from_slice(&0u16.to_le_bytes());
    // Next IFD offset = 0
    tiff.extend_from_slice(&0u32.to_le_bytes());
    tiff
}

fn make_scanned_file(path: &Path, root_dir: &Path, format: ImageFormat, w: u32, h: u32) -> ScannedFile {
    let size = fs::metadata(path).expect("metadata").len();
    let name = path
        .file_name()
        .unwrap()
        .to_string_lossy()
        .into_owned();
    let rel = path
        .strip_prefix(root_dir)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/");
    ScannedFile {
        id: Uuid::new_v4().to_string(),
        path: path.to_string_lossy().into_owned(),
        relative_path: rel,
        root_dir: root_dir.to_string_lossy().into_owned(),
        name,
        format,
        original_size: size,
        width: w,
        height: h,
    }
}

#[test]
fn test_all_four_formats_and_cross_conversion() {
    let rgb_png = encode_test_png(&make_synthetic_rgb(160, 120));
    let rgba_png = encode_test_png(&make_synthetic_rgba(160, 120));

    // 1. JPEG (lossy + lossless + RGBA composited over white)
    let mut cfg = CompressionConfig::default();
    cfg.target_format = TargetFormat::Jpeg;
    cfg.quality = 78;
    let jpg_from_rgb = engine::compress_bytes(&rgb_png, ImageFormat::Png, &cfg).expect("jpeg rgb");
    assert_eq!(detect_format_from_bytes(&jpg_from_rgb.bytes), Some(ImageFormat::Jpeg));
    assert_eq!((jpg_from_rgb.width, jpg_from_rgb.height), (160, 120));

    let jpg_from_rgba = engine::compress_bytes(&rgba_png, ImageFormat::Png, &cfg).expect("jpeg rgba");
    let (decoded_jpg, _) =
        engine::decode::decode_image_with_metadata(&jpg_from_rgba.bytes, ImageFormat::Jpeg)
            .expect("decode jpeg");
    // Transparent region (x=0) should be composited over white (#FFFFFF)
    let px = decoded_jpg.to_rgb8().get_pixel(2, 2).0;
    assert!(px[0] > 245 && px[1] > 245 && px[2] > 245, "Expected white composite, got {px:?}");

    cfg.lossless = true;
    let jpg_lossless = engine::compress_bytes(&rgb_png, ImageFormat::Png, &cfg).expect("jpeg q100");
    assert!(jpg_lossless.bytes.len() > jpg_from_rgb.bytes.len());

    // 2. PNG Lossless (oxipng) & Lossy (imagequant + oxipng)
    let mut png_lossless_cfg = CompressionConfig::default();
    png_lossless_cfg.target_format = TargetFormat::Png;
    png_lossless_cfg.lossless = true;
    let png_ll = engine::compress_bytes(&rgba_png, ImageFormat::Png, &png_lossless_cfg)
        .expect("png lossless");
    assert_eq!(detect_format_from_bytes(&png_ll.bytes), Some(ImageFormat::Png));
    let (dec_ll, _) =
        engine::decode::decode_image_with_metadata(&png_ll.bytes, ImageFormat::Png).unwrap();
    assert!(dec_ll.color().has_alpha());
    assert_eq!(dec_ll.to_rgba8().get_pixel(2, 2).0[3], 0);

    let mut png_lossy_cfg = CompressionConfig::default();
    png_lossy_cfg.target_format = TargetFormat::Png;
    png_lossy_cfg.lossless = false;
    png_lossy_cfg.png_lossy = true;
    png_lossy_cfg.quality = 75;
    let png_quant = engine::compress_bytes(&rgba_png, ImageFormat::Png, &png_lossy_cfg)
        .expect("png lossy");
    assert_eq!(detect_format_from_bytes(&png_quant.bytes), Some(ImageFormat::Png));
    assert!(
        png_quant.bytes.len() < png_ll.bytes.len(),
        "Quantized PNG ({}) should be smaller than lossless PNG ({})",
        png_quant.bytes.len(),
        png_ll.bytes.len()
    );
    let (dec_quant, _) =
        engine::decode::decode_image_with_metadata(&png_quant.bytes, ImageFormat::Png).unwrap();
    assert_eq!((dec_quant.width(), dec_quant.height()), (160, 120));
    assert_eq!(dec_quant.to_rgba8().get_pixel(2, 2).0[3], 0);

    // 3. WebP (lossy + lossless, RGB & RGBA)
    let mut webp_cfg = CompressionConfig::default();
    webp_cfg.target_format = TargetFormat::Webp;
    webp_cfg.quality = 75;
    let webp_lossy = engine::compress_bytes(&rgba_png, ImageFormat::Png, &webp_cfg).expect("webp lossy");
    assert_eq!(detect_format_from_bytes(&webp_lossy.bytes), Some(ImageFormat::Webp));
    let (dec_webp, _) =
        engine::decode::decode_image_with_metadata(&webp_lossy.bytes, ImageFormat::Webp).unwrap();
    assert_eq!((dec_webp.width(), dec_webp.height()), (160, 120));

    webp_cfg.lossless = true;
    let webp_ll = engine::compress_bytes(&rgba_png, ImageFormat::Png, &webp_cfg).expect("webp lossless");
    assert_eq!(detect_format_from_bytes(&webp_ll.bytes), Some(ImageFormat::Webp));

    // 4. AVIF (ravif encode + zenavif decode, RGB & RGBA + cross-convert back to PNG)
    let mut avif_cfg = CompressionConfig::default();
    avif_cfg.target_format = TargetFormat::Avif;
    avif_cfg.quality = 70;
    let avif_rgb = engine::compress_bytes(&rgb_png, ImageFormat::Png, &avif_cfg).expect("avif rgb");
    assert_eq!(detect_format_from_bytes(&avif_rgb.bytes), Some(ImageFormat::Avif));
    let (dec_avif_rgb, _) =
        engine::decode::decode_image_with_metadata(&avif_rgb.bytes, ImageFormat::Avif)
            .expect("zenavif decode rgb");
    assert_eq!((dec_avif_rgb.width(), dec_avif_rgb.height()), (160, 120));

    let avif_rgba = engine::compress_bytes(&rgba_png, ImageFormat::Png, &avif_cfg).expect("avif rgba");
    let (dec_avif_rgba, _) =
        engine::decode::decode_image_with_metadata(&avif_rgba.bytes, ImageFormat::Avif)
            .expect("zenavif decode rgba");
    assert_eq!((dec_avif_rgba.width(), dec_avif_rgba.height()), (160, 120));
    assert!(dec_avif_rgba.color().has_alpha());

    // Cross-format AVIF -> WebP
    let mut avif_to_webp = CompressionConfig::default();
    avif_to_webp.target_format = TargetFormat::Webp;
    let converted = engine::compress_bytes(&avif_rgb.bytes, ImageFormat::Avif, &avif_to_webp)
        .expect("avif -> webp");
    assert_eq!(detect_format_from_bytes(&converted.bytes), Some(ImageFormat::Webp));
    assert_eq!((converted.width, converted.height), (160, 120));
}

#[test]
fn test_exif_orientation_auto_apply_and_metadata_preservation() {
    let tmp = TempDirGuard::new("exif_icc");
    // Create a 40x20 JPEG with EXIF Orientation = 6 (90° CW -> becomes 20x40 upright) + mock ICC
    let base_img = make_synthetic_rgb(40, 20);
    let base_cfg = CompressionConfig {
        target_format: TargetFormat::Jpeg,
        quality: 90,
        ..CompressionConfig::default()
    };
    let png_bytes = encode_test_png(&base_img);
    let raw_jpg = engine::compress_bytes(&png_bytes, ImageFormat::Png, &base_cfg)
        .expect("base jpg")
        .bytes;

    let exif_orient6 = build_minimal_exif_tiff(6);
    assert_eq!(parse_exif_orientation_from_raw(&exif_orient6), Some(6));
    let reset_exif = reset_exif_orientation_to_normal(&exif_orient6);
    assert_eq!(parse_exif_orientation_from_raw(&reset_exif), Some(1));

    let mock_icc = b"MOCK_ICC_PROFILE_BYTES_FOR_TESTING_1234567890".to_vec();

    let mut jpeg_container = Jpeg::from_bytes(Bytes::from(raw_jpg)).expect("parse jpeg");
    jpeg_container.set_exif(Some(Bytes::from(exif_orient6)));
    jpeg_container.set_icc_profile(Some(Bytes::from(mock_icc.clone())));
    let mut oriented_jpg = Vec::new();
    jpeg_container
        .encoder()
        .write_to(&mut oriented_jpg)
        .expect("write oriented jpeg");

    let file_path = tmp.path().join("rotated.jpg");
    fs::write(&file_path, &oriented_jpg).unwrap();

    // Fast dimension probing must reflect upright rotated dimensions (20x40).
    let (pw, ph) = probe_dimensions(&file_path, ImageFormat::Jpeg).expect("probe rotated");
    assert_eq!((pw, ph), (20, 40));

    // Case A: Default config -> strips EXIF, preserves ICC, pixels rotated to 20x40.
    let default_cfg = CompressionConfig::default();
    let res_strip = engine::compress_bytes(&oriented_jpg, ImageFormat::Jpeg, &default_cfg)
        .expect("compress default");
    assert_eq!((res_strip.width, res_strip.height), (20, 40));
    let meta_strip = extract_metadata(&res_strip.bytes, ImageFormat::Jpeg);
    assert!(meta_strip.exif.is_none(), "EXIF should be stripped by default");
    assert_eq!(meta_strip.icc.as_deref(), Some(mock_icc.as_slice()));

    // Case B: keep_exif = true, keep_icc = true -> preserves EXIF with Orientation reset to 1!
    let mut keep_cfg = CompressionConfig::default();
    keep_cfg.keep_exif = true;
    keep_cfg.keep_icc = true;
    let res_keep = engine::compress_bytes(&oriented_jpg, ImageFormat::Jpeg, &keep_cfg)
        .expect("compress keep exif");
    assert_eq!((res_keep.width, res_keep.height), (20, 40));
    let meta_keep = extract_metadata(&res_keep.bytes, ImageFormat::Jpeg);
    assert!(meta_keep.exif.is_some(), "EXIF should be preserved");
    assert_eq!(
        meta_keep.orientation, 1,
        "Preserved EXIF orientation must be reset to 1 after applying rotation"
    );
    assert_eq!(meta_keep.icc.as_deref(), Some(mock_icc.as_slice()));

    // Case C: Convert to WebP while preserving EXIF & ICC
    keep_cfg.target_format = TargetFormat::Webp;
    let res_webp = engine::compress_bytes(&oriented_jpg, ImageFormat::Jpeg, &keep_cfg)
        .expect("convert webp keep meta");
    let meta_webp = extract_metadata(&res_webp.bytes, ImageFormat::Webp);
    assert!(meta_webp.exif.is_some());
    assert_eq!(meta_webp.orientation, 1);
    assert_eq!(meta_webp.icc.as_deref(), Some(mock_icc.as_slice()));
}

#[test]
fn test_resize_modes_and_upscale_guard() {
    let png_bytes = encode_test_png(&make_synthetic_rgba(200, 100));

    // MaxDimensions: constrain width=100, height=0 (unconstrained) -> 100x50
    let mut cfg = CompressionConfig::default();
    cfg.resize_enabled = true;
    cfg.resize_mode = ResizeMode::MaxDimensions;
    cfg.max_width = 100;
    cfg.max_height = 0;
    let res = engine::compress_bytes(&png_bytes, ImageFormat::Png, &cfg).unwrap();
    assert_eq!((res.width, res.height), (100, 50));

    // MaxDimensions: allow_upscale = false with larger bounds -> stays 200x100
    cfg.max_width = 500;
    cfg.max_height = 500;
    cfg.allow_upscale = false;
    let res_no_up = engine::compress_bytes(&png_bytes, ImageFormat::Png, &cfg).unwrap();
    assert_eq!((res_no_up.width, res_no_up.height), (200, 100));

    // Percentage: 50% -> 100x50
    cfg.resize_mode = ResizeMode::Percentage;
    cfg.scale_percent = 50;
    let res_pct = engine::compress_bytes(&png_bytes, ImageFormat::Png, &cfg).unwrap();
    assert_eq!((res_pct.width, res_pct.height), (100, 50));

    // Percentage: 150% with allow_upscale = false -> stays 200x100
    cfg.scale_percent = 150;
    cfg.allow_upscale = false;
    let res_pct_no_up = engine::compress_bytes(&png_bytes, ImageFormat::Png, &cfg).unwrap();
    assert_eq!((res_pct_no_up.width, res_pct_no_up.height), (200, 100));

    // Percentage: 150% with allow_upscale = true -> 300x150
    cfg.allow_upscale = true;
    let res_pct_up = engine::compress_bytes(&png_bytes, ImageFormat::Png, &cfg).unwrap();
    assert_eq!((res_pct_up.width, res_pct_up.height), (300, 150));
}

#[test]
fn test_target_file_size_achievable_and_unreachable() {
    // Achievable target size on a 320x240 noisy JPEG
    let noisy_png = encode_test_png(&make_noisy_rgb(320, 240));
    let mut cfg = CompressionConfig::default();
    cfg.target_format = TargetFormat::Jpeg;
    cfg.target_size_enabled = true;
    cfg.target_size_kb = 18; // easily reachable for 320x240 JPEG

    let ok_res = engine::compress_bytes(&noisy_png, ImageFormat::Png, &cfg).expect("target ok");
    assert!(
        ok_res.bytes.len() <= 18 * 1024,
        "Expected <= {} bytes, got {}",
        18 * 1024,
        ok_res.bytes.len()
    );
    assert!(ok_res.warning.is_none(), "Unexpected warning: {:?}", ok_res.warning);

    // Unreachable target size: 1 KB on a 512x512 noisy image
    let huge_noisy_png = encode_test_png(&make_noisy_rgb(512, 512));
    cfg.target_size_kb = 1;
    let warn_res =
        engine::compress_bytes(&huge_noisy_png, ImageFormat::Png, &cfg).expect("target warn");
    assert!(
        warn_res.warning.as_deref().is_some_and(|w| w.contains("TARGET_SIZE_UNREACHABLE")),
        "Expected TARGET_SIZE_UNREACHABLE warning, got {:?}",
        warn_res.warning
    );

    // PNG target file size automatically uses lossy quantization even if `lossless: true` was set
    let textured_rgba_png = encode_test_png(&make_synthetic_rgba(200, 150));
    let mut png_target_cfg = CompressionConfig::default();
    png_target_cfg.target_format = TargetFormat::Png;
    png_target_cfg.lossless = true;
    png_target_cfg.target_size_enabled = true;
    png_target_cfg.target_size_kb = 25;
    let png_target_res = engine::compress_bytes(&textured_rgba_png, ImageFormat::Png, &png_target_cfg)
        .expect("png target ok");
    assert!(
        png_target_res.bytes.len() <= 25 * 1024,
        "Expected PNG <= 25KB, got {} bytes",
        png_target_res.bytes.len()
    );
    assert!(png_target_res.warning.is_none());
}

#[test]
fn test_anti_bloat_guard_and_output_modes() {
    let tmp = TempDirGuard::new("output_modes");
    let src_root = tmp.path().join("input");
    let nested = src_root.join("photos").join("2026");
    fs::create_dir_all(&nested).unwrap();

    // Create a heavily compressed tiny JPEG (Q15) to trigger anti-bloat when re-compressed at Q98
    let base_png = encode_test_png(&make_synthetic_rgb(160, 120));
    let tiny_jpg = engine::compress_bytes(
        &base_png,
        ImageFormat::Png,
        &CompressionConfig {
            target_format: TargetFormat::Jpeg,
            quality: 15,
            ..CompressionConfig::default()
        },
    )
    .unwrap()
    .bytes;

    let tiny_path = nested.join("already_small.jpg");
    fs::write(&tiny_path, &tiny_jpg).unwrap();
    let scanned_tiny = make_scanned_file(&tiny_path, &src_root, ImageFormat::Jpeg, 160, 120);

    // 1. Anti-bloat in Directory mode: status = SkippedLarger, smaller original copied to output
    let out_dir = tmp.path().join("out_dir");
    let mut cfg = CompressionConfig::default();
    cfg.target_format = TargetFormat::Original;
    cfg.quality = 98;
    cfg.keep_original_if_larger = true;
    cfg.output_mode = OutputMode::Directory;
    cfg.output_dir = out_dir.to_string_lossy().into_owned();
    cfg.preserve_folder_structure = true;

    let bloat_dir_res = engine::compress_file(&scanned_tiny, &cfg).expect("anti-bloat dir");
    assert_eq!(bloat_dir_res.status, BatchItemStatus::SkippedLarger);
    assert_eq!(bloat_dir_res.compressed_size, scanned_tiny.original_size);
    assert_eq!(bloat_dir_res.saved_bytes, 0);
    let expected_nested = out_dir.join("photos").join("2026").join("already_small.jpg");
    assert!(expected_nested.exists(), "Original should be copied into output folder");
    assert_eq!(fs::read(&expected_nested).unwrap(), tiny_jpg);

    // 2. Anti-bloat in Overwrite mode: status = SkippedLarger, original file untouched
    cfg.output_mode = OutputMode::Overwrite;
    cfg.move_to_trash_on_overwrite = false;
    let bloat_ow_res = engine::compress_file(&scanned_tiny, &cfg).expect("anti-bloat overwrite");
    assert_eq!(bloat_ow_res.status, BatchItemStatus::SkippedLarger);
    assert_eq!(fs::read(&tiny_path).unwrap(), tiny_jpg);

    // 3. Suffix mode on a large PNG -> creates `_min.png` alongside source
    let big_png_path = nested.join("hero.png");
    let big_png = encode_test_png(&make_synthetic_rgba(180, 120));
    fs::write(&big_png_path, &big_png).unwrap();
    let scanned_png = make_scanned_file(&big_png_path, &src_root, ImageFormat::Png, 180, 120);

    let mut suffix_cfg = CompressionConfig::default();
    suffix_cfg.output_mode = OutputMode::Suffix;
    suffix_cfg.suffix = "_min".to_string();
    suffix_cfg.quality = 75;
    suffix_cfg.png_lossy = true;
    let suffix_res = engine::compress_file(&scanned_png, &suffix_cfg).expect("suffix mode");
    assert_eq!(suffix_res.status, BatchItemStatus::Done);
    let suffix_out = nested.join("hero_min.png");
    assert!(suffix_out.exists());
    assert!(big_png_path.exists());
    assert!(suffix_res.compressed_size < scanned_png.original_size);

    // 4. Overwrite mode with format change (PNG -> WebP, move_to_trash = false):
    //    writes `.webp` and removes old `.png`
    let mut ow_conv_cfg = CompressionConfig::default();
    ow_conv_cfg.output_mode = OutputMode::Overwrite;
    ow_conv_cfg.move_to_trash_on_overwrite = false;
    ow_conv_cfg.target_format = TargetFormat::Webp;
    ow_conv_cfg.quality = 80;
    let ow_conv_res = engine::compress_file(&scanned_png, &ow_conv_cfg).expect("overwrite format change");
    assert_eq!(ow_conv_res.status, BatchItemStatus::Done);
    let webp_out = nested.join("hero.webp");
    assert!(webp_out.exists());
    assert!(!big_png_path.exists(), "Old .png should be replaced after .webp write succeeds");
}

#[test]
fn test_scan_clipboard_and_preview() {
    let tmp = TempDirGuard::new("scan_preview");
    let folder = tmp.path().join("album");
    let sub = folder.join("sub");
    fs::create_dir_all(&sub).unwrap();

    let png_bytes = encode_test_png(&make_synthetic_rgb(120, 80));
    let img1 = folder.join("one.png");
    let img2 = sub.join("two.png");
    let ignored = sub.join("notes.txt");
    fs::write(&img1, &png_bytes).unwrap();
    fs::write(&img2, &png_bytes).unwrap();
    fs::write(&ignored, b"not an image").unwrap();

    // Pass both the folder AND one overlapping file to verify deduplication.
    let scanned = scan_paths_sync(&[
        folder.to_string_lossy().into_owned(),
        img1.to_string_lossy().into_owned(),
    ]);
    assert_eq!(scanned.len(), 2);
    assert!(scanned.iter().all(|f| f.width == 120 && f.height == 80));
    assert!(scanned.iter().any(|f| f.relative_path == "sub/two.png"));

    // Clipboard import (with data URL prefix)
    let b64 = format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&png_bytes)
    );
    let clip = import_clipboard_image_sync(&b64, "screenshot").expect("clipboard import");
    assert_eq!(clip.format, ImageFormat::Png);
    assert_eq!((clip.width, clip.height), (120, 80));
    assert!(Path::new(&clip.path).exists());
    let _ = fs::remove_file(&clip.path);

    // Preview compression (PNG -> AVIF verifies displayable PNG data URL + true AVIF format/size)
    let mut avif_preview_cfg = CompressionConfig::default();
    avif_preview_cfg.target_format = TargetFormat::Avif;
    avif_preview_cfg.quality = 65;
    let preview = engine::preview_file(&img1.to_string_lossy(), &avif_preview_cfg)
        .expect("preview avif");
    assert_eq!(preview.original_format, ImageFormat::Png);
    assert_eq!(preview.compressed_format, ImageFormat::Avif);
    assert!(preview.original_data_url.starts_with("data:image/png;base64,"));
    assert!(preview.compressed_data_url.starts_with("data:image/png;base64,"));
    assert_eq!((preview.width, preview.height), (120, 80));
}

#[test]
fn test_presets_and_settings_persistence_roundtrip() {
    let tmp = TempDirGuard::new("persistence");
    let cfg_dir = tmp.path();

    // 1. Default presets list contains the 3 built-in presets with expected qualities
    let initial = storage::load_all_presets_in_dir(cfg_dir);
    assert_eq!(initial.len(), 3);
    assert_eq!(initial[0].id, builtin_preset_ids::HIGH_QUALITY);
    assert_eq!(initial[0].config.quality, 92);
    assert_eq!(initial[1].id, builtin_preset_ids::BALANCED);
    assert_eq!(initial[1].config.quality, 80);
    assert_eq!(initial[2].id, builtin_preset_ids::HIGH_COMPRESSION);
    assert_eq!(initial[2].config.quality, 62);

    // Built-in presets cannot be deleted or overwritten
    assert!(storage::delete_custom_preset_in_dir(cfg_dir, builtin_preset_ids::BALANCED).is_err());
    assert!(storage::save_custom_preset_in_dir(cfg_dir, initial[0].clone()).is_err());

    // Create, reload, update, delete custom preset
    let custom = CompressionPreset {
        id: String::new(),
        name: "WebP Blog".to_string(),
        is_builtin: false,
        builtin_key: None,
        config: CompressionConfig {
            target_format: TargetFormat::Webp,
            quality: 72,
            ..CompressionConfig::default()
        },
    };
    let saved = storage::save_custom_preset_in_dir(cfg_dir, custom).expect("save custom");
    assert!(!saved.id.is_empty());

    let loaded = storage::load_all_presets_in_dir(cfg_dir);
    assert_eq!(loaded.len(), 4);
    assert_eq!(loaded[3].name, "WebP Blog");
    assert_eq!(loaded[3].config.quality, 72);

    let mut updated = saved.clone();
    updated.config.quality = 68;
    storage::save_custom_preset_in_dir(cfg_dir, updated).expect("update custom");
    let reloaded = storage::load_all_presets_in_dir(cfg_dir);
    assert_eq!(reloaded.len(), 4);
    assert_eq!(reloaded[3].config.quality, 68);

    storage::delete_custom_preset_in_dir(cfg_dir, &saved.id).expect("delete custom");
    assert_eq!(storage::load_all_presets_in_dir(cfg_dir).len(), 3);

    // 2. Settings + monotonic lifetime stats round-trip
    let mut settings = AppSettings::default();
    settings.theme = ThemeMode::Dark;
    settings.language = Language::En;
    settings.auto_compress_on_drop = true;
    settings.concurrency = 4;
    storage::save_settings_in_dir(cfg_dir, settings.clone()).expect("save settings");

    let stats1 = storage::record_batch_stats_in_dir(cfg_dir, 5, 120_000);
    assert_eq!(stats1.total_files, 5);
    assert_eq!(stats1.total_saved_bytes, 120_000);

    let stats2 = storage::record_batch_stats_in_dir(cfg_dir, 3, 80_000);
    assert_eq!(stats2.total_files, 8);
    assert_eq!(stats2.total_saved_bytes, 200_000);

    // Saving older UI settings must not wipe accumulated lifetime stats
    storage::save_settings_in_dir(cfg_dir, settings).expect("save stale settings");
    let final_settings = storage::load_settings_in_dir(cfg_dir);
    assert_eq!(final_settings.theme, ThemeMode::Dark);
    assert_eq!(final_settings.language, Language::En);
    assert_eq!(final_settings.lifetime_stats.total_files, 8);
    assert_eq!(final_settings.lifetime_stats.total_saved_bytes, 200_000);

    // 3. One-time legacy ImageDeal -> PixPress config migration preserves user data without overwriting newer files
    let legacy_dir = tmp.path().join("legacy_ImageDeal");
    let new_dir = tmp.path().join("new_PixPress");
    let mut legacy_settings = AppSettings::default();
    legacy_settings.theme = ThemeMode::Light;
    legacy_settings.language = Language::En;
    storage::save_settings_in_dir(&legacy_dir, legacy_settings).expect("save legacy settings");
    storage::record_batch_stats_in_dir(&legacy_dir, 12, 500_000);
    storage::save_custom_preset_in_dir(
        &legacy_dir,
        CompressionPreset {
            id: "custom-legacy".to_string(),
            name: "Legacy Preset".to_string(),
            is_builtin: false,
            builtin_key: None,
            config: CompressionConfig::default(),
        },
    )
    .expect("save legacy preset");

    storage::migrate_legacy_config_dirs(&new_dir, &legacy_dir);
    let migrated_settings = storage::load_settings_in_dir(&new_dir);
    assert_eq!(migrated_settings.theme, ThemeMode::Light);
    assert_eq!(migrated_settings.language, Language::En);
    assert_eq!(migrated_settings.lifetime_stats.total_files, 12);
    assert_eq!(migrated_settings.lifetime_stats.total_saved_bytes, 500_000);
    let migrated_presets = storage::load_all_presets_in_dir(&new_dir);
    assert!(migrated_presets.iter().any(|p| p.id == "custom-legacy"));

    // Subsequent migration does not overwrite newer PixPress settings
    let mut updated_new = migrated_settings;
    updated_new.theme = ThemeMode::Dark;
    storage::save_settings_in_dir(&new_dir, updated_new).expect("update new settings");
    storage::migrate_legacy_config_dirs(&new_dir, &legacy_dir);
    assert_eq!(storage::load_settings_in_dir(&new_dir).theme, ThemeMode::Dark);
}

#[test]
fn test_all_exif_orientations_and_big_endian_reset() {
    use pixpress_lib::engine::metadata::apply_exif_orientation;

    // 4x2 asymmetric image with distinct pixel at (0, 0) = Red
    let mut img = RgbImage::from_pixel(4, 2, Rgb([10, 20, 30]));
    img.put_pixel(0, 0, Rgb([255, 0, 0]));
    let src = DynamicImage::ImageRgb8(img);

    // Orientations 2, 3, 4 keep 4x2 dimensions; 5, 6, 7, 8 swap to 2x4.
    for orient in 1..=8u16 {
        let out = apply_exif_orientation(src.clone(), orient);
        if (5..=8).contains(&orient) {
            assert_eq!((out.width(), out.height()), (2, 4), "orient {orient}");
        } else {
            assert_eq!((out.width(), out.height()), (4, 2), "orient {orient}");
        }
    }

    // Verify exact destination of top-left red pixel for key transforms
    assert_eq!(apply_exif_orientation(src.clone(), 2).to_rgb8().get_pixel(3, 0).0, [255, 0, 0]);
    assert_eq!(apply_exif_orientation(src.clone(), 3).to_rgb8().get_pixel(3, 1).0, [255, 0, 0]);
    assert_eq!(apply_exif_orientation(src.clone(), 4).to_rgb8().get_pixel(0, 1).0, [255, 0, 0]);
    assert_eq!(apply_exif_orientation(src.clone(), 6).to_rgb8().get_pixel(1, 0).0, [255, 0, 0]);
    assert_eq!(apply_exif_orientation(src.clone(), 8).to_rgb8().get_pixel(0, 3).0, [255, 0, 0]);

    // Build a big-endian ("MM") TIFF EXIF block with Orientation = 8 and verify reset to 1
    let mut be_tiff = Vec::new();
    be_tiff.extend_from_slice(b"MM");
    be_tiff.extend_from_slice(&42u16.to_be_bytes());
    be_tiff.extend_from_slice(&8u32.to_be_bytes());
    be_tiff.extend_from_slice(&1u16.to_be_bytes());
    be_tiff.extend_from_slice(&0x0112u16.to_be_bytes());
    be_tiff.extend_from_slice(&3u16.to_be_bytes());
    be_tiff.extend_from_slice(&1u32.to_be_bytes());
    be_tiff.extend_from_slice(&8u16.to_be_bytes());
    be_tiff.extend_from_slice(&0u16.to_be_bytes());
    be_tiff.extend_from_slice(&0u32.to_be_bytes());

    assert_eq!(parse_exif_orientation_from_raw(&be_tiff), Some(8));
    let be_reset = reset_exif_orientation_to_normal(&be_tiff);
    assert_eq!(parse_exif_orientation_from_raw(&be_reset), Some(1));
}
