//! Conservative post-blend levelling for plain fallback. Only near-black epoxy is compressed;
//! raw foreground, stored outlines and their four-pixel margin are immutable.
use crate::{Ctl, Result, image::Gray, mosaic::Placement, segment::Grain};

#[derive(Clone, Debug)]
pub(crate) struct Level {
    upper: f32,
    end: f32,
    target: f32,
    fields: Vec<Option<Field>>,
}

/// Smooth epoxy field in normalized tile coordinates. Cell medians reject quantized
/// noise and sparse foreground; missing quadrants or extrapolation beyond the near-black
/// population disable the field. Constant-only levelling remains the conservative fallback.
#[derive(Clone, Debug)]
struct Field([f64; 6]);
impl Field {
    fn basis(x: f64, y: f64) -> [f64; 6] {
        [1., x, y, x * x, x * y, y * y]
    }
    fn at(&self, x: usize, y: usize, w: usize, h: usize) -> f32 {
        let b = Self::basis(
            (x as f64 + 0.5) / w as f64 - 0.5,
            (y as f64 + 0.5) / h as f64 - 0.5,
        );
        self.0.iter().zip(b).map(|(a, b)| a * b).sum::<f64>() as f32
    }
    fn fit(g: &Gray, end: f32) -> Option<Self> {
        let mut cells = Vec::new();
        let mut quadrants = [0; 4];
        for cy in 0..8 {
            for cx in 0..8 {
                let (x0, x1, y0, y1) = (
                    cx * g.w / 8,
                    (cx + 1) * g.w / 8,
                    cy * g.h / 8,
                    (cy + 1) * g.h / 8,
                );
                let mut values = Vec::new();
                for y in y0..y1 {
                    for x in x0..x1 {
                        if g.px[y * g.w + x] < end {
                            values.push(g.px[y * g.w + x]);
                        }
                    }
                }
                // A cell must be predominantly epoxy, not a few dark pixels within a grain.
                if values.len() < 8 || values.len() * 4 < (x1 - x0) * (y1 - y0) * 3 {
                    continue;
                }
                values.sort_by(f32::total_cmp);
                let b = Self::basis(
                    (x0 + x1) as f64 / (2. * g.w as f64) - 0.5,
                    (y0 + y1) as f64 / (2. * g.h as f64) - 0.5,
                );
                cells.push((b, values[values.len() / 2] as f64));
                quadrants[(cy / 4) * 2 + cx / 4] += 1;
            }
        }
        if cells.len() < 24 || quadrants.iter().any(|&n| n < 4) {
            return None;
        }
        let (mut ata, mut atb) = (vec![0.; 36], vec![0.; 6]);
        for (b, v) in &cells {
            for i in 0..6 {
                atb[i] += b[i] * v;
                for j in 0..6 {
                    ata[i * 6 + j] += b[i] * b[j];
                }
            }
        }
        let field = Self(super::solve_dense(ata, atb, 6)?.try_into().ok()?);
        // Validate throughout the tile, including its corners: never extrapolate a
        // polynomial into a bright/negative field from a sparse strip of dark samples.
        for y in 0..=16 {
            for x in 0..=16 {
                let v = field.at(x * (g.w - 1) / 16, y * (g.h - 1) / 16, g.w, g.h);
                if !v.is_finite() || v < 0. || v >= end {
                    return None;
                }
            }
        }
        let residual = cells
            .iter()
            .map(|(b, v)| (field.0.iter().zip(b).map(|(a, b)| a * b).sum::<f64>() - v).abs())
            .sum::<f64>()
            / cells.len() as f64;
        (residual <= 0.006).then_some(field)
    }
}
fn quantile(hist: &[u64], fraction: f64) -> f32 {
    let rank = (hist.iter().sum::<u64>() as f64 * fraction) as u64;
    let mut n = 0;
    for (i, &v) in hist.iter().enumerate() {
        n += v;
        if n > rank {
            return i as f32 / (hist.len() - 1) as f32;
        }
    }
    1.0
}
impl Level {
    /// Every active tile needs majority near-black support and the area a separated bright mode.
    pub fn fit(
        pl: &Placement,
        load: &impl Fn(usize) -> Result<Gray>,
        ctl: &Ctl,
    ) -> Result<Option<Self>> {
        let mut levels = Vec::new();
        let mut upper = 0.0f32;
        let mut tiles = Vec::new();
        let mut bright = vec![0u64; 4096];
        for (i, _) in pl.tiles.iter().enumerate().filter(|(_, t)| !t.failed) {
            ctl.check()?;
            let g = load(i)?;
            let hist = super::tone::histogram(&g, None, 4096);
            if g.px.len() < 64 || g.px.iter().any(|v| !v.is_finite() || *v < 0.0 || *v > 1.0) {
                return Ok(None);
            }
            let q70 = quantile(&hist, 0.7);
            // Assess within-tile width separately from between-tile offsets. Combining
            // extrema from different tiles wrongly rejected ordinary 8-bit epoxy noise.
            let q10 = quantile(&hist, 0.1);
            if q70 > 0.04 || q70 - q10 > 0.035 {
                return Ok(None);
            }
            upper = upper.max(q70);
            levels.push(quantile(&hist, 0.5));
            tiles.push(i);
            for (j, &n) in hist.iter().enumerate().skip(328) {
                bright[j] += n;
            }
        }
        if levels.len() < 2 || bright.iter().sum::<u64>() < 16 {
            return Ok(None);
        }
        let grain = quantile(&bright, 0.1);
        if grain - upper < 0.04 {
            return Ok(None);
        }
        levels.sort_by(f32::total_cmp);
        if levels[levels.len() - 1] - levels[0] > 0.025 {
            return Ok(None);
        }
        let target = (levels[(levels.len() - 1) / 2] + levels[levels.len() / 2]) * 0.5;
        let end = upper + ((grain - upper) * 0.2).min(0.01);
        let mut fields = vec![None; pl.tiles.len()];
        for i in tiles {
            ctl.check()?;
            fields[i] = Field::fit(&load(i)?, end);
        }
        Ok(Some(Self {
            upper,
            end,
            target,
            fields,
        }))
    }
    /// Apply on any global row range. Raw seeds include a halo beyond the requested rows,
    /// making chunk boundaries identical to a resident render. No full mosaic mask is stored.
    #[allow(clippy::too_many_arguments)]
    pub fn apply(
        &self,
        g: &mut Gray,
        cov: &[f32],
        origin: usize,
        pl: &Placement,
        load: &impl Fn(usize) -> Result<Gray>,
        grains: &[Grain],
        um_per_px: f64,
        ctl: &Ctl,
    ) -> Result<()> {
        if !grains.is_empty() && (!um_per_px.is_finite() || um_per_px <= 0.0) {
            return Ok(());
        }
        // Keep resident scratch as bounded as the export strips.
        for y in (0..g.h).step_by(512) {
            let rows = (g.h - y).min(512);
            let range = y * g.w..(y + rows) * g.w;
            let mut strip = Gray {
                w: g.w,
                h: rows,
                px: g.px[range.clone()].to_vec(),
            };
            self.apply_rows(
                &mut strip,
                &cov[range.clone()],
                origin + y,
                pl,
                load,
                grains,
                um_per_px,
                ctl,
            )?;
            g.px[range].copy_from_slice(&strip.px);
        }
        Ok(())
    }
    #[allow(clippy::too_many_arguments)]
    fn apply_rows(
        &self,
        g: &mut Gray,
        cov: &[f32],
        origin: usize,
        pl: &Placement,
        load: &impl Fn(usize) -> Result<Gray>,
        grains: &[Grain],
        um_per_px: f64,
        ctl: &Ctl,
    ) -> Result<()> {
        const R: usize = 8;
        let y0 = origin.saturating_sub(R);
        let y1 = (origin + g.h + R).min(pl.height);
        let h = y1 - y0;
        let mut mask = vec![false; g.w * h];
        let mut field_sum = vec![0.; g.px.len()];
        let mut field_count = vec![0u32; g.px.len()];
        let mut source_max = vec![0f32; g.px.len()];
        for (i, t) in pl.tiles.iter().enumerate().filter(|(_, t)| !t.failed) {
            let top = (t.y.max(0) as usize).max(y0);
            let bottom = ((t.y + t.h as i64).max(0) as usize).min(y1);
            if top >= bottom {
                continue;
            }
            ctl.check()?;
            let raw = load(i)?;
            for y in top..bottom {
                for x in (t.x.max(0) as usize)..((t.x + t.w as i64).max(0) as usize).min(g.w) {
                    let v = raw.px[(y as i64 - t.y) as usize * raw.w + (x as i64 - t.x) as usize];
                    if !v.is_finite() || v >= self.end {
                        mask[(y - y0) * g.w + x] = true;
                    }
                    if y >= origin && y < origin + g.h {
                        let j = (y - origin) * g.w + x;
                        source_max[j] = source_max[j].max(v);
                        // Every active source votes, including unsupported fields which
                        // vote for constant levelling. This is strip-order independent.
                        field_sum[j] += self.fields[i]
                            .as_ref()
                            .map(|f| {
                                f.at(
                                    (x as i64 - t.x) as usize,
                                    (y as i64 - t.y) as usize,
                                    raw.w,
                                    raw.h,
                                )
                            })
                            .unwrap_or(self.target);
                        field_count[j] += 1;
                    }
                }
            }
        }
        if um_per_px.is_finite() && um_per_px > 0.0 {
            for gr in grains {
                // Protect the whole stored bounding box and its local-background ring.
                let mut bb = gr.bbox_um;
                for &[x, y] in &gr.polygon_um {
                    bb[0] = bb[0].min(x);
                    bb[1] = bb[1].min(y);
                    bb[2] = bb[2].max(x);
                    bb[3] = bb[3].max(y);
                }
                if bb[3] / um_per_px + 4.0 < y0 as f64 || bb[1] / um_per_px - 4.0 >= y1 as f64 {
                    continue;
                }
                let x0 = ((bb[0] / um_per_px).floor() - 4.0).max(0.0) as usize;
                let x1 = ((bb[2] / um_per_px).ceil() + 4.0).max(0.0) as usize;
                let top = (((bb[1] / um_per_px).floor() - 4.0).max(0.0) as usize).max(y0);
                let bottom = (((bb[3] / um_per_px).ceil() + 4.0).max(0.0) as usize).min(y1);
                for y in top..bottom {
                    for x in x0..x1.min(g.w) {
                        mask[(y - y0) * g.w + x] = true;
                    }
                }
            }
        }
        let protected = crate::segment::morph::dilate(&mask, g.w, h, 4);
        let distance =
            crate::segment::morph::distance(&mask.iter().map(|v| !*v).collect::<Vec<_>>(), g.w, h);
        for y in 0..g.h {
            for x in 0..g.w {
                let j = y * g.w + x;
                let v = g.px[j];
                if cov[j] < 0.5
                    || protected[(origin + y - y0) * g.w + x]
                    || !v.is_finite()
                    || field_count[j] == 0
                    || source_max[j] >= self.end
                {
                    continue;
                }
                // Classify from all raw sources, rather than the blended value:
                // multiband can spread a grain's low-frequency halo well beyond its
                // edge. Any foreground in any source still protects the whole margin.
                let t = ((source_max[j] - self.upper) / (self.end - self.upper)).clamp(0.0, 1.0);
                let spatial = ((distance[(origin + y - y0) * g.w + x] - 4.0) / 4.0).clamp(0.0, 1.0);
                let weight =
                    (1.0 - t * t * (3.0 - 2.0 * t)) * spatial * spatial * (3.0 - 2.0 * spatial);
                let field = if field_count[j] > 0 {
                    field_sum[j] / field_count[j] as f32
                } else {
                    self.target
                };
                // Remove the smooth field and retain 10% of its residual. This also
                // reduces quantization/noise patches without extending into grain edges.
                g.px[j] = (v + weight * (self.target - field + 0.9 * (field - v))).clamp(0.0, 1.0);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quantized_noisy_epoxy_offsets_gradients_and_dark_bands_are_supported() {
        let (pl, mut raw, grains) = fixture();
        for (i, g) in raw.iter_mut().enumerate() {
            for y in 0..g.h {
                for x in 0..g.w {
                    let j = y * g.w + x;
                    if g.px[j] >= 0.04 {
                        continue;
                    }
                    let plane = [0.008, 0.018, 0.024][i]
                        + 0.013 * (x as f32 / 95. - 0.5)
                        + 0.008 * (y as f32 / 95. - 0.5);
                    let noise = (((x * 17 + y * 29 + i * 11) % 7) as f32 - 3.) / 255.;
                    let wx = pl.tiles[i].x as usize + x;
                    // A darker strip beside a bright grain, not a bright foreground seed.
                    let band = if (22..30).contains(&wx) && (24..68).contains(&y) {
                        -0.006
                    } else {
                        0.
                    };
                    g.px[j] = ((plane + noise + band).max(0.) * 255.).round() / 255.;
                }
            }
        }
        let snapshot = raw.clone();
        let load = |i: usize| Ok(raw[i].clone());
        // Reproduce the rejected combined width, but individually safe tile widths/medians.
        let hist: Vec<_> = raw
            .iter()
            .map(|g| super::super::tone::histogram(g, None, 4096))
            .collect();
        let old_width = hist.iter().map(|h| quantile(h, 0.7)).fold(0f32, f32::max)
            - hist.iter().map(|h| quantile(h, 0.3)).fold(1f32, f32::min);
        assert!(
            old_width > 0.025,
            "fixture must reproduce old rejection: {old_width}"
        );
        let level = Level::fit(&pl, &load, &Ctl::NONE)
            .unwrap()
            .expect("measured epoxy distributions are safe");
        assert!(
            level.fields.iter().flatten().count() >= 2,
            "supported tiles need smooth fields"
        );
        for mode in [
            crate::blend::BlendMode::Feather,
            crate::blend::BlendMode::Multiband,
        ] {
            let params = crate::blend::BlendParams {
                mode,
                levels: 3,
                ..Default::default()
            };
            let (plain, cov) =
                crate::blend::blend(&pl, raw.clone(), &params, 0.01, &Ctl::NONE).unwrap();
            let mut resident = plain.clone();
            level
                .apply(&mut resident, &cov, 0, &pl, &load, &grains, 1., &Ctl::NONE)
                .unwrap();
            // The raw foreground and four-pixel border, including the dark band immediately
            // beside it, are protected even when another overlapping tile is black there.
            for y in 24..68 {
                for x in 26..70 {
                    assert_eq!(
                        resident.px[y * pl.width + x],
                        plain.px[y * pl.width + x],
                        "grain/edge {x},{y}"
                    );
                }
            }
            let cells = |g: &Gray| -> Vec<f32> {
                // Stay outside the immutable grain rings and their spatial fade.
                (0..3)
                    .flat_map(|i| [8, 80].into_iter().map(move |x| i * 84 + x))
                    .map(|x| {
                        (4..12)
                            .flat_map(|y| (x..x + 8).map(move |xx| g.px[y * g.w + xx]))
                            .sum::<f32>()
                            / 64.
                    })
                    .collect()
            };
            let spread = |v: Vec<f32>| {
                v.iter().copied().fold(0., f32::max) - v.iter().copied().fold(1., f32::min)
            };
            let before = spread(cells(&plain));
            let after = spread(cells(&resident));
            assert!(
                after <= before * 0.3,
                "offset/gradient spread {before} -> {after}"
            );
            let mut streamed = Vec::new();
            for y in (0..pl.height).step_by(13) {
                let h = (pl.height - y).min(13);
                let range = y * pl.width..(y + h) * pl.width;
                let mut strip = Gray {
                    w: pl.width,
                    h,
                    px: plain.px[range.clone()].to_vec(),
                };
                level
                    .apply(
                        &mut strip,
                        &cov[range],
                        y,
                        &pl,
                        &load,
                        &grains,
                        1.,
                        &Ctl::NONE,
                    )
                    .unwrap();
                streamed.extend(strip.px);
            }
            assert_eq!(resident.px, streamed);
            eprintln!(
                "quantized epoxy {mode:?} old width {old_width:.6}, patch/gradient spread {before:.6} -> {after:.6}"
            );
        }
        assert!(raw.iter().zip(snapshot).all(|(a, b)| a.px == b.px));
    }
    fn fixture() -> (Placement, Vec<Gray>, Vec<Grain>) {
        let mut pl = Placement {
            tiles: vec![],
            pairs: vec![],
            width: 264,
            height: 96,
            rms_residual: 0.0,
            max_residual: 0.0,
        };
        let mut raw = Vec::new();
        for i in 0..3 {
            let x = i * 84;
            pl.tiles.push(crate::mosaic::TilePlacement {
                index: i,
                x: x as i64,
                y: 0,
                w: 96,
                h: 96,
                prior: [x as f64, 0.],
                pos: [x as f64, 0.],
                drift: [0.; 2],
                failed: false,
            });
            let mut g = Gray::filled(96, 96, [2., 5., 8.][i] / 255.);
            for yy in 0..96 {
                for xx in 0..96 {
                    let wx = x + xx;
                    if (30..66).contains(&wx) && (28..64).contains(&yy)
                        || (75..111).contains(&wx) && (30..62).contains(&yy)
                    {
                        g.px[yy * 96 + xx] = 0.3 + ((wx + yy) % 13) as f32 * 0.01;
                    }
                    if (140..172).contains(&wx) && (24..60).contains(&yy) {
                        g.px[yy * 96 + xx] = 0.055;
                    }
                }
            }
            raw.push(g);
        }
        // A faint registered feature must be protected even below the pixel-derived gate.
        let gr=serde_json::from_value(serde_json::json!({"id":"00000000-0000-4000-8000-000000000001","number":1,
            "polygon_um":[[220,12],[234,12],[234,24],[220,24]],"bbox_um":[220,12,234,24],"centroid_um":[227,18],
            "area_um2":168,"eq_diameter_um":15,"major_um":14,"minor_um":12,"orientation_deg":0,"mean_intensity":0.02,"scale_bar_um":5})).unwrap();
        let mut grains: Vec<Grain> = vec![gr];
        for (i, bb) in [
            [30., 28., 66., 64.],
            [75., 30., 111., 62.],
            [140., 24., 172., 60.],
        ]
        .into_iter()
        .enumerate()
        {
            let mut g = grains[0].clone();
            g.id = uuid::Uuid::from_u128(20 + i as u128);
            g.number = 2 + i as u32;
            g.bbox_um = bb;
            g.polygon_um = vec![
                [bb[0], bb[1]],
                [bb[2], bb[1]],
                [bb[2], bb[3]],
                [bb[0], bb[3]],
            ];
            grains.push(g);
        }
        (pl, raw, grains)
    }
    #[test]
    fn plain_fallback_levels_epoxy_at_least_seventy_percent_without_changing_grains_or_edges_and_streams_exactly()
     {
        let (pl, raw, grains) = fixture();
        let load = |i: usize| Ok(raw[i].clone());
        let meta = crate::readers::AreaMeta {
            id: "a".into(),
            name: "Synthetic area".into(),
            tiles: vec![],
            grid: None,
            pixel_size_nm: 1000.,
            field_um: None,
            pitch_um: None,
            stage_sign: [1.; 2],
            meta: Default::default(),
        };
        for mode in [
            crate::blend::BlendMode::Feather,
            crate::blend::BlendMode::Multiband,
        ] {
            for grain_tone in [false, true] {
                let mut rec = crate::project::AreaRecord::from_meta(&meta);
                let mut p = crate::project::AreaParams::default();
                p.blend.mode = mode;
                p.blend.levels = 3;
                p.tone.grain_norm = super::super::grain_norm::GrainNorm {
                    enabled: grain_tone,
                    robust: true,
                    signal_guard: true,
                    strength: 1.0,
                    feather_um: 0.0,
                    ..Default::default()
                };
                p.photometric.model = super::super::GainModel::None;
                p.photometric.overrides.push(super::super::TileOverride {
                    index: 0,
                    gain: Some(2.),
                    ..Default::default()
                });
                let legacy = crate::project::pipeline::finish(
                    &mut rec,
                    raw.clone(),
                    pl.clone(),
                    &p,
                    &grains,
                    &Ctl::NONE,
                    &|| 0.0,
                    &mut Default::default(),
                )
                .unwrap();
                assert!(rec.photometric.as_ref().unwrap().plain_stitching);
                assert!(rec.photometric.as_ref().unwrap().epoxy_hist.is_empty());
                p.photometric.epoxy_level = true;
                let mut out = crate::project::pipeline::finish(
                    &mut rec,
                    raw.clone(),
                    pl.clone(),
                    &p,
                    &grains,
                    &Ctl::NONE,
                    &|| 0.0,
                    &mut Default::default(),
                )
                .unwrap();
                let sample = |g: &Gray, x| g.px[8 * g.w + x];
                let before = (sample(&legacy.linear, 20) - sample(&legacy.linear, 245)).abs();
                let after = (sample(&out.linear, 20) - sample(&out.linear, 245)).abs();
                eprintln!(
                    "epoxy {mode:?} patch spread {:.6} -> {:.6} ({:.1}% reduced)",
                    before,
                    after,
                    100. * (1. - after / before)
                );
                assert!(after <= before * 0.3);
                let background_median = |g: &Gray, xs: std::ops::Range<usize>| {
                    let mut v = Vec::new();
                    for y in 8..88 {
                        for x in xs.clone() {
                            let j = y * pl.width + x;
                            if legacy.linear.px[j] < 0.04 {
                                v.push(g.px[j]);
                            }
                        }
                    }
                    v.sort_by(f32::total_cmp);
                    v[v.len() / 2]
                };
                let before_median = (background_median(&legacy.linear, 8..82)
                    - background_median(&legacy.linear, 182..256))
                .abs();
                let after_median = (background_median(&out.linear, 8..82)
                    - background_median(&out.linear, 182..256))
                .abs();
                assert!(
                    after_median <= before_median * 0.3,
                    "owned epoxy median patches: {before_median} -> {after_median}"
                );
                for y in 24..68 {
                    for x in 26..115 {
                        if legacy.linear.px[y * pl.width + x] > 0.08
                            || ((28..66).contains(&y) && (28..68).contains(&x))
                            || ((26..66).contains(&y) && (73..113).contains(&x))
                        {
                            let j = y * pl.width + x;
                            assert_eq!(
                                out.linear.px[j], legacy.linear.px[j],
                                "grain/edge float at {x},{y}"
                            );
                            assert_eq!(out.base[j], legacy.base[j], "grain/edge byte at {x},{y}");
                        }
                    }
                }
                for y in 24..60 {
                    for x in 140..172 {
                        let j = y * pl.width + x;
                        assert_eq!(out.base[j], legacy.base[j], "dark grain");
                    }
                }
                for y in 8..28 {
                    for x in 216..238 {
                        let j = y * pl.width + x;
                        assert_eq!(
                            out.linear.px[j], legacy.linear.px[j],
                            "stored faint mask/margin"
                        );
                    }
                }
                let photo = super::super::streaming::prepare(
                    &pl,
                    &load,
                    &p.photometric,
                    rec.photometric.as_ref(),
                    &Ctl::NONE,
                )
                .unwrap();
                let corrected = |i: usize| Ok(photo.apply(i, &raw[i]));
                let blend =
                    crate::blend::streaming::Prepared::new(&pl, &corrected, &p.blend, &Ctl::NONE)
                        .unwrap();
                for y in (0..pl.height).step_by(17) {
                    let (mut strip, cov, _) = blend
                        .strip(&pl, &corrected, y, 17, photo.fill, &Ctl::NONE)
                        .unwrap();
                    photo
                        .epoxy
                        .as_ref()
                        .unwrap()
                        .apply(&mut strip, &cov, y, &pl, &load, &grains, 1., &Ctl::NONE)
                        .unwrap();
                    for (j, (a, b)) in strip
                        .to_u8()
                        .iter()
                        .zip(&out.linear.to_u8()[y * pl.width..])
                        .enumerate()
                    {
                        assert_eq!(
                            a,
                            b,
                            "streaming byte at {},{}",
                            j % pl.width,
                            y + j / pl.width
                        );
                    }
                    for (a, b) in strip.px.iter().zip(&out.linear.px[y * pl.width..]) {
                        assert!((a - b).abs() < 1e-6, "streaming linear");
                        assert_eq!(
                            (a.clamp(0.0, 1.0) * 65535.0).round() as u16,
                            (b.clamp(0.0, 1.0) * 65535.0).round() as u16,
                            "streaming 16-bit pixel"
                        );
                    }
                }
                assert_eq!(raw, fixture().1, "stored input pixels stay immutable");
                let saved = rec.clone();
                crate::project::pipeline::retone(&mut rec, &mut out, &p.tone, &grains);
                assert_eq!(
                    rec.mosaic, saved.mosaic,
                    "retone keeps the preserved stretch reference"
                );
                // CLAHE mixes background histograms into grain contrast, so levelling is unsafe.
                p.tone.clahe = true;
                let skipped = crate::project::pipeline::finish(
                    &mut rec,
                    raw.clone(),
                    pl.clone(),
                    &p,
                    &grains,
                    &Ctl::NONE,
                    &|| 0.0,
                    &mut Default::default(),
                )
                .unwrap();
                assert!(rec.photometric.as_ref().unwrap().epoxy_hist.is_empty());
                assert_eq!(skipped.linear.px, legacy.linear.px);
            }
        }
    }
    #[test]
    fn levelling_is_bit_exact_across_resident_512_row_and_export_chunk_boundaries() {
        let (mut pl, raw, mut grains) = fixture();
        for t in &mut pl.tiles {
            t.y += 480;
        }
        pl.height += 480;
        for gr in &mut grains {
            gr.bbox_um[1] += 480.;
            gr.bbox_um[3] += 480.;
            for p in &mut gr.polygon_um {
                p[1] += 480.;
            }
        }
        let load = |i: usize| Ok(raw[i].clone());
        let p = crate::blend::BlendParams {
            mode: crate::blend::BlendMode::Feather,
            ..Default::default()
        };
        let (plain, cov) = crate::blend::blend(&pl, raw.clone(), &p, 0.01, &Ctl::NONE).unwrap();
        let level = Level::fit(&pl, &load, &Ctl::NONE).unwrap().unwrap();
        let mut resident = plain.clone();
        level
            .apply(&mut resident, &cov, 0, &pl, &load, &grains, 1., &Ctl::NONE)
            .unwrap();
        let mut streamed = Vec::new();
        for y in (0..pl.height).step_by(17) {
            let h = (pl.height - y).min(17);
            let range = y * pl.width..(y + h) * pl.width;
            let mut strip = Gray {
                w: pl.width,
                h,
                px: plain.px[range.clone()].to_vec(),
            };
            level
                .apply(
                    &mut strip,
                    &cov[range],
                    y,
                    &pl,
                    &load,
                    &grains,
                    1.,
                    &Ctl::NONE,
                )
                .unwrap();
            streamed.extend(strip.px);
        }
        assert_eq!(resident.px, streamed);
        let mut invalid_scale = plain.clone();
        level
            .apply(
                &mut invalid_scale,
                &cov,
                0,
                &pl,
                &load,
                &grains,
                0.,
                &Ctl::NONE,
            )
            .unwrap();
        assert_eq!(
            invalid_scale.px, plain.px,
            "skip when stored outlines cannot be protected"
        );
    }

    #[test]
    fn unsupported_or_ambiguous_epoxy_is_skipped_and_missing_flag_keeps_legacy_pixels() {
        let (pl, mut raw, _) = fixture();
        let old: super::super::PhotometricParams = serde_json::from_str("{}").unwrap();
        assert!(!old.epoxy_level);
        assert!(
            serde_json::to_value(&old)
                .unwrap()
                .get("epoxy_level")
                .is_none()
        );
        for value in [0.2, 0.0] {
            for g in &mut raw {
                g.px.fill(value);
            }
            assert!(
                Level::fit(&pl, &|i: usize| Ok(raw[i].clone()), &Ctl::NONE)
                    .unwrap()
                    .is_none()
            );
        }
        raw = fixture().1;
        raw[2].px.fill(0.06);
        assert!(
            Level::fit(&pl, &|i: usize| Ok(raw[i].clone()), &Ctl::NONE)
                .unwrap()
                .is_none()
        );
        // A broad within-tile population is unsafe even with matching tile medians.
        raw = fixture().1;
        for (j, v) in raw[2].px.iter_mut().enumerate() {
            *v = match j % 10 {
                0..=2 => 0.,
                3..=5 => 5. / 255.,
                _ => 10. / 255.,
            };
        }
        assert!(
            Level::fit(&pl, &|i: usize| Ok(raw[i].clone()), &Ctl::NONE)
                .unwrap()
                .is_none()
        );
        // A near-black strip cannot support a whole-tile polynomial field.
        let mut unsupported = Gray::filled(96, 96, 0.4);
        for y in 0..96 {
            for x in 0..16 {
                unsupported.px[y * 96 + x] = 0.02;
            }
        }
        assert!(Field::fit(&unsupported, 0.04).is_none());
    }
}
