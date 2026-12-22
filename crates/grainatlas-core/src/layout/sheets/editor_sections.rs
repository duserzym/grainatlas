//! Section-scale geometry and paper-space decorations. All units are millimetres.
use super::*;

pub(super) fn scale(
    plan: &mut SheetPlan,
    keys: &[StripKey],
    value: Option<f64>,
) -> Result<(), String> {
    if keys.is_empty() || value.is_some_and(|v| !v.is_finite() || v <= 0.0) {
        return Err("invalid section scale".into());
    }
    let indices = keys
        .iter()
        .map(|key| strip(plan, key))
        .collect::<Result<BTreeSet<_>, _>>()?;
    for i in indices {
        let shared = sample_k(plan, &plan.strips[i]);
        let s = &mut plan.strips[i];
        let rotation = s.transform.map_or(0.0, |t| t.rotation_deg);
        s.section_um_per_mm = value;
        s.transform = if value.is_some() || rotation != 0.0 {
            Some(arrange::PieceTransform {
                scale: shared / value.unwrap_or(shared),
                rotation_deg: rotation,
            })
        } else {
            None
        };
        relabel(s, shared);
    }
    sync(plan);
    if plan.strips.iter().any(|s| {
        s.size_mm.iter().any(|v| !v.is_finite())
            || s.transform
                .is_some_and(|t| !t.scale.is_finite() || t.scale <= 0.0)
    }) {
        return Err("invalid section scale".into());
    }
    Ok(())
}
/// Mixed sheets have no shared laser key. Every section reserves its own key.
pub(super) fn sync(plan: &mut SheetPlan) {
    let mixed: BTreeSet<_> = (0..plan.sheet_bodies.len())
        .filter(|&sheet| {
            let ss: Vec<_> = plan
                .strips
                .iter()
                .filter(|s| s.sheet == sheet && !s.hidden)
                .collect();
            if !ss.iter().any(|s| s.section_um_per_mm.is_some()) {
                return false;
            }
            let ks: Vec<_> = ss
                .iter()
                .map(|s| sample_k(plan, s) / s.transform.unwrap_or_default().scale)
                .collect();
            ks.first()
                .is_some_and(|k| ks.iter().any(|v| (v - k).abs() > 1e-7))
        })
        .collect();
    for s in &mut plan.strips {
        let was = s.section_references;
        s.section_references = mixed.contains(&s.sheet);
        if s.section_um_per_mm.is_some() || s.section_references || was {
            let k = plan
                .sample_scales
                .get(&s.sample)
                .map_or(plan.um_per_mm, |v| v.um_per_mm);
            measure(s, k);
            if s.image_top_mm.is_none() && (s.transform.is_some() || s.section_references) {
                arrange::references(s, k, &plan.params.spot_sizes_um);
            }
        }
    }
}
/// Called inside the existing piece transform for transformed sections; ordinary
/// sections need only a paper-space reference row on a sheet with section scales.
pub(in super::super) fn draw_section_references(
    svg: &mut String,
    plan: &SheetPlan,
    s: &SheetStrip,
    k: f64,
) {
    if !s.section_references || s.transform.is_some() {
        return;
    }
    let max_h = s
        .bands
        .iter()
        .map(|b| (b.mosaic_rect_um[3] - b.mosaic_rect_um[1]) / k)
        .fold(0.0, f64::max);
    let mut x = s.origin_mm[0] + 2.0;
    for d in key_spots(&plan.params.spot_sizes_um, k).0 {
        let r = d / k / 2.0;
        let y = s.origin_mm[1] + LABEL_MM + max_h + 3.0 + r;
        let _ = write!(
            svg,
            r#"<circle data-spot-um="{d}" cx="{}" cy="{y}" r="{r}" fill="none" stroke="black" stroke-width="0.2"/><text x="{}" y="{}" font-size="2.116667" text-anchor="middle">{d} µm</text>"#,
            x + r,
            x + r,
            y + r + 2.116667
        );
        x += 2.0 * r + 4.0;
    }
}
pub(in super::super) fn page_notice(svg: &mut String, plan: &SheetPlan) {
    if plan.unplaced.is_empty() {
        return;
    }
    let x = plan.paper_mm[0] / 2.0;
    let y = plan.paper_mm[1] - plan.params.margin_mm - 5.5;
    let n = plan.unplaced.len();
    let _ = write!(
        svg,
        r#"<text data-unplaced-count="{n}" x="{x}" y="{y}" font-size="2.4" text-anchor="middle" fill="black">{n} grains not placed</text>"#
    );
}
