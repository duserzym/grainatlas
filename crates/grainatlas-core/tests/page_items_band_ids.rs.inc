// Invented geometry only; undo/redo replays the same edit-list prefixes as the UI.
fn unique_item_ids(plan: &SheetPlan) -> Vec<Vec<String>> {
    (1..=plan.sheet_bodies.len())
        .map(|sheet| {
            let measured = page(plan, None, sheet).unwrap();
            let ids: Vec<_> = measured.items.iter().map(|item| item.id.clone()).collect();
            assert_eq!(
                ids.len(),
                ids.iter().collect::<BTreeSet<_>>().len(),
                "sheet {sheet}: {ids:?}"
            );
            let xml = roxmltree::Document::parse(&measured.svg).unwrap();
            let svg_ids: Vec<_> = xml
                .descendants()
                .filter_map(|n| n.attribute("data-page-item"))
                .collect();
            assert_eq!(svg_ids.len(), svg_ids.iter().collect::<BTreeSet<_>>().len());
            ids
        })
        .collect()
}

#[test]
fn band_identity_survives_both_split_axes_nested_splits_separate_join_and_history() {
    for axis in [sheets::edit::Axis::X, sheets::edit::Axis::Y] {
        let f = Fixture::new(1, 40, false);
        let mut base = f.plan(TemplateId::Strip, "tabloid", "landscape");
        base.params.grain_labels = true;
        let strip = &base.strips[0];
        let parent = strip.bands[0].key.clone();
        let original = format!(
            "band.{}.{}.{}.scalebar",
            strip.area, parent.grains_hash, strip.key.split
        );
        let original_ids = unique_item_ids(&base);
        assert!(original_ids.iter().flatten().any(|id| id == &original));
        base.params.print_items =
            Some(json!({"version":1,"template":"strip","all":{original.clone():{"hidden":true}}}));
        let areas = f.areas();
        let mut edits = vec![];
        let run = |edits: &[StripEdit]| {
            let edited = sheets::apply_edits(&base, edits, &areas, &f.gs);
            assert!(edited.dropped.is_empty(), "{edits:?}: {:?}", edited.dropped);
            let ids = unique_item_ids(&edited.plan);
            let serialised: SheetPlan =
                serde_json::from_value(serde_json::to_value(&edited.plan).unwrap()).unwrap();
            assert_eq!(ids, unique_item_ids(&serialised));
            let stored: PrintEdits =
                serde_json::from_value(json!({"version":3,"params":base.params,
                "um_per_mm":base.um_per_mm,"base_plan":base,"edits":edits}))
                .unwrap();
            let replay = sheets::replay(&base, &stored, &areas, &f.gs);
            assert!(replay.dropped.is_empty(), "{:?}", replay.dropped);
            assert_eq!(ids, unique_item_ids(&replay.plan));
            assert_eq!(
                ids.iter().flatten().filter(|id| *id == &original).count(),
                1
            );
            let annotated: Vec<_> = (1..=edited.plan.sheet_bodies.len())
                .flat_map(|sheet| page(&edited.plan, None, sheet).unwrap().items)
                .collect();
            assert!(annotated.iter().find(|i| i.id == original).unwrap().hidden);
            assert_eq!(
                annotated
                    .iter()
                    .filter(|i| i.kind == ItemKind::Scalebar && i.hidden)
                    .count(),
                1
            );
            edited.plan
        };
        let at_um = if axis == sheets::edit::Axis::X {
            185.0
        } else {
            220.0
        };
        edits.push(StripEdit::Split {
            band: parent.clone(),
            axis,
            at_um,
        });
        let split = run(&edits);
        let halves = split.strips[0]
            .bands
            .iter()
            .take(2)
            .map(|b| b.key.clone())
            .collect::<Vec<_>>();
        let first_id = split.strips[0].bands[0].item_id.clone();
        let second_id = split.strips[0].bands[1].item_id.clone();
        assert_ne!(first_id, second_id);
        assert_eq!(format!("{}.scalebar", first_id.as_ref().unwrap()), original);
        // Split the other half too: its first child keeps that half's own identity.
        let second_axis = if axis == sheets::edit::Axis::X {
            sheets::edit::Axis::Y
        } else {
            sheets::edit::Axis::X
        };
        edits.push(StripEdit::Split {
            band: halves[1].clone(),
            axis: second_axis,
            at_um: if second_axis == sheets::edit::Axis::X {
                185.0
            } else {
                220.0
            },
        });
        let twice = run(&edits);
        assert_eq!(twice.strips[0].bands[1].item_id, second_id);
        let grandchildren: Vec<_> = twice.strips[0].bands[1..3]
            .iter()
            .map(|b| b.key.clone())
            .collect();
        let twice_ids = unique_item_ids(&twice);
        edits.push(StripEdit::Separate {
            strip: twice.strips[0].key.clone(),
        });
        let separate = run(&edits);
        assert_eq!(
            twice_ids,
            unique_item_ids(&separate),
            "separating preserves annotation identities"
        );
        // Exact ownership matters when the inherited short id prefixes another half's id.
        let mut scaled = separate.clone();
        for (n, strip) in scaled.strips.iter_mut().enumerate() {
            strip.transform = Some(sheets::arrange::PieceTransform {
                scale: 1.0 + n as f64,
                rotation_deg: 90.0,
            });
        }
        unique_item_ids(&scaled);
        for strip in &scaled.strips {
            let measured = page(&scaled, None, strip.sheet + 1).unwrap();
            let xml = roxmltree::Document::parse(&measured.svg).unwrap();
            for band in &strip.bands {
                let id = format!("{}.spotdot", band.item_id.as_ref().unwrap());
                let dot = xml
                    .descendants()
                    .find(|n| n.attribute("data-page-item") == Some(&id))
                    .unwrap()
                    .descendants()
                    .find(|n| n.attribute("data-spot-um").is_some())
                    .unwrap();
                let radius: f64 = dot.attribute("r").unwrap().parse().unwrap();
                let um: f64 = dot.attribute("data-spot-um").unwrap().parse().unwrap();
                let k = sheets::sample_k(&scaled, strip) / strip.transform.unwrap().scale;
                assert!((2.0 * radius - um / k).abs() < 1e-8, "{id}");
            }
        }
        let mut fitted = separate.clone();
        fitted.params.print_items.as_mut().unwrap()["fit_grains_around_items"] = json!(true);
        assert_eq!(
            unique_item_ids(&separate),
            unique_item_ids(&reflow(&fitted, &areas, &f.gs, &Ownership::default()).unwrap())
        );
        edits.push(StripEdit::Join {
            band_a: grandchildren[0].clone(),
            band_b: grandchildren[1].clone(),
        });
        run(&edits);
        edits.push(StripEdit::Join {
            band_a: halves[0].clone(),
            band_b: halves[1].clone(),
        });
        let joined = run(&edits);
        assert_eq!(original_ids, unique_item_ids(&joined));
        // Undo all edits, then redo them: both directions must retain unique ids.
        for end in (0..edits.len()).rev().chain(0..=edits.len()) {
            run(&edits[..end]);
        }
    }
}

#[test]
fn duplicate_grain_occurrences_get_distinct_labels_and_invalid_generated_ids_fail_clearly() {
    let f = Fixture::new(1, 10, false);
    let mut plan = f.plan(TemplateId::Strip, "tabloid", "landscape");
    plan.params.grain_labels = true;
    let mut duplicate = plan.strips[0].clone();
    duplicate.key.split = 100;
    for b in &mut duplicate.bands {
        b.key.split = 100;
    }
    plan.strips.push(duplicate);
    let ids = unique_item_ids(&plan);
    assert!(
        ids.iter()
            .flatten()
            .any(|id| id.starts_with("grainlabel.") && id.contains(".in.band."))
    );
    let mut reversed = plan.clone();
    reversed.strips.reverse();
    assert_eq!(
        ids,
        unique_item_ids(&reversed),
        "occurrence ids do not depend on iteration order"
    );
    plan.strips.push(plan.strips[0].clone());
    let reason = page(&plan, None, 1).unwrap_err();
    assert!(
        reason.contains("duplicate page item id") && reason.contains("sheet 1"),
        "{reason}"
    );
}

#[test]
fn old_zero_and_strip_split_aliases_are_disambiguated_and_overlap_frames_include_split() {
    let f = Fixture::new(1, 10, false);
    let mut plan = f.plan(TemplateId::Strip, "tabloid", "landscape");
    let mut sibling = plan.strips[0].clone();
    sibling.key.split = 1;
    // Reserve real blank space for both reference pairs below the overlapping images.
    sibling.size_mm[1] += 25.0;
    let mut b = sibling.bands[0].clone();
    b.key.split = 1;
    b.offset_mm += 40.0;
    sibling.bands.push(b);
    plan.strips.push(sibling);
    let measured = page(&plan, None, 1).unwrap();
    let short = format!(
        "band.{}.{}.1",
        plan.strips.last().unwrap().area,
        plan.strips.last().unwrap().bands[0].key.grains_hash
    );
    assert!(
        measured
            .items
            .iter()
            .any(|i| i.id == format!("{short}.scalebar"))
    );
    assert!(
        measured
            .items
            .iter()
            .any(|i| i.id == format!("{short}.part.1.scalebar"))
    );
    unique_item_ids(&plan);
    let added = json!({"version":1,"template":"strip","added":[{"id":"added.cover","kind":"rect","scope":"all","properties":{"x":0,"y":0,"w":431,"h":279}}]});
    let measured = page(&plan, Some(&added), 1).unwrap();
    let overlaps = &measured
        .items
        .iter()
        .find(|i| i.id == "added.cover")
        .unwrap()
        .overlaps;
    assert_eq!(overlaps.len(), plan.strips.len());
    assert_eq!(
        overlaps.len(),
        overlaps.iter().collect::<BTreeSet<_>>().len()
    );
}

#[test]
fn grain_moves_inherit_destination_annotation_identity_instead_of_the_source_template() {
    let f = Fixture::new(1, 40, false);
    let base = f.plan(TemplateId::Strip, "tabloid", "landscape");
    let areas = f.areas();
    let mut edits = vec![StripEdit::Split {
        band: base.strips[0].bands[0].key.clone(),
        axis: sheets::edit::Axis::X,
        at_um: 185.0,
    }];
    let split = sheets::apply_edits(&base, &edits, &areas, &f.gs);
    assert!(split.dropped.is_empty());
    edits.push(StripEdit::Separate {
        strip: split.plan.strips[0].key.clone(),
    });
    let separated = sheets::apply_edits(&base, &edits, &areas, &f.gs);
    assert!(separated.dropped.is_empty());
    let source = &separated.plan.strips[0];
    let destination = &separated.plan.strips[1];
    let expected = destination.bands[0].item_id.clone();
    edits.push(StripEdit::MoveGrains {
        area: source.area.clone(),
        grains: vec![source.bands[0].grains[0]],
        to: sheets::edit::GrainDestination::Strip {
            strip: destination.key.clone(),
        },
    });
    let moved = sheets::apply_edits(&base, &edits, &areas, &f.gs);
    assert!(moved.dropped.is_empty(), "{:?}", moved.dropped);
    unique_item_ids(&moved.plan);
    assert_eq!(
        moved
            .plan
            .strips
            .iter()
            .find(|s| s.key == destination.key)
            .unwrap()
            .bands[0]
            .item_id,
        expected
    );
}
