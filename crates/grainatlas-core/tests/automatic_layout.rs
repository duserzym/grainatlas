//! Invented geometry only. No instrument packages or source folders.
#[allow(dead_code)]
#[path = "../examples/support/mod.rs"]
mod support;
use grainatlas_core::{
    layout::{
        AreaImage,
        sheets::{self, *},
    },
    ownership::Ownership,
    project::AreaRecord,
    segment::Grain,
};
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet};

struct Fixture {
    rec: AreaRecord,
    gs: BTreeMap<String, Vec<Grain>>,
    px: Vec<u8>,
    w: usize,
    h: usize,
}
impl Fixture {
    fn new(n: usize, slant: bool) -> Self {
        let (_, project, _) = support::synthetic();
        let mut rec = project.areas[0].clone();
        rec.id = "A".into();
        rec.name = "Area A".into();
        rec.sample = "Sample A".into();
        rec.mosaic = None;
        rec.placement = None;
        // 38 grains, two long rows. A central free column admits 19/19:
        // each half has ten grains above and nine below.
        let w = 4600;
        let h = 2000;
        let gs=(0..n).map(|i| {
            let group=i/19;let local=i%19;let col=local/2;let row=local%2;
            let x=180.0+group as f64*2060.0+col as f64*200.0;
            let y=220.0+row as f64*345.0+if slant{x*0.13}else{0.0};
            let [ww,hh]=[150.0,248.0];let b=[x-ww/2.0,y-hh/2.0,x+ww/2.0,y+hh/2.0];
            serde_json::from_value(json!({"id":format!("40000000-0000-4000-8000-{:012}",i+1),"number":i+1,"label":format!("G{}",i+1),"polygon_um":[[b[0],b[1]],[b[2],b[1]],[b[2],b[3]],[b[0],b[3]]],"bbox_um":b,"centroid_um":[x,y],"area_um2":ww*hh,"eq_diameter_um":248.0,"major_um":248.0,"minor_um":150.0,"orientation_deg":0.0,"mean_intensity":0.5,"manual":true,"scale_bar_um":25.0})).unwrap()
        }).collect();
        Self {
            rec,
            gs: BTreeMap::from([("A".into(), gs)]),
            px: Vec::new(),
            w,
            h,
        }
    }
    fn areas(&self) -> Vec<SheetArea<'_>> {
        vec![SheetArea {
            rec: &self.rec,
            img: AreaImage {
                source_size_um: None,
                edits: None,
                id: "A",
                name: "Area A",
                sample: "Sample A",
                w: self.w,
                h: self.h,
                px: &self.px,
                lut: std::array::from_fn(|i| i as u8),
                um_per_px: 1.0,
            },
        }]
    }
    fn plan(&self, p: &SheetParams) -> SheetPlan {
        plan_sheets(
            p,
            &self.areas(),
            &self.gs,
            &Ownership::default(),
            &SheetMeta {
                package: "Synthetic package".into(),
                ..Default::default()
            },
        )
    }
    fn render(&self, p: &SheetPlan) -> SheetResult {
        render_plan_with_images(
            p,
            &self.areas(),
            &self.gs,
            &Ownership::default(),
            &|_, _| (Vec::new(), "kept".into()),
        )
    }
    fn check(&self, p: &SheetPlan) -> SheetResult {
        let r = self.render(p);
        assert_eq!(r.audit, Audit::default(), "{:?}", r.problems);
        assert!(r.problems.is_empty());
        let ids: Vec<_> = r
            .registration
            .bands
            .iter()
            .flat_map(|b| b.grains.iter().map(|g| g.id))
            .collect();
        assert_eq!(ids.len(), self.gs["A"].len());
        assert_eq!(ids.iter().collect::<BTreeSet<_>>().len(), ids.len());
        for band in &r.registration.bands {
            for g in &band.grains {
                let grain = self.gs["A"].iter().find(|v| v.id == g.id).unwrap();
                let tr = band.transform.as_ref().unwrap();
                for mount in [
                    grain.centroid_um,
                    [grain.centroid_um[0] + 3.25, grain.centroid_um[1] - 2.75],
                ] {
                    let paper = sheets::arrange::point(tr.mount_to_paper, mount);
                    let back = sheets::arrange::point(tr.paper_to_mount, paper);
                    for d in 0..2 {
                        assert!((back[d] - mount[d]).abs() < 1e-9);
                    }
                }
            }
        }
        r
    }
}
fn params() -> SheetParams {
    SheetParams {
        paper: "letter".into(),
        min_grain_um: 0.0,
        ..Default::default()
    }
}

#[test]
fn handmade_38_grains_two_balanced_bands_scale_fill_gap_and_mapping() {
    let f = Fixture::new(38, false);
    let p = params();
    let plan = f.plan(&p);
    let r = f.check(&plan);
    let old = f.render(&f.plan(&SheetParams {
        planner_version: 0,
        um_per_mm: 12.5,
        ..p.clone()
    }));
    assert_eq!(r.stats.sheets, 1);
    assert_eq!(r.stats.bands, 2);
    let bs = &r.registration.bands;
    assert!(bs[0].grains.len().abs_diff(bs[1].grains.len()) <= 1);
    let width = |b: &BandRecord| b.sheet_rect_mm[2] - b.sheet_rect_mm[0];
    assert!((width(&bs[0]) - width(&bs[1])).abs() < 1e-9);
    assert!(12.5 / plan.um_per_mm >= 1.6, "scale {}", plan.um_per_mm);
    let gap = bs[1].sheet_rect_mm[1] - bs[0].sheet_rect_mm[3];
    assert!((9.0..=20.0 + 1e-8).contains(&gap));
    assert!((bs[0].sheet_rect_mm[1] - plan.sheet_bodies[0].body_rect_mm[1]).abs() < 1e-8);
    // Images occupy >80% of the body: at most 9 mm writing space and modest
    // aspect-ratio slack, while margins/header/footer are excluded explicitly.
    assert!(r.stats.fill.band_area > 0.80, "{}", r.stats.fill.band_area);
    assert!(
        bs.iter()
            .all(|b| b.repeated_um.is_empty() && b.context.is_empty())
    );
    assert!(plan.strips.iter().all(|s| !s.cont));
    assert_eq!(plan, f.plan(&p));
    println!(
        "38: old {:.4} um/mm, {:.2}% fill, {} pages; new {:.4} um/mm, {:.2}% fill, {} pages, median {:.2} mm",
        old.registration.um_per_mm,
        old.stats.fill.band_area * 100.0,
        old.stats.sheets,
        plan.um_per_mm,
        r.stats.fill.band_area * 100.0,
        r.stats.sheets,
        248.0 / plan.um_per_mm
    );
    let svg = roxmltree::Document::parse(&r.pages[0]).unwrap();
    assert_eq!(
        svg.descendants()
            .filter(|n| n.attribute("data-header") == Some("compact"))
            .count(),
        1
    );
    // True-scale key and scale bar, reserved clear of the grain boxes.
    let dot = svg
        .descendants()
        .find(|n| n.attribute("data-spot-um") == Some("25"))
        .unwrap();
    assert!(
        (dot.attribute("r").unwrap().parse::<f64>().unwrap() - 25.0 / plan.um_per_mm / 2.0).abs()
            < 1e-5
    );
    for node in svg
        .descendants()
        .filter(|n| n.attribute("data-annotation-box").is_some())
    {
        let box_mm: Vec<f64> = node
            .attribute("data-annotation-box")
            .unwrap()
            .split_whitespace()
            .map(|s| s.parse().unwrap())
            .collect();
        for band in bs {
            for g in &band.grains {
                let gr = f.gs["A"].iter().find(|v| v.id == g.id).unwrap();
                let tr = band.transform.as_ref().unwrap().mount_to_paper;
                let a = sheets::arrange::point(tr, [gr.bbox_um[0], gr.bbox_um[1]]);
                let b = sheets::arrange::point(tr, [gr.bbox_um[2], gr.bbox_um[3]]);
                assert!(
                    box_mm[2] <= a[0]
                        || box_mm[0] >= b[0]
                        || box_mm[3] <= a[1]
                        || box_mm[1] >= b[1]
                );
            }
        }
    }
    let bar = svg
        .descendants()
        .find(|n| n.attribute("data-scale-um").is_some())
        .unwrap();
    assert!(
        bar.attribute("data-scale-um")
            .unwrap()
            .parse::<f64>()
            .unwrap()
            > 0.0
    );
    let bar_um = bar
        .attribute("data-scale-um")
        .unwrap()
        .parse::<f64>()
        .unwrap();
    let path = bar.children().find(|n| n.has_tag_name("path")).unwrap();
    let length = path
        .attribute("d")
        .unwrap()
        .split('h')
        .nth(1)
        .unwrap()
        .parse::<f64>()
        .unwrap();
    assert!((length - bar_um / plan.um_per_mm).abs() < 0.0001);
    let cx = dot.attribute("cx").unwrap().parse::<f64>().unwrap();
    let cy = dot.attribute("cy").unwrap().parse::<f64>().unwrap();
    let radius = 25.0 / plan.um_per_mm / 2.0;
    for band in bs {
        for g in &band.grains {
            let gr = f.gs["A"].iter().find(|v| v.id == g.id).unwrap();
            let t = &band.transform.as_ref().unwrap().mount_to_paper;
            let a = sheets::arrange::point(*t, [gr.bbox_um[0], gr.bbox_um[1]]);
            let b = sheets::arrange::point(*t, [gr.bbox_um[2], gr.bbox_um[3]]);
            assert!(
                cx + radius < a[0]
                    || cx - radius > b[0]
                    || cy + radius < a[1]
                    || cy - radius > b[1]
            );
        }
    }
}

#[test]
fn slanted_bands_use_local_heights_and_preserve_every_grain() {
    let f = Fixture::new(38, true);
    let p = f.plan(&params());
    let r = f.check(&p);
    assert!(r.stats.bands >= 2);
    let global = f.gs["A"].iter().map(|g| g.bbox_um[3]).fold(0.0, f64::max)
        - f.gs["A"]
            .iter()
            .map(|g| g.bbox_um[1])
            .fold(f64::INFINITY, f64::min);
    assert!(
        r.registration
            .bands
            .iter()
            .all(|b| b.mosaic_rect_um[3] - b.mosaic_rect_um[1] < global)
    );
}
#[test]
fn small_and_long_grains_and_all_papers_stay_inside_printable_margins() {
    for n in [1, 2, 3, 38, 60, 150] {
        let mut f = Fixture::new(n, false);
        f.w = 20000;
        for paper in ["letter", "a4", "tabloid", "a3"] {
            for orientation in ["portrait", "landscape", "auto"] {
                let p = SheetParams {
                    paper: paper.into(),
                    orientation: orientation.into(),
                    margin_mm: 4.0,
                    ..params()
                };
                let plan = f.plan(&p);
                f.check(&plan);
                if n <= 3 {
                    assert!(248.0 / plan.um_per_mm <= 60.0 + 1e-7);
                    assert!(248.0 / plan.um_per_mm > 35.0);
                }
                if n >= 60 {
                    assert!(
                        plan.sheet_bodies.len() > 1,
                        "n={n} {paper} {orientation} k={} bands={}",
                        plan.um_per_mm,
                        plan.strips.len()
                    );
                }
            }
        }
    }
    let mut f = Fixture::new(1, false);
    let g = &mut f.gs.get_mut("A").unwrap()[0];
    g.bbox_um = [50.0, 100.0, 4350.0, 130.0];
    g.centroid_um = [2200.0, 115.0];
    g.polygon_um = vec![
        [50.0, 100.0],
        [4350.0, 100.0],
        [4350.0, 130.0],
        [50.0, 130.0],
    ];
    let p = f.plan(&params());
    f.check(&p);
    assert!(4300.0 / p.um_per_mm <= 60.0 + 1e-7);
}
#[test]
fn two_small_samples_share_without_reducing_either_scale() {
    let mut f = Fixture::new(2, false);
    f.gs.get_mut("A").unwrap()[1].sample = Some("Sample B".into());
    let p = f.plan(&params());
    let r = f.check(&p);
    assert_eq!(p.sheet_bodies.len(), 1);
    for name in ["Sample A", "Sample B"] {
        let mut alone = Fixture::new(2, false);
        alone.gs.get_mut("A").unwrap().retain(|g| {
            if name == "Sample A" {
                g.number == 1
            } else {
                g.number == 2
            }
        });
        assert_eq!(
            p.sample_scales[name].um_per_mm,
            alone.plan(&params()).um_per_mm
        );
        assert!(r.pages[0].contains(name));
    }
}
#[test]
fn native_pixels_only_downsample_above_600_dpi() {
    let mut f = Fixture::new(1, false);
    f.px = vec![40; f.w * f.h];
    for k in [4.2, 32.0] {
        let plan = f.plan(&SheetParams {
            um_per_mm: k,
            ..params()
        });
        let result = sheets::render_plan(&plan, &f.areas(), &f.gs, &Ownership::default());
        assert_eq!(result.registration.scale, "fixed");
        assert_eq!(result.registration.um_per_mm, k);
        let doc = roxmltree::Document::parse(&result.pages[0]).unwrap();
        let image = doc
            .descendants()
            .find(|n| {
                n.has_tag_name("image")
                    && n.attribute("data-band-frame").is_none()
                    && n.attribute("data-foreign-mask").is_none()
            })
            .unwrap();
        let href = image
            .attribute(("http://www.w3.org/1999/xlink", "href"))
            .unwrap();
        let raw = decode_base64(href.split_once(',').unwrap().1);
        let decoded = image::load_from_memory(&raw).unwrap();
        let b = &result.registration.bands[0];
        let pw = b.sheet_rect_mm[2] - b.sheet_rect_mm[0];
        let ph = b.sheet_rect_mm[3] - b.sheet_rect_mm[1];
        let crop = b.mosaic_rect_um;
        let native = [
            crop[2].round() - crop[0].round(),
            crop[3].round() - crop[1].round(),
        ];
        let factor = (600.0 * pw / 25.4 / native[0])
            .min(600.0 * ph / 25.4 / native[1])
            .min(1.0);
        assert_eq!(
            [decoded.width(), decoded.height()],
            [
                (native[0] * factor).floor() as u32,
                (native[1] * factor).floor() as u32
            ]
        );
        let dpi = (decoded.width() as f64 / pw).min(decoded.height() as f64 / ph) * 25.4;
        assert!((result.stats.resolution[0].effective_dpi - dpi).abs() < 1e-8);
        assert!(dpi <= 600.0 + 1e-7);
    }
}
fn decode_base64(input: &str) -> Vec<u8> {
    let mut out = Vec::new();
    let mut value = 0u32;
    let mut bits = 0;
    for c in input.bytes().filter(|c| *c != b'=') {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => continue,
        };
        value = (value << 6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((value >> bits) as u8);
        }
    }
    out
}

#[test]
fn header_modes_long_fields_and_footer_hide_source_paths() {
    let f = Fixture::new(38, false);
    for header in ["compact", "full", "none"] {
        let mut plan = f.plan(&SheetParams {
            header: header.into(),
            ..params()
        });
        plan.meta.source = "source-root/mosaic-folder".into();
        plan.meta.package = "Synthetic package".into();
        plan.meta.sample_metadata.insert(
            "Sample A".into(),
            SampleMetadata {
                lab_number: Some("LAB-001".into()),
                mineral: Some("Mineral A".into()),
                rock_type: Some("W".repeat(600)),
                collector: Some("Collector A".into()),
                organisation: Some("Organisation A".into()),
                note: Some("Stored note".into()),
                ..Default::default()
            },
        );
        let r = f.check(&plan);
        let svg = roxmltree::Document::parse(&r.pages[0]).unwrap();
        assert!(!r.pages[0].contains("source-root"));
        assert_eq!(r.registration.source, "source-root/mosaic-folder");
        assert!(r.pages[0].contains("Synthetic package"));
        if header == "compact" {
            let text = svg
                .descendants()
                .find(|n| n.attribute("data-header") == Some("compact"))
                .unwrap();
            assert!(
                text.descendants()
                    .filter_map(|n| n.text())
                    .collect::<String>()
                    .contains('…')
            );
            assert_eq!(r.registration.sheet_bodies[0].header_mm, 5.0);
        }
        if header == "none" {
            assert!(!r.pages[0].contains("data-header="));
        }
        assert_eq!(r.registration.sample_metadata, plan.meta.sample_metadata);
    }
}
#[test]
fn metadata_save_publish_recovery_and_legacy_replay_preserve_registered_records() {
    let (mut session, mut project, _) = support::synthetic();
    let before = project.extra["grainatlas_ui"].clone();
    let details = json!({"Synthetic area":{"lab_number":"LAB-001","mineral":"Mineral A","note":"Stored note","igsn":"IGSN-001"}});
    project
        .extra
        .insert("sample_metadata".into(), details.clone());
    let recovered = grainatlas_core::project::Project::from_json(&project.to_json()).unwrap();
    assert_eq!(recovered.extra["sample_metadata"], details);
    assert_eq!(recovered.extra["grainatlas_ui"], before);
    session.load_project(&project.to_json()).unwrap();
    let atlas = session.atlas_files(&project.to_json(), "").unwrap();
    let published: serde_json::Value =
        serde_json::from_slice(&atlas.iter().find(|(n, _)| n == "project.json").unwrap().1)
            .unwrap();
    assert_eq!(published["sample_metadata"], details);
    let f = Fixture::new(38, false);
    let legacy = f.plan(&SheetParams {
        planner_version: 0,
        ..params()
    });
    let stored = PrintEdits {
        anchors: vec![],
        base_plan: None,
        version: 1,
        params: legacy.params.clone(),
        um_per_mm: legacy.um_per_mm,
        edits: vec![StripEdit::Label {
            strip: legacy.strips[0].key.clone(),
            text: "Area A".into(),
        }],
    };
    let mut json = serde_json::to_value(&stored).unwrap();
    json["params"]
        .as_object_mut()
        .unwrap()
        .remove("planner_version");
    let stored: PrintEdits = serde_json::from_value(json).unwrap();
    assert_eq!(stored.params.planner_version, 0);
    let fresh = f.plan(&params());
    let replayed = sheets::replay(&fresh, &stored, &f.areas(), &f.gs);
    assert!(replayed.dropped.is_empty(), "{:?}", replayed.dropped);
    assert_eq!(replayed.applied, 1);
    assert_eq!(replayed.plan.params.planner_version, 0);
    assert_eq!(replayed.plan.targets, legacy.targets);
}
#[test]
fn repeated_option_has_one_owner_per_grain_and_custom_gaps_hold() {
    let f = Fixture::new(38, false);
    for gap in [0.0, 9.0, 20.0] {
        let p = f.plan(&SheetParams {
            writing_gap_mm: gap,
            ..params()
        });
        let r = f.check(&p);
        for pair in r.registration.bands.windows(2) {
            if pair[0].sheet == pair[1].sheet {
                let actual = pair[1].sheet_rect_mm[1] - pair[0].sheet_rect_mm[3];
                assert!(actual >= gap - 1e-8 && actual <= 20.0 + 1e-8);
                let body = &p.sheet_bodies[pair[0].sheet - 1].body_rect_mm;
                let sum = p
                    .strips
                    .iter()
                    .filter(|s| s.sheet + 1 == pair[0].sheet)
                    .map(|s| s.size_mm[1])
                    .sum::<f64>();
                let count = p
                    .strips
                    .iter()
                    .filter(|s| s.sheet + 1 == pair[0].sheet)
                    .count();
                let expected = ((body[3] - body[1] - sum) / (count - 1) as f64).clamp(gap, 20.0);
                assert!((actual - expected).abs() < 1e-8);
            }
        }
    }
    let p = f.plan(&SheetParams {
        repeat_context: true,
        um_per_mm: 8.0,
        ..params()
    });
    let r = f.check(&p);
    assert!(
        r.registration
            .bands
            .iter()
            .any(|b| !b.repeated_um.is_empty())
    );
}

#[test]
fn seven_samples_use_seven_pages_and_keep_names_and_links() {
    let mut fixtures: Vec<_> = [21, 2, 38, 42, 50, 30, 38]
        .into_iter()
        .enumerate()
        .map(|(i, n)| {
            let mut f = Fixture::new(n, false);
            f.w = 20000;
            f.rec.id = format!("Area{i}");
            f.rec.sample = format!("Sample {i}");
            let gs = f.gs.remove("A").unwrap();
            f.gs.insert(f.rec.id.clone(), gs);
            f
        })
        .collect();
    for (ai, f) in fixtures.iter_mut().enumerate() {
        for g in f.gs.get_mut(&f.rec.id).unwrap() {
            g.id = format!("40000000-0000-4000-8{:03}-{:012}", ai, g.number)
                .parse()
                .unwrap();
        }
    }
    let areas: Vec<_> = fixtures
        .iter()
        .map(|f| SheetArea {
            rec: &f.rec,
            img: AreaImage {
                source_size_um: None,
                edits: None,
                id: &f.rec.id,
                name: &f.rec.name,
                sample: &f.rec.sample,
                w: f.w,
                h: f.h,
                px: &[],
                lut: [128; 256],
                um_per_px: 1.0,
            },
        })
        .collect();
    let grains: BTreeMap<_, _> = fixtures.iter().flat_map(|f| f.gs.clone()).collect();
    let before = grains.clone();
    let p = plan_sheets(
        &params(),
        &areas,
        &grains,
        &Ownership::default(),
        &SheetMeta::default(),
    );
    let r = render_plan_with_images(&p, &areas, &grains, &Ownership::default(), &|_, _| {
        (Vec::new(), "kept".into())
    });
    assert_eq!(r.audit, Audit::default());
    assert_eq!(r.stats.sheets, 7);
    assert_eq!(r.stats.grains, 221);
    assert_eq!(before, grains);
}

#[test]
fn metadata_render_preserves_spots_names_links_and_registration_at_full_precision() {
    let (session, project, _) = support::synthetic();
    let before = session.project_json().unwrap();
    let ui = &project.extra["grainatlas_ui"];
    let r: serde_json::Value = serde_json::from_str(
        &session
            .print_sheets(
                &serde_json::to_string(&params()).unwrap(),
                &ui["grains"].to_string(),
                &ui["tone"].to_string(),
            )
            .unwrap(),
    )
    .unwrap();
    let mut plan: SheetPlan = serde_json::from_value(r["plan"].clone()).unwrap();
    plan.print_spots = Some(serde_json::from_value(ui["spots"].clone()).unwrap());
    let output: serde_json::Value = serde_json::from_str(
        &session
            .print_plan_render(
                &serde_json::to_string(&plan).unwrap(),
                "[]",
                &ui["grains"].to_string(),
                &ui["tone"].to_string(),
            )
            .unwrap(),
    )
    .unwrap();
    let bands: Vec<BandRecord> =
        serde_json::from_value(output["registration"]["bands"].clone()).unwrap();
    for spot in plan.print_spots.as_ref().unwrap() {
        let band = bands
            .iter()
            .find(|b| b.grains.iter().any(|g| Some(g.id) == spot.grain_id))
            .unwrap();
        let t = band.transform.as_ref().unwrap();
        let source = [spot.x_um, spot.y_um];
        let back = sheets::arrange::point(
            t.paper_to_mount,
            sheets::arrange::point(t.mount_to_paper, source),
        );
        assert!((source[0] - back[0]).abs() < 1e-12 && (source[1] - back[1]).abs() < 1e-12);
    }
    assert_eq!(session.project_json().unwrap(), before);
}

impl Fixture {
    fn staggered(n: usize, seed: usize) -> Self {
        let mut f = Self::new(n, false);
        let gs = f.gs.get_mut("A").unwrap();
        let mut x = 160.0;
        for col in 0..n.div_ceil(2) {
            let mut right = x;
            for row in 0..2 {
                let i = col * 2 + row;
                if i >= n {
                    break;
                }
                let long = 250.0 + ((col * 43 + row * 29 + seed * 17) % 141) as f64;
                let height = 92.0 + ((col * 13 + seed * 7) % 39) as f64;
                let left = x + row as f64 * (13 + (col * 7 + seed) % 25) as f64;
                let top = 200.0 + row as f64 * 205.0 + (col % 3) as f64 * 4.0;
                set_box(&mut gs[i], [left, top, left + long, top + height]);
                right = right.max(left + long);
                gs[i].eq_diameter_um = long;
                gs[i].major_um = long;
                gs[i].minor_um = height;
            }
            let gap = 2.0 + ((col * 47 + seed * 31) % 209) as f64;
            if col + 1 < n.div_ceil(2) {
                let mut artifact = gs[0].clone();
                artifact.id = uuid::Uuid::from_u128(90000 + col as u128);
                artifact.number = 0;
                artifact.label = None;
                artifact.artifact = Some(grainatlas_core::segment::Artifact::Manual);
                set_box(
                    &mut artifact,
                    [right + gap * 0.25, 200.0, right + gap * 0.75, 550.0],
                );
                gs.push(artifact);
            }
            x = right + gap;
        }
        f.w = x.ceil() as usize + 160;
        f.h = 800;
        f
    }
}
fn set_box(g: &mut Grain, b: [f64; 4]) {
    g.bbox_um = b;
    g.centroid_um = [(b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0];
    g.polygon_um = vec![[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]];
    g.area_um2 = (b[2] - b[0]) * (b[3] - b[1]);
}
fn check_targets(f: &Fixture, plan: &SheetPlan) -> SheetResult {
    let r = f.render(plan);
    assert_eq!(r.audit, Audit::default(), "{:?}", r.problems);
    assert!(r.problems.is_empty());
    let targets: Vec<_> = f.gs["A"].iter().filter(|g| g.is_grain()).collect();
    let ids: Vec<_> = r
        .registration
        .bands
        .iter()
        .flat_map(|b| b.grains.iter().map(|g| g.id))
        .collect();
    assert_eq!(ids.len(), targets.len());
    assert_eq!(ids.iter().collect::<BTreeSet<_>>().len(), targets.len());
    for band in &r.registration.bands {
        let t = band.transform.as_ref().unwrap();
        assert_eq!(band.image_rect_mm, Some(band.sheet_rect_mm));
        let frame = band.frame_rect_mm.unwrap();
        assert!(
            frame[0] <= band.sheet_rect_mm[0] + 1e-8 && frame[2] >= band.sheet_rect_mm[2] - 1e-8
        );
        let own_x0 = band
            .grains
            .iter()
            .map(|bg| targets.iter().find(|g| g.id == bg.id).unwrap().bbox_um[0])
            .fold(f64::INFINITY, f64::min);
        let own_x1 = band
            .grains
            .iter()
            .map(|bg| targets.iter().find(|g| g.id == bg.id).unwrap().bbox_um[2])
            .fold(f64::NEG_INFINITY, f64::max);
        let centre = sheets::arrange::point(
            t.mount_to_paper,
            [(own_x0 + own_x1) / 2.0, band.mosaic_rect_um[1]],
        );
        assert!((centre[0] - (frame[0] + frame[2]) / 2.0).abs() < 1e-8);
        for bg in &band.grains {
            let g = targets.iter().find(|g| g.id == bg.id).unwrap();
            for point in g.polygon_um.iter().chain(std::iter::once(&g.centroid_um)) {
                let paper = sheets::arrange::point(t.mount_to_paper, *point);
                let back = sheets::arrange::point(t.paper_to_mount, paper);
                for d in 0..2 {
                    assert!((back[d] - point[d]).abs() < 1e-9);
                }
            }
            for mask in &band.masked_um {
                assert!(
                    mask[2] <= g.bbox_um[0]
                        || mask[0] >= g.bbox_um[2]
                        || mask[3] <= g.bbox_um[1]
                        || mask[1] >= g.bbox_um[3]
                );
            }
        }
    }
    r
}
#[test]
fn narrow_gaps_unequal_halves_and_artifacts_never_veto_wide_frames() {
    for (n, seed) in [(27, 0), (38, 1), (42, 2), (50, 3), (38, 4)] {
        let f = Fixture::staggered(n, seed);
        let p = params();
        let old = f.plan(&SheetParams {
            planner_version: 2,
            ..p.clone()
        });
        assert_eq!(old.strips.len(), 1, "fixture must reproduce the old veto");
        let new = f.plan(&p);
        let r = check_targets(&f, &new);
        assert!(new.strips.len() >= 2);
        assert_eq!(new.sheet_bodies.len(), 1);
        assert!(
            old.um_per_mm / new.um_per_mm >= 1.7,
            "{n}: old {}, new {}",
            old.um_per_mm,
            new.um_per_mm
        );
        let widths: Vec<_> = r
            .registration
            .bands
            .iter()
            .map(|b| {
                let r = b.frame_rect_mm.unwrap();
                r[2] - r[0]
            })
            .collect();
        assert!(widths.iter().all(|w| (w - widths[0]).abs() < 1e-8));
        let bw = new.paper_mm[0] - 2.0 * new.params.margin_mm;
        assert!(widths[0] / bw > 0.95);
        for b in &r.registration.bands {
            assert!(b.grains.len() as f64 >= 0.6 * n as f64 / new.strips.len() as f64 - 1e-8);
        }
        assert!((new.strips[0].origin_mm[1] - new.sheet_bodies[0].body_rect_mm[1]).abs() < 1e-8);
        if n == 38 {
            let two = f.plan(&SheetParams {
                min_cut_grains: 19,
                ..p.clone()
            });
            assert_eq!(two.strips.len(), 2);
            check_targets(&f, &two);
            assert!(
                two.strips
                    .iter()
                    .all(|s| (18..=20).contains(&s.bands[0].grains.len()))
            );
        }
        assert!(r.stats.grain_labels_skipped <= f.render(&old).stats.grain_labels_skipped);
        assert_eq!(
            serde_json::to_value(&new).unwrap(),
            serde_json::to_value(f.plan(&p)).unwrap()
        );
        println!(
            "staggered {n} seed {seed}: old {:.4}, new {:.4} µm/mm; {:.3}×; {} bands; frame width {:.2}%",
            old.um_per_mm,
            new.um_per_mm,
            old.um_per_mm / new.um_per_mm,
            new.strips.len(),
            widths[0] / bw * 100.0
        );
    }
}
#[test]
fn overlap_masks_foreign_pixels_and_never_an_owner() {
    let mut f = Fixture::new(20, false);
    f.w = 5200;
    f.h = 900;
    // Alternating rows, all x projections overlap: no clean vertical cut exists.
    for (i, g) in f.gs.get_mut("A").unwrap().iter_mut().enumerate() {
        let x = 150.0 + i as f64 * 180.0;
        let y = 150.0 + (i % 2) as f64 * 420.0;
        set_box(g, [x, y, x + 250.0, y + 90.0]);
    }
    let mut p = f.plan(&SheetParams {
        min_cut_grains: 10,
        ..params()
    });
    let before = f.gs.clone();
    p.print_spots=Some(f.gs["A"].iter().enumerate().map(|(i,g)|serde_json::from_value(json!({"id":format!("50000000-0000-4000-8000-{:012}",i+1),"area_id":"A","name":format!("Spot {}",i+1),"sample":"Sample A","grain_id":g.id,"grain_number":g.number,"n":1,"x_um":g.centroid_um[0],"y_um":g.centroid_um[1],"diameter_um":25.0})).unwrap()).collect());
    let spots_before = p.print_spots.clone();
    let r = check_targets(&f, &p);
    assert_eq!(f.gs, before);
    assert_eq!(p.print_spots, spots_before);
    for spot in p.print_spots.as_ref().unwrap() {
        let band = r
            .registration
            .bands
            .iter()
            .find(|b| b.grains.iter().any(|g| Some(g.id) == spot.grain_id))
            .unwrap();
        let transform = band.transform.as_ref().unwrap();
        let original = [spot.x_um, spot.y_um];
        let paper = sheets::arrange::point(transform.mount_to_paper, original);
        let back = sheets::arrange::point(transform.paper_to_mount, paper);
        assert!((back[0] - original[0]).abs() < 1e-10 && (back[1] - original[1]).abs() < 1e-10);
    }

    assert!(p.strips.len() >= 2);
    assert!(
        r.registration.bands.iter().any(|b| !b.masked_um.is_empty()),
        "{} {:?}",
        p.um_per_mm,
        r.registration.bands
    );
    assert!(r.pages[0].contains("data-foreign-mask"));
    for band in &r.registration.bands {
        for other in &f.gs["A"] {
            if band.grains.iter().any(|g| g.id == other.id) {
                continue;
            }
            let a = band.mosaic_rect_um;
            let b = other.bbox_um;
            let inter = [
                a[0].max(b[0]),
                a[1].max(b[1]),
                a[2].min(b[2]),
                a[3].min(b[3]),
            ];
            if inter[0] < inter[2] && inter[1] < inter[3] {
                let area = (inter[2] - inter[0]) * (inter[3] - inter[1]);
                let masked: f64 = band
                    .masked_um
                    .iter()
                    .map(|m| {
                        (inter[2].min(m[2]) - inter[0].max(m[0])).max(0.0)
                            * (inter[3].min(m[3]) - inter[1].max(m[1])).max(0.0)
                    })
                    .sum();
                assert!(masked >= area - 1e-8);
            }
        }
    }
}
#[test]
fn sparse_small_grains_use_the_long_direction_and_native_resolution_floor() {
    for n in [1, 2, 3] {
        let mut f = Fixture::new(n, false);
        f.w = 20000;
        f.h = 4000;
        for (i, g) in f.gs.get_mut("A").unwrap().iter_mut().enumerate() {
            set_box(
                g,
                [
                    100.0 + i as f64 * 6000.0,
                    100.0 + i as f64 * 1000.0,
                    350.0 + i as f64 * 6000.0,
                    350.0 + i as f64 * 1000.0,
                ],
            );
        }
        let p = f.plan(&params());
        let r = check_targets(&f, &p);
        assert_eq!(p.sheet_bodies.len(), 1);
        assert_eq!(p.strips.len(), n);
        assert!(25.4 * p.um_per_mm >= 150.0 - 1e-8);
        let native =
            render_plan_with_images(&p, &f.areas(), &f.gs, &Ownership::default(), &|_, r| {
                let w = (r[2] - r[0]).round() as usize;
                let h = (r[3] - r[1]).round() as usize;
                (
                    grainatlas_core::image::encode_png_gray(w, h, &vec![0; w * h]),
                    "kept".into(),
                )
            });
        assert!(
            native
                .stats
                .resolution
                .iter()
                .all(|p| p.effective_dpi >= 150.0 - 1e-8)
        );
        assert!((p.strips[0].origin_mm[1] - p.sheet_bodies[0].body_rect_mm[1]).abs() < 1e-8);
        for pair in p.strips.windows(2) {
            assert_eq!(pair[0].origin_mm[1], pair[1].origin_mm[1]);
            assert!(pair[1].origin_mm[0] > pair[0].origin_mm[0]);
        }
        assert!(r.stats.grains == n);
        let fixed = f.plan(&SheetParams {
            um_per_mm: 4.0,
            ..params()
        });
        assert_eq!(fixed.um_per_mm, 4.0);
    }
}
#[test]
fn small_sample_uses_free_space_below_a_neighbour_without_shrinking() {
    let mut f = Fixture::staggered(27, 2);
    f.gs.get_mut("A").unwrap().retain(|g| g.is_grain());
    let mut small = f.gs["A"][0].clone();
    small.id = uuid::Uuid::from_u128(777);
    small.sample = Some("Small sample".into());
    set_box(&mut small, [100.0, 650.0, 350.0, 750.0]);
    f.gs.get_mut("A").unwrap().push(small.clone());
    let p = SheetParams {
        um_per_mm: 30.0,
        ..params()
    };
    let shared = f.plan(&p);
    let _ = check_targets(&f, &shared);
    assert_eq!(shared.sheet_bodies.len(), 1);
    let mut alone = Fixture::new(1, false);
    alone.gs.insert("A".into(), vec![small]);
    alone.w = f.w;
    alone.h = f.h;
    assert_eq!(
        shared.sample_scales["Small sample"],
        alone.plan(&p).sample_scales["Small sample"]
    );
    assert!(f.render(&shared).pages[0].contains("Small sample"));
}
#[test]
fn stored_version_two_edits_replay_the_original_crop_planner() {
    let f = Fixture::staggered(38, 3);
    let old = f.plan(&SheetParams {
        planner_version: 2,
        ..params()
    });
    let edits = vec![StripEdit::Hide {
        strip: old.strips[0].key.clone(),
    }];
    let stored = PrintEdits {
        anchors: vec![],
        base_plan: None,
        version: 1,
        params: old.params.clone(),
        um_per_mm: old.um_per_mm,
        edits: edits.clone(),
    };
    let replay = sheets::replay(&f.plan(&params()), &stored, &f.areas(), &f.gs);
    let direct = sheets::apply_edits(&old, &edits, &f.areas(), &f.gs);
    assert!(replay.dropped.is_empty());
    assert_eq!(replay.plan, direct.plan);
    assert_eq!(replay.plan.params.planner_version, 2);
}

#[test]
fn labels_use_a_diagonal_leader_when_all_four_neighbours_block_them() {
    let mut f = Fixture::new(5, false);
    f.w = 800;
    f.h = 800;
    let boxes = [
        [300.0, 300.0, 450.0, 450.0],
        [300.0, 100.0, 450.0, 299.0],
        [300.0, 451.0, 450.0, 650.0],
        [100.0, 300.0, 299.0, 450.0],
        [451.0, 300.0, 650.0, 450.0],
    ];
    for (g, b) in f.gs.get_mut("A").unwrap().iter_mut().zip(boxes) {
        set_box(g, b);
    }
    let p = f.plan(&SheetParams {
        um_per_mm: 10.0,
        min_cut_grains: 5,
        ..params()
    });
    let r = check_targets(&f, &p);
    let central = f.gs["A"][0].id.to_string();
    let svg = roxmltree::Document::parse(&r.pages[0]).unwrap();
    assert!(
        svg.descendants()
            .any(|n| n.attribute("data-grain-leader") == Some(central.as_str()))
    );
    assert!(
        svg.descendants()
            .any(|n| n.attribute("data-grain-label") == Some(central.as_str()))
    );
}

#[test]
fn height_limited_cuts_balance_counts_within_three_percent_of_optimum() {
    for (n, bands, first_pitch, rest_pitch) in [(50, 3, 200.0, 100.0), (27, 2, 136.0, 70.0)] {
        let mut f = Fixture::new(n, false);
        f.w = 10000;
        f.h = 1200;
        let mut x = 160.0;
        for (i, g) in f.gs.get_mut("A").unwrap().iter_mut().enumerate() {
            set_box(g, [x, 300.0, x + 50.0, 730.0]);
            x += if i < 10 { first_pitch } else { rest_pitch };
        }
        let p = SheetParams {
            largest_grain_mm: 120.0,
            min_cut_grains: n / bands,
            ..params()
        };
        let plan = f.plan(&p);
        let r = check_targets(&f, &plan);
        assert_eq!(plan.strips.len(), bands);
        let mut counts: Vec<_> = plan
            .strips
            .iter()
            .map(|s| s.bands[0].grains.len())
            .collect();
        counts.sort();
        assert_eq!(
            counts,
            if n == 50 {
                vec![16, 17, 17]
            } else {
                vec![13, 14]
            }
        );
        let body = plan.sheet_bodies[0].body_rect_mm;
        let height = 430.0 + 2.0 * (430.0 * 0.16);
        let fastest = bands as f64 * height / (body[3] - body[1] - 9.0 * (bands - 1) as f64);
        assert!(plan.um_per_mm >= fastest - 1e-8);
        assert!(plan.um_per_mm <= fastest * 1.03 + 1e-8);
        assert_eq!(r.stats.grains, n);
        let xs: Vec<_> = r
            .registration
            .bands
            .iter()
            .map(|b| {
                b.grains
                    .iter()
                    .map(|bg| f.gs["A"].iter().find(|g| g.id == bg.id).unwrap().bbox_um[0])
                    .fold(f64::INFINITY, f64::min)
            })
            .collect();
        assert!(xs.windows(2).all(|w| w[0] <= w[1]));
        println!(
            "height-limited {n}: {counts:?}, best {fastest:.4}, chosen {:.4} µm/mm",
            plan.um_per_mm
        );
    }
}

#[test]
fn automatic_band_order_follows_mosaic_x_even_when_y_order_and_ids_disagree() {
    let mut f = Fixture::new(20, false);
    f.w = 6000;
    f.h = 1600;
    for (i, g) in f.gs.get_mut("A").unwrap().iter_mut().enumerate() {
        let group = i / 10;
        let x = if group == 0 { 3300.0 } else { 300.0 } + (i % 10) as f64 * 100.0;
        let y = if group == 0 { 200.0 } else { 900.0 };
        set_box(g, [x, y, x + 70.0, y + 180.0]);
    }
    let plan = f.plan(&SheetParams {
        min_cut_grains: 10,
        ..params()
    });
    let r = check_targets(&f, &plan);
    assert_eq!(plan.strips.len(), 2);
    assert!(r.registration.bands[0].grains.iter().all(|g| g.number > 10));
    assert!(
        r.registration.bands[1]
            .grains
            .iter()
            .all(|g| g.number <= 10)
    );
    assert!(r.registration.bands[0].mosaic_rect_um[0] < r.registration.bands[1].mosaic_rect_um[0]);
}

#[test]
fn frames_masks_and_image_background_share_toned_pixels_and_final_page_lift() {
    use grainatlas_core::project::image_edits::{AreaImageEdits, ImageLevels};
    let mut f = Fixture::new(20, false);
    f.w = 4200;
    f.h = 900;
    for (i, g) in f.gs.get_mut("A").unwrap().iter_mut().enumerate() {
        let x = 150.0 + i as f64 * 180.0;
        let y = 150.0 + (i % 2) as f64 * 420.0;
        set_box(g, [x, y, x + 250.0, y + 90.0]);
    }
    f.px = vec![17; f.w * f.h];
    for g in &f.gs["A"] {
        let b = g.bbox_um;
        for y in b[1] as usize..b[3] as usize {
            for x in b[0] as usize..b[2] as usize {
                f.px[y * f.w + x] = 190;
            }
        }
    }
    let local = AreaImageEdits {
        levels: Some(ImageLevels {
            black: 8,
            white: 230,
        }),
        ..Default::default()
    };
    let mut areas = f.areas();
    areas[0].img.lut = std::array::from_fn(|v| (v as f64 * 0.75 + 16.0).round().min(255.0) as u8);
    areas[0].img.edits = Some(&local);
    for strip in [false, true] {
        let params = SheetParams {
            min_cut_grains: 10,
            enhance: grainatlas_core::photometric::enhance::EnhanceParams {
                strip,
                strip_grey: 34,
                sharpen: true,
                ..Default::default()
            },
            ..params()
        };
        let plan = plan_sheets(
            &params,
            &areas,
            &f.gs,
            &Ownership::default(),
            &SheetMeta::default(),
        );
        let r = render_plan(&plan, &areas, &f.gs, &Ownership::default());
        assert_eq!(r.audit, Audit::default());
        let doc = roxmltree::Document::parse(&r.pages[0]).unwrap();
        let patches: Vec<_> = doc
            .descendants()
            .filter(|n| {
                n.attribute("data-band-frame").is_some()
                    || n.attribute("data-foreign-mask").is_some()
            })
            .collect();
        assert!(
            patches
                .iter()
                .any(|n| n.attribute("data-foreign-mask").is_some())
        );
        let expected = if strip
            && r.registration
                .bands
                .iter()
                .all(|b| b.background == "stripped")
        {
            34
        } else {
            areas[0].img.sample_mount([10.5, 10.5], 255)
        };
        let lift = |value: u8| ((value as f64) * 0.9 + 18.0).round() as u8;
        for node in patches {
            assert!(node.has_tag_name("image"));
            assert!(node.attribute("fill").is_none());
            let raw = decode_base64(
                node.attribute(("http://www.w3.org/1999/xlink", "href"))
                    .unwrap()
                    .split_once(',')
                    .unwrap()
                    .1,
            );
            let pixels = image::load_from_memory(&raw).unwrap().to_luma8();
            assert_eq!(pixels.dimensions(), (1, 1));
            assert_eq!(pixels.get_pixel(0, 0).0[0], expected);
            assert_eq!(lift(pixels.get_pixel(0, 0).0[0]), lift(expected));
            assert!(raw.windows(4).any(|v| v == b"sRGB"));
        }
        // Markers belong to the full-width frame and never the narrower image.
        for b in &r.registration.bands {
            let frame = b.frame_rect_mm.unwrap();
            for [cx, cy] in [
                [frame[0] + 0.2, frame[1] + 0.2],
                [frame[2] - 0.2, frame[1] + 0.2],
                [frame[0] + 0.2, frame[3] - 0.2],
                [frame[2] - 0.2, frame[3] - 0.2],
            ] {
                let prefix = format!("M{cx:.3} {cy:.3} h");
                assert!(doc.descendants().any(|n| n.has_tag_name("path")
                    && n.attribute("d").is_some_and(|d| d.starts_with(&prefix))));
            }
        }
    }
}

#[test]
fn empty_v3_editor_preserves_automatic_registration_and_svg() {
    for planner_version in [2, 3] {
        let f = Fixture::new(38, false);
        let base = f.plan(&SheetParams {
            planner_version,
            ..params()
        });
        let stored: PrintEdits = serde_json::from_value(json!({"version":3,"params":base.params,"um_per_mm":base.um_per_mm,"edits":[],"base_plan":base})).unwrap();
        let edited = replay(&base, &stored, &f.areas(), &f.gs);
        assert_eq!(edited.plan, base);
        let before = f.render(&base);
        let after = f.render(&edited.plan);
        assert_eq!(after.registration, before.registration);
        assert_eq!(after.pages, before.pages);
        // Locking is also a geometry-neutral first edit, including frames.
        let mut locked = stored.clone();
        locked.edits.push(StripEdit::Lock {
            target: LockTarget::Sheet { sheet: 0 },
            locked: true,
        });
        let result = replay(&base, &locked, &f.areas(), &f.gs);
        assert!(result.dropped.is_empty(), "{:?}", result.dropped);
        assert_eq!(result.plan.strips, base.strips);
        assert_eq!(
            f.render(&result.plan).registration.bands,
            before.registration.bands
        );
    }
}

#[test]
fn planner_two_edit_list_keeps_paper_geometry_after_outline_change() {
    let mut f = Fixture::new(38, false);
    let base = f.plan(&SheetParams {
        planner_version: 2,
        ..params()
    });
    let edits = vec![
        StripEdit::ScaleSection {
            strips: vec![base.strips[0].key.clone()],
            um_per_mm: Some(base.um_per_mm * 1.1),
        },
        StripEdit::Lock {
            target: LockTarget::Sheet { sheet: 0 },
            locked: true,
        },
    ];
    let stored: PrintEdits = serde_json::from_value(json!({"version":3,"params":base.params,"um_per_mm":base.um_per_mm,"edits":edits,"base_plan":base})).unwrap();
    let before = replay(&base, &stored, &f.areas(), &f.gs);
    assert!(before.dropped.is_empty());
    f.gs.get_mut("A").unwrap()[0].bbox_um = [0.0, 0.0, 4600.0, 2000.0];
    let incoming = f.plan(&base.params);
    let after = replay(&incoming, &stored, &f.areas(), &f.gs);
    assert!(after.dropped.is_empty(), "{:?}", after.dropped);
    assert_eq!(after.plan.strips, before.plan.strips);
    let geometry = |r: SheetResult| {
        r.registration
            .bands
            .into_iter()
            .map(|b| {
                (
                    b.sheet,
                    b.row,
                    b.mosaic_rect_um,
                    b.sheet_rect_mm,
                    b.transform,
                    b.frame_rect_mm,
                )
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(
        geometry(f.render(&after.plan)),
        geometry(f.render(&before.plan))
    );
    assert!(
        after
            .problems
            .iter()
            .any(|p| p.kind == ProblemKind::GrainCut)
    );
}

#[test]
fn edited_automatic_sections_draw_actual_scale_bars_then_share_again() {
    for planner_version in [2, 3] {
        let f = Fixture::new(38, false);
        let base = f.plan(&SheetParams {
            planner_version,
            ..params()
        });
        let key = base.strips[0].key.clone();
        let mut saved: PrintEdits = serde_json::from_value(json!({"version":3,"params":base.params,"um_per_mm":base.um_per_mm,"edits":[{"op":"scale_section","strips":[key],"um_per_mm":base.um_per_mm*1.2}],"base_plan":base})).unwrap();
        let changed = replay(&base, &saved, &f.areas(), &f.gs);
        assert!(changed.dropped.is_empty());
        let r = f.render(&changed.plan);
        assert!(r.problems.is_empty(), "{:?}", r.problems);
        let svg = roxmltree::Document::parse(&r.pages[0]).unwrap();
        let bars: Vec<_> = svg
            .descendants()
            .filter(|n| n.attribute("data-scale-um").is_some())
            .collect();
        assert_eq!(bars.len(), r.registration.bands.len());
        for (bar, band) in bars.iter().zip(&r.registration.bands) {
            let value: f64 = bar.attribute("data-scale-um").unwrap().parse().unwrap();
            let path = bar
                .children()
                .find(|n| n.has_tag_name("path"))
                .unwrap()
                .attribute("d")
                .unwrap();
            let width: f64 = path.rsplit_once('h').unwrap().1.parse().unwrap();
            let scale = band.transform.as_ref().unwrap().um_per_mm;
            let multiplier = base.um_per_mm / scale;
            assert!((width * multiplier - value / scale).abs() < 1e-4);
        }
        saved.edits.push(StripEdit::ScaleSection {
            strips: vec![key],
            um_per_mm: None,
        });
        let shared = replay(&base, &saved, &f.areas(), &f.gs);
        let out = f.render(&shared.plan);
        assert_eq!(out.pages[0].matches("data-scale-um=").count(), 1);
    }
}
