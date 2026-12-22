//! Conservative area-level validation against the original tiles. No stored pixels are changed.
use super::*;

/// Deterministic masks inferred from raw pixels only. Registered outlines are never edited.
fn foreground(v: f32) -> bool {
    v.is_finite() && (0.08..=1.0).contains(&v)
}

fn median(v: &mut [f32]) -> f32 {
    if v.is_empty() {
        return 0.0;
    }
    let k = v.len() / 2;
    v.select_nth_unstable_by(k, f32::total_cmp);
    v[k]
}

pub(super) fn sparse_black(t: &Gray) -> bool {
    let mut black = 0;
    let mut grain = 0;
    let mut n = 0;
    for &v in t.px.iter().step_by(7) {
        black += usize::from(v <= 0.035);
        grain += usize::from(foreground(v));
        n += 1;
    }
    n > 0 && black * 2 > n && grain > 0
}

fn components(t: &Gray) -> Vec<Vec<usize>> {
    let mut seen = vec![false; t.px.len()];
    let mut out = Vec::new();
    for start in 0..t.px.len() {
        if seen[start] || !foreground(t.px[start]) {
            continue;
        }
        seen[start] = true;
        let mut cells = vec![start];
        let mut at = 0;
        while at < cells.len() {
            let j = cells[at];
            at += 1;
            let (x, y) = (j % t.w, j / t.w);
            for next in [
                x.checked_sub(1).map(|_| j - 1),
                (x + 1 < t.w).then_some(j + 1),
                y.checked_sub(1).map(|_| j - t.w),
                (y + 1 < t.h).then_some(j + t.w),
            ]
            .into_iter()
            .flatten()
            {
                if !seen[next] && foreground(t.px[next]) {
                    seen[next] = true;
                    cells.push(next);
                }
            }
        }
        if cells.len() >= 16 {
            out.push(cells);
        }
    }
    out
}

fn edges(pl: &Placement, i: usize) -> Vec<(bool, usize)> {
    let t = &pl.tiles[i];
    let mut out = Vec::new();
    for (j, q) in pl.tiles.iter().enumerate() {
        if i == j
            || q.failed
            || t.x.max(q.x) >= (t.x + t.w as i64).min(q.x + q.w as i64)
            || t.y.max(q.y) >= (t.y + t.h as i64).min(q.y + q.h as i64)
        {
            continue;
        }
        for (vertical, p, n) in [
            (true, q.x - t.x, t.w),
            (true, q.x + q.w as i64 - t.x, t.w),
            (false, q.y - t.y, t.h),
            (false, q.y + q.h as i64 - t.y, t.h),
            (
                true,
                (t.x.max(q.x) + (t.x + t.w as i64).min(q.x + q.w as i64)) / 2 - t.x,
                t.w,
            ),
            (
                false,
                (t.y.max(q.y) + (t.y + t.h as i64).min(q.y + q.h as i64)) / 2 - t.y,
                t.h,
            ),
        ] {
            if p >= 3 && p + 3 < n as i64 {
                out.push((vertical, p as usize));
            }
        }
    }
    out.sort_unstable();
    out.dedup();
    out
}

fn step(t: &Gray, cells: &[usize], vertical: bool, edge: usize) -> Option<f32> {
    let (mut left, mut right) = (Vec::new(), Vec::new());
    for &k in cells {
        let p = if vertical { k % t.w } else { k / t.w };
        if p >= edge.saturating_sub(3) && p < edge {
            left.push(t.px[k]);
        }
        if p >= edge && p < edge + 3 {
            right.push(t.px[k]);
        }
    }
    if left.len() < 6 || right.len() < 6 {
        return None;
    }
    let (a, b) = (median(&mut left), median(&mut right));
    Some((a - b).abs() / ((a + b) * 0.5).max(0.04))
}

fn edge_windows(
    t: &Gray,
    cells: &[usize],
    vertical: bool,
    edge: usize,
) -> std::collections::BTreeMap<usize, Vec<usize>> {
    let mut windows = std::collections::BTreeMap::<usize, Vec<usize>>::new();
    for &k in cells {
        let (across, along) = if vertical {
            (k % t.w, k / t.w)
        } else {
            (k / t.w, k % t.w)
        };
        if across >= edge.saturating_sub(3) && across < edge + 3 {
            windows.entry(along / 8).or_default().push(k);
        }
    }
    windows
}

/// Maximum relative row/column median step at every known tile edge, overlap centre and
/// beam-band boundary inside each raw bright component. Values are fractions, not grey levels.
/// Component and edge records let a caller see a local regression hidden by an area RMS.
#[derive(Clone, Debug, Serialize)]
pub struct GrainSeamStep {
    pub tile: usize,
    pub component: usize,
    pub vertical: bool,
    pub edge: usize,
    pub window: usize,
    pub plain: f32,
    pub corrected: f32,
}

pub fn grain_seam_steps(pl: &Placement, raw: &[Gray], corrected: &[Gray]) -> Vec<GrainSeamStep> {
    let mut out = Vec::new();
    for i in 0..raw.len() {
        if pl.tiles[i].failed {
            continue;
        }
        out.extend(tile_steps(pl, i, &raw[i], &corrected[i]));
    }
    out
}
fn tile_steps(pl: &Placement, i: usize, raw: &Gray, corrected: &Gray) -> Vec<GrainSeamStep> {
    let mut out = Vec::new();
    for (component, cells) in components(raw).iter().enumerate() {
        for (vertical, edge) in edges(pl, i) {
            for (window, cells) in edge_windows(raw, cells, vertical, edge) {
                if let (Some(plain), Some(after)) = (
                    step(raw, &cells, vertical, edge),
                    step(corrected, &cells, vertical, edge),
                ) {
                    out.push(GrainSeamStep {
                        tile: i,
                        component,
                        vertical,
                        edge,
                        window,
                        plain,
                        corrected: after,
                    });
                }
            }
        }
    }
    out
}

/// Grain steps in the final blend, including both directions of each physical tile/band
/// boundary and overlap centre. The mask comes from the plain blend, never the candidate.
pub fn mosaic_grain_seam_steps(
    pl: &Placement,
    plain: &Gray,
    corrected: &Gray,
) -> Vec<GrainSeamStep> {
    mosaic_grain_seam_steps_at(pl, plain, corrected, &[])
}

/// Also certify the actual ownership seams from both blends, rather than assuming a
/// seam follows an overlap centre. Extra windows use the same coordinates as `seam_windows`.
pub fn mosaic_grain_seam_steps_at(
    pl: &Placement,
    plain: &Gray,
    corrected: &Gray,
    seam_windows: &[(bool, usize, usize)],
) -> Vec<GrainSeamStep> {
    let mut locations = Vec::new();
    for (i, t) in pl.tiles.iter().enumerate() {
        if t.failed {
            continue;
        }
        for (vertical, e) in edges(pl, i) {
            let world = e as i64 + if vertical { t.x } else { t.y };
            let n = if vertical { plain.w } else { plain.h };
            if world >= 3 && world + 3 < n as i64 {
                locations.push((vertical, world as usize));
            }
        }
        for (vertical, e, n) in [
            (true, t.x, plain.w),
            (true, t.x + t.w as i64, plain.w),
            (false, t.y, plain.h),
            (false, t.y + t.h as i64, plain.h),
        ] {
            if e >= 3 && e + 3 < n as i64 {
                locations.push((vertical, e as usize));
            }
        }
    }
    locations.sort_unstable();
    locations.dedup();
    let mut extra =
        std::collections::BTreeMap::<(bool, usize), std::collections::BTreeSet<usize>>::new();
    for &(vertical, edge, window) in seam_windows {
        let n = if vertical { plain.w } else { plain.h };
        if edge >= 3 && edge + 3 < n && locations.binary_search(&(vertical, edge)).is_err() {
            extra.entry((vertical, edge)).or_default().insert(window);
        }
    }
    locations.extend(extra.keys().copied());
    locations.sort_unstable();
    let mut out = Vec::new();
    for (component, cells) in components(plain).iter().enumerate() {
        for &(vertical, edge) in &locations {
            for (window, cells) in edge_windows(plain, cells, vertical, edge) {
                if extra
                    .get(&(vertical, edge))
                    .is_some_and(|ws| !ws.contains(&window))
                {
                    continue;
                }
                if let (Some(a), Some(b)) = (
                    step(plain, &cells, vertical, edge),
                    step(corrected, &cells, vertical, edge),
                ) {
                    out.push(GrainSeamStep {
                        tile: 0,
                        component,
                        vertical,
                        edge,
                        window,
                        plain: a,
                        corrected: b,
                    });
                }
            }
        }
    }
    out
}

#[derive(Clone, Default)]
pub(super) struct Plan {
    pub plain: bool,
    pub reason: Option<String>,
    // Validated changes are sparse grain pixels, not a second tile or mosaic cache.
    patches: Vec<Vec<(usize, f32)>>,
}
impl Plan {
    pub fn is_plain(&self) -> bool {
        self.plain && self.patches.iter().all(Vec::is_empty)
    }
    pub fn apply(&self, i: usize, raw: &Gray, candidate: impl FnOnce() -> Gray) -> Gray {
        let mut out = if self.plain { raw.clone() } else { candidate() };
        if let Some(patches) = self.patches.get(i) {
            for &(k, v) in patches {
                out.px[k] = v;
            }
        }
        out
    }
}

/// Apply a bounded multiplicative band only with paired observations of the same raw grain.
/// Even pixels fit the ratio; odd pixels are held out. The known band edge must cross that
/// component and its within-grain step must improve on BOTH populations. Epoxy never trains it.
fn bands(
    pl: &Placement,
    i: usize,
    raw: &Gray,
    load: &impl Fn(usize) -> crate::Result<Gray>,
    ctl: &crate::Ctl,
) -> crate::Result<Gray> {
    let mut out = raw.clone();
    let t = &pl.tiles[i];
    let cs = components(raw);
    for (j, q) in pl.tiles.iter().enumerate() {
        if i == j || q.failed {
            continue;
        }
        let (x0, y0, x1, y1) = (
            t.x.max(q.x),
            t.y.max(q.y),
            (t.x + t.w as i64).min(q.x + q.w as i64),
            (t.y + t.h as i64).min(q.y + q.h as i64),
        );
        if x0 >= x1 || y0 >= y1 {
            continue;
        }
        ctl.check()?;
        let reference = load(j)?;
        // A reference can span a third tile's exposure band and see both sides of a grain.
        let mut xs = vec![x0, x1];
        let mut ys = vec![y0, y1];
        for tile in &pl.tiles {
            for x in [tile.x, tile.x + tile.w as i64] {
                if x > x0 && x < x1 {
                    xs.push(x);
                }
            }
            for y in [tile.y, tile.y + tile.h as i64] {
                if y > y0 && y < y1 {
                    ys.push(y);
                }
            }
        }
        xs.sort_unstable();
        xs.dedup();
        ys.sort_unstable();
        ys.dedup();
        for rect in ys
            .windows(2)
            .flat_map(|y| xs.windows(2).map(move |x| (x[0], y[0], x[1], y[1])))
        {
            let (x0, y0, x1, y1) = rect;
            for cells in &cs {
                let mut ratios = Vec::new();
                let mut held = Vec::new();
                let mut pixels = Vec::new();
                for &k in cells {
                    let (x, y) = (t.x + (k % raw.w) as i64, t.y + (k / raw.w) as i64);
                    if x < x0 || x >= x1 || y < y0 || y >= y1 {
                        continue;
                    }
                    let r = reference.px[(y - q.y) as usize * q.w + (x - q.x) as usize];
                    let v = raw.px[k];
                    if !foreground(r) || r >= 0.98 || v >= 0.98 {
                        continue;
                    }
                    let pair = (v, r);
                    if ((k % raw.w) + (k / raw.w)).is_multiple_of(2) {
                        ratios.push(r / v);
                    } else {
                        held.push(pair);
                    }
                    pixels.push(k);
                }
                if ratios.len() < 16 || held.len() < 16 {
                    continue;
                }
                let gain = median(&mut ratios);
                if !(2.0 / 3.0..=1.5).contains(&gain) || (gain - 1.0).abs() < 0.005 {
                    continue;
                }
                let (before, after) = held.iter().fold((0.0f64, 0.0f64), |(a, b), &(v, r)| {
                    (
                        a + (v - r).powi(2) as f64,
                        b + (v * gain - r).powi(2) as f64,
                    )
                });
                if after >= before * 0.8 {
                    continue;
                }
                let mut trial = out.clone();
                for &k in &pixels {
                    trial.px[k] = raw.px[k] * gain;
                }
                let mut improved = false;
                let mut safe = true;
                for (vertical, edge) in edges(pl, i) {
                    // Test each half separately: the held-out half cannot be rescued by its fit half.
                    for (_, window) in edge_windows(raw, cells, vertical, edge) {
                        for parity in [0, 1] {
                            let subset: Vec<_> = window
                                .iter()
                                .copied()
                                .filter(|k| ((k % raw.w) + (k / raw.w)) % 2 == parity)
                                .collect();
                            if let (Some(a), Some(b)) = (
                                step(raw, &subset, vertical, edge),
                                step(&trial, &subset, vertical, edge),
                            ) {
                                safe &= b <= a + 0.0001;
                                improved |= b + 0.005 < a;
                            }
                        }
                    }
                }
                if safe && improved {
                    out = trial;
                }
            }
        }
    }
    Ok(out)
}

/// Check each component, not an average of unrelated grains or black epoxy. Loading at most
/// two raw and two corrected tiles keeps the export path bounded as well as the canvas path.
fn validate(
    pl: &Placement,
    load: &impl Fn(usize) -> crate::Result<Gray>,
    corrected: &impl Fn(usize) -> crate::Result<Gray>,
    ctl: &crate::Ctl,
) -> crate::Result<Option<&'static str>> {
    let (mut before, mut after, mut count) = (0.0f64, 0.0f64, 0usize);

    for (i, t) in pl.tiles.iter().enumerate() {
        ctl.check()?;
        let raw = load(i)?;
        let out = corrected(i)?;
        if raw
            .px
            .iter()
            .zip(&out.px)
            .any(|(&v, &c)| foreground(v) && !(2.0 / 3.0..=1.5).contains(&(c / v)))
        {
            return Ok(Some("grain gain exceeds safe bounds"));
        }
        if raw.px.iter().zip(&out.px).any(|(&v, &c)| {
            foreground(v) && ((v >= 0.98 && (c - v).abs() > 0.00001) || (v < 0.98 && c >= 0.998))
        }) {
            return Ok(Some("grain highlights are unsupported or would clip"));
        }
        if out.px.iter().any(|v| !v.is_finite()) {
            return Ok(Some("non-finite correction"));
        }
        for e in tile_steps(pl, i, &raw, &out) {
            if e.corrected > e.plain + 0.0001 {
                return Ok(Some("grain edge would become stronger"));
            }
        }
        let cs = components(&raw);
        let mut support = vec![0usize; cs.len()];
        for (j, q) in pl.tiles.iter().enumerate() {
            if i == j {
                continue;
            }
            let (x0, y0, x1, y1) = (
                t.x.max(q.x),
                t.y.max(q.y),
                (t.x + t.w as i64).min(q.x + q.w as i64),
                (t.y + t.h as i64).min(q.y + q.h as i64),
            );
            if x0 >= x1 || y0 >= y1 {
                continue;
            }
            let raw_b = load(j)?;
            let out_b = corrected(j)?;
            for (component, cells) in cs.iter().enumerate() {
                let (mut a, mut b, mut n) = (0.0f64, 0.0f64, 0usize);
                for &k in cells {
                    let (x, y) = (t.x + (k % raw.w) as i64, t.y + (k / raw.w) as i64);
                    if x < x0 || x >= x1 || y < y0 || y >= y1 {
                        continue;
                    }
                    let l = (y - q.y) as usize * q.w + (x - q.x) as usize;
                    if !foreground(raw_b.px[l]) {
                        continue;
                    }
                    let scale = ((raw.px[k] + raw_b.px[l]) * 0.5).max(0.04);
                    if (out.px[k] - out_b.px[l]).abs() > (raw.px[k] - raw_b.px[l]).abs() + 0.0001 {
                        return Ok(Some("grain seam would become stronger"));
                    }
                    a += ((raw.px[k] - raw_b.px[l]) / scale).powi(2) as f64;
                    b += ((out.px[k] - out_b.px[l]) / scale).powi(2) as f64;
                    n += 1;
                }
                if n >= 16 {
                    if b > a + 1e-8 * n as f64 {
                        return Ok(Some("grain overlap would become worse"));
                    }
                    before += a;
                    after += b;
                    count += n;
                    support[component] += n;
                }
            }
        }
        for (cells, n) in cs.iter().zip(support) {
            if n < 16
                && cells
                    .iter()
                    .any(|&k| (raw.px[k] - out.px[k]).abs() > 0.00001)
            {
                return Ok(Some("too few matching pixels in a grain"));
            }
        }
    }
    if count == 0 || after >= before * 0.99 || before / (count.max(1) as f64) < 1e-8 {
        return Ok(Some("no verified grain improvement"));
    }
    Ok(None)
}

pub(super) fn plan(
    pl: &Placement,
    load: &impl Fn(usize) -> crate::Result<Gray>,
    candidate: &impl Fn(usize) -> crate::Result<Gray>,
    p: &PhotometricParams,
    gain: &[f32],
    ctl: &crate::Ctl,
) -> crate::Result<Plan> {
    if gain
        .iter()
        .any(|g| !g.is_finite() || !(2.0 / 3.0..=1.5).contains(g))
    {
        return Ok(Plan {
            plain: true,
            reason: Some("Plain stitching: tile gain exceeds safe bounds.".into()),
            patches: vec![],
        });
    }
    if p.model == GainModel::None && !p.background && p.overrides.is_empty() {
        return Ok(Plan {
            plain: true,
            reason: Some("Plain stitching: lighting correction is off.".into()),
            patches: vec![],
        });
    }
    if p.background && p.background_params.edge_steps {
        let mut banded = Plan {
            plain: true,
            reason: Some("Plain stitching; verified grain exposure bands corrected.".into()),
            patches: vec![vec![]; pl.tiles.len()],
        };
        for (i, patches) in banded.patches.iter_mut().enumerate() {
            ctl.check()?;
            let raw = load(i)?;
            let out = bands(pl, i, &raw, load, ctl)?;
            *patches = raw
                .px
                .iter()
                .zip(out.px)
                .enumerate()
                .filter_map(|(k, (&a, b))| (a != b).then_some((k, b)))
                .collect();
        }
        if !banded.is_plain()
            && validate(
                pl,
                load,
                &|i| {
                    let raw = load(i)?;
                    Ok(banded.apply(i, &raw, || raw.clone()))
                },
                ctl,
            )?
            .is_none()
        {
            return Ok(banded);
        }
    }
    if let Some(reason) = validate(pl, load, candidate, ctl)? {
        return Ok(Plan {
            plain: true,
            reason: Some(format!("Plain stitching: {reason}.")),
            patches: vec![],
        });
    }
    Ok(Plan::default())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Low overlap, black epoxy and a zoned grain wholly inside each tile: no evidence that
    /// the grain's bright centre is illumination. Formerly the mode/field fit followed it.
    fn sparse() -> (Placement, Vec<Gray>) {
        let (w, h, pitch) = (160, 120, 144);
        let tiles = (0..6)
            .map(|i| crate::mosaic::TilePlacement {
                index: i,
                x: (i * pitch) as i64,
                y: 0,
                w,
                h,
                prior: [(i * pitch) as f64, 0.0],
                pos: [(i * pitch) as f64, 0.0],
                drift: [0.0; 2],
                failed: false,
            })
            .collect();
        let pl = Placement {
            tiles,
            pairs: vec![],
            width: 5 * pitch + w,
            height: h,
            rms_residual: 0.0,
            max_residual: 0.0,
        };
        let images = (0..6)
            .map(|_| Gray {
                w,
                h,
                px: (0..w * h)
                    .map(|k| {
                        let dx = k % w;
                        let dy = k / w;
                        let r = ((dx as f32 - 80.0).powi(2) + (dy as f32 - 60.0).powi(2)).sqrt();
                        if r < 24.0 {
                            0.35 + 0.4 * (1.0 - r / 24.0)
                        } else {
                            0.005 + 0.025 * dx as f32 / w as f32
                        }
                    })
                    .collect(),
            })
            .collect();
        (pl, images)
    }

    #[test]
    fn sparse_zoning_requires_plain_pixels() {
        let (pl, raw) = sparse();
        let mut p = PhotometricParams::default();
        p.background_params.cell = 16;
        let mut old = p.clone();
        old.grain_guard = false;
        let (before, _) = correct(&pl, &raw, &old);
        let old_error: f32 = before
            .iter()
            .zip(&raw)
            .flat_map(|(a, b)| a.px.iter().zip(&b.px))
            .filter(|(_, b)| **b > 0.1)
            .map(|(a, b)| (a - b).abs())
            .sum();
        assert!(old_error > 1.0, "fixture must reproduce the old distortion");
        let (out, result) = correct(&pl, &raw, &p);
        let error: f32 = out
            .iter()
            .zip(&raw)
            .flat_map(|(a, b)| a.px.iter().zip(&b.px))
            .filter(|(_, b)| **b > 0.1)
            .map(|(a, b)| (a - b).abs())
            .sum();
        eprintln!("sparse zoned grains: absolute error {old_error:.6} -> {error:.6}");
        assert_eq!(
            error, 0.0,
            "unsupported illumination must preserve the plain image"
        );
        assert!(
            result
                .fallback
                .as_deref()
                .is_some_and(|s| s.starts_with("Plain stitching:"))
        );
    }
    fn band_fixture(vertical: bool) -> (Placement, Vec<Gray>) {
        let (w, h) = (160, 160);
        let positions = [0, 128, 80];
        let tiles = positions
            .iter()
            .enumerate()
            .map(|(i, &p)| crate::mosaic::TilePlacement {
                index: i,
                x: if vertical { p } else { 0 },
                y: if vertical { 0 } else { p },
                w,
                h,
                prior: [0.0; 2],
                pos: [0.0; 2],
                drift: [0.0; 2],
                failed: false,
            })
            .collect();
        let mut pl = Placement {
            tiles,
            pairs: vec![],
            width: if vertical { 288 } else { w },
            height: if vertical { h } else { 288 },
            rms_residual: 0.0,
            max_residual: 0.0,
        };
        for a in 0..3 {
            for b in a + 1..3 {
                pl.pairs.push(crate::mosaic::PairResult {
                    a,
                    b,
                    dir: if vertical { "h" } else { "v" }.into(),
                    prior: [0.0; 2],
                    measured: None,
                    psr: 20.0,
                    used: true,
                    residual: 0.0,
                });
            }
        }
        let raw = pl
            .tiles
            .iter()
            .enumerate()
            .map(|(i, t)| Gray {
                w,
                h,
                px: (0..w * h)
                    .map(|k| {
                        let (x, y) = (t.x + (k % w) as i64, t.y + (k / w) as i64);
                        let (along, across) = if vertical { (x, y) } else { (y, x) };
                        let r = ((along as f32 - 140.0).powi(2) + (across as f32 - 80.0).powi(2))
                            .sqrt();
                        if r < 32.0 {
                            let zone = 0.38 + 0.10 * (r / 10.0).sin();
                            zone * if i == 0 && along >= 128 { 1.3 } else { 1.0 }
                        } else {
                            0.0
                        }
                    })
                    .collect(),
            })
            .collect();
        (pl, raw)
    }

    #[test]
    fn verified_grain_band_patches_still_allow_epoxy_only_levelling() {
        let (pl,mut raw)=band_fixture(true);
        for (i,g)in raw.iter_mut().enumerate() {for v in &mut g.px {if *v==0.0 {*v=[2.,5.,8.][i]/255.;}}}
        let p=PhotometricParams {model:GainModel::None,epoxy_level:true,..Default::default()};
        let (_,photo)=correct_ctl(&pl,&raw,&p,&crate::Ctl::NONE).unwrap();
        assert!(!photo.plain_stitching,"retain the verified grain-band patches");
        assert!(photo.plain_background,"background still comes from plain tiles");
        let prepared=streaming::prepare(&pl,&|i:usize|Ok(raw[i].clone()),&p,Some(&photo),&crate::Ctl::NONE).unwrap();
        assert!(prepared.epoxy.is_some());
    }

    #[test]
    fn grain_only_multiplicative_bands_use_held_out_pixels_in_both_directions() {
        for vertical in [false, true] {
            let (pl, raw) = band_fixture(vertical);
            let mut p = PhotometricParams {
                model: GainModel::None,
                ..Default::default()
            };
            let (on, result) = correct(&pl, &raw, &p);
            p.background_params.edge_steps = false;
            let (off, _) = correct(&pl, &raw, &p);
            assert!(off.iter().zip(&raw).all(|(a, b)| a.px == b.px));
            let steps = grain_seam_steps(&pl, &raw, &on);
            let before = steps.iter().map(|e| e.plain).fold(0.0f32, f32::max);
            let after = steps.iter().map(|e| e.corrected).fold(0.0f32, f32::max);
            eprintln!(
                "band {vertical}: max grain step {before:.6} -> {after:.6}; {:?}",
                result.fallback
            );
            assert!(
                on.iter().zip(&off).any(|(a, b)| a.to_u8() != b.to_u8()),
                "edge-steps must change grain pixels"
            );
            assert!(steps.iter().all(|e| e.corrected <= e.plain + 0.0001));
            assert!(after < before * 0.5);
            let mut default = PhotometricParams::default();
            let (default_on, _) = correct(&pl, &raw, &default);
            default.background_params.edge_steps = false;
            let (default_off, _) = correct(&pl, &raw, &default);
            assert!(
                default_on
                    .iter()
                    .zip(&default_off)
                    .any(|(a, b)| a.to_u8() != b.to_u8()),
                "the default joint recipe must honour the switch"
            );
            let load = |i: usize| Ok(raw[i].clone());
            let streamed = streaming::prepare(
                &pl,
                &load,
                &PhotometricParams {
                    model: GainModel::None,
                    ..Default::default()
                },
                None,
                &crate::Ctl::NONE,
            )
            .unwrap();
            for i in 0..raw.len() {
                assert_eq!(on[i].px, streamed.apply(i, &raw[i]).px);
            }
        }
    }

    #[test]
    fn a_band_that_fits_only_training_pixels_is_rejected() {
        let (pl, mut raw) = band_fixture(false);
        for k in 0..raw[0].px.len() {
            if k / 160 >= 128 && ((k % 160) + (k / 160)) % 2 == 1 {
                raw[0].px[k] /= 1.3;
            }
        }
        let p = PhotometricParams {
            model: GainModel::None,
            ..Default::default()
        };
        let (out, _) = correct(&pl, &raw, &p);
        assert!(out.iter().zip(&raw).all(|(a, b)| a.px == b.px));
    }

    #[test]
    fn validated_constant_illumination_gain_is_kept_and_bounded() {
        let (mut pl, mut raw) = band_fixture(true);
        pl.tiles.truncate(2);
        raw.truncate(2);
        pl.pairs.retain(|p| p.b < 2);
        for (i, g) in raw.iter_mut().enumerate() {
            for (k, v) in g.px.iter_mut().enumerate() {
                if *v > 0.08 {
                    if i == 0 && k % 160 >= 128 {
                        *v /= 1.3;
                    }
                    *v *= if i == 0 { 0.9 } else { 1.1 };
                }
            }
        }
        let p = PhotometricParams {
            model: GainModel::Gain,
            background: false,
            ..Default::default()
        };
        let (out, result) = correct(&pl, &raw, &p);
        eprintln!(
            "gain overlap: {:.6} -> {:.6}; {:?}",
            result.overlap_rms_before, result.overlap_rms_after, result.fallback
        );
        assert!(result.fallback.is_none());
        assert!(result.gain.iter().all(|g| (2.0 / 3.0..=1.5).contains(g)));
        let load = |i: usize| Ok(raw[i].clone());
        let a = validate(&pl, &load, &|i| Ok(out[i].clone()), &crate::Ctl::NONE).unwrap();
        assert!(a.is_none());
        assert!(result.overlap_rms_after < result.overlap_rms_before * 0.2);
    }

    #[test]
    fn aggregate_improvement_cannot_hide_one_worse_grain_edge() {
        let (pl, raw) = band_fixture(false);
        let mut candidate = raw.clone();
        // Repair most of the band but create a new straight 5 % edge in another section.
        for k in 0..candidate[0].px.len() {
            if k / 160 >= 128 {
                candidate[0].px[k] /= 1.3;
            }
            if k / 160 >= 144 {
                candidate[0].px[k] *= 1.05;
            }
        }
        let before = overlap_metrics(&pl, &raw, 8).0;
        let after = overlap_metrics(&pl, &candidate, 8).0;
        assert!(
            after < before,
            "aggregate RMS must improve in this counterexample"
        );
        let load = |i: usize| Ok(raw[i].clone());
        assert!(
            validate(&pl, &load, &|i| Ok(candidate[i].clone()), &crate::Ctl::NONE)
                .unwrap()
                .is_some()
        );
    }

    #[test]
    fn ownership_seams_away_from_overlap_centres_are_also_checked() {
        for vertical in [false, true] {
            let (pl, _) = band_fixture(vertical);
            let plain = Gray::filled(pl.width, pl.height, 0.4);
            let mut candidate = plain.clone();
            for (k, v) in candidate.px.iter_mut().enumerate() {
                let across = if vertical { k % plain.w } else { k / plain.w };
                if across >= 136 {
                    *v *= 1.05;
                }
            }
            assert!(
                mosaic_grain_seam_steps(&pl, &plain, &candidate)
                    .iter()
                    .all(|e| e.corrected <= e.plain + 0.0001)
            );
            let measured =
                mosaic_grain_seam_steps_at(&pl, &plain, &candidate, &[(vertical, 136, 8)]);
            assert!(
                measured
                    .iter()
                    .any(|e| e.edge == 136 && e.window == 8 && e.corrected > e.plain + 0.04)
            );
        }
    }

    #[test]
    fn old_saved_recipes_reopen_without_changing_their_pixels() {
        let (pl, raw) = sparse();
        let mut json = serde_json::to_value(PhotometricParams::default()).unwrap();
        json.as_object_mut().unwrap().remove("grain_guard");
        let mut old: PhotometricParams = serde_json::from_value(json).unwrap();
        assert!(!old.grain_guard);
        old.background_params.cell = 16;
        let (a, _) = correct(&pl, &raw, &old);
        old.background_params.edge_steps = false;
        let (b, _) = correct(&pl, &raw, &old);
        assert!(a.iter().zip(&b).all(|(a, b)| a.to_u8() == b.to_u8()));
        let load = |i: usize| Ok(raw[i].clone());
        let prepared = streaming::prepare(&pl, &load, &old, None, &crate::Ctl::NONE).unwrap();
        for i in 0..raw.len() {
            assert_eq!(b[i].px, prepared.apply(i, &raw[i]).px);
        }
        let old_blend: crate::blend::BlendParams = serde_json::from_str("{}").unwrap();
        assert!(!old_blend.grain_ownership);
        old.grain_guard = true;
        let (fresh, result) = correct(&pl, &raw, &old);
        assert!(result.plain_stitching);
        assert!(fresh.iter().zip(&raw).all(|(a, b)| a.px == b.px));
    }
    #[test]
    fn final_area_blend_and_reloadable_pixels_share_the_guarded_recipe() {
        for vertical in [false, true] {
            let (mut pl, mut raw) = band_fixture(vertical);
            pl.width += 8;
            pl.height += 8;
            for t in &mut raw {
                for v in &mut t.px {
                    if *v == 0.0 {
                        *v = 0.015;
                    }
                }
            }
            let original = raw.clone();
            let meta = crate::readers::AreaMeta {
                id: "a".into(),
                name: "Synthetic area".into(),
                tiles: vec![],
                grid: None,
                pixel_size_nm: 1000.0,
                field_um: None,
                pitch_um: None,
                stage_sign: [1.0; 2],
                meta: Default::default(),
            };
            let mut rec = crate::project::AreaRecord::from_meta(&meta);
            let identity = rec.uuid;
            let mut p = crate::project::AreaParams::default();
            p.photometric.model = GainModel::None;
            p.blend.levels = 3;
            let out = crate::project::pipeline::finish(
                &mut rec,
                raw.clone(),
                pl.clone(),
                &p,
                &[],
                &crate::Ctl::NONE,
                &|| 0.0,
                &mut Default::default(),
            )
            .unwrap();
            assert_eq!(
                out.linear.px.last(),
                Some(&0.015),
                "uncovered epoxy fill must agree with streamed exports"
            );
            let (plain, _) =
                crate::blend::blend(&pl, raw.clone(), &p.blend, 0.0, &crate::Ctl::NONE).unwrap();
            assert!(
                mosaic_grain_seam_steps(&pl, &plain, &out.linear)
                    .iter()
                    .all(|e| e.corrected <= e.plain + 0.0001)
            );
            assert_eq!(rec.uuid, identity);
            assert_eq!(rec.placement.as_ref(), Some(&pl));
            assert!(raw.iter().zip(&original).all(|(a, b)| a.px == b.px));
            let load = |i: usize| Ok(raw[i].clone());
            let photo = streaming::prepare(
                &pl,
                &load,
                &p.photometric,
                rec.photometric.as_ref(),
                &crate::Ctl::NONE,
            )
            .unwrap();
            let corrected = |i: usize| Ok(photo.apply(i, &raw[i]));
            let blend = crate::blend::streaming::Prepared::new(
                &pl,
                &corrected,
                &p.blend,
                &crate::Ctl::NONE,
            )
            .unwrap();
            for y in (0..pl.height).step_by(17) {
                let (strip, coverage, _) = blend
                    .strip(&pl, &corrected, y, 17, photo.fill, &crate::Ctl::NONE)
                    .unwrap();
                let at = y * pl.width;
                assert_eq!(strip.px, out.linear.px[at..at + strip.px.len()]);
                assert_eq!(coverage, out.coverage[at..at + coverage.len()]);
            }
        }
    }
}
