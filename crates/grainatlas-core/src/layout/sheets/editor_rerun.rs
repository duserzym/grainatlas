//! Version 3 layout editor support.
use super::*;

/// Recut from the authoritative targets using the current balanced automatic
/// planner, then reserve locked rows/sheets while packing the remaining bands.
pub(super) fn rerun(
    plan: &mut SheetPlan,
    areas: &[SheetArea],
    grains: &BTreeMap<String, Vec<Grain>>,
    state: &mut State,
) -> Result<(), String> {
    let locked: Vec<_> = plan
        .strips
        .iter()
        .filter(|s| fixed(plan, s) || plan.edited_sheets.contains(&s.sheet))
        .cloned()
        .collect();
    let owned: BTreeSet<_> = locked
        .iter()
        .flat_map(|s| {
            s.bands
                .iter()
                .flat_map(|b| b.grains.iter().map(|id| (s.area.clone(), *id)))
        })
        .collect();
    let mut source = grains.clone();
    for (area, gs) in &mut source {
        gs.retain(|g| {
            !plan.unplaced.iter().any(|item| {
                item.area == *area && item.grain == g.id && item.reason == UnplacedReason::Removed
            }) && plan
                .targets
                .get(area)
                .is_some_and(|ids| ids.contains(&g.id))
        });
        for g in gs {
            g.sample = state.samples.get(&(area.clone(), g.id)).cloned();
        }
    }
    let mut fresh = automatic_plan(
        &plan.params,
        areas,
        &source,
        &Ownership::default(),
        &plan.meta,
    );
    fresh.edited_sheets = plan.edited_sheets.clone();
    fresh.edit_base = plan.edit_base.clone();
    fresh.unplaced = plan
        .unplaced
        .iter()
        .filter(|g| g.reason == UnplacedReason::Removed)
        .cloned()
        .collect();
    fresh.print_labels = plan.print_labels.clone();
    fresh.print_spots = plan.print_spots.clone();
    fresh.targets = plan.targets.clone();
    fresh.strays = plan.strays.clone();
    let automatic_order: Vec<_> = fresh.strips.iter().map(|s| s.sample.clone()).collect();
    let mut scales = state.scales.clone();
    for s in &locked {
        scales.insert(s.sample.clone(), sample_k(plan, s));
    }
    for (name, k) in scales {
        // Scale overrides participate in cutting, not just measurement: a finer
        // sample scale may need more context-preserving panels before packing.
        let subset: BTreeMap<_, _> = source
            .iter()
            .map(|(area, gs)| {
                (
                    area.clone(),
                    gs.iter()
                        .filter(|g| g.sample.as_deref() == Some(name.as_str()))
                        .cloned()
                        .collect(),
                )
            })
            .collect();
        let previous = automatic_plan(
            &plan.params,
            areas,
            &subset,
            &Ownership::default(),
            &plan.meta,
        );
        let params = SheetParams {
            um_per_mm: k,
            // Every input here was already a retained target. A new cut must
            // not turn a previously printed orphan into a stray.
            min_cluster_grains: 0,
            ..plan.params.clone()
        };
        let replacement =
            automatic_plan(&params, areas, &subset, &Ownership::default(), &plan.meta);
        fresh.cut_stats.cuts = fresh.cut_stats.cuts.saturating_sub(previous.cut_stats.cuts)
            + replacement.cut_stats.cuts;
        fresh.cut_stats.forced_cuts = fresh
            .cut_stats
            .forced_cuts
            .saturating_sub(previous.cut_stats.forced_cuts)
            + replacement.cut_stats.forced_cuts;
        fresh.cut_stats.clusters = fresh
            .cut_stats
            .clusters
            .saturating_sub(previous.cut_stats.clusters)
            + replacement.cut_stats.clusters;
        fresh.strips.retain(|s| s.sample != name);
        fresh.strips.extend(replacement.strips);
        set_scale(&mut fresh, &name, k);
    }
    for s in &mut fresh.strips {
        for b in &mut s.bands {
            let removed: Vec<_> = b
                .grains
                .iter()
                .filter(|id| owned.contains(&(s.area.clone(), **id)))
                .copied()
                .collect();
            b.grains
                .retain(|id| !owned.contains(&(s.area.clone(), *id)));
            if !removed.is_empty() {
                let all: Vec<_> = grains[&s.area].iter().collect();
                let mut repeated = b.repeated_um.clone().unwrap_or_else(|| {
                    piece(b, &grains[&s.area]).repeated(&all, fresh.params.pad_um)
                });
                for g in grains[&s.area].iter().filter(|g| removed.contains(&g.id)) {
                    let pad = fresh.params.pad_um;
                    let r = [
                        g.bbox_um[0] - pad,
                        g.bbox_um[1] - pad,
                        g.bbox_um[2] + pad,
                        g.bbox_um[3] + pad,
                    ];
                    if let Some(r) = clipped(r, b.mosaic_rect_um) {
                        repeated.push(r);
                    }
                }
                b.repeated_um = Some(repeated);
            }
        }
        s.bands.retain(|b| !b.grains.is_empty());
    }
    fresh.strips.retain(|s| !s.bands.is_empty());
    let mut names = state.order.clone();
    for sample in automatic_order {
        if !names.contains(&sample) {
            names.push(sample);
        }
    }
    let mut placed = locked.clone();
    let mut taken: Vec<_> = locked
        .iter()
        .filter(|s| !s.hidden)
        .map(|s| {
            let mut b = strip_block(s);
            b.rect_mm[0] = body(plan, s.sheet).body_rect_mm[0];
            b.rect_mm[2] = body(plan, s.sheet).body_rect_mm[2];
            b
        })
        .collect();
    let reserved: BTreeSet<_> = plan
        .locked_sheets
        .iter()
        .chain(plan.edited_sheets.iter())
        .copied()
        .collect();
    for &sheet in &reserved {
        taken.push(SheetBlock {
            sheet: sheet + 1,
            rect_mm: body(plan, sheet).body_rect_mm,
        });
    }
    fresh.cut_stats.header_mm = if locked.is_empty() && plan.locked_sheets.is_empty() {
        compact::heights(&fresh)
    } else {
        plan.cut_stats.header_mm
    };
    for name in names {
        let mut batch: Vec<_> = fresh
            .strips
            .iter()
            .filter(|s| s.sample == name)
            .cloned()
            .collect();
        for s in &mut batch {
            let k = sample_k(&fresh, s);
            relabel(s, k);
        }
        let mut reserve = taken.clone();
        for s in placed.iter().filter(|s| s.sample != name) {
            reserve.push(SheetBlock {
                sheet: s.sheet + 1,
                rect_mm: body(&fresh, s.sheet).body_rect_mm,
            });
        }
        let positions = packed::pack_rectangles(
            &batch.iter().map(|s| s.size_mm).collect::<Vec<_>>(),
            [body(&fresh, 0).body_rect_mm, body(&fresh, 1).body_rect_mm],
            &reserve,
        );
        for (mut s, p) in batch.into_iter().zip(positions) {
            s.sheet = p.sheet - 1;
            s.origin_mm = [p.rect_mm[0], p.rect_mm[1]];
            if placed.iter().any(|a| a.key == s.key) {
                s.key = state.child(&s.key)?;
            }
            for band in &mut s.bands {
                if placed
                    .iter()
                    .any(|a| a.bands.iter().any(|b| b.key == band.key))
                {
                    band.key = state.child(&band.key)?;
                }
            }
            taken.push(strip_block(&s));
            placed.push(s);
        }
    }
    fresh.strips = placed;
    fresh.locked_sheets = plan.locked_sheets.clone();
    fresh.lines = None;
    let count = fresh
        .strips
        .iter()
        .map(|s| s.sheet + 1)
        .chain(fresh.locked_sheets.iter().map(|s| s + 1))
        .max()
        .unwrap_or(1);
    bodies(&mut fresh, count);
    for &sheet in &reserved {
        if let (Some(body), Some(old)) = (
            fresh.sheet_bodies.get_mut(sheet),
            plan.sheet_bodies.get(sheet),
        ) {
            *body = old.clone();
        }
    }
    pages::compact_empty(&mut fresh);
    // Fresh context is the new baseline for reconciliation; locked bands keep
    // their previous repeated rectangles, not the regenerated cuts.
    for s in &fresh.strips {
        for b in &s.bands {
            let gs: Vec<_> = grains[&s.area]
                .iter()
                .filter(|g| fresh.targets[&s.area].contains(&g.id))
                .collect();
            state.original.insert(
                b.key.clone(),
                b.repeated_um.clone().unwrap_or_else(|| {
                    piece(b, &grains[&s.area]).repeated(&gs, fresh.params.pad_um)
                }),
            );
            state.edited.remove(&b.key);
        }
    }
    *plan = fresh;
    Ok(())
}
