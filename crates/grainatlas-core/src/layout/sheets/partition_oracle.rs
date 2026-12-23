// Original search, retained only as a bit-exact optimization oracle.
use super::FitSearch;
fn scale_partition(
    widths: &[Vec<f64>],
    heights: &[Vec<f64>],
    n: usize,
    f: FitSearch,
) -> Option<Vec<(usize, usize)>> {
    scale_partition_range(widths,heights,n,f,None,&mut Vec::new())
}
pub(super) fn scale_partition_range(widths:&[Vec<f64>],heights:&[Vec<f64>],n:usize,f:FitSearch,counts:Option<(&[usize],usize,usize)>,workspace:&mut Vec<Vec<(f64,usize)>>)->Option<Vec<(usize,usize)>> {
    let len = widths.len();
    let per = n.div_ceil(f.pages);
    if f.height - f.gap * (per - 1) as f64 <= 0.0 {
        return None;
    }
    workspace.resize_with(n+1,Vec::new);
    for row in workspace.iter_mut() {row.resize(len,(f64::INFINITY,usize::MAX));}
    let ranges:Vec<_>=(0..len).map(|a|counts.map_or((a+1,len),|(ends,low,high)| {
        (ends.partition_point(|&b|b<ends[a]+low).max(a+1),ends.partition_point(|&b|b<=ends[a]+high))
    })).collect();
    let mut feasible = |scale: f64| {
        let dp=&mut *workspace;
        for row in dp.iter_mut(){row.fill((f64::INFINITY,usize::MAX));}
        dp[0][0] = (0.0, 0);
        for k in 1..=n {
            let page = (k - 1) / per;
            let on_page = per.min(n - page * per);
            let available = scale * (f.height - f.gap * (on_page - 1) as f64);
            let (previous, next) = dp.split_at_mut(k);
            let previous = &previous[k - 1];
            let next = &mut next[0];
            // Preserve ascending predecessor order for every destination and
            // exactly the same strict tie rule. Unreachable predecessors need
            // no width/height scan at any scale-search step.
            for a in k-1..len.saturating_sub(n-k+1) {
                if !previous[a].0.is_finite() { continue; }
                let prior = if (k - 1).is_multiple_of(per) {0.0} else {previous[a].0};
                for b in ranges[a].0..ranges[a].1.min(len.saturating_sub(n-k)) {
                    if widths[a][b] <= 0.0 || widths[a][b] > scale * f.width + 1e-9 {continue;}
                    let h = prior + heights[a][b];
                    if h <= available + 1e-9 && h < next[b].0 {next[b] = (h, a);}
                }
            }
        }
        if !dp[n][len - 1].0.is_finite() {
            return None;
        }
        let mut path = Vec::new();
        let mut b = len - 1;
        for k in (1..=n).rev() {
            let a = dp[k][b].1;
            path.push((a, b));
            b = a;
        }
        path.reverse();
        Some(path)
    };
    if let Some(k) = f.fixed {
        return feasible(k);
    }
    let mut lo = f.floor;
    let mut hi = widths.iter().flatten().copied().fold(0.0, f64::max) / f.width;
    hi = hi
        .max(
            heights.iter().flatten().copied().fold(0.0, f64::max) * per as f64
                / (f.height - f.gap * (per - 1) as f64),
        )
        .max(lo);
    feasible(hi)?;
    for _ in 0..44 {
        let mid = (lo + hi) / 2.0;
        if feasible(mid).is_some() {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    feasible(hi + 1e-9)
}

/// Find the least count spread at the admitted scale, then minimise width.
/// Count intervals cover every possible min/max pair; the height DP checks
/// feasibility for each interval before the width bound is tightened.
pub(super) fn balanced_partition(
    widths: &[Vec<f64>],
    heights: &[Vec<f64>],
    ends: &[usize],
    n: usize,
    f: FitSearch,
    scale: f64,
) -> Option<Vec<(usize, usize)>> {
    let total = *ends.last()?;
    let initial = scale_partition(
        widths,
        heights,
        n,
        FitSearch {
            fixed: Some(scale),
            balance_scale: None,
            ..f
        },
    )?;
    let initial_counts: Vec<_> = initial.iter().map(|&(a, b)| ends[b] - ends[a]).collect();
    let spread_bound = initial_counts.iter().max()? - initial_counts.iter().min()?;
    let min_count = (0.6 * total as f64 / n as f64).ceil() as usize;
    let mut workspace=Vec::new();
    for spread in 0..=spread_bound {
        let lower = total.div_ceil(n).saturating_sub(spread).max(min_count);
        let upper = total / n;
        let mut best: Option<(f64, Vec<(usize, usize)>)> = None;
        for low in lower..=upper {
            let mut solve = |width: f64| {
                scale_partition_range(
                    widths,
                    heights,
                    n,
                    FitSearch {
                        width: width / scale,
                        fixed: Some(scale),
                        balance_scale: None,
                        ..f
                    },
                    Some((ends,low,low+spread)),
                    &mut workspace,
                )
            };
            let hi = scale * f.width;
            if solve(hi).is_none() {
                continue;
            }
            let mut left = 0.0;
            let mut right = hi;
            for _ in 0..36 {
                let mid = (left + right) / 2.0;
                if solve(mid).is_some() {
                    right = mid;
                } else {
                    left = mid;
                }
            }
            let path = solve(right + 1e-8)?;
            let width = path.iter().map(|&(a, b)| widths[a][b]).fold(0.0, f64::max);
            if best.as_ref().is_none_or(|old| width < old.0 - 1e-8) {
                best = Some((width, path));
            }
        }
        if let Some((_, path)) = best {
            return Some(path);
        }
    }
    None
}
