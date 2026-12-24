//! Invented small geometry isolates per-page header growth and rigid neighbours.
use super::*;

fn setup() -> (Fixture, SheetPlan) {
    let mut f = Fixture::new();
    f.params.context_um = 1.0;
    f.params.min_group = 0;
    let mut p = f.plan();
    assert_eq!(p.strips.len(), 8);
    p.params.planner_version = 3;
    p.params.template = None;
    p.params.header = "compact".into();
    p.params.item_details_empty = Some(true);
    p.params.landscape = true;
    p.paper_mm = [431.8, 279.4];
    p.lines = None;
    for (i, s) in p.strips.iter_mut().enumerate() {
        s.sheet = if i == 2 {
            1
        } else if i > 2 {
            i - 1
        } else {
            i
        };
        s.sample = if i == 0 {
            "moving".into()
        } else {
            format!("sample-{}", s.sheet)
        };
        s.origin_mm = [if i == 2 { 90.0 } else { 20.0 }, 30.0];
    }
    p.sheet_bodies = (0..7).map(|i| header_body(&p, i, 1)).collect();
    for s in &mut p.strips {
        s.origin_mm[1] = p.sheet_bodies[s.sheet].body_rect_mm[1];
    }
    p.cut_stats.header_mm = [p.sheet_bodies[0].header_mm; 2];
    (f, p)
}
fn header_body(p: &SheetPlan, sheet: usize, samples: usize) -> SheetBody {
    let m = p.params.margin_mm;
    let header = 5.0 * samples.max(1) as f64;
    SheetBody {
        sheet: sheet + 1,
        header_mm: header,
        body_rect_mm: [
            m,
            m + header + 1.0,
            p.paper_mm[0] - m,
            p.paper_mm[1] - m - 8.0,
        ],
    }
}
fn apply(f: &Fixture, p: &SheetPlan, edits: Vec<StripEdit>) -> EditedPlan {
    replay(
        p,
        &PrintEdits {
            version: 3,
            params: p.params.clone(),
            um_per_mm: p.um_per_mm,
            edits,
            anchors: vec![],
            base_plan: Some(Box::new(p.clone())),
        },
        &f.areas(),
        &f.gs,
    )
}
fn move_to(p: &SheetPlan, index: usize, sheet: usize, origin: [f64; 2]) -> StripEdit {
    StripEdit::TransformPage {
        pieces: vec![arrange::PiecePlacement {
            strip: p.strips[index].key.clone(),
            sheet,
            origin_mm: origin,
            scale: 0.5,
            rotation_deg: 0.0,
        }],
    }
}
fn page_bytes(p: &SheetPlan, sheet: usize) -> Vec<u8> {
    serde_json::to_vec(&(
        &p.sheet_bodies[sheet],
        p.strips
            .iter()
            .filter(|s| s.sheet == sheet)
            .collect::<Vec<_>>(),
    ))
    .unwrap()
}

// These saved, unmarked moves intentionally retain their historical geometry.
fn historical_defects(p: &SheetPlan) -> Vec<StripEdit> {
    vec![
        StripEdit::Move {
            strip: p.strips[2].key.clone(),
            sheet: 1,
            origin_mm: Some(p.strips[1].origin_mm),
        },
        StripEdit::Move {
            strip: p.strips[0].key.clone(),
            sheet: 0,
            origin_mm: Some([600.0, 40.0]),
        },
    ]
}

#[test]
fn historical_defects_on_other_pages_never_block_page_local_edits() {
    let (f, p) = setup();
    let mut prefix = historical_defects(&p);
    // Keep first-free Auto-arrange on page C. The unrelated protected pieces
    // must also survive reference synchronization without blocking that edit.
    for sheet in [0, 1] {
        prefix.push(StripEdit::Lock {
            target: LockTarget::Sheet { sheet },
            locked: true,
        });
    }
    let before = apply(&f, &p, prefix.clone());
    assert!(before.dropped.is_empty(), "{:?}", before.dropped);
    assert!(
        before
            .problems
            .iter()
            .any(|p| p.kind == ProblemKind::Overlap)
    );
    assert!(
        before
            .problems
            .iter()
            .any(|p| p.kind == ProblemKind::OutsideBody)
    );
    for (name, scale, rotation_deg) in [
        ("drag", 1.0, 0.0),
        ("scale", 0.5, 0.0),
        ("rotate", 0.5, 90.0),
        ("auto", 1.0, 0.0),
    ] {
        let mut edits = prefix.clone();
        edits.push(if name == "auto" {
            StripEdit::AutoArrangePage {
                strips: vec![p.strips[3].key.clone()],
            }
        } else {
            StripEdit::TransformPage {
                pieces: vec![arrange::PiecePlacement {
                    strip: p.strips[3].key.clone(),
                    sheet: 2,
                    origin_mm: [30.0, 40.0],
                    scale,
                    rotation_deg,
                }],
            }
        });
        let result = apply(&f, &p, edits);
        assert!(result.dropped.is_empty(), "{name}: {:?}", result.dropped);
        assert_eq!(result.applied, prefix.len() + 1, "{name}");
        assert_eq!(result.plan.strips[3].sheet, 2, "{name}: page C");
        for sheet in [0, 1] {
            assert_eq!(
                page_bytes(&result.plan, sheet),
                page_bytes(&before.plan, sheet),
                "{name}: untouched page {sheet}"
            );
        }
    }
}

#[test]
fn historical_same_page_overlap_allows_clear_drop_but_refuses_new_collision() {
    let (f, mut p) = setup();
    p.strips[3].sample = p.strips[1].sample.clone();
    let mut prefix = historical_defects(&p);
    prefix.truncate(1); // Isolate an untouched overlap on the destination page.
    let before = apply(&f, &p, prefix.clone());
    assert!(before.dropped.is_empty(), "{:?}", before.dropped);
    prefix.push(move_to(&p, 3, 1, [200.0, 100.0]));
    let clear = apply(&f, &p, prefix.clone());
    assert!(clear.dropped.is_empty(), "{:?}", clear.dropped);
    for i in [0, 1, 2] {
        assert_eq!(clear.plan.strips[i], before.plan.strips[i]);
    }
    prefix.push(move_to(&clear.plan, 3, 1, clear.plan.strips[1].origin_mm));
    let collision = apply(&f, &p, prefix);
    assert_eq!(collision.dropped.len(), 1);
    assert!(collision.dropped[0].reason.contains("overlapping pieces"));
    assert_eq!(collision.plan, clear.plan, "collision refuses atomically");
}

#[test]
fn unchanged_selected_piece_does_not_introduce_a_historical_overlap() {
    let (f, p) = setup();
    let mut prefix = historical_defects(&p);
    prefix.truncate(1);
    let before = apply(&f, &p, prefix.clone());
    assert!(before.dropped.is_empty());
    let s = &before.plan.strips[2];
    prefix.push(StripEdit::TransformPage {
        pieces: vec![arrange::PiecePlacement {
            strip: s.key.clone(),
            sheet: s.sheet,
            origin_mm: s.origin_mm,
            scale: 1.0,
            rotation_deg: 0.0,
        }],
    });
    let result = apply(&f, &p, prefix);
    assert!(result.dropped.is_empty(), "{:?}", result.dropped);
    assert_eq!(page_bytes(&result.plan, 1), page_bytes(&before.plan, 1));
}

#[test]
fn protected_reference_geometry_on_an_unrelated_page_never_blocks_a_drop() {
    let (f, mut p) = setup();
    // Synchronizing sections would clear this saved reference row. Restoring
    // the unrelated page must happen before checking its protected pieces.
    p.strips[4].section_references = true;
    p.strips[4].locked = true;
    let result = apply(&f, &p, vec![move_to(&p, 0, 0, [30.0, 40.0])]);
    assert!(result.dropped.is_empty(), "{:?}", result.dropped);
    assert_eq!(page_bytes(&result.plan, 3), page_bytes(&p, 3));
}

#[test]
fn changed_body_still_validates_untouched_piece_containment() {
    let (f, mut p) = setup();
    p.strips[1].origin_mm = [600.0, 60.0];
    p.strips[2].origin_mm[1] = 60.0;
    let result = apply(&f, &p, vec![move_to(&p, 0, 1, [150.0, 100.0])]);
    assert_eq!(result.plan, p, "body change refuses atomically");
    assert_eq!(result.dropped.len(), 1);
    assert_eq!(
        result.dropped[0].reason,
        "Page 2 has a piece outside its body. Make it smaller or move it inside the page."
    );
}

#[test]
fn destination_header_shifts_automatic_neighbours_by_smallest_common_amount_only() {
    let (f, p) = setup();
    let drop = [150.0, 100.0];
    let r = apply(&f, &p, vec![move_to(&p, 0, 1, drop)]);
    assert!(r.dropped.is_empty(), "{:?}", r.dropped);
    assert_eq!(r.plan.strips[0].origin_mm, drop);
    let delta = r.plan.sheet_bodies[1].body_rect_mm[1] - p.sheet_bodies[1].body_rect_mm[1];
    assert_eq!(delta, 5.0);
    for i in [1, 2] {
        let mut expected = p.strips[i].clone();
        expected.origin_mm[1] += delta;
        assert_eq!(r.plan.strips[i], expected, "rigid automatic neighbour {i}");
    }
    for sheet in 2..7 {
        assert_eq!(page_bytes(&r.plan, sheet), page_bytes(&p, sheet));
    }
    assert!(r.problems.is_empty(), "{:?}", r.problems);
}

#[test]
fn header_growth_refuses_locked_hand_placed_and_full_neighbours_atomically() {
    for kind in ["locked", "locked page", "full"] {
        let (f, mut p) = setup();
        match kind {
            "locked" => p.strips[1].locked = true,
            "locked page" => p.locked_sheets.push(1),
            "transformed" => p.strips[1].transform = Some(Default::default()),
            "edited" => p.edited_sheets.push(1),
            "full" => {
                p.strips[2].origin_mm[1] =
                    p.sheet_bodies[1].body_rect_mm[3] - p.strips[2].size_mm[1];
            }
            _ => unreachable!(),
        }
        let r = apply(&f, &p, vec![move_to(&p, 0, 1, [150.0, 100.0])]);
        assert_eq!(r.dropped.len(), 1, "{kind}");
        assert_eq!(
            serde_json::to_vec(&r.plan).unwrap(),
            serde_json::to_vec(&p).unwrap(),
            "{kind}: atomic refusal"
        );
        assert_eq!(
            r.dropped[0].reason,
            if kind == "locked page" {
                "Page 2 has a locked piece or page. Unlock it before arranging these pieces."
            } else {
                "Page 2 has no room for the taller header. Make a piece smaller or move one to another page."
            },
            "{kind}"
        );
    }
}

#[test]
fn multi_selection_and_page_moves_keep_rigid_gaps_and_drop_coordinates() {
    let (f, p) = setup();
    let pieces = [0, 3]
        .into_iter()
        .enumerate()
        .map(|(n, i)| arrange::PiecePlacement {
            strip: p.strips[i].key.clone(),
            sheet: 1,
            origin_mm: [150.0 + n as f64 * 40.0, 100.0],
            scale: 0.5,
            rotation_deg: 90.0,
        })
        .collect::<Vec<_>>();
    let r = apply(
        &f,
        &p,
        vec![StripEdit::TransformPage {
            pieces: pieces.clone(),
        }],
    );
    assert!(r.dropped.is_empty(), "{:?}", r.dropped);
    for piece in pieces {
        assert_eq!(
            r.plan
                .strips
                .iter()
                .find(|s| s.key == piece.strip)
                .unwrap()
                .origin_mm,
            piece.origin_mm
        );
    }
    for sheet in 3..7 {
        assert_eq!(page_bytes(&r.plan, sheet), page_bytes(&p, sheet));
    }
    assert!(r.problems.is_empty(), "{:?}", r.problems);
}

#[test]
fn auto_arrange_reserves_fixed_pieces_and_their_actual_page_headers() {
    let (f, mut p) = setup();
    p.strips[4].locked = true;
    p.strips[5].transform = Some(Default::default());
    p.edited_sheets.push(p.strips[5].sheet);
    let r = apply(
        &f,
        &p,
        vec![StripEdit::AutoArrangePage {
            strips: vec![p.strips[0].key.clone()],
        }],
    );
    assert!(r.dropped.is_empty(), "{:?}", r.dropped);
    assert!(r.problems.is_empty(), "{:?}", r.problems);
    assert_eq!(r.plan.strips[4], p.strips[4]);
    assert_eq!(r.plan.strips[5], p.strips[5]);
    for sheet in 2..7 {
        assert_eq!(page_bytes(&r.plan, sheet), page_bytes(&p, sheet));
    }
}

#[test]
fn untouched_taller_compact_page_never_blocks_any_first_piece_transform() {
    let (f, mut p) = setup();
    p.params.template = None;
    p.params.planner_version = 2;
    p.params.header = "compact".into();
    for (sheet, body) in p.sheet_bodies.iter_mut().enumerate() {
        body.header_mm = if sheet == 6 { 10.0 } else { 5.0 };
        body.body_rect_mm[1] = p.params.margin_mm + body.header_mm + 1.0;
    }
    for s in &mut p.strips {
        s.origin_mm[1] = p.sheet_bodies[s.sheet].body_rect_mm[1];
    }
    p.cut_stats.header_mm = [10.0; 2];
    for (name, scale, rotation, dx, dy) in [
        ("drag", 1.0, 0.0, 1.0, 1.0),
        ("corner", 0.9, 0.0, 0.0, 0.0),
        ("X", 1.0, 0.0, 1.0, 0.0),
        ("Y", 1.0, 0.0, 0.0, 1.0),
        ("W", 0.8, 0.0, 0.0, 0.0),
        ("H", 0.7, 0.0, 0.0, 0.0),
        ("scale", 0.5, 0.0, 0.0, 0.0),
        ("rotation", 0.5, 5.0, 0.0, 0.0),
        ("Fit width", 1.0, 0.0, 0.0, 0.0),
        ("Reset size", 1.0, 0.0, 0.0, 0.0),
        ("rotate 90", 1.0, 90.0, 0.0, 0.0),
    ] {
        let origin = p.strips[0].origin_mm;
        let r = apply(
            &f,
            &p,
            vec![StripEdit::TransformPage {
                pieces: vec![arrange::PiecePlacement {
                    strip: p.strips[0].key.clone(),
                    sheet: 0,
                    origin_mm: [origin[0] + dx, origin[1] + dy],
                    scale,
                    rotation_deg: rotation,
                }],
            }],
        );
        assert!(r.dropped.is_empty(), "{name}: {:?}", r.dropped);
        for sheet in 1..7 {
            assert_eq!(
                page_bytes(&r.plan, sheet),
                page_bytes(&p, sheet),
                "{name}: untouched page {}",
                sheet + 1
            );
        }
    }
}

#[test]
fn second_edit_yields_untouched_neighbours_but_not_a_manually_placed_piece() {
    let (f, p) = setup();
    let first = move_to(&p, 0, 1, [150.0, 100.0]);
    let one = apply(&f, &p, vec![first.clone()]);
    assert!(one.dropped.is_empty());
    let second = move_to(&one.plan, 3, 1, [220.0, 100.0]);
    let two = apply(&f, &p, vec![first.clone(), second]);
    assert!(two.dropped.is_empty(), "{:?}", two.dropped);
    assert_eq!(
        two.plan.strips[0], one.plan.strips[0],
        "hand placed selected piece stays put"
    );
    for i in [1, 2] {
        assert_eq!(
            two.plan.strips[i].origin_mm[1],
            one.plan.strips[i].origin_mm[1] + 5.0
        );
    }
    // A hand placement on the old body edge cannot yield to another sample row.
    let fixed = move_to(&p, 1, 1, p.strips[1].origin_mm);
    let fixed_plan = apply(&f, &p, vec![fixed.clone()]);
    assert!(fixed_plan.dropped.is_empty());
    let refused = apply(&f, &p, vec![fixed, first]);
    assert_eq!(refused.dropped.len(), 1);
    assert_eq!(refused.plan, fixed_plan.plan);
    assert_eq!(
        refused.dropped[0].reason,
        "Page 2 has no room for the taller header. Make a piece smaller or move one to another page."
    );
}

#[test]
fn shrinking_header_never_pulls_neighbours_up_and_drop_clamps_to_the_new_body() {
    let (f, mut p) = setup();
    p.strips[2].sample = "another sample".into();
    p.sheet_bodies[1] = header_body(&p, 1, 2);
    for i in [1, 2] {
        p.strips[i].origin_mm[1] = p.sheet_bodies[1].body_rect_mm[1] + 10.0;
    }
    p.sheet_bodies.push(header_body(&p, 7, 0));
    let r = apply(&f, &p, vec![move_to(&p, 2, 7, [-100.0, -100.0])]);
    assert!(r.dropped.is_empty(), "{:?}", r.dropped);
    assert!(r.plan.sheet_bodies[1].header_mm < p.sheet_bodies[1].header_mm);
    assert_eq!(r.plan.strips[1], p.strips[1]);
    assert_eq!(
        r.plan.strips[2].origin_mm,
        [
            r.plan.sheet_bodies[7].body_rect_mm[0],
            r.plan.sheet_bodies[7].body_rect_mm[1]
        ]
    );
    assert!(r.problems.is_empty(), "{:?}", r.problems);
}

#[test]
fn automatic_transforms_do_not_claim_manual_placement() {
    let (f, mut p) = setup();
    // Affine geometry alone says nothing about who chose the position.
    p.strips[1].transform = Some(Default::default());
    p.edited_sheets.push(1);
    let r = apply(&f, &p, vec![move_to(&p, 0, 1, [150.0, 100.0])]);
    assert!(r.dropped.is_empty(), "{:?}", r.dropped);
    assert_eq!(
        r.plan.strips[1].origin_mm[1],
        p.strips[1].origin_mm[1] + 5.0
    );
}

#[test]
fn unmarked_legacy_edits_keep_the_original_refusal_even_in_a_mixed_recipe() {
    let (f, mut p) = setup();
    p.params.template = None;
    p.params.header = "compact".into();
    p.cut_stats.header_mm = [10.0; 2];
    for b in &mut p.sheet_bodies {
        b.header_mm = 5.0;
        b.body_rect_mm[1] = p.params.margin_mm + 6.0;
    }
    p.sheet_bodies[6].header_mm = 10.0;
    for s in &mut p.strips {
        s.origin_mm[1] = p.params.margin_mm + 6.0;
    }
    let StripEdit::TransformPage { pieces } = move_to(&p, 0, 0, [20.0, 100.0]) else {
        unreachable!()
    };
    let old = StripEdit::Transform {
        pieces: pieces.clone(),
    };
    let legacy = apply(&f, &p, vec![old.clone()]);
    assert_eq!(legacy.dropped.len(), 1);
    let mixed = apply(&f, &p, vec![old, StripEdit::TransformPage { pieces }]);
    assert_eq!(mixed.dropped, legacy.dropped);
    assert_eq!(mixed.applied, 1);
}

#[test]
fn growing_header_with_an_oversized_selection_names_the_page_and_refuses_atomically() {
    let (f, p) = setup();
    let StripEdit::TransformPage { mut pieces } = move_to(&p, 0, 1, [150.0, 100.0]) else {
        unreachable!()
    };
    pieces[0].scale = 100.0;
    let r = apply(&f, &p, vec![StripEdit::TransformPage { pieces }]);
    assert_eq!(r.plan, p);
    assert_eq!(r.dropped.len(), 1);
    assert_eq!(
        r.dropped[0].reason,
        "Page 2 has no room for the taller header. Make a piece smaller or move one to another page."
    );
}

#[test]
fn auto_arranged_neighbours_yield_on_the_next_edit_while_fixed_pieces_stay_put() {
    let (f, mut p) = setup();
    p.strips[1].sheet = 0;
    p.strips[1].origin_mm = [20.0, 100.0];
    p.strips[1].locked = true;
    let manual = move_to(&p, 2, 0, [90.0, 150.0]);
    let first = apply(&f, &p, vec![manual.clone()]);
    assert!(first.dropped.is_empty(), "{:?}", first.dropped);
    let auto = StripEdit::AutoArrangePage {
        strips: vec![p.strips[3].key.clone()],
    };
    let arranged = apply(&f, &p, vec![manual.clone(), auto.clone()]);
    assert!(arranged.dropped.is_empty(), "{:?}", arranged.dropped);
    assert_eq!(arranged.plan.strips[3].sheet, 0);
    for i in [1, 2] {
        assert_eq!(arranged.plan.strips[i], first.plan.strips[i]);
    }
    let next = move_to(&arranged.plan, 4, 0, [220.0, 200.0]);
    let result = apply(&f, &p, vec![manual, auto, next]);
    assert!(result.dropped.is_empty(), "{:?}", result.dropped);
    for i in [1, 2] {
        assert_eq!(result.plan.strips[i], arranged.plan.strips[i]);
    }
    for i in [0, 3] {
        assert_eq!(
            result.plan.strips[i].origin_mm[1],
            arranged.plan.strips[i].origin_mm[1] + 5.0
        );
    }
    assert!(result.problems.is_empty(), "{:?}", result.problems);
}
