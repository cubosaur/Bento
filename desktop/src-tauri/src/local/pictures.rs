//! Makes a picture that an agent sent ready to be kept (worker/upload.ts), as the page does with one
//! that is dropped on a canvas: the right way up, not larger than it may be, and without anything a
//! file can carry beside what one sees (its place, its camera).

use std::io::Cursor;

use image::codecs::jpeg::JpegEncoder;
use image::codecs::webp::WebPEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView, ImageDecoder, ImageReader, Limits};

/// What a picture may take while it is made ready: about 130 million pixels.
const MOST_MEMORY: u64 = 400 * 1024 * 1024;

pub struct Made {
    pub bytes: Vec<u8>,
    pub kind: &'static str,
    pub width: u32,
    pub height: u32,
}

/// `side`: the longest side it may have. JPEG, or WebP when something of it is transparent.
pub fn make(bytes: &[u8], side: u32, quality: u8) -> Result<Made, String> {
    let no = |e: image::ImageError| e.to_string();
    let mut reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format().map_err(|e| e.to_string())?;
    // (A small file can be a picture that fills the memory.)
    let mut limits = Limits::default();
    limits.max_image_width = Some(20_000);
    limits.max_image_height = Some(20_000);
    limits.max_alloc = Some(MOST_MEMORY);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(no)?;
    // (The limits above are only about what the reading itself needs.)
    if decoder.total_bytes() > MOST_MEMORY {
        return Err("the picture is too large".into());
    }
    let turn = decoder.orientation().map_err(no)?;
    let mut picture = DynamicImage::from_decoder(decoder).map_err(no)?;
    picture.apply_orientation(turn);
    if picture.width().max(picture.height()) > side {
        picture = picture.resize(side, side, FilterType::Lanczos3);
    }
    let (width, height) = picture.dimensions();
    let mut out = Vec::new();
    let clear = picture.color().has_alpha() && picture.to_rgba8().pixels().any(|p| p.0[3] < 255);
    let kind = if clear {
        DynamicImage::ImageRgba8(picture.to_rgba8()).write_with_encoder(WebPEncoder::new_lossless(&mut out)).map_err(no)?;
        "image/webp"
    } else {
        JpegEncoder::new_with_quality(&mut out, quality).encode_image(&picture.to_rgb8()).map_err(no)?;
        "image/jpeg"
    };
    Ok(Made { bytes: out, kind, width, height })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat, Rgb, RgbImage, Rgba, RgbaImage};

    fn file(p: DynamicImage, as_: ImageFormat) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        p.write_to(&mut out, as_).unwrap();
        out.into_inner()
    }

    fn crc(b: &[u8]) -> u32 {
        !b.iter().fold(!0u32, |c, x| (0..8).fold(c ^ u32::from(*x), |c, _| if c & 1 == 1 { (c >> 1) ^ 0xedb8_8320 } else { c >> 1 }))
    }

    #[test]
    fn a_picture_is_made_ready() {
        let wide = file(RgbImage::from_pixel(3000, 1000, Rgb([200, 80, 40])).into(), ImageFormat::Png);
        let m = make(&wide, 1024, 82).unwrap();
        assert_eq!((m.kind, m.width, m.height), ("image/jpeg", 1024, 341));
        let small = make(&wide, 4096, 90).unwrap();
        assert_eq!((small.width, small.height), (3000, 1000));
        let mut glass = RgbaImage::from_pixel(40, 30, Rgba([1, 2, 3, 255]));
        glass.put_pixel(3, 3, Rgba([1, 2, 3, 0]));
        assert_eq!(make(&file(glass.into(), ImageFormat::Png), 240, 82).unwrap().kind, "image/webp");
        assert!(make(b"no picture", 240, 82).is_err());
        // A small file that would fill the memory.
        let mut bomb = Vec::new();
        bomb.extend(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR");
        let ihdr = [&20_000u32.to_be_bytes()[..], &20_000u32.to_be_bytes()[..], &[16, 6, 0, 0, 0]].concat();
        bomb.extend(&ihdr);
        bomb.extend(crc(&[b"IHDR", &ihdr[..]].concat()).to_be_bytes());
        bomb.extend(b"\0\0\0\0IDAT\x35\xaf\x06\x1e");
        assert_eq!(make(&bomb, 240, 82).err().as_deref(), Some("the picture is too large"));
    }

    #[test]
    fn what_a_photo_carries_stays_behind() {
        // A JPEG with an EXIF part that says "turned" (6) and has a name in it.
        let plain = file(RgbImage::from_pixel(60, 20, Rgb([200, 80, 40])).into(), ImageFormat::Jpeg);
        let mut tiff = b"II*\0\x08\0\0\0\x02\0".to_vec();
        tiff.extend_from_slice(&[0x12, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0]);
        tiff.extend_from_slice(&[0x0f, 1, 2, 0, 10, 0, 0, 0, 38, 0, 0, 0]);
        tiff.extend_from_slice(&[0, 0, 0, 0]);
        tiff.extend_from_slice(b"SecretCam\0");
        let mut exif = b"Exif\0\0".to_vec();
        exif.extend_from_slice(&tiff);
        let mut photo = plain[..2].to_vec();
        photo.extend_from_slice(&[0xff, 0xe1]);
        photo.extend_from_slice(&((exif.len() + 2) as u16).to_be_bytes());
        photo.extend_from_slice(&exif);
        photo.extend_from_slice(&plain[2..]);
        let m = make(&photo, 4096, 90).unwrap();
        assert_eq!((m.width, m.height), (20, 60), "the right way up");
        assert!(!m.bytes.windows(9).any(|w| w == b"SecretCam") && !m.bytes.windows(4).any(|w| w == b"Exif"));
    }
}
