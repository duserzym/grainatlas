//! Automatic page fitting. Fixed-scale plans keep their historical cuts.
use super::*;

/// Prefer equal owner counts at necessary cuts. Every candidate still goes
/// through split_at: mosaic rectangles, whole owners and repeated context win.
#[allow(clippy::too_many_arguments)]
pub(super) fn cut<'g>(q: &Piece<'g>, d: usize, capacity: f64, full: f64, other: f64,
    ctx: &CutContext<'_, 'g>, img: &AreaImage, balance: bool) -> Option<(Piece<'g>, Piece<'g>, bool)> {
    let legacy = cut_piece(q, d, capacity, full, other, ctx, img)?;
    if !balance || legacy.2 { return Some(legacy); }
    let count = q.grains.len();
    let parts = count.div_ceil(legacy.0.grains.len().max(1)).max(2);
    let target = count.div_ceil(parts);
    let mut centres: Vec<_> = q.grains.iter().map(|g| g.centroid_um[d]).collect();
    centres.sort_by(f64::total_cmp);
    let mut candidates: Vec<_> = centres.windows(2).enumerate()
        .filter(|(_, w)| w[0] < w[1])
        .map(|(i, w)| ((i+1).abs_diff(target), (w[0]+w[1])/2.0)).collect();
    candidates.sort_by(|a,b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)));
    for (_, at) in candidates {
        // Empty columns/rows only: a balanced band must not buy balance by
        // moving a grain away from its two-dimensional context.
        if q.grains.iter().any(|g| g.bbox_um[d] < at && at < g.bbox_um[d+2]) { continue; }
        if let Some((a,b)) = split_at(q,d,at,ctx,img)
            && a.rect[d+2]-a.rect[d] <= capacity+1e-7 && a.rect[3-d]-a.rect[1-d] <= other+1e-7
        {
            let parts=(a,b);
            if cut_penalty(&parts, ctx) <= 1e-12 { return Some((parts.0,parts.1,false)); }
        }
    }
    Some(legacy)
}

/// Fit each sample separately. Search a bounded deterministic scale grid then
/// refine the best fitting interval. Retain the baseline page count, targets,
/// strays and context; enlarging never hides a grain or creates another sheet.
pub(super) fn plan(p: &SheetParams, areas: &[SheetArea], grains: &BTreeMap<String, Vec<Grain>>,
    ownership: &Ownership, meta: &SheetMeta) -> SheetPlan {
    let baseline = place_lines(p,areas,meta,cut_sheets(p,areas,grains,ownership,false,None));
    let mut names: Vec<_> = baseline.strips.iter().map(|s|s.sample.clone()).collect();
    let mut seen=std::collections::BTreeSet::new();
    names.retain(|name|seen.insert(name.clone()));
    if names.is_empty() { return baseline; }
    // Cuts and per-sample orphan joins can change the counts. Every band owns
    // at least one grain, so these mount-wide bounds also cover sheet numbers.
    let mut heading_stats = baseline.cut_stats.clone();
    heading_stats.grains += heading_stats.strays;
    heading_stats.bands = heading_stats.grains;
    heading_stats.strays = heading_stats.grains;
    let heading_sheets = heading_stats.grains.max(baseline.sheet_bodies.len());
    let mut result = baseline.clone();
    result.strips.clear(); result.sheet_bodies.clear(); result.lines=Some(Vec::new());
    result.strays.clear(); result.targets.values_mut().for_each(Vec::clear);
    result.cut_stats=SheetStats { header_mm:baseline.cut_stats.header_mm, ..Default::default() };
    for name in names {
        let subset: BTreeMap<_,_> = areas.iter().map(|a| {
            let fallback=ownership.sample_of(&a.rec.id).unwrap_or(a.img.sample);
            (a.rec.id.clone(),grains.get(&a.rec.id).into_iter().flatten()
                .filter(|g|grain_sample(g,fallback)==name).cloned().collect())
        }).collect();
        let mut start=place_lines(p,areas,meta,cut_sheets(p,areas,&subset,ownership,false,None));
        if p.packing==Packing::Packed {place_packed(&mut start,&[]);}
        let mut scale=start.auto_scale.clone().expect("auto scale");
        let max_pages=start.sheet_bodies.len();
        let make = |k, balance| {
            let fixed=SheetParams {um_per_mm:k,..p.clone()};
            let mut draft=place_lines(&fixed,areas,meta,cut_sheets(&fixed,areas,&subset,ownership,balance,None));
            let info=AutoScale {um_per_mm:draft.um_per_mm,limit:"sheet area and neighbour context".into(),..scale.clone()};
            draft.auto_scale=Some(info.clone());draft.sample_scales.insert(name.clone(),info.clone());
            let headers=compact::heights_for_mount(&draft,&heading_stats,heading_sheets);
            let mut plan=place_lines(&fixed,areas,meta,cut_sheets(&fixed,areas,&subset,ownership,balance,Some(headers)));
            plan.auto_scale=Some(info.clone());plan.sample_scales.insert(name.clone(),info);
            if p.packing==Packing::Packed {place_packed_with_headers(&mut plan,&[],headers);}
            plan
        };
        let mut best=make(start.um_per_mm,false);
        let fits = |plan:&SheetPlan| plan.sheet_bodies.len()<=max_pages && plan.targets==start.targets && plan.strays==start.strays
            && plan.cut_stats.forced_cuts<=start.cut_stats.forced_cuts
            && plan.strips.iter().all(|s| contains(plan.sheet_bodies[s.sheet].body_rect_mm,edit::strip_block(s).rect_mm));
        // Very elongated grains can overflow the old fixed-scale baseline.
        // First find a valid coarser starting scale, preserving the whole grain.
        let mut upper=start.um_per_mm;
        for _ in 0..32 {
            let next=make(upper,true);
            if fits(&next) {best=next;break;}
            upper*=1.25;
        }
        let mut last_bad=0.0;
        // Include the baseline at balanced cuts, then enlarge until the page
        // becomes full. The 0.001 µm/mm floor bounds tiny synthetic inputs.
        for i in 0..=32 {
            let k=(upper*0.88_f64.powi(i)).max(0.001);
            let next=make(k,true);
            if fits(&next) {best=next;} else {last_bad=k;break;}
            if k==0.001 {break;}
        }
        if last_bad>0.0 && last_bad<best.um_per_mm {
            let (mut lo,mut hi)=(last_bad,best.um_per_mm);
            for _ in 0..12 {
                let mid=(lo+hi)/2.0;let next=make(mid,true);
                if fits(&next) {hi=mid;best=next;} else {lo=mid;}
            }
        }
        scale.um_per_mm=best.um_per_mm;
        scale.limit="sheet area and neighbour context".into();
        best.params=p.clone();best.auto_scale=Some(scale.clone());
        best.sample_scales.insert(name.clone(),scale.clone());
        let offset=result.sheet_bodies.len();let strips=result.strips.len();
        for s in &mut best.strips {s.sheet+=offset;}
        for body in &mut best.sheet_bodies {body.sheet+=offset;}
        if let Some(lines)=&mut best.lines {for l in lines {l.sheet+=offset;l.strips.iter_mut().for_each(|i|*i+=strips);}}
        if p.packing==Packing::Packed {result.lines=None;} else if let Some(lines)=&mut result.lines {lines.extend(best.lines.unwrap_or_default());}
        result.strips.extend(best.strips);result.sheet_bodies.extend(best.sheet_bodies);
        result.strays.extend(best.strays);
        for (id,ids) in best.targets {result.targets.entry(id).or_default().extend(ids);}
        result.cut_stats.cuts+=best.cut_stats.cuts;result.cut_stats.forced_cuts+=best.cut_stats.forced_cuts;
        result.cut_stats.clusters+=best.cut_stats.clusters;
        result.sample_scales.insert(name,scale);
    }
    for (id,ids) in &mut result.targets {let order=&baseline.targets[id];ids.sort_by_key(|id|order.iter().position(|g|g==id));}
    result.cut_stats.grains=result.targets.values().map(Vec::len).sum();result.cut_stats.artifacts=baseline.cut_stats.artifacts;
    result.cut_stats.filtered=baseline.cut_stats.filtered;result.cut_stats.duplicates=baseline.cut_stats.duplicates;
    result.cut_stats.strays=result.strays.len();
    if let Some(first)=result.sheet_bodies.first() {
        result.cut_stats.header_mm=[first.header_mm,result.sheet_bodies.iter().skip(1).map(|b|b.header_mm).fold(first.header_mm,f64::max)];
    }
    if let Some(first)=result.strips.first().and_then(|s|result.sample_scales.get(&s.sample)) {
        result.um_per_mm=first.um_per_mm;result.auto_scale=Some(first.clone());
    }
    result
}
