//! Bounded, screen-only crops. Published and resident tile providers use the
//! same raster, orientation, mask, levels and display-tone sampler as print.
use super::{sheets, AreaImage};
use crate::{photometric::ToneParams, project::AreaImageEdits, Error, Result};
use serde::{Deserialize, Serialize};
const MAX_PIXELS: usize = 4 * 1024 * 1024;
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Request {
    pub area: String,
    pub w: usize,
    pub h: usize,
    pub source_um_per_px: f64,
    pub needed_um_per_px: f64,
    pub rect_um: [f64; 4],
    pub tone: ToneParams,
    pub edits: Option<AreaImageEdits>,
    pub max_level: usize,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CropPlan {
    pub request: Request,
    pub level: usize,
    pub scale: usize,
    pub w: usize,
    pub h: usize,
    /// Original, unrotated level pixels. The provider reads just this patch.
    pub patch: [usize; 4],
}
fn invalid(message: &str) -> Error {
    Error::Invalid(message.into())
}
impl CropPlan {
    fn image(&self) -> AreaImage<'_> {
        let r = &self.request;
        AreaImage {
            source_size_um: Some([
                r.w as f64 * r.source_um_per_px,
                r.h as f64 * r.source_um_per_px,
            ]),
            edits: r.edits.as_ref(),
            id: &r.area,
            name: &r.area,
            sample: &r.area,
            w: self.w,
            h: self.h,
            px: &[],
            lut: crate::photometric::tone::lut(&r.tone),
            um_per_px: r.source_um_per_px * self.scale as f64,
        }
    }
}
pub fn plan(r: Request) -> Result<CropPlan> {
    if r.w == 0
        || r.h == 0
        || !r.source_um_per_px.is_finite()
        || r.source_um_per_px <= 0.0
        || !r.needed_um_per_px.is_finite()
        || r.needed_um_per_px <= 0.0
        || r.rect_um.iter().any(|v| !v.is_finite())
        || r.rect_um[0] < 0.0
        || r.rect_um[1] < 0.0
        || r.rect_um[2] <= r.rect_um[0]
        || r.rect_um[3] <= r.rect_um[1]
    {
        return Err(invalid("invalid print crop geometry"));
    }
    let mut level = 0;
    while level < r.max_level.min(24)
        && r.source_um_per_px * (1usize << (level + 1)) as f64 <= r.needed_um_per_px
    {
        level += 1;
    }
    let scale = 1usize << level;
    let mut p = CropPlan {
        w: r.w.div_ceil(scale),
        h: r.h.div_ceil(scale),
        request: r,
        level,
        scale,
        patch: [0; 4],
    };
    let img = p.image();
    let u = img.um_per_px;
    let size = img.display_size();
    let rect = p.request.rect_um;
    if rect[2] > size[0] as f64 * u + 1e-8 || rect[3] > size[1] as f64 * u + 1e-8 {
        return Err(invalid("print crop is outside the mosaic"));
    }
    let x0 = (rect[0] / u).round() as usize;
    let y0 = (rect[1] / u).round() as usize;
    let x1 = ((rect[2] / u).round() as usize).min(size[0]).max(x0 + 1);
    let y1 = ((rect[3] / u).round() as usize).min(size[1]).max(y0 + 1);
    if x1
        .saturating_sub(x0)
        .checked_mul(y1.saturating_sub(y0))
        .is_none_or(|n| n > MAX_PIXELS)
    {
        return Err(invalid("print crop exceeds the 4 Mi pixel limit"));
    }
    let inv = crate::project::image_edits::inverse(img.image_transform());
    let corners = [[x0, y0], [x1 - 1, y0], [x1 - 1, y1 - 1], [x0, y1 - 1]].map(|q| {
        crate::project::image_edits::apply(inv, [(q[0] as f64 + 0.5) * u, (q[1] as f64 + 0.5) * u])
    });
    let b = crate::project::image_edits::bounds(&corners);
    let bx = (b[0] / u).floor().max(0.0) as usize;
    let by = (b[1] / u).floor().max(0.0) as usize;
    let ex = ((b[2] / u).floor().max(0.0) as usize + 1).min(p.w);
    let ey = ((b[3] / u).floor().max(0.0) as usize + 1).min(p.h);
    p.patch = [
        bx.min(p.w),
        by.min(p.h),
        ex.saturating_sub(bx),
        ey.saturating_sub(by),
    ];
    if p.patch[2]
        .checked_mul(p.patch[3])
        .is_none_or(|n| n > MAX_PIXELS)
    {
        return Err(invalid("print tile patch exceeds the 4 Mi pixel limit"));
    }
    Ok(p)
}
pub fn pixels(p: &CropPlan, patch: &[u8]) -> Result<Vec<u8>> {
    // Recompute instead of trusting geometry arriving over the host boundary.
    let checked = plan(p.request.clone())?;
    if serde_json::to_vec(p).unwrap() != serde_json::to_vec(&checked).unwrap()
        || patch.len() != p.patch[2] * p.patch[3]
    {
        return Err(invalid("invalid print tile patch"));
    }
    let img = p.image();
    let [x, y, w, _] = p.patch;
    // Missing pixels must fail, never silently paint a white hole. Cell permits
    // the sampler's Fn contract without sharing state across raster threads.
    let absent = std::cell::Cell::new(false);
    let (cw, ch, px, _) = sheets::band_pixels_with(
        &img,
        p.request.rect_um,
        &[],
        &Default::default(),
        &|point, bg| {
            img.sample_mount_with(point, bg, |sx, sy| {
                if sx < x || sy < y || sx >= x + w || sy >= y + p.patch[3] {
                    absent.set(true);
                    return bg;
                }
                patch[(sy - y) * w + sx - x]
            })
        },
    );
    if absent.get() {
        return Err(invalid("print tile patch does not cover the crop"));
    }
    Ok(crate::project::session::with_header(cw, ch, &px))
}
/// Only this screen path accepts tile pixels. Export never calls this function.
pub fn pictures(
    w: usize,
    h: usize,
    px: &[u8],
    rect: [f64; 4],
    grains: &[crate::segment::Grain],
) -> Result<Vec<u8>> {
    // The provider samples large legal bands in bounded patches, then stitches
    // their exact pixels. The patch limit is not a limit on the final PNG.
    if w.checked_mul(h) != Some(px.len()) || w == 0 || h == 0 {
        return Err(invalid("invalid print crop pixels"));
    }
    let image = crate::image::encode_png_display_gray(w, h, px);
    let frame = sheets::preview_background(&image, rect, grains);
    let mut bytes = (image.len() as u32).to_le_bytes().to_vec();
    bytes.extend(image);
    bytes.extend(frame);
    Ok(bytes)
}
