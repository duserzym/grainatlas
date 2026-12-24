//! Explicit pages and hand-edited page preservation.
use super::*;

pub(in super::super) fn prepare_page(
    plan: &mut SheetPlan,
    edit: &StripEdit,
    summary: &mut EditSummary,
) -> Result<(), String> {
    let n = plan.sheet_bodies.len();
    let requested = match edit {
        StripEdit::Move { sheet, .. }
        | StripEdit::Place { sheet, .. }
        | StripEdit::RemoveSheet {
            sheet,
            move_content: true,
        } => Some(*sheet),
        StripEdit::MoveGrains {
            to: GrainDestination::Sheet { sheet, .. },
            ..
        }
        | StripEdit::Lock {
            target: LockTarget::Sheet { sheet },
            ..
        } => Some(*sheet),
        StripEdit::Transform { pieces } | StripEdit::TransformPage { pieces } => pieces.iter().map(|p| p.sheet).max(),
        StripEdit::MoveSheet { from, to } => Some((*from).max(*to)),
        _ => None,
    };
    if let Some(sheet) = requested {
        if sheet > n {
            return Err("invalid sheet".into());
        }
        if sheet == n {
            bodies(plan, n + 1);
            summary.sheets_added += 1;
        }
    }
    Ok(())
}
pub(in super::super) fn shift_page_metadata(plan: &mut SheetPlan, at: usize, insert: bool) {
    if !plan.sheet_keys.is_empty() {
        if insert {
            let key=items::new_page_key(plan);plan.sheet_keys.insert(at,key);
        } else if at<plan.sheet_keys.len() {plan.sheet_keys.remove(at);}
    }
    if insert {
        for s in &mut plan.edited_sheets {
            if *s >= at {
                *s += 1;
            }
        }
    } else {
        plan.edited_sheets.retain(|s| *s != at);
        for s in &mut plan.edited_sheets {
            if *s > at {
                *s -= 1;
            }
        }
    }
}
pub(in super::super) fn move_page_metadata(plan: &mut SheetPlan, from: usize, to: usize) {
    if from<plan.sheet_keys.len() && to<plan.sheet_keys.len() {let key=plan.sheet_keys.remove(from);plan.sheet_keys.insert(to,key);}
    let remap = |sheet: usize| {
        if sheet == from {
            to
        } else if from < to && from < sheet && sheet <= to {
            sheet - 1
        } else if from > to && to <= sheet && sheet < from {
            sheet + 1
        } else {
            sheet
        }
    };
    for sheet in &mut plan.edited_sheets {
        *sheet = remap(*sheet);
    }
    for sheet in &mut plan.locked_sheets {
        *sheet = remap(*sheet);
    }
    plan.edited_sheets.sort_unstable();
    plan.locked_sheets.sort_unstable();
}
pub(in super::super) fn affected(plan: &SheetPlan, before: &SheetPlan) -> BTreeSet<usize> {
    let mut out = BTreeSet::new();
    for s in &plan.strips {
        if before.strips.iter().find(|old| old.key == s.key) != Some(s) {
            out.insert(s.sheet);
            if let Some(old) = before.strips.iter().find(|old| old.key == s.key) {
                out.insert(old.sheet);
            }
        }
    }
    for old in &before.strips {
        if !plan.strips.iter().any(|s| s.key == old.key) {
            out.insert(old.sheet);
        }
    }
    out
}
pub(in super::super) fn mark_pages(plan: &mut SheetPlan, before: &SheetPlan, edit: &StripEdit) {
    if matches!(
        edit,
        StripEdit::Rerun {} | StripEdit::Lock { .. } | StripEdit::AddSheet { .. }
    ) {
        return;
    }
    let changed = affected(plan, before);
    plan.edited_sheets
        .extend(changed.into_iter().filter(|i| *i < plan.sheet_bodies.len()));
    plan.edited_sheets.sort_unstable();
    plan.edited_sheets.dedup();
}
/// Housekeeping on another page cannot rewrite paper geometry on a hand-edited
/// page. The explicitly targeted operation may still edit that page.
pub(in super::super) fn restore_unaffected(
    plan: &mut SheetPlan,
    before: &SheetPlan,
    edit: &StripEdit,
    changed: &BTreeSet<usize>,
) {
    if matches!(
        edit,
        StripEdit::AddSheet { .. }
            | StripEdit::RemoveSheet { .. }
            | StripEdit::MoveSheet { .. }
            | StripEdit::OrderSamples { .. }
    ) {
        return;
    }
    for &sheet in &before.edited_sheets {
        if changed.contains(&sheet) {
            continue;
        }
        for old in before.strips.iter().filter(|s| s.sheet == sheet) {
            if let Some(s) = plan.strips.iter_mut().find(|s| s.key == old.key) {
                *s = old.clone();
            }
        }
        if let (Some(s), Some(old)) = (
            plan.sheet_bodies.get_mut(sheet),
            before.sheet_bodies.get(sheet),
        ) {
            *s = old.clone();
        }
    }
}
/// A one-page packing probe never alters the existing contents or allocates a
/// page. Locked rows reserve their full width, including empty slots.
pub(super) fn free_position(
    plan: &SheetPlan,
    sheet: usize,
    size: [f64; 2],
    exclude: &BTreeSet<StripKey>,
) -> Option<[f64; 2]> {
    if plan.locked_sheets.contains(&sheet) {
        return None;
    }
    let b = plan.sheet_bodies.get(sheet)?.body_rect_mm;
    let taken: Vec<_> = plan
        .strips
        .iter()
        .filter(|s| s.sheet == sheet && !s.hidden && !exclude.contains(&s.key))
        .map(|s| {
            let mut block = strip_block(s);
            block.sheet = 1;
            if s.locked {
                block.rect_mm[0] = b[0];
                block.rect_mm[2] = b[2];
            }
            block
        })
        .collect();
    let placed = packed::pack_rectangles(&[size], [b, b], &taken).remove(0);
    (placed.sheet == 1 && contains(b, placed.rect_mm))
        .then_some([placed.rect_mm[0], placed.rect_mm[1]])
}
pub(in super::super) fn remove_page(
    plan: &mut SheetPlan,
    sheet: usize,
    summary: &mut EditSummary,
) -> Result<(), String> {
    let n = plan.sheet_bodies.len();
    if sheet >= n {
        return Err("invalid sheet".into());
    }
    if n == 1 && !plan.strips.iter().any(|s| s.sheet == sheet) {
        return Err("cannot remove the last sheet".into());
    }
    if plan.locked_sheets.contains(&sheet) {
        return Err("Sheet is locked".into());
    }
    if plan.strips.iter().any(|s| s.sheet == sheet && s.locked) {
        return Err("Row is locked".into());
    }
    let moving: Vec<_> = plan
        .strips
        .iter()
        .enumerate()
        .filter(|(_, s)| s.sheet == sheet)
        .map(|(i, _)| i)
        .collect();
    for i in moving {
        let candidates = (0..sheet)
            .rev()
            .chain(sheet + 1..plan.sheet_bodies.len())
            .collect::<Vec<_>>();
        let found = candidates.into_iter().find_map(|dest| {
            if plan.locked_sheets.contains(&dest) {
                return None;
            }
            let mut probe = plan.clone();
            probe.strips[i].sheet = dest;
            sections::sync(&mut probe);
            // A section key can grow other bands. Do not silently resize a hand
            // edited destination or put a new key on top of its existing bands.
            if plan
                .strips
                .iter()
                .zip(&probe.strips)
                .enumerate()
                .any(|(j, (old, new))| j != i && old.sheet == dest && old != new)
            {
                return None;
            }
            let exclude = BTreeSet::from([probe.strips[i].key.clone()]);
            free_position(&probe, dest, arrange::size(&probe.strips[i]), &exclude)
                .map(|xy| (dest, xy))
        });
        let (dest, xy) = found.unwrap_or_else(|| {
            let dest = plan.sheet_bodies.len();
            bodies(plan, dest + 1);
            (
                dest,
                [
                    plan.sheet_bodies[dest].body_rect_mm[0],
                    plan.sheet_bodies[dest].body_rect_mm[1],
                ],
            )
        });
        plan.strips[i].sheet = dest;
        plan.strips[i].origin_mm = xy;
        plan.edited_sheets.push(dest);
    }
    for s in &mut plan.strips {
        if s.sheet > sheet {
            s.sheet -= 1;
        }
    }
    plan.locked_sheets.retain(|s| *s != sheet);
    for s in &mut plan.locked_sheets {
        if *s > sheet {
            *s -= 1;
        }
    }
    shift_page_metadata(plan, sheet, false);
    let count = plan.sheet_bodies.len() - 1;
    bodies(plan, count);
    summary.sheets_removed += 1;
    Ok(())
}
/// Remove unlocked blanks on explicit rerun. Page numbers change, while the
/// protected page content retains its exact paper coordinates and crop.
pub(super) fn compact_empty(plan: &mut SheetPlan) {
    let mut remove: Vec<_> = (0..plan.sheet_bodies.len())
        .filter(|sheet| {
            !plan.locked_sheets.contains(sheet)
                && !plan.strips.iter().any(|s| s.sheet == *sheet && !s.hidden)
        })
        .collect();
    remove.reverse();
    for sheet in remove {
        if plan.sheet_bodies.len() == 1 {
            break;
        }
        for s in &mut plan.strips {
            if s.sheet > sheet {
                s.sheet -= 1;
            }
        }
        for s in &mut plan.locked_sheets {
            if *s > sheet {
                *s -= 1;
            }
        }
        shift_page_metadata(plan, sheet, false);
        plan.sheet_bodies.remove(sheet);
        for (i, body) in plan.sheet_bodies.iter_mut().enumerate() {
            body.sheet = i + 1;
        }
    }
}
