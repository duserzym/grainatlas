//! Final paper-only display-space lift. Input PNGs have already passed the tone LUT.
//! Screen pages, source pixels, vector annotations and registration remain untouched.
use std::{borrow::Cow, io::Cursor};

use serde::{Deserialize, Serialize};

use crate::{Error, Result};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(default)]
pub struct PaperBrightness {
    pub enabled: bool,
    pub gamma: f64,
}
impl Default for PaperBrightness {
    fn default() -> Self {
        Self {
            enabled: true,
            gamma: 1.25,
        }
    }
}
impl PaperBrightness {
    pub fn table(self) -> [u8; 256] {
        let gamma = if self.gamma.is_finite() {
            self.gamma.clamp(1.0, 1.8)
        } else {
            1.25
        };
        std::array::from_fn(|v| {
            if !self.enabled || gamma == 1.0 {
                v as u8
            } else {
                (255.0 * libm::pow(v as f64 / 255.0, 1.0 / gamma)).round() as u8
            }
        })
    }
}

fn invalid(e: impl std::fmt::Display) -> Error {
    Error::Invalid(format!("Paper brightness: {e}"))
}

fn decode64(s: &str) -> Result<Vec<u8>> {
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut bits, mut count) = (0u32, 0);
    for c in s.bytes().take_while(|c| *c != b'=') {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return Err(invalid("invalid PNG base64")),
        };
        bits = (bits << 6) | v as u32;
        count += 6;
        if count >= 8 {
            count -= 8;
            out.push((bits >> count) as u8);
        }
    }
    Ok(out)
}

/// Return the exact original SVG when disabled. A marker makes repeated output
/// preparation harmless; callers always retain the unmarked screen original.
pub fn svg<'a>(source: &'a str, settings: PaperBrightness) -> Result<Cow<'a, str>> {
    if !settings.enabled || settings.gamma == 1.0 {
        return Ok(Cow::Borrowed(source));
    }
    let doc = roxmltree::Document::parse(source).map_err(invalid)?;
    if doc
        .root_element()
        .attribute("data-paper-brightness")
        .is_some()
    {
        return Ok(Cow::Borrowed(source));
    }
    let table = settings.table();
    let mut replacements = Vec::new();
    let mut cache = std::collections::HashMap::<&str, String>::new();
    for node in doc
        .descendants()
        .filter(|n| n.is_element() && n.tag_name().name() == "image")
    {
        for attr in node.attributes().filter(|a| a.name() == "href") {
            let Some(encoded) = attr.value().strip_prefix("data:image/png;base64,") else {
                continue;
            };
            let lifted = if let Some(cached) = cache.get(encoded) {
                cached.clone()
            } else {
                let bytes = decode64(encoded)?;
                let mut reader = png::Decoder::new(Cursor::new(bytes))
                    .read_info()
                    .map_err(invalid)?;
                let mut px = vec![0; reader.output_buffer_size()];
                let info = reader.next_frame(&mut px).map_err(invalid)?;
                if info.color_type != png::ColorType::Grayscale
                    || info.bit_depth != png::BitDepth::Eight
                {
                    return Err(invalid("expected an 8-bit grayscale print image"));
                }
                px.truncate(info.buffer_size());
                for v in &mut px {
                    *v = table[*v as usize];
                }
                let png = crate::image::encode_png_display_gray(
                    info.width as usize,
                    info.height as usize,
                    &px,
                );
                let value = format!("data:image/png;base64,{}", super::base64(&png));
                cache.insert(encoded, value.clone());
                value
            };
            // Generated print SVGs use literal, unescaped data URLs.
            let range = attr.range();
            let start = source[range.clone()]
                .find(attr.value())
                .ok_or_else(|| invalid("invalid image URL"))?
                + range.start;
            replacements.push((start..start + attr.value().len(), lifted));
        }
    }
    let mut result = source.to_owned();
    for (range, value) in replacements.into_iter().rev() {
        result.replace_range(range, &value);
    }
    let start = result.find("<svg").ok_or_else(|| invalid("missing SVG"))? + 4;
    result.insert_str(start, " data-paper-brightness=\"applied\"");
    Ok(Cow::Owned(result))
}

/// `null` pages requests the synthetic calibration page, using the same PNG
/// encoder and final SVG-to-PDF path as grain bands and whole-area images.
pub fn output(pages: &str, settings: &str) -> Result<String> {
    let settings: PaperBrightness = serde_json::from_str(settings).map_err(invalid)?;
    let pages: Option<Vec<String>> = serde_json::from_str(pages).map_err(invalid)?;
    let pages = match pages {
        Some(pages) => pages
            .iter()
            .map(|p| svg(p, settings).map(Cow::into_owned))
            .collect::<Result<Vec<_>>>()?,
        None => vec![test_strip()?],
    };
    serde_json::to_string(&pages).map_err(invalid)
}

pub fn test_strip() -> Result<String> {
    use std::fmt::Write;
    let mut page = String::from(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" width=\"210mm\" height=\"297mm\" viewBox=\"0 0 210 297\" font-family=\"DejaVu Sans\" data-paper-brightness=\"applied\"><rect width=\"210\" height=\"297\" fill=\"white\"/><text x=\"14\" y=\"18\" font-size=\"5\">Paper brightness test strip</text><text x=\"14\" y=\"26\" font-size=\"3\">Compare the steps and grain detail on paper. Choose the mildest lift that helps.</text>",
    );
    for (row, gamma) in [1.0, 1.15, 1.25, 1.40, 1.60].into_iter().enumerate() {
        let table = PaperBrightness {
            enabled: true,
            gamma,
        }
        .table();
        let y = 36 + row * 48;
        write!(
            page,
            "<text x=\"14\" y=\"{y}\" font-size=\"3.5\">g = {gamma:.2}</text>"
        )
        .unwrap();
        for texture in [false, true] {
            let (w, h) = (512, 96);
            let px: Vec<u8> = (0..w * h)
                .map(|i| {
                    let (x, y) = ((i % w) as f64, (i / w) as f64);
                    let value = if texture {
                        let (cx, cy) = ((x % 102.4 - 51.2) / 42.0, (y - 48.0) / 39.0);
                        let r = cx * cx + cy * cy;
                        if r > 1.0 {
                            0
                        } else {
                            (90.0
                                + 110.0 * (1.0 - r)
                                + 28.0 * (r * 36.0).sin()
                                + ((i * 17 % 23) as f64 - 11.0))
                                .clamp(0.0, 255.0) as u8
                        }
                    } else {
                        (((i % w) * 11 / w) as f64 * 25.5).round() as u8
                    };
                    table[value as usize]
                })
                .collect();
            let png = crate::image::encode_png_display_gray(w, h, &px);
            let iy = y + if texture { 23 } else { 3 };
            write!(page, "<image x=\"14\" y=\"{iy}\" width=\"182\" height=\"17\" preserveAspectRatio=\"none\" xlink:href=\"data:image/png;base64,{}\"/>", super::base64(&png)).unwrap();
        }
    }
    page.push_str("<text x=\"14\" y=\"287\" font-size=\"3\">Synthetic greys and grain-like texture. Screen tone and stored images are unchanged.</text></svg>");
    Ok(page)
}
