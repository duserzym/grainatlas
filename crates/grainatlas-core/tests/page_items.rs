//! Invented geometry only. Contract 4 assertions, separate from historical planner tests.
#[allow(dead_code)]
#[path = "../examples/support/mod.rs"]
mod support;
use grainatlas_core::{
    layout::{
        AreaImage,
        sheets::{self, items::*, *},
    },
    ownership::Ownership,
    project::{AreaRecord, Project},
    segment::Grain,
};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
include!("page_items_goldens.rs.inc");
struct Fixture {
    recs: Vec<AreaRecord>,
    gs: BTreeMap<String, Vec<Grain>>,
}
impl Fixture {
    fn new(samples: usize, count: usize, long: bool) -> Self {
        let (_, base) = support::print_edit();
        let mut recs = vec![];
        let mut gs = BTreeMap::new();
        for i in 0..samples {
            let mut rec = base.areas[0].clone();
            rec.id = format!("a{i}");
            rec.uuid = format!("30000000-0000-4000-8000-{:012}", i + 1)
                .parse()
                .unwrap();
            rec.sample = if long {
                format!("Sample {} {}", i + 1, "long sample name Ω Ø × ".repeat(8))
            } else {
                format!("Sample {}", i + 1)
            };
            rec.name = format!("Area {}", i + 1);
            let grains=(0..count).map(|n|{let x=80.0+(n%10)as f64*140.0;let y=90.0+(n/10)as f64*145.0;serde_json::from_value(json!({"id":format!("40000000-0000-4000-{:04}-{:012}",i+1,n+1),"number":n+1,"polygon_um":[[x,y],[x+80.0,y],[x+80.0,y+100.0],[x,y+100.0]],"bbox_um":[x,y,x+80.0,y+100.0],"centroid_um":[x+40.0,y+50.0],"area_um2":8000.0,"eq_diameter_um":100.0,"major_um":100.0,"minor_um":80.0,"orientation_deg":0.0,"mean_intensity":0.5,"manual":true,"scale_bar_um":25.0})).unwrap()}).collect();
            gs.insert(rec.id.clone(), grains);
            recs.push(rec);
        }
        Self { recs, gs }
    }
    fn areas(&self) -> Vec<SheetArea<'_>> {
        self.recs
            .iter()
            .map(|rec| SheetArea {
                rec,
                img: AreaImage {
                    id: &rec.id,
                    name: &rec.name,
                    sample: &rec.sample,
                    w: 1600,
                    h: 800,
                    px: &[],
                    lut: std::array::from_fn(|i| i as u8),
                    um_per_px: 1.0,
                    source_size_um: None,
                    edits: None,
                },
            })
            .collect()
    }
    fn plan(&self, template: TemplateId, paper: &str, orientation: &str) -> SheetPlan {
        sheets::plan_sheets(
            &SheetParams {
                template: Some(template),
                paper: paper.into(),
                orientation: orientation.into(),
                ..Default::default()
            },
            &self.areas(),
            &self.gs,
            &Ownership::default(),
            &SheetMeta {
                package: "Synthetic mount".into(),
                areas: self.recs.len(),
                ..Default::default()
            },
        )
    }
}
fn overlap(a: [f64; 4], b: [f64; 4]) -> bool {
    a[0] < b[2] - 1e-6 && a[2] > b[0] + 1e-6 && a[1] < b[3] - 1e-6 && a[3] > b[1] + 1e-6
}
#[test]
fn papers_templates_orientations_and_one_to_six_samples_have_clean_grain_geometry() {
    for paper in ["letter", "tabloid", "a3", "a4"] {
        for orientation in ["portrait", "landscape"] {
            for template in templates() {
                for samples in 1..=6 {
                    let count = 40;
                    let f = Fixture::new(samples, count, true);
                    let plan = f.plan(template.id, paper, orientation);
                    let r = sheets::render_plan_with_images(
                        &plan,
                        &f.areas(),
                        &f.gs,
                        &Ownership::default(),
                        &|_, _| (vec![], "kept".into()),
                    );
                    assert_eq!(
                        r.audit,
                        Audit::default(),
                        "{paper} {orientation} {:?} {samples}: {:?}",
                        template.id,
                        r.problems
                    );
                    let ids: Vec<_> = r
                        .registration
                        .bands
                        .iter()
                        .flat_map(|b| b.grains.iter().map(|g| g.id))
                        .collect();
                    assert_eq!(ids.len(), samples * count);
                    assert_eq!(ids.iter().collect::<BTreeSet<_>>().len(), ids.len());
                    for page in &r.items {
                        assert!(
                            page.warnings.iter().all(|w| !w.contains("outside paper")),
                            "{paper}/{orientation}/{:?}/{samples}: {:?}",
                            template.id,
                            page.warnings
                        );
                        let ids: Vec<_> = page.items.iter().map(|i| &i.id).collect();
                        assert_eq!(ids.len(), ids.iter().collect::<BTreeSet<_>>().len());
                        for it in &page.items {
                            if let Some(style) = &it.style {
                                assert!(style.size_mm >= 2.2, "{}", it.id);
                            }
                            for line in &it.lines {
                                let style = it.style.as_ref().unwrap();
                                let w = sheets::item_fonts::measure(
                                    &line.text,
                                    &style.font,
                                    style.size_mm,
                                    style.bold,
                                    style.italic,
                                );
                                assert!(
                                    line.x >= it.x - 1e-6 && line.x + w <= it.x + it.w + 1e-6,
                                    "text clipped: {}",
                                    it.id
                                );
                            }
                        }
                    }
                    if template.id == TemplateId::Corner {
                        for strip in &plan.strips {
                            for e in exclusions(&plan.params, plan.paper_mm) {
                                assert!(!overlap(
                                    [
                                        strip.origin_mm[0],
                                        strip.origin_mm[1],
                                        strip.origin_mm[0] + strip.size_mm[0],
                                        strip.origin_mm[1] + strip.size_mm[1]
                                    ],
                                    e
                                ));
                            }
                        }
                    }
                }
            }
        }
    }
}
#[test]
fn sheet_dependent_plain_text_is_rejected_in_all_scope_only() {
    let f = Fixture::new(1, 20, false);
    let plan = f.plan(TemplateId::Strip, "tabloid", "landscape");
    let bad =
        json!({"version":1,"template":"strip","all":{"title":{"runs":[{"text":"typed sheet 9"}]}}});
    let err = page(&plan, Some(&bad), 1).unwrap_err();
    assert!(err.contains("THIS sheet"), "{err}");
    let key = &plan.sheet_keys[0];
    let good = json!({"version":1,"template":"strip","all":{"title":{"style":{"bold":true}}},"sheets":{key:{"title":{"runs":[{"text":"Typed title"}]}}}});
    let edited = page(&plan, Some(&good), 1).unwrap();
    assert_eq!(
        edited
            .items
            .iter()
            .find(|i| i.id == "title")
            .unwrap()
            .resolved
            .as_deref(),
        Some("Typed title")
    );
    assert!(
        edited
            .warnings
            .iter()
            .any(|w| w.contains("no longer updates"))
    );
    let live = json!({"version":1,"template":"strip","all":{"title":{"runs":[{"text":"Live "},{"field":"sheet"},{"text":" / "},{"field":"sheets"}]}}});
    // The sheet token remains live, but the title token was typed over.
    assert!(
        page(&plan, Some(&live), 1)
            .unwrap()
            .warnings
            .iter()
            .any(|w| w.contains("no longer updates"))
    );
}
#[test]
fn template_positions_follow_only_their_template_and_styles_follow_ids() {
    let f = Fixture::new(1, 20, false);
    let mut plan = f.plan(TemplateId::Strip, "tabloid", "landscape");
    let raw = json!({"version":1,"template":"strip","all":{"title":{"positions":{"strip":{"x":24.0},"side":{"x":12.0}},"style":{"bold":true,"italic":true,"font":"plex-serif"}}}});
    let a = page(&plan, Some(&raw), 1).unwrap();
    assert_eq!(a.items.iter().find(|i| i.id == "title").unwrap().x, 24.0);
    plan.params.template = Some(TemplateId::Side);
    let b = page(&plan, Some(&raw), 1).unwrap();
    let title = b.items.iter().find(|i| i.id == "title").unwrap();
    assert_eq!(title.x, 12.0);
    assert!(title.style.as_ref().unwrap().italic);
}
#[test]
fn protected_marks_sizes_generated_labels_groups_overlap_and_rotation() {
    let f = Fixture::new(1, 20, false);
    let plan = f.plan(TemplateId::Strip, "tabloid", "landscape");
    let original = page(&plan, None, 1).unwrap();
    let bad = json!({"version":1,"all":{"marks.0":{"x":42.0}}});
    assert!(
        page(&plan, Some(&bad), 1)
            .unwrap_err()
            .contains("cannot be moved")
    );
    let bar = original
        .items
        .iter()
        .find(|i| i.kind == ItemKind::Scalebar)
        .expect("bar");
    let bad = json!({"version":1,"all":{&bar.id:{"runs":[{"text":"999 µm"}]}}});
    assert!(
        page(&plan, Some(&bad), 1)
            .unwrap_err()
            .contains("generated")
    );
    let raw = json!({"version":1,"template":"strip","all":{"spotkey":{"w":100.0,"h":60.0,"style":{"font":"plex-mono","bold":true,"italic":true,"size_mm":5.0}},&bar.id:{"w":80.0,"bar_um":143.0}},"added":[{"id":"note","kind":"text","scope":"all","x":20.0,"y":80.0,"w":50.0,"h":10.0,"rotation":30.0,"runs":[{"text":"Independent print note"}],"group":"notes"},{"id":"notes","kind":"group","scope":"all","x":5.0,"y":7.0,"w":0.0,"h":0.0}]});
    let result = page(&plan, Some(&raw), 1).unwrap();
    let key = result.items.iter().find(|i| i.id == "spotkey").unwrap();
    assert!(key.lines.iter().all(|line| !line.text.contains('…')));
    let note = result.items.iter().find(|i| i.id == "note").unwrap();
    assert_eq!([note.x, note.y], [25.0, 87.0]);
    assert_eq!(note.rotation, Some(30.0));
    assert!(!note.overlaps.is_empty());
    let xml = roxmltree::Document::parse(&result.svg).unwrap();
    for circle in xml
        .descendants()
        .filter(|n| n.attribute("data-spot-um").is_some())
    {
        let d: f64 = circle.attribute("data-spot-um").unwrap().parse().unwrap();
        let r: f64 = circle.attribute("r").unwrap().parse().unwrap();
        assert!((r * 2.0 - d / plan.um_per_mm).abs() < 1e-8);
    }
    assert_eq!(
        result.items.iter().find(|i| i.id == bar.id).unwrap().bar_um,
        Some(100.0)
    );
    assert_eq!(f.recs[0].sample, "Sample 1");
}
#[test]
fn project_unknown_versions_null_and_publication_round_trip() {
    let (mut session, mut project) = support::print_edit();
    for raw in [
        json!(null),
        json!({"version":99,"positions":{"future":[1.123456789012345,2,3]}}),
        json!({"version":1,"template":"strip","all":{},"sheets":{},"added":[]}),
    ] {
        project.print_items = Some(raw.clone());
        let reopened = Project::from_json(&project.to_json()).unwrap();
        assert_eq!(reopened.print_items, Some(raw.clone()));
        assert!(!reopened.extra.contains_key("print_items"));
        session.load_project(&reopened.to_json()).unwrap();
        let files = session.project_files(&reopened.to_json()).unwrap();
        let stored = files
            .iter()
            .find(|(name, _)| name == "project.json")
            .unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&stored.1).unwrap()["print_items"],
            raw
        );
    }
    let f = Fixture::new(1, 2, false);
    let plan = f.plan(TemplateId::Strip, "letter", "portrait");
    let p = page(&plan, Some(&json!({"version":99,"future":true})), 1).unwrap();
    assert!(p.warnings[0].contains("preserved unchanged"));
}
#[test]
fn pre_change_saved_plans_keep_every_svg_byte() {
    use sha2::{Digest, Sha256};
    let (session, project) = support::print_edit();
    let gs: BTreeMap<String, Vec<Grain>> =
        serde_json::from_value(project.extra["grainatlas_ui"]["grains"].clone()).unwrap();
    let rec = &project.areas[0];
    let areas = [SheetArea {
        rec,
        img: AreaImage {
            id: &rec.id,
            name: &rec.name,
            sample: if rec.sample.is_empty() {
                &rec.name
            } else {
                &rec.sample
            },
            w: 1600,
            h: 2400,
            px: &[],
            lut: std::array::from_fn(|i| i as u8),
            um_per_px: 1.0,
            source_size_um: None,
            edits: None,
        },
    }];
    let meta: SheetMeta = serde_json::from_str(&session.sheet_meta().unwrap()).unwrap();
    for &(name, expected) in LEGACY_SVG_HASHES {
        let (version, header) = name.split_once('-').unwrap();
        let p = SheetParams {
            planner_version: version[1..].parse().unwrap(),
            header: header.into(),
            printed: "2026-01-01".into(),
            ..Default::default()
        };
        let plan = sheets::plan_sheets(&p, &areas, &gs, &Ownership::default(), &meta);
        let output: Value = serde_json::from_str(
            &session
                .print_plan_render(
                    &serde_json::to_string(&plan).unwrap(),
                    "",
                    &serde_json::to_string(&gs).unwrap(),
                    "{}",
                )
                .unwrap(),
        )
        .unwrap();
        let got: Vec<_> = output["pages"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| format!("{:x}", Sha256::digest(s.as_str().unwrap().as_bytes())))
            .collect();
        assert_eq!(got, expected, "{name}");
        if header == "full" {
            let mut edited: SheetPlan = serde_json::from_value(output["plan"].clone()).unwrap();
            edited.edited_sheets = vec![0];
            edited.strips[0].origin_mm[0] += 1.0;
            edited.strips[0].origin_mm[1] += 1.0;
            let output: Value = serde_json::from_str(
                &session
                    .print_plan_preview(
                        &serde_json::to_string(&edited).unwrap(),
                        "",
                        &serde_json::to_string(&gs).unwrap(),
                        "{}",
                    )
                    .unwrap(),
            )
            .unwrap();
            let got: Vec<_> = output["pages"]
                .as_array()
                .unwrap()
                .iter()
                .map(|p| format!("{:x}", Sha256::digest(p.as_str().unwrap().as_bytes())))
                .collect();
            let expected = LEGACY_EDITED_SVG_HASHES
                .iter()
                .find(|(n, _)| *n == name)
                .unwrap()
                .1;
            if got != expected {
                std::fs::write(
                    std::env::temp_dir().join("grainatlas-edited-native.svg"),
                    output["pages"][0].as_str().unwrap(),
                )
                .unwrap();
                std::fs::write(
                    std::env::temp_dir().join("grainatlas-edited-native-plan.json"),
                    serde_json::to_string(&edited).unwrap(),
                )
                .unwrap();
            }
            assert_eq!(got, expected, "edited {name}");
        }
    }
}
#[test]
fn one_page_item_redraw_has_no_images_and_is_under_native_budget() {
    let f = Fixture::new(1, 40, false);
    let plan = f.plan(TemplateId::Strip, "tabloid", "landscape");
    page(&plan, None, 1).unwrap();
    let start = std::time::Instant::now();
    let mut max = std::time::Duration::ZERO;
    for _ in 0..100 {
        let t = std::time::Instant::now();
        let r = page(&plan, None, 1).unwrap();
        assert!(!r.svg.contains("<image"));
        assert!(!r.svg.contains("base64"));
        max = max.max(t.elapsed());
    }
    let mean = start.elapsed().as_secs_f64() * 10.0;
    println!(
        "item-only native: {mean:.3} ms mean; {:.3} ms max",
        max.as_secs_f64() * 1000.0
    );
    assert!(mean < 10.0);
}
#[test]
fn item_fonts_have_real_distinct_faces_and_pdf_embeds_extractable_text() {
    use grainatlas_core::layout::pdf::pdf_from_svgs;
    let f = Fixture::new(1, 20, false);
    let plan = f.plan(TemplateId::Strip, "tabloid", "landscape");
    let mut raw = json!({"version":1,"template":"strip","added":[{"id":"font.bold","kind":"text","scope":"all","x":20,"y":65,"w":100,"h":10,"runs":[{"text":"Bold text Ω µ Ø × →"}],"style":{"bold":true,"font":"plex-serif","size_mm":4}},{"id":"font.italic","kind":"text","scope":"all","x":20,"y":80,"w":100,"h":10,"runs":[{"text":"Italic text"}],"style":{"italic":true,"font":"plex-mono","size_mm":4}}]});
    for (i, font) in sheets::item_fonts::fonts()
        .iter()
        .filter(|f| f.info.id != "dejavu")
        .enumerate()
    {
        raw["added"].as_array_mut().unwrap().push(json!({"id":format!("face.{i}"),"kind":"text","scope":"all","x":160,"y":40+i*9,"w":110,"h":8,"runs":[{"text":format!("Face {i} Cyrillic Ж")}],"style":{"font":font.info.id,"bold":font.info.bold,"italic":font.info.italic,"size_mm":3}}));
    }
    let p = page(&plan, Some(&raw), 1).unwrap();
    let pdf = pdf_from_svgs(&[p.svg]).unwrap();
    assert!(pdf.windows(10).any(|s| s == b"/FontFile2"));
    let base = std::env::temp_dir().join(format!("grainatlas-item-fonts-{}", std::process::id()));
    std::fs::create_dir_all(&base).unwrap();
    let file = base.join("fonts.pdf");
    std::fs::write(&file, pdf).unwrap();
    let extracted = std::process::Command::new("pdftotext")
        .args([file.to_str().unwrap(), "-"])
        .output();
    if let Ok(result) = extracted {
        assert!(result.status.success());
        let text = String::from_utf8(result.stdout).unwrap();
        assert!(text.contains("Bold text"), "{text}");
        assert!(text.contains("Italic text"), "{text}");
        assert!(text.contains('Ω'));
        assert!(text.contains('Ж'));
    }
    let faces = std::process::Command::new("pdffonts").arg(&file).output();
    if let Ok(result) = faces {
        let text = String::from_utf8(result.stdout).unwrap();
        assert!(text.contains("GrainAtlasSerif-Bold"), "{text}");
        assert!(text.contains("GrainAtlasMono-Italic"), "{text}");
        assert!(text.contains("DejaVuSans"), "{text}");
        for family in ["Sans", "Condensed", "Serif", "Mono"] {
            for face in ["Regular", "Bold", "Italic", "BoldItalic"] {
                assert!(
                    text.contains(&format!("GrainAtlas{family}-{face}")),
                    "{text}"
                );
            }
        }
    }
    std::fs::remove_dir_all(base).unwrap();
    let regular = sheets::item_fonts::select("plex-sans", false, false);
    let bold = sheets::item_fonts::select("plex-sans", true, false);
    assert_ne!(regular.bytes, bold.bytes);
    let narrow = sheets::item_fonts::measure("iiii", "plex-sans", 3.0, false, false);
    let wide = sheets::item_fonts::measure("WWWW", "plex-sans", 3.0, false, false);
    assert!(wide > narrow * 2.0);
}
#[test]
fn cached_redraw_preserves_band_images_and_updates_export_without_replanning() {
    let (session, project) = support::print_edit();
    let grains = project.extra["grainatlas_ui"]["grains"].to_string();
    let preview: Value = serde_json::from_str(
        &session
            .print_sheets_preview(
                "{\"planner_version\":3,\"template\":\"strip\"}",
                &grains,
                "{}",
                "",
            )
            .unwrap(),
    )
    .unwrap();
    let job = preview["job_id"].as_u64().unwrap() as usize;
    for page in 0..preview["pages"].as_array().unwrap().len() {
        session.print_task(job, "quality", page).unwrap();
    }
    let before: Value =
        serde_json::from_slice(&session.print_task(job, "full", 0).unwrap()).unwrap();
    session.print_task(job, "pdf_begin", 0).unwrap();
    for index in 0..before["pages"].as_array().unwrap().len() {
        session.print_task(job, "pdf_prepare", index).unwrap();
    }
    for index in 0..before["pages"].as_array().unwrap().len() {
        session.print_task(job, "pdf_page", index).unwrap();
    }
    let raw = json!({"version":1,"template":"strip","all":{"title":{"style":{"color":"#135790","font":"plex-serif"}}}});
    let t = std::time::Instant::now();
    let page: ItemPage =
        serde_json::from_str(&session.print_page_items("", &raw.to_string(), 1).unwrap()).unwrap();
    println!("cached redraw {:.3} ms", t.elapsed().as_secs_f64() * 1000.0);
    assert!(page.svg.contains("#135790"));
    assert!(
        session.print_task(job, "pdf_finish", 0).is_err(),
        "The previously assembled PDF must be invalidated"
    );
    session.print_task(job, "pdf_begin", 0).unwrap();
    for index in 0..before["pages"].as_array().unwrap().len() {
        session.print_task(job, "pdf_prepare", index).unwrap();
    }
    for index in 0..before["pages"].as_array().unwrap().len() {
        session.print_task(job, "pdf_page", index).unwrap();
    }
    assert!(
        session
            .print_task(job, "pdf_finish", 0)
            .unwrap()
            .starts_with(b"%PDF-")
    );

    let after: Value =
        serde_json::from_slice(&session.print_task(job, "full", 0).unwrap()).unwrap();
    assert_eq!(before["plan"]["strips"], after["plan"]["strips"]);
    assert_eq!(before["registration"], after["registration"]);
    let serif = "font-family:'GrainAtlas Serif'";
    assert!(!before["pages"][0].as_str().unwrap().contains(serif));
    assert!(after["pages"][0].as_str().unwrap().contains(serif));
    let images = |value: &Value| {
        value["pages"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|s| {
                let doc = roxmltree::Document::parse(s.as_str().unwrap()).unwrap();
                doc.descendants()
                    .filter(|n| n.tag_name().name() == "image")
                    .filter_map(|n| {
                        n.attribute(("http://www.w3.org/1999/xlink", "href"))
                            .map(str::to_string)
                    })
                    .collect::<Vec<_>>()
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(images(&before), images(&after));
    assert_ne!(before["pages"], after["pages"]);
}
#[test]
fn sheet_keys_survive_reordering_and_insertion_and_replay_is_stable() {
    let f = Fixture::new(2, 20, false);
    let plan = f.plan(TemplateId::Strip, "letter", "landscape");
    assert!(plan.sheet_keys.len() > 1);
    let key = plan.sheet_keys[0].clone();
    let edits = vec![
        StripEdit::AddSheet { at: 0 },
        StripEdit::MoveSheet { from: 1, to: 2 },
    ];
    let first = sheets::apply_edits(&plan, &edits, &f.areas(), &f.gs);
    let second = sheets::apply_edits(&plan, &edits, &f.areas(), &f.gs);
    assert!(first.dropped.is_empty(), "{:?}", first.dropped);
    assert_eq!(first.plan.sheet_keys, second.plan.sheet_keys);
    assert_eq!(first.plan.sheet_keys[2], key);
    let raw = json!({"version":1,"sheets":{&key:{"title":{"runs":[{"text":"This page follows its key"}]}}}});
    assert_eq!(
        page(&first.plan, Some(&raw), 3)
            .unwrap()
            .items
            .iter()
            .find(|it| it.id == "title")
            .unwrap()
            .resolved
            .as_deref(),
        Some("This page follows its key")
    );
}
#[test]
fn default_text_lines_do_not_collide_for_all_templates_on_small_paper() {
    for template in templates() {
        for samples in 1..=6 {
            let f = Fixture::new(samples, 2, true);
            let plan = f.plan(template.id, "letter", "landscape");
            for sheet in 1..=plan.sheet_bodies.len() {
                let page = page(&plan, None, sheet).unwrap();
                let text: Vec<_> = page
                    .items
                    .iter()
                    .filter(|it| !it.hidden && it.style.is_some() && it.kind != ItemKind::Group)
                    .collect();
                for (i, a) in text.iter().enumerate() {
                    for b in &text[i + 1..] {
                        for al in &a.lines {
                            for bl in &b.lines {
                                let as_ = a.style.as_ref().unwrap();
                                let bs = b.style.as_ref().unwrap();
                                let aw = sheets::item_fonts::measure(
                                    &al.text,
                                    &as_.font,
                                    as_.size_mm,
                                    as_.bold,
                                    as_.italic,
                                );
                                let bw = sheets::item_fonts::measure(
                                    &bl.text, &bs.font, bs.size_mm, bs.bold, bs.italic,
                                );
                                let ab = [
                                    al.x,
                                    al.baseline - as_.size_mm * 0.75,
                                    al.x + aw,
                                    al.baseline + as_.size_mm * 0.2,
                                ];
                                let bb = [
                                    bl.x,
                                    bl.baseline - bs.size_mm * 0.75,
                                    bl.x + bw,
                                    bl.baseline + bs.size_mm * 0.2,
                                ];
                                assert!(
                                    !overlap(ab, bb),
                                    "{:?}/{samples}: {} vs {} {ab:?} {bb:?}",
                                    template.id,
                                    a.id,
                                    b.id
                                );
                            }
                        }
                    }
                }
            }
        }
    }
}
#[test]
fn fit_and_zone_leave_edited_and_locked_pages_exact() {
    let f = Fixture::new(2, 20, false);
    let mut plan = f.plan(TemplateId::Strip, "letter", "landscape");
    assert!(plan.sheet_bodies.len() >= 2);
    plan.edited_sheets = vec![0];
    plan.locked_sheets = vec![0];
    let protected: Vec<_> = plan
        .strips
        .iter()
        .filter(|s| s.sheet == 0)
        .cloned()
        .collect();
    let body = plan.sheet_bodies[0].clone();
    let key = plan.sheet_keys[0].clone();
    let unprotected = plan.sheet_bodies[1].body_rect_mm;
    plan.params.print_items = Some(
        json!({"version":1,"template":"strip","fit_grains_around_items":true,"added":[{"id":"note","kind":"rect","scope":"all","x":unprotected[0],"y":unprotected[1],"w":50.0,"h":40.0}]}),
    );
    let fitted = reflow(&plan, &f.areas(), &f.gs, &Ownership::default()).unwrap();
    assert_eq!(fitted.sheet_bodies[0], body);
    assert_eq!(fitted.sheet_keys[0], key);
    assert_eq!(
        fitted
            .strips
            .iter()
            .filter(|s| s.sheet == 0)
            .cloned()
            .collect::<Vec<_>>(),
        protected
    );
    let obstacle = [
        unprotected[0],
        unprotected[1],
        unprotected[0] + 50.0,
        unprotected[1] + 40.0,
    ];
    for strip in fitted.strips.iter().filter(|s| s.sheet != 0) {
        let r = [
            strip.origin_mm[0],
            strip.origin_mm[1],
            strip.origin_mm[0] + strip.size_mm[0],
            strip.origin_mm[1] + strip.size_mm[1],
        ];
        assert!(!overlap(r, obstacle));
    }
    let r = sheets::render_plan_with_images(
        &fitted,
        &f.areas(),
        &f.gs,
        &Ownership::default(),
        &|_, _| (vec![], "kept".into()),
    );
    assert_eq!(r.audit, Audit::default(), "{:?}", r.problems);
    let mut plan = f.plan(TemplateId::Bottom, "letter", "landscape");
    let b = plan.sheet_bodies[0].body_rect_mm;
    let zone = [b[0] + 5.0, b[1] + 8.0, b[2] - 8.0, b[3] - 10.0];
    plan.params.print_items = Some(
        json!({"version":1,"template":"bottom","zone":{"positions":{"bottom":{"rect_mm":zone}}}}),
    );
    let fitted = reflow(&plan, &f.areas(), &f.gs, &Ownership::default()).unwrap();
    assert_eq!(fitted.sheet_bodies[0].body_rect_mm, zone);
}
#[test]
fn six_samples_are_on_one_sheet_and_unknown_versions_survive_publication() {
    let f = Fixture::new(6, 2, false);
    for template in templates() {
        let plan = f.plan(template.id, "tabloid", "landscape");
        assert_eq!(plan.sheet_bodies.len(), 1, "{:?}", template.id);
    }
    let (session, mut project) = support::print_edit();
    let raw = json!({"version":987,"future":[1.123456789012345,{},"unchanged"]});
    project.print_items = Some(raw.clone());
    let files = session.atlas_files(&project.to_json(), "").unwrap();
    let project = &files.iter().find(|(n, _)| n == "project.json").unwrap().1;
    assert_eq!(
        serde_json::from_slice::<Value>(project).unwrap()["print_items"],
        raw
    );
}

#[test]
fn scientific_items_use_their_exact_band_transform_after_split_or_resize() {
    let f = Fixture::new(1, 40, false);
    let mut plan = f.plan(TemplateId::Strip, "tabloid", "landscape");
    // A split child retains the source band's grain hash but has a new split id.
    let mut split = plan.strips[0].clone();
    split.key.split = 1;
    plan.strips.push(split);
    plan.strips[1].transform = Some(sheets::arrange::PieceTransform {
        scale: 2.0,
        ..Default::default()
    });
    let original = page(&plan, None, 1).unwrap();
    assert!(
        original
            .items
            .iter()
            .filter(|it| it.kind == ItemKind::Spotdot)
            .count()
            >= 2
    );
    for strip in plan.strips.iter().filter(|s| s.sheet == 0) {
        let k = sheets::sample_k(&plan, strip) / strip.transform.unwrap_or_default().scale;
        for band in &strip.bands {
            let prefix = format!(
                "band.{}.{}.{}.",
                strip.area, band.key.grains_hash, strip.key.split
            );
            for item in original.items.iter().filter(|it| {
                it.id.starts_with(&prefix)
                    && matches!(it.kind, ItemKind::Spotdot | ItemKind::Scalebar)
            }) {
                let xml = roxmltree::Document::parse(&original.svg).unwrap();
                let group = xml
                    .descendants()
                    .find(|n| n.attribute("data-page-item") == Some(item.id.as_str()))
                    .unwrap();
                if item.kind == ItemKind::Spotdot {
                    let dot = group
                        .descendants()
                        .find(|n| n.attribute("data-spot-um").is_some())
                        .unwrap();
                    let r: f64 = dot.attribute("r").unwrap().parse().unwrap();
                    assert!(
                        (2.0 * r - item.bar_um.unwrap() / k).abs() < 1e-8,
                        "{}",
                        item.id
                    );
                } else {
                    let path = group
                        .descendants()
                        .find(|n| n.attribute("data-bar-um").is_some())
                        .unwrap();
                    let d = path.attribute("d").unwrap();
                    let length: f64 = d.split_once(" h").unwrap().1.parse().unwrap();
                    let transform: svgtypes::Transform = path
                        .parent()
                        .unwrap()
                        .attribute("transform")
                        .unwrap()
                        .parse()
                        .unwrap();
                    assert!(
                        (length * transform.a - item.bar_um.unwrap() / k).abs() < 1e-8,
                        "{}",
                        item.id
                    );
                }
            }
        }
    }
}

#[test]
fn generated_references_yield_to_pinned_spot_label_plates() {
    let f = Fixture::new(1, 40, false);
    let mut plan = f.plan(TemplateId::Strip, "tabloid", "landscape");
    let original = page(&plan, None, 1).unwrap();
    let bar = original
        .items
        .iter()
        .find(|i| i.kind == ItemKind::Scalebar)
        .unwrap();
    let (_, project, _) = support::synthetic();
    let mut spot: grainatlas_core::spots::Spot =
        serde_json::from_value(project.extra["grainatlas_ui"]["spots"][0].clone()).unwrap();
    spot.name = "Pinned label".into();
    spot.area_id = "a0".into();
    let b = &plan.strips[0].bands[0];
    let key = format!(
        "{}/{}",
        spot.id,
        serde_json::to_string(&(&b.key.area, &b.key.grains_hash, b.key.split)).unwrap()
    );
    let anchor = sheets::arrange::point(
        sheets::arrange::band_transform(
            &plan.strips[0],
            b,
            sheets::sample_k(&plan, &plan.strips[0]),
        )
        .mount_to_paper,
        [spot.x_um, spot.y_um],
    );
    plan.print_labels = Some(grainatlas_core::layout::labels::Options {
        size_mm: 3.0,
        pins: BTreeMap::from([(key, [bar.x - anchor[0], bar.y - anchor[1]])]),
    });
    plan.print_spots = Some(vec![spot]);
    let p = page(&plan, None, 1).unwrap();
    let [w, h] = grainatlas_core::layout::labels::text_size("Pinned label", 3.0);
    let plate = [bar.x, bar.y, bar.x + w, bar.y + h];
    for i in p
        .items
        .iter()
        .filter(|i| matches!(i.kind, ItemKind::Scalebar | ItemKind::Spotdot))
    {
        assert!(
            !overlap(plate, [i.x, i.y, i.x + i.w, i.y + i.h]),
            "{}",
            i.id
        );
    }
}

#[test]
fn reflow_rebases_new_sections_without_rescaling_a_protected_sample_page() {
    let mut f = Fixture::new(2, 20, false);
    f.recs[1].sample = f.recs[0].sample.clone();
    let mut plan = f.plan(TemplateId::Strip, "letter", "landscape");
    assert!(plan.strips.len() >= 2);
    let mut body = plan.sheet_bodies[0].clone();
    body.sheet = 2;
    plan.sheet_bodies = vec![plan.sheet_bodies[0].clone(), body];
    for strip in plan.strips.iter_mut().skip(1) {
        strip.sheet = 1;
    }
    plan.sheet_keys.clear();
    assign_keys(&mut plan);
    plan.edited_sheets = vec![0];
    let protected = plan.strips[0].clone();
    let b = plan.sheet_bodies[1].body_rect_mm;
    let zone = [b[0] + (b[2] - b[0]) * 0.65, b[1], b[2], b[3]];
    plan.params.print_items = Some(
        json!({"version":1,"template":"strip","zone":{"positions":{"strip":{"rect_mm":zone}}}}),
    );
    let fitted = reflow(&plan, &f.areas(), &f.gs, &Ownership::default()).unwrap();
    assert_eq!(
        fitted.strips.iter().find(|s| s.sheet == 0).unwrap(),
        &protected
    );
    let new: Vec<_> = fitted.strips.iter().filter(|s| s.sheet != 0).collect();
    assert!(!new.is_empty());
    assert!(new.iter().any(|s| s.section_um_per_mm.is_some()));
    for strip in new {
        let physical = sheets::sample_k(&fitted, strip) / strip.transform.unwrap_or_default().scale;
        assert!((physical - strip.section_um_per_mm.unwrap()).abs() < 1e-9);
        let size = sheets::arrange::size(strip);
        let body = fitted.sheet_bodies[strip.sheet].body_rect_mm;
        assert!(size[0] <= body[2] - body[0] + 1e-6);
        for band in &strip.bands {
            let tr = sheets::arrange::band_transform(strip, band, sheets::sample_k(&fitted, strip));
            assert!((tr.um_per_mm - physical).abs() < 1e-9);
        }
    }
}

#[test]
fn placed_canvas_spots_are_cached_once_true_scale_and_generated_names_are_protected() {
    use grainatlas_core::spots::{self, Settings};
    let f = Fixture::new(1, 20, false);
    let gs = &f.gs["a0"];
    let mut spots = Vec::new();
    for (i, g) in gs.iter().take(3).enumerate() {
        let mut spot = spots::new_spot(
            "a0",
            "Sample 1",
            gs,
            &spots,
            &Settings::default(),
            g.centroid_um[0],
            g.centroid_um[1],
            25.0,
            "",
        );
        spot.id = uuid::Uuid::from_u128(0x80000000 + i as u128);
        spot.name = format!("S{} Ω", i + 1);
        spots.push(spot);
    }
    let mut off = spots[0].clone();
    off.id = uuid::Uuid::from_u128(0x80000099);
    off.x_um = 9000.0;
    spots.push(off);
    let registered = spots.clone();
    for template in templates() {
        let mut plan = f.plan(template.id, "tabloid", "landscape");
        let original_scale = plan.um_per_mm;
        let original_strips = plan.strips.clone();
        plan.print_spots = Some(spots.clone());
        prepare_spots(&mut plan, &f.areas(), &f.gs);
        assert_eq!(plan.strips, original_strips);
        assert_eq!(plan.um_per_mm, original_scale);
        assert_eq!(plan.print_spots.as_ref().unwrap(), &registered);
        let context = plan.item_context.as_ref().unwrap();
        assert_eq!(context.spots_left_off, vec![spots[3].id.to_string()]);
        let ids: Vec<_> = context
            .spot_pages
            .iter()
            .flat_map(|p| p.markers.iter().map(|m| m.id.clone()))
            .collect();
        assert_eq!(ids.len(), 3);
        assert_eq!(ids.iter().collect::<BTreeSet<_>>().len(), 3);
        for p in &context.spot_pages {
            assert_eq!(p.report.counts.still_overlapping, 0);
            for m in &p.markers {
                let spot = spots.iter().find(|s| s.id.to_string() == m.id).unwrap();
                let strip = plan
                    .strips
                    .iter()
                    .find(|s| {
                        s.sheet + 1 == p.sheet
                            && s.bands
                                .iter()
                                .any(|b| b.grains.contains(&spot.grain_id.unwrap()))
                    })
                    .unwrap();
                let band = strip
                    .bands
                    .iter()
                    .find(|b| b.grains.contains(&spot.grain_id.unwrap()))
                    .unwrap();
                let tr =
                    sheets::arrange::band_transform(strip, band, sample_k_for_test(&plan, strip));
                let expected = sheets::arrange::point(tr.mount_to_paper, [spot.x_um, spot.y_um]);
                if let grainatlas_core::layout::labels::Marker::Circle(c, r) = m.shape {
                    assert!((c[0] - expected[0]).abs() < 1e-8 && (c[1] - expected[1]).abs() < 1e-8);
                    assert!(
                        (2.0 * r - 25.0 * tr.mount_to_paper[0].hypot(tr.mount_to_paper[1])).abs()
                            < 1e-8
                    );
                } else {
                    panic!("circle");
                }
            }
            let result = page(&plan, None, p.sheet).unwrap();
            assert!(
                result
                    .warnings
                    .iter()
                    .any(|w| w.contains("outside printed bands"))
            );
            assert_eq!(
                result
                    .items
                    .iter()
                    .filter(|i| i.id.starts_with("spotname."))
                    .count(),
                p.markers.len()
            );
            let id = format!("spotname.{}", p.markers[0].id);
            let marker_id = format!("spotmarker.{}", p.markers[0].id);
            assert!(page(&plan,Some(&json!({"version":1,"all":{&id:{"runs":[{"text":"wrong registered name"}]}}})),p.sheet).unwrap_err().contains("generated"));
            assert!(
                page(
                    &plan,
                    Some(&json!({"version":1,"template":template.id,"all":{&marker_id:{"x":80}}})),
                    p.sheet
                )
                .unwrap_err()
                .contains("Canvas")
            );
            let styled=page(&plan,Some(&json!({"version":1,"template":template.id,"all":{"spotnames":{"style":{"bold":true}},&id:{"x":30.0,"y":65.0,"w":60.0}}})),p.sheet).unwrap();
            let name = styled.items.iter().find(|i| i.id == id).unwrap();
            assert_eq!(name.x, 30.0);
            assert!(name.style.as_ref().unwrap().bold);
            assert!(name.resolved.as_ref().unwrap().starts_with('S'));
            assert_eq!(
                result.svg.matches("data-spot-marker=").count(),
                styled.svg.matches("data-spot-marker=").count()
            );
        }
        let restored: SheetPlan =
            serde_json::from_str(&serde_json::to_string(&plan).unwrap()).unwrap();
        assert_eq!(plan.item_context, restored.item_context);
        plan.params.spots = SpotsMode::None;
        prepare_spots(&mut plan, &f.areas(), &f.gs);
        assert!(
            !page(&plan, None, 1)
                .unwrap()
                .svg
                .contains("data-spot-marker=")
        );
    }
}
fn sample_k_for_test(plan: &SheetPlan, strip: &SheetStrip) -> f64 {
    plan.sample_scales
        .get(&strip.sample)
        .map_or(plan.um_per_mm, |s| s.um_per_mm)
}

#[test]
fn fresh_host_defaults_hide_grain_numbers_and_read_canvas_spots_without_mutation() {
    let (mut session, mut project) = support::print_edit();
    let grains = project.extra["grainatlas_ui"]["grains"].clone();
    let gs: BTreeMap<String, Vec<Grain>> = serde_json::from_value(grains.clone()).unwrap();
    let (area, gs) = gs.iter().next().unwrap();
    let g = &gs[0];
    let mut spot = grainatlas_core::spots::new_spot(
        area,
        "Sample 1",
        gs,
        &[],
        &Default::default(),
        g.centroid_um[0],
        g.centroid_um[1],
        25.0,
        "",
    );
    spot.name = "REGISTERED-1".into();
    let id = spot.id.to_string();
    project.extra.get_mut("grainatlas_ui").unwrap()["spots"] = json!([spot]);
    let before = project.to_json();
    session.load_project(&before).unwrap();
    assert!(session.print_sheets(&json!({"print_items":{"version":1,"all":{format!("spotname.{id}"):{"runs":[{"text":"tampered"}]}}}}).to_string(),&grains.to_string(),"{}").unwrap_err().to_string().contains("generated"));
    let response: Value = serde_json::from_str(
        &session
            .print_sheets_preview("{}", &grains.to_string(), "{}", "")
            .unwrap(),
    )
    .unwrap();
    assert_eq!(response["plan"]["params"]["grain_labels"], false);
    assert!(response["pages"].as_array().unwrap().iter().any(|s| {
        s.as_str()
            .unwrap()
            .contains(&format!("data-spot-marker=\"{id}\""))
    }));
    let page: ItemPage = serde_json::from_str(
        &session
            .print_page_items(
                "",
                &json!({"version":1,"all":{"spotnames":{"style":{"italic":true}}}}).to_string(),
                1,
            )
            .unwrap(),
    )
    .unwrap();
    assert!(
        page.items
            .iter()
            .any(|it| it.id == format!("spotname.{id}"))
    );
    let start = std::time::Instant::now();
    for _ in 0..40 {
        session.print_page_items("", "{\"version\":1}", 1).unwrap();
    }
    let mean = start.elapsed().as_secs_f64() * 1000.0 / 40.0;
    eprintln!("cached placed-spots redraw: {mean:.3} ms mean");
    assert!(mean < 10.0);
    assert_eq!(
        serde_json::from_str::<Value>(&session.project_json().unwrap()).unwrap()["grainatlas_ui"]["spots"],
        project.extra["grainatlas_ui"]["spots"]
    );
}

#[test]
fn wide_strip_reclaims_the_empty_details_row() {
    let f = Fixture::new(1, 20, false);
    let empty = f.plan(TemplateId::Strip, "tabloid", "landscape");
    assert_eq!(empty.params.item_details_empty, Some(true));
    assert!(
        !page(&empty, None, 1)
            .unwrap()
            .items
            .iter()
            .any(|i| i.id.starts_with("details."))
    );
    let mut with_details = empty.params.clone();
    with_details.item_details_empty = Some(false);
    let a = body(&empty.params, empty.paper_mm, 0, 1).body_rect_mm;
    let b = body(&with_details, empty.paper_mm, 0, 1).body_rect_mm;
    assert!((b[1] - a[1] - 5.0).abs() < 1e-9);
    assert!(a[1] >= empty.params.margin_mm + 19.0);
}

#[test]
fn every_registered_spot_has_exact_svg_and_pdf_geometry_in_each_template() {
    use grainatlas_core::{layout::{labels::Marker, pdf::pdf_from_svgs}, spots::{self, Settings}};
    let f = Fixture::new(1, 20, false);
    let gs = &f.gs["a0"];
    // Multiple spots on the same printed grain must each appear once.
    let spots: Vec<_> = gs.iter().take(3).enumerate().flat_map(|(i,g)| {
        (0..2).map(move |j| {
            let mut s = spots::new_spot("a0", "Sample 1", gs, &[], &Settings::default(),
                g.centroid_um[0] + (j as f64 - 0.5)*32.0, g.centroid_um[1], 12.0 + 4.0*j as f64, "");
            s.id=uuid::Uuid::from_u128(0xa0000000+(i*2+j) as u128);
            s.name=format!("Placed {}",i*2+j+1); s
        })
    }).collect();
    let registered = serde_json::to_vec(&spots).unwrap();
    let dir=std::env::temp_dir().join(format!("grainatlas-spot-geometry-{}",std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    for template in templates() {
        let mut plan=f.plan(template.id,"tabloid","landscape");
        plan.params.grain_labels=false;
        plan.print_spots=Some(spots.clone());
        prepare_spots(&mut plan,&f.areas(),&f.gs);
        let context=plan.item_context.as_ref().unwrap();
        assert!(context.spots_left_off.is_empty());
        let mut seen=BTreeSet::new();
        for p in &context.spot_pages {
            let full=page(&plan,None,p.sheet).unwrap();
            // Use the actual overlay with all non-markers hidden, isolating scientific
            // geometry for an independent PDF raster measurement.
            let hide:BTreeMap<_,_>=full.items.iter().filter(|i|!i.id.starts_with("spotmarker."))
                .map(|i|(i.id.clone(),json!({"hidden":true}))).collect();
            let isolated=page(&plan,Some(&json!({"version":1,"template":template.id,"all":hide})),p.sheet).unwrap();
            let xml=roxmltree::Document::parse(&isolated.svg).unwrap();
            let mut expected=Vec::new();
            for marker in &p.markers {
                assert!(seen.insert(marker.id.clone()),"duplicate {}",marker.id);
                let spot=spots.iter().find(|s|s.id.to_string()==marker.id).unwrap();
                let strip=plan.strips.iter().find(|s|s.sheet+1==p.sheet && s.bands.iter().any(|b|b.grains.contains(&spot.grain_id.unwrap()))).unwrap();
                let band=strip.bands.iter().find(|b|b.grains.contains(&spot.grain_id.unwrap())).unwrap();
                let transform=sheets::arrange::band_transform(strip,band,sample_k_for_test(&plan,strip));
                let center=sheets::arrange::point(transform.mount_to_paper,[spot.x_um,spot.y_um]);
                let radius=spot.diameter_um*transform.mount_to_paper[0].hypot(transform.mount_to_paper[1])/2.0;
                let Marker::Circle(c,r)=marker.shape else {panic!("expected circle")};
                assert!((c[0]-center[0]).abs()<1e-9 && (c[1]-center[1]).abs()<1e-9 && (r-radius).abs()<1e-9);
                let groups:Vec<_>=xml.descendants().filter(|n|n.attribute("data-spot-marker")==Some(marker.id.as_str())).collect();
                assert_eq!(groups.len(),1);
                let circles:Vec<_>=groups[0].descendants().filter(|n|n.has_tag_name("circle")).collect();
                assert_eq!(circles.len(),2,"dark and light outlines must both exist");
                for circle in circles {
                    for (field,value) in [("cx",center[0]),("cy",center[1]),("r",radius)] {
                        assert!((circle.attribute(field).unwrap().parse::<f64>().unwrap()-value).abs()<1e-9);
                    }
                }
                let node=xml.descendants().find(|n|n.attribute("data-page-item")==Some(format!("spotmarker.{}",marker.id).as_str())).unwrap();
                assert!(node.attribute("transform").is_none(),"registered anchor must not be transformed");
                expected.push((center,radius));
            }
            let stem=format!("{:?}-{}",template.id,p.sheet);
            let pdf=dir.join(format!("{stem}.pdf"));
            std::fs::write(&pdf,pdf_from_svgs(&[isolated.svg]).unwrap()).unwrap();
            let output=std::process::Command::new("pdftoppm").args(["-r","300","-png","-singlefile"])
                .arg(&pdf).arg(dir.join(&stem)).output().expect("pdftoppm is required to measure exported spot geometry");
            assert!(output.status.success(),"{}",String::from_utf8_lossy(&output.stderr));
            let image=image::open(dir.join(format!("{stem}.png"))).unwrap().to_luma8();
            let px_per_mm=300.0/25.4;
            for ([x,y],r) in expected {
                let mut bounds=[u32::MAX,u32::MAX,0,0];let mut count=0;
                // The dark outer halo is 0.36 mm wide. Measure the physical circle's
                // centre and diameter from the PDF, allowing one antialiased pixel.
                for py in (((y-r-0.3)*px_per_mm).floor() as u32)..=((y+r+0.3)*px_per_mm).ceil() as u32 {
                    for px in (((x-r-0.3)*px_per_mm).floor() as u32)..=((x+r+0.3)*px_per_mm).ceil() as u32 {
                        if image.get_pixel(px,py)[0]<200 {count+=1;bounds[0]=bounds[0].min(px);bounds[1]=bounds[1].min(py);bounds[2]=bounds[2].max(px);bounds[3]=bounds[3].max(py);}
                    }
                }
                assert!(count>0,"missing PDF circle at {x},{y}");
                for (lo,hi,center) in [(bounds[0],bounds[2],x),(bounds[1],bounds[3],y)] {
                    let measured_center=(lo+hi+1) as f64/2.0/px_per_mm;
                    let measured_diameter=(hi-lo+1) as f64/px_per_mm-0.36;
                    assert!((measured_center-center).abs()<0.09,"PDF centre {measured_center} != {center}");
                    assert!((measured_diameter-2.0*r).abs()<0.17,"PDF diameter {measured_diameter} != {}",2.0*r);
                }
            }
        }
        assert_eq!(seen.len(),spots.len());
        assert_eq!(serde_json::to_vec(plan.print_spots.as_ref().unwrap()).unwrap(),registered);
        assert_eq!(serde_json::to_vec(&spots).unwrap(),registered);
    }
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn empty_placed_spots_and_none_have_identical_svg_and_pdf_bytes() {
    use grainatlas_core::layout::pdf::pdf_from_svgs;
    let f=Fixture::new(1,20,false);
    for template in templates() {
        let mut plan=f.plan(template.id,"letter","portrait");
        plan.print_spots=Some(vec![]);plan.params.spots=SpotsMode::Placed;
        prepare_spots(&mut plan,&f.areas(),&f.gs);
        let placed:Vec<_>=(1..=plan.sheet_bodies.len()).map(|s|page(&plan,None,s).unwrap().svg).collect();
        plan.params.spots=SpotsMode::None;
        prepare_spots(&mut plan,&f.areas(),&f.gs);
        let none:Vec<_>=(1..=plan.sheet_bodies.len()).map(|s|page(&plan,None,s).unwrap().svg).collect();
        assert_eq!(placed,none);
        let a=pdf_from_svgs(&placed).unwrap(); let b=pdf_from_svgs(&none).unwrap();
        assert!(a==b,"PDF bytes differ for {:?}",template.id);
    }
}

#[test]
fn dense_placed_names_clear_all_circles_and_names_and_use_leaders() {
    use grainatlas_core::{layout::labels::Marker, spots::{self,Settings}};
    let f=Fixture::new(1,20,false);let gs=&f.gs["a0"];
    let g=&gs[11];
    let spots:Vec<_>=(0..12).map(|i| {
        let mut s=spots::new_spot("a0","Sample 1",gs,&[],&Settings::default(),g.centroid_um[0]+(i%4) as f64*13.0-20.0,g.centroid_um[1]+(i/4) as f64*14.0-14.0,10.0,"");
        s.id=uuid::Uuid::from_u128(0xb0000000+i);s.name=format!("Dense spot {:02}",i+1);s
    }).collect();
    for template in templates() {
        let mut plan=f.plan(template.id,"tabloid","landscape");plan.params.grain_labels=false;plan.print_spots=Some(spots.clone());
        prepare_spots(&mut plan,&f.areas(),&f.gs);
        let pages=&plan.item_context.as_ref().unwrap().spot_pages;
        assert_eq!(pages.iter().map(|p|p.report.labels.len()).sum::<usize>(),spots.len());
        assert!(pages.iter().flat_map(|p|&p.report.labels).any(|l|!l.leader.is_empty()),"dense names need connectors");
        for p in pages {
            assert_eq!(p.report.counts.still_overlapping,0,"{:?}",template.id);
            for (i,label) in p.report.labels.iter().enumerate() {
                for other in p.report.labels.iter().skip(i+1) {assert!(!overlap(label.box_mm,other.box_mm),"{} / {}",label.name,other.name);}
                for m in &p.markers {
                    let Marker::Circle([x,y],r)=m.shape else {panic!("circle")};
                    let nearest=[x.clamp(label.box_mm[0],label.box_mm[2]),y.clamp(label.box_mm[1],label.box_mm[3])];
                    assert!((x-nearest[0]).hypot(y-nearest[1])>=r-1e-6,"name {} overlaps {}",label.name,m.id);
                }
            }
        }
    }
}

#[test]
fn saved_hand_edited_geometry_keeps_current_item_styles_and_spot_switches_on_replay() {
    let f=Fixture::new(1,20,false);
    let original=f.plan(TemplateId::Strip,"tabloid","landscape");
    let stored:PrintEdits=serde_json::from_value(json!({"version":3,"params":original.params,"um_per_mm":original.um_per_mm,
        "base_plan":original,"anchors":[],"edits":[{"op":"label","strip":original.strips[0].key,"text":"Saved hand label"}]})).unwrap();
    let mut incoming=original.clone();incoming.params.template=Some(TemplateId::Side);incoming.params.grain_labels=false;
    incoming.params.spots=SpotsMode::None;
    incoming.params.print_items=Some(json!({"version":1,"template":"side","all":{"title":{"style":{"bold":true,"color":"#123456"}}}}));
    let replayed=sheets::replay(&incoming,&stored,&f.areas(),&f.gs);
    assert!(replayed.dropped.is_empty(),"{:?}",replayed.dropped);
    assert_eq!(replayed.plan.strips[0].origin_mm,original.strips[0].origin_mm);
    assert_eq!(replayed.plan.strips[0].bands,original.strips[0].bands);
    assert_eq!(replayed.plan.strips[0].label,"Saved hand label");
    assert_eq!(replayed.plan.params.template,Some(TemplateId::Side));
    assert!(!replayed.plan.params.grain_labels);assert_eq!(replayed.plan.params.spots,SpotsMode::None);
    let items=page(&replayed.plan,None,1).unwrap();
    assert_eq!(items.items.iter().find(|i|i.id=="title").unwrap().style.as_ref().unwrap().color,"#123456");
    let legacy=sheets::replay(&original,&stored,&f.areas(),&f.gs);
    assert_eq!(legacy.plan.params,original.params);
}

#[test]
fn explicit_quick_design_keeps_legacy_v1_v2_hand_edits_and_original_input() {
    let f=Fixture::new(1,20,false);
    for (version,planner) in [(1,0),(2,2)] {
        let p=SheetParams{planner_version:planner,template:None,..Default::default()};
        let original=sheets::plan_sheets(&p,&f.areas(),&f.gs,&Ownership::default(),&SheetMeta::default());
        let source=serde_json::to_vec(&original).unwrap();
        let stored:PrintEdits=serde_json::from_value(json!({"version":version,"params":p,"um_per_mm":original.um_per_mm,"edits":[{"op":"label","strip":original.strips[0].key,"text":"Keep this hand edit"}]})).unwrap();
        let old=sheets::replay(&original,&stored,&f.areas(),&f.gs);
        assert!(old.dropped.is_empty());
        let mut converted=original.clone();converted.params.template=Some(TemplateId::Strip);converted.params.planner_version=3;
        converted.params.print_items=Some(json!({"version":1,"template":"strip"}));
        converted.item_context=Some(context(&f.areas(),&f.gs));assign_keys(&mut converted);
        let new=sheets::replay(&converted,&stored,&f.areas(),&f.gs);
        assert!(new.dropped.is_empty(),"v{version}: {:?}",new.dropped);
        assert_eq!(new.plan.strips,old.plan.strips);assert_eq!(new.plan.params.template,Some(TemplateId::Strip));
        assert_eq!(serde_json::to_vec(&original).unwrap(),source);
        assert_eq!(sheets::replay(&original,&stored,&f.areas(),&f.gs).plan,old.plan);
    }
}
include!("page_items_lookfix.rs.inc");

include!("page_items_spot_names.rs.inc");

#[test]
fn split_band_item_ids_are_unique_stable_and_replayable() {
    let f = Fixture::new(1, 40, false);
    let plan = f.plan(TemplateId::Strip, "tabloid", "landscape");
    let areas = f.areas();
    let band = &plan.strips[0].bands[0];
    let gap = f.gs[&band.key.area][0].bbox_um[2] + 25.0;
    let edits = vec![StripEdit::Split {
        band: band.key.clone(),
        axis: sheets::edit::Axis::X,
        at_um: gap,
    }];
    let edited = sheets::apply_edits(&plan, &edits, &areas, &f.gs);
    assert!(edited.dropped.is_empty(), "{:?}", edited.dropped);
    assert!(
        edited.plan.strips.iter().flat_map(|s| &s.bands).count()
            > plan.strips.iter().flat_map(|s| &s.bands).count()
    );
    let ids = |plan: &SheetPlan| {
        (1..=plan.sheet_bodies.len())
            .map(|sheet| {
                let page = page(plan, None, sheet).unwrap();
                let ids: Vec<_> = page.items.iter().map(|item| item.id.clone()).collect();
                assert_eq!(ids.len(), ids.iter().collect::<BTreeSet<_>>().len());
                ids
            })
            .collect::<Vec<_>>()
    };
    let first = ids(&edited.plan);
    assert_eq!(
        first,
        ids(
            &serde_json::from_str::<SheetPlan>(&serde_json::to_string(&edited.plan).unwrap())
                .unwrap()
        )
    );
    assert_eq!(
        first,
        ids(&sheets::apply_edits(&plan, &edits, &areas, &f.gs).plan)
    );
}

#[test]
fn page_font_embedding_tracks_only_visible_used_faces() {
    let f = Fixture::new(1, 10, false);
    let plan = f.plan(TemplateId::Strip, "tabloid", "landscape");
    let mut measured = page(&plan, None, 1).unwrap();
    let svg = roxmltree::Document::parse(&measured.svg).unwrap();
    let bars: Vec<_> = svg
        .descendants()
        .filter(|n| n.attribute("data-scale-um").is_some())
        .collect();
    assert!(!bars.is_empty());
    for bar in bars {
        let text: String = bar
            .descendants()
            .filter(|n| n.is_text())
            .filter_map(|n| n.text())
            .collect();
        assert_eq!(
            text,
            format!("{} µm", bar.attribute("data-scale-um").unwrap())
        );
    }
    for item in &mut measured.items {
        item.hidden = true;
    }
    let title = measured
        .items
        .iter_mut()
        .find(|item| item.id == "title")
        .unwrap();
    title.hidden = false;
    title.style = Some(TextStyle {
        font: "plex-serif".into(),
        bold: true,
        italic: true,
        ..Default::default()
    });
    title.lines = vec![TextLine {
        text: "Invented text".into(),
        x: 10.0,
        baseline: 15.0,
    }];
    let css = sheets::item_fonts::svg_style_for(&measured.items);
    assert_eq!(css.matches("@font-face").count(), 1);
    assert!(css.contains("GrainAtlas Serif"));
    assert!(css.contains("font-weight:700;font-style:italic"));
    assert!(!css.contains("GrainAtlas Sans"));
    let hidden = measured
        .items
        .iter_mut()
        .find(|item| item.id == "page.number")
        .unwrap();
    hidden.style = Some(TextStyle {
        font: "plex-mono".into(),
        ..Default::default()
    });
    assert_eq!(css, sheets::item_fonts::svg_style_for(&measured.items));
}

#[test]
fn unknown_design_renders_standard_pages_without_changing_raw_storage() {
    let f = Fixture::new(1, 10, false);
    let mut plan = f.plan(TemplateId::Strip, "tabloid", "landscape");
    let unknown = json!({"version":99,"template":"future","opaque":{"keep":[1,2,3]}});
    plan.params.print_items = Some(unknown.clone());
    let measured = page(&plan, None, 1).unwrap();
    assert!(measured.items.iter().any(|item| item.id == "title"));
    assert!(measured.svg.contains("data-page-item="));
    assert!(
        measured
            .warnings
            .iter()
            .any(|warning| warning.contains("Unknown"))
    );
    assert_eq!(plan.params.print_items, Some(unknown));
}

#[test]
fn mixed_section_scale_is_stated_in_every_template_print_fact() {
    let f = Fixture::new(1, 30, false);
    for template in templates() {
        let mut plan = f.plan(template.id, "tabloid", "landscape");
        let mut original = plan.strips[0].clone();
        if plan.strips.len() == 1 {
            // A second printed occurrence needs its own identity, as Separate supplies.
            original.key.split = 1;
            plan.strips.push(original);
        }
        plan.strips[1].sheet = 0;
        plan.strips[1].section_um_per_mm = Some(plan.um_per_mm * 2.0);
        plan.strips[1].transform = Some(sheets::arrange::PieceTransform {
            scale: 0.5,
            rotation_deg: 0.0,
        });
        let measured = page(&plan, None, 1).unwrap();
        assert_eq!(
            measured
                .items
                .iter()
                .find(|i| i.id == "fact.print.value")
                .unwrap()
                .resolved
                .as_deref(),
            Some("Scales differ; see each scale bar")
        );
        assert!(measured.svg.contains("Scales differ; see each scale bar"));
    }
}

#[test]
fn map_container_moves_and_resizes_all_children_once() {
    let f = Fixture::new(3, 20, false);
    let plan = f.plan(TemplateId::Strip, "tabloid", "landscape");
    let original = page(&plan, None, 1).unwrap();
    let map = original.items.iter().find(|i| i.id == "map").unwrap();
    let changed = page(&plan, Some(&json!({"version":1,"all":{"map":{"x":map.x+7.0,"y":map.y+9.0,"w":map.w*1.5,"h":map.h*1.5}}})), 1).unwrap();
    let children: Vec<_> = original
        .items
        .iter()
        .filter(|i| i.group.as_deref() == Some("map"))
        .collect();
    assert!(children.iter().any(|i| i.id.starts_with("map.area.")));
    assert!(children.iter().any(|i| i.id.starts_with("map.label.")));
    assert!(children.iter().any(|i| i.id.starts_with("map.leader.")));
    for child in children {
        let next = changed.items.iter().find(|i| i.id == child.id).unwrap();
        assert!(
            (next.x - (map.x + 7.0 + (child.x - map.x) * 1.5)).abs() < 1e-8,
            "{}",
            child.id
        );
        assert!(
            (next.y - (map.y + 9.0 + (child.y - map.y) * 1.5)).abs() < 1e-8,
            "{}",
            child.id
        );
        assert!((next.w - child.w * 1.5).abs() < 1e-8, "{}", child.id);
        if let Some(style) = &child.style {
            assert!((next.style.as_ref().unwrap().size_mm - style.size_mm * 1.5).abs() < 1e-8);
        }
    }
}

#[test]
fn seven_sheet_240_spot_fixture_keeps_band_annotations_free_of_overlap_warnings() {
    let f = Fixture::new(7, 35, false);
    let mut plan = f.plan(TemplateId::Strip, "letter", "portrait");
    // Each invented sample occupies one sheet.
    assert_eq!(plan.sheet_bodies.len(), 7);
    let mut spots = vec![];
    for (area, grains) in &f.gs {
        for grain in grains {
            if spots.len() == 240 {
                break;
            }
            let mut spot = grainatlas_core::spots::new_spot(
                area,
                &f.recs.iter().find(|r| &r.id == area).unwrap().sample,
                grains,
                &[],
                &Default::default(),
                grain.centroid_um[0],
                grain.centroid_um[1],
                25.0,
                "",
            );
            spot.name = format!("Invented {}", spots.len() + 1);
            spots.push(spot);
        }
    }
    assert_eq!(spots.len(), 240);
    plan.print_spots = Some(spots);
    plan.params.grain_labels = true;
    prepare_spots(&mut plan, &f.areas(), &f.gs);
    for sheet in 1..=7 {
        let measured = page(&plan, None, sheet).unwrap();
        for item in measured.items.iter().filter(|i| {
            i.id.starts_with("band.")
                || i.id.starts_with("spotname.")
                || i.id.starts_with("spotmarker.")
                || i.id.starts_with("grainlabel.")
        }) {
            assert!(item.overlaps.is_empty(), "{} {:?}", item.id, item.overlaps);
            assert!(
                !measured
                    .warnings
                    .iter()
                    .any(|w| w.starts_with(&format!("{}:", item.id)))
            );
        }
        // Decorations still report a real intrusion into a band.
        let r = plan.strips.iter().find(|s| s.sheet + 1 == sheet).unwrap();
        let decorated = page(
            &plan,
            Some(&json!({"version":1,"all":{"title":{"x":r.origin_mm[0],"y":r.origin_mm[1]+5.0}}})),
            sheet,
        )
        .unwrap();
        assert!(
            !decorated
                .items
                .iter()
                .find(|i| i.id == "title")
                .unwrap()
                .overlaps
                .is_empty()
        );
    }
    // A reproducible invented input for the Node/wasm boundary benchmark.
    std::fs::create_dir_all("../../target/browser-round2").unwrap();
    std::fs::write(
        "../../target/browser-round2/seven-sheet-plan.json",
        serde_json::to_vec(&plan).unwrap(),
    )
    .unwrap();
}

#[test]
fn oversize_automatic_view_reports_body_problem_instead_of_panicking() {
    let (session, project, _) = support::synthetic();
    let r: Value = serde_json::from_str(&session.print_sheets_preview(&json!({"template":"strip","planner_version":3,"packing":"lines","um_per_mm":0.1,"grain_labels":false,"spots":"placed","spot_sizes_um":[15,20,25,30,35,50]}).to_string(), &project.extra["grainatlas_ui"]["grains"].to_string(), "{}", "").unwrap()).unwrap();
    assert!(r["problems"].as_array().unwrap().iter().any(|p| {
        p["kind"] == "outside_body"
            && p["message"]
                .as_str()
                .unwrap()
                .contains("outside sheet body")
    }));
    assert!(r["stats"]["bands_outside_body"].as_u64().unwrap() > 0);
}

#[test]
fn far_spots_with_known_unknown_or_absent_grains_are_all_named_in_the_left_off_report() {
    let f = Fixture::new(1, 30, false);
    let grains = &f.gs["a0"];
    let mut spot = grainatlas_core::spots::new_spot(
        "a0",
        "Sample 1",
        grains,
        &[],
        &Default::default(),
        grains[0].centroid_um[0],
        grains[0].centroid_um[1],
        25.0,
        "",
    );
    spot.x_um = 999999.0;
    spot.y_um = 999999.0;
    let mut spots = vec![spot.clone(); 3];
    for (i, spot) in spots.iter_mut().enumerate() {
        spot.id = format!("90000000-0000-4000-8000-{:012}", i + 1)
            .parse()
            .unwrap();
        spot.name = format!("Outside {}", i + 1);
    }
    spots[1].grain_id = Some("40000000-0000-4000-8000-999999999999".parse().unwrap());
    spots[2].grain_id = None;
    let registered = serde_json::to_vec(&spots).unwrap();
    let mut plan = f.plan(TemplateId::Strip, "letter", "portrait");
    plan.print_spots = Some(spots.clone());
    prepare_spots(&mut plan, &f.areas(), &f.gs);
    assert_eq!(
        plan.item_context.as_ref().unwrap().spots_left_off,
        spots.iter().map(|s| s.id.to_string()).collect::<Vec<_>>()
    );
    assert!(plan.item_context.as_ref().unwrap().spot_pages.is_empty());
    assert_eq!(
        serde_json::to_vec(plan.print_spots.as_ref().unwrap()).unwrap(),
        registered
    );
}

#[test]
fn rendered_spot_override_errors_never_replace_the_accepted_export_job() {
    use grainatlas_core::spots::{self, Settings};
    let (mut session, mut project) = support::print_edit();
    let grains: BTreeMap<String, Vec<Grain>> =
        serde_json::from_value(project.extra["grainatlas_ui"]["grains"].clone()).unwrap();
    let g = &grains["a"][0];
    let spot = spots::new_spot(
        "a",
        "Invented sample",
        &grains["a"],
        &[],
        &Settings::default(),
        g.centroid_um[0],
        g.centroid_um[1],
        25.0,
        "",
    );
    let id = spot.id;
    project.extra.get_mut("grainatlas_ui").unwrap()["spots"] = json!([spot]);
    session.load_project(&project.to_json()).unwrap();
    let gs = serde_json::to_string(&grains).unwrap();
    let params =
        json!({"planner_version":3,"template":"strip","enhance":{"denoise":false,"sharpen":false}});
    let preview: Value = serde_json::from_str(
        &session
            .print_sheets_preview(&params.to_string(), &gs, "{}", "")
            .unwrap(),
    )
    .unwrap();
    assert!(preview["items"].as_array().unwrap().iter().any(|p| {
        p["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|i| i["id"] == format!("spotmarker.{id}"))
    }));
    let job = preview["job_id"].as_u64().unwrap() as usize;
    for index in 0..preview["pages"].as_array().unwrap().len() {
        session.print_task(job, "quality", index).unwrap();
    }
    let accepted = session.print_task(job, "full", 0).unwrap();
    let mut bad = params.clone();
    bad["print_items"] = json!({"version":1,"template":"strip","all":{format!("spotmarker.{id}"):{"style":{"font":"nonexistent-invented-font"}}}});
    let err = session
        .print_sheets_preview(&bad.to_string(), &gs, "{}", "")
        .unwrap_err()
        .to_string();
    assert!(err.contains("unknown font"), "{err}");
    assert_eq!(session.print_task(job, "full", 0).unwrap(), accepted);
    assert_eq!(session.project_json().unwrap(), project.to_json());
}

include!("page_items_band_ids.rs.inc");
