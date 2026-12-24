//! Version 3 layout editor support.
use super::*;

pub(super) fn check_sheet(plan: &SheetPlan, sheet: usize) -> Result<(), String> {
    if plan.locked_sheets.contains(&sheet) {
        Err("Sheet is locked".into())
    } else {
        Ok(())
    }
}
fn check_strip(plan: &SheetPlan, key: &StripKey) -> Result<(), String> {
    let s = plan
        .strips
        .iter()
        .find(|s| s.key == *key || s.bands.iter().any(|b| b.key == *key))
        .ok_or_else(missing)?;
    check_sheet(plan, s.sheet)?;
    if s.locked {
        Err("Row is locked".into())
    } else {
        Ok(())
    }
}
fn check_destination(
    plan: &SheetPlan,
    sheet: usize,
    origin: [f64; 2],
    key: &StripKey,
) -> Result<(), String> {
    for s in plan
        .strips
        .iter()
        .filter(|s| s.sheet == sheet && s.locked && !s.hidden && s.key != *key)
    {
        if origin[1] >= s.origin_mm[1] - 1e-7
            && origin[1] < s.origin_mm[1] + s.size_mm[1] + 2.5 - 1e-7
        {
            return Err("Row is locked".into());
        }
    }
    Ok(())
}
/// Guard old operations too: a crop, hide or legacy repack cannot bypass locks.
pub(in super::super) fn guard(plan: &SheetPlan, edit: &StripEdit) -> Result<(), String> {
    match edit {
        StripEdit::Lock { .. } | StripEdit::Rerun {} => {}
        StripEdit::Move {
            strip,
            sheet,
            origin_mm,
        } => {
            check_strip(plan, strip)?;
            check_sheet(plan, *sheet)?;
            if let Some(origin) = origin_mm {
                check_destination(plan, *sheet, *origin, strip)?;
            }
        }
        StripEdit::Place { strip, sheet, .. } => {
            check_strip(plan, strip)?;
            check_sheet(plan, *sheet)?;
        }
        StripEdit::Crop { band, .. } | StripEdit::Split { band, .. } => check_strip(plan, band)?,
        StripEdit::Separate { strip }
        | StripEdit::Label { strip, .. }
        | StripEdit::Hide { strip }
        | StripEdit::Show { strip } => check_strip(plan, strip)?,
        StripEdit::Join { band_a, band_b } => {
            check_strip(plan, band_a)?;
            check_strip(plan, band_b)?;
        }
        StripEdit::MoveGrains { area, grains, to } => {
            for s in &plan.strips {
                if &s.area == area
                    && s.bands
                        .iter()
                        .any(|b| b.grains.iter().any(|id| grains.contains(id)))
                {
                    check_strip(plan, &s.key)?;
                }
            }
            match to {
                GrainDestination::Strip { strip } => check_strip(plan, strip)?,
                GrainDestination::Sheet { sheet, origin_mm } => {
                    check_sheet(plan, *sheet)?;
                    if let Some(origin) = origin_mm {
                        check_destination(
                            plan,
                            *sheet,
                            *origin,
                            &StripKey {
                                area: area.clone(),
                                grains_hash: String::new(),
                                split: 0,
                            },
                        )?;
                    }
                }
            }
        }
        StripEdit::ScaleSection { strips, .. } => {
            for key in strips {
                check_strip(plan, key)?;
            }
        }
        StripEdit::UnplaceGrains { area, grains } => {
            for s in &plan.strips {
                if s.area == *area
                    && s.bands
                        .iter()
                        .any(|b| b.grains.iter().any(|id| grains.contains(id)))
                {
                    check_strip(plan, &s.key)?;
                }
            }
        }
        StripEdit::ScaleSample { sample, .. } => {
            for s in plan.strips.iter().filter(|s| &s.sample == sample) {
                check_strip(plan, &s.key)?;
            }
        }
        StripEdit::Transform { pieces } | StripEdit::TransformPage {pieces} => {
            for p in pieces {
                check_strip(plan, &p.strip)?;
                check_sheet(plan, p.sheet)?;
                check_destination(plan, p.sheet, p.origin_mm, &p.strip)?;
            }
        }
        StripEdit::AutoArrange { strips } | StripEdit::AutoArrangePage {strips} => {
            for key in strips {
                check_strip(plan, key)?;
            }
        }
        StripEdit::AddSheet { .. } => {}
        StripEdit::RemoveSheet { sheet, .. } => check_sheet(plan, *sheet)?,
        StripEdit::MoveSheet { from, to } => {
            if *from >= plan.sheet_bodies.len() || *to >= plan.sheet_bodies.len() {
                return Err("invalid sheet".into());
            }
            for s in plan
                .strips
                .iter()
                .filter(|s| (*from).min(*to) <= s.sheet && s.sheet <= (*from).max(*to))
            {
                check_strip(plan, &s.key)?;
            }
            for sheet in (*from).min(*to)..=(*from).max(*to) {
                check_sheet(plan, sheet)?;
            }
        }
        StripEdit::OrderSamples { .. } => {}
        StripEdit::Repack {} | StripEdit::Arrange {} => {
            for s in &plan.strips {
                check_strip(plan, &s.key)?;
            }
            if !plan.locked_sheets.is_empty() {
                return Err("Sheet is locked".into());
            }
        }
    }
    Ok(())
}

/// A free-position move must not enter the reserved span of a locked row,
/// even when its origin lies above the row or in unused horizontal space.
pub(in super::super) fn guard_reserved(
    before: &SheetPlan,
    plan: &SheetPlan,
    edit: &StripEdit,
) -> Result<(), String> {
    if matches!(
        edit,
        StripEdit::Lock { .. }
            | StripEdit::Rerun {}
            | StripEdit::AddSheet { .. }
            | StripEdit::RemoveSheet { .. }
            | StripEdit::MoveSheet { .. }
    ) {
        return Ok(());
    }
    for s in plan.strips.iter().filter(|s| !s.hidden && !fixed(plan, s)) {
        if before.strips.iter().any(|old| old == s) {
            continue;
        }
        check_sheet(before, s.sheet)?;
        let r = strip_block(s).rect_mm;
        if before
            .strips
            .iter()
            .filter(|locked| locked.locked && !locked.hidden && locked.sheet == s.sheet)
            .any(|locked| {
                let b = strip_block(locked).rect_mm;
                r[1] < b[3] + 2.5 - 1e-7 && r[3] + 2.5 > b[1] + 1e-7
            })
        {
            return Err("Row is locked".into());
        }
    }
    Ok(())
}

/// Later housekeeping must never alter a locked block's crop, scale, placement,
/// label, repeated context or row identity.
pub(in super::super) fn restore_locked(plan: &mut SheetPlan, before: &SheetPlan, edit: &StripEdit) {
    if matches!(edit, StripEdit::Rerun {}) {
        // Removing blank pages renumbers the survivors; restore geometry using
        // stable strip keys, never the old numeric index.
        let mut remap: BTreeMap<usize, usize> = before
            .locked_sheets
            .iter()
            .copied()
            .zip(plan.locked_sheets.iter().copied())
            .collect();
        for old in before
            .strips
            .iter()
            .filter(|s| fixed(before, s) || before.edited_sheets.contains(&s.sheet))
        {
            if let Some(current) = plan.strips.iter_mut().find(|s| s.key == old.key) {
                let sheet = current.sheet;
                remap.insert(old.sheet, sheet);
                *current = old.clone();
                current.sheet = sheet;
            }
        }
        for (old, new) in remap {
            if let (Some(body), Some(saved)) =
                (plan.sheet_bodies.get_mut(new), before.sheet_bodies.get(old))
            {
                *body = saved.clone();
                body.sheet = new + 1;
            }
        }
        return;
    }
    if matches!(
        edit,
        StripEdit::Lock { .. }
            | StripEdit::AddSheet { .. }
            | StripEdit::RemoveSheet { .. }
            | StripEdit::MoveSheet { .. }
    ) {
        return;
    }
    for s in before.strips.iter().filter(|s| fixed(before, s)) {
        if let Some(current) = plan.strips.iter_mut().find(|a| a.key == s.key) {
            *current = s.clone();
        }
    }
    for &sheet in &before.locked_sheets {
        if let (Some(a), Some(b)) = (
            plan.sheet_bodies.get_mut(sheet),
            before.sheet_bodies.get(sheet),
        ) {
            *a = b.clone();
        }
    }
}
