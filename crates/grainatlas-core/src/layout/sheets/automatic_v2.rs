//! Version 2: equal-width, grain-free mosaic bands, fitted per sample.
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

// Interval components are indivisible: any boundary between them is a genuinely
// empty column/row, even for overlapping or very elongated grains.
fn partition<'a>(
    gs: &[&'a Grain],
    n: usize,
    d: usize,
    wide_gaps: bool,
) -> Option<Vec<Vec<&'a Grain>>> {
    let mut order = gs.to_vec();
    order.sort_by(|a, b| a.bbox_um[d].total_cmp(&b.bbox_um[d]).then(a.id.cmp(&b.id)));
    let mut ends = Vec::new();
    let mut far = f64::NEG_INFINITY;
    for (i, g) in order.iter().enumerate() {
        if i > 0 && g.bbox_um[d] > far + 1e-6 {
            ends.push(i);
        }
        far = far.max(g.bbox_um[d + 2]);
    }
    ends.push(order.len());
    if ends.len() < n {
        return None;
    }
    if wide_gaps && n > 1 {
        let mut gaps: Vec<_> = ends[..ends.len() - 1].to_vec();
        gaps.sort_by(|&a, &b| {
            let width = |i: usize| {
                order[i].bbox_um[d]
                    - order[..i]
                        .iter()
                        .map(|g| g.bbox_um[d + 2])
                        .fold(f64::NEG_INFINITY, f64::max)
            };
            width(b).total_cmp(&width(a)).then(a.cmp(&b))
        });
        gaps.truncate(n - 1);
        gaps.sort();
        gaps.push(order.len());
        let mut start = 0;
        return Some(
            gaps.into_iter()
                .map(|end| {
                    let group = order[start..end].to_vec();
                    start = end;
                    group
                })
                .collect(),
        );
    }
    let mut result = Vec::new();
    let mut start = 0;
    let mut prev = 0;
    for part in 1..n {
        let target = order.len() as f64 * part as f64 / n as f64;
        let target_position =
            order[0].bbox_um[d] + (far - order[0].bbox_um[d]) * part as f64 / n as f64;
        let cut_position =
            |i: usize| (order[ends[i] - 1].bbox_um[d + 2] + order[ends[i]].bbox_um[d]) / 2.0;
        let ix = (prev..=ends.len() - (n - part) - 1)
            .filter(|&i| ends[i] > start)
            .min_by(|&a, &b| {
                (ends[a] as f64 - target)
                    .abs()
                    .total_cmp(&(ends[b] as f64 - target).abs())
                    .then_with(|| {
                        (cut_position(a) - target_position)
                            .abs()
                            .total_cmp(&(cut_position(b) - target_position).abs())
                    })
            })?;
        result.push(order[start..ends[ix]].to_vec());
        start = ends[ix];
        prev = ix + 1;
    }
    result.push(order[start..].to_vec());
    Some(result)
}

fn heading(p: &SheetParams, samples: usize) -> f64 {
    match p.header.as_str() {
        "none" => 0.0,
        "full" => FULL_HEADER_MM,
        _ => 5.0 * samples.max(1) as f64,
    }
}
fn body(p: &SheetParams, page: [f64; 2], sheet: usize, samples: usize) -> SheetBody {
    let h = heading(p, samples);
    let m = p.margin_mm;
    SheetBody {
        sheet: sheet + 1,
        header_mm: h,
        body_rect_mm: [m, m + h + 1.0, page[0] - m, page[1] - m - FOOTER_MM],
    }
}

pub(super) fn plan(
    p: &SheetParams,
    areas: &[SheetArea],
    grains: &BTreeMap<String, Vec<Grain>>,
    own: &Ownership,
    meta: &SheetMeta,
) -> SheetPlan {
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
        a.landscape = false;
        let mut b = p.clone();
        b.orientation = "landscape".into();
        b.landscape = true;
        let a = plan(&a, areas, grains, own, meta);
        let b = plan(&b, areas, grains, own, meta);
        let score = |q: &SheetPlan| q.sample_scales.values().map(|s| s.um_per_mm).sum::<f64>();
        return if score(&a) < score(&b) - 1e-9 { a } else { b };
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
    if p.repeat_context {
        // Opt-in context uses the established, audited cut/ownership policy.
        // Compact page geometry is still measured before those cuts are made.
        let headers = [heading(&p, 1); 2];
        let repeated = SheetParams {
            min_cluster_grains: 0,
            ..p.clone()
        };
        let mut plan = place_lines(
            &p,
            areas,
            meta,
            cut_sheets(&repeated, areas, grains, own, true, Some(headers)),
        );
        let lines = plan.lines.take().unwrap_or_default();
        plan.sheet_bodies.clear();
        let mut y = 0.0;
        let mut sample = String::new();
        let mut sheet = 0;
        for line in lines {
            let Some(&first) = line.strips.first() else {
                continue;
            };
            let next_sample = plan.strips[first].sample.clone();
            if plan.sheet_bodies.is_empty()
                || sample != next_sample
                || y + line.band_height_mm > page[1] - p.margin_mm - FOOTER_MM + 1e-7
            {
                sheet = plan.sheet_bodies.len();
                let bounds = body(&p, page, sheet, 1);
                y = bounds.body_rect_mm[1];
                plan.sheet_bodies.push(bounds);
                sample = next_sample;
            }
            for i in line.strips {
                let strip = &mut plan.strips[i];
                strip.sheet = sheet;
                strip.origin_mm[1] = y;
                strip.image_top_mm = Some(0.0);
                strip.size_mm[1] = line.band_height_mm;
            }
            y += line.band_height_mm + p.writing_gap_mm;
        }
        for strip in &plan.strips {
            plan.sample_scales
                .entry(strip.sample.clone())
                .or_insert_with(|| {
                    plan.auto_scale.clone().unwrap_or(AutoScale {
                        um_per_mm: plan.um_per_mm,
                        ..Default::default()
                    })
                });
        }
        return plan;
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
            let sn = grain_sample(g, fallback);
            let si = samples
                .iter()
                .position(|(s, _)| s == sn)
                .unwrap_or_else(|| {
                    samples.push((sn.into(), Vec::new()));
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
    for (sample, units) in samples {
        let mut longs: Vec<_> = units
            .iter()
            .flat_map(|q| &q.gs)
            .map(|g| (g.bbox_um[2] - g.bbox_um[0]).max(g.bbox_um[3] - g.bbox_um[1]))
            .collect();
        longs.sort_by(f64::total_cmp);
        let median = quantile(&longs, 0.5);
        let floor = (median / p.largest_grain_mm).max(0.001);
        let b = body(&p, page, 0, 1).body_rect_mm;
        let w = b[2] - b[0];
        let h = b[3] - b[1];
        let pages = longs.len().div_ceil(50).max(1);
        let fixed = p.um_per_mm > 0.0 && p.um_per_mm.is_finite();
        let mut best: Option<(f64, Vec<Panel>, usize)> = None;
        // Every area remains a separate mosaic. Enumerating band counts instead
        // of filling a line greedily avoids a short continuation tail.
        for count in units.len()
            ..=(longs.len() / p.min_cut_grains.max(5))
                .max(units.len())
                .min(24)
        {
            for strategy in 0..4 {
                let axis = strategy % 2;
                let mut panels = Vec::new();
                let mut valid = true;
                for unit in &units {
                    let n = if units.len() == 1 {
                        count
                    } else {
                        ((count as f64 * unit.gs.len() as f64 / longs.len() as f64).round()
                            as usize)
                            .max(1)
                    };
                    let Some(parts) = partition(&unit.gs, n, axis, strategy >= 2) else {
                        valid = false;
                        break;
                    };
                    for gs in parts {
                        if n > 1 && gs.len() < p.min_cut_grains.max(5) {
                            valid = false;
                            break;
                        }
                        let rect = tight(&gs, p.pad_um.max(median * 0.16), &areas[unit.ai].img);
                        panels.push(Panel {
                            ai: unit.ai,
                            gs,
                            rect,
                        });
                    }
                }
                if !valid || panels.is_empty() {
                    continue;
                }
                // Balance page counts too; no singleton final page from greedy filling.
                let mut per = panels.len().div_ceil(pages);
                let max_w = panels
                    .iter()
                    .map(|q| q.rect[2] - q.rect[0])
                    .fold(0.0, f64::max);
                let mut k = floor.max(max_w / w);
                for pg in panels.chunks(per) {
                    let avail = h - p.writing_gap_mm * (pg.len() - 1) as f64;
                    if avail <= 0.0 {
                        valid = false;
                        break;
                    }
                    k = k.max(pg.iter().map(|q| q.rect[3] - q.rect[1]).sum::<f64>() / avail);
                }
                if !valid {
                    continue;
                }
                if fixed {
                    k = p.um_per_mm;
                    if max_w > w * k + 1e-7 {
                        continue;
                    }
                    let fits = |count: usize| {
                        panels.chunks(count).all(|pg| {
                            pg.iter().map(|q| (q.rect[3] - q.rect[1]) / k).sum::<f64>()
                                + p.writing_gap_mm * (pg.len() - 1) as f64
                                <= h + 1e-7
                        })
                    };
                    while per > 1 && !fits(per) {
                        per -= 1;
                    }
                    if !fits(per) {
                        continue;
                    }
                }
                // Equal source widths; extension is admitted only if it contains
                // no grain belonging to another band. Otherwise this cut loses.
                for q in &mut panels {
                    let img = &areas[q.ai].img;
                    let bound = img.display_size()[0] as f64 * img.um_per_px;
                    let own = tight(&q.gs, 0.0, img);
                    // Shift padding towards available mosaic background, rather
                    // than always extending both ends through a neighbouring grain.
                    let mut lo = (own[2] - max_w).max(0.0);
                    let mut hi = own[0].min((bound - max_w).max(0.0));
                    for g in &grains[&areas[q.ai].rec.id] {
                        if q.gs.iter().any(|v| v.id == g.id) {
                            continue;
                        }
                        let b = g.bbox_um;
                        if b[0] < own[2] && b[2] > own[0] {
                            if b[3] <= own[1] {
                                q.rect[1] = q.rect[1].max(b[3] + 1e-5);
                            }
                            if b[1] >= own[3] {
                                q.rect[3] = q.rect[3].min(b[1] - 1e-5);
                            }
                        }
                        if b[1] < q.rect[3] && b[3] > q.rect[1] {
                            if b[2] <= own[0] {
                                lo = lo.max(b[2] + 1e-5);
                            } else if b[0] >= own[2] {
                                hi = hi.min(b[0] - max_w - 1e-5);
                            } else {
                                valid = false;
                                break;
                            }
                        }
                    }
                    if lo > hi + 1e-7 {
                        valid = false;
                        break;
                    }
                    let left = (q.rect[0] + q.rect[2] - max_w) / 2.0;
                    q.rect[0] = left.clamp(lo, hi.max(lo));
                    q.rect[2] = q.rect[0] + max_w;
                }
                if !valid {
                    continue;
                }
                // Lower k means larger grains. Ties prefer fewer bands.
                if best.as_ref().is_none_or(|old| {
                    if fixed {
                        panels.len().div_ceil(per) < old.1.len().div_ceil(old.2)
                    } else {
                        k < old.0 - 1e-9
                    }
                }) {
                    best = Some((k, panels, per));
                }
            }
        }
        let (k, panels, per) = best.unwrap_or_else(|| {
            let panels: Vec<_> = units
                .iter()
                .map(|u| Panel {
                    ai: u.ai,
                    gs: u.gs.clone(),
                    rect: tight(&u.gs, p.pad_um, &areas[u.ai].img),
                })
                .collect();
            let k = panels
                .iter()
                .map(|q| ((q.rect[2] - q.rect[0]) / w).max((q.rect[3] - q.rect[1]) / h))
                .fold(floor, f64::max);
            (if fixed { p.um_per_mm } else { k }, panels, 1)
        });
        let info = AutoScale {
            target_mm: p.largest_grain_mm,
            um_per_mm: k,
            median_um: median,
            p10_um: quantile(&longs, 0.1),
            limit: "page fit; median long side capped".into(),
        };
        result.sample_scales.insert(sample.clone(), info.clone());
        if result.sample_scales.len() == 1 {
            result.um_per_mm = k;
            result.auto_scale = (!fixed).then_some(info);
        }
        result.cut_stats.clusters += units.len();
        result.cut_stats.cuts += panels.len().saturating_sub(units.len());
        for pg in panels.chunks(per) {
            let height = pg.iter().map(|q| (q.rect[3] - q.rect[1]) / k).sum::<f64>()
                + p.writing_gap_mm * (pg.len() - 1) as f64;
            let mut sheet = result.sheet_bodies.len();
            let mut bounds = body(&p, page, sheet, 1);
            // Small samples may share only at their independently optimal scale.
            // Recompute header clearance and never move an existing image.
            let share = pg.len() == 1
                && longs.len() <= 3
                && result
                    .strips
                    .last()
                    .is_some_and(|s| s.sheet + 1 == result.sheet_bodies.len());
            let mut y = bounds.body_rect_mm[1] + (h - height).max(0.0) / 2.0;
            let mut shared_x = None;
            if share {
                let last = result.sheet_bodies.len() - 1;
                let names: std::collections::BTreeSet<_> = result
                    .strips
                    .iter()
                    .filter(|s| s.sheet == last)
                    .map(|s| s.sample.as_str())
                    .collect();
                let next = body(&p, page, last, names.len() + 1);
                let strips: Vec<_> = result.strips.iter().filter(|s| s.sheet == last).collect();
                let right = strips
                    .iter()
                    .map(|s| s.origin_mm[0] + s.size_mm[0])
                    .fold(p.margin_mm, f64::max)
                    + p.writing_gap_mm;
                let pw = (pg[0].rect[2] - pg[0].rect[0]) / k;
                if strips
                    .iter()
                    .all(|s| s.origin_mm[1] >= next.body_rect_mm[1])
                    && right + pw <= next.body_rect_mm[2]
                    && height <= next.body_rect_mm[3] - next.body_rect_mm[1]
                {
                    shared_x = Some(right);
                    sheet = last;
                    bounds = next;
                    result.sheet_bodies[last] = bounds.clone();
                    y = bounds.body_rect_mm[1]
                        + (bounds.body_rect_mm[3] - bounds.body_rect_mm[1] - height) / 2.0;
                } else {
                    let top = strips
                        .iter()
                        .map(|s| s.origin_mm[1])
                        .fold(f64::INFINITY, f64::min);
                    let bottom = strips
                        .iter()
                        .map(|s| s.origin_mm[1] + s.size_mm[1])
                        .fold(0.0, f64::max);
                    let used = bottom - top;
                    let total = used + p.writing_gap_mm + height;
                    if total <= next.body_rect_mm[3] - next.body_rect_mm[1] {
                        let start = next.body_rect_mm[1]
                            + (next.body_rect_mm[3] - next.body_rect_mm[1] - total) / 2.0;
                        for s in result.strips.iter_mut().filter(|s| s.sheet == last) {
                            s.origin_mm[1] += start - top;
                        }
                        y = start + used + p.writing_gap_mm;
                        sheet = last;
                        bounds = next;
                        result.sheet_bodies[last] = bounds.clone();
                        shared_x = Some(p.margin_mm + (w - pw) / 2.0);
                    }
                }
            }
            let shared = sheet < result.sheet_bodies.len();
            if !shared {
                result.sheet_bodies.push(bounds.clone());
            }
            for q in pg {
                let area = areas[q.ai].rec.id.clone();
                let key = strip_key(&area, q.gs.iter().map(|g| g.id));
                let size = [(q.rect[2] - q.rect[0]) / k, (q.rect[3] - q.rect[1]) / k];
                let x = shared_x.unwrap_or(p.margin_mm + (w - size[0]) / 2.0);
                let band = SheetBand {
                    item_id: None,
                    key: key.clone(),
                    offset_mm: 0.0,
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
                    origin_mm: [x, y],
                    size_mm: size,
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
                y += size[1] + p.writing_gap_mm;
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
    result
}
