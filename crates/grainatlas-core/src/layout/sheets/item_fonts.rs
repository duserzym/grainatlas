//! Shared editor/PDF font bytes and deterministic real-advance measurement.
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;
use ttf_parser::Face;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct FontInfo {
    pub id: String,
    pub family: String,
    pub bold: bool,
    pub italic: bool,
    pub mime: String,
    pub file: String,
}
pub struct Font {
    pub info: FontInfo,
    pub bytes: &'static [u8],
    face: Face<'static>,
    ascii: OnceLock<[Option<ttf_parser::GlyphId>;128]>,
}
impl Font {
    fn glyph_index(&self,c:char)->Option<ttf_parser::GlyphId> {
        if c.is_ascii() {
            self.ascii.get_or_init(||std::array::from_fn(|i|self.face.glyph_index(char::from(i as u8))))[c as usize]
        } else {self.face.glyph_index(c)}
    }
}
pub fn fonts() -> &'static [Font] {
    static FONTS: OnceLock<Vec<Font>> = OnceLock::new();
    FONTS.get_or_init(|| {
        let mut out = Vec::new();
        macro_rules! family {
            ($id:literal, $family:literal, $stem:literal) => {
                macro_rules! face {
                    ($style:literal, $bold:expr, $italic:expr) => {{
                        let bytes: &'static [u8] = include_bytes!(concat!(
                            "../../../assets/fonts/page-items/GrainAtlas",
                            $stem,
                            "-",
                            $style,
                            ".ttf"
                        ));
                        out.push(Font {
                            info: FontInfo {
                                id: $id.into(),
                                family: $family.into(),
                                bold: $bold,
                                italic: $italic,
                                mime: "font/ttf".into(),
                                file: concat!("GrainAtlas", $stem, "-", $style, ".ttf").into(),
                            },
                            bytes,
                            face: Face::parse(bytes, 0).expect("bundled font"),
                            ascii: OnceLock::new(),
                        });
                    }};
                }
                face!("Regular", false, false);
                face!("Bold", true, false);
                face!("Italic", false, true);
                face!("BoldItalic", true, true);
            };
        }
        family!("plex-sans", "GrainAtlas Sans", "Sans");
        family!("plex-condensed", "GrainAtlas Condensed", "Condensed");
        family!("plex-serif", "GrainAtlas Serif", "Serif");
        family!("plex-mono", "GrainAtlas Mono", "Mono");
        let bytes: &'static [u8] = include_bytes!("../../../assets/fonts/DejaVuSans.ttf");
        out.push(Font {
            info: FontInfo {
                id: "dejavu".into(),
                family: "DejaVu Sans".into(),
                bold: false,
                italic: false,
                mime: "font/ttf".into(),
                file: "DejaVuSans.ttf".into(),
            },
            bytes,
            face: Face::parse(bytes, 0).expect("fallback"),
            ascii: OnceLock::new(),
        });
        out
    })
}
pub fn select(id: &str, bold: bool, italic: bool) -> &'static Font {
    fonts()
        .iter()
        .find(|f| f.info.id == id && f.info.bold == bold && f.info.italic == italic)
        .or_else(|| fonts().iter().find(|f| f.info.id == id))
        .unwrap_or(&fonts()[0])
}
pub fn glyph_font(font: &'static Font, c: char) -> &'static Font {
    if font.glyph_index(c).is_some() {
        font
    } else {
        fonts().last().unwrap()
    }
}
pub fn character(font: &Font, c: char) -> char {
    if font.glyph_index(c).is_some() {
        c
    } else {
        '\u{fffd}'
    }
}
pub fn advance(font: &Font, c: char, size: f64) -> f64 {
    let glyph = font.glyph_index(c).or_else(|| font.glyph_index('\u{fffd}'));
    glyph
        .and_then(|g| font.face.glyph_hor_advance(g))
        .unwrap_or(font.face.units_per_em() / 2) as f64
        / font.face.units_per_em() as f64
        * size
}
pub fn measure(text: &str, id: &str, size: f64, bold: bool, italic: bool) -> f64 {
    let f = select(id, bold, italic);
    text.chars()
        .map(|c| advance(glyph_font(f, c), c, size))
        .sum()
}
pub fn infos() -> Vec<FontInfo> {
    fonts().iter().map(|f| f.info.clone()).collect()
}
pub fn data_json() -> crate::Result<String> {
    let data: Vec<_> = fonts()
        .iter()
        .map(|f| {
            let mut v = serde_json::to_value(&f.info).expect("font info");
            v["bytes_base64"] = crate::layout::base64(f.bytes).into();
            v
        })
        .collect();
    serde_json::to_string(&data).map_err(|e| crate::Error::Invalid(e.to_string()))
}
pub fn svg_style() -> &'static str {
    static CSS: OnceLock<String> = OnceLock::new();
    CSS.get_or_init(|| {
        use std::fmt::Write;
        let mut css=String::from("<style>");
        for f in fonts() {
            let _=write!(css,"@font-face{{font-family:'{}';font-weight:{};font-style:{};src:url(data:font/ttf;base64,{})}}",f.info.family,if f.info.bold {700}else{400},if f.info.italic {"italic"}else{"normal"},crate::layout::base64(f.bytes));
        }
        css.push_str("</style>"); css
    })
}

/// Embed only faces that draw visible glyphs on this sheet. The editor can still
/// request the complete catalogue separately when changing a font.
pub fn svg_style_for(items: &[super::items::PageItem]) -> String {
    use std::collections::BTreeSet;
    use std::fmt::Write;
    let mut used = BTreeSet::new();
    for item in items.iter().filter(|item| !item.hidden) {
        let Some(style) = &item.style else { continue };
        let font = select(&style.font, style.bold, style.italic);
        for ch in item.lines.iter().flat_map(|line| line.text.chars()) {
            used.insert(glyph_font(font, ch).info.file.as_str());
        }
    }
    let mut css = String::from(r#"<style data-page-fonts="used">"#);
    for font in fonts()
        .iter()
        .filter(|font| used.contains(font.info.file.as_str()))
    {
        let _ = write!(
            css,
            "@font-face{{font-family:'{}';font-weight:{};font-style:{};src:url(data:font/ttf;base64,{})}}",
            font.info.family,
            if font.info.bold { 700 } else { 400 },
            if font.info.italic { "italic" } else { "normal" },
            crate::layout::base64(font.bytes)
        );
    }
    css.push_str("</style>");
    css
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cached_glyphs_preserve_original_font_selection_and_advance_bits() {
        for font in fonts() {
            for c in (0..=127u8).map(char::from).chain(['µ','鉛','\u{fffd}','\u{10ffff}']) {
                assert_eq!(font.glyph_index(c),font.face.glyph_index(c));
                let selected=if font.face.glyph_index(c).is_some(){font}else{fonts().last().unwrap()};
                assert!(std::ptr::eq(glyph_font(font,c),selected));
                let glyph=selected.face.glyph_index(c).or_else(||selected.face.glyph_index('\u{fffd}'));
                for size in [0.,1.,2.43,37.] {
                    let original=glyph.and_then(|g|selected.face.glyph_hor_advance(g)).unwrap_or(selected.face.units_per_em()/2) as f64 / selected.face.units_per_em() as f64 * size;
                    assert_eq!(advance(selected,c,size).to_bits(),original.to_bits());
                }
            }
        }
    }
}
