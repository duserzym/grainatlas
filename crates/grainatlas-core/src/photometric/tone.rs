//! Global tone: percentile stretch, display point curves, CLAHE, histogram.
//!
//! The base mosaic (pyramid, hash) carries the percentile stretch and, when
//! enabled, CLAHE. Display point controls form a 256-entry lookup table applied
//! on top, identically by the UI (display) and by the core (exports, print).

use serde::{Deserialize, Serialize};

use crate::image::Gray;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct ToneParams {
    /// Low and high percentiles of the stretch (percent).
    pub low_pct: f32,
    pub high_pct: f32,
    /// Handles on the stretched 0..1 scale.
    pub black: f32,
    pub white: f32,
    pub gamma: f32,
    /// Display-only point operators. Exposure is in stops; zone controls in percent.
    #[serde(skip_serializing_if = "is_zero")]
    pub exposure: f32,
    /// Opt in only after a new extended-range edit. Old files retain their clamps.
    #[serde(skip_serializing_if = "is_false")]
    pub extended_range: bool,
    #[serde(skip_serializing_if = "is_zero")]
    pub contrast: f32,
    #[serde(skip_serializing_if = "is_zero")]
    pub highlights: f32,
    #[serde(skip_serializing_if = "is_zero")]
    pub shadows: f32,
    #[serde(skip_serializing_if = "is_zero")]
    pub whites: f32,
    #[serde(skip_serializing_if = "is_zero")]
    pub blacks: f32,
    #[serde(skip_serializing_if = "is_false")]
    pub invert: bool,
    pub clahe: bool,
    /// CLAHE tile size (px) and clip limit (multiple of the mean bin count).
    pub clahe_tile: usize,
    pub clahe_clip: f32,
    /// Per-grain normalisation (after segmentation).
    pub grain_norm: super::grain_norm::GrainNorm,
}

fn is_zero(value: &f32) -> bool {
    *value == 0.0
}
fn is_false(value: &bool) -> bool {
    !value
}

impl Default for ToneParams {
    fn default() -> Self {
        Self {
            low_pct: 0.1,
            high_pct: 99.9,
            black: 0.0,
            white: 1.0,
            gamma: 1.0,
            exposure: 0.0,
            extended_range: false,
            contrast: 0.0,
            highlights: 0.0,
            shadows: 0.0,
            whites: 0.0,
            blacks: 0.0,
            invert: false,
            clahe: false,
            clahe_tile: 64,
            clahe_clip: 2.5,
            grain_norm: Default::default(),
        }
    }
}

impl ToneParams {
    /// Identity over an already published image (including no percentile stretch).
    pub fn neutral() -> Self {
        Self {
            low_pct: 0.0,
            high_pct: 100.0,
            ..Self::default()
        }
    }
}

/// One-click tone that is hard to get wrong: a percentile stretch that clips almost nothing,
/// CLAHE with a tile of about a grain (250 µm) and a clip limit (1.5 to 3) from the histogram of
/// the stretched mosaic (low contrast → more enhancement, already spread → gentle), levels and gamma
/// neutral. Per-grain normalisation is left as it was. `cov` marks pixels inside the mosaic.
pub fn auto(
    linear: &Gray,
    cov: Option<&[f32]>,
    um_per_px: f64,
    current: &ToneParams,
) -> ToneParams {
    let mut t = ToneParams {
        low_pct: 0.5,
        high_pct: 99.8,
        black: 0.0,
        white: 1.0,
        gamma: 1.0,
        clahe: true,
        grain_norm: current.grain_norm.clone(),
        ..ToneParams::default()
    };
    let (lo, hi) = stretch_levels(linear, cov, &t);
    let k = 1.0 / (hi - lo);
    let h = histogram_mapped(linear, cov, 256, &|v| ((v - lo) * k).clamp(0.0, 1.0));
    let spread = percentile(&h, 95.0) - percentile(&h, 5.0);
    // 1.5 (already spread) to 3 (narrow); capped so a dark mount background's noise is not pumped up.
    t.clahe_clip = ((1.5 + 1.5 * (1.0 - spread).powi(2)) * 4.0).round() / 4.0;
    t.clahe_clip = t.clahe_clip.clamp(1.5, 3.0);
    let tile = if um_per_px > 0.0 {
        250.0 / um_per_px
    } else {
        128.0
    };
    t.clahe_tile = (((tile / 16.0).round() as usize) * 16).clamp(64, 512);
    t
}

/// 1024-bin histogram of covered pixels in 0..1.
pub fn histogram(g: &Gray, cov: Option<&[f32]>, bins: usize) -> Vec<u64> {
    histogram_mapped(g, cov, bins, &|v| v)
}

fn histogram_mapped(
    g: &Gray,
    cov: Option<&[f32]>,
    bins: usize,
    map: &(impl Fn(f32) -> f32 + Sync),
) -> Vec<u64> {
    // Integer bins reduce exactly regardless of native scheduling. Small crops
    // stay sequential; full mosaics split into cache-sized chunks.
    const CHUNK: usize = 256 * 1024;
    let chunks = crate::util::par_map(g.px.len().div_ceil(CHUNK), |chunk| {
        let start = chunk * CHUNK;
        let end = (start + CHUNK).min(g.px.len());
        let mut h = vec![0u64; bins];
        for i in start..end {
            if cov.is_some_and(|c| c[i] < 0.5) {
                continue;
            }
            let v = map(g.px[i]);
            h[((v.clamp(0.0, 1.0) * (bins - 1) as f32) + 0.5) as usize] += 1;
        }
        h
    });
    let mut h = vec![0u64; bins];
    for chunk in chunks {
        for (count, n) in h.iter_mut().zip(chunk) {
            *count += n;
        }
    }
    h
}

/// Value at a percentile of a histogram over 0..1.
pub fn percentile(h: &[u64], pct: f32) -> f32 {
    let n: u64 = h.iter().sum();
    if n == 0 {
        return 0.0;
    }
    let target = (pct.clamp(0.0, 100.0) as f64 / 100.0 * n as f64) as u64;
    let mut acc = 0u64;
    for (i, &c) in h.iter().enumerate() {
        acc += c;
        if acc > target {
            return i as f32 / (h.len() - 1) as f32;
        }
    }
    1.0
}

/// Percentile stretch to 0..1 (values clamp). Returns the (low, high) levels used.
pub fn stretch(g: &mut Gray, cov: Option<&[f32]>, p: &ToneParams) -> (f32, f32) {
    let (lo, hi) = stretch_levels(g, cov, p);
    let k = 1.0 / (hi - lo);
    for v in g.px.iter_mut() {
        *v = ((*v - lo) * k).clamp(0.0, 1.0);
    }
    (lo, hi)
}

pub(crate) fn stretch_levels(g: &Gray, cov: Option<&[f32]>, p: &ToneParams) -> (f32, f32) {
    let h = histogram(g, cov, 4096);
    let lo = percentile(&h, p.low_pct);
    let mut hi = percentile(&h, p.high_pct);
    if hi <= lo + 1e-4 {
        hi = lo + 1e-4;
    }
    (lo, hi)
}

fn finite(v: f32, default: f32) -> f32 {
    if v.is_finite() {
        v
    } else {
        default
    }
}
fn zone(v: f32) -> f32 {
    finite(v, 0.0).clamp(-100.0, 100.0) / 100.0
}

/// Display operator order: Levels -> exposure -> whites/blacks -> global
/// highlights/shadows -> endpoint-pinned contrast -> legacy gamma -> invert.
/// Zone masks are global, not local. No neighbouring pixels are consulted.
/// Gamma retains the historical power exactly (a toe would change old projects).
pub fn lut(p: &ToneParams) -> [u8; 256] {
    let mut t = [0u8; 256];
    let span = (p.white - p.black).max(1e-4);
    let inv_g = 1.0 / p.gamma.max(0.01);
    for (i, o) in t.iter_mut().enumerate() {
        let mut v = ((i as f32 / 255.0 - p.black) / span).clamp(0.0, 1.0);
        let limit = if p.extended_range { 6.0 } else { 2.0 };
        let ev = finite(p.exposure, 0.0).clamp(-limit, limit);
        if ev != 0.0 {
            let gain = libm::exp2f(ev);
            let mut y = libm::powf(v, 2.2) * gain;
            // Extended Reinhard shoulder; maps source white to white, with no
            // flat highlight plateau. Bypass at zero preserves legacy bytes.
            if gain > 1.0 && y > 0.5 {
                let z = (y - 0.5) / 0.5;
                let zw = (gain - 0.5) / 0.5;
                y = 0.5 + 0.5 * z * (1.0 + z / (zw * zw)) / (1.0 + z);
            }
            v = libm::powf(y.clamp(0.0, 1.0), 1.0 / 2.2);
        }
        v = (v + 0.2 * zone(p.whites) * v.powi(4)).clamp(0.0, 1.0);
        v = (v + 0.2 * zone(p.blacks) * (1.0 - v).powi(4)).clamp(0.0, 1.0);
        v += 0.8 * zone(p.highlights) * v * v * (1.0 - v);
        v += 0.8 * zone(p.shadows) * v * (1.0 - v).powi(2);
        // Symmetric Hermite segments: endpoints 0/.5/1, end slopes
        // 1-c, midpoint slope 1+c (the cubic term cancels).
        let c = zone(p.contrast) * (100.0 / 128.0);
        v = if v <= 0.5 {
            (1.0 - c) * v + 2.0 * c * v * v
        } else {
            let u = 1.0 - v;
            1.0 - ((1.0 - c) * u + 2.0 * c * u * u)
        };
        // Keep the original ±100 curve byte-for-byte. The extended positive
        // range steepens its odds around the pinned midpoint, monotonically.
        let extra = if p.extended_range { (finite(p.contrast, 0.0).clamp(100.0, 300.0) - 100.0) / 100.0 } else { 0.0 };
        if extra > 0.0 {
            let a = libm::powf(v.clamp(0.0, 1.0), 1.0 + extra);
            let b = libm::powf((1.0 - v).clamp(0.0, 1.0), 1.0 + extra);
            v = a / (a + b);
        }
        let v = libm::powf(v.clamp(0.0, 1.0), inv_g);
        *o = crate::util::to_u8(if p.invert { 1.0 - v } else { v });
    }
    t
}

/// Contrast-limited adaptive histogram equalisation on a 0..1 image (256 bins per tile,
/// bilinear interpolation of the tile mappings; Zuiderveld, Graphics Gems IV, 1994).
pub fn clahe(g: &mut Gray, tile: usize, clip: f32) {
    let tile = tile.max(8);
    let (tw, th) = (g.w.div_ceil(tile), g.h.div_ceil(tile));
    let maps: Vec<[f32; 256]> = crate::util::par_map(tw * th, |k| {
        let (cx, cy) = (k % tw, k / tw);
        let mut hist = [0f32; 256];
        let mut n = 0f32;
        for y in cy * tile..((cy + 1) * tile).min(g.h) {
            for x in cx * tile..((cx + 1) * tile).min(g.w) {
                hist[(g.px[y * g.w + x].clamp(0.0, 1.0) * 255.0 + 0.5) as usize] += 1.0;
                n += 1.0;
            }
        }
        let limit = (clip * n / 256.0).max(1.0);
        let mut excess = 0.0;
        for h in hist.iter_mut() {
            if *h > limit {
                excess += *h - limit;
                *h = limit;
            }
        }
        let add = excess / 256.0;
        let mut m = [0f32; 256];
        let mut acc = 0.0;
        for (i, h) in hist.iter().enumerate() {
            acc += h + add;
            m[i] = acc / n.max(1.0);
        }
        m
    });
    let w = g.w;
    crate::util::par_rows(&mut g.px, w, |y, row| {
        let fy = (y as f32 + 0.5) / tile as f32 - 0.5;
        let y0 = fy.floor().clamp(0.0, (th - 1) as f32) as usize;
        let y1 = (y0 + 1).min(th - 1);
        let ay = (fy - y0 as f32).clamp(0.0, 1.0);
        for (x, o) in row.iter_mut().enumerate() {
            let fx = (x as f32 + 0.5) / tile as f32 - 0.5;
            let x0 = fx.floor().clamp(0.0, (tw - 1) as f32) as usize;
            let x1 = (x0 + 1).min(tw - 1);
            let ax = (fx - x0 as f32).clamp(0.0, 1.0);
            let b = (o.clamp(0.0, 1.0) * 255.0 + 0.5) as usize;
            let v00 = maps[y0 * tw + x0][b];
            let v10 = maps[y0 * tw + x1][b];
            let v01 = maps[y1 * tw + x0][b];
            let v11 = maps[y1 * tw + x1][b];
            *o = (v00 * (1.0 - ax) + v10 * ax) * (1.0 - ay) + (v01 * (1.0 - ax) + v11 * ax) * ay;
        }
    });
}

#[cfg(test)]
mod parallel_histogram_tests {
    use super::*;
    #[test]
    fn bins_match_sequential_for_large_covered_mosaic() {
        let n = 700_003;
        let g = Gray {
            w: n,
            h: 1,
            px: (0..n).map(|i| (i % 1001) as f32 / 997.0 - 0.01).collect(),
        };
        let cov: Vec<_> = (0..n).map(|i| if i % 7 == 0 { 0.0 } else { 1.0 }).collect();
        for bins in [256, 4096] {
            let mut expected = vec![0u64; bins];
            for (i, v) in g.px.iter().enumerate() {
                if cov[i] >= 0.5 {
                    expected[((v.clamp(0.0, 1.0) * (bins - 1) as f32) + 0.5) as usize] += 1;
                }
            }
            assert_eq!(histogram(&g, Some(&cov), bins), expected);
        }
    }
}

#[cfg(test)]
mod display_tests {
    use super::*;
fn legacy_lut(p: &ToneParams) -> [u8; 256] {
    let mut t = [0u8; 256];
    let span = (p.white - p.black).max(1e-4);
    let inv_g = 1.0 / p.gamma.max(0.01);
    for (i, o) in t.iter_mut().enumerate() {
        let mut v = ((i as f32 / 255.0 - p.black) / span).clamp(0.0, 1.0);
        let ev = finite(p.exposure, 0.0).clamp(-2.0, 2.0);
        if ev != 0.0 {
            let gain = libm::exp2f(ev);
            let mut y = libm::powf(v, 2.2) * gain;
            // Extended Reinhard shoulder; maps source white to white, with no
            // flat highlight plateau. Bypass at zero preserves legacy bytes.
            if gain > 1.0 && y > 0.5 {
                let z = (y - 0.5) / 0.5;
                let zw = (gain - 0.5) / 0.5;
                y = 0.5 + 0.5 * z * (1.0 + z / (zw * zw)) / (1.0 + z);
            }
            v = libm::powf(y.clamp(0.0, 1.0), 1.0 / 2.2);
        }
        v = (v + 0.2 * zone(p.whites) * v.powi(4)).clamp(0.0, 1.0);
        v = (v + 0.2 * zone(p.blacks) * (1.0 - v).powi(4)).clamp(0.0, 1.0);
        v += 0.8 * zone(p.highlights) * v * v * (1.0 - v);
        v += 0.8 * zone(p.shadows) * v * (1.0 - v).powi(2);
        // Symmetric Hermite segments: endpoints 0/.5/1, end slopes
        // 1-c, midpoint slope 1+c (the cubic term cancels).
        let c = zone(p.contrast) * (100.0 / 128.0);
        v = if v <= 0.5 {
            (1.0 - c) * v + 2.0 * c * v * v
        } else {
            let u = 1.0 - v;
            1.0 - ((1.0 - c) * u + 2.0 * c * u * u)
        };
        let v = libm::powf(v.clamp(0.0, 1.0), inv_g);
        *o = crate::util::to_u8(if p.invert { 1.0 - v } else { v });
    }
    t
}

    #[test]
    fn saved_display_curves_keep_every_legacy_byte() {
        for exposure in [-200.0, -6.0, -2.0, -1.63, 0.0, 0.81, 2.0, 6.0, 200.0] {
            for contrast in [-400.0, -100.0, -41.5, 0.0, 71.2, 100.0, 180.0, 300.0] {
                for gamma in [0.1, 1.0, 1.2826338, 5.0] {
                    let p = ToneParams { exposure, contrast, gamma, black: 0.12, white: 0.89,
                        highlights: -31.0, shadows: 24.0, whites: 11.0, blacks: -8.0, ..ToneParams::neutral() };
                    assert_eq!(lut(&p), legacy_lut(&p), "{p:?}");
                }
            }
        }
    }
    #[test]
    fn extended_ranges_have_room_beyond_heavy_cl_settings() {
        let heavy = ToneParams { exposure: -2.0, contrast: 100.0, extended_range: true, ..ToneParams::neutral() };
        assert!(lut(&ToneParams { exposure: -4.0, ..heavy.clone() })[192] < lut(&heavy)[192]);
        let high = lut(&ToneParams { contrast: 200.0, extended_range: true, ..ToneParams::neutral() });
        let old = lut(&ToneParams { contrast: 100.0, ..ToneParams::neutral() });
        assert!(high[64] < old[64] && high[192] > old[192]);
        assert_eq!((high[0], high[255]), (0, 255));
    }
    #[test]
    fn neutral_and_old_levels_are_byte_exact() {
        assert_eq!(
            lut(&ToneParams::default()),
            std::array::from_fn(|i| i as u8)
        );
        for gamma in [0.1, 0.7, 1.0, 2.2, 5.0] {
            let p = ToneParams {
                black: 0.13,
                white: 0.87,
                gamma,
                ..Default::default()
            };
            let old = std::array::from_fn(|i| {
                crate::util::to_u8(libm::powf(
                    ((i as f32 / 255.0 - p.black) / (p.white - p.black)).clamp(0.0, 1.0),
                    1.0 / p.gamma,
                ))
            });
            assert_eq!(lut(&p), old);
        }
        let old: ToneParams =
            serde_json::from_str(r#"{"black":0.13,"white":0.87,"gamma":2.2}"#).unwrap();
        assert_eq!(
            lut(&old),
            lut(&ToneParams {
                black: 0.13,
                white: 0.87,
                gamma: 2.2,
                ..Default::default()
            })
        );
    }
    #[test]
    fn all_controls_and_extreme_combinations_are_monotone() {
        for ev in [-6.0, -2.0, 0.0, 2.0, 6.0] {
            for c in [-100.0, 0.0, 100.0, 200.0, 300.0] {
                for zones in [-100.0, 0.0, 100.0] {
                    let p = ToneParams {
                        exposure: ev,
                        extended_range: true,
                        contrast: c,
                        highlights: zones,
                        shadows: zones,
                        whites: zones,
                        blacks: zones,
                        ..Default::default()
                    };
                    let a = lut(&p);
                    assert!(a.windows(2).all(|w| w[0] <= w[1]), "{p:?}");
                    let b = lut(&ToneParams { invert: true, ..p });
                    assert!(b.windows(2).all(|w| w[0] >= w[1]));
                }
            }
        }
        for control in 0..6 {
            for amount in [-100.0, 100.0] {
                let mut p = ToneParams::default();
                match control {
                    0 => p.contrast = amount,
                    1 => p.highlights = amount,
                    2 => p.shadows = amount,
                    3 => p.whites = amount,
                    4 => p.blacks = amount,
                    _ => p.exposure = amount / 50.0,
                };
                assert!(lut(&p).windows(2).all(|w| w[0] <= w[1]));
            }
        }
    }
    #[test]
    fn contrast_pins_endpoints_and_exposure_has_no_flat_shoulder() {
        for c in [-100.0, 100.0] {
            let a = lut(&ToneParams {
                contrast: c,
                ..Default::default()
            });
            assert_eq!((a[0], a[255]), (0, 255));
            assert!((a[128] as i32 - 128).abs() <= 1);
        }
        let a = lut(&ToneParams {
            exposure: 2.0,
            ..Default::default()
        });
        assert_eq!(a[255], 255);
        assert!(a[240] < 255);
        assert!(a[64] > 64);
    }
    #[test]
    fn clamps_and_order_are_explicit() {
        let p = ToneParams {
            exposure: 200.0,
            contrast: -400.0,
            ..Default::default()
        };
        assert_eq!(
            lut(&p),
            lut(&ToneParams {
                exposure: 2.0,
                contrast: -100.0,
                ..Default::default()
            })
        );
        let p = ToneParams {
            black: 0.2,
            white: 0.8,
            exposure: 1.0,
            gamma: 2.0,
            invert: true,
            ..Default::default()
        };
        let a = lut(&p);
        assert_eq!((a[0], a[255]), (255, 0));
        // At normalized 0.25 exposure precedes gamma, then inversion.
        let i = 89usize;
        let v = (i as f32 / 255.0 - 0.2) / 0.6;
        let expected = crate::util::to_u8(
            1.0 - libm::powf(libm::powf(libm::powf(v, 2.2) * 2.0, 1.0 / 2.2), 0.5),
        );
        assert_eq!(a[i], expected);
        assert_eq!(
            lut(&ToneParams {
                exposure: f32::NAN,
                contrast: f32::INFINITY,
                ..Default::default()
            }),
            lut(&ToneParams::default())
        );
    }
}
