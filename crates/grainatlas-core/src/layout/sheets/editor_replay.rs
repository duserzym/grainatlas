//! Version 3 layout editor support.
use super::*;

/// Fuzzy matching is resolved at each replay step, so split/created keys can
/// still be referenced by subsequent operations in the same ordered list.
pub(in super::super) fn replay(
    plan: &SheetPlan,
    stored: &PrintEdits,
    areas: &[SheetArea],
    grains: &BTreeMap<String, Vec<Grain>>,
    cache: Option<&mut ReplayCache>,
) -> EditedPlan {
    let skip_audit=cache.as_ref().is_some_and(|c|c.skip_audit);
    let mut edits = stored.edits.clone();
    for edit in &mut edits {
        if let StripEdit::MoveGrains {
            area, grains: ids, ..
        }
        | StripEdit::UnplaceGrains { area, grains: ids } = edit
        {
            ids.retain(|id| {
                grains
                    .get(area)
                    .is_some_and(|gs| gs.iter().any(|g| g.id == *id))
            });
        }
    }
    if edits.is_empty() {
        return apply_edits(plan, &[], areas, grains);
    }
    let base = unplaced::replay_base(plan, stored, areas, grains);
    let mut result = apply_with_anchors_cached(
        &base,
        &edits,
        &stored.anchors,
        areas,
        grains,
        true,
        stored.base_plan.is_some(),
        cache,
    );
    if result.applied == 0 {
        result.plan = plan.clone();
    } else {
        unplaced::admit_new(&mut result.plan, areas, grains);
    }
    if !skip_audit {result.problems = render_plan_frames(&result.plan, areas, grains, &Ownership::default()).problems;}
    result.left_off = result.plan.left_off.clone();
    result
}
pub(in super::super) fn match_keys(
    value: &mut serde_json::Value,
    plan: &SheetPlan,
    anchors: &[StripAnchor],
    grains: &BTreeMap<String, Vec<Grain>>,
) -> Result<(), String> {
    match_value(value, false, plan, anchors, grains)
}
fn match_value(
    value: &mut serde_json::Value,
    band_key: bool,
    plan: &SheetPlan,
    anchors: &[StripAnchor],
    grains: &BTreeMap<String, Vec<Grain>>,
) -> Result<(), String> {
    match value {
        serde_json::Value::Object(map)
            if map.contains_key("grains_hash") && map.contains_key("area") =>
        {
            let key: StripKey = serde_json::from_value(serde_json::Value::Object(map.clone()))
                .map_err(|_| missing())?;
            if plan.strips.iter().any(|s| {
                if band_key {
                    s.bands.iter().any(|b| b.key == key)
                } else {
                    s.key == key
                }
            }) {
                return Ok(());
            }
            let anchor = anchors.iter().find(|a| a.key == key).ok_or_else(missing)?;
            let surviving: BTreeSet<_> = anchor
                .grains
                .iter()
                .copied()
                .filter(|id| {
                    grains
                        .get(&key.area)
                        .is_some_and(|gs| gs.iter().any(|g| g.id == *id))
                })
                .collect();
            if surviving.is_empty() {
                return Err("strip anchor has no surviving grains".into());
            }
            let mut candidates = Vec::new();
            for s in plan.strips.iter().filter(|s| s.area == key.area) {
                if band_key {
                    for b in &s.bands {
                        candidates.push((
                            b.key.clone(),
                            b.grains.iter().copied().collect::<BTreeSet<_>>(),
                        ));
                    }
                } else {
                    candidates.push((
                        s.key.clone(),
                        s.bands
                            .iter()
                            .flat_map(|b| b.grains.iter().copied())
                            .collect::<BTreeSet<_>>(),
                    ));
                }
            }
            let mut choices: Vec<_> = candidates
                .into_iter()
                .map(|(key, ids)| {
                    (
                        ids.intersection(&surviving).count(),
                        ids.first().copied(),
                        key,
                    )
                })
                .filter(|(n, _, _)| *n * 2 >= surviving.len())
                .collect();
            choices.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)));
            let (_, _, key) = choices
                .first()
                .ok_or("strip anchor has less than half overlap")?;
            *value = serde_json::to_value(key).unwrap();
        }
        serde_json::Value::Object(map) => {
            for (name, v) in map.iter_mut() {
                match_value(
                    v,
                    matches!(name.as_str(), "band" | "band_a" | "band_b"),
                    plan,
                    anchors,
                    grains,
                )?;
            }
        }
        serde_json::Value::Array(values) => {
            for v in values {
                match_value(v, band_key, plan, anchors, grains)?;
            }
        }
        _ => {}
    }
    Ok(())
}
