//! See LICENSE-photocraft-MIT for the upstream copyright and permission notice.
//! Sparse seam grids, preserving photocraft-algo 81bd973's DP arithmetic and tie order.
//! Adapted from panorama/blend.rs (MIT OR Apache-2.0), by its contributors.
//! Only whole covered coarse cells are stored; canvas holes have no luma allocation.
pub(super) struct Grid {
    pub x: usize,
    pub y: usize,
    pub w: usize,
    pub h: usize,
    pub stride: usize,
    pub px: Vec<f32>,
}
impl Grid {
    fn indices(&self) -> impl Iterator<Item = usize> + '_ {
        (self.y..self.y + self.h)
            .flat_map(move |y| (self.x..self.x + self.w).map(move |x| y * self.stride + x))
    }
}
impl std::ops::Index<usize> for Grid {
    type Output = f32;
    fn index(&self, i: usize) -> &f32 {
        let (x, y) = (i % self.stride, i / self.stride);
        if x >= self.x && x < self.x + self.w && y >= self.y && y < self.y + self.h {
            &self.px[(y - self.y) * self.w + x - self.x]
        } else {
            &0.0
        }
    }
}
pub(super) fn seam_labels(
    w: usize,
    h: usize,
    luma: &[Grid],
    order: &[usize],
    ctl: &crate::Ctl,
) -> crate::Result<Vec<i32>> {
    let mut label = vec![-1i32; w * h];
    for &img in order {
        ctl.check()?;
        ctl.report("seams", img as f32 / order.len().max(1) as f32);
        step(
            w,
            h,
            &luma[img],
            img,
            &mut label,
            |prior, i| 0.002 + (luma[img][i] - luma[prior as usize][i]).abs(),
            None,
            [0, 0],
            ctl,
        )?;
    }
    ctl.report("seams", 1.0);
    Ok(label)
}

#[allow(clippy::too_many_arguments)]
pub(super) fn step(
    w: usize,
    h: usize,
    cov: &Grid,
    img: usize,
    label: &mut [i32],
    difference: impl Fn(i32, usize) -> f32,
    composite_centre: Option<[f64; 2]>,
    origin: [usize; 2],
    ctl: &crate::Ctl,
) -> crate::Result<()> {
    ctl.check()?;
    let mut overlap = vec![false; w * h];
    let (mut sx, mut sy, mut no) = (0.0f64, 0.0f64, 0usize);
    let (mut nx, mut ny, mut nn) = (0.0f64, 0.0f64, 0usize);
    for i in cov.indices() {
        nx += (i % w + origin[0]) as f64;
        ny += (i / w + origin[1]) as f64;
        nn += 1;
        if label[i] >= 0 {
            overlap[i] = true;
            sx += (i % w + origin[0]) as f64;
            sy += (i / w + origin[1]) as f64;
            no += 1;
        } else {
            label[i] = img as i32;
        }
    }
    if no == 0 {
        return Ok(());
    }
    let (cx, cy) = (nx / nn as f64, ny / nn as f64);
    let contained = nn == no;
    let (ox, oy) = if contained {
        // Wholly inside the composite (#5745: two photos in one document, the second moved
        // by Auto-Align so the canvas crops it to the part over the first). Its side of the
        // seam is the one it lies towards from the composite's centre; an image centred on
        // the composite has no side, and the earlier images keep it.
        let (mut px, mut py, mut pn) = (0.0f64, 0.0f64, 0usize);
        for (i, l) in label.iter().enumerate() {
            if *l >= 0 {
                px += (i % w) as f64;
                py += (i / w) as f64;
                pn += 1;
            }
        }
        let [px, py] = composite_centre.unwrap_or([px / pn.max(1) as f64, py / pn.max(1) as f64]);
        if (cx - px).abs() < 0.5 && (cy - py).abs() < 0.5 {
            return Ok(());
        }
        (px, py)
    } else {
        (sx / no as f64, sy / no as f64)
    };
    let vertical = (cx - ox).abs() >= (cy - oy).abs();
    // Image on the increasing side along the seam's cross axis?
    let positive = if vertical { cx > ox } else { cy > oy };
    // A contained image has no pixels of its own, so a seam on its outer edge would leave it
    // nothing: break cost ties away from its side (towards larger k when it lies on the
    // decreasing side) so it keeps its side of the overlap.
    let prefer_high = contained && !positive;
    let cost = |i: usize| difference(label[i], i);
    let (lines, len) = if vertical { (h, w) } else { (w, h) };
    let (line_start, line_end, cross_start, cross_end) = if vertical {
        (cov.y, cov.y + cov.h, cov.x, cov.x + cov.w)
    } else {
        (cov.x, cov.x + cov.w, cov.y, cov.y + cov.h)
    };
    let idx = |line: usize, k: usize| if vertical { line * w + k } else { k * w + line };
    // DP over lines (rows for a vertical seam), within the overlap.
    let mut acc = vec![f32::INFINITY; w * h];
    let mut from = vec![usize::MAX; w * h];
    let mut prev_line: Option<usize> = None;
    for line in line_start..line_end {
        let any = (cross_start..cross_end).any(|k| overlap[idx(line, k)]);
        if !any {
            continue;
        }
        for k in cross_start..cross_end {
            let i = idx(line, k);
            if !overlap[i] {
                continue;
            }
            let mut best = (0.0f32, usize::MAX);
            if let Some(pl) = prev_line.filter(|pl| *pl + 1 == line) {
                best = (f32::INFINITY, usize::MAX);
                let dks = if prefer_high {
                    [1i64, 0, -1]
                } else {
                    [-1i64, 0, 1]
                };
                for dk in dks {
                    let kk = k as i64 + dk;
                    if kk < 0 || kk >= len as i64 {
                        continue;
                    }
                    let j = idx(pl, kk as usize);
                    if acc[j] < best.0 {
                        best = (acc[j], kk as usize);
                    }
                }
                if best.1 == usize::MAX {
                    best = (0.0, usize::MAX);
                }
            }
            acc[i] = best.0 + cost(i);
            from[i] = best.1;
        }
        prev_line = Some(line);
    }
    // Backtrack from the cheapest end; lines not reached keep their own best cell.
    let mut seam = vec![usize::MAX; lines];
    let mut line = line_end;
    while line > line_start {
        line -= 1;
        if seam[line] != usize::MAX {
            continue;
        }
        let Some(k) = (cross_start..cross_end)
            .filter(|&k| overlap[idx(line, k)])
            .min_by(|&a, &b| {
                acc[idx(line, a)]
                    .total_cmp(&acc[idx(line, b)])
                    .then(if prefer_high { b.cmp(&a) } else { a.cmp(&b) })
            })
        else {
            continue;
        };
        let (mut l, mut k) = (line, k);
        loop {
            seam[l] = k;
            let f = from[idx(l, k)];
            if f == usize::MAX || l == 0 {
                break;
            }
            l -= 1;
            if seam[l] != usize::MAX {
                break;
            }
            k = f;
        }
    }
    for line in line_start..line_end {
        let s = seam[line];
        if s == usize::MAX {
            continue;
        }
        let on_side = |k: usize| if positive { k > s } else { k < s };
        // A contained image has no other cells, so where the overlap has nothing on its side
        // of the seam (a line one cell wide) it takes the seam cell rather than nothing.
        let take_seam =
            contained && !(cross_start..cross_end).any(|k| overlap[idx(line, k)] && on_side(k));
        for k in cross_start..cross_end {
            let i = idx(line, k);
            if overlap[i] && (on_side(k) || (take_seam && k == s)) {
                label[i] = img as i32;
            }
        }
    }

    Ok(())
}

/// Whole bright components on sparse black mounts belong to the tile that contains them
/// furthest from its borders. Extend ownership into epoxy so a seam does not cross a grain.
/// Both the resident and reloadable blenders consume these same compact coarse regions.
pub(super) struct GrainRegion {
    pub owner: i32,
    pub depth: usize,
    pub pixels: Vec<usize>,
}
pub(super) fn whole_grain_regions(grid: &Grid, owner: usize) -> Vec<GrainRegion> {
    if grid.px.is_empty() || grid.px.iter().filter(|&&v| v < 0.08).count() * 2 < grid.px.len() {
        return vec![];
    }
    let (w, h) = (grid.w, grid.h);
    let mut seen = vec![false; w * h];
    let mut regions = Vec::new();
    for start in 0..w * h {
        if seen[start] || grid.px[start] < 0.08 {
            continue;
        }
        seen[start] = true;
        let mut cells = vec![start];
        let mut at = 0;
        let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0, 0);
        while at < cells.len() {
            let k = cells[at];
            at += 1;
            let (x, y) = (k % w, k / w);
            x0 = x0.min(x);
            y0 = y0.min(y);
            x1 = x1.max(x);
            y1 = y1.max(y);
            for next in [
                x.checked_sub(1).map(|_| k - 1),
                (x + 1 < w).then_some(k + 1),
                y.checked_sub(1).map(|_| k - w),
                (y + 1 < h).then_some(k + w),
            ]
            .into_iter()
            .flatten()
            {
                if !seen[next] && grid.px[next] >= 0.08 {
                    seen[next] = true;
                    cells.push(next);
                }
            }
        }
        let depth = x0.min(y0).min(w - 1 - x1).min(h - 1 - y1);
        if depth == 0 || cells.len() < 4 {
            continue;
        }
        let halo = depth.min(3);
        // A rectangle also protects the grain's low-frequency pyramid support; all of it
        // lies inside its owning tile. Tie order is stable for identical captures.
        let pixels = (y0 - halo..=y1 + halo)
            .flat_map(|y| {
                (x0 - halo..=x1 + halo).map(move |x| (grid.y + y) * grid.stride + grid.x + x)
            })
            .collect();
        regions.push(GrainRegion {
            owner: owner as i32,
            depth,
            pixels,
        });
    }
    regions
}
pub(super) fn order_grain_regions(regions: &mut [GrainRegion]) {
    regions.sort_by_key(|r| (r.depth, std::cmp::Reverse(r.owner)));
}

#[cfg(test)]
mod grain_tests {
    use super::*;
    #[test]
    fn whole_grain_ownership_keeps_both_row_and_column_seams_in_epoxy() {
        for vertical in [false, true] {
            let (w, h) = (32, 24);
            let mut grid = Grid {
                x: 0,
                y: 0,
                w,
                h,
                stride: 64,
                px: vec![0.0; w * h],
            };
            for y in 8..16 {
                for x in 10..22 {
                    grid.px[y * w + x] = 0.6;
                }
            }
            let regions = whole_grain_regions(&grid, 0);
            assert_eq!(regions.len(), 1);
            let mut labels = vec![1i32; 64 * 32];
            for r in regions {
                for k in r.pixels {
                    labels[k] = r.owner;
                }
            }
            let line = if vertical { 16 } else { 12 };
            let values: Vec<_> = if vertical {
                (8..16).map(|y| labels[y * 64 + line]).collect()
            } else {
                (10..22).map(|x| labels[line * 64 + x]).collect()
            };
            assert!(values.iter().all(|&v| v == 0));
        }
    }
}
