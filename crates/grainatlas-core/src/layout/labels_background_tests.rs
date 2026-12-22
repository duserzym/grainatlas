use super::*;
fn page() -> Page {
    let mut page = Page::new([0.0, 0.0, 140.0, 90.0]);
    page.images.push(corners(page.body).to_vec());
    page.grains.push(vec![
        [40.0, 20.0],
        [90.0, 20.0],
        [90.0, 70.0],
        [65.0, 70.0],
        [65.0, 40.0],
        [40.0, 40.0],
    ]);
    page.anchors.push(Anchor {
        spot_id: "invented".into(),
        occurrence: "band".into(),
        name: "SAMPLE-A row 3-28".into(),
        marker: Marker::Circle([62.0, 34.0], 2.5),
        image: 0,
        repeated: false,
    });
    page
}
#[test]
fn background_is_clear_of_actual_concave_outlines_and_nearest_available_slot() {
    let original = page();
    let (page, report) = place_background(original.clone(), &Options::default());
    assert_eq!(report.counts.still_overlapping, 0);
    let label = &report.labels[0];
    assert!(!polygon_rect(&page.grains[0], label.box_mm));
    assert_eq!(label.leader.len(), 2);
    assert!((distance(label.anchor_mm, label.leader[0]) - 2.5).abs() < 1e-9);
    let length = distance(label.leader[0], label.leader[1]);
    let size = text_size(&label.name, report.size_mm);
    // Independent quarter-mm scan: no closer polygon-free box may beat the
    // selected one by more than the half-mm search resolution.
    let mut best = f64::INFINITY;
    for x in 0..560 {
        for y in 0..360 {
            let r = [
                x as f64 / 4.0,
                y as f64 / 4.0,
                x as f64 / 4.0 + size[0],
                y as f64 / 4.0 + size[1],
            ];
            if inside(page.body, r)
                && !polygon_rect(&page.grains[0], expand(r, 0.25))
                && !page.anchors[0].marker.hits_box(r)
            {
                best = best.min(page.anchors[0].marker.box_distance(r));
            }
        }
    }
    assert!(
        length <= best + 0.55,
        "chosen {length}, independent nearest {best}"
    );
    let (_, again) = place_background(original, &Options::default());
    assert_eq!(report, again);
}
#[test]
fn background_placement_keeps_annotations_other_circles_names_and_leaders_clear() {
    let mut page = page();
    page.hard.push([38.0, 42.0, 64.0, 49.0]);
    let mut next = page.anchors[0].clone();
    next.spot_id = "invented-2".into();
    next.name = "SAMPLE-A row 3-29".into();
    next.marker = Marker::Circle([73.0, 34.0], 2.5);
    page.anchors.push(next);
    let (page, report) = place_background(page, &Options::default());
    assert_eq!(report.counts.still_overlapping, 0);
    for label in &report.labels {
        assert!(!polygon_rect(&page.grains[0], label.box_mm));
        assert!(!overlap(label.box_mm, page.hard[0]));
        assert!(!path_box(&label.leader, page.hard[0]));
        for marker in &page.anchors {
            assert!(!marker.marker.hits_box(label.box_mm));
        }
    }
    assert!(!overlap(report.labels[0].box_mm, report.labels[1].box_mm));
    assert!(!paths_cross(
        &report.labels[0].leader,
        &report.labels[1].leader
    ));
}
#[test]
fn an_on_grain_name_is_a_bounded_fallback_when_no_background_is_reachable() {
    let mut page = Page::new([0.0, 0.0, 240.0, 180.0]);
    page.images.push(corners(page.body).to_vec());
    page.grains.push(corners(page.body).to_vec());
    page.anchors.push(Anchor {
        spot_id: "invented".into(),
        occurrence: "band".into(),
        name: "SAMPLE-A row 3-28".into(),
        marker: Marker::Circle([120.0, 90.0], 3.0),
        image: 0,
        repeated: false,
    });
    let (_, report) = place_background(page, &Options::default());
    assert_eq!(report.labels.len(), 1);
    assert_eq!(report.counts.still_overlapping, 0);
    let label = &report.labels[0];
    assert!(distance(label.leader[0], label.leader[1]) < 1.0);
}
#[test]
fn background_placement_preserves_explicit_pins() {
    let page = page();
    let mut options = Options::default();
    options.pins.insert(page.anchors[0].key(), [35.0, 4.0]);
    let (_, report) = place_background(page, &options);
    let label = &report.labels[0];
    assert!(label.pinned);
    assert_eq!(label.box_mm[0], 97.0);
    assert_eq!(label.box_mm[1], 38.0);
}
