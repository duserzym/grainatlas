//! Version 3: minimax mosaic cuts inside independent background frames.
use super::*;

#[derive(Clone)]
struct Panel<'a> {
    ai: usize,
    gs: Vec<&'a Grain>,
    rect: [f64; 4],
}
fn tight(gs: &[&Grain], pad: f64, img: &AreaImage) -> [f64; 4] {
    piece_rect(gs, pad, img)
}

/// Trim background only. Artifacts are allowed in the image. If projections
/// overlap, foreign grain pixels are masked at rendering, never owner pixels.
fn crop(gs: &[&Grain], pad: f64, img: &AreaImage, all: &[Grain]) -> [f64; 4] {
    crate::layout::print_work::crop(all.len() + gs.len());
    let own = tight(gs, 0.0, img);
    let mut r = tight(gs, pad, img);
    for g in all {
        let b = g.bbox_um;
        if !g.is_grain() || !intersects(r,b) {continue;}
        // A box crossing the unpadded owners' envelope cannot trim any side.
        // Test this before owner membership: no UUID hash set is needed for
        // each of the thousands of intervals. Retain the exact UUID test for
        // degenerate/clipped imported boxes as well.
        if b[2]>own[0] && b[0]<own[2] && b[3]>own[1] && b[1]<own[3] {continue;}
        if gs.iter().any(|owner|owner.id==g.id) {continue;}
        if b[2] <= own[0] {
            r[0] = r[0].max(b[2]);
        }
        if b[0] >= own[2] {
            r[2] = r[2].min(b[0]);
        }
        if b[3] <= own[1] {
            r[1] = r[1].max(b[3]);
        }
        if b[1] >= own[3] {
            r[3] = r[3].min(b[1]);
        }
    }
    r
}
fn frame_width(q: &Panel, areas: &[SheetArea]) -> f64 {
    let own = tight(&q.gs, 0.0, &areas[q.ai].img);
    let mid = (own[0] + own[2]) / 2.0;
    2.0 * (mid - q.rect[0]).max(q.rect[2] - mid)
}
fn heading(p: &SheetParams, samples: usize) -> f64 {
    match p.header.as_str() {
        "none" => 0.0,
        "full" => FULL_HEADER_MM,
        _ => 5.0 * samples.max(1) as f64,
    }
}
fn body(p: &SheetParams, page: [f64; 2], sheet: usize, samples: usize) -> SheetBody {
    if p.template.is_some() {return items::body(p,page,sheet,samples);}
    let h = heading(p, samples);
    let m = p.margin_mm;
    SheetBody {
        sheet: sheet + 1,
        header_mm: h,
        body_rect_mm: [m, m + h + 1.0, page[0] - m, page[1] - m - FOOTER_MM],
    }
}

/// All clean boundaries are considered, rather than a handful of gap widths.
/// The optional near cuts admit only a small projection overlap. A 2D overlap
/// between owner boxes is never masked: such neighbours remain together.
fn boundaries(gs: &[&Grain], d: usize, overlap: f64) -> Vec<usize> {
    let mut suffix = vec![f64::INFINITY; gs.len() + 1];
    for i in (0..gs.len()).rev() {
        suffix[i] = suffix[i + 1].min(gs[i].bbox_um[d]);
    }
    let mut far = f64::NEG_INFINITY;
    let mut out = vec![0];
    for i in 1..gs.len() {
        far = far.max(gs[i - 1].bbox_um[d + 2]);
        if far - suffix[i] <= overlap + 1e-8
            && (far <= suffix[i]
                || !gs[..i]
                    .iter()
                    .any(|a| gs[i..].iter().any(|b| intersects(a.bbox_um, b.bbox_um))))
        {
            out.push(i);
        }
    }
    out.push(gs.len());
    out
}

#[derive(Clone, Copy)]
struct FitSearch {
    width: f64,
    height: f64,
    gap: f64,
    floor: f64,
    pages: usize,
    fixed: Option<f64>,
    balance_scale: Option<f64>,
}

/// Exact scale feasibility for a given band count. At a page boundary, previous
/// page height is already checked; only the smallest current-page height matters.
fn scale_partition(
    widths: &[Vec<f64>],
    heights: &[Vec<f64>],
    n: usize,
    f: FitSearch,
) -> Option<Vec<(usize, usize)>> {
    scale_partition_range(widths,heights,n,f,None,&mut Vec::new())
}
fn scale_partition_range(widths:&[Vec<f64>],heights:&[Vec<f64>],n:usize,f:FitSearch,counts:Option<(&[usize],usize,usize)>,workspace:&mut Vec<Vec<(f64,usize)>>)->Option<Vec<(usize,usize)>> {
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
    struct Probe {width:[f64;2],heights:Vec<[f64;2]>,path:Option<Vec<(usize,usize)>>}
    let mut probes:Vec<Probe>=Vec::new();
    let record=f.fixed.is_none();
    let page_heights:Vec<_>=(1..=n).map(|k| {
        let page=(k-1)/per;let on_page=per.min(n-page*per);
        f.height-f.gap*(on_page-1) as f64
    }).collect();
    let mut feasible = |scale: f64| {
        let width_limit=scale*f.width+1e-9;
        let available:Vec<_>=page_heights.iter().map(|h|scale*h+1e-9).collect();
        // Record the exact accepted/rejected comparison bounds of a probe.
        // If all comparisons keep their outcomes, induction over the DP rows
        // gives the same reachable states, heights, strict ties and path. Keep
        // all 44 numeric probes and their original floating-point arithmetic.
        if let Some(old)=probes.iter().find(|p|p.width[0]<=width_limit && p.width[1]>width_limit && p.heights.iter().zip(&available).all(|(b,&h)|b[0]<=h && b[1]>h)) {return old.path.clone();}
        let mut probe=Probe {width:[f64::NEG_INFINITY,f64::INFINITY],heights:vec![[f64::NEG_INFINITY,f64::INFINITY];n],path:None};
        let dp=&mut *workspace;
        for row in dp.iter_mut(){row.fill((f64::INFINITY,usize::MAX));}
        dp[0][0] = (0.0, 0);
        for k in 1..=n {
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
                    let width=widths[a][b];
                    if width<=0. {continue;}
                    if width>width_limit {if record {probe.width[1]=probe.width[1].min(width);}continue;}
                    if record {probe.width[0]=probe.width[0].max(width);}
                    let h = prior + heights[a][b];
                    if h <= available[k-1] {
                        if record {probe.heights[k-1][0]=probe.heights[k-1][0].max(h);}
                        if h<next[b].0 {next[b]=(h,a);}
                    }else if record && !h.is_nan() {probe.heights[k-1][1]=probe.heights[k-1][1].min(h);}
                }
            }
        }
        if !dp[n][len - 1].0.is_finite() {if record {probes.push(probe);}return None;}
        let mut path = Vec::new();
        let mut b = len - 1;
        for k in (1..=n).rev() {
            let a = dp[k][b].1;
            path.push((a, b));
            b = a;
        }
        path.reverse();
        if record {probe.path=Some(path.clone());probes.push(probe);}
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
fn balanced_partition(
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
    // Feasibility depends on which exact interval widths pass the comparison,
    // not on the numeric bisection probe. Preserve every probe/tolerance while
    // reusing DP paths for identical admitted edge sets.
    let mut thresholds:Vec<_>=widths.iter().flatten().copied().filter(|w|*w>0.).collect();
    thresholds.sort_by(f64::total_cmp);thresholds.dedup_by(|a,b|*a==*b);
    let cacheable=!widths.iter().flatten().any(|w|w.is_nan());
    let mut workspace=Vec::new();
    for spread in 0..=spread_bound {
        let lower = total.div_ceil(n).saturating_sub(spread).max(min_count);
        let upper = total / n;
        let mut best: Option<(f64, Vec<(usize, usize)>)> = None;
        for low in lower..=upper {
            let mut admitted_cache:BTreeMap<usize,Option<Vec<(usize,usize)>>>=BTreeMap::new();
            let mut solve = |width: f64| {
                let rank=thresholds.partition_point(|&w|w<=scale*(width/scale)+1e-9);
                if cacheable && let Some(path)=admitted_cache.get(&rank) {return path.clone();}
                let path=scale_partition_range(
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
                );
                if cacheable {admitted_cache.insert(rank,path.clone());}
                path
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

fn order_panels(panels: &mut [Panel]) {
    let left = |q: &Panel| {
        q.gs.iter()
            .map(|g| g.bbox_um[0])
            .fold(f64::INFINITY, f64::min)
    };
    let top = |q: &Panel| {
        q.gs.iter()
            .map(|g| g.bbox_um[1])
            .fold(f64::INFINITY, f64::min)
    };
    panels.sort_by(|a, b| {
        a.ai.cmp(&b.ai)
            .then(left(a).total_cmp(&left(b)))
            .then(top(a).total_cmp(&top(b)))
    });
}
fn spread(panels: &[Panel]) -> usize {
    panels.iter().map(|q| q.gs.len()).max().unwrap_or(0)
        - panels.iter().map(|q| q.gs.len()).min().unwrap_or(0)
}
fn widest(panels: &[Panel], areas: &[SheetArea]) -> f64 {
    panels
        .iter()
        .map(|q| frame_width(q, areas))
        .fold(0.0, f64::max)
}

type AxisPartition<'a> = (Vec<&'a Grain>,Vec<usize>,Vec<usize>);
type PartitionKey = (usize, usize, usize, Vec<usize>, Option<u64>);
type BoundaryTable=Vec<Vec<Option<(f64,f64)>>>;
type BoundaryTables=BTreeMap<(usize,usize,Vec<usize>),BoundaryTable>;
#[derive(Default)]
struct SampleGeometry {geometry:GeometryCache,tables:BoundaryTables}
/// Request-local interval geometry, shared only across the spot-key scale
/// refinement. That refinement changes the paper body, never grains or crops.
#[derive(Default)]
pub(super) struct KeyScaleCache(std::sync::Mutex<BTreeMap<usize,std::sync::Arc<std::sync::Mutex<SampleGeometry>>>>);
#[derive(Default)]
struct PartitionCache<'a> {
    last: Option<(PartitionKey, Vec<Vec<Panel<'a>>>)>,
    axes: BTreeMap<(usize,usize,u64),AxisPartition<'a>>,
    tables: BoundaryTables,
}
type LastPartition<'a> = std::cell::RefCell<PartitionCache<'a>>;

// Only bounded, internally generated interval indices reach this table. Exact
// tuple equality still decides every hit; hashing never affects search order.
#[derive(Default)]
struct IntervalHash(u64);
impl std::hash::Hasher for IntervalHash {
    fn finish(&self)->u64 {self.0}
    fn write(&mut self,bytes:&[u8]) {for &b in bytes {self.write_usize(b as usize);}}
    fn write_usize(&mut self,value:usize) {self.0=(self.0.rotate_left(5)^value as u64).wrapping_mul(0x517cc1b727220a95);}
}
type GeometryCache = std::collections::HashMap<(usize, usize, usize, usize), ([f64; 4], f64),std::hash::BuildHasherDefault<IntervalHash>>;

/// Exact minimax DP on the available boundaries, then count imbalance. For two
/// bands return every cut as well: fitting height must never hide a better split.
#[allow(clippy::too_many_arguments)]
fn partitions<'a>(
    gs: &[&'a Grain],
    n: usize,
    d: usize,
    overlap: f64,
    pad: f64,
    ai: usize,
    areas: &[SheetArea],
    all: &[Grain],
    search: Option<FitSearch>,
    geometry: &std::cell::RefCell<GeometryCache>,
    last: &LastPartition<'a>,
) -> Vec<Vec<Panel<'a>>> {
    // The axis order and legal boundaries do not depend on requested band
    // count. In dense mounts the overlap test is much dearer than sorting.
    let axis_key=(ai,d,overlap.to_bits());
    if !last.borrow().axes.contains_key(&axis_key) {
        let mut order=gs.to_vec();
        order.sort_by(|a,b|a.bbox_um[d].total_cmp(&b.bbox_um[d]).then(a.id.cmp(&b.id)));
        let clean=boundaries(&order,d,0.0);
        let near=if overlap==0.0 {clean.clone()} else {boundaries(&order,d,overlap)};
        last.borrow_mut().axes.insert(axis_key,(order,clean,near));
    }
    let (order,clean,near)=last.borrow().axes[&axis_key].clone();
    let avg = gs.len() as f64 / n as f64;
    let mut previous = 0;
    let balanced_clean = (1..n).all(|part| {
        let candidate = clean.iter().copied().find(|&i| {
            i > previous
                && i < order.len()
                && (i as f64 - avg * part as f64).abs() <= (avg * 0.15).max(1.0)
        });
        if let Some(i) = candidate {
            previous = i;
            true
        } else {
            false
        }
    });
    let ends = if balanced_clean {clean} else {near};
    let key = (ai, n, d, ends.clone(), search.and_then(|f|f.balance_scale).map(f64::to_bits));
    if let Some((old, paths)) = &last.borrow().last && *old == key {return paths.clone();}
    let solve = || {
    let min_count = if n == 1 {
        1
    } else {
        ((gs.len() as f64 / n as f64) * 0.6).ceil() as usize
    };
    // Sorting is deterministic for this sample and axis. Counts, overlap
    // choices and both scale passes ask for exactly the same intervals.
    let metrics = |a: usize, b: usize| {
        let key = (ai, d, a, b);
        if let Some(value) = geometry.borrow().get(&key) { crate::layout::print_work::hit(); return *value; }
        let gs = &order[a..b];
        let rect = crop(gs, pad, &areas[ai].img, all);
        let own = tight(gs, 0.0, &areas[ai].img);
        let mid = (own[0] + own[2]) / 2.0;
        let value = (rect, 2.0 * (mid - rect[0]).max(rect[2] - mid));
        // At most about 5 MiB of interval geometry per sample. Oversized
        // searches remain exact; they simply stop retaining more intervals.
        let mut cache = geometry.borrow_mut();
        if cache.len() < 32_768 { cache.insert(key, value); }
        value
    };
    let panel = |a: usize, b: usize| Panel { ai, gs: order[a..b].to_vec(), rect: metrics(a,b).0 };
    if n == 1 {
        return vec![vec![panel(0, order.len())]];
    }
    if n == 2 {
        let mut cuts: Vec<_> = ends
            .iter()
            .copied()
            .filter(|&i| i >= min_count && order.len() - i >= min_count)
            .collect();
        cuts.sort_by(|&a, &b| {
            let cost = |i| {
                metrics(0, i).1.max(metrics(i, order.len()).1)
            };
            cost(a).total_cmp(&cost(b)).then(
                a.abs_diff(order.len() - a)
                    .cmp(&b.abs_diff(order.len() - b)),
            )
        });
        return cuts
            .into_iter()
            .map(|i| vec![panel(0, i), panel(i, order.len())])
            .collect();
    }
    if ends.len() <= n {
        return Vec::new();
    }
    let len = ends.len();
    let avg = gs.len() as f64 / n as f64;
    let mut costs = vec![vec![0.0; len]; len];
    let mut heights = vec![vec![0.0; len]; len];
    let mut cached=last.borrow_mut();
    let table_key=(ai,d,ends.clone());
    // Counts and both search passes revisit the same boundary matrix. Avoid
    // hundreds of thousands of interval-map probes while retaining a bounded,
    // per-sample cache. An unset cell is still evaluated by the original crop.
    if !cached.tables.contains_key(&table_key) && cached.tables.len()<4 && len.saturating_mul(len)<=32_768 {
        cached.tables.insert(table_key.clone(),vec![vec![None;len];len]);
    }
    let mut table=cached.tables.get_mut(&table_key);
    for a in 0..len {
        for b in a + 1..len {
            if ends[b] - ends[a] >= min_count {
                let (width,height)=if let Some(value)=table.as_ref().and_then(|t|t[a][b]) {crate::layout::print_work::hit();value}
                    else {let (rect,width)=metrics(ends[a],ends[b]);let value=(width,rect[3]-rect[1]);if let Some(t)=&mut table {t[a][b]=Some(value);}value};
                costs[a][b] = width;
                heights[a][b] = height;
            }
        }
    }
    drop(cached);
    if let Some(search) = search
        && let Some(scale) = search.balance_scale
    {
        return balanced_partition(&costs, &heights, &ends, n, search, scale)
            .map(|path| {
                vec![
                    path.into_iter()
                        .map(|(a, b)| panel(ends[a], ends[b]))
                        .collect(),
                ]
            })
            .unwrap_or_default();
    }
    let mut dp = vec![vec![(f64::INFINITY, f64::INFINITY, usize::MAX); len]; n + 1];
    dp[0][0] = (0.0, 0.0, 0);
    for k in 1..=n {
        for b in 1..len {
            for a in 0..b {
                if costs[a][b] <= 0.0 || !dp[k - 1][a].0.is_finite() {
                    continue;
                }
                let cost = (
                    dp[k - 1][a].0.max(costs[a][b]),
                    dp[k - 1][a].1 + (ends[b] as f64 - ends[a] as f64 - avg).powi(2),
                    a,
                );
                let old = dp[k][b];
                if cost.0 < old.0 - 1e-8 || ((cost.0 - old.0).abs() < 1e-8 && cost.1 < old.1) {
                    dp[k][b] = cost;
                }
            }
        }
    }
    if !dp[n][len - 1].0.is_finite() {
        return Vec::new();
    }
    // Once the optimal width is known, solve count balance independently.
    // A partial path with a smaller maximum cannot discard a more balanced
    // path whose width will be dominated by a later band.
    let limit = dp[n][len - 1].0;
    let mut balance = vec![vec![(f64::INFINITY, usize::MAX); len]; n + 1];
    balance[0][0] = (0.0, 0);
    for k in 1..=n {
        for b in 1..len {
            for a in 0..b {
                if costs[a][b] <= 0.0 || costs[a][b] > limit + 1e-8 {
                    continue;
                }
                let cost = balance[k - 1][a].0 + (ends[b] as f64 - ends[a] as f64 - avg).powi(2);
                if cost < balance[k][b].0 {
                    balance[k][b] = (cost, a);
                }
            }
        }
    }
    let mut b = len - 1;
    let mut out = Vec::new();
    for k in (1..=n).rev() {
        let a = balance[k][b].1;
        out.push(panel(ends[a], ends[b]));
        b = a;
    }
    out.reverse();
    let mut paths = vec![out];
    if let Some(search) = search
        && let Some(path) = scale_partition(&costs, &heights, n, search)
    {
        paths.push(
            path.into_iter()
                .map(|(a, b)| panel(ends[a], ends[b]))
                .collect(),
        );
    }
    paths
    };
    let paths = solve();
    last.borrow_mut().last = Some((key, paths.clone()));
    paths
}

fn fit(
    p: &SheetParams,
    panels: &[Panel],
    areas: &[SheetArea],
    floor: f64,
    w: f64,
    h: f64,
    pages: usize,
) -> Option<(f64, usize)> {
    let width = panels
        .iter()
        .map(|q| frame_width(q, areas))
        .fold(0.0, f64::max);
    let mut per = panels.len().div_ceil(pages);
    let fixed = p.um_per_mm > 0.0 && p.um_per_mm.is_finite();
    let fits = |k: f64, count: usize| {
        panels.chunks(count).all(|pg| {
            let mut y=0.0;
            pg.iter().all(|q| {
                let height=(q.rect[3]-q.rect[1])/k;
                let usable=if p.template==Some(items::TemplateId::Corner) {
                    let paper=paper(&p.paper).unwrap();let page=if p.landscape{[paper.w_mm.max(paper.h_mm),paper.w_mm.min(paper.h_mm)]}else{[paper.w_mm.min(paper.h_mm),paper.w_mm.max(paper.h_mm)]};
                    let body=body(p,page,0,1).body_rect_mm;let r=items::row_rect(p,page,body,body[1]+y,height);r[2]-r[0]
                }else{w};
                let okay=frame_width(q,areas)/k<=usable+1e-7;
                y+=height+p.writing_gap_mm;
                okay
            }) && y-p.writing_gap_mm<=h+1e-7
        })
    };
    if fixed {
        if width > p.um_per_mm * w + 1e-7 {
            return None;
        }
        while per > 1 && !fits(p.um_per_mm, per) {
            per -= 1;
        }
        return fits(p.um_per_mm, per).then_some((p.um_per_mm, per));
    }
    let mut k = floor.max(width / w);
    for pg in panels.chunks(per) {
        let avail = h - p.writing_gap_mm * (pg.len() - 1) as f64;
        if avail <= 0.0 {
            return None;
        }
        k = k.max(pg.iter().map(|q| q.rect[3] - q.rect[1]).sum::<f64>() / avail);
    }
    if p.template==Some(items::TemplateId::Corner) && !fits(k,per) {
        let mut lo=k;let mut hi=k;
        for _ in 0..100 {hi*=1.15;if fits(hi,per){break;}}
        if !fits(hi,per){return None;}
        for _ in 0..44 {let mid=(lo+hi)/2.0;if fits(mid,per){hi=mid;}else{lo=mid;}}
        k=hi+1e-8;
    }
    Some((k, per))
}

/// Find unoccupied paper for a whole small-sample block at its original scale.
/// Header growth translates existing strips; no crop, scale or grain is changed.
fn vacancy(
    result: &SheetPlan,
    p: &SheetParams,
    page: [f64; 2],
    sample: &str,
    size: [f64; 2],
) -> Option<(usize, SheetBody, [f64; 2], f64)> {
    for pi in (0..result.sheet_bodies.len()).rev() {
        let strips: Vec<_> = result.strips.iter().filter(|s| s.sheet == pi).collect();
        let mut names: std::collections::BTreeSet<_> =
            strips.iter().map(|s| s.sample.as_str()).collect();
        names.insert(sample);
        let bounds = body(p, page, pi, names.len());
        let delta = bounds.body_rect_mm[1] - result.sheet_bodies[pi].body_rect_mm[1];
        let rects: Vec<_> = strips
            .iter()
            .map(|s| {
                [
                    s.origin_mm[0],
                    s.origin_mm[1] + delta,
                    s.origin_mm[0] + s.size_mm[0],
                    s.origin_mm[1] + delta + s.size_mm[1],
                ]
            })
            .collect();
        if rects.iter().any(|r| !contains(bounds.body_rect_mm, *r)) {
            continue;
        }
        let mut xs = vec![bounds.body_rect_mm[0]];
        let mut ys = vec![bounds.body_rect_mm[1]];
        for r in &rects {
            xs.push(r[2] + p.writing_gap_mm);
            ys.push(r[3] + p.writing_gap_mm);
        }
        ys.sort_by(f64::total_cmp);
        xs.sort_by(f64::total_cmp);
        for y in &ys {
            for x in &xs {
                let r = [*x, *y, *x + size[0], *y + size[1]];
                if contains(bounds.body_rect_mm, r)
                    && items::exclusions(p,page).iter().all(|e|!intersects(*e,r))
                    && rects.iter().all(|b| {
                        !intersects(
                            [
                                b[0] - p.writing_gap_mm,
                                b[1] - p.writing_gap_mm,
                                b[2] + p.writing_gap_mm,
                                b[3] + p.writing_gap_mm,
                            ],
                            r,
                        )
                    })
                {
                    return Some((pi, bounds, [*x, *y], delta));
                }
            }
        }
    }
    None
}

pub(super) fn plan(
    p: &SheetParams,
    areas: &[SheetArea],
    grains: &BTreeMap<String, Vec<Grain>>,
    own: &Ownership,
    meta: &SheetMeta,
) -> SheetPlan {
    plan_with_ctl(p, areas, grains, own, meta, &crate::Ctl::NONE).expect("uncancelled planner")
}

pub(super) fn plan_with_ctl(
    p: &SheetParams,
    areas: &[SheetArea],
    grains: &BTreeMap<String, Vec<Grain>>,
    own: &Ownership,
    meta: &SheetMeta,
    ctl: &crate::Ctl,
) -> crate::Result<SheetPlan> {
    plan_with_key_cache(p,areas,grains,own,meta,ctl,&KeyScaleCache::default())
}

pub(super) fn plan_with_key_cache(
    p: &SheetParams, areas: &[SheetArea], grains: &BTreeMap<String, Vec<Grain>>,
    own: &Ownership, meta: &SheetMeta, ctl: &crate::Ctl, cache:&KeyScaleCache,
) -> crate::Result<SheetPlan> {
    ctl.check()?;
    let mut p = p.clone();
    p.margin_mm = if p.margin_mm.is_finite() {
        p.margin_mm.max(4.0)
    } else {
        8.0
    };
    p.writing_gap_mm = if p.writing_gap_mm.is_finite() {
        p.writing_gap_mm.clamp(0.0, 20.0)
    } else {
        9.0
    };
    p.largest_grain_mm = if p.largest_grain_mm.is_finite() {
        p.largest_grain_mm.clamp(5.0, 120.0)
    } else {
        60.0
    };
    if p.orientation == "auto" {
        let mut a = p.clone();
        a.orientation = "portrait".into();
        let mut b = p.clone();
        b.orientation = "landscape".into();
        let a = plan_with_ctl(&a, areas, grains, own, meta, ctl)?;
        let b = plan_with_ctl(&b, areas, grains, own, meta, ctl)?;
        let score = |q: &SheetPlan| q.sample_scales.values().map(|s| s.um_per_mm).sum::<f64>();
        return Ok(if score(&a) < score(&b) - 1e-9 { a } else { b });
    }
    if p.orientation == "portrait" {
        p.landscape = false;
    } else if p.orientation == "landscape" {
        p.landscape = true;
    }
    let base = paper(&p.paper).unwrap_or(super::super::Paper {
        w_mm: 279.4,
        h_mm: 431.8,
    });
    let page = if p.landscape {
        [base.w_mm.max(base.h_mm), base.w_mm.min(base.h_mm)]
    } else {
        [base.w_mm.min(base.h_mm), base.w_mm.max(base.h_mm)]
    };
    if p.repeat_context && p.template.is_none() {
        return Ok(super::automatic_v2::plan(&p, areas, grains, own, meta));
    }
    let mut result = SheetPlan {
        item_context: None, sheet_keys: Vec::new(), next_sheet_id: 0,
        unplaced: Vec::new(), edited_sheets: Vec::new(), edit_base: None, locked_sheets: Vec::new(),
        print_labels: None,
        print_spots: None,
        params: p.clone(),
        meta: meta.clone(),
        paper_mm: page,
        um_per_mm: 1.0,
        auto_scale: None,
        sample_scales: BTreeMap::new(),
        sheet_bodies: Vec::new(),
        strips: Vec::new(),
        lines: None,
        targets: areas
            .iter()
            .map(|a| (a.rec.id.clone(), Vec::new()))
            .collect(),
        strays: Vec::new(),
        cut_stats: SheetStats::default(),
        edit_summary: None,
        left_off: Vec::new(),
    };
    let mut samples: Vec<(String, Vec<Panel>)> = Vec::new();
    for (ai, a) in areas.iter().enumerate() {
        let fallback = own.sample_of(&a.rec.id).unwrap_or(a.img.sample);
        for g in grains.get(&a.rec.id).into_iter().flatten() {
            if !g.is_grain() {
                result.cut_stats.artifacts += 1;
                continue;
            }
            if !own.is_owned(&a.rec.id, &g.id) {
                result.cut_stats.duplicates += 1;
                continue;
            }
            if g.eq_diameter_um < p.min_grain_um
                || (p.max_grain_um > 0.0 && g.eq_diameter_um > p.max_grain_um)
            {
                result.cut_stats.filtered += 1;
                continue;
            }
            let name = grain_sample(g, fallback);
            let si = samples
                .iter()
                .position(|(s, _)| s == name)
                .unwrap_or_else(|| {
                    samples.push((name.into(), Vec::new()));
                    samples.len() - 1
                });
            let panels = &mut samples[si].1;
            let pi = panels.iter().position(|q| q.ai == ai).unwrap_or_else(|| {
                panels.push(Panel {
                    ai,
                    gs: Vec::new(),
                    rect: [0.0; 4],
                });
                panels.len() - 1
            });
            panels[pi].gs.push(g);
            result.targets.get_mut(&a.rec.id).unwrap().push(g.id);
        }
    }
    if p.organize == Organize::Sample {
        samples.sort_by(|a, b| sample_name_cmp(&a.0, &b.0));
    }
    // Place larger samples first so small samples can use their spare paper.
    samples.sort_by_key(|(_, units)| units.iter().map(|q| q.gs.len()).sum::<usize>() <= 3);
    let sample_count = samples.len();
    let fitted=crate::util::par_map(sample_count, |sample_index| {
        let earlier=crate::layout::print_work::take();
        let shared=cache.0.lock().unwrap().entry(sample_index).or_default().clone();
        let mut shared=shared.lock().unwrap();
        let geometry = std::cell::RefCell::new(std::mem::take(&mut shared.geometry));
        let last = std::cell::RefCell::new(PartitionCache {tables:std::mem::take(&mut shared.tables),..Default::default()});
        let fit=(|| {
        ctl.report("Planning samples",sample_index as f32/sample_count.max(1) as f32);
        ctl.check()?;
        let (_,units)=&samples[sample_index];
        let mut longs: Vec<_> = units
            .iter()
            .flat_map(|q| &q.gs)
            .map(|g| (g.bbox_um[2] - g.bbox_um[0]).max(g.bbox_um[3] - g.bbox_um[1]))
            .collect();
        longs.sort_by(f64::total_cmp);
        let median = quantile(&longs, 0.5);
        let small = longs.len() <= 3;
        let fixed = p.um_per_mm > 0.0 && p.um_per_mm.is_finite();
        let mut floor = (median / p.largest_grain_mm).max(0.001);
        if small && !fixed {
            floor = floor.max(
                units
                    .iter()
                    .map(|q| areas[q.ai].img.um_per_px * 150.0 / 25.4)
                    .fold(0.0, f64::max),
            );
        }
        let b = body(&p, page, 0, 1).body_rect_mm;
        let w = b[2] - b[0] - if small && p.template==Some(items::TemplateId::Corner){90.0}else{0.0};
        let h = b[3] - b[1];
        let pages = longs.len().div_ceil(50).max(1);
        let pad = p.pad_um.max(median * 0.16);
        let mut best: Option<(f64, Vec<Panel>, usize, bool)> = None;
        for balance_pass in [false, true] {
            if balance_pass && (small || fixed || best.is_none()) {
                break;
            }
            let admitted = best
                .as_ref()
                .map_or(f64::INFINITY, |v| if fixed { v.0 } else { v.0 * if p.template.is_some(){1.012}else{1.03} });
            let keep_multiple = balance_pass && best.as_ref().is_some_and(|v| v.1.len() > 1);
            for count in units.len()
                ..=(longs.len() / p.min_cut_grains.max(1))
                    .min(24)
                    .max(units.len())
            {
                ctl.check()?;
                if keep_multiple && count == 1 {
                    continue;
                }
                for d in 0..2 {
                    for overlap in [0.0, median * 0.5] {
                        let mut combinations = vec![Vec::new()];
                        for unit in units {
                            let n = if units.len() == 1 {
                                count
                            } else {
                                ((count as f64 * unit.gs.len() as f64 / longs.len() as f64).round()
                                    as usize)
                                    .max(1)
                            };
                            let mut options = partitions(
                                &unit.gs,
                                n,
                                d,
                                overlap,
                                pad,
                                unit.ai,
                                areas,
                                &grains[&areas[unit.ai].rec.id],
                                (units.len() == 1).then_some(FitSearch {
                                    width: w,
                                    height: h,
                                    gap: p.writing_gap_mm,
                                    floor,
                                    pages,
                                    fixed: fixed.then_some(p.um_per_mm),
                                    balance_scale: balance_pass.then_some(admitted),
                                }),
                                &geometry,
                                &last,
                            );
                            if units.len() > 1 {
                                options.truncate(1);
                            }
                            let mut next = Vec::new();
                            for prefix in &combinations {
                                for suffix in &options {
                                    let mut v = prefix.clone();
                                    v.extend(suffix.clone());
                                    next.push(v);
                                }
                            }
                            combinations = next;
                        }
                        for mut panels in combinations {
                            order_panels(&mut panels);
                            let Some((k, per)) = fit(&p, &panels, areas, floor, w, h, pages) else {
                                continue;
                            };
                            if balance_pass && k > admitted + 1e-8 {
                                continue;
                            }
                            let better = best.as_ref().is_none_or(|old| {
                                let pages = panels.len().div_ceil(per);
                                let old_pages = old.1.len().div_ceil(old.2);
                                if fixed && pages != old_pages {
                                    return pages < old_pages;
                                }
                                if balance_pass {
                                    let counts = spread(&panels).cmp(&spread(&old.1));
                                    let width = widest(&panels, areas);
                                    let old_width = widest(&old.1, areas);
                                    counts.is_lt()
                                        || (counts.is_eq()
                                            && (width < old_width - 1e-8
                                                || ((width - old_width).abs() < 1e-8
                                                    && k < old.0 - 1e-9)))
                                } else if fixed {
                                    false
                                } else {
                                    k < old.0 - 1e-9
                                }
                            });
                            if better {
                                best = Some((k, panels, per, false));
                            }
                        }
                    }
                }
            }
        }
        if small {
            let mut panels: Vec<_> = units
                .iter()
                .flat_map(|u| {
                    u.gs.iter().map(|g| {
                        let gs = vec![*g];
                        let rect = crop(&gs, pad, &areas[u.ai].img, &grains[&areas[u.ai].rec.id]);
                        Panel { ai: u.ai, gs, rect }
                    })
                })
                .collect();
            order_panels(&mut panels);
            let horizontal = w >= h;
            let fw = panels
                .iter()
                .map(|q| frame_width(q, areas))
                .fold(0.0, f64::max);
            let available =
                if horizontal { w } else { h } - p.writing_gap_mm * (panels.len() - 1) as f64;
            if available > 0.0 {
                let mut k = floor.max(if horizontal {
                    fw * panels.len() as f64 / available
                } else {
                    panels.iter().map(|q| q.rect[3] - q.rect[1]).sum::<f64>() / available
                });
                k = k.max(if horizontal {
                    panels
                        .iter()
                        .map(|q| (q.rect[3] - q.rect[1]) / h)
                        .fold(0.0, f64::max)
                } else {
                    fw / w
                });
                if fixed {
                    k = p.um_per_mm;
                }
                let fit = if horizontal {
                    fw / k * panels.len() as f64 <= available + 1e-7
                        && panels
                            .iter()
                            .all(|q| (q.rect[3] - q.rect[1]) / k <= h + 1e-7)
                } else {
                    fw / k <= w + 1e-7
                        && panels
                            .iter()
                            .map(|q| (q.rect[3] - q.rect[1]) / k)
                            .sum::<f64>()
                            <= available + 1e-7
                };
                if fit && best.as_ref().is_none_or(|v| k <= v.0 + 1e-9) {
                    let per = panels.len();
                    best = Some((k, panels, per, horizontal));
                }
            }
        }
        let (k, panels, per, horizontal) = best.unwrap_or_else(|| {
            let panels: Vec<_> = units
                .iter()
                .map(|u| Panel {
                    ai: u.ai,
                    gs: u.gs.clone(),
                    rect: crop(&u.gs, pad, &areas[u.ai].img, &grains[&areas[u.ai].rec.id]),
                })
                .collect();
            let k = panels
                .iter()
                .map(|q| (frame_width(q, areas) / w).max((q.rect[3] - q.rect[1]) / h))
                .fold(floor, f64::max);
            (if fixed { p.um_per_mm } else { k }, panels, 1, false)
        });
        let info = AutoScale {
            target_mm: p.largest_grain_mm,
            um_per_mm: k,
            median_um: median,
            p10_um: quantile(&longs, 0.1),
            limit: if small {
                "page fit; median cap; native resolution >=150 dpi"
            } else {
                "minimax cuts; page fit; median cap"
            }
            .into(),
        };
        Ok::<_,crate::Error>((k,panels,per,horizontal,info,small,w,h))
        })();
        shared.geometry=geometry.into_inner();shared.tables=last.into_inner().tables;
        let work=crate::layout::print_work::take();
        crate::layout::print_work::add(earlier);
        (fit,work)
    });
    for ((sample,units),fit) in samples.into_iter().zip(fitted) {
        ctl.check()?;
        let (fit,work)=fit;crate::layout::print_work::add(work);
        let (k,panels,per,horizontal,info,small,w,h)=fit?;
        result.sample_scales.insert(sample.clone(), info.clone());
        if result.sample_scales.len() == 1 {
            result.um_per_mm = k;
            result.auto_scale = (!(p.um_per_mm > 0.0 && p.um_per_mm.is_finite())).then_some(info);
        }
        result.cut_stats.clusters += units.len();
        result.cut_stats.cuts += panels.len().saturating_sub(units.len());
        let fw = if small {
            panels
                .iter()
                .map(|q| frame_width(q, areas))
                .fold(0.0, f64::max)
                / k
        } else {
            w
        };
        for pg in panels.chunks(per) {
            let sum_h = pg.iter().map(|q| (q.rect[3] - q.rect[1]) / k).sum::<f64>();
            let gap = if !small && pg.len() > 1 {
                ((h - sum_h) / (pg.len() - 1) as f64).clamp(p.writing_gap_mm, 20.0)
            } else {
                p.writing_gap_mm
            };
            let block = if horizontal {
                [
                    fw * pg.len() as f64 + gap * (pg.len() - 1) as f64,
                    pg.iter()
                        .map(|q| (q.rect[3] - q.rect[1]) / k)
                        .fold(0.0, f64::max),
                ]
            } else {
                [fw, sum_h + gap * (pg.len() - 1) as f64]
            };
            let mut sheet = result.sheet_bodies.len();
            let mut bounds = body(&p, page, sheet, 1);
            let mut origin = [bounds.body_rect_mm[0] + (w - block[0]) / 2.0, bounds.body_rect_mm[1]];
            if small && let Some((pi, next, xy, delta)) = vacancy(&result, &p, page, &sample, block)
            {
                sheet = pi;
                bounds = next;
                origin = xy;
                for s in result.strips.iter_mut().filter(|s| s.sheet == pi) {
                    s.origin_mm[1] += delta;
                }
                result.sheet_bodies[pi] = bounds.clone();
            }
            if sheet == result.sheet_bodies.len() {
                result.sheet_bodies.push(bounds);
            }
            let mut pos = origin;
            for q in pg {
                let height=(q.rect[3]-q.rect[1])/k;
                let row=items::row_rect(&p,page,result.sheet_bodies[sheet].body_rect_mm,pos[1],height);
                let fw=if p.template==Some(items::TemplateId::Corner) && !small {pos[0]=row[0];row[2]-row[0]}else{fw};
                let area = areas[q.ai].rec.id.clone();
                let key = strip_key(&area, q.gs.iter().map(|g| g.id));
                let own = tight(&q.gs, 0.0, &areas[q.ai].img);
                let offset = fw / 2.0 - ((own[0] + own[2]) / 2.0 - q.rect[0]) / k;
                let height = (q.rect[3] - q.rect[1]) / k;
                let band = SheetBand {
                    item_id: None,
                    key: key.clone(),
                    offset_mm: offset,
                    grains: q.gs.iter().map(|g| g.id).collect(),
                    mosaic_rect_um: q.rect,
                    core_um: q.rect,
                    cuts: Vec::new(),
                    cut_sources: Vec::new(),
                    gap_after_um: None,
                    repeated_um: Some(Vec::new()),
                };
                result.strips.push(SheetStrip {
                    section_um_per_mm: None, section_references: false, locked: false,
                    image_top_mm: Some(0.0),
                    transform: None,
                    key,
                    sheet,
                    origin_mm: pos,
                    size_mm: [fw, height],
                    sample: sample.clone(),
                    area,
                    row: 1,
                    cont: false,
                    labelled: true,
                    label: String::new(),
                    bands: vec![band],
                    hidden: false,
                    neighbours: Vec::new(),
                    shares_gap_with: None,
                });
                if horizontal {
                    pos[0] += fw + gap;
                } else {
                    pos[1] += height + gap;
                }
            }
        }
    }
    result.cut_stats.grains = result.targets.values().map(Vec::len).sum();
    let mh = result
        .sheet_bodies
        .iter()
        .map(|b| b.header_mm)
        .fold(0.0, f64::max);
    result.cut_stats.header_mm = [mh, mh];
    ctl.check()?;
    Ok(result)
}

/// A raster swatch sampled *after* tone, local adjustments and enhancement.
/// Using the same tagged image pixels as the mosaic keeps colour management
/// and any final-page image brightness treatment identical for fills and masks.
pub(super) fn background_png(png: &[u8], rect: [f64; 4], grains: &[Grain]) -> Vec<u8> {
    let level = ::image::load_from_memory(png)
        .ok()
        .map(|image| {
            let image = image.into_luma8();
            let (w, h) = image.dimensions();
            let mut histogram = [0usize; 256];
            let mut border = [0usize; 256];
            for gy in 0..=48 {
                for gx in 0..=64 {
                    let px = ((w - 1) as u64 * gx / 64) as u32;
                    let py = ((h - 1) as u64 * gy / 48) as u32;
                    let value = image.get_pixel(px, py).0[0] as usize;
                    if gx == 0 || gx == 64 || gy == 0 || gy == 48 {
                        border[value] += 1;
                    }
                    let x = rect[0] + (px as f64 + 0.5) / w as f64 * (rect[2] - rect[0]);
                    let y = rect[1] + (py as f64 + 0.5) / h as f64 * (rect[3] - rect[1]);
                    if !grains.iter().any(|g| {
                        x >= g.bbox_um[0]
                            && x <= g.bbox_um[2]
                            && y >= g.bbox_um[1]
                            && y <= g.bbox_um[3]
                    }) {
                        histogram[value] += 1;
                    }
                }
            }
            let histogram = if histogram.iter().any(|&n| n > 0) {
                histogram
            } else {
                border
            };
            (0..256)
                .max_by_key(|&v| (histogram[v], std::cmp::Reverse(v)))
                .unwrap_or(0) as u8
        })
        .unwrap_or(0);
    // At most 256 tagged swatches (less than 32 KiB). Reusing the exact
    // encoded bytes makes picture work counters count real encoder calls.
    thread_local! {static SWATCHES:std::cell::RefCell<BTreeMap<u8,Vec<u8>>>=Default::default();}
    SWATCHES.with(|cache|cache.borrow_mut().entry(level).or_insert_with(||crate::image::encode_png_display_gray(1,1,&[level])).clone())
}

/// The full renderer's successful native crop/downsample dimensions, without
/// allocating pixels. Screen warnings must not wait for a PNG or an export.
pub(super) fn frame_resolution([w,h]:[usize;2],size:[f64;2])->f64 {
    if size.iter().any(|v|!v.is_finite() || *v<=0.0){return 0.0;}
    let factor=(600.0*size[0]/25.4/w as f64).min(600.0*size[1]/25.4/h as f64).min(1.0);
    let dims=if factor<1.0 {[(w as f64*factor).floor().max(1.0),(h as f64*factor).floor().max(1.0)]}else{[w as f64,h as f64]};
    (dims[0]/size[0]).min(dims[1]/size[1])*25.4
}

/// Use native crop pixels. Only reduce images whose *embedded* resolution exceeds
/// 600 dpi. PNG dimensions are authoritative, including staged full-quality jobs.
pub(super) fn limit_resolution(png: &mut Vec<u8>, size: [f64; 2]) -> f64 {
    if png.len() < 24 || size.iter().any(|v| !v.is_finite() || *v <= 0.0) {
        return 0.0;
    }
    let w = u32::from_be_bytes(png[16..20].try_into().unwrap());
    let h = u32::from_be_bytes(png[20..24].try_into().unwrap());
    let factor = (600.0 * size[0] / 25.4 / w as f64)
        .min(600.0 * size[1] / 25.4 / h as f64)
        .min(1.0);
    let mut dims = [w, h];
    if factor < 1.0
        && let Ok(img) = ::image::load_from_memory(png)
    {
        dims = [
            (w as f64 * factor).floor().max(1.0) as u32,
            (h as f64 * factor).floor().max(1.0) as u32,
        ];
        let small = img.resize_exact(dims[0], dims[1], ::image::imageops::FilterType::Lanczos3);
        let mut out = std::io::Cursor::new(Vec::new());
        if small.write_to(&mut out, ::image::ImageFormat::Png).is_ok() {
            *png = out.into_inner();
        } else {
            dims = [w, h];
        }
    }
    (dims[0] as f64 / size[0]).min(dims[1] as f64 / size[1]) * 25.4
}

fn measure(text: &str, size: f64, bold: bool) -> f64 {
    let face = ttf_parser::Face::parse(include_bytes!("../../../assets/fonts/DejaVuSans.ttf"), 0)
        .expect("bundled font");
    let advances = text
        .chars()
        .map(|ch| {
            face.glyph_index(ch)
                .and_then(|id| face.glyph_hor_advance(id))
                .map_or(face.units_per_em() as f64, |n| n as f64)
        })
        .sum::<f64>();
    advances / face.units_per_em() as f64 * size * if bold { 1.08 } else { 1.02 }
}
fn ellipsize(text: &str, width: f64, size: f64, bold: bool) -> String {
    if measure(text, size, bold) <= width {
        return text.into();
    }
    if measure("…", size, bold) > width {
        return String::new();
    }
    let mut out = text.to_string();
    while measure(&format!("{out}…"), size, bold) > width {
        out.pop();
    }
    out.push('…');
    out
}

fn field(v: &Option<String>) -> &str {
    v.as_deref().unwrap_or("").trim()
}
pub(super) fn details(meta: &SheetMeta, name: &str) -> (String, String) {
    let Some(d) = meta.sample_metadata.get(name) else {
        return (name.into(), String::new());
    };
    let lead = if field(&d.lab_number).is_empty() {
        name.into()
    } else {
        format!("{name} ({})", field(&d.lab_number))
    };
    let collector = match (field(&d.collector), field(&d.organisation)) {
        ("", o) => o.into(),
        (c, "") => c.into(),
        (c, o) => format!("{c} ({o})"),
    };
    let items = [
        field(&d.mineral),
        field(&d.rock_type),
        field(&d.age),
        field(&d.location),
        &collector,
        field(&d.batch),
        field(&d.date),
    ]
    .into_iter()
    .filter(|s| !s.is_empty())
    .collect::<Vec<_>>()
    .join(" · ");
    (lead, items)
}
pub(super) fn header(
    s: &mut String,
    p: &SheetParams,
    meta: &SheetMeta,
    page: super::super::Paper,
    names: &[String],
) {
    let m = p.margin_mm;
    let width = page.w_mm - 2.0 * m;
    for (i, name) in names.iter().enumerate() {
        let (lead, rest) = details(meta, name);
        let suffix = if rest.is_empty() {
            rest
        } else {
            format!(" · {rest}")
        };
        let natural = measure(&lead, 3.4, true) + measure(&suffix, 2.8, false);
        let factor = (width / natural.max(0.001)).clamp(0.75, 1.0);
        let fs = 3.4 * factor;
        let rs = 2.8 * factor;
        let lead = ellipsize(&lead, width, fs, true);
        let left = (width - measure(&lead, fs, true)).max(0.0);
        let rest = if left < measure("…", rs, false) {
            String::new()
        } else {
            ellipsize(&suffix, left, rs, false)
        };
        let y = m + 3.6 + i as f64 * 5.0;
        let _ = write!(
            s,
            r#"<text data-header="compact" x="{m:.3}" y="{y:.3}" font-size="{fs:.3}" fill="{INK}"><tspan font-weight="bold">{}</tspan><tspan font-size="{rs:.3}">{}</tspan></text>"#,
            esc(&lead),
            esc(&rest)
        );
    }
}
fn basename(s: &str) -> &str {
    s.rsplit(['/', '\\']).find(|v| !v.is_empty()).unwrap_or("")
}
pub(super) fn footer(
    s: &mut String,
    p: &SheetParams,
    meta: &SheetMeta,
    page: super::super::Paper,
    i: usize,
    n: usize,
) {
    let m = p.margin_mm;
    let right = page.w_mm - m;
    let y = page.h_mm - m - 1.0;
    let number = format!("Page {i} / {n}");
    let reserve = measure(&number, 2.2, true) + 4.0;
    let filename = if p.registration_file.is_empty() {
        format!("{}_print_registration.json", basename(&meta.package))
    } else {
        basename(&p.registration_file).to_string()
    };
    let note = format!(
        "{} · registration {} · {} · {} · {} kV · WD {} mm · {} µm/px · imaged {} · printed {}",
        basename(&meta.package),
        filename,
        meta.instrument,
        meta.detector,
        meta.kv.map_or(String::new(), |v| fmt(v, 1)),
        meta.wd_mm.map_or(String::new(), |v| fmt(v, 1)),
        fmt(meta.um_per_px, 3),
        meta.date,
        p.printed
    );
    let note = ellipsize(&note, page.w_mm - 2.0 * m - reserve, 1.9, false);
    let _ = write!(
        s,
        r#"<text data-footer="metadata" x="{m:.3}" y="{y:.3}" font-size="1.9" fill="{GREY}">{}</text><text x="{right:.3}" y="{y:.3}" font-size="2.2" text-anchor="end" fill="{INK}">{}</text>"#,
        esc(&note),
        esc(&number)
    );
}

fn free(r: [f64; 4], bounds: [f64; 4], busy: &[[f64; 4]]) -> bool {
    contains(bounds, r) && busy.iter().all(|b| !intersects(*b, r))
}
fn pocket(size: [f64; 2], bounds: [f64; 4], busy: &[[f64; 4]]) -> Option<[f64; 4]> {
    // Corner-first, then a bounded grid. Pixel values never affect placement.
    let mut candidates = vec![
        [bounds[0] + 0.5, bounds[1] + 0.5],
        [bounds[2] - size[0] - 0.5, bounds[3] - size[1] - 0.5],
        [bounds[0] + 0.5, bounds[3] - size[1] - 0.5],
    ];
    for iy in 0..=24 {
        for ix in 0..=64 {
            candidates.push([
                bounds[0]
                    + 0.5
                    + (bounds[2] - bounds[0] - size[0] - 1.0).max(0.0) * ix as f64 / 64.0,
                bounds[1]
                    + 0.5
                    + (bounds[3] - bounds[1] - size[1] - 1.0).max(0.0) * iy as f64 / 24.0,
            ]);
        }
    }
    candidates
        .into_iter()
        .map(|[x, y]| [x, y, x + size[0], y + size[1]])
        .find(|r| free(*r, bounds, busy))
}
#[allow(clippy::too_many_arguments)]
pub(super) fn annotations(
    s: &mut String,
    q: &Piece,
    visible: &[&Grain],
    xy: [f64; 2],
    k: f64,
    paper_scale: f64,
    p: &SheetParams,
    key: bool,
    label: &str,
    frame: Option<[f64; 4]>,
    pinned: &[[f64; 4]],
) -> usize {
    let [x, y] = xy;
    let bounds = frame.unwrap_or([x, y, x + q.w(k), y + q.h(k)]);
    let mut busy: Vec<_> = visible
        .iter()
        .filter(|g| intersects(q.rect, g.bbox_um))
        .map(|g| {
            [
                x + (g.bbox_um[0] - q.rect[0]) / k - 0.35,
                y + (g.bbox_um[1] - q.rect[1]) / k - 0.35,
                x + (g.bbox_um[2] - q.rect[0]) / k + 0.35,
                y + (g.bbox_um[3] - q.rect[1]) / k + 0.35,
            ]
        })
        .collect();
    // Hand-pinned labels are fixed paper content, including their clearance.
    busy.extend_from_slice(pinned);
    let grain_boxes = busy.len();
    if key {
        // Choose a readable physical paper span even after a piece transform.
        let bar = arrange::scale_bar(k / paper_scale, (q.w(k) * paper_scale * 0.2).min(20.0));
        let bw = bar / k;
        if let Some(r) = pocket(
            [bw.max(measure(&format!("{bar} µm"), 1.8, false)) + 1.0, 4.2],
            bounds,
            &busy,
        ) {
            let bx = r[0] + 0.5;
            let by = r[3] - 0.7;
            let _ = write!(
                s,
                r#"<g data-scale-um="{bar}" fill="white" stroke="black" paint-order="stroke"><path d="M{bx:.4} {by:.4} h{bw:.4}" stroke="white" stroke-width="0.45"/><text x="{bx:.4}" y="{:.4}" font-size="1.8" stroke-width="0.25">{} µm</text></g>"#,
                by - 1.2,
                bar
            );
            busy.push(r);
        }
        let d = if p.spot_sizes_um.contains(&25.0) {
            25.0
        } else {
            p.spot_sizes_um.first().copied().unwrap_or(25.0)
        };
        let radius = d / k / 2.0;
        let text = format!("{} µm", super::super::fmt_num(d));
        let tw = measure(&text, 1.6, false);
        if let Some(r) = pocket(
            [(radius * 2.0).max(tw) + 1.0, radius * 2.0 + 2.7],
            bounds,
            &busy,
        ) {
            let cx = (r[0] + r[2]) / 2.0;
            let cy = r[1] + radius + 0.3;
            let _ = write!(
                s,
                r#"<circle data-spot-um="{d}" cx="{cx:.5}" cy="{cy:.5}" r="{radius:.5}" fill="white"/><text x="{cx:.5}" y="{:.5}" font-size="1.6" text-anchor="middle" fill="white">{}</text>"#,
                r[3] - 0.3,
                esc(&text)
            );
            busy.push(r);
        }
    }
    let short = ellipsize(label, q.w(k).min(60.0) - 2.0, 1.6, false);
    if let Some(r) = pocket([measure(&short, 1.6, false) + 1.0, 2.6], bounds, &busy) {
        let _ = write!(
            s,
            r#"<text data-band-label="true" x="{:.4}" y="{:.4}" font-size="1.6" fill="white">{}</text>"#,
            r[0] + 0.3,
            r[3] - 0.5,
            esc(&short)
        );
        busy.push(r);
    }
    let mut skipped = 0;
    if p.grain_labels {
        for g in &q.grains {
            let text = g.label.clone().unwrap_or_else(|| g.number.to_string());
            let width = measure(&text, 1.8, false) + 0.6;
            let height = 2.5;
            let b = [
                x + (g.bbox_um[0] - q.rect[0]) / k,
                y + (g.bbox_um[1] - q.rect[1]) / k,
                x + (g.bbox_um[2] - q.rect[0]) / k,
                y + (g.bbox_um[3] - q.rect[1]) / k,
            ];
            let mid = (b[0] + b[2]) / 2.0;
            let my = (b[1] + b[3]) / 2.0;
            let candidates = [
                [
                    mid - width / 2.0,
                    b[1] - height - 0.5,
                    mid + width / 2.0,
                    b[1] - 0.5,
                ],
                [
                    mid - width / 2.0,
                    b[3] + 0.5,
                    mid + width / 2.0,
                    b[3] + 0.5 + height,
                ],
                [
                    b[2] + 0.5,
                    my - height / 2.0,
                    b[2] + 0.5 + width,
                    my + height / 2.0,
                ],
                [
                    b[0] - width - 0.5,
                    my - height / 2.0,
                    b[0] - 0.5,
                    my + height / 2.0,
                ],
            ];
            let mut placed = candidates.into_iter().find(|r| free(*r, bounds, &busy));
            let mut leader = None;
            if placed.is_none() {
                // Short, axis-aligned leaders only. Reserve the complete stroke
                // corridor; it cannot cross another grain or an annotation.
                'search: for step in 1..=20 {
                    let dist = step as f64;
                    let options = [
                        (
                            [
                                mid - width / 2.0,
                                b[1] - height - dist,
                                mid + width / 2.0,
                                b[1] - dist,
                            ],
                            [mid, b[1] - 0.45],
                            [mid, b[1] - dist],
                        ),
                        (
                            [
                                mid - width / 2.0,
                                b[3] + dist,
                                mid + width / 2.0,
                                b[3] + dist + height,
                            ],
                            [mid, b[3] + 0.45],
                            [mid, b[3] + dist],
                        ),
                        (
                            [
                                b[2] + dist,
                                my - height / 2.0,
                                b[2] + dist + width,
                                my + height / 2.0,
                            ],
                            [b[2] + 0.45, my],
                            [b[2] + dist, my],
                        ),
                        (
                            [
                                b[0] - dist - width,
                                my - height / 2.0,
                                b[0] - dist,
                                my + height / 2.0,
                            ],
                            [b[0] - 0.45, my],
                            [b[0] - dist, my],
                        ),
                    ];
                    for (r, a, z) in options {
                        let corridor = [
                            a[0].min(z[0]) - 0.07,
                            a[1].min(z[1]) - 0.07,
                            a[0].max(z[0]) + 0.07,
                            a[1].max(z[1]) + 0.07,
                        ];
                        if free(r, bounds, &busy) && free(corridor, bounds, &busy) {
                            placed = Some(r);
                            leader = Some((a, z, corridor));
                            break 'search;
                        }
                    }
                }
            }
            if placed.is_none() {
                'nearby: for distance in 2..=16 {
                    for (dx, dy) in [(-1.0, -1.0), (1.0, -1.0), (-1.0, 1.0), (1.0, 1.0)] {
                        let cx = if dx < 0.0 {
                            b[0] - distance as f64 - width / 2.0
                        } else {
                            b[2] + distance as f64 + width / 2.0
                        };
                        let cy = if dy < 0.0 {
                            b[1] - distance as f64 - height / 2.0
                        } else {
                            b[3] + distance as f64 + height / 2.0
                        };
                        let r = [
                            cx - width / 2.0,
                            cy - height / 2.0,
                            cx + width / 2.0,
                            cy + height / 2.0,
                        ];
                        let a = [
                            if dx < 0.0 { b[0] - 0.45 } else { b[2] + 0.45 },
                            if dy < 0.0 { b[1] - 0.45 } else { b[3] + 0.45 },
                        ];
                        let z = [a[0].clamp(r[0], r[2]), a[1].clamp(r[1], r[3])];
                        let corridor = [
                            a[0].min(z[0]) - 0.07,
                            a[1].min(z[1]) - 0.07,
                            a[0].max(z[0]) + 0.07,
                            a[1].max(z[1]) + 0.07,
                        ];
                        if free(r, bounds, &busy) && free(corridor, bounds, &busy) {
                            placed = Some(r);
                            leader = Some((a, z, corridor));
                            break 'nearby;
                        }
                    }
                }
            }
            if let Some(r) = placed {
                if let Some((a, z, corridor)) = leader {
                    let _ = write!(
                        s,
                        r#"<path data-grain-leader="{}" d="M{:.4} {:.4} L{:.4} {:.4}" stroke="white" stroke-width="0.12" fill="none"/>"#,
                        g.id, a[0], a[1], z[0], z[1]
                    );
                    busy.push(corridor);
                }
                let _ = write!(
                    s,
                    r#"<text data-grain-label="{}" x="{:.4}" y="{:.4}" font-size="1.8" fill="white">{}</text>"#,
                    g.id,
                    r[0] + 0.3,
                    r[3] - 0.5,
                    esc(&text)
                );
                busy.push(r);
            } else {
                skipped += 1;
            }
        }
    }
    for r in &busy[grain_boxes..] {
        let _ = write!(
            s,
            r#"<g data-annotation-box="{:.5} {:.5} {:.5} {:.5}"/>"#,
            r[0], r[1], r[2], r[3]
        );
    }
    skipped
}

fn intersection(a: [f64; 4], b: [f64; 4]) -> Option<[f64; 4]> {
    let r = [
        a[0].max(b[0]),
        a[1].max(b[1]),
        a[2].min(b[2]),
        a[3].min(b[3]),
    ];
    (r[0] < r[2] && r[1] < r[3]).then_some(r)
}
fn subtract(a: [f64; 4], b: [f64; 4]) -> Vec<[f64; 4]> {
    let Some(i) = intersection(a, b) else {
        return vec![a];
    };
    [
        [a[0], a[1], a[2], i[1]],
        [a[0], i[3], a[2], a[3]],
        [a[0], i[1], i[0], i[3]],
        [i[2], i[1], a[2], i[3]],
    ]
    .into_iter()
    .filter(|r| r[0] < r[2] && r[1] < r[3])
    .collect()
}
/// Mask just foreign detections, with owner boxes subtracted as an invariant.
pub(super) fn masks(rect: [f64; 4], owners: &[&Grain], all: &[Grain]) -> Vec<[f64; 4]> {
    all.iter()
        .filter(|g| g.is_grain() && intersects(rect,g.bbox_um) && !owners.iter().any(|v| v.id == g.id))
        .flat_map(|g| {
            let mut pieces = intersection(rect, g.bbox_um)
                .into_iter()
                .collect::<Vec<_>>();
            for owner in owners {
                pieces = pieces
                    .into_iter()
                    .flat_map(|r| subtract(r, owner.bbox_um))
                    .collect();
            }
            pieces
        })
        .collect()
}
pub(super) fn covered(rect: [f64; 4], masks: &[[f64; 4]]) -> bool {
    let mut pieces = vec![rect];
    for &mask in masks {
        pieces = pieces.into_iter().flat_map(|r| subtract(r, mask)).collect();
    }
    pieces.is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{project::AreaRecord, readers::AreaMeta};
    fn grains(n: usize, seed: usize) -> Vec<Grain> {
        let mut x = 100.0;
        let mut out = Vec::new();
        for i in 0..n {
            let width = 80.0 + ((seed * 23 + i * 53) % 180) as f64;
            let y = 100.0 + ((i + seed) % 3) as f64 * 7.0;
            out.push(serde_json::from_value(serde_json::json!({"id":format!("40000000-0000-4000-8000-{:012}",i+1),"number":i+1,"bbox_um":[x,y,x+width,y+120.0],"polygon_um":[[x,y],[x+width,y],[x+width,y+120.0],[x,y+120.0]],"centroid_um":[x+width/2.0,y+60.0],"area_um2":width*120.0,"eq_diameter_um":120.0,"major_um":width,"minor_um":120.0,"orientation_deg":0.0,"mean_intensity":0.5,"manual":true,"scale_bar_um":25.0})).unwrap());
            x += width + 2.0 + ((seed * 31 + i * 17) % 209) as f64;
        }
        out
    }
    #[test]
    fn minimax_and_no_one_band_fallback_match_brute_force_over_every_clean_cut() {
        let rec = AreaRecord::from_meta(&AreaMeta {
            id: "A".into(),
            name: "Area A".into(),
            grid: None,
            pixel_size_nm: 1000.0,
            field_um: None,
            pitch_um: None,
            stage_sign: [1.0, 1.0],
            tiles: Vec::new(),
            meta: Default::default(),
        });
        let image = AreaImage {
            source_size_um: None,
            edits: None,
            id: "A",
            name: "Area A",
            sample: "Sample A",
            w: 20000,
            h: 2000,
            px: &[],
            lut: std::array::from_fn(|i| i as u8),
            um_per_px: 1.0,
        };
        let areas = [SheetArea {
            rec: &rec,
            img: image,
        }];
        for seed in 0..12 {
            for count in 4..=11 {
                let all = grains(count, seed);
                let gs: Vec<_> = all.iter().collect();
                let pad = 40.0;
                let mut optimal = f64::INFINITY;
                let mut one = f64::INFINITY;
                let p = SheetParams {
                    paper: "letter".into(),
                    min_grain_um: 0.0,
                    pad_um: pad,
                    ..Default::default()
                };
                let bounds = body(&p, [279.4, 215.9], 0, 1).body_rect_mm;
                let w = bounds[2] - bounds[0];
                let h = bounds[3] - bounds[1];
                let median = {
                    let mut v: Vec<_> = gs
                        .iter()
                        .map(|g| (g.bbox_um[2] - g.bbox_um[0]).max(120.0))
                        .collect();
                    v.sort_by(f64::total_cmp);
                    quantile(&v, 0.5)
                };
                let actual_pad = pad.max(median * 0.16);
                let floor = median / p.largest_grain_mm;
                let mut brute: BTreeMap<usize, (f64, f64)> = BTreeMap::new();
                let mut candidates = Vec::new();
                // Exhaust every subset of every clean boundary, without the DP.
                for cuts in 0usize..(1 << (count - 1)) {
                    let bands = cuts.count_ones() as usize + 1;
                    let min_count = if bands == 1 {
                        1
                    } else {
                        (0.6 * count as f64 / bands as f64).ceil() as usize
                    };
                    let mut from = 0;
                    let mut panels = Vec::new();
                    let mut valid = true;
                    for to in 1..=count {
                        if to == count || cuts & (1 << (to - 1)) != 0 {
                            if to - from < min_count {
                                valid = false;
                                break;
                            }
                            let own = gs[from..to].to_vec();
                            let rect = crop(&own, actual_pad, &areas[0].img, &all);
                            panels.push(Panel {
                                ai: 0,
                                gs: own,
                                rect,
                            });
                            from = to;
                        }
                    }
                    if !valid {
                        continue;
                    }
                    let width = panels
                        .iter()
                        .map(|q| frame_width(q, &areas))
                        .fold(0.0, f64::max);
                    let imbalance = panels
                        .iter()
                        .map(|q| (q.gs.len() as f64 - count as f64 / bands as f64).powi(2))
                        .sum::<f64>();
                    let score = brute.entry(bands).or_insert((f64::INFINITY, f64::INFINITY));
                    if width < score.0 - 1e-8
                        || ((width - score.0).abs() < 1e-8 && imbalance < score.1)
                    {
                        *score = (width, imbalance);
                    }
                    if let Some((k, _)) = fit(&p, &panels, &areas, floor, w, h, 1) {
                        candidates.push((bands, k, spread(&panels), width));
                        optimal = optimal.min(k);
                        if bands == 1 {
                            one = k;
                        }
                    }
                }
                for (bands, expected) in brute {
                    let paths = partitions(&gs, bands, 0, 0.0, actual_pad, 0, &areas, &all, None, &Default::default(), &Default::default());
                    assert!(!paths.is_empty());
                    let got = paths
                        .iter()
                        .map(|v| {
                            let width =
                                v.iter().map(|q| frame_width(q, &areas)).fold(0.0, f64::max);
                            let imbalance = v
                                .iter()
                                .map(|q| (q.gs.len() as f64 - count as f64 / bands as f64).powi(2))
                                .sum::<f64>();
                            (width, imbalance)
                        })
                        .min_by(|a, b| a.0.total_cmp(&b.0).then(a.1.total_cmp(&b.1)))
                        .unwrap();
                    assert!(
                        (got.0 - expected.0).abs() < 1e-7,
                        "width {seed}/{count}/{bands}: {got:?} {expected:?}"
                    );
                    assert!(
                        (got.1 - expected.1).abs() < 1e-7,
                        "balance {seed}/{count}/{bands}"
                    );
                }
                // Independently rank every feasible clean partition admitted by
                // the 3% policy, including height-limited ties and width ties.
                for bands in 2..=count.min(4) {
                    let best = candidates
                        .iter()
                        .filter(|v| v.0 == bands)
                        .map(|v| v.1)
                        .fold(f64::INFINITY, f64::min);
                    if !best.is_finite() {
                        continue;
                    }
                    let cap = best * 1.03;
                    let expected = candidates
                        .iter()
                        .filter(|v| v.0 == bands && v.1 <= cap + 1e-8)
                        .min_by(|a, b| a.2.cmp(&b.2).then(a.3.total_cmp(&b.3)))
                        .unwrap();
                    let paths = partitions(
                        &gs,
                        bands,
                        0,
                        0.0,
                        actual_pad,
                        0,
                        &areas,
                        &all,
                        Some(FitSearch {
                            width: w,
                            height: h,
                            gap: p.writing_gap_mm,
                            floor,
                            pages: 1,
                            fixed: None,
                            balance_scale: Some(cap),
                        }),
                        &Default::default(),
                        &Default::default(),
                    );
                    let actual = paths
                        .iter()
                        .filter_map(|path| {
                            fit(&p, path, &areas, floor, w, h, 1)
                                .filter(|(k, _)| *k <= cap + 1e-8)
                                .map(|_| (spread(path), widest(path, &areas)))
                        })
                        .min_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)))
                        .unwrap();
                    assert_eq!(actual.0, expected.2, "count spread {seed}/{count}/{bands}");
                    assert!(
                        (actual.1 - expected.3).abs() < 1e-7,
                        "width tie {seed}/{count}/{bands}: {actual:?} {expected:?}"
                    );
                }
                let map = BTreeMap::from([("A".into(), all)]);
                let plan = plan(
                    &p,
                    &areas,
                    &map,
                    &Ownership::default(),
                    &SheetMeta::default(),
                );
                assert!(
                    plan.um_per_mm <= optimal * 1.03 + 1e-7,
                    "scale {seed}/{count}: {} > brute {optimal}",
                    plan.um_per_mm
                );
                if optimal < one - 1e-7 {
                    assert!(plan.strips.len() > 1, "one-band regression {seed}/{count}");
                }
            }
        }
    }
}

#[cfg(test)]
#[path = "partition_oracle.rs"]
mod partition_oracle;
#[cfg(test)]
#[test]
fn repeated_width_thresholds_keep_original_paths() {
    for seed in 0..180usize {
        let len=5+seed%15;
        let mut widths=vec![vec![0.;len];len];let mut heights=widths.clone();
        let ends:Vec<_>=(0..len).map(|i|i*(1+seed%3)).collect();
        for a in 0..len {for b in a+1..len {
            widths[a][b]=((b-a)*13+(a*17+seed*31)%23) as f64;
            heights[a][b]=((b-a)*7+(b*19+seed)%13) as f64;
        }}
        let n=2+seed%3;let scale=1.+(seed%7) as f64/3.;
        let f=FitSearch {width:60.,height:100.,gap:3.,floor:0.1,pages:2,fixed:None,balance_scale:None};
        assert_eq!(balanced_partition(&widths,&heights,&ends,n,f,scale),partition_oracle::balanced_partition(&widths,&heights,&ends,n,f,scale),"seed {seed}");
    }
}

#[cfg(test)]
#[test]
fn probe_reuse_keeps_original_paths_with_ties_and_nonfinite_widths() {
    let mut seed=173u64;
    let mut rand=||{seed=seed.wrapping_mul(6364136223846793005).wrapping_add(1);(seed>>32) as usize};
    for case in 0..600 {
        let len=5+rand()%35;let n=1+rand()%(len-1);
        let mut widths=vec![vec![0.;len];len];let mut heights=widths.clone();
        let ends:Vec<_>=(0..len).map(|i|i*3).collect();
        for a in 0..len {for b in a+1..len {
            widths[a][b]=if case%17==0 && (a+b)%7==0 {f64::NAN}else{(rand()%160) as f64};
            heights[a][b]=(rand()%50) as f64;
        }}
        let f=FitSearch {width:60.,height:100.,gap:3.,floor:0.1,pages:1+rand()%4,fixed:(case%3!=0).then_some(1.+(rand()%20) as f64/5.),balance_scale:None};
        let low=1+rand()%10;let counts=(case%2==0).then_some((ends.as_slice(),low,low+rand()%30));
        assert_eq!(scale_partition_range(&widths,&heights,n,f,counts,&mut Vec::new()),partition_oracle::scale_partition_range(&widths,&heights,n,f,counts,&mut Vec::new()),"case {case}");
    }
}
