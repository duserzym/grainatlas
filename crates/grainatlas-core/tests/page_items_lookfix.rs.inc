// Invented review mounts. Keep this fixture isolated from the spot builder's tests.
fn look_fixture(samples: usize) -> Fixture {
    let mut f = Fixture::new(samples, 36, false);
    for (i, rec) in f.recs.iter_mut().enumerate() {
        rec.sample = format!("Sample-{:02}-Zircon", i + 1);
        rec.name = rec.sample.clone();
        rec.tiles=vec![serde_json::from_value(json!({"file":"invented","sha256":"","pos_um":[0,0],"stage_nm":[i as f64*50000.0,i as f64*900000.0],"pixel_size_nm":1000.0,"w":1600,"h":800})).unwrap()];
        for (j, g) in f.gs.get_mut(&rec.id).unwrap().iter_mut().enumerate() {
            let x = 75.0 + (j % 9) as f64 * 160.0;
            let y = 65.0 + (j / 9) as f64 * 170.0;
            g.bbox_um = [x, y, x + 85.0, y + 110.0];
            g.centroid_um = [x + 42.5, y + 55.0];
            g.polygon_um = (0..20)
                .map(|k| {
                    let a = k as f64 * std::f64::consts::TAU / 20.0;
                    [x + 42.5 + 42.5 * a.cos(), y + 55.0 + 55.0 * a.sin()]
                })
                .collect();
        }
    }
    f
}
fn look_plan(f: &Fixture, t: TemplateId, paper: &str, orientation: &str) -> SheetPlan {
    let mut p = f.plan(t, paper, orientation);
    p.params.title = "SyntheticMount16".into();
    p.params.grain_labels = false;
    p.meta.instrument = "Example SEM".into();
    p.meta.detector = "CL (UVD)".into();
    p.meta.kv = Some(20.0);
    p.meta.emission_ua = Some(70.0);
    p.meta.wd_mm = Some(19.1);
    p.meta.scan = "Capture Slow(64)".into();
    p.meta.magnification = "×100".into();
    p.meta.date = "2026-01-02".into();
    p.meta.t_start = "10:00".into();
    p.meta.t_end = "11:30".into();
    p.meta.tile_px = Some([1280, 960]);
    p.meta.um_per_px = 0.992;
    p.meta.tiles = 60;
    p
}
fn line_box(it: &PageItem, l: &TextLine) -> [f64; 4] {
    let s = it.style.as_ref().unwrap();
    [
        l.x,
        l.baseline - s.size_mm * 0.75,
        l.x + sheets::item_fonts::measure(&l.text, &s.font, s.size_mm, s.bold, s.italic),
        l.baseline + s.size_mm * 0.2,
    ]
}
fn look_header_clear(p: &SheetPlan, pg: &ItemPage, sheet: usize) {
    let paper = &p.params.paper;
    let orientation = &p.params.orientation;
    let n = p.item_context.as_ref().unwrap().areas.len();
    let text: Vec<_> = pg
        .items
        .iter()
        .filter(|i| {
            !i.hidden
                && i.style.is_some()
                && i.kind != ItemKind::Group
                && !i.id.starts_with("band.")
                && !i.id.starts_with("grainlabel.")
                && !i.id.starts_with("spotname.")
        })
        .collect();
    for (i, a) in text.iter().enumerate() {
        for b in &text[i + 1..] {
            for al in &a.lines {
                for bl in &b.lines {
                    assert!(
                        !overlap(line_box(a, al), line_box(b, bl)),
                        "{paper}/{orientation}/{:?}/{n} {} vs {}",
                        p.params.template.unwrap(),
                        a.id,
                        b.id
                    );
                }
            }
        }
    }
    let map = pg.items.iter().find(|i| i.id == "map").unwrap();
    for it in text {
        for l in &it.lines {
            let r = line_box(it, l);
            for strip in p.strips.iter().filter(|s| s.sheet + 1 == sheet) {
                let b = sheets::edit::strip_block(strip).rect_mm;
                assert!(
                    !overlap(r, b),
                    "header over band: {paper}/{orientation}/{:?}/{n} {}",
                    p.params.template.unwrap(),
                    it.id
                );
            }
            if it.group.as_deref() == Some("map") {
                assert!(
                    r[0] >= map.x
                        && r[1] >= map.y
                        && r[2] <= map.x + map.w + 1e-6
                        && r[3] <= map.y + map.h + 1e-6,
                    "label over map border: {paper}/{orientation}/{:?}/{n} {} {r:?} map {},{},{},{}",
                    p.params.template.unwrap(),
                    it.id,
                    map.x,
                    map.y,
                    map.w,
                    map.h
                );
            } else {
                assert!(
                    !overlap(r, [map.x, map.y, map.x + map.w, map.y + map.h]),
                    "text over map: {}",
                    it.id
                );
            }
        }
    }
}

#[test]
fn lookfix_atomic_sheet_numbers_and_clean_headers_on_every_paper() {
    for paper in ["letter", "tabloid", "a3", "a4"] {
        for orientation in ["portrait", "landscape"] {
            for t in templates() {
                for n in 1..=12 {
                    let f = Fixture::new(n, 2, true);
                    let mut p = look_plan(&f, t.id, paper, orientation);
                    p.params.title =
                        "Mount name deliberately longer than any header allocation Ω ".repeat(3);
                    for sheet in 1..=p.sheet_bodies.len() {
                        let pg = page(&p, None, sheet).unwrap();
                        let title = pg.items.iter().find(|i| i.id == "title").unwrap();
                        let suffix = format!("Sheet {sheet} / {}", p.sheet_bodies.len());
                        assert!(
                            title.lines.iter().any(|l| l.text.ends_with(&suffix)),
                            "{paper}/{orientation}/{:?}/{n}: {:?}",
                            t.id,
                            title.lines
                        );
                        look_header_clear(&p, &pg, sheet);
                    }
                }
            }
        }
    }
}
#[test]
fn lookfix_atomic_numbers_cover_every_page_of_twelve_sample_mounts() {
    for paper in ["letter", "tabloid", "a3", "a4"] {
        for orientation in ["portrait", "landscape"] {
            for t in templates() {
                for n in 1..=12 {
                    let f = Fixture::new(n, 20, true);
                    let mut p = look_plan(&f, t.id, paper, orientation);
                    p.params.title = "A mount with an extremely long name ".repeat(4);
                    assert!(p.sheet_bodies.len() >= n);
                    for sheet in 1..=p.sheet_bodies.len() {
                        let pg = page(&p, None, sheet).unwrap();
                        let it = pg.items.iter().find(|i| i.id == "title").unwrap();
                        let suffix = format!("Sheet {sheet} / {}", p.sheet_bodies.len());
                        assert!(
                            it.lines.iter().any(|l| l.text.ends_with(&suffix)),
                            "{paper}/{orientation}/{:?}/{n}/{sheet}",
                            t.id
                        );
                    }
                }
            }
        }
    }
}

#[test]
fn lookfix_paired_references_choose_a_clear_corner_and_keep_true_sizes() {
    let f = look_fixture(1);
    for t in templates() {
        let mut p = look_plan(&f, t.id, "tabloid", "landscape");
        let initial = page(&p, None, 1).unwrap();
        let first = initial
            .items
            .iter()
            .find(|i| i.kind == ItemKind::Scalebar)
            .unwrap();
        let dot = initial
            .items
            .iter()
            .find(|i| i.id == first.id.replace(".scalebar", ".spotdot"))
            .unwrap();
        assert!((first.y - dot.y).abs() < 1e-8);
        let xml = roxmltree::Document::parse(&initial.svg).unwrap();
        let bar_group = xml
            .descendants()
            .find(|n| n.attribute("data-page-item") == Some(first.id.as_str()))
            .unwrap();
        let bar_path = bar_group
            .descendants()
            .find(|n| n.attribute("data-bar-um").is_some())
            .unwrap();
        let bar_transform: svgtypes::Transform = bar_path
            .parent()
            .unwrap()
            .attribute("transform")
            .unwrap()
            .parse()
            .unwrap();
        let dot_group = xml
            .descendants()
            .find(|n| n.attribute("data-page-item") == Some(dot.id.as_str()))
            .unwrap();
        let circle = dot_group
            .descendants()
            .find(|n| n.attribute("data-spot-um").is_some())
            .unwrap();
        let cy: f64 = circle.attribute("cy").unwrap().parse().unwrap();
        assert!(
            (bar_transform.f - cy).abs() < 1e-8,
            "paired marks need one baseline"
        );

        assert!(first.style.as_ref().unwrap().size_mm >= 2.6);
        assert!(
            first.overlaps.is_empty(),
            "{} {:?}",
            first.id,
            first.overlaps
        );
        assert!(dot.overlaps.is_empty(), "{} {:?}", dot.id, dot.overlaps);
        // Move a single invented grain box over the chosen pair. The other corners stay free.
        let strip = p.strips.iter().find(|s| s.sheet == 0).unwrap();
        let tr =
            sheets::arrange::band_transform(strip, &strip.bands[0], sample_k_for_test(&p, strip));
        let b = sheets::arrange::bounds(
            tr.paper_to_mount,
            [first.x, first.y, dot.x + dot.w, dot.y + dot.h],
        );
        for gs in p.item_context.as_mut().unwrap().grains.values_mut() {
            for g in gs {
                g.bbox_um = b;
            }
        }
        let moved = page(&p, None, 1).unwrap();
        let bar = moved.items.iter().find(|i| i.id == first.id).unwrap();
        assert!(bar.overlaps.is_empty());
        assert!((bar.x - first.x).abs() > 0.1 || (bar.y - first.y).abs() > 0.1);
    }
}
#[test]
#[ignore = "writes invented visual review artifacts; run explicitly"]
fn lookfix_render_review_mounts() {
    let out = std::env::var("LOOKFIX_OUT").expect("LOOKFIX_OUT");
    std::fs::create_dir_all(&out).unwrap();
    let mut metrics = serde_json::Map::new();
    for n in [1, 7, 12] {
        let mut f = look_fixture(n);
        // A wide two-row mount reproduces the reference's multi-band page rhythm.
        for rec in &mut f.recs {
            rec.tiles[0].w = 3200;
        }
        for gs in f.gs.values_mut() {
            for (j, g) in gs.iter_mut().enumerate() {
                let x = 75.0 + (j % 18) as f64 * 160.0;
                let y = 65.0 + (j / 18) as f64 * 170.0;
                g.bbox_um = [x, y, x + 85.0, y + 110.0];
                g.centroid_um = [x + 42.5, y + 55.0];
                g.polygon_um = (0..20)
                    .map(|k| {
                        let a = k as f64 * std::f64::consts::TAU / 20.0;
                        [x + 42.5 + 42.5 * a.cos(), y + 55.0 + 55.0 * a.sin()]
                    })
                    .collect();
            }
        }
        let mut areas = f.areas();
        for a in &mut areas {
            a.img.w = 3200;
        }
        for t in templates() {
            let base = look_plan(&f, t.id, "tabloid", "landscape");
            let p = sheets::plan_sheets(
                &SheetParams {
                    template: Some(t.id),
                    title: "SyntheticMount16".into(),
                    grain_labels: false,
                    ..Default::default()
                },
                &areas,
                &f.gs,
                &Ownership::default(),
                &base.meta,
            );
            let r = sheets::render_plan_with_images(
                &p,
                &areas,
                &f.gs,
                &Ownership::default(),
                &|ai, b| {
                    let w = (b[2] - b[0]).ceil().max(1.0) as u32;
                    let h = (b[3] - b[1]).ceil().max(1.0) as u32;
                    let mut img = image::GrayImage::from_pixel(w, h, image::Luma([8]));
                    for g in &f.gs[&f.recs[ai].id] {
                        let c = g.centroid_um;
                        let rx = (g.bbox_um[2] - g.bbox_um[0]) / 2.0;
                        let ry = (g.bbox_um[3] - g.bbox_um[1]) / 2.0;
                        for y in 0..h {
                            for x in 0..w {
                                if ((x as f64 + b[0] - c[0]) / rx).powi(2)
                                    + ((y as f64 + b[1] - c[1]) / ry).powi(2)
                                    <= 1.0
                                {
                                    img.put_pixel(
                                        x,
                                        y,
                                        image::Luma([130 + (g.number % 5) as u8 * 20]),
                                    );
                                }
                            }
                        }
                    }
                    let mut bytes = std::io::Cursor::new(Vec::new());
                    image::DynamicImage::ImageLuma8(img)
                        .write_to(&mut bytes, image::ImageFormat::Png)
                        .unwrap();
                    (bytes.into_inner(), "invented".into())
                },
            );
            let i = if n == 1 { 0 } else { 1.min(r.pages.len() - 1) };
            let name = format!("{n}-{:?}", t.id).to_lowercase();
            std::fs::write(format!("{out}/{name}.svg"), &r.pages[i]).unwrap();
            std::fs::write(
                format!("{out}/{name}.pdf"),
                grainatlas_core::layout::pdf::pdf_from_svgs(&[r.pages[i].clone()]).unwrap(),
            )
            .unwrap();
            std::fs::write(
                format!("{out}/{name}.items.json"),
                serde_json::to_vec_pretty(&r.items[i]).unwrap(),
            )
            .unwrap();
            metrics.insert(
                name,
                json!({"scales":p.sample_scales,"bodies":p.sheet_bodies,"pages":r.pages.len()}),
            );
        }
    }
    std::fs::write(
        format!("{out}/metrics.json"),
        serde_json::to_vec_pretty(&metrics).unwrap(),
    )
    .unwrap();
}

#[test]
fn lookfix_mount_map_preserves_stage_geometry_and_labels_stay_adjacent() {
    for n in [1, 7, 12] {
        let f = look_fixture(n);
        for t in templates() {
            let p = look_plan(&f, t.id, "tabloid", "landscape");
            let round_trip: SheetPlan =
                serde_json::from_str(&serde_json::to_string(&p).unwrap()).unwrap();
            assert_eq!(
                page(&p, None, 1).unwrap().svg,
                page(&round_trip, None, 1).unwrap().svg
            );
            let pg = page(&p, None, 1).unwrap();
            let mut scale: Option<f64> = None;
            for a in &p.item_context.as_ref().unwrap().areas {
                let it = pg
                    .items
                    .iter()
                    .find(|i| i.id == format!("map.area.{}", a.id))
                    .unwrap();
                let stage = a.stage_rect_um.unwrap();
                let k = it.w / (stage[2] - stage[0]);
                assert!((it.h / (stage[3] - stage[1]) - k).abs() < 1e-9);
                if let Some(k0) = scale {
                    assert!((k - k0).abs() < 1e-9)
                } else {
                    scale = Some(k)
                }
                let label = pg
                    .items
                    .iter()
                    .find(|i| i.id == format!("map.label.{}", a.id))
                    .unwrap();
                let fs = label.style.as_ref().unwrap().size_mm;
                assert!(label.h >= 1.25 * fs - 1e-8);
                let distance = (label.x - it.x - it.w)
                    .max(it.x - label.x - label.w)
                    .max(0.0);
                assert!(distance < 5.0, "{:?}/{n}: label too far: {distance}", t.id);
                for other in pg
                    .items
                    .iter()
                    .filter(|i| i.id.starts_with("map.label.") && i.id != label.id)
                {
                    for l in &label.lines {
                        for ol in &other.lines {
                            assert!(!overlap(line_box(label, l), line_box(other, ol)));
                        }
                    }
                }
            }
            if n > 1 {
                let a = pg.items.iter().find(|i| i.id == "map.area.a0").unwrap();
                let b = pg.items.iter().find(|i| i.id == "map.area.a1").unwrap();
                assert!((b.x - a.x - 50.0 * scale.unwrap()).abs() < 1e-8);
                assert!((b.y - a.y - 900.0 * scale.unwrap()).abs() < 1e-8);
            }
            for it in pg
                .items
                .iter()
                .filter(|i| i.id.starts_with("count.") || i.id == "on.this.sheet.count")
            {
                assert!(!it.lines.iter().any(|l| l.text.contains("area Sample")));
            }
            if t.id == TemplateId::Header {
                assert!(
                    pg.items
                        .iter()
                        .filter(|i| i.id.starts_with("sample."))
                        .all(|i| i.hidden)
                );
            }
            if t.id == TemplateId::Bottom {
                let body = p.sheet_bodies[0].body_rect_mm;
                let fact = pg
                    .items
                    .iter()
                    .find(|i| i.id == "fact.instrument.label")
                    .unwrap();
                assert!(fact.y - body[3] >= 3.0 - 1e-8);
            }
        }
    }
}

#[test]
fn lookfix_grains_keep_the_pre_change_print_scale() {
    // Captured from HEAD with precisely look_fixture before changing template geometry.
    for n in [1, 7, 12] {
        let f = look_fixture(n);
        for (t, before) in [
            (TemplateId::Strip, 3.3886483886483885),
            (TemplateId::Header, 3.3886483886483885),
            (TemplateId::Side, 3.9379541643376186),
            (TemplateId::Corner, 4.324739112417208),
            (TemplateId::Bottom, 3.3886483886483885),
        ] {
            let p = look_plan(&f, t, "tabloid", "landscape");
            for s in p.sample_scales.values() {
                assert!(
                    before / s.um_per_mm >= 0.99,
                    "{t:?}/{n}: {} to {}",
                    before,
                    s.um_per_mm
                );
            }
        }
    }
}

#[test]
fn lookfix_filled_details_have_clear_headers_and_two_side_lines() {
    for n in [1, 6, 12] {
        let f = Fixture::new(n, 2, false);
        for paper in ["letter", "tabloid", "a3", "a4"] {
            for orientation in ["portrait", "landscape"] {
                for t in templates() {
                    let mut meta = SheetMeta {
                        package: "SyntheticMount16".into(),
                        areas: n,
                        ..Default::default()
                    };
                    for rec in &f.recs {
                        meta.sample_metadata.insert(
                            rec.sample.clone(),
                            SampleMetadata {
                                lab_number: Some("Invented lab number".into()),
                                mineral: Some("zircon".into()),
                                rock_type: Some("invented rock".into()),
                                location: Some("invented location".into()),
                                collector: Some("Example collector".into()),
                                ..Default::default()
                            },
                        );
                    }
                    let p = sheets::plan_sheets(
                        &SheetParams {
                            template: Some(t.id),
                            paper: paper.into(),
                            orientation: orientation.into(),
                            grain_labels: false,
                            ..Default::default()
                        },
                        &f.areas(),
                        &f.gs,
                        &Ownership::default(),
                        &meta,
                    );
                    for sheet in 1..=p.sheet_bodies.len() {
                        let pg = page(&p, None, sheet).unwrap();
                        look_header_clear(&p, &pg, sheet);
                        if t.id == TemplateId::Side {
                            for d in pg.items.iter().filter(|i| i.id.starts_with("details.")) {
                                assert_eq!(d.lines.len(), 2);
                            }
                        }
                    }
                }
            }
        }
    }
}

fn look_item_rect(i: &PageItem) -> [f64; 4] {
    assert!(i.rotation.is_none_or(|r| r == 0.0));
    [
        i.x.min(i.x + i.w),
        i.y.min(i.y + i.h),
        i.x.max(i.x + i.w),
        i.y.max(i.y + i.h),
    ]
}
#[test]
fn lookfix_strip_and_bottom_map_frames_hug_content_at_the_right_margin() {
    for n in [1, 7, 12] {
        for paper in ["letter", "tabloid", "a3", "a4"] {
            for orientation in ["portrait", "landscape"] {
                for t in [TemplateId::Strip, TemplateId::Bottom] {
                    let f = look_fixture(n);
                    let p = look_plan(&f, t, paper, orientation);
                    let pg = page(&p, None, 1).unwrap();
                    let map = pg.items.iter().find(|i| i.id == "map").unwrap();
                    let children: Vec<_> = pg
                        .items
                        .iter()
                        .filter(|i| i.group.as_deref() == Some("map"))
                        .map(look_item_rect)
                        .collect();
                    let content = [
                        children.iter().map(|r| r[0]).fold(f64::INFINITY, f64::min),
                        children.iter().map(|r| r[1]).fold(f64::INFINITY, f64::min),
                        children
                            .iter()
                            .map(|r| r[2])
                            .fold(f64::NEG_INFINITY, f64::max),
                        children
                            .iter()
                            .map(|r| r[3])
                            .fold(f64::NEG_INFINITY, f64::max),
                    ];
                    let frame = look_item_rect(map);
                    for gap in [
                        content[0] - frame[0],
                        content[1] - frame[1],
                        frame[2] - content[2],
                        frame[3] - content[3],
                    ] {
                        assert!(
                            (gap - 2.0).abs() < 1e-7,
                            "{t:?}/{paper}/{orientation}/{n}: {gap}"
                        );
                    }
                    assert!((frame[2] - (p.paper_mm[0] - p.params.margin_mm)).abs() < 1e-7);
                    let key = pg.items.iter().find(|i| i.id == "spotkey").unwrap();
                    if key.y < frame[3] && key.y + key.h > frame[1] {
                        assert!(
                            key.x + key.w <= frame[0],
                            "{t:?}/{paper}/{orientation}/{n}: key {:?}, map {frame:?}",
                            look_item_rect(key)
                        );
                    }
                }
            }
        }
    }
}

#[test]
fn lookfix_marks_use_full_band_padding_and_yield_to_actual_pinned_plates() {
    let f = look_fixture(1);
    for t in templates() {
        let mut p = look_plan(&f, t.id, "tabloid", "landscape");
        // Explicit black padding around a much smaller image, inside the body.
        p.strips.truncate(1);
        p.strips[0].bands.truncate(1);
        // Put the wide fixture below the corner template's information block.
        p.strips[0].origin_mm[1] = p.sheet_bodies[0].body_rect_mm[3] - 83.0;
        p.strips[0].size_mm = [
            p.sheet_bodies[0].body_rect_mm[2] - p.strips[0].origin_mm[0],
            80.0,
        ];
        p.strips[0].bands[0].mosaic_rect_um = [0.0, 0.0, 500.0, 220.0];
        let strip = &p.strips[0];
        let band = &strip.bands[0];
        let tr = sheets::arrange::band_transform(strip, band, sheets::sample_k(&p, strip));
        let image = sheets::arrange::bounds(tr.mount_to_paper, band.mosaic_rect_um);
        let frame = sheets::arrange::bounds(
            sheets::arrange::matrix(strip),
            [0.0, 0.0, strip.size_mm[0], strip.size_mm[1]],
        );
        let original = page(&p, None, 1).unwrap();
        let marks: Vec<_> = original
            .items
            .iter()
            .filter(|i| matches!(i.kind, ItemKind::Scalebar | ItemKind::Spotdot))
            .collect();
        assert_eq!(marks.len(), 2);
        let dot = marks.iter().find(|i| i.kind == ItemKind::Spotdot).unwrap();
        assert!((frame[2] - dot.x - dot.w - 3.0).abs() < 1e-8, "{:?}", t.id);
        assert!((frame[3] - dot.y - dot.h - 3.0).abs() < 1e-8);
        assert!(dot.x > image[2], "padding should be free");
        let (_, project, _) = support::synthetic();
        let mut spot: grainatlas_core::spots::Spot =
            serde_json::from_value(project.extra["grainatlas_ui"]["spots"][0].clone()).unwrap();
        spot.name = "Pinned label".into();
        spot.area_id = "a0".into();
        spot.grain_id = Some(f.gs["a0"][0].id);
        spot.x_um = f.gs["a0"][0].centroid_um[0];
        spot.y_um = f.gs["a0"][0].centroid_um[1];
        spot.x2_um = None;
        spot.y2_um = None;
        let anchor = sheets::arrange::point(tr.mount_to_paper, [spot.x_um, spot.y_um]);
        let key = format!(
            "{}/{}",
            spot.id,
            serde_json::to_string(&(&band.key.area, &band.key.grains_hash, band.key.split))
                .unwrap()
        );
        for mark in marks {
            for size_mm in [0.0, 3.0] {
                let mut pinned = p.clone();
                pinned.print_spots = Some(vec![spot.clone()]);
                pinned.print_labels = Some(grainatlas_core::layout::labels::Options {
                    size_mm,
                    pins: BTreeMap::from([(key.clone(), [mark.x - anchor[0], mark.y - anchor[1]])]),
                });
                prepare_spots(&mut pinned, &f.areas(), &f.gs);
                let report = &pinned.item_context.as_ref().unwrap().spot_pages[0].report;
                assert_eq!(report.counts.pinned, 1);
                assert_eq!(
                    report.counts.pinned_overlapping, 0,
                    "{:?}/{size_mm}: {report:?}",
                    t.id
                );
                let plate = report.labels.iter().find(|l| l.pinned).unwrap().box_mm;
                let fs = if size_mm == 0.0 { 2.4 } else { size_mm };
                let width =
                    sheets::item_fonts::measure(&spot.name, "plex-sans", fs, false, false) + 0.8;
                let body = p.sheet_bodies[0].body_rect_mm;
                let expected = [
                    mark.x.clamp(body[0], (body[2] - width).max(body[0])),
                    mark.y
                        .clamp(body[1], (body[3] - fs * 1.2 - 0.5).max(body[1])),
                ];
                assert!(
                    (plate[0] - expected[0]).abs() < 1e-8 && (plate[1] - expected[1]).abs() < 1e-8,
                    "{:?}/{size_mm}: {report:?}",
                    t.id
                );
                let moved = page(&pinned, None, 1).unwrap();
                for m in moved.items.iter().filter(|i| {
                    matches!(i.kind, ItemKind::Scalebar | ItemKind::Spotdot)
                        && i.id.starts_with("band.")
                }) {
                    assert!(!overlap(plate, look_item_rect(m)), "{}", m.id);
                }
                let shifted = moved.items.iter().find(|i| i.id == mark.id).unwrap();
                assert!((shifted.x - mark.x).abs() > 0.1 || (shifted.y - mark.y).abs() > 0.1);
            }
        }
    }
}

fn look_segments_cross(a: &PageItem, b: &PageItem) -> bool {
    let p = [a.x, a.y];
    let q = [b.x, b.y];
    let r = [a.w, a.h];
    let s = [b.w, b.h];
    let cross = |a: [f64; 2], b: [f64; 2]| a[0] * b[1] - a[1] * b[0];
    let d = cross(r, s);
    let qp = [q[0] - p[0], q[1] - p[1]];
    if d.abs() < 1e-10 {
        let axis = usize::from(r[1].abs() > r[0].abs());
        return cross(qp, r).abs() < 1e-10
            && p[axis].min(p[axis] + r[axis]) <= q[axis].max(q[axis] + s[axis]) + 1e-9
            && q[axis].min(q[axis] + s[axis]) <= p[axis].max(p[axis] + r[axis]) + 1e-9;
    }
    let t = cross(qp, s) / d;
    let u = cross(qp, r) / d;
    (-1e-9..=1.0 + 1e-9).contains(&t) && (-1e-9..=1.0 + 1e-9).contains(&u)
}

#[test]
fn lookfix_map_leaders_do_not_cross_or_pass_through_labels() {
    for n in [7, 12] {
        for arrangement in [0, 1, 2] {
            let f = look_fixture(n);
            for t in templates() {
                let mut p = look_plan(&f, t.id, "tabloid", "landscape");
                for (i, a) in p
                    .item_context
                    .as_mut()
                    .unwrap()
                    .areas
                    .iter_mut()
                    .enumerate()
                {
                    let x = if arrangement > 0 {
                        (i % 3) as f64 * 2200.0
                    } else {
                        ((i * 5) % 7) as f64 * 400.0
                    };
                    let y = if arrangement > 0 {
                        (i / 3) as f64 * if arrangement == 1 { 1200.0 } else { 0.1 }
                    } else {
                        i as f64 * 1000.0
                    };
                    a.stage_rect_um = Some([x, y, x + 1600.0, y + 800.0]);
                }
                let pg = page(&p, None, 1).unwrap();
                let leaders: Vec<_> = pg
                    .items
                    .iter()
                    .filter(|i| i.id.starts_with("map.leader."))
                    .collect();
                assert_eq!(leaders.len(), n * 2);
                for (j, a) in leaders.iter().enumerate() {
                    for b in &leaders[j + 1..] {
                        if a.id.trim_end_matches(".stem") == b.id.trim_end_matches(".stem") {
                            continue;
                        }
                        assert!(
                            !look_segments_cross(a, b),
                            "{:?}/{n}/{arrangement}: {} crosses {}",
                            t.id,
                            a.id,
                            b.id
                        );
                    }
                    for label in pg.items.iter().filter(|i| i.id.starts_with("map.label.")) {
                        for line in &label.lines {
                            let b = line_box(label, line);
                            // Segment/rectangle clipping, including almost horizontal leaders.
                            let mut enter = 0.0_f64;
                            let mut exit = 1.0_f64;
                            for (origin, delta, lo, hi) in
                                [(a.x, a.w, b[0], b[2]), (a.y, a.h, b[1], b[3])]
                            {
                                if delta.abs() < 1e-10 {
                                    if origin < lo || origin > hi {
                                        exit = -1.0;
                                    }
                                } else {
                                    let v = (lo - origin) / delta;
                                    let w = (hi - origin) / delta;
                                    enter = enter.max(v.min(w));
                                    exit = exit.min(v.max(w));
                                }
                            }
                            assert!(
                                enter > exit,
                                "{:?}/{n}/{arrangement}: {} enters {}",
                                t.id,
                                a.id,
                                label.id
                            );
                        }
                    }
                }
            }
        }
    }
}
