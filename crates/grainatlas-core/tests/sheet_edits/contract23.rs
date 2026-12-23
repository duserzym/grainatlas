//! Synthetic regression cases for CONTRACT-2 and CONTRACT-3.
use super::*;
use sheets::{UnplacedGrain, UnplacedReason};

fn stored(p: &SheetPlan, edits: Vec<StripEdit>) -> PrintEdits {
    PrintEdits {
        version: 3,
        params: p.params.clone(),
        um_per_mm: p.um_per_mm,
        edits,
        anchors: p
            .strips
            .iter()
            .map(|s| StripAnchor {
                key: s.key.clone(),
                grains: s
                    .bands
                    .iter()
                    .flat_map(|b| b.grains.iter().copied())
                    .collect(),
            })
            .collect(),
        base_plan: Some(Box::new(p.clone())),
    }
}
fn accounted(f: &Fixture, p: &SheetPlan) {
    let r = f.render(p);
    assert_eq!(
        r.audit,
        sheets::Audit {
            unplaced: p.unplaced.len(),
            ..Default::default()
        },
        "{:?}",
        r.problems
    );
    let mut owners = BTreeMap::new();
    for b in &r.registration.bands {
        for grain in &b.grains {
            *owners.entry((b.area.clone(), grain.id)).or_insert(0) += 1;
            let mount = f.gs[&b.area]
                .iter()
                .find(|g| g.id == grain.id)
                .unwrap()
                .centroid_um;
            let key = p
                .strips
                .iter()
                .find(|s| s.bands.iter().any(|v| v.grains.contains(&grain.id)) && s.area == b.area)
                .unwrap();
            let (paper, back) = if let Some(t) = &b.transform {
                let paper = sheets::arrange::point(t.mount_to_paper, mount);
                (paper, sheets::arrange::point(t.paper_to_mount, paper))
            } else {
                let k = sheets::sample_k(p, key);
                let paper = [
                    b.sheet_rect_mm[0] + (mount[0] - b.mosaic_rect_um[0]) / k,
                    b.sheet_rect_mm[1] + (mount[1] - b.mosaic_rect_um[1]) / k,
                ];
                (
                    paper,
                    [
                        b.mosaic_rect_um[0] + (paper[0] - b.sheet_rect_mm[0]) * k,
                        b.mosaic_rect_um[1] + (paper[1] - b.sheet_rect_mm[1]) * k,
                    ],
                )
            };
            assert!(
                paper[0] > b.sheet_rect_mm[0]
                    && paper[0] < b.sheet_rect_mm[2]
                    && paper[1] > b.sheet_rect_mm[1]
                    && paper[1] < b.sheet_rect_mm[3]
            );
            for d in 0..2 {
                assert!((mount[d] - back[d]).abs() < 1e-8);
            }
        }
    }
    for (area, ids) in &p.targets {
        for id in ids {
            let placed = owners.get(&(area.clone(), *id)).copied().unwrap_or(0);
            let unplaced = p
                .unplaced
                .iter()
                .filter(|g| g.area == *area && g.grain == *id)
                .count();
            let left = p
                .left_off
                .iter()
                .filter(|g| g.grain.area == *area && g.grain.id == *id)
                .count();
            assert_eq!(placed + unplaced + left, 1, "registered grain {id}");
        }
    }
    assert!(
        p.left_off
            .iter()
            .all(|g| ["cropped", "hidden"].contains(&g.reason.as_str()))
    );
}
fn pdf_count(pages: &[String]) -> usize {
    let pdf = grainatlas_core::layout::pdf::pdf_from_svgs(pages).unwrap();
    let data = String::from_utf8_lossy(&pdf);
    assert!(data.starts_with("%PDF-"));
    data.match_indices("/Type /Page")
        .filter(|(i, _)| data.as_bytes().get(i + 11) != Some(&b's'))
        .count()
}
fn new_grain(f: &mut Fixture, id: u128, x: f64) {
    let mut g = f.gs["A1"][0].clone();
    let dx = x - g.centroid_um[0];
    g.id = uuid::Uuid::from_u128(id);
    g.number = 100 + id as u32;
    g.centroid_um[0] += dx;
    g.bbox_um[0] += dx;
    g.bbox_um[2] += dx;
    for p in &mut g.polygon_um {
        p[0] += dx;
    }
    f.gs.get_mut("A1").unwrap().push(g);
}
// Interpret the uncompressed vector stream from the production PDF converter.
// This verifies physical PDF points, including its SVG-to-point CTM.
fn pdf_bar_length(path: roxmltree::Node<'_, '_>, paper: [f64; 2]) -> f64 {
    let transforms: Vec<_> = path
        .ancestors()
        .filter_map(|n| n.attribute("transform"))
        .collect();
    let transform = transforms.into_iter().rev().collect::<Vec<_>>().join(" ");
    let svg = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="{}mm" height="{}mm" viewBox="0 0 {} {}"><path d="{}" transform="{}" fill="none" stroke="black"/></svg>"#,
        paper[0],
        paper[1],
        paper[0],
        paper[1],
        path.attribute("d").unwrap(),
        transform
    );
    let tree = svg2pdf::usvg::Tree::from_str(&svg, &Default::default()).unwrap();
    let (chunk, _) = svg2pdf::to_chunk(
        &tree,
        svg2pdf::ConversionOptions {
            compress: false,
            ..Default::default()
        },
    )
    .unwrap();
    let text = String::from_utf8_lossy(chunk.as_bytes());
    // PdfBuilder::push scales the normalized XObject to these physical points.
    let points = |mm: f64| (mm * 72.0 / 25.4 * 100.0).round() / 100.0;
    let object = text
        .split_once("/Matrix")
        .unwrap()
        .1
        .split_once('[')
        .unwrap()
        .1
        .split_once(']')
        .unwrap()
        .0;
    let m: Vec<f64> = object
        .split_whitespace()
        .map(|n| n.parse().unwrap())
        .collect();
    let mut matrix = [
        points(paper[0]) * m[0],
        points(paper[1]) * m[1],
        points(paper[0]) * m[2],
        points(paper[1]) * m[3],
        points(paper[0]) * m[4],
        points(paper[1]) * m[5],
    ];
    let mut stack = vec![];
    let mut start = None;
    for stream in text.split("stream\n").skip(1) {
        let Some(data) = stream.split("endstream").next() else {
            continue;
        };
        for line in data.lines() {
            let tokens: Vec<_> = line.split_whitespace().collect();
            let nums: Vec<f64> = tokens.iter().filter_map(|t| t.parse().ok()).collect();
            match tokens.last().copied() {
                Some("q") => stack.push(matrix),
                Some("Q") => matrix = stack.pop().unwrap(),
                Some("cm") if nums.len() == 6 => {
                    let a = matrix;
                    let b = &nums;
                    matrix = [
                        a[0] * b[0] + a[2] * b[1],
                        a[1] * b[0] + a[3] * b[1],
                        a[0] * b[2] + a[2] * b[3],
                        a[1] * b[2] + a[3] * b[3],
                        a[0] * b[4] + a[2] * b[5] + a[4],
                        a[1] * b[4] + a[3] * b[5] + a[5],
                    ];
                }
                Some("m") if nums.len() == 2 => {
                    start = Some(sheets::arrange::point(matrix, [nums[0], nums[1]]))
                }
                Some("l") if nums.len() == 2 => {
                    if let Some(a) = start {
                        let b = sheets::arrange::point(matrix, [nums[0], nums[1]]);
                        return (b[0] - a[0]).hypot(b[1] - a[1]) * 25.4 / 72.0;
                    }
                }
                _ => {}
            }
        }
    }
    panic!("PDF scale bar has no vector segment: {text}");
}
#[test]
fn section_scale_bars_and_spot_circles_follow_their_actual_scale_and_reset() {
    let f = Fixture::new();
    let p = pieces(&f);
    let key = p.strips[0].key.clone();
    let ops = [StripEdit::ScaleSection {
        strips: vec![key.clone()],
        um_per_mm: Some(4.0),
    }];
    let r = f.apply(&p, &ops);
    assert!(r.dropped.is_empty(), "{:?}", r.dropped);
    accounted(&f, &r.plan);
    let output = f.render(&r.plan);
    assert!(output.pages[0].contains("Scales differ; see each scale bar"));
    let mut bars = 0;
    for svg in &output.pages {
        let doc = roxmltree::Document::parse(svg).unwrap();
        for piece in doc
            .descendants()
            .filter(|n| n.attribute("data-piece").is_some())
        {
            let s = r
                .plan
                .strips
                .iter()
                .find(|s| {
                    serde_json::to_string(&(&s.key.area, &s.key.grains_hash, s.key.split)).unwrap()
                        == piece.attribute("data-piece").unwrap()
                })
                .unwrap();
            let actual = sheets::sample_k(&r.plan, s) / s.transform.unwrap().scale;
            for g in piece
                .descendants()
                .filter(|n| n.attribute("stroke-linecap") == Some("butt"))
            {
                let label = g
                    .descendants()
                    .find(|n| n.has_tag_name("text"))
                    .unwrap()
                    .text()
                    .unwrap()
                    .trim_end_matches(" µm")
                    .parse::<f64>()
                    .unwrap();
                let node = g.children().find(|n| n.has_tag_name("path")).unwrap();
                let drawn = pdf_bar_length(node, p.paper_mm);
                assert!(
                    (drawn - label / actual).abs() < 0.003,
                    "PDF bar {drawn} mm; label {label}, scale {actual}"
                );
                let path = node.attribute("d").unwrap();
                let tokens: Vec<_> = path.split_whitespace().collect();
                let x0 = tokens[0].trim_start_matches('M').parse::<f64>().unwrap();
                let x1 = tokens[2].trim_start_matches('H').parse::<f64>().unwrap();
                let length = (x1 - x0).abs() * s.transform.unwrap().scale;
                assert!((length - label / actual).abs() < 0.002);
                bars += 1;
            }
            for circle in piece
                .descendants()
                .filter(|n| n.attribute("data-spot-um").is_some())
            {
                let diameter = circle
                    .attribute("data-spot-um")
                    .unwrap()
                    .parse::<f64>()
                    .unwrap();
                let radius = circle.attribute("r").unwrap().parse::<f64>().unwrap();
                assert!(
                    (radius * 2.0 * s.transform.unwrap().scale - diameter / actual).abs() < 1e-8
                );
            }
        }
        // Every section on this mixed sheet has its own spot key.
        assert_eq!(
            doc.descendants()
                .filter(|n| n.attribute("data-spot-um").is_some())
                .count(),
            2 * p.params.spot_sizes_um.len()
        );
    }
    assert!(bars > 0);
    assert_eq!(pdf_count(&output.pages), r.plan.sheet_bodies.len());
    let reset = f.apply(
        &p,
        &[
            ops[0].clone(),
            StripEdit::ScaleSection {
                strips: vec![key],
                um_per_mm: None,
            },
        ],
    );
    assert!(reset.dropped.is_empty());
    assert!(
        reset
            .plan
            .strips
            .iter()
            .all(|s| s.section_um_per_mm.is_none())
    );
    accounted(&f, &reset.plan);
}
#[test]
fn pages_create_by_index_remove_with_content_and_preserve_registration() {
    let f = Fixture::new();
    let p = pieces(&f);
    let key = p.strips[0].key.clone();
    let list = [
        StripEdit::Place {
            strip: key.clone(),
            sheet: p.sheet_bodies.len(),
            row: 0,
            index: 0,
        },
        StripEdit::RemoveSheet {
            sheet: 1,
            move_content: true,
        },
    ];
    let moved = f.apply(&p, &list[..1]);
    assert!(moved.dropped.is_empty());
    assert_eq!(moved.plan.sheet_bodies.len(), 2);
    accounted(&f, &moved.plan);
    let original = serde_json::to_vec(&f.gs).unwrap();
    let removed = f.apply(&p, &list);
    assert!(removed.dropped.is_empty(), "{:?}", removed.dropped);
    accounted(&f, &removed.plan);
    assert_eq!(removed.plan.sheet_bodies.len(), 1);
    let output = f.render(&removed.plan);
    assert_eq!(pdf_count(&output.pages), 1);
    assert_eq!(output.registration.sheet_bodies.len(), 1);
    // The combined branch uses the compact metadata footer on every planner.
    assert!(output.pages[0].contains("Page 1 / 1"));
    assert_eq!(serde_json::to_vec(&f.gs).unwrap(), original);
    let refused = f.apply(
        &p,
        &[StripEdit::RemoveSheet {
            sheet: 0,
            move_content: false,
        }],
    );
    assert_eq!(refused.plan, p);
}
#[test]
fn blank_pages_round_trip_export_and_locked_blank_survives_rerun() {
    let f = Fixture::new();
    let p = f.plan();
    let mut list = stored(&p, vec![StripEdit::AddSheet { at: 1 }]);
    let loaded: PrintEdits = serde_json::from_str(&serde_json::to_string(&list).unwrap()).unwrap();
    let r = replay(&p, &loaded, &f.areas(), &f.gs);
    assert_eq!(r.plan.sheet_bodies.len(), 2);
    assert_eq!(pdf_count(&f.render(&r.plan).pages), 2);
    list.edits.extend([
        StripEdit::Lock {
            target: LockTarget::Sheet { sheet: 1 },
            locked: true,
        },
        StripEdit::Rerun {},
    ]);
    let locked = replay(&p, &list, &f.areas(), &f.gs);
    assert!(locked.dropped.is_empty());
    assert_eq!(locked.plan.sheet_bodies.len(), 2);
    assert_eq!(locked.plan.locked_sheets, vec![1]);
    let unlocked = f.apply(&p, &[StripEdit::AddSheet { at: 1 }, StripEdit::Rerun {}]);
    assert_eq!(unlocked.plan.sheet_bodies.len(), 1);
    assert_eq!(replay(&p, &stored(&p, vec![]), &f.areas(), &f.gs).plan, p);
}
#[test]
fn hand_edited_and_locked_pages_are_identical_after_new_grains_and_rerun() {
    let mut f = Fixture::new();
    let p = f.plan();
    let key = p.strips[0].key.clone();
    for lock in [false, true] {
        let mut edits = vec![StripEdit::Move {
            strip: key.clone(),
            sheet: 0,
            origin_mm: Some([20.0, 90.0]),
        }];
        if lock {
            edits.push(StripEdit::Lock {
                target: LockTarget::Sheet { sheet: 0 },
                locked: true,
            });
        }
        let list = stored(&p, edits);
        let before = replay(&p, &list, &f.areas(), &f.gs);
        let mut later = f.gs.clone();
        new_grain(&mut f, 800 + u128::from(lock), 1450.0);
        let incoming = f.plan();
        let after = replay(&incoming, &list, &f.areas(), &f.gs);
        assert!(after.dropped.is_empty(), "{:?}", after.dropped);
        assert_eq!(after.plan.strips, before.plan.strips);
        assert_eq!(after.plan.sheet_bodies, before.plan.sheet_bodies);
        assert!(
            after
                .plan
                .unplaced
                .iter()
                .any(|g| g.grain == uuid::Uuid::from_u128(800 + u128::from(lock))
                    && g.reason == UnplacedReason::New)
        );
        accounted(&f, &after.plan);
        let mut rerun = list.clone();
        rerun.edits.push(StripEdit::Rerun {});
        let rerun = replay(&incoming, &rerun, &f.areas(), &f.gs);
        for strip in &before.plan.strips {
            assert_eq!(
                rerun.plan.strips.iter().find(|s| s.key == strip.key),
                Some(strip)
            );
        }
        accounted(&f, &rerun.plan);
        std::mem::swap(&mut f.gs, &mut later);
    }
}
#[test]
fn changed_outline_on_saved_locked_page_is_reported_without_crop_or_ownership_changes() {
    let mut f = Fixture::new();
    let p = f.plan();
    let key = p.strips[0].key.clone();
    let list = stored(
        &p,
        vec![
            StripEdit::Move {
                strip: key,
                sheet: 0,
                origin_mm: Some([20.0, 90.0]),
            },
            StripEdit::Lock {
                target: LockTarget::Sheet { sheet: 0 },
                locked: true,
            },
        ],
    );
    let before = replay(&p, &list, &f.areas(), &f.gs);
    let g = &mut f.gs.get_mut("A1").unwrap()[0];
    g.bbox_um[1] = 0.0;
    g.polygon_um[0][1] = 0.0;
    let incoming = f.plan();
    let after = replay(&incoming, &list, &f.areas(), &f.gs);
    assert_eq!(after.plan.strips, before.plan.strips);
    assert_eq!(after.plan.sheet_bodies, before.plan.sheet_bodies);
    assert!(
        after
            .problems
            .iter()
            .any(|p| p.kind == ProblemKind::GrainCut)
    );
    assert!(after.plan.left_off.is_empty());
}
#[test]
fn unplace_is_non_destructive_warns_without_blocking_and_move_places_again() {
    let f = Fixture::new();
    let p = f.plan();
    let id = f.gs["A1"][0].id;
    let source = serde_json::to_vec(&f.gs).unwrap();
    let remove = StripEdit::UnplaceGrains {
        area: "A1".into(),
        grains: vec![id, id],
    };
    let r = f.apply(&p, std::slice::from_ref(&remove));
    assert!(r.dropped.is_empty());
    assert_eq!(
        r.plan.unplaced,
        vec![UnplacedGrain {
            area: "A1".into(),
            grain: id,
            reason: UnplacedReason::Removed
        }]
    );
    accounted(&f, &r.plan);
    let output = f.render(&r.plan);
    assert_eq!(output.audit.cut, 0);
    assert_eq!(output.audit.unplaced, 1);
    assert!(output.pages[0].contains("1 grains not placed"));
    assert_eq!(pdf_count(&output.pages), 1);
    let keep = f.apply(&p, &[remove.clone(), StripEdit::Rerun {}]);
    assert_eq!(keep.plan.unplaced.len(), 1);
    accounted(&f, &keep.plan);
    let place = f.apply(
        &p,
        &[
            remove,
            StripEdit::MoveGrains {
                area: "A1".into(),
                grains: vec![id],
                to: GrainDestination::Sheet {
                    sheet: 1,
                    origin_mm: None,
                },
            },
        ],
    );
    assert!(place.dropped.is_empty(), "{:?}", place.dropped);
    assert!(place.plan.unplaced.is_empty());
    accounted(&f, &place.plan);
    assert_eq!(serde_json::to_vec(&f.gs).unwrap(), source);
}
#[test]
fn every_new_action_has_exact_prefix_undo_and_empty_reset() {
    let f = Fixture::new();
    let p = pieces(&f);
    let id = f.gs["A1"][0].id;
    let edits = vec![
        StripEdit::ScaleSection {
            strips: vec![p.strips[0].key.clone()],
            um_per_mm: Some(6.3),
        },
        StripEdit::AddSheet { at: 1 },
        StripEdit::UnplaceGrains {
            area: "A1".into(),
            grains: vec![id],
        },
        StripEdit::MoveGrains {
            area: "A1".into(),
            grains: vec![id],
            to: GrainDestination::Sheet {
                sheet: 1,
                origin_mm: None,
            },
        },
        StripEdit::RemoveSheet {
            sheet: 1,
            move_content: true,
        },
    ];
    for n in 0..=edits.len() {
        let full = stored(&p, edits.clone());
        let mut undone = full;
        undone.edits.truncate(n);
        let expected = replay(&p, &stored(&p, edits[..n].to_vec()), &f.areas(), &f.gs);
        assert_eq!(replay(&p, &undone, &f.areas(), &f.gs), expected);
    }
    assert_eq!(f.apply(&p, &[]).plan, p);
}
#[test]
fn random_sequences_account_for_every_registered_grain_and_keep_spot_coordinates() {
    let f = Fixture::new();
    let p = pieces(&f);
    let original = serde_json::to_vec(&f.gs).unwrap();
    let mut edits = vec![];
    let mut seed = 4729u64;
    for _ in 0..60 {
        let current = f.apply(&p, &edits);
        accounted(&f, &current.plan);
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
        let visible: Vec<_> = current
            .plan
            .strips
            .iter()
            .filter(|s| !s.hidden && !s.locked && !current.plan.locked_sheets.contains(&s.sheet))
            .collect();
        let op = match seed % 7 {
            0 if !visible.is_empty() => StripEdit::ScaleSection {
                strips: vec![visible[seed as usize % visible.len()].key.clone()],
                um_per_mm: Some(if seed & 8 == 0 { 16.0 } else { 8.0 }),
            },
            1 if !visible.is_empty() => StripEdit::UnplaceGrains {
                area: "A1".into(),
                grains: vec![visible[seed as usize % visible.len()].bands[0].grains[0]],
            },
            2 if !current.plan.unplaced.is_empty() => StripEdit::MoveGrains {
                area: "A1".into(),
                grains: vec![current.plan.unplaced[0].grain],
                to: GrainDestination::Sheet {
                    sheet: current.plan.sheet_bodies.len(),
                    origin_mm: None,
                },
            },
            3 => StripEdit::AddSheet {
                at: current.plan.sheet_bodies.len(),
            },
            4 if current.plan.sheet_bodies.len() > 1 => StripEdit::RemoveSheet {
                sheet: current.plan.sheet_bodies.len() - 1,
                move_content: true,
            },
            5 if !visible.is_empty() => StripEdit::Place {
                strip: visible[0].key.clone(),
                sheet: current.plan.sheet_bodies.len(),
                row: 0,
                index: 0,
            },
            _ => StripEdit::Rerun {},
        };
        edits.push(op);
        let result = f.apply(&p, &edits);
        assert!(result.dropped.is_empty(), "{:?}", result.dropped);
        accounted(&f, &result.plan);
    }
    assert_eq!(serde_json::to_vec(&f.gs).unwrap(), original);
}

#[test]
fn later_grains_use_only_free_untouched_pages_and_protected_nearby_crops_stay_exact() {
    let mut f = Fixture::new();
    let p = f.plan();
    let p = f.apply(&p, &[StripEdit::AddSheet { at: 1 }]).plan;
    let list = stored(
        &p,
        vec![
            StripEdit::Move {
                strip: p.strips[0].key.clone(),
                sheet: 0,
                origin_mm: Some([20.0, 90.0]),
            },
            StripEdit::Lock {
                target: LockTarget::Sheet { sheet: 0 },
                locked: true,
            },
        ],
    );
    let before = replay(&p, &list, &f.areas(), &f.gs);
    // Inside the old crop, but no saved owner: must never join the locked band.
    new_grain(&mut f, 901, 170.0);
    let later = f.plan();
    let result = replay(&later, &list, &f.areas(), &f.gs);
    assert!(result.dropped.is_empty());
    assert_eq!(
        result.plan.strips.iter().find(|s| s.sheet == 0),
        before.plan.strips.iter().find(|s| s.sheet == 0)
    );
    assert!(result.plan.unplaced.is_empty());
    assert!(result.plan.strips.iter().any(|s| {
        s.sheet == 1
            && s.bands
                .iter()
                .any(|b| b.grains.contains(&uuid::Uuid::from_u128(901)))
    }));
    accounted(&f, &result.plan);
    let mut no_room = list;
    no_room.edits.push(StripEdit::Lock {
        target: LockTarget::Sheet { sheet: 1 },
        locked: true,
    });
    let result = replay(&later, &no_room, &f.areas(), &f.gs);
    assert_eq!(result.plan.unplaced.len(), 1);
    accounted(&f, &result.plan);
}
#[test]
fn section_scale_validates_atomically_and_null_tracks_later_shared_sample_scale() {
    let f = Fixture::new();
    let p = pieces(&f);
    let keys: Vec<_> = p.strips.iter().map(|s| s.key.clone()).collect();
    for value in [0.0, -1.0, f64::INFINITY, f64::NAN] {
        let result = f.apply(
            &p,
            &[StripEdit::ScaleSection {
                strips: keys.clone(),
                um_per_mm: Some(value),
            }],
        );
        assert_eq!(result.applied, 0);
        assert_eq!(result.plan, p);
    }
    let ops = [
        StripEdit::ScaleSection {
            strips: keys.clone(),
            um_per_mm: Some(12.5),
        },
        StripEdit::ScaleSample {
            sample: p.strips[0].sample.clone(),
            um_per_mm: Some(16.0),
        },
        StripEdit::ScaleSection {
            strips: keys,
            um_per_mm: None,
        },
    ];
    let own = f.apply(&p, &ops[..2]);
    assert!(own.dropped.is_empty());
    for s in &own.plan.strips {
        assert!((sheets::sample_k(&own.plan, s) / s.transform.unwrap().scale - 12.5).abs() < 1e-8);
    }
    let reset = f.apply(&p, &ops);
    assert!(reset.dropped.is_empty());
    for s in &reset.plan.strips {
        assert!(s.section_um_per_mm.is_none());
        assert_eq!(sheets::sample_k(&reset.plan, s), 16.0);
    }
    accounted(&f, &reset.plan);
    let locked = f.apply(
        &p,
        &[StripEdit::Lock {
            target: LockTarget::Strips {
                strips: vec![p.strips[0].key.clone()],
            },
            locked: true,
        }],
    );
    for edit in [
        ops[0].clone(),
        StripEdit::UnplaceGrains {
            area: p.strips[0].area.clone(),
            grains: vec![p.strips[0].bands[0].grains[0]],
        },
    ] {
        let result = f.apply(&locked.plan, &[edit]);
        assert_eq!(result.applied, 0);
        assert_eq!(result.plan, locked.plan);
    }
}
#[test]
fn remove_content_skips_locked_previous_page_and_handles_only_populated_page() {
    let f = Fixture::new();
    let p = pieces(&f);
    let edits = [
        StripEdit::Place {
            strip: p.strips[0].key.clone(),
            sheet: 1,
            row: 0,
            index: 0,
        },
        StripEdit::Lock {
            target: LockTarget::Sheet { sheet: 0 },
            locked: true,
        },
        StripEdit::RemoveSheet {
            sheet: 1,
            move_content: true,
        },
    ];
    let before = f.apply(&p, &edits[..2]);
    let result = f.apply(&p, &edits);
    assert!(result.dropped.is_empty());
    assert_eq!(
        result.plan.strips.iter().find(|s| s.sheet == 0),
        before.plan.strips.iter().find(|s| s.sheet == 0)
    );
    accounted(&f, &result.plan);
    let result = f.apply(
        &p,
        &[StripEdit::RemoveSheet {
            sheet: 0,
            move_content: true,
        }],
    );
    assert!(result.dropped.is_empty());
    accounted(&f, &result.plan);
    assert_eq!(
        pdf_count(&f.render(&result.plan).pages),
        result.plan.sheet_bodies.len()
    );
}
#[test]
fn sheet_count_targets_create_pages_and_legacy_remove_without_content_flag_stays_refused() {
    let f = Fixture::new();
    let p = f.plan();
    let key = p.strips[0].key.clone();
    for edit in [
        StripEdit::Move {
            strip: key.clone(),
            sheet: 1,
            origin_mm: None,
        },
        StripEdit::Lock {
            target: LockTarget::Sheet { sheet: 1 },
            locked: true,
        },
        StripEdit::MoveSheet { from: 0, to: 1 },
        StripEdit::Transform {
            pieces: vec![sheets::arrange::PiecePlacement {
                strip: key.clone(),
                sheet: 1,
                origin_mm: [20.0, 90.0],
                scale: 1.0,
                rotation_deg: 0.0,
            }],
        },
    ] {
        let result = f.apply(&p, &[edit]);
        assert!(result.dropped.is_empty(), "{:?}", result.dropped);
        assert_eq!(result.plan.sheet_bodies.len(), 2);
        accounted(&f, &result.plan);
    }
    let old:PrintEdits=serde_json::from_value(json!({"params":p.params,"um_per_mm":p.um_per_mm,"edits":[{"op":"remove_sheet","sheet":1}]})).unwrap();
    let refused = replay(&p, &old, &f.areas(), &f.gs);
    assert_eq!(refused.applied, 0);
    assert_eq!(refused.plan, p);
}

#[test]
fn emitted_baseline_replays_surviving_owners_after_registration_changes() {
    let mut f = Fixture::new();
    let p = f.plan();
    let ids: Vec<_> = f.gs["A1"].iter().map(|g| g.id).collect();
    let ops = vec![
        StripEdit::ScaleSection {
            strips: vec![p.strips[0].key.clone()],
            um_per_mm: Some(12.5),
        },
        StripEdit::UnplaceGrains {
            area: "A1".into(),
            grains: vec![ids[0]],
        },
        StripEdit::Lock {
            target: LockTarget::Sheet { sheet: 0 },
            locked: true,
        },
    ];
    let initial = f.apply(&p, &ops);
    assert!(initial.dropped.is_empty());
    let mut list = stored(&p, ops);
    list.base_plan = initial.plan.edit_base.clone();
    assert!(list.base_plan.is_some());
    let list: PrintEdits = serde_json::from_str(&serde_json::to_string(&list).unwrap()).unwrap();
    f.gs.get_mut("A1").unwrap().retain(|g| g.id != ids[7]);
    new_grain(&mut f, 902, 1450.0);
    let incoming = f.plan();
    let replayed = replay(&incoming, &list, &f.areas(), &f.gs);
    assert!(replayed.dropped.is_empty());
    accounted(&f, &replayed.plan);
    assert_eq!(
        replayed.plan.strips[0].origin_mm,
        initial.plan.strips[0].origin_mm
    );
    assert_eq!(
        replayed.plan.strips[0].bands[0].mosaic_rect_um,
        initial.plan.strips[0].bands[0].mosaic_rect_um
    );
    assert!(
        replayed
            .plan
            .unplaced
            .iter()
            .any(|g| g.grain == ids[0] && g.reason == UnplacedReason::Removed)
    );
    assert!(
        replayed
            .plan
            .unplaced
            .iter()
            .any(|g| g.grain == uuid::Uuid::from_u128(902) && g.reason == UnplacedReason::New)
    );
    assert!(!replayed.plan.targets["A1"].contains(&ids[7]));
}

#[test]
fn rerun_removes_unlocked_blanks_before_a_protected_page_without_reflow() {
    let f = Fixture::new();
    let p = f.plan();
    for lock in [false, true] {
        let mut ops = vec![StripEdit::Place {
            strip: p.strips[0].key.clone(),
            sheet: 1,
            row: 0,
            index: 0,
        }];
        if lock {
            ops.push(StripEdit::Lock {
                target: LockTarget::Sheet { sheet: 1 },
                locked: true,
            });
        }
        let before = f.apply(&p, &ops);
        ops.push(StripEdit::Rerun {});
        let result = f.apply(&p, &ops);
        assert!(result.dropped.is_empty(), "{:?}", result.dropped);
        assert_eq!(result.plan.sheet_bodies.len(), 1);
        let mut expected = before.plan.strips.clone();
        for s in &mut expected {
            s.sheet = 0;
        }
        assert_eq!(result.plan.strips, expected);
        assert_eq!(
            result.plan.sheet_bodies[0].body_rect_mm,
            before.plan.sheet_bodies[1].body_rect_mm
        );
        accounted(&f, &result.plan);
        if lock {
            assert_eq!(result.plan.locked_sheets, vec![0]);
        }
    }
}
