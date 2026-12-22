//! Per-grain tone normalisation: after segmentation, each grain's tone is
//! matched to the area's typical grain (median of grain medians and IQRs) or to
//! one reference grain, with a strength and a soft edge, and only inside the
//! grain masks. Runs on the stretched 0..1 mosaic as the last tone step, so the
//! base mosaic, exports and prints carry it; parameters live in
//! `ToneParams::grain_norm` (project.json).

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::image::Gray;
use crate::segment::Grain;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct GrainNorm {
    /// Adopt the robust recipe only after an explicit UI edit; old saves keep their pixels.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub robust: bool,
    /// Preserve saved robust recipes until an explicit tone edit adopts signal gating.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub signal_guard: bool,
    pub enabled: bool,
    /// 0 = unchanged, 1 = fully matched.
    pub strength: f32,
    /// Match this grain's median and spread; None = the area's typical grain.
    pub reference: Option<Uuid>,
    /// Width of the soft edge inside each grain, micrometres.
    pub feather_um: f64,
}

impl Default for GrainNorm {
    fn default() -> Self {
        Self {
            robust: false,
            signal_guard: false,
            enabled: false,
            strength: 0.8,
            reference: None,
            feather_um: 4.0,
        }
    }
}

/// Spread below this (0..1 units) is treated as flat: no contrast is invented.
const MIN_SPREAD: f32 = 0.02;

/// Zero below 2% of the area's strongest robust grain signal, full above 8%.
/// P90/P10 contrast against an unlabelled local ring retains dark grains with real zoning.
fn signal_support(g: &Gray, lab: &[u32], per: &[Vec<f32>]) -> Vec<Support> {
    let mut bounds = vec![(g.w, g.h, 0, 0); per.len()];
    for (i, &l) in lab.iter().enumerate().filter(|(_, l)| **l > 0) {
        let b = &mut bounds[l as usize - 1];
        let (x, y) = (i % g.w, i / g.w);
        b.0 = b.0.min(x);
        b.1 = b.1.min(y);
        b.2 = b.2.max(x + 1);
        b.3 = b.3.max(y + 1);
    }
    let signals: Vec<_> = per
        .iter()
        .enumerate()
        .map(|(i, values)| {
            if values.len() < 8 {
                return (0.0, 0.0);
            }
            let (x0, y0, x1, y1) = bounds[i];
            let mut ring = Vec::new();
            for y in y0.saturating_sub(8)..(y1 + 8).min(g.h) {
                for x in x0.saturating_sub(8)..(x1 + 8).min(g.w) {
                    let j = y * g.w + x;
                    if lab[j] == 0 && g.px[j].is_finite() {
                        ring.push(g.px[j]);
                    }
                }
            }
            if ring.len() < 16 {
                return (0.0, 0.0);
            }
            ring.sort_by(f32::total_cmp);
            let bg = ring[ring.len() / 2];
            let mut v = values.clone();
            v.sort_by(f32::total_cmp);
            let q = |f: f32| v[((v.len() - 1) as f32 * f).round() as usize];
            let (hi, lo) = (q(0.9) - bg, q(0.1) - bg);
            (bg, if hi.abs() >= lo.abs() { hi } else { lo })
        })
        .collect();
    // A faint extra mask must not change the signal scale, even in a two-mask area.
    // Each signal is itself a P10/P90 measurement, not a maximum pixel/hot spot.
    let typical = signals.iter().map(|s| s.1.abs()).fold(0.0f32, f32::max);
    signals
        .into_iter()
        .map(|(bg, signal)| {
            let t = if typical <= 1e-6 {
                0.0
            } else {
                ((signal.abs() / typical - 0.02) / 0.06).clamp(0.0, 1.0)
            };
            Support {
                bg,
                signal: signal.abs(),
                direction: signal.signum(),
                weight: t * t * (3.0 - 2.0 * t),
            }
        })
        .collect()
}

#[derive(Clone, Copy)]
struct Support {
    bg: f32,
    signal: f32,
    direction: f32,
    weight: f32,
}

#[cfg(test)]
fn signal_weights(g: &Gray, lab: &[u32], per: &[Vec<f32>]) -> Vec<f32> {
    signal_support(g, lab, per)
        .iter()
        .map(|s| s.weight)
        .collect()
}

impl Support {
    // Ignore <=8% of this grain's robust contrast; full support at 18%, below a
    // genuine 20% dark core. The 10%-wide smoothstep avoids a hard intensity contour.
    fn pixel_weight(self, mean: f32) -> f32 {
        let t = (((mean - self.bg) * self.direction / self.signal.max(1e-6) - 0.08) / 0.10)
            .clamp(0., 1.);
        t * t * (3. - 2. * t)
    }
}

/// Same-mask, range-limited 3x3 mean. A hole cannot borrow the adjacent bright zone's
/// confidence; noise within a dark zone contributes as a neighbourhood, not one pixel.
fn local_mean(g: &Gray, lab: &[u32], j: usize, signal: f32) -> f32 {
    let (x, y) = (j % g.w, j / g.w);
    let mut sum = 0.;
    let mut n = 0;
    for yy in y.saturating_sub(1)..=(y + 1).min(g.h - 1) {
        for xx in x.saturating_sub(1)..=(x + 1).min(g.w - 1) {
            let k = yy * g.w + xx;
            if lab[k] == lab[j]
                && (g.px[k] - g.px[j]).abs() <= (signal * 0.06).max(2. / 255. + 1e-6)
            {
                sum += g.px[k];
                n += 1;
            }
        }
    }
    if n == 0 { g.px[j] } else { sum / n as f32 }
}

/// One monotone transfer per grain, estimated from neighbourhood means grouped by input
/// intensity. Independent spatial gates can reverse brightness order. Isotonic regression
/// removes that failure even for strong darkening, while retaining an identity interval at
/// the background. Soft outline feathering remains a separate spatial blend.
struct Transfer(Vec<(f32, f32)>);
impl Transfer {
    fn fit(samples: Vec<(f32, f32)>, support: Support, gain: f32, offset: f32) -> Self {
        // Bounded knots even for large floating-point mosaics. Use input centroids,
        // not quantized output levels, so the transfer does not introduce banding.
        let mut bins = vec![[0f64; 3]; 4096];
        for (v, mean) in samples {
            let b = &mut bins[(v.clamp(0., 1.) * 4095.) as usize];
            b[0] += v as f64;
            b[1] += mean as f64;
            b[2] += 1.;
        }
        let mut points: Vec<(f32, f32, f32)> = Vec::new();
        for [v, mean, n] in bins {
            if n > 0. {
                points.push(((v / n) as f32, (mean / n) as f32, n as f32));
            }
        }
        // The opposite side of background is also identity: a black open hole in
        // a bright grain is not a dark-on-bright grain in its own right.
        let lo = if support.direction < 0. {
            (support.bg - 0.08 * support.signal).clamp(0., 1.)
        } else {
            0.
        };
        let hi = if support.direction > 0. {
            (support.bg + 0.08 * support.signal).clamp(0., 1.)
        } else {
            1.
        };
        for (v, mean, _) in &mut points {
            let candidate = *v + support.pixel_weight(*mean) * ((gain - 1.) * *mean + offset);
            *mean = if *v < lo {
                candidate.clamp(0., lo)
            } else if *v > hi {
                candidate.clamp(hi, 1.)
            } else {
                *v
            };
        }
        for anchor in [0., lo, hi, 1.] {
            points.push((anchor, anchor, 1.));
        }
        points.sort_by(|a, b| a.0.total_cmp(&b.0));
        // Pool adjacent violators; the identity anchors cannot be crossed because each
        // side was bounded above/below them before pooling.
        let mut blocks: Vec<(usize, usize, f32, f32)> = Vec::new();
        for (i, p) in points.iter().enumerate() {
            blocks.push((i, i + 1, p.1 * p.2, p.2));
            while blocks.len() >= 2 {
                let n = blocks.len();
                if blocks[n - 2].2 / blocks[n - 2].3 <= blocks[n - 1].2 / blocks[n - 1].3 {
                    break;
                }
                let b = blocks.pop().unwrap();
                let a = blocks.last_mut().unwrap();
                a.1 = b.1;
                a.2 += b.2;
                a.3 += b.3;
            }
        }
        for (start, end, sum, n) in blocks {
            for p in &mut points[start..end] {
                p.1 = sum / n;
            }
        }
        Self(points.into_iter().map(|(v, out, _)| (v, out)).collect())
    }
    fn at(&self, v: f32) -> f32 {
        let i = self.0.partition_point(|p| p.0 < v);
        if i == 0 {
            return self.0[0].1;
        }
        if i == self.0.len() {
            return self.0[i - 1].1;
        }
        let (a, b) = (self.0[i - 1], self.0[i]);
        if b.0 == a.0 {
            b.1
        } else {
            a.1 + (b.1 - a.1) * ((v - a.0) / (b.0 - a.0))
        }
    }
}

/// Interpolate weighted quantile centres so a fading mask cannot abruptly move the target.
fn weighted_median(mut values: Vec<(f32, f32)>) -> f32 {
    values.retain(|v| v.1 > 0.0);
    values.sort_by(|a, b| a.0.total_cmp(&b.0));
    let rank = values.iter().map(|v| v.1).sum::<f32>() * 0.5;
    let (mut mass, mut last, mut centre) = (0.0, values[0].0, 0.0);
    for (v, w) in values {
        let next = mass + w * 0.5;
        if next >= rank {
            return if centre == 0.0 {
                v
            } else {
                last + (v - last) * ((rank - centre) / (next - centre)).clamp(0.0, 1.0)
            };
        }
        mass += w;
        last = v;
        centre = next;
    }
    last
}

/// Median and spread (interquartile range) of values.
fn stats(mut v: Vec<f32>) -> Option<(f32, f32)> {
    if v.len() < 8 {
        return None;
    }
    v.sort_by(f32::total_cmp);
    let q = |p: f32| v[((v.len() - 1) as f32 * p).round() as usize];
    Some((q(0.5), q(0.75) - q(0.25)))
}

/// Label image (index + 1 into `grains`, 0 = none) at the resolution of `g`.
fn labels(w: usize, h: usize, grains: &[Grain], um_per_px: f64) -> Vec<u32> {
    let mut lab = vec![0u32; w * h];
    for (i, gr) in grains.iter().enumerate().filter(|(_, g)| g.is_grain()) {
        let (mask, bw, bh, (ox, oy)) = crate::segment::shape::rasterize(gr, um_per_px, 0);
        for y in 0..bh {
            for x in 0..bw {
                let (gx, gy) = (ox + x, oy + y);
                if mask[y * bw + x] && gx < w && gy < h {
                    lab[gy * w + gx] = i as u32 + 1;
                }
            }
        }
    }
    lab
}

/// Distance (px, chamfer 3-4 / 3) from each labelled pixel to the nearest pixel with another label.
fn inner_distance(lab: &[u32], w: usize, h: usize) -> Vec<f32> {
    const INF: u32 = u32::MAX / 4;
    let mut d: Vec<u32> = vec![INF; w * h];
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let l = lab[i];
            if l == 0 {
                d[i] = 0;
                continue;
            }
            let edge = x == 0
                || y == 0
                || x + 1 == w
                || y + 1 == h
                || lab[i - 1] != l
                || lab[i + 1] != l
                || lab[i - w] != l
                || lab[i + w] != l;
            if edge {
                d[i] = 3; // one pixel
            }
        }
    }
    let at = |d: &Vec<u32>, x: isize, y: isize| {
        if x < 0 || y < 0 || x >= w as isize || y >= h as isize {
            0
        } else {
            d[y as usize * w + x as usize]
        }
    };
    for y in 0..h as isize {
        for x in 0..w as isize {
            let i = y as usize * w + x as usize;
            if lab[i] == 0 {
                continue;
            }
            let m = (at(&d, x - 1, y) + 3)
                .min(at(&d, x, y - 1) + 3)
                .min(at(&d, x - 1, y - 1) + 4)
                .min(at(&d, x + 1, y - 1) + 4);
            d[i] = d[i].min(m);
        }
    }
    for y in (0..h as isize).rev() {
        for x in (0..w as isize).rev() {
            let i = y as usize * w + x as usize;
            if lab[i] == 0 {
                continue;
            }
            let m = (at(&d, x + 1, y) + 3)
                .min(at(&d, x, y + 1) + 3)
                .min(at(&d, x + 1, y + 1) + 4)
                .min(at(&d, x - 1, y + 1) + 4);
            d[i] = d[i].min(m);
        }
    }
    d.into_iter().map(|v| v as f32 / 3.0).collect()
}

/// Matches each grain's median and spread to the target, in place on a 0..1 image whose pixels
/// are `um_per_px` micrometres. Returns the number of grains changed.
pub fn normalize(g: &mut Gray, grains: &[Grain], um_per_px: f64, p: &GrainNorm) -> usize {
    if !p.robust {
        return normalize_legacy(g, grains, um_per_px, p);
    }
    if !p.enabled
        || !p.strength.is_finite()
        || p.strength <= 0.0
        || grains.is_empty()
        || !um_per_px.is_finite()
        || um_per_px <= 0.0
    {
        return 0;
    }
    let (w, h) = (g.w, g.h);
    let lab = labels(w, h, grains, um_per_px);
    let mut per = vec![Vec::new(); grains.len()];
    for (i, &l) in lab.iter().enumerate() {
        if l > 0 && g.px[i].is_finite() {
            per[l as usize - 1].push(g.px[i]);
        }
    }
    let support = p.signal_guard.then(|| signal_support(g, &lab, &per));
    let weights: Vec<_> = support
        .as_ref()
        .map(|s| s.iter().map(|s| s.weight).collect())
        .unwrap_or_else(|| vec![1.; per.len()]);
    let mut samples = vec![Vec::new(); grains.len()];
    if let Some(support) = &support {
        per.iter_mut().for_each(Vec::clear);
        for (j, &label) in lab.iter().enumerate().filter(|(_, l)| **l > 0) {
            if !g.px[j].is_finite() {
                continue;
            }
            let k = label as usize - 1;
            let mean = local_mean(g, &lab, j, support[k].signal);
            samples[k].push((g.px[j], mean));
            // Holes and glow must not affect either the grain's statistics or the target.
            if support[k].pixel_weight(mean) >= 1. {
                per[k].push(g.px[j]);
            }
        }
    }
    let st: Vec<_> = per
        .into_iter()
        .zip(&weights)
        .map(|(v, &w)| if w > 0.0 { stats(v) } else { None })
        .collect();
    let valid: Vec<_> = st.iter().flatten().copied().collect();
    if valid.len() < 2 {
        return 0;
    }
    let median = |mut values: Vec<f32>| {
        values.sort_by(f32::total_cmp);
        let n = values.len();
        (values[(n - 1) / 2] + values[n / 2]) * 0.5
    };
    // Pooled IQR confounds differences BETWEEN grains with contrast WITHIN a grain.
    // Each usable grain gets one vote, regardless of its area or original brightness.
    let (tm, ts) = p
        .reference
        .and_then(|id| grains.iter().position(|q| q.id == id))
        .and_then(|i| st[i])
        .unwrap_or_else(|| {
            if p.signal_guard {
                return (
                    weighted_median(
                        st.iter()
                            .zip(&weights)
                            .filter_map(|(s, &w)| s.map(|s| (s.0, w)))
                            .collect(),
                    ),
                    weighted_median(
                        st.iter()
                            .zip(&weights)
                            .filter_map(|(s, &w)| s.map(|s| (s.1, w)))
                            .collect(),
                    ),
                );
            }
            (
                median(valid.iter().map(|s| s.0).collect()),
                median(valid.iter().map(|s| s.1).collect()),
            )
        });
    let maps: Vec<_> = st
        .iter()
        .map(|s| {
            s.map(|(m, sp)| {
                // A nearly flat grain contains insufficient contrast evidence: shift its median
                // without turning sensor noise into texture. Other contrast gains are bounded.
                let gain = if sp < MIN_SPREAD {
                    1.0
                } else {
                    (ts / sp).clamp(0.25, 2.0)
                };
                (gain, tm - m * gain)
            })
        })
        .collect();
    let transfers: Vec<_> = samples
        .into_iter()
        .enumerate()
        .map(|(k, samples)| {
            support
                .as_ref()
                .and_then(|s| maps[k].map(|(gain, off)| Transfer::fit(samples, s[k], gain, off)))
        })
        .collect();
    let feather = if p.feather_um.is_finite() {
        (p.feather_um / um_per_px).max(0.0) as f32
    } else {
        0.0
    };
    let dist = if feather > 0.0 {
        inner_distance(&lab, w, h)
    } else {
        vec![]
    };
    // Read an immutable source: the guide cannot depend on traversal order. Boost only
    // low-frequency zoning; retain the high-frequency residual at unit gain. The range
    // gate avoids averaging across a sharp internal zone or across another grain.
    let source =
        (!p.signal_guard && maps.iter().flatten().any(|m| m.0 > 1.0)).then(|| g.px.clone());
    for (i, &l) in lab.iter().enumerate() {
        if l == 0 {
            continue;
        }
        let Some((gain, off)) = maps[l as usize - 1] else {
            continue;
        };
        let v = g.px[i];
        if !v.is_finite() {
            continue;
        }
        let mut guide = v;
        if gain > 1.0 && !p.signal_guard {
            let src = source.as_ref().expect("contrast source");
            let (x, y) = (i % w, i / w);
            let (mut sum, mut n) = (0.0, 0);
            for yy in y.saturating_sub(1)..=(y + 1).min(h - 1) {
                for xx in x.saturating_sub(1)..=(x + 1).min(w - 1) {
                    let j = yy * w + xx;
                    if lab[j] == l && (src[j] - v).abs() <= 0.02 {
                        sum += src[j];
                        n += 1;
                    }
                }
            }
            if n > 0 {
                guide = sum / n as f32;
            }
        }
        let soft = if feather > 0.0 {
            (dist[i] / feather).min(1.0)
        } else {
            1.0
        };
        let delta = transfers[l as usize - 1]
            .as_ref()
            .map(|t| t.at(v) - v)
            .unwrap_or((gain - 1.0) * guide + off);
        g.px[i] = (v + p.strength.clamp(0.0, 1.0) * soft * weights[l as usize - 1] * delta)
            .clamp(0.0, 1.0);
    }
    maps.iter()
        .flatten()
        .filter(|&&(gain, off)| (gain - 1.0).abs() > 1e-6 || off.abs() > 1e-6)
        .count()
}

/// Historical saved recipe, retained until the user edits this control group.
fn normalize_legacy(g: &mut Gray, grains: &[Grain], um_per_px: f64, p: &GrainNorm) -> usize {
    if !p.enabled || p.strength <= 0.0 || grains.is_empty() || um_per_px <= 0.0 {
        return 0;
    }
    let (w, h) = (g.w, g.h);
    let lab = labels(w, h, grains, um_per_px);
    let mut per: Vec<Vec<f32>> = vec![Vec::new(); grains.len()];
    for (i, &l) in lab.iter().enumerate() {
        if l > 0 {
            per[l as usize - 1].push(g.px[i]);
        }
    }
    let st: Vec<Option<(f32, f32)>> = per.iter().map(|v| stats(v.clone())).collect();
    let target = match p
        .reference
        .and_then(|id| grains.iter().position(|q| q.id == id))
    {
        Some(r) => st[r],
        None => stats(per.concat()),
    };
    let Some((tm, ts)) = target else { return 0 };
    let ts = ts.max(MIN_SPREAD);
    let maps: Vec<Option<(f32, f32)>> = st
        .iter()
        .map(|s| {
            s.map(|(m, sp)| {
                let gain = (ts / sp.max(MIN_SPREAD)).clamp(0.25, 4.0);
                (gain, tm - m * gain)
            })
        })
        .collect();
    let feather = (p.feather_um / um_per_px).max(0.0) as f32;
    let dist = if feather > 0.0 {
        inner_distance(&lab, w, h)
    } else {
        Vec::new()
    };
    let k = p.strength.clamp(0.0, 1.0);
    for (i, &l) in lab.iter().enumerate() {
        if l == 0 {
            continue;
        }
        let Some((gain, off)) = maps[l as usize - 1] else {
            continue;
        };
        let soft = if feather > 0.0 {
            (dist[i] / feather).min(1.0)
        } else {
            1.0
        };
        let v = g.px[i];
        g.px[i] = (v + k * soft * (v * gain + off - v)).clamp(0.0, 1.0);
    }
    maps.iter().filter(|m| m.is_some()).count()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pixel_transfer_is_continuous_and_monotone_for_lifting_and_strong_darkening() {
        let support = Support {
            bg: 0.02,
            signal: 0.6,
            direction: 1.,
            weight: 1.,
        };
        for gain in [0.25, 0.5, 1., 2.] {
            for off in [-0.6, -0.2, 0.2, 0.6] {
                let samples = (0..=8192)
                    .map(|i| {
                        let v = i as f32 / 8192.;
                        (v, (v + 0.002 * (i as f32 * 0.1).sin()).clamp(0., 1.))
                    })
                    .collect();
                let curve = Transfer::fit(samples, support, gain, off);
                assert!(curve.0.len() <= 4100);
                let mut prev = curve.at(0.);
                for i in 1..=65536 {
                    let v = i as f32 / 65536.;
                    let out = curve.at(v);
                    assert!(
                        out.is_finite() && out + 1e-6 >= prev,
                        "nonmonotone {gain},{off}: {prev} -> {out}"
                    );
                    if (v - support.bg).abs() <= 0.08 * support.signal {
                        assert!((out - v).abs() < 1e-6);
                    }
                    assert!(out - prev < 0.002, "discontinuous pixel gate");
                    prev = out;
                }
            }
        }
    }
    #[test]
    fn in_mask_glow_and_holes_stay_dark_while_a_twenty_percent_core_converges() {
        let (mut source, grains) = fixture();
        for y in 16..80 {
            for x in 8..56 {
                let zone = (x - 8) / 12;
                let noise = if (x + y) % 2 == 0 {
                    1. / 255.
                } else {
                    -1. / 255.
                };
                source.px[y * source.w + x] = [0.14, 0.32, 0.50, 0.62][zone] + noise;
                if x < 32 && y < 48 {
                    source.px[y * source.w + x] = if y < 32 { 0.05 + noise } else { 0. };
                }
            }
            for x in 80..128 {
                source.px[y * source.w + x] = [0.30, 0.36, 0.42, 0.48][(x - 80) / 12];
            }
        }
        // Local background .02; the glow is 5% and the dark core 20% of signal .60.
        for (j, l) in labels(source.w, source.h, &grains, 1.).iter().enumerate() {
            if *l == 0 {
                source.px[j] = 0.02;
            }
        }
        let p = GrainNorm {
            robust: true,
            signal_guard: true,
            enabled: true,
            strength: 1.,
            feather_um: 0.,
            reference: Some(grains[1].id),
            ..Default::default()
        };
        let mut out = source.clone();
        normalize(&mut out, &grains, 1., &p);
        let glow = 24 * source.w + 16;
        let hole = 40 * source.w + 16;
        let core = 64 * source.w + 14;
        let mut historical = source.clone();
        normalize(
            &mut historical,
            &grains,
            1.,
            &GrainNorm {
                signal_guard: false,
                ..p.clone()
            },
        );
        assert!(
            (historical.px[glow] - source.px[glow]) * 255. > 40.,
            "retain the old affine-offset failure"
        );
        assert!(
            (out.px[glow] - source.px[glow]).abs() * 255. < 5.,
            "glow {} -> {}",
            source.px[glow],
            out.px[glow]
        );
        assert_eq!(out.px[hole], source.px[hole]);
        // Independently omit the contamination when calculating the expected affine map.
        let clean: Vec<_> = (16..80)
            .flat_map(|y| (8..56).map(move |x| (x, y)))
            .filter(|&(x, y)| !(x < 32 && y < 48))
            .map(|(x, y)| source.px[y * source.w + x])
            .collect();
        let (m, spread) = stats(clean).unwrap();
        let (tm, ts) = whole(&source, 1);
        let expected = tm + (source.px[core] - m) * (ts / spread).clamp(0.25, 2.);
        assert!(
            (out.px[core] - expected).abs() < 0.004,
            "20% core {} expected {expected}",
            out.px[core]
        );
        assert!((out.px[core] - source.px[core]).abs() > 0.05);
        // The local-mean guide must not turn checkerboard noise into new texture.
        assert!((out.px[core] - out.px[core + source.w]).abs() <= 2. / 255.);
        let mut ordered: Vec<_> = (16..80)
            .flat_map(|y| (8..56).map(move |x| y * source.w + x))
            .map(|j| (source.px[j], out.px[j]))
            .collect();
        ordered.sort_by(|a, b| a.0.total_cmp(&b.0));
        assert!(
            ordered.windows(2).all(|v| v[0].1 <= v[1].1 + 1e-6),
            "brightness order reversed"
        );
        eprintln!(
            "in-mask glow {:.2} -> old {:.2}, guarded {:.2}; core {:.2} -> {:.2} levels",
            source.px[glow] * 255.,
            historical.px[glow] * 255.,
            out.px[glow] * 255.,
            source.px[core] * 255.,
            out.px[core] * 255.
        );
    }
    #[test]
    fn in_mask_contamination_does_not_change_the_area_target_or_a_reference_target() {
        let (mut source, grains) = fixture();
        // Grain signal is only .06 above epoxy .04. An open hole at zero has a
        // large *opposite* contrast and must still be protected.
        for y in 0..source.h {
            for x in 0..source.w {
                source.px[y * source.w + x] = 0.04;
            }
        }
        for k in 0..3 {
            for y in 16..80 {
                for x in 8 + k * 72..56 + k * 72 {
                    source.px[y * source.w + x] = [0.07, 0.30, 0.55][k]
                        + [0.06, 0.12, 0.24][k] * ((x - 8 - k * 72) / 12) as f32 / 3.;
                }
            }
        }
        let mut contaminated = source.clone();
        // Remove equal proportions of all zones: valid statistics should stay identical.
        for y in 16..48 {
            for x in 8..56 {
                contaminated.px[y * source.w + x] = if y < 32 { 0.043 } else { 0. };
            }
        }
        for reference in [None, Some(grains[0].id)] {
            let p = GrainNorm {
                robust: true,
                signal_guard: true,
                enabled: true,
                strength: 1.,
                feather_um: 0.,
                reference,
                ..Default::default()
            };
            let mut clean = source.clone();
            let mut guarded = contaminated.clone();
            normalize(&mut clean, &grains, 1., &p);
            normalize(&mut guarded, &grains, 1., &p);
            for y in 52..76 {
                for x in 8..200 {
                    assert!(
                        (clean.px[y * source.w + x] - guarded.px[y * source.w + x]).abs() < 1e-5,
                        "contamination changed the target at {x},{y}"
                    );
                }
            }
            assert_eq!(
                guarded.px[24 * source.w + 20],
                contaminated.px[24 * source.w + 20]
            );
            assert_eq!(guarded.px[40 * source.w + 20], 0.);
        }
    }
    #[test]
    fn dark_core_confidence_uses_the_neighbourhood_even_with_one_level_noise() {
        let (mut g, grains) = fixture();
        for (j, l) in labels(g.w, g.h, &grains, 1.).iter().enumerate() {
            if *l == 0 {
                g.px[j] = 0.04;
            }
        }
        for y in 16..80 {
            for x in 8..56 {
                let noise = if (x + y) % 2 == 0 {
                    1. / 255.
                } else {
                    -1. / 255.
                };
                // .09 robust signal, with a 20% core and a 5% glow patch.
                g.px[y * g.w + x] = 0.04 + [0.018, 0.045, 0.072, 0.09][(x - 8) / 12] + noise;
                if y < 32 {
                    g.px[y * g.w + x] = 0.0445 + noise;
                }
            }
        }
        let source = g.clone();
        normalize(
            &mut g,
            &grains,
            1.,
            &GrainNorm {
                robust: true,
                signal_guard: true,
                enabled: true,
                strength: 1.,
                feather_um: 0.,
                reference: Some(grains[1].id),
                ..Default::default()
            },
        );
        for y in 20..28 {
            for x in 12..52 {
                assert!((g.px[y * g.w + x] - source.px[y * g.w + x]).abs() * 255. < 5.);
            }
        }
        let j = 64 * g.w + 14;
        assert!(
            g.px[j] - source.px[j] > 0.15,
            "dark core must still equalize"
        );
        assert!(
            (g.px[j] - g.px[j + g.w]).abs() <= 2.4 / 255.,
            "noise confidence flicker"
        );
    }
    #[test]
    fn faint_charging_mask_is_unchanged_and_excluded_but_dark_zoned_grain_equalizes() {
        let (mut source, mut grains) = fixture();
        // A real dark zoned grain: P90 contrast is about 0.074, despite a low median.
        for y in 16..80 {
            for x in 8..56 {
                source.px[y * 216 + x] -= 0.045;
            }
        }
        let mut halo = grains[1].clone();
        halo.id = Uuid::from_u128(9);
        halo.polygon_um = vec![[80., 84.], [128., 84.], [128., 92.], [80., 92.]];
        halo.bbox_um = [80., 84., 128., 92.];
        for y in 84..92 {
            for x in 80..128 {
                source.px[y * 216 + x] = 0.011;
            }
        }
        let p = GrainNorm {
            robust: true,
            signal_guard: true,
            enabled: true,
            strength: 1.0,
            feather_um: 0.0,
            ..Default::default()
        };
        let mut expected = source.clone();
        normalize(&mut expected, &grains, 1.0, &p);
        grains.push(halo);
        let records = grains.clone();
        let mut actual = source.clone();
        normalize(&mut actual, &grains, 1.0, &p);
        for y in 84..92 {
            for x in 80..128 {
                assert_eq!(actual.px[y * 216 + x], source.px[y * 216 + x]);
            }
        }
        for i in 0..3 {
            assert_eq!(
                whole(&actual, i),
                whole(&expected, i),
                "halo must not move the target"
            );
        }
        assert!((whole(&actual, 0).0 - whole(&actual, 1).0).abs() < 0.003);
        assert!(
            whole(&actual, 0).0 > 0.35,
            "a genuinely dark zoned grain is retained"
        );
        let mut old = source.clone();
        normalize(
            &mut old,
            &grains,
            1.0,
            &GrainNorm {
                signal_guard: false,
                ..p.clone()
            },
        );
        assert!(
            old.px[88 * 216 + 100] > 0.2,
            "retain the old mid-gray halo failure"
        );
        // Choosing the unsupported mask as reference must not turn it into the target.
        let mut referenced = source.clone();
        normalize(
            &mut referenced,
            &grains,
            1.0,
            &GrainNorm {
                reference: Some(grains[3].id),
                ..p
            },
        );
        assert_eq!(actual.px, referenced.px);
        assert_eq!(grains, records);
        let pair = vec![grains[2].clone(), grains[3].clone()];
        let mut only_one_real_grain = source.clone();
        normalize(
            &mut only_one_real_grain,
            &pair,
            1.0,
            &GrainNorm {
                reference: None,
                ..p.clone()
            },
        );
        assert_eq!(
            only_one_real_grain.px[88 * 216 + 100],
            0.011,
            "a halo must not set the scale in a two-mask area"
        );
        let mut dark_pair = source.clone();
        normalize(
            &mut dark_pair,
            &[grains[0].clone(), grains[2].clone()],
            1.0,
            &GrainNorm {
                reference: None,
                ..p
            },
        );
        assert!((whole(&dark_pair, 0).0 - whole(&dark_pair, 2).0).abs() < 0.003);
        eprintln!(
            "halo {:.6} -> old {:.6}, guarded {:.6}; dark median {:.6} -> {:.6}",
            source.px[88 * 216 + 100],
            old.px[88 * 216 + 100],
            actual.px[88 * 216 + 100],
            whole(&source, 0).0,
            whole(&actual, 0).0
        );
    }

    #[test]
    fn signal_gate_has_a_smooth_transition_and_old_saved_robust_recipe_is_exact() {
        let (source, grains) = fixture();
        let old: GrainNorm =
            serde_json::from_str(r#"{"robust":true,"enabled":true,"strength":1,"feather_um":0}"#)
                .unwrap();
        assert!(!old.signal_guard);
        assert!(
            serde_json::to_value(&old)
                .unwrap()
                .get("signal_guard")
                .is_none()
        );
        let lab = labels(source.w, source.h, &grains, 1.0);
        let mut prior = 0.0;
        let mut prior_pixel: Option<f32> = None;
        // Sweep weak mask contrast continuously while retaining two robust bright grains.
        for step in 0..=100 {
            let mut g = source.clone();
            let ratio = 0.04 + step as f32 * 0.0012;
            for y in 16..80 {
                for x in 8..56 {
                    g.px[y * 216 + x] = 0.005 + ratio * 0.448;
                }
            }
            let mut per = vec![Vec::new(); 3];
            for (i, &l) in lab.iter().enumerate() {
                if l > 0 {
                    per[l as usize - 1].push(g.px[i]);
                }
            }
            let weight = signal_weights(&g, &lab, &per)[0];
            assert!(
                weight >= prior && weight - prior < 0.025,
                "smooth weight {prior} -> {weight}"
            );
            prior = weight;
            normalize(
                &mut g,
                &grains,
                1.0,
                &GrainNorm {
                    robust: true,
                    signal_guard: true,
                    enabled: true,
                    strength: 1.0,
                    feather_um: 0.0,
                    ..Default::default()
                },
            );
            let pixel = g.px[48 * 216 + 32];
            if let Some(prev) = prior_pixel {
                assert!(
                    (pixel - prev).abs() < 0.015,
                    "smooth rendered transition {prev} -> {pixel}"
                );
            }
            prior_pixel = Some(pixel);
        }
        assert_eq!(prior, 1.0);
    }
    fn fixture() -> (Gray, Vec<Grain>) {
        let mut g = Gray::filled(216, 96, 0.005);
        let grains=(0..3).map(|i| {
            let x0=8+i*72;
            for y in 16..80 { for x in x0..x0+48 {
                let zone=(x-x0) as f32/47.0-0.5;
                g.px[y*g.w+x]=[0.10,0.40,0.65][i]+[0.06,0.12,0.24][i]*zone+if (x+y)%2==0 {0.001} else {-0.001};
            }}
            serde_json::from_value(serde_json::json!({
                "id":format!("00000000-0000-4000-8000-{:012}",i+1),"number":i+1,
                "polygon_um":[[x0,16],[x0+48,16],[x0+48,80],[x0,80]],"bbox_um":[x0,16,x0+48,80],
                "centroid_um":[x0+24,48],"area_um2":3072,"eq_diameter_um":62,"major_um":64,"minor_um":48,
                "orientation_deg":0,"mean_intensity":0.4,"scale_bar_um":20
            })).unwrap()
        }).collect();
        (g, grains)
    }
    fn interior(g: &Gray, i: usize) -> (f32, f32) {
        stats(
            (24..72)
                .flat_map(|y| (16 + i * 72..48 + i * 72).map(move |x| g.px[y * g.w + x]))
                .collect(),
        )
        .unwrap()
    }
    fn whole(g: &Gray, i: usize) -> (f32, f32) {
        stats(
            (16..80)
                .flat_map(|y| (8 + i * 72..56 + i * 72).map(move |x| g.px[y * g.w + x]))
                .collect(),
        )
        .unwrap()
    }
    #[test]
    fn strength_one_converges_medians_and_spreads_without_stretching_dark_noise() {
        let (mut g, grains) = fixture();
        let original = g.clone();
        normalize(
            &mut g,
            &grains,
            1.0,
            &GrainNorm {
                robust: true,
                enabled: true,
                strength: 1.0,
                feather_um: 0.0,
                ..Default::default()
            },
        );
        let measured: Vec<_> = (0..3).map(|i| whole(&g, i)).collect();
        eprintln!("strength 1 grain stats: {measured:?}");
        let medians: Vec<_> = measured.iter().map(|s| s.0).collect();
        let spreads: Vec<_> = measured.iter().map(|s| s.1).collect();
        assert!(
            medians.iter().copied().fold(f32::MIN, f32::max)
                - medians.iter().copied().fold(f32::MAX, f32::min)
                < 0.003
        );
        assert!(
            spreads.iter().copied().fold(f32::MIN, f32::max)
                - spreads.iter().copied().fold(f32::MAX, f32::min)
                < 0.003
        );
        let noise = |g: &Gray| {
            (26..70)
                .flat_map(|y| {
                    (18..44).map(move |x| {
                        ((g.px[y * g.w + x] + g.px[y * g.w + x + 2]) * 0.5 - g.px[y * g.w + x + 1])
                            .abs()
                    })
                })
                .sum::<f32>()
        };
        let mut old = original.clone();
        normalize_legacy(
            &mut old,
            &grains,
            1.0,
            &GrainNorm {
                enabled: true,
                strength: 1.0,
                feather_um: 0.0,
                ..Default::default()
            },
        );
        let old_spreads: Vec<_> = (0..3).map(|i| whole(&old, i).1).collect();
        assert!(
            old_spreads.iter().copied().fold(f32::MIN, f32::max)
                - old_spreads.iter().copied().fold(f32::MAX, f32::min)
                > 0.2,
            "keep the old non-convergence reproducible"
        );
        eprintln!(
            "old IQRs {old_spreads:?}; dark noise gain {:.4} -> {:.4}",
            noise(&old) / noise(&original),
            noise(&g) / noise(&original)
        );
        assert!(
            noise(&g) <= noise(&original) * 1.15,
            "dark high-frequency noise must not follow the contrast gain"
        );
    }

    #[test]
    fn reference_strength_and_soft_edge_are_real_without_inventing_flat_grain_noise() {
        let (original, grains) = fixture();
        let p = GrainNorm {
            robust: true,
            signal_guard: false,
            enabled: true,
            strength: 1.0,
            reference: Some(grains[1].id),
            feather_um: 0.0,
        };
        let mut matched = original.clone();
        normalize(&mut matched, &grains, 1.0, &p);
        let target = interior(&original, 1);
        for i in 0..3 {
            let s = interior(&matched, i);
            assert!((s.0 - target.0).abs() < 0.003);
            assert!((s.1 - target.1).abs() < 0.003);
        }
        let mut zero = original.clone();
        normalize(
            &mut zero,
            &grains,
            1.0,
            &GrainNorm {
                strength: 0.0,
                ..p.clone()
            },
        );
        assert_eq!(zero.px, original.px);
        let mut half = original.clone();
        normalize(
            &mut half,
            &grains,
            1.0,
            &GrainNorm {
                strength: 0.5,
                ..p.clone()
            },
        );
        for ((&v, &h), &m) in original.px.iter().zip(&half.px).zip(&matched.px) {
            assert!((h - (v + m) * 0.5).abs() < 1e-6);
        }
        let mut soft = original.clone();
        normalize(
            &mut soft,
            &grains,
            1.0,
            &GrainNorm {
                feather_um: 12.0,
                ..p.clone()
            },
        );
        let edge = 16 * original.w + 8;
        assert!(
            (soft.px[edge] - original.px[edge]).abs()
                < (matched.px[edge] - original.px[edge]).abs() * 0.1
        );
        assert_eq!(
            soft.px[48 * original.w + 32],
            matched.px[48 * original.w + 32]
        );
        assert_eq!(soft.px[0], original.px[0]);
        let mut flat = original.clone();
        for y in 16..80 {
            for x in 8..56 {
                flat.px[y * flat.w + x] = if (x + y) % 2 == 0 { 0.101 } else { 0.099 };
            }
        }
        let spread = interior(&flat, 0).1;
        normalize(&mut flat, &grains, 1.0, &p);
        assert!(
            (interior(&flat, 0).1 - spread).abs() < 1e-6,
            "flat sensor noise is never expanded"
        );
        assert!((interior(&flat, 0).0 - target.0).abs() < 0.003);
    }

    #[test]
    fn saved_recipe_and_registered_records_are_untouched_until_explicit_opt_in() {
        let (original, grains) = fixture();
        let records = grains.clone();
        let old: GrainNorm = serde_json::from_str(
            r#"{"enabled":true,"strength":1,"reference":null,"feather_um":0}"#,
        )
        .unwrap();
        assert!(!old.robust);
        assert!(serde_json::to_value(&old).unwrap().get("robust").is_none());
        let mut a = original.clone();
        let mut b = original.clone();
        normalize(&mut a, &grains, 1.0, &old);
        normalize_legacy(&mut b, &grains, 1.0, &old);
        assert_eq!(a.px, b.px);
        normalize(
            &mut b,
            &grains,
            1.0,
            &GrainNorm {
                robust: true,
                ..old
            },
        );
        assert_eq!(grains, records);
    }
}
