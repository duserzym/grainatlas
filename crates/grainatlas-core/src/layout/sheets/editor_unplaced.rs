//! Registered grains outside the paper layout, and safe admission of later grains.
use super::*;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum UnplacedReason {
    New,
    Removed,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct UnplacedGrain {
    pub area: String,
    pub grain: uuid::Uuid,
    pub reason: UnplacedReason,
}

pub(in super::super) fn seed_samples(
    plan: &SheetPlan,
    areas: &[SheetArea],
    grains: &BTreeMap<String, Vec<Grain>>,
    state: &mut State,
) {
    for (area, ids) in &plan.targets {
        let fallback = plan
            .strips
            .iter()
            .find(|s| s.area == *area)
            .map(|s| s.sample.as_str())
            .or_else(|| {
                areas
                    .iter()
                    .find(|a| a.rec.id == *area)
                    .map(|a| a.img.sample)
            })
            .unwrap_or("");
        for g in grains
            .get(area)
            .into_iter()
            .flatten()
            .filter(|g| ids.contains(&g.id))
        {
            state
                .samples
                .entry((area.clone(), g.id))
                .or_insert_with(|| grain_sample(g, fallback).to_string());
        }
    }
}
pub(super) fn unplace(
    plan: &mut SheetPlan,
    area: &str,
    ids: &[uuid::Uuid],
    state: &mut State,
) -> Result<(), String> {
    let selected: BTreeSet<_> = ids.iter().copied().collect();
    if selected.is_empty()
        || selected
            .iter()
            .any(|id| !plan.targets.get(area).is_some_and(|gs| gs.contains(id)))
    {
        return Err("select registered print grains".into());
    }
    for s in plan.strips.iter_mut().filter(|s| s.area == area) {
        if !s
            .bands
            .iter()
            .any(|b| b.grains.iter().any(|id| selected.contains(id)))
        {
            continue;
        }
        state.touch(s);
        for b in &mut s.bands {
            b.grains.retain(|id| !selected.contains(id));
            state.edited.insert(b.key.clone());
        }
        s.bands.retain(|b| !b.grains.is_empty());
    }
    plan.strips.retain(|s| !s.bands.is_empty());
    for id in selected {
        plan.unplaced.retain(|g| g.area != area || g.grain != id);
        plan.unplaced.push(UnplacedGrain {
            area: area.into(),
            grain: id,
            reason: UnplacedReason::Removed,
        });
    }
    Ok(())
}
/// A new sample can be placed without an existing strip template. The planner
/// boundary receives just those registered grains and never modifies originals.
pub(super) fn template(
    plan: &SheetPlan,
    area: &str,
    sample: &str,
    ids: &[uuid::Uuid],
    areas: &[SheetArea],
    grains: &BTreeMap<String, Vec<Grain>>,
) -> Result<SheetStrip, String> {
    if let Some(s) = plan
        .strips
        .iter()
        .find(|s| s.area == area && s.sample == sample)
    {
        return Ok(s.clone());
    }
    let mut subset: BTreeMap<_, Vec<Grain>> =
        areas.iter().map(|a| (a.rec.id.clone(), vec![])).collect();
    subset.insert(
        area.into(),
        grains
            .get(area)
            .into_iter()
            .flatten()
            .filter(|g| ids.contains(&g.id))
            .cloned()
            .map(|mut g| {
                g.sample = Some(sample.into());
                g
            })
            .collect(),
    );
    let params = SheetParams {
        min_cluster_grains: 0,
        um_per_mm: plan
            .sample_scales
            .get(sample)
            .map_or(plan.um_per_mm, |s| s.um_per_mm),
        ..plan.params.clone()
    };
    automatic_plan(&params, areas, &subset, &Ownership::default(), &plan.meta)
        .strips
        .into_iter()
        .next()
        .ok_or_else(missing)
}
/// Place only into free space on existing untouched pages. Lack of paper is a
/// reported unplaced state, never a reason to change an edited or locked page.
pub(super) fn admit_new(
    plan: &mut SheetPlan,
    areas: &[SheetArea],
    grains: &BTreeMap<String, Vec<Grain>>,
) {
    let waiting: Vec<_> = plan
        .unplaced
        .iter()
        .filter(|g| g.reason == UnplacedReason::New)
        .cloned()
        .collect();
    let mut samples = State {
        arrange_local: false,
        hand_placed: BTreeSet::new(),
        baseline: std::sync::Arc::new(plan.clone()),
        replaying: false,
        scales: BTreeMap::new(),
        order: vec![],
        modern: true,
        touched: BTreeSet::new(),
        edited: BTreeSet::new(),
        original: BTreeMap::new(),
        splits: vec![],
        samples: BTreeMap::new(),
        counters: BTreeMap::new(),
        reasons: BTreeMap::new(),
    };
    seed_samples(plan, areas, grains, &mut samples);
    for item in waiting {
        let Some(sample) = samples.samples.get(&(item.area.clone(), item.grain)) else {
            continue;
        };
        let Ok(mut s) = template(plan, &item.area, sample, &[item.grain], areas, grains) else {
            continue;
        };
        let Some(a) = areas.iter().find(|a| a.rec.id == item.area) else {
            continue;
        };
        let size = a.img.display_size();
        let rect = bounds(
            &[item.grain],
            &grains[&item.area],
            plan.params.pad_um,
            [
                size[0] as f64 * a.img.um_per_px,
                size[1] as f64 * a.img.um_per_px,
            ],
        );
        let mut key = strip_key(&item.area, std::iter::once(item.grain));
        while plan
            .strips
            .iter()
            .any(|s| s.key == key || s.bands.iter().any(|b| b.key == key))
        {
            key.split += 1;
        }
        s.key = key.clone();
        s.section_um_per_mm = None;
        s.section_references = false;
        s.transform = None;
        s.locked = false;
        s.hidden = false;
        s.neighbours.clear();
        s.bands = vec![SheetBand {
            item_id: None,
            key,
            offset_mm: 0.0,
            grains: vec![item.grain],
            mosaic_rect_um: rect,
            core_um: rect,
            cuts: vec![],
            cut_sources: vec![],
            gap_after_um: None,
            repeated_um: None,
        }];
        relabel(
            &mut s,
            plan.sample_scales
                .get(sample)
                .map_or(plan.um_per_mm, |s| s.um_per_mm),
        );
        let dest = (0..plan.sheet_bodies.len())
            .filter(|sheet| {
                !plan.edited_sheets.contains(sheet) && !plan.locked_sheets.contains(sheet)
            })
            .filter(|sheet| {
                plan.strips
                    .iter()
                    .filter(|s| s.sheet == *sheet && !s.hidden)
                    .all(|s| s.sample == *sample)
            })
            .find_map(|sheet| {
                pages::free_position(plan, sheet, s.size_mm, &BTreeSet::new()).map(|xy| (sheet, xy))
            });
        if let Some((sheet, xy)) = dest {
            s.sheet = sheet;
            s.origin_mm = xy;
            plan.strips.push(s);
            plan.unplaced.retain(|g| g != &item);
        }
    }
}
/// Restore saved paper geometry before replay. Legacy UUID-only anchors retain
/// the incoming topology and remove later owners before applying the edit list.
pub(super) fn replay_base(
    incoming: &SheetPlan,
    stored: &PrintEdits,
    _areas: &[SheetArea],
    grains: &BTreeMap<String, Vec<Grain>>,
) -> SheetPlan {
    let known: BTreeSet<_> = stored
        .base_plan
        .as_ref()
        .map(|p| {
            p.targets
                .iter()
                .flat_map(|(area, ids)| ids.iter().map(move |id| (area.clone(), *id)))
                .collect()
        })
        .unwrap_or_else(|| {
            stored
                .anchors
                .iter()
                .flat_map(|a| a.grains.iter().map(move |id| (a.key.area.clone(), *id)))
                .collect()
        });
    if known.is_empty() && stored.base_plan.is_none() {
        return incoming.clone();
    }
    let mut base = if let Some(saved) = &stored.base_plan {
        let mut p = (**saved).clone();
        p.edit_base = None;
        p
    } else {
        // Older lists carry UUID anchors but no crop snapshot. Keep the incoming
        // topology (including arranged pieces) rather than silently replanning it.
        let mut p = incoming.clone();
        for s in &mut p.strips {
            for b in &mut s.bands {
                b.grains.retain(|id| known.contains(&(s.area.clone(), *id)));
            }
            s.bands.retain(|b| !b.grains.is_empty());
        }
        p.strips.retain(|s| !s.bands.is_empty());
        for (area, ids) in &mut p.targets {
            ids.retain(|id| known.contains(&(area.clone(), *id)));
        }
        p
    };
    // Render options may change independently from saved paper geometry.
    base.meta = incoming.meta.clone();
    base.print_spots = incoming.print_spots.clone();
    base.print_labels = incoming.print_labels.clone();
    for s in &mut base.strips {
        for b in &mut s.bands {
            b.grains.retain(|id| {
                grains
                    .get(&s.area)
                    .is_some_and(|gs| gs.iter().any(|g| g.id == *id))
            });
        }
        s.bands.retain(|b| !b.grains.is_empty());
    }
    base.strips.retain(|s| !s.bands.is_empty());
    for (area, ids) in &mut base.targets {
        ids.retain(|id| {
            grains
                .get(area)
                .is_some_and(|gs| gs.iter().any(|g| g.id == *id))
        });
    }
    for (area, ids) in &incoming.targets {
        for id in ids {
            if !base.targets.entry(area.clone()).or_default().contains(id) {
                base.targets.get_mut(area).unwrap().push(*id);
                if !known.contains(&(area.clone(), *id)) {
                    base.unplaced.push(UnplacedGrain {
                        area: area.clone(),
                        grain: *id,
                        reason: UnplacedReason::New,
                    });
                }
            }
        }
    }
    base.unplaced.retain(|g| {
        grains
            .get(&g.area)
            .is_some_and(|gs| gs.iter().any(|v| v.id == g.grain))
    });
    base
}
