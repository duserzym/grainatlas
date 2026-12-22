//! Pure description of the single WebView2 job. Test with `rustc --test` off Windows.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Duplex { OneSided, LongEdge, ShortEdge }
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Orientation { Portrait, Landscape }
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Media { Custom }
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Colour { Colour }
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Collation { Collated }

#[derive(Debug, PartialEq)]
pub struct PrintSettings {
    pub printer: String,
    pub media: Media,
    /// Portrait form dimensions in inches; orientation is applied separately.
    pub page_size: [f64; 2],
    pub orientation: Orientation,
    /// Top, right, bottom, left, in inches.
    pub margins: [f64; 4],
    pub scale: f64,
    pub copies: i32,
    pub pages_per_side: i32,
    pub colour: Colour,
    pub duplex: Duplex,
    pub collation: Collation,
    pub ranges: String,
    pub backgrounds: bool,
    pub header_and_footer: bool,
}

/// Only accept the same form, allowing at most 0.5 mm of driver rounding.
/// Sorting matches portrait/landscape forms without changing the requested orientation.
pub fn matching_paper(requested: [f64; 2], sizes: &[[i32; 2]]) -> Result<[f64; 2], String> {
    if !requested.iter().all(|mm| mm.is_finite() && *mm > 0.0 && *mm < 100_000.0) {
        return Err("The sheet has an invalid paper size.".into());
    }
    let mut expected = requested.map(|mm| (mm * 10.0).round() as i32);
    expected.sort_unstable();
    sizes.iter().filter_map(|size| {
        let actual = [size[0].min(size[1]), size[0].max(size[1])];
        let a = actual[0].abs_diff(expected[0]);
        let b = actual[1].abs_diff(expected[1]);
        (actual[0] > 0 && a <= 5 && b <= 5).then_some((a + b, actual))
    }).min_by_key(|(distance, _)| *distance)
        .map(|(_, size)| size.map(|mm| f64::from(mm) / 10.0))
        .ok_or_else(|| "This printer does not support the selected paper size. Choose a printer that supports it.".into())
}

pub fn build_settings(
    printer: &str, paper: [f64; 2], matched: [f64; 2], copies: i32,
    ranges: &str, duplex: &str, can_duplex: bool,
) -> Result<PrintSettings, String> {
    if printer.trim().is_empty() || printer.contains('\0') || !(1..=999).contains(&copies) {
        return Err("Choose a printer and enter a number of copies from 1 to 999.".into());
    }
    let matched = matching_paper(paper, &[matched.map(|mm| (mm * 10.0).round() as i32)])?;
    let duplex = match duplex {
        "oneSided" => Duplex::OneSided,
        "longEdge" if can_duplex => Duplex::LongEdge,
        "shortEdge" if can_duplex => Duplex::ShortEdge,
        "longEdge" | "shortEdge" => return Err("This printer cannot use two-sided printing. Choose single-sided or another printer.".into()),
        _ => return Err("Choose a valid printing sides option.".into()),
    };
    let mut intervals = Vec::new();
    let mut normal = Vec::new();
    if !ranges.trim().is_empty() {
        for range in ranges.split(',') {
            let parts: Vec<_> = range.trim().split('-').collect();
            let page = |s: &str| -> Option<u32> {
                let s = s.trim();
                if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) { return None; }
                s.parse::<u32>().ok().filter(|n| *n > 0)
            };
            let start = parts.first().and_then(|s| page(s));
            let end = if parts.len() == 1 { start } else if parts.len() == 2 { page(parts[1]) } else { None };
            let (Some(start), Some(end)) = (start, end) else {
                return Err("Enter pages like 1-3, 5, or leave blank for all pages.".into());
            };
            if end < start || intervals.iter().any(|&(a, b)| start <= b && end >= a) {
                return Err("Page ranges must be increasing within each range and must not overlap.".into());
            }
            intervals.push((start, end));
            normal.push(if start == end { start.to_string() } else { format!("{start}-{end}") });
        }
    }
    Ok(PrintSettings {
        printer: printer.to_owned(), media: Media::Custom,
        page_size: matched.map(|mm| mm / 25.4),
        orientation: if paper[0] > paper[1] { Orientation::Landscape } else { Orientation::Portrait },
        margins: [0.0; 4], scale: 1.0, copies, pages_per_side: 1,
        colour: Colour::Colour, duplex, collation: Collation::Collated,
        ranges: normal.join(","), backgrounds: true, header_and_footer: false,
    })
}

pub fn verify_duplex(expected: Duplex, actual: Option<Duplex>) -> Result<(), String> {
    if actual == Some(expected) { Ok(()) } else {
        Err("Windows did not retain the requested printing sides. No job was sent. Choose another printer or check its driver settings.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn plan(duplex: &str, can: bool) -> Result<PrintSettings, String> {
        build_settings("Synthetic printer", [431.8, 279.4], [279.4, 431.8], 2, " 1-3, 5 ", duplex, can)
    }
    #[test]
    fn every_setting_is_explicit() {
        assert_eq!(plan("oneSided", false).unwrap(), PrintSettings {
            printer: "Synthetic printer".into(), media: Media::Custom,
            page_size: [279.4 / 25.4, 431.8 / 25.4], orientation: Orientation::Landscape,
            margins: [0.0; 4], scale: 1.0, copies: 2, pages_per_side: 1,
            colour: Colour::Colour, duplex: Duplex::OneSided, collation: Collation::Collated,
            ranges: "1-3,5".into(), backgrounds: true, header_and_footer: false,
        });
    }
    #[test]
    fn sides_and_readback() {
        for (value, duplex) in [("oneSided", Duplex::OneSided), ("longEdge", Duplex::LongEdge), ("shortEdge", Duplex::ShortEdge)] {
            assert_eq!(plan(value, true).unwrap().duplex, duplex);
            assert!(verify_duplex(duplex, Some(duplex)).is_ok());
            assert!(verify_duplex(duplex, None).unwrap_err().contains("No job was sent"));
        }
        assert!(verify_duplex(Duplex::OneSided, Some(Duplex::LongEdge)).is_err());
        assert!(plan("longEdge", false).is_err());
        assert!(plan("shortEdge", false).is_err());
        assert!(plan("default", true).is_err());
    }
    #[test]
    fn form_matching_never_substitutes_letter_for_tabloid() {
        assert!(matching_paper([431.8, 279.4], &[[2159, 2794]]).is_err());
        assert_eq!(matching_paper([431.8, 279.4], &[[2159, 2794], [4318, 2794]]).unwrap(), [279.4, 431.8]);
        assert_eq!(matching_paper([431.8, 279.4], &[[2790, 4320]]).unwrap(), [279.0, 432.0]);
        assert!(matching_paper([f64::NAN, 297.0], &[]).is_err());
    }
    #[test]
    fn portrait_all_pages_and_input_validation() {
        let p = build_settings("Synthetic", [210.0, 297.0], [210.0, 297.0], 1, "", "oneSided", false).unwrap();
        assert_eq!(p.orientation, Orientation::Portrait);
        assert_eq!(p.ranges, "");
        for ranges in ["0", "2-1", "1,1", "1-3,3-4", "1-2-3", "1,", "x", "4294967296", "+1"] {
            assert!(build_settings("Synthetic", [210.0, 297.0], [210.0, 297.0], 1, ranges, "oneSided", false).is_err(), "{ranges}");
        }
        for copies in [0, 1000] {
            assert!(build_settings("Synthetic", [210.0, 297.0], [210.0, 297.0], copies, "", "oneSided", false).is_err());
        }
        assert!(build_settings("bad\0printer", [210.0, 297.0], [210.0, 297.0], 1, "", "oneSided", false).is_err());
    }
}
