//! Version 3 presentation edits. Source grains and mount geometry are read-only.
use super::*;
#[path = "editor_pages.rs"]
mod pages;
#[path = "editor_unplaced.rs"]
mod unplaced;
pub(super) use pages::{
    affected, mark_pages, move_page_metadata, prepare_page, remove_page, restore_unaffected,
    shift_page_metadata,
};
pub(super) use unplaced::seed_samples;
pub use unplaced::{UnplacedGrain, UnplacedReason};
#[path = "editor_locks.rs"]
mod locks;
#[path = "editor_replay.rs"]
mod replay;
#[path = "editor_rerun.rs"]
mod rerun;
pub(super) use locks::{guard, guard_reserved, restore_locked};
pub(super) use replay::{match_keys, replay};
use rerun::rerun;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum GrainDestination {
    Strip {
        strip: StripKey,
    },
    Sheet {
        sheet: usize,
        #[serde(default)]
        origin_mm: Option<[f64; 2]>,
    },
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum LockTarget {
    Sheet { sheet: usize },
    Strips { strips: Vec<StripKey> },
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct StripAnchor {
    pub key: StripKey,
    pub grains: Vec<uuid::Uuid>,
}

pub(super) fn is_new(edit: &StripEdit) -> bool {
    matches!(
        edit,
        StripEdit::MoveGrains { .. }
            | StripEdit::Place { .. }
            | StripEdit::OrderSamples { .. }
            | StripEdit::ScaleSample { .. }
            | StripEdit::ScaleSection { .. }
            | StripEdit::UnplaceGrains { .. }
            | StripEdit::RemoveSheet {
                move_content: true,
                ..
            }
            | StripEdit::Lock { .. }
            | StripEdit::Rerun {}
    )
}
fn fixed(plan: &SheetPlan, s: &SheetStrip) -> bool {
    s.locked || plan.locked_sheets.contains(&s.sheet)
}
/// Physical rows, independent of the original mount-row labels.
fn rows(plan: &SheetPlan, sheet: usize) -> Vec<Vec<usize>> {
    let mut indices: Vec<_> = plan
        .strips
        .iter()
        .enumerate()
        .filter(|(_, s)| !s.hidden && s.sheet == sheet)
        .map(|(i, _)| i)
        .collect();
    indices.sort_by(|&a, &b| {
        plan.strips[a].origin_mm[1]
            .total_cmp(&plan.strips[b].origin_mm[1])
            .then(plan.strips[a].origin_mm[0].total_cmp(&plan.strips[b].origin_mm[0]))
            .then(a.cmp(&b))
    });
    let mut out: Vec<Vec<usize>> = Vec::new();
    for i in indices {
        if out.last().is_some_and(|r| {
            (plan.strips[r[0]].origin_mm[1] - plan.strips[i].origin_mm[1]).abs() < 1e-7
        }) {
            out.last_mut().unwrap().push(i);
        } else {
            out.push(vec![i]);
        }
    }
    out
}
fn row_height(plan: &SheetPlan, row: &[usize]) -> f64 {
    row.iter()
        .map(|&i| arrange::size(&plan.strips[i])[1])
        .fold(0.0, f64::max)
}
fn gap(a: &SheetStrip, b: &SheetStrip) -> f64 {
    if a.area == b.area { PIECE_GAP_MM } else { 2.5 }
}
fn layout_rows(plan: &mut SheetPlan, sheet: usize, rows: &[Vec<usize>]) {
    for row in rows {
        for &i in row {
            if fixed(plan, &plan.strips[i]) {
                continue;
            }
            let k = sample_k(plan, &plan.strips[i]);
            measure(&mut plan.strips[i], k);
            if plan.strips[i].image_top_mm.is_none() && (plan.strips[i].transform.is_some() || plan.strips[i].section_references) {
                arrange::references(&mut plan.strips[i], k, &plan.params.spot_sizes_um);
            }
        }
    }
    let body = plan.sheet_bodies[sheet].body_rect_mm;
    let obstacles: Vec<_> = plan
        .strips
        .iter()
        .filter(|s| s.sheet == sheet && fixed(plan, s) && !s.hidden)
        .map(strip_block)
        .collect();
    let mut y = body[1];
    for (n, row) in rows.iter().filter(|r| !r.is_empty()).enumerate() {
        if row.iter().any(|&i| fixed(plan, &plan.strips[i])) {
            y = y.max(
                row.iter()
                    .map(|&i| plan.strips[i].origin_mm[1] + arrange::size(&plan.strips[i])[1] + 2.5)
                    .fold(y, f64::max),
            );
            continue;
        }
        let height = row_height(plan, row);
        // A row lock reserves its whole horizontal span, including empty slots.
        loop {
            let end = obstacles
                .iter()
                .filter(|b| y < b.rect_mm[3] + 2.5 - 1e-7 && y + height + 2.5 > b.rect_mm[1] + 1e-7)
                .map(|b| b.rect_mm[3] + 2.5)
                .max_by(f64::total_cmp);
            match end {
                Some(next) if next > y => y = next,
                _ => break,
            }
        }
        let mut x = body[0];
        for (j, &i) in row.iter().enumerate() {
            if j > 0 {
                x += gap(&plan.strips[row[j - 1]], &plan.strips[i]);
            }
            let s = &mut plan.strips[i];
            s.sheet = sheet;
            s.row = n;
            s.origin_mm = [x, y];
            x += arrange::size(s)[0];
        }
        y += height + 2.5;
    }
}
pub(super) fn reflow_sheets(plan: &mut SheetPlan, sheets: &[usize]) {
    for &sheet in sheets {
        if !plan.locked_sheets.contains(&sheet) {
            let r = rows(plan, sheet);
            layout_rows(plan, sheet, &r);
        }
    }
}
fn bounds(ids: &[uuid::Uuid], gs: &[Grain], pad: f64, limit: [f64; 2]) -> [f64; 4] {
    let mut r = [
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    ];
    for g in gs.iter().filter(|g| ids.contains(&g.id)) {
        for d in 0..2 {
            r[d] = r[d].min(g.bbox_um[d]);
            r[d + 2] = r[d + 2].max(g.bbox_um[d + 2]);
        }
    }
    for d in 0..2 {
        r[d] = (r[d] - pad).max(0.0);
        r[d + 2] = (r[d + 2] + pad).min(limit[d]);
    }
    r
}
fn remember(plan: &SheetPlan, state: &mut State, key: &StripKey) {
    if let Some(s) = plan.strips.iter().find(|s| s.key == *key) {
        state.touch(s);
    }
}

pub(super) fn apply(
    plan: &mut SheetPlan,
    edit: &StripEdit,
    areas: &[SheetArea],
    grains: &BTreeMap<String, Vec<Grain>>,
    state: &mut State,
    summary: &mut EditSummary,
) -> Result<(), String> {
    match edit {
        StripEdit::ScaleSection { strips, um_per_mm } => {
            let sheets: Vec<_> = strips
                .iter()
                .map(|key| strip(plan, key))
                .collect::<Result<Vec<_>, _>>()?
                .into_iter()
                .map(|i| {
                    state.touch(&plan.strips[i]);
                    plan.strips[i].sheet
                })
                .collect::<BTreeSet<_>>()
                .into_iter()
                .collect();
            sections::scale(plan, strips, *um_per_mm)?;
            reflow_sheets(plan, &sheets);
        }
        StripEdit::UnplaceGrains { area, grains } => unplaced::unplace(plan, area, grains, state)?,
        StripEdit::Lock { target, locked } => {
            match target {
                LockTarget::Sheet { sheet } => {
                    if *sheet >= plan.sheet_bodies.len() {
                        return Err("invalid sheet".into());
                    }
                    plan.locked_sheets.retain(|s| s != sheet);
                    if *locked {
                        plan.locked_sheets.push(*sheet);
                        plan.locked_sheets.sort_unstable();
                    }
                }
                LockTarget::Strips { strips } => {
                    if strips.is_empty() {
                        return Err("select a row".into());
                    }
                    let indices = strips
                        .iter()
                        .map(|k| strip(plan, k))
                        .collect::<Result<Vec<_>, _>>()?;
                    let sheet = plan.strips[indices[0]].sheet;
                    let row = rows(plan, sheet)
                        .into_iter()
                        .find(|r| r.contains(&indices[0]))
                        .ok_or("select a visible row")?;
                    if indices.iter().any(|i| !row.contains(i)) {
                        return Err("strips must belong to one row".into());
                    }
                    for i in row {
                        plan.strips[i].locked = *locked;
                    }
                }
            }
            summary.locks += 1;
        }
        StripEdit::Place {
            strip: key,
            sheet,
            row,
            index,
        } => {
            if *sheet >= plan.sheet_bodies.len() {
                return Err("invalid sheet".into());
            }
            let i = strip(plan, key)?;
            let source = plan.strips[i].sheet;
            let mut dest = rows(plan, *sheet);
            if *row > dest.len() {
                return Err("invalid row".into());
            }
            if *row == dest.len() {
                dest.push(Vec::new());
            }
            if dest[*row].iter().any(|&j| fixed(plan, &plan.strips[j])) {
                return Err("Row is locked".into());
            }
            for r in &mut dest {
                r.retain(|&j| j != i);
            }
            if *index > dest[*row].len() {
                return Err("invalid row index".into());
            }
            let k = sample_k(plan, &plan.strips[i]);
            relabel(&mut plan.strips[i], k);
            dest[*row].insert(*index, i);
            if source != *sheet {
                let mut old = rows(plan, source);
                for r in &mut old {
                    r.retain(|&j| j != i);
                }
                layout_rows(plan, source, &old);
            }
            layout_rows(plan, *sheet, &dest);
            remember(plan, state, key);
            summary.placements += 1;
        }
        StripEdit::MoveGrains {
            area,
            grains: ids,
            to,
        } => {
            let gs = grains.get(area).ok_or("area no longer exists")?;
            let selected: BTreeSet<_> = ids.iter().copied().collect();
            if selected.is_empty() {
                return Err("select grains".into());
            }
            let sample = state
                .samples
                .get(&(area.clone(), *selected.first().unwrap()))
                .ok_or("grain is not a print target")?
                .clone();
            for id in &selected {
                if !state.same_sample(area, *id, &sample) || !gs.iter().any(|g| g.id == *id) {
                    return Err("grains must belong to one sample".into());
                }
            }
            let a = areas
                .iter()
                .find(|a| a.rec.id == *area)
                .ok_or("area no longer exists")?;
            let size = a.img.display_size();
            let limit = [
                size[0] as f64 * a.img.um_per_px,
                size[1] as f64 * a.img.um_per_px,
            ];
            let template = unplaced::template(plan, area, &sample, ids, areas, grains)?;
            let k = sample_k(plan, &template);
            let (sheet, target, origin) = match to {
                GrainDestination::Strip { strip: key } => {
                    let i = strip(plan, key)?;
                    let s = &plan.strips[i];
                    if s.sample != sample {
                        return Err("destination belongs to another sample".into());
                    }
                    (s.sheet, Some(key.clone()), None)
                }
                GrainDestination::Sheet { sheet, origin_mm } => {
                    if *sheet >= plan.sheet_bodies.len()
                        || origin_mm.is_some_and(|xy| xy.iter().any(|v| !v.is_finite()))
                    {
                        return Err("invalid sheet or origin".into());
                    }
                    (*sheet, None, *origin_mm)
                }
            };
            // Capture a destination before removing now-empty source strips.
            let destination = target
                .as_ref()
                .and_then(|key| plan.strips.iter().find(|s| s.key == *key))
                .cloned();
            let cross_area = destination
                .as_ref()
                .filter(|s| s.area != *area)
                .map(|s| (s.origin_mm, s.size_mm));
            let mut touched_sheets = BTreeSet::from([sheet]);
            for s in plan.strips.iter_mut().filter(|s| s.area == *area) {
                if !s
                    .bands
                    .iter()
                    .any(|b| b.grains.iter().any(|id| selected.contains(id)))
                {
                    continue;
                }
                state.touch(s);
                touched_sheets.insert(s.sheet);
                for b in &mut s.bands {
                    if !b.grains.iter().any(|id| selected.contains(id)) {
                        continue;
                    }
                    b.grains.retain(|id| !selected.contains(id));
                    if !b.grains.is_empty() {
                        b.mosaic_rect_um = bounds(&b.grains, gs, plan.params.pad_um, limit);
                        b.core_um = b.mosaic_rect_um;
                        b.cuts.clear();
                        b.cut_sources.clear();
                        b.gap_after_um = None;
                        b.repeated_um = None;
                    }
                    state.edited.insert(b.key.clone());
                }
                s.bands.retain(|b| !b.grains.is_empty());
                reflow(s, k);
            }
            plan.strips.retain(|s| !s.bands.is_empty());
            let moved_ids: Vec<_> = selected.into_iter().collect();
            if let Some(dest) = destination.filter(|s| s.area == *area) {
                let destination_id = dest.bands.first().map(|b| items::band_id(&dest, b));
                let i = if let Some(i) = plan.strips.iter().position(|s| s.key == dest.key) {
                    i
                } else {
                    let mut s = dest;
                    s.bands.clear();
                    plan.strips.push(s);
                    plan.strips.len() - 1
                };
                let mut all = plan.strips[i]
                    .bands
                    .iter()
                    .flat_map(|b| b.grains.iter().copied())
                    .collect::<Vec<_>>();
                all.extend(&moved_ids);
                all.sort();
                all.dedup();
                let rect = bounds(&all, gs, plan.params.pad_um, limit);
                let mut band = template.bands[0].clone();
                band.item_id = destination_id;
                band.key = plan.strips[i]
                    .bands
                    .first()
                    .map_or_else(|| plan.strips[i].key.clone(), |b| b.key.clone());
                band.grains = all;
                band.mosaic_rect_um = rect;
                band.core_um = rect;
                band.cuts.clear();
                band.cut_sources.clear();
                band.gap_after_um = None;
                band.repeated_um = None;
                band.offset_mm = 0.0;
                state.edited.insert(band.key.clone());
                plan.strips[i].bands = vec![band];
                relabel(&mut plan.strips[i], k);
                state.touch(&plan.strips[i]);
            } else {
                let mut s = template.clone();
                let seed = strip_key(area, moved_ids.iter().copied());
                let mut key = seed.clone();
                // Avoid reusing an old source key during a sequence of grain drags.
                if plan
                    .strips
                    .iter()
                    .any(|s| s.key == key || s.bands.iter().any(|b| b.key == key))
                    || state.original.contains_key(&key)
                    || state.touched.contains(&key)
                {
                    key = state.child(&seed)?;
                }
                let rect = bounds(&moved_ids, gs, plan.params.pad_um, limit);
                let band = SheetBand {
                    item_id: None,
                    key: key.clone(),
                    offset_mm: 0.0,
                    grains: moved_ids,
                    mosaic_rect_um: rect,
                    core_um: rect,
                    cuts: vec![],
                    cut_sources: vec![],
                    gap_after_um: None,
                    repeated_um: None,
                };
                s.key = key.clone();
                s.sheet = sheet;
                s.bands = vec![band];
                s.locked = false;
                s.hidden = false;
                s.transform = None;
                s.section_um_per_mm = None;
                s.section_references = false;
                s.neighbours.clear();
                let r = rows(plan, sheet);
                let y = r
                    .last()
                    .map_or(plan.sheet_bodies[sheet].body_rect_mm[1], |r| {
                        plan.strips[r[0]].origin_mm[1] + row_height(plan, r) + 2.5
                    });
                s.origin_mm = origin
                    .or_else(|| cross_area.map(|(xy, size)| [xy[0] + size[0] + 2.5, xy[1]]))
                    .unwrap_or([plan.sheet_bodies[sheet].body_rect_mm[0], y]);
                relabel(&mut s, k);
                state.touch(&s);
                state.edited.insert(key);
                plan.strips.push(s);
            }
            if origin.is_none() {
                reflow_sheets(plan, &touched_sheets.into_iter().collect::<Vec<_>>());
            }
            plan.unplaced
                .retain(|g| g.area != *area || !ids.contains(&g.grain));
            summary.grain_moves += 1;
        }
        StripEdit::ScaleSample { sample, um_per_mm } => {
            if um_per_mm.is_some_and(|k| !k.is_finite() || k <= 0.0) {
                return Err("invalid sample scale".into());
            }
            if !plan.strips.iter().any(|s| &s.sample == sample) {
                return Err("sample no longer exists".into());
            }
            let k = um_per_mm.unwrap_or_else(|| {
                state
                    .baseline
                    .strips
                    .iter()
                    .find(|s| &s.sample == sample)
                    .map_or(state.baseline.um_per_mm, |s| sample_k(&state.baseline, s))
            });
            if um_per_mm.is_some() {
                state.scales.insert(sample.clone(), k);
            } else {
                state.scales.remove(sample);
            }
            set_scale(plan, sample, k);
            if plan
                .strips
                .iter()
                .filter(|s| &s.sample == sample)
                .any(|s| s.size_mm.iter().any(|v| !v.is_finite()))
            {
                return Err("invalid sample scale".into());
            }
            let sheets: Vec<_> = plan
                .strips
                .iter()
                .filter(|s| &s.sample == sample)
                .map(|s| s.sheet)
                .collect::<BTreeSet<_>>()
                .into_iter()
                .collect();
            reflow_sheets(plan, &sheets);
        }
        StripEdit::OrderSamples { samples } => {
            state.order = samples.clone();
            for s in &state.baseline.strips {
                if !state.order.contains(&s.sample) {
                    state.order.push(s.sample.clone());
                }
            }
            order_samples(plan, &state.order);
        }
        StripEdit::Rerun {} => rerun(plan, areas, grains, state)?,
        _ => unreachable!("version 3 operation"),
    }
    Ok(())
}

fn set_scale(plan: &mut SheetPlan, sample: &str, k: f64) {
    let previous = plan.sample_scales.get(sample).map_or(plan.um_per_mm, |s| s.um_per_mm);
    let info = plan
        .sample_scales
        .get(sample)
        .cloned()
        .or_else(|| plan.auto_scale.clone())
        .unwrap_or(AutoScale {
            um_per_mm: k,
            target_mm: 0.0,
            median_um: 0.0,
            p10_um: 0.0,
            limit: "manual".into(),
        });
    plan.sample_scales.insert(
        sample.into(),
        AutoScale {
            um_per_mm: k,
            ..info
        },
    );
    for s in plan.strips.iter_mut().filter(|s| s.sample == sample) {
        s.transform = s.section_um_per_mm.map(|section| arrange::PieceTransform {
            scale: k / section,
            rotation_deg: s.transform.map_or(0.0, |t| t.rotation_deg),
        });
        if s.image_top_mm.is_some() {
            let ratio = previous / k;
            s.size_mm[0] *= ratio;
            for b in &mut s.bands { b.offset_mm *= ratio; }
            relabel(s, k);
        } else {
            relabel(s, k);
            reflow(s, k);
        }
    }
}
fn order_samples(plan: &mut SheetPlan, requested: &[String]) {
    let mut names = requested.to_vec();
    for s in &plan.strips {
        if !names.contains(&s.sample) {
            names.push(s.sample.clone());
        }
    }
    let pinned: BTreeSet<_> = plan
        .locked_sheets
        .iter()
        .copied()
        .chain(plan.strips.iter().filter(|s| s.locked).map(|s| s.sheet))
        .collect();
    let mut sheets: Vec<_> = (0..plan.sheet_bodies.len())
        .filter(|i| !pinned.contains(i))
        .collect();
    sheets.sort_by_key(|sheet| {
        plan.strips
            .iter()
            .filter(|s| s.sheet == *sheet && !s.hidden)
            .filter_map(|s| names.iter().position(|n| n == &s.sample))
            .min()
            .unwrap_or(names.len())
    });
    let slots: Vec<_> = (0..plan.sheet_bodies.len())
        .filter(|i| !pinned.contains(i))
        .collect();
    for s in &mut plan.strips {
        if let Some(index) = sheets.iter().position(|old| *old == s.sheet) {
            s.sheet = slots[index];
        }
    }
    plan.strips.sort_by_key(|s| {
        names
            .iter()
            .position(|n| n == &s.sample)
            .unwrap_or(names.len())
    });
}

/// Balanced automatic samples can have different compact header heights.
/// Conversion to edited geometry must keep every unlocked image below the
/// measured header while preserving locked page geometry verbatim.
pub(super) fn ensure_headers(plan: &mut SheetPlan, before: &SheetPlan) {
    for sheet in 0..plan.sheet_bodies.len() {
        if plan.edited_sheets.contains(&sheet)
            || plan.locked_sheets.contains(&sheet)
            || plan.strips.iter().any(|s| s.sheet == sheet && s.locked)
        {
            if let Some(body) = before.sheet_bodies.get(sheet) {
                plan.sheet_bodies[sheet] = body.clone();
            }
            continue;
        }
        let min = plan
            .strips
            .iter()
            .filter(|s| s.sheet == sheet && !s.hidden)
            .map(|s| s.origin_mm[1])
            .min_by(f64::total_cmp);
        if let Some(min) = min {
            let shift = (plan.sheet_bodies[sheet].body_rect_mm[1] - min).max(0.0);
            for s in plan
                .strips
                .iter_mut()
                .filter(|s| s.sheet == sheet && !s.hidden)
            {
                s.origin_mm[1] += shift;
            }
        }
    }
}

/// Resize keeps the row topology, moving later unlocked rows down before
/// overflow is considered. Reordering and explicit free moves own their origins.
pub(super) fn finish_geometry(plan: &mut SheetPlan, edit: &StripEdit, changed: &BTreeSet<usize>) {
    if matches!(
        edit,
        StripEdit::Crop { .. }
            | StripEdit::Split { .. }
            | StripEdit::Separate { .. }
            | StripEdit::Label { .. }
            | StripEdit::ScaleSample { .. }
    ) {
        let sheets: Vec<_> = (0..plan.sheet_bodies.len())
            .filter(|sheet| !plan.edited_sheets.contains(sheet) || changed.contains(sheet))
            .collect();
        reflow_sheets(plan, &sheets);
    }
}

/// Push overflowing trailing rows to an unlocked continuation. A single row
/// larger than an empty body stays visible to the normal outside_body audit.
pub(super) fn cascade(plan: &mut SheetPlan, before: &SheetPlan) {
    let affected = pages::affected(plan, before);
    let mut sheet = 0;
    let limit = plan.sheet_bodies.len() + plan.strips.len() + 1;
    while sheet < plan.sheet_bodies.len() && sheet < limit {
        if plan.locked_sheets.contains(&sheet)
            || (plan.edited_sheets.contains(&sheet) && !affected.contains(&sheet))
        {
            sheet += 1;
            continue;
        }
        let r = rows(plan, sheet);
        let body = plan.sheet_bodies[sheet].body_rect_mm;
        let overflow = r.iter().position(|row| {
            row.iter().any(|&i| {
                !fixed(plan, &plan.strips[i])
                    && strip_block(&plan.strips[i]).rect_mm[3] > body[3] + 1e-7
            })
        });
        let Some(start) = overflow else {
            sheet += 1;
            continue;
        };
        let moving: Vec<_> = r[start..]
            .iter()
            .filter(|row| row.iter().all(|&i| !fixed(plan, &plan.strips[i])))
            .cloned()
            .collect();
        if moving.is_empty() {
            sheet += 1;
            continue;
        }
        // Oversized rows cannot be solved by allocating infinitely many pages.
        if moving
            .iter()
            .any(|row| row_height(plan, row) > body[3] - body[1] + 1e-7)
        {
            sheet += 1;
            continue;
        }
        let sample = plan.strips[moving[0][0]].sample.clone();
        let next = sheet + 1;
        let destination = if next < plan.sheet_bodies.len()
            && !plan.locked_sheets.contains(&next)
            && !plan.edited_sheets.contains(&next)
            && plan
                .strips
                .iter()
                .filter(|s| s.sheet == next && !s.hidden)
                .all(|s| s.sample == sample)
        {
            next
        } else {
            let n = plan.sheet_bodies.len();
            bodies(plan, n + 1);
            n
        };
        let mut dest = moving.clone();
        dest.extend(rows(plan, destination));
        layout_rows(plan, destination, &dest);
        sheet += 1;
    }
}
