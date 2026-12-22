// Printed names use invented bright grains and names only.
fn named_spots(f: &Fixture, names: &[&str]) -> Vec<grainatlas_core::spots::Spot> {
    names
        .iter()
        .enumerate()
        .map(|(i, name)| {
            let g = &f.gs["a0"][i];
            let mut spot = grainatlas_core::spots::new_spot(
                "a0",
                &f.recs[0].sample,
                &f.gs["a0"],
                &[],
                &Default::default(),
                g.centroid_um[0],
                g.centroid_um[1],
                25.0,
                "",
            );
            spot.id = uuid::Uuid::from_u128(0xc0000000 + i as u128);
            spot.name = (*name).into();
            spot
        })
        .collect()
}
#[test]
fn short_names_require_visible_sample_heading_and_keep_sheet_local_duplicates_full() {
    let f = Fixture::new(1, 20, false);
    let names = [
        "Sample 1 row 3-28",
        "Sample 1 row 4-28",
        "Sample 1 row 3-29",
        "Sample 10 row 3-30",
        "Other row 3-31",
        "Sample 1",
    ];
    let spots = named_spots(&f, &names);
    let source = serde_json::to_vec(&spots).unwrap();
    assert_eq!(SheetParams::default().spot_names, SpotNames::Full);
    assert!(serde_json::from_value::<SheetParams>(json!({"spot_names":"invalid"})).is_err());
    for template in templates() {
        let mut plan = f.plan(template.id, "tabloid", "landscape");
        plan.print_spots = Some(spots.clone());
        prepare_spots(&mut plan, &f.areas(), &f.gs);
        assert_eq!(
            plan.item_context.as_ref().unwrap().spot_pages[0]
                .report
                .labels
                .iter()
                .map(|l| l.name.as_str())
                .collect::<Vec<_>>(),
            names
        );
        plan.params.spot_names = SpotNames::Short;
        prepare_spots(&mut plan, &f.areas(), &f.gs);
        let expected = [names[0], names[1], "29", names[3], names[4], names[5]];
        assert_eq!(
            plan.item_context.as_ref().unwrap().spot_pages[0]
                .report
                .labels
                .iter()
                .map(|l| l.name.as_str())
                .collect::<Vec<_>>(),
            expected,
            "{:?}",
            template.id
        );
        let encoded = serde_json::to_value(&plan).unwrap();
        assert_eq!(encoded["params"]["spot_names"], "short");
        let restored: SheetPlan = serde_json::from_value(encoded).unwrap();
        assert_eq!(
            page(&plan, None, 1).unwrap().svg,
            page(&restored, None, 1).unwrap().svg
        );
        let headings: BTreeMap<_, _> = page(&plan, None, 1)
            .unwrap()
            .items
            .iter()
            .filter(|it| it.id.starts_with("sample.") || it.id == "on.this.sheet.sample")
            .map(|it| (it.id.clone(), json!({"hidden":true})))
            .collect();
        plan.params.print_items = Some(json!({"version":1,"template":template.id,"all":headings}));
        prepare_spots(&mut plan, &f.areas(), &f.gs);
        assert_eq!(
            plan.item_context.as_ref().unwrap().spot_pages[0]
                .report
                .labels
                .iter()
                .map(|l| l.name.as_str())
                .collect::<Vec<_>>(),
            names,
            "hidden {:?}",
            template.id
        );
        assert_eq!(
            serde_json::to_vec(plan.print_spots.as_ref().unwrap()).unwrap(),
            source
        );
    }
}

#[test]
fn bright_grain_names_prefer_nearest_background_with_single_white_leaders() {
    use grainatlas_core::layout::{labels::Marker, pdf::pdf_from_svgs};
    let mut f = Fixture::new(1, 60, false);
    f.recs[0].sample = "SAMPLE-A".into();
    let names: Vec<_> = (1..=60).map(|n| format!("SAMPLE-A row 3-{n}")).collect();
    let spots = named_spots(&f, &names.iter().map(String::as_str).collect::<Vec<_>>());
    let mut pixels = vec![12u8; 1600 * 1100];
    for g in &f.gs["a0"] {
        for y in g.bbox_um[1] as usize..g.bbox_um[3] as usize {
            for x in g.bbox_um[0] as usize..g.bbox_um[2] as usize {
                pixels[y * 1600 + x] = if (x + y) % 16 < 3 { 225 } else { 255 };
            }
        }
    }
    let mut areas = f.areas();
    areas[0].img.h = 1100;
    areas[0].img.px = &pixels;
    let dir =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/bright-spot-names");
    std::fs::create_dir_all(&dir).unwrap();
    for mode in [SpotNames::Full, SpotNames::Short] {
        let mut plan = sheets::plan_sheets(
            &SheetParams {
                template: Some(TemplateId::Strip),
                um_per_mm: 4.5,
                grain_labels: false,
                spot_names: mode,
                ..Default::default()
            },
            &areas,
            &f.gs,
            &Ownership::default(),
            &SheetMeta {
                package: "Invented bright CL mount".into(),
                ..Default::default()
            },
        );
        plan.print_spots = Some(spots.clone());
        let start = std::time::Instant::now();
        prepare_spots(&mut plan, &areas, &f.gs);
        let elapsed = start.elapsed();
        let context = plan.item_context.as_ref().unwrap();
        assert!(context.spots_left_off.is_empty());
        let total: usize = context
            .spot_pages
            .iter()
            .map(|p| p.report.labels.len())
            .sum();
        assert_eq!(total, 60);
        assert_eq!(
            context.spot_pages.len(),
            1,
            "timing fixture must be 60 spots on one sheet"
        );
        eprintln!(
            "60 bright-grain {mode:?} names: {:.3} ms",
            elapsed.as_secs_f64() * 1000.0
        );
        if !cfg!(debug_assertions) {
            assert!(
                elapsed.as_millis() < if std::env::var_os("CI").is_some() { 200 } else { 50 },
                "60-spot native placement: {elapsed:?}"
            );
        }
        for p in &context.spot_pages {
            assert_eq!(p.report.counts.still_overlapping, 0);
            for (i, label) in p.report.labels.iter().enumerate() {
                for other in &p.report.labels[i + 1..] {
                    assert!(!overlap(label.box_mm, other.box_mm));
                }
                for strip in plan.strips.iter().filter(|s| s.sheet + 1 == p.sheet) {
                    for band in &strip.bands {
                        let tr = sheets::arrange::band_transform(
                            strip,
                            band,
                            sample_k_for_test(&plan, strip),
                        );
                        for grain in &f.gs[&strip.area] {
                            let a = sheets::arrange::point(
                                tr.mount_to_paper,
                                [grain.bbox_um[0], grain.bbox_um[1]],
                            );
                            let b = sheets::arrange::point(
                                tr.mount_to_paper,
                                [grain.bbox_um[2], grain.bbox_um[3]],
                            );
                            assert!(
                                !overlap(label.box_mm, [a[0], a[1], b[0], b[1]]),
                                "{} covers a bright grain",
                                label.name
                            );
                        }
                    }
                }
                let marker = p.markers.iter().find(|m| m.id == label.spot_id).unwrap();
                let Marker::Circle(c, r) = marker.shape else {
                    panic!("circle")
                };
                assert!(
                    ((label.leader[0][0] - c[0]).hypot(label.leader[0][1] - c[1]) - r).abs() < 1e-8
                );
                for marker in &p.markers {
                    let Marker::Circle(c, r) = marker.shape else {
                        panic!("circle")
                    };
                    let q = [
                        c[0].clamp(label.box_mm[0], label.box_mm[2]),
                        c[1].clamp(label.box_mm[1], label.box_mm[3]),
                    ];
                    assert!((q[0] - c[0]).hypot(q[1] - c[1]) >= r);
                }
            }
            let overlay = page(&plan, None, p.sheet).unwrap();
            let xml = roxmltree::Document::parse(&overlay.svg).unwrap();
            for leader in xml
                .descendants()
                .filter(|n| n.attribute("data-spot-leader").is_some())
            {
                let paths: Vec<_> = leader
                    .children()
                    .filter(|n| n.has_tag_name("path"))
                    .collect();
                assert_eq!(paths.len(), 2);
                assert_eq!(paths[0].attribute("stroke"), Some("#222222"));
                assert_eq!(paths[1].attribute("stroke"), Some("white"));
                assert_eq!(paths[0].attribute("d"), paths[1].attribute("d"));
                let label = p
                    .report
                    .labels
                    .iter()
                    .find(|l| Some(l.spot_id.as_str()) == leader.attribute("data-spot-leader"))
                    .unwrap();
                let coords: Vec<f64> = paths[0]
                    .attribute("d")
                    .unwrap()
                    .split(['M', 'L', ' '])
                    .filter(|s| !s.is_empty())
                    .map(|s| s.parse().unwrap())
                    .collect();
                assert_eq!(coords.len(), 4);
                assert!(
                    (coords[0] - label.leader[0][0]).hypot(coords[1] - label.leader[0][1]) < 1e-9
                );
                let end = label.leader.last().unwrap();
                assert!(((coords[2] - end[0]).hypot(coords[3] - end[1]) - 0.3).abs() < 1e-9);

                assert!(
                    paths[0]
                        .attribute("stroke-width")
                        .unwrap()
                        .parse::<f64>()
                        .unwrap()
                        > paths[1]
                            .attribute("stroke-width")
                            .unwrap()
                            .parse::<f64>()
                            .unwrap()
                );
            }
            let decorations: Vec<_> = xml
                .descendants()
                .filter_map(|n| n.attribute("data-annotation-box"))
                .map(|s| {
                    s.split_whitespace()
                        .map(|v| v.parse::<f64>().unwrap())
                        .collect::<Vec<_>>()
                })
                .collect();
            for label in &p.report.labels {
                for r in &decorations {
                    assert!(!overlap(label.box_mm, [r[0], r[1], r[2], r[3]]));
                }
            }
        }
        let rendered = sheets::render_plan(&plan, &areas, &f.gs, &Ownership::default());
        let stem = if mode == SpotNames::Full {
            "full"
        } else {
            "short"
        };
        std::fs::write(dir.join(format!("{stem}.svg")), &rendered.pages[0]).unwrap();
        let pdf = dir.join(format!("{stem}.pdf"));
        std::fs::write(&pdf, pdf_from_svgs(&[rendered.pages[0].clone()]).unwrap()).unwrap();
        let result = std::process::Command::new("pdftoppm")
            .args(["-r", "110", "-png", "-singlefile"])
            .arg(&pdf)
            .arg(dir.join(stem))
            .output()
            .unwrap();
        assert!(result.status.success());
    }
}

#[test]
fn unreachable_background_uses_readable_dark_halo_on_white_grain() {
    use grainatlas_core::layout::pdf::pdf_from_svgs;
    let mut f = Fixture::new(1, 1, false);
    f.recs[0].sample = "SAMPLE-A".into();
    let g = &mut f.gs.get_mut("a0").unwrap()[0];
    g.polygon_um = vec![[20.0, 20.0], [1500.0, 20.0], [1500.0, 780.0], [20.0, 780.0]];
    g.bbox_um = [20.0, 20.0, 1500.0, 780.0];
    g.centroid_um = [760.0, 400.0];
    g.eq_diameter_um = 1000.0;
    g.major_um = 1480.0;
    g.minor_um = 760.0;
    g.area_um2 = 1480.0 * 760.0;
    let spots = named_spots(&f, &["SAMPLE-A row 3-28"]);
    let pixels = vec![255u8; 1600 * 800];
    let mut areas = f.areas();
    areas[0].img.px = &pixels;
    let mut plan = sheets::plan_sheets(
        &SheetParams {
            template: Some(TemplateId::Strip),
            um_per_mm: 4.0,
            grain_labels: false,
            ..Default::default()
        },
        &areas,
        &f.gs,
        &Ownership::default(),
        &SheetMeta::default(),
    );
    plan.print_spots = Some(spots);
    prepare_spots(&mut plan, &areas, &f.gs);
    let label = &plan.item_context.as_ref().unwrap().spot_pages[0]
        .report
        .labels[0];
    let g = &f.gs["a0"][0];
    let s = &plan.strips[0];
    let tr = sheets::arrange::band_transform(s, &s.bands[0], sample_k_for_test(&plan, s));
    let corner = sheets::arrange::point(tr.mount_to_paper, [g.bbox_um[0], g.bbox_um[1]]);
    let opposite = sheets::arrange::point(tr.mount_to_paper, [g.bbox_um[2], g.bbox_um[3]]);
    assert!(overlap(
        label.box_mm,
        [corner[0], corner[1], opposite[0], opposite[1]]
    ));
    let result = sheets::render_plan(&plan, &areas, &f.gs, &Ownership::default());
    let xml = roxmltree::Document::parse(&result.pages[0]).unwrap();
    let node = xml
        .descendants()
        .find(|n| n.attribute("data-spot-label-box").is_some())
        .unwrap();
    assert_eq!(node.attribute("stroke-width"), Some("0.55"));
    assert_eq!(node.attribute("paint-order"), Some("stroke fill"));
    let dir =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/bright-spot-names");
    std::fs::create_dir_all(&dir).unwrap();
    let pdf = dir.join("fallback.pdf");
    std::fs::write(&pdf, pdf_from_svgs(&[result.pages[0].clone()]).unwrap()).unwrap();
    let rendered = std::process::Command::new("pdftoppm")
        .args(["-r", "110", "-png", "-singlefile"])
        .arg(pdf)
        .arg(dir.join("fallback"))
        .output()
        .unwrap();
    assert!(rendered.status.success());
}
