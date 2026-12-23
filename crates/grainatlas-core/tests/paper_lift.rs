#[path = "../examples/support/mod.rs"]
mod support;

use grainatlas_core::layout::{
    self,
    paper_lift::{self, PaperBrightness},
    pdf::PdfBuilder,
};
use serde_json::{Value, json};

fn unbase64(s: &str) -> Vec<u8> {
    let alphabet = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let (mut bits, mut count) = (0u32, 0);
    let mut out = vec![];
    for c in s.bytes().take_while(|c| *c != b'=') {
        bits = (bits << 6) | alphabet.iter().position(|v| *v == c).unwrap() as u32;
        count += 6;
        if count >= 8 {
            count -= 8;
            out.push((bits >> count) as u8);
        }
    }
    out
}

fn png_pixels(bytes: &[u8]) -> (usize, usize, Vec<u8>) {
    let mut reader = png::Decoder::new(std::io::Cursor::new(bytes))
        .read_info()
        .unwrap();
    let mut px = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut px).unwrap();
    assert_eq!(info.color_type, png::ColorType::Grayscale);
    px.truncate(info.buffer_size());
    (info.width as usize, info.height as usize, px)
}

fn svg_images(svg: &str) -> Vec<(usize, usize, Vec<u8>)> {
    roxmltree::Document::parse(svg)
        .unwrap()
        .descendants()
        .filter(|n| n.is_element() && n.tag_name().name() == "image")
        .flat_map(|n| {
            n.attributes()
                .filter(|a| a.name() == "href")
                .filter_map(|a| a.value().strip_prefix("data:image/png;base64,"))
        })
        .map(|s| png_pixels(&unbase64(s)))
        .collect()
}

// Rebuild PNG framing around the image stream actually read from the PDF,
// then decode its PNG predictor and pixels independently of the lift code.
fn pdf_images(pdf: &[u8]) -> Vec<(usize, usize, Vec<u8>)> {
    fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], body: &[u8]) {
        out.extend_from_slice(&(body.len() as u32).to_be_bytes());
        out.extend_from_slice(kind);
        out.extend_from_slice(body);
        let mut crc = !0u32;
        for b in kind.iter().chain(body) {
            crc ^= *b as u32;
            for _ in 0..8 {
                crc = (crc >> 1) ^ (0xedb88320 & (0u32.wrapping_sub(crc & 1)));
            }
        }
        out.extend_from_slice(&(!crc).to_be_bytes());
    }
    let mut images = vec![];
    let mut rest = pdf;
    while let Some(i) = rest.windows(15).position(|s| s == b"/Subtype /Image") {
        let header_start = rest[..i].windows(5).rposition(|s| s == b" obj\n").unwrap();
        let stream = rest[i..].windows(7).position(|s| s == b"stream\n").unwrap() + i;
        let header = std::str::from_utf8(&rest[header_start..stream]).unwrap();
        let number = |name: &str| {
            header
                .split(name)
                .nth(1)
                .unwrap()
                .split_whitespace()
                .next()
                .unwrap()
                .parse::<usize>()
                .unwrap()
        };
        let (w, h, len) = (number("/Width"), number("/Height"), number("/Length"));
        let data = &rest[stream + 7..stream + 7 + len];
        let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
        let mut ihdr = vec![];
        ihdr.extend_from_slice(&(w as u32).to_be_bytes());
        ihdr.extend_from_slice(&(h as u32).to_be_bytes());
        ihdr.extend_from_slice(&[8, 0, 0, 0, 0]);
        chunk(&mut png, b"IHDR", &ihdr);
        chunk(&mut png, b"IDAT", data);
        chunk(&mut png, b"IEND", &[]);
        images.push(png_pixels(&png));
        rest = &rest[stream + 7 + len..];
    }
    images
}

fn check_pdf(pages: &[String], paper: PaperBrightness) -> Vec<u8> {
    let mut pdf = PdfBuilder::new();
    pdf.set_paper(paper);
    for page in pages {
        pdf.prepare(page).unwrap();
    }
    for page in pages {
        pdf.push(page).unwrap();
    }
    let bytes = pdf.finish();
    let expected: Vec<_> = pages
        .iter()
        .flat_map(|s| svg_images(s))
        .map(|(w, h, px)| {
            (
                w,
                h,
                px.into_iter()
                    .map(|v| paper.table()[v as usize])
                    .collect::<Vec<_>>(),
            )
        })
        .collect();
    let decoded = pdf_images(&bytes);
    assert!(!decoded.is_empty(), "PDF must contain decoded images");
    for image in &expected {
        assert!(
            decoded.contains(image),
            "PDF pixels must equal exactly one table application"
        );
    }
    for image in &decoded {
        assert!(expected.contains(image), "no unexpected images");
    }
    bytes
}

#[test]
fn paper_lift_table_is_pinned_monotonic_and_off_is_identity() {
    let table = PaperBrightness::default().table();
    assert_eq!(
        (table[0], table[51], table[128], table[255]),
        (0, 70, 147, 255)
    );
    assert!(table.windows(2).all(|p| p[0] <= p[1]));
    for gamma in [1.0, 1.15, 1.25, 1.4, 1.6, 1.8] {
        assert_eq!(
            PaperBrightness {
                enabled: false,
                gamma
            }
            .table(),
            std::array::from_fn(|i| i as u8)
        );
    }
    assert_eq!(
        PaperBrightness {
            enabled: true,
            gamma: 1.0
        }
        .table(),
        std::array::from_fn(|i| i as u8)
    );
}

#[test]
fn paper_lift_pdf_and_printer_pixels_equal_editor_lut_after_one_application() {
    let source: Vec<u8> = (0..=255).collect();
    let tone = grainatlas_core::photometric::ToneParams {
        exposure: 0.3,
        contrast: 18.0,
        ..grainatlas_core::photometric::ToneParams::neutral()
    };
    let lut = grainatlas_core::photometric::tone::lut(&tone);
    let img = layout::AreaImage {
        id: "a",
        name: "Synthetic",
        sample: "Synthetic",
        w: 256,
        h: 1,
        px: &source,
        lut,
        um_per_px: 1.0,
        edits: None,
        source_size_um: None,
    };
    let (png, _) = layout::sheets::band_png(&img, [0.0, 0.0, 256.0, 1.0], &[], &Default::default());
    let editor: Vec<_> = source.iter().map(|v| lut[*v as usize]).collect();
    assert_eq!(png_pixels(&png).2, editor);
    let page = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297"><image x="10" y="10" width="190" height="10" preserveAspectRatio="none" href="data:image/png;base64,{}"/><text x="10" y="30">Synthetic grain 1</text></svg>"#,
        layout::base64(&png)
    );
    let original = page.clone();
    for enabled in [false, true] {
        let paper = PaperBrightness {
            enabled,
            ..Default::default()
        };
        let printable = paper_lift::svg(&page, paper).unwrap();
        assert_eq!(
            svg_images(&printable)[0].2,
            editor
                .iter()
                .map(|v| paper.table()[*v as usize])
                .collect::<Vec<_>>()
        );
        assert_eq!(
            paper_lift::svg(&printable, paper).unwrap(),
            printable,
            "printer/PDF preparation cannot apply twice"
        );
        if !enabled {
            assert_eq!(printable, page);
        }
        let pdf = check_pdf(std::slice::from_ref(&page), paper);
        if !enabled {
            assert_eq!(
                pdf,
                layout::pdf::pdf_from_svgs(std::slice::from_ref(&page)).unwrap()
            );
        }
        assert_eq!(pdf_images(&pdf), svg_images(&printable));
        // PDF of already prepared browser/Windows pages is also exactly once.
        assert_eq!(
            pdf_images(&layout::pdf::pdf_from_svgs(&[printable.into_owned()]).unwrap()),
            pdf_images(&pdf)
        );
    }
    assert_eq!(page, original);
    assert_eq!(img.px, &source);
    assert_eq!(img.lut, lut);
}

#[test]
fn paper_lift_staged_grain_and_whole_exports_keep_preview_registration_and_source() {
    let (session, project, _) = support::synthetic();
    let grains = project.extra["grainatlas_ui"]["grains"].to_string();
    let tone = project.extra["grainatlas_ui"]["tone"].to_string();
    let image_before = session
        .export_png(
            "a",
            &serde_json::to_string(&project.areas[0].params.tone).unwrap(),
        )
        .unwrap();
    for whole in [false, true] {
        let preview: Value = serde_json::from_str(
            &if whole {
                session.print_whole_preview(r#"{"area_id":"a"}"#, &tone)
            } else {
                session.print_sheets_preview("{}", &grains, &tone, "")
            }
            .unwrap(),
        )
        .unwrap();
        let id = preview["job_id"].as_u64().unwrap() as usize;
        let total = preview["pages"].as_array().unwrap().len();
        for page in 0..total {
            session.print_task(id, "quality", page).unwrap();
        }
        let original = session.print_task(id, "full", 0).unwrap();
        let full: Value = serde_json::from_slice(&original).unwrap();
        let pages: Vec<String> = serde_json::from_value(full["pages"].clone()).unwrap();
        for enabled in [false, true] {
            let paper = PaperBrightness {
                enabled,
                ..Default::default()
            };
            session
                .print_task_with_paper(id, "pdf_begin", 0, Some(paper))
                .unwrap();
            for page in 0..total {
                session.print_task(id, "pdf_prepare", page).unwrap();
            }
            for page in 0..total {
                session.print_task(id, "pdf_page", page).unwrap();
            }
            let pdf = session.print_task(id, "pdf_finish", 0).unwrap();
            assert_eq!(pdf_images(&pdf), pdf_images(&check_pdf(&pages, paper)));
            let printer: Vec<String> = serde_json::from_str(
                &paper_lift::output(
                    &full["pages"].to_string(),
                    &serde_json::to_string(&paper).unwrap(),
                )
                .unwrap(),
            )
            .unwrap();
            let expected: Vec<_> = printer.iter().flat_map(|s| svg_images(s)).collect();
            for image in pdf_images(&pdf) {
                assert!(expected.contains(&image));
            }
            assert_eq!(
                session.print_task(id, "full", 0).unwrap(),
                original,
                "preview, plan and registration unchanged"
            );
        }
    }
    assert_eq!(
        session
            .export_png(
                "a",
                &serde_json::to_string(&project.areas[0].params.tone).unwrap()
            )
            .unwrap(),
        image_before
    );
}

#[test]
fn paper_lift_settings_round_trip_and_calibration_uses_the_same_encoding() {
    let (_, mut project, _) = support::synthetic();
    project.extra.insert(
        "print_settings".into(),
        json!({"paper_brightness":{"enabled":false,"gamma":1.6}}),
    );
    project.extra.insert(
        "print_sheets".into(),
        json!({"version":99,"edits":[{"synthetic":"preserved"}]}),
    );
    let before: Value = serde_json::from_str(&project.to_json()).unwrap();
    let project: grainatlas_core::project::Project =
        serde_json::from_value(before.clone()).unwrap();
    let after: Value = serde_json::from_str(&project.to_json()).unwrap();
    assert_eq!(before, after);
    let strip = paper_lift::test_strip().unwrap();
    let images = svg_images(&strip);
    assert_eq!(images.len(), 10);
    for (i, gamma) in [1.0, 1.15, 1.25, 1.4, 1.6].into_iter().enumerate() {
        assert!(strip.contains(&format!("g = {gamma:.2}")));
        let table = PaperBrightness {
            enabled: true,
            gamma,
        }
        .table();
        for which in 0..2 {
            assert_eq!(
                images[2 * i + which].2,
                images[which]
                    .2
                    .iter()
                    .map(|v| table[*v as usize])
                    .collect::<Vec<_>>()
            );
            assert!(images[2 * i + which].2.contains(&0));
        }
    }
    let pdf = layout::pdf::pdf_from_svgs(std::slice::from_ref(&strip)).unwrap();
    assert_eq!(pdf_images(&pdf).len(), 10);
    assert_eq!(
        paper_lift::svg(&strip, PaperBrightness::default()).unwrap(),
        strip
    );
    // Optional local artifact for visual review; never writes source data.
    if let Ok(path) = std::env::var("PAPER_STRIP_PDF") {
        std::fs::write(path, pdf).unwrap();
    }
}
