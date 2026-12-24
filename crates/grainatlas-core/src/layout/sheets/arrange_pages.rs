//! Arrange uses the content on each page, never another page's tallest key.
use super::*;

pub(super) fn body(plan: &SheetPlan, sheet: usize) -> SheetBody {
    let samples = plan
        .strips
        .iter()
        .filter(|s| s.sheet == sheet && !s.hidden)
        .map(|s| &s.sample)
        .collect::<BTreeSet<_>>()
        .len();
    if plan.params.template.is_some() {
        return items::body(&plan.params, plan.paper_mm, sheet, samples);
    }
    let header = if plan.params.planner_version >= 2 {
        match plan.params.header.as_str() {
            "none" => 0.0,
            "full" => FULL_HEADER_MM,
            _ => 5.0 * samples.max(1) as f64,
        }
    } else {
        compact::heights(plan)[usize::from(sheet > 0)]
    };
    let m = plan.params.margin_mm;
    SheetBody {
        sheet: sheet + 1,
        header_mm: header,
        body_rect_mm: [
            m,
            m + header + 1.0,
            plan.paper_mm[0] - m,
            plan.paper_mm[1] - m - FOOTER_MM,
        ],
    }
}
pub(super) fn no_room(sheet: usize) -> String {
    format!(
        "Page {} has no room for the taller header. Make a piece smaller or move one to another page.",
        sheet + 1
    )
}

pub(super) fn overlap(sheet: usize) -> String {
    format!(
        "Page {} has overlapping pieces. Move them apart or move one to another page.",
        sheet + 1
    )
}

pub(super) fn does_not_fit(sheet: usize) -> String {
    format!(
        "Page {} does not fit the selected pieces below its header. Make them smaller or move one to another page.",
        sheet + 1
    )
}

fn protected(plan: &SheetPlan, s: &SheetStrip, hand: &BTreeSet<StripKey>) -> bool {
    s.locked
        || plan.locked_sheets.contains(&s.sheet)
        || hand.contains(&s.key)
        || s.bands.iter().any(|b| hand.contains(&b.key))
}

/// Resolve references before clamping or packing, including ordinary sections.
/// A neighbouring hand placement or lock cannot silently acquire new geometry.
pub(super) fn references(
    plan: &mut SheetPlan,
    before: &SheetPlan,
    selected: &BTreeSet<StripKey>,
    pages: &BTreeSet<usize>,
    hand: &BTreeSet<StripKey>,
) -> Result<(), String> {
    sections::sync(plan);
    restore_other_pages(plan, before, pages);
    for old in before
        .strips
        .iter()
        .filter(|s| !selected.contains(&s.key) && protected(before, s, hand))
    {
        if plan.strips.iter().find(|s| s.key == old.key) != Some(old) {
            return Err(format!(
                "Page {} needs different section references. Move the selected piece to another page or Auto-arrange the affected pieces.",
                old.sheet + 1
            ));
        }
    }
    Ok(())
}

/// Validate only geometry this edit can invalidate, using the renderer's exact
/// rectangles. Historical defects on untouched pieces are not new refusals.
pub(super) fn validate(plan: &SheetPlan, before: &SheetPlan) -> Result<(), String> {
    let previous: BTreeMap<_, _> = before.strips.iter().map(|s| (&s.key, s)).collect();
    let mut pages: BTreeMap<_, Vec<_>> = BTreeMap::new();
    for s in plan.strips.iter().filter(|s| !s.hidden) {
        let changed = previous.get(&s.key).copied() != Some(s);
        pages.entry(s.sheet).or_default().push((s, changed));
    }
    for (sheet, pieces) in pages {
        let body_changed = plan.sheet_bodies.get(sheet).map(|b| b.body_rect_mm)
            != before.sheet_bodies.get(sheet).map(|b| b.body_rect_mm);
        if !body_changed && !pieces.iter().any(|(_, changed)| *changed) {
            continue;
        }
        let rects: Vec<_> = pieces.iter().map(|(s, _)| strip_block(s).rect_mm).collect();
        for (i, (_, changed)) in pieces.iter().enumerate() {
            if (*changed || body_changed)
                && !plan
                    .sheet_bodies
                    .get(sheet)
                    .is_some_and(|b| contains(b.body_rect_mm, rects[i]))
            {
                return Err(format!(
                    "Page {} has a piece outside its body. Make it smaller or move it inside the page.",
                    sheet + 1
                ));
            }
            // Only changed pieces need collision probes, even on a page with
            // many untouched pieces. Check each changed pair just once.
            if *changed
                && pieces.iter().enumerate().any(|(j, (_, other_changed))| {
                    i != j && (!*other_changed || j > i) && packed::overlaps(rects[i], rects[j])
                })
            {
                return Err(overlap(sheet));
            }
        }
    }
    Ok(())
}

/// Guard/key errors also identify the page of the failed page-local action.
pub(super) fn refusal(plan: &SheetPlan, edit: &StripEdit, reason: String) -> String {
    if reason.starts_with("Page ") {
        return reason;
    }
    let sheet = match edit {
        StripEdit::Transform { pieces } | StripEdit::TransformPage { pieces } => {
            pieces.iter().find_map(|p| {
                let old = plan.strips.iter().find(|s| s.key == p.strip);
                if reason.contains("locked") {
                    old.filter(|s| s.locked || plan.locked_sheets.contains(&s.sheet))
                        .map(|s| s.sheet)
                        .or_else(|| plan.locked_sheets.contains(&p.sheet).then_some(p.sheet))
                } else {
                    Some(p.sheet)
                }
            })
        }
        StripEdit::AutoArrange { strips } | StripEdit::AutoArrangePage { strips } => {
            strips.iter().find_map(|key| {
                plan.strips
                    .iter()
                    .find(|s| {
                        &s.key == key
                            && (!reason.contains("locked")
                                || s.locked
                                || plan.locked_sheets.contains(&s.sheet))
                    })
                    .map(|s| s.sheet)
            })
        }
        _ => None,
    }
    .unwrap_or(0);
    if reason.contains("locked") {
        format!(
            "Page {} has a locked piece or page. Unlock it before arranging these pieces.",
            sheet + 1
        )
    } else {
        format!(
            "Page {} cannot place the selected pieces. Select pieces on an existing page and use a valid position and size.",
            sheet + 1
        )
    }
}

/// Only automatic neighbours can yield space. Move them as one rigid group;
/// the selected piece is clamped separately to retain its requested drop.
pub(super) fn reserve_headers(
    plan: &mut SheetPlan,
    before: &SheetPlan,
    selected: &BTreeSet<StripKey>,
    pages: &BTreeSet<usize>,
    hand_placed: &BTreeSet<StripKey>,
) -> Result<(), String> {
    for &sheet in pages {
        let body = body(plan, sheet);
        let top = body.body_rect_mm[1];
        // A shorter header releases paper without changing anyone's position.
        if before
            .sheet_bodies
            .get(sheet)
            .is_some_and(|b| top <= b.body_rect_mm[1] + 1e-7)
        {
            plan.sheet_bodies[sheet] = body;
            continue;
        }
        let neighbours: Vec<_> = plan
            .strips
            .iter()
            .enumerate()
            .filter(|(_, s)| s.sheet == sheet && !s.hidden && !selected.contains(&s.key))
            .map(|(i, _)| i)
            .collect();
        let protected = |s: &SheetStrip| {
            s.locked
                || before.locked_sheets.contains(&sheet)
                || hand_placed.contains(&s.key)
                || s.bands.iter().any(|b| hand_placed.contains(&b.key))
        };
        if neighbours
            .iter()
            .any(|&i| protected(&plan.strips[i]) && plan.strips[i].origin_mm[1] < top - 1e-7)
        {
            return Err(no_room(sheet));
        }
        let moving: Vec<_> = neighbours
            .iter()
            .copied()
            .filter(|&i| !protected(&plan.strips[i]))
            .collect();
        let shift = moving
            .iter()
            .map(|&i| top - plan.strips[i].origin_mm[1])
            .fold(0.0, f64::max);
        if shift > 1e-7 {
            let moving_keys: BTreeSet<_> =
                moving.iter().map(|&i| plan.strips[i].key.clone()).collect();
            for &i in &moving {
                let mut rect = strip_block(&plan.strips[i]).rect_mm;
                rect[1] += shift;
                rect[3] += shift;
                if !contains(body.body_rect_mm, rect)
                    || neighbours.iter().any(|&j| {
                        !moving_keys.contains(&plan.strips[j].key)
                            && packed::overlaps(rect, strip_block(&plan.strips[j]).rect_mm)
                    })
                {
                    return Err(no_room(sheet));
                }
            }
            for i in moving {
                plan.strips[i].origin_mm[1] += shift;
            }
        }
        plan.sheet_bodies[sheet] = body;
    }
    Ok(())
}

pub(super) fn restore_other_pages(
    plan: &mut SheetPlan,
    before: &SheetPlan,
    changed: &BTreeSet<usize>,
) {
    for old in &before.strips {
        if !changed.contains(&old.sheet)
            && let Some(s) = plan.strips.iter_mut().find(|s| s.key == old.key)
        {
            *s = old.clone();
        }
    }
    for (sheet, body) in before.sheet_bodies.iter().enumerate() {
        if !changed.contains(&sheet)
            && let Some(current) = plan.sheet_bodies.get_mut(sheet)
        {
            *current = body.clone();
        }
    }
}

/// First-free MaxRects probes use each candidate page's actual sample rows.
/// A refused probe cannot move a neighbour, and a locked/hand-placed piece is
/// always an obstacle. Pending selected pieces do not reserve old positions.
pub(super) fn auto_arrange(
    plan: &mut SheetPlan,
    keys: &[StripKey],
    state: &State,
) -> Result<(), String> {
    let before = plan.clone();
    let mut next = before.clone();
    let mut indices = Vec::new();
    for key in keys {
        let i = strip(&next, key)?;
        if !next.strips[i].hidden && !indices.contains(&i) {
            indices.push(i);
        }
    }
    let selected: BTreeSet<_> = indices
        .iter()
        .map(|&i| next.strips[i].key.clone())
        .collect();
    let mut hand = state.hand_placed.clone();
    for &i in &indices {
        hand.remove(&next.strips[i].key);
        for b in &next.strips[i].bands {
            hand.remove(&b.key);
        }
    }
    for &i in &indices {
        let s = &mut next.strips[i];
        s.transform = Some(arrange::PieceTransform::default());
        s.shares_gap_with = None;
        s.labelled = true;
    }
    clear_shared_gaps(&mut next, &selected);
    refresh_notes(&mut next);
    for (s, old) in next.strips.iter_mut().zip(&before.strips) {
        if !selected.contains(&s.key) {
            *s = old.clone();
        }
    }
    let page_limit = next.sheet_bodies.len() + next.strips.len();
    for &i in &indices {
        let s = &mut next.strips[i];
        let note = vec![format!("continues on sheet {page_limit}"); s.neighbours.len()].join(" · ");
        s.size_mm[0] = s.size_mm[0].max(text_w(&note, 1.9, false));
        s.hidden = true;
    }
    for &i in &indices {
        let mut placed = None;
        for sheet in 0..=next.sheet_bodies.len() {
            if next.locked_sheets.contains(&sheet) {
                continue;
            }
            let mut probe = next.clone();
            probe.strips[i].sheet = sheet;
            probe.strips[i].hidden = false;
            if sheet == probe.sheet_bodies.len() {
                probe.sheet_bodies.push(body(&probe, sheet));
                if !probe.sheet_keys.is_empty() {
                    let key = items::new_page_key(&mut probe);
                    probe.sheet_keys.push(key);
                }
            }
            // Only the current piece is excluded: earlier packed pieces keep
            // their positions, as do all selected pieces already placed here.
            let current = BTreeSet::from([probe.strips[i].key.clone()]);
            let pages = BTreeSet::from([sheet, next.strips[i].sheet]);
            if references(&mut probe, &next, &selected, &pages, &hand).is_err() {
                continue;
            }
            if reserve_headers(
                &mut probe,
                &before,
                &current,
                &BTreeSet::from([sheet]),
                &hand,
            )
            .is_err()
            {
                continue;
            }
            let bounds = probe.sheet_bodies[sheet].body_rect_mm;
            let taken: Vec<_> = probe
                .strips
                .iter()
                .enumerate()
                .filter(|(j, s)| *j != i && !s.hidden && s.sheet == sheet)
                .map(|(_, s)| {
                    let mut b = strip_block(s);
                    b.sheet = 1;
                    if s.locked {
                        b.rect_mm[0] = bounds[0];
                        b.rect_mm[2] = bounds[2];
                    }
                    b
                })
                .collect();
            let block =
                packed::pack_rectangles(&[probe.strips[i].size_mm], [bounds, bounds], &taken)
                    .remove(0);
            if block.sheet == 1 && contains(bounds, block.rect_mm) {
                probe.strips[i].origin_mm = [block.rect_mm[0], block.rect_mm[1]];
                if validate(&probe, &before).is_err() {
                    continue;
                }
                placed = Some(probe);
                break;
            }
        }
        next = placed.ok_or_else(|| does_not_fit(before.strips[i].sheet))?;
    }
    let changed = editor::affected(&next, &before);
    for &sheet in &changed {
        next.sheet_bodies[sheet] = body(&next, sheet);
    }
    restore_other_pages(&mut next, &before, &changed);
    validate(&next, &before)?;
    *plan = next;
    Ok(())
}

/// Placement ownership is replay state, keyed by piece, never by page or the
/// presence of an affine transform (automatic packing creates those too).
pub(super) fn remember_placement(
    hand: &mut BTreeSet<StripKey>,
    before: &SheetPlan,
    plan: &SheetPlan,
    edit: &StripEdit,
) {
    let owners: Vec<_> = before
        .strips
        .iter()
        .filter(|s| hand.contains(&s.key) || s.bands.iter().any(|b| hand.contains(&b.key)))
        .collect();
    for s in &plan.strips {
        if owners.iter().any(|old| {
            old.area == s.area
                && (old.key == s.key
                    || old.bands.iter().any(|b| {
                        s.bands.iter().any(|a| {
                            a.key == b.key || a.grains.iter().any(|g| b.grains.contains(g))
                        })
                    }))
        }) {
            hand.insert(s.key.clone());
        }
    }
    match edit {
        StripEdit::Transform { pieces } => hand.extend(pieces.iter().map(|p| p.strip.clone())),
        StripEdit::Move { strip, .. } | StripEdit::Place { strip, .. } => {
            hand.insert(strip.clone());
        }
        StripEdit::MoveGrains { .. } | StripEdit::ScaleSection { .. } => {
            hand.extend(
                plan.strips
                    .iter()
                    .filter(|s| before.strips.iter().find(|b| b.key == s.key) != Some(s))
                    .map(|s| s.key.clone()),
            );
        }
        StripEdit::AutoArrange { strips } => {
            for key in strips {
                hand.remove(key);
                if let Some(s) = plan.strips.iter().find(|s| &s.key == key) {
                    for b in &s.bands {
                        hand.remove(&b.key);
                    }
                }
            }
        }
        StripEdit::Arrange {} | StripEdit::Rerun {} => hand.clear(),
        StripEdit::Separate { strip } => {
            if hand.remove(strip) {
                hand.extend(
                    plan.strips
                        .iter()
                        .filter(|s| !before.strips.iter().any(|b| b.key == s.key))
                        .map(|s| s.key.clone()),
                );
            }
        }
        _ => {}
    }
    hand.retain(|key| {
        plan.strips
            .iter()
            .any(|s| s.key == *key || s.bands.iter().any(|b| b.key == *key))
    });
}
