//! Cross-area grain ownership within one mount.
//!
//! In a zigzag package neighbouring areas overlap (100 to 850 um on TM4000 runs, more than a
//! grain row on some mounts), so one grain is detected in several areas. Every detection is
//! mapped mosaic → stage (as [`AreaRecord::stage_of`]) and from the stage into
//! every other area; detections of the same grain are linked. The grain is owned
//! by the area whose operator-drawn rectangle ([`drawn_area_nm`], the smallest one
//! when several hold it) contains it: the tile grid that covers a rectangle is
//! larger than it, so a neighbour's grid can hold a row more completely than the
//! row's own area does. A grain in no drawn rectangle (or without that metadata) is
//! owned by the area where its bounding box lies farthest inside the covered
//! mosaic; a grain cut by an area's edge then always loses to one that is whole.
//! The others are duplicates of the owner's grain.
//!
//! The rectangles need the navigation-frame keys ([`NAVIGATION_KEYS`]) in each area's
//! metadata; projects made before the reader copied them get them from the package
//! metadata when loaded (`Project::from_json`).
//!
//! Areas whose names differ only by a `_N` suffix (`S1` and `S1_2`) are one sample.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::project::AreaRecord;
use crate::segment::Grain;

/// Package navigation-frame keys needed to map operator-drawn rectangles to the stage.
pub const NAVIGATION_KEYS: [&str; 7] = [
    "zag.ImageInfoPixelSize",
    "zag.ImageInfoWidth",
    "zag.ImageDispInfoWidth",
    "zag.ImageInfoTopLeftStagePositionX",
    "zag.ImageInfoTopLeftStagePositionY",
    "zag.ImageInfoBottomRightStagePositionX",
    "zag.ImageInfoBottomRightStagePositionY",
];

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct OwnershipParams {
    /// A grain whose bounding box comes within this distance of the covered mosaic's edge is
    /// cut there (um).
    pub edge_um: f64,
    /// Stage disagreement allowed between areas when linking detections, on top of half the
    /// grain's size (um).
    pub match_um: f64,
    /// Areas named `<sample>_<N>` join the area named `<sample>`.
    pub merge_suffix: bool,
}

impl Default for OwnershipParams {
    fn default() -> Self {
        OwnershipParams { edge_um: 3.0, match_um: 20.0, merge_suffix: true }
    }
}

/// One detection and who owns it.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct GrainOwner {
    pub area_id: String,
    pub grain_id: Uuid,
    /// The area that owns this grain (its own area unless it is a duplicate).
    pub owner_area: String,
    /// The owner's detection of the same grain, when this one is a duplicate.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duplicate_of: Option<Uuid>,
    /// The bounding box touches the covered mosaic's edge.
    pub cut: bool,
    /// Distance from the bounding box to the covered mosaic's edge (um; negative outside).
    pub interior_um: f64,
    /// Stage position of the centroid (nm), when the area has stage positions.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stage_nm: Option<[f64; 2]>,
    /// The grain lies in none of its areas' operator-drawn rectangles, so the owner comes from
    /// the coverage rule alone: worth a look.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub outside_drawn: bool,
}

/// The rectangle the operator drew for an area on the TM4000 navigation image, on the stage
/// ([x0, y0, x1, y1] nm, x0 < x1, y0 < y1). The instrument covers it with whole tiles, so the
/// tile grid is larger and neighbouring grids overlap by grain rows that belong to the
/// neighbour; the drawn rectangle is the sample row the operator meant. `CenterX/Y` and
/// `AreaWidth/Height` are display pixels of the navigation image: its pixel size times
/// `ImageInfoWidth / ImageDispInfoWidth`, counted from its top-left stage corner towards the
/// bottom-right one. `None` without those keys (other instruments, older saved metadata).
pub fn drawn_area_nm(a: &AreaRecord) -> Option<[f64; 4]> {
    let g = |k: &str| a.area_meta.get(&format!("zag.{k}")).and_then(|v| v.trim().parse::<f64>().ok());
    let px = g("ImageInfoPixelSize")? * g("ImageInfoWidth")? / g("ImageDispInfoWidth")?;
    let (tl, br) = ([g("ImageInfoTopLeftStagePositionX")?, g("ImageInfoTopLeftStagePositionY")?], [g("ImageInfoBottomRightStagePositionX")?, g("ImageInfoBottomRightStagePositionY")?]);
    let (cx, cy, w, h) = (g("CenterX")?, g("CenterY")?, g("AreaWidth")?, g("AreaHeight")?);
    if !(px > 0.0 && w > 0.0 && h > 0.0) {
        return None;
    }
    let sx = (br[0] - tl[0]).signum();
    let sy = (br[1] - tl[1]).signum();
    let (x, y) = (tl[0] + sx * cx * px, tl[1] + sy * cy * px);
    let (hw, hh) = (w * px / 2.0, h * px / 2.0);
    Some([x - hw, y - hh, x + hw, y + hh])
}

fn rect_contains(r: &[f64; 4], s: [f64; 2]) -> bool {
    s[0] >= r[0] && s[0] <= r[2] && s[1] >= r[1] && s[1] <= r[3]
}

/// Areas that make up one sample.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct SampleGroup {
    pub sample: String,
    pub areas: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Default)]
pub struct Ownership {
    pub grains: Vec<GrainOwner>,
    pub samples: Vec<SampleGroup>,
}

impl Ownership {
    /// The record of one detection.
    pub fn of(&self, area_id: &str, grain_id: &Uuid) -> Option<&GrainOwner> {
        self.grains.iter().find(|g| g.area_id == area_id && &g.grain_id == grain_id)
    }

    /// True when the detection is its own (not a duplicate). Unknown detections are owned.
    pub fn is_owned(&self, area_id: &str, grain_id: &Uuid) -> bool {
        self.of(area_id, grain_id).is_none_or(|g| g.duplicate_of.is_none())
    }

    /// The owned grains of every area.
    pub fn owned(&self, grains: &BTreeMap<String, Vec<Grain>>) -> BTreeMap<String, Vec<Grain>> {
        grains.iter().map(|(a, gs)| (a.clone(), gs.iter().filter(|g| self.is_owned(a, &g.id)).cloned().collect())).collect()
    }

    /// The sample an area belongs to.
    pub fn sample_of(&self, area_id: &str) -> Option<&str> {
        self.samples.iter().find(|s| s.areas.iter().any(|a| a == area_id)).map(|s| s.sample.as_str())
    }
}

/// `S1_2` → `S1`; names without a numeric `_N` suffix are returned as they are.
pub fn strip_suffix(name: &str) -> &str {
    match name.rsplit_once('_') {
        Some((base, n)) if !base.is_empty() && !n.is_empty() && n.len() <= 2 && n.bytes().all(|b| b.is_ascii_digit()) => base,
        _ => name,
    }
}

fn area_sample(a: &AreaRecord) -> &str {
    if a.sample.is_empty() { &a.name } else { &a.sample }
}

/// Samples of a mount in area order: an area named `<name>_<N>` joins the sample `<name>`
/// when another area of the mount is named `<name>` or `<name>_<M>`.
pub fn sample_groups(areas: &[AreaRecord], merge_suffix: bool) -> Vec<SampleGroup> {
    let names: Vec<&str> = areas.iter().map(area_sample).collect();
    let mut out: Vec<SampleGroup> = Vec::new();
    for (a, &n) in areas.iter().zip(&names) {
        let base = strip_suffix(n);
        let joined = merge_suffix && names.iter().filter(|m| **m == base || strip_suffix(m) == base).count() > 1;
        let key = if joined { base } else { n };
        match out.iter_mut().find(|g| g.sample == key) {
            Some(g) => g.areas.push(a.id.clone()),
            None => out.push(SampleGroup { sample: key.to_string(), areas: vec![a.id.clone()] }),
        }
    }
    out
}

/// One current exact geometry entry, owned by the area and never serialized.
/// Area clones used by print sessions share it; loading a project creates fresh entries.
const GEOMETRY_BYTES:usize=64*1024*1024;
#[derive(Default)]
struct GeometryBudget(std::sync::atomic::AtomicUsize);
impl GeometryBudget {
    fn reserve(self:&Arc<Self>,bytes:usize)->Option<GeometryReservation> {
        self.0.try_update(std::sync::atomic::Ordering::Relaxed,std::sync::atomic::Ordering::Relaxed,|used|used.checked_add(bytes).filter(|&n|n<=GEOMETRY_BYTES)).ok()?;
        Some(GeometryReservation {budget:self.clone(),bytes})
    }
}
struct GeometryReservation {budget:Arc<GeometryBudget>,bytes:usize}
impl Drop for GeometryReservation {
    fn drop(&mut self) {self.budget.0.fetch_sub(self.bytes,std::sync::atomic::Ordering::Relaxed);}
}
struct DistanceField {data:Vec<f32>,_reservation:Option<GeometryReservation>}
type GeometryEntry=Option<(Vec<u64>,Option<Arc<AreaGeometry>>)>;
#[derive(Clone,Default)]
pub struct GeometryCache {
    entry:Arc<Mutex<GeometryEntry>>,
    budget:Arc<GeometryBudget>,
}
/// Allocate a fresh cache budget for one newly constructed/loaded project.
pub(crate) fn project_geometry_budget(areas:&mut [AreaRecord]) {
    let budget=Arc::new(GeometryBudget::default());
    for area in areas {area.geometry_cache=GeometryCache {entry:Default::default(),budget:budget.clone()};}
}
impl std::fmt::Debug for GeometryCache {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { f.write_str("GeometryCache") }
}
impl PartialEq for GeometryCache {
    fn eq(&self, _: &Self) -> bool { true }
}

fn geometry_key(a: &AreaRecord) -> Vec<u64> {
    let mut key = vec![a.pixel_size_nm.to_bits(), a.stage_sign[0].to_bits(), a.stage_sign[1].to_bits()];
    if let Some(pl) = &a.placement {
        key.extend([1, pl.width as u64, pl.height as u64, pl.tiles.len() as u64, a.tiles.len() as u64]);
        for t in &pl.tiles { key.extend([t.pos[0].to_bits(), t.pos[1].to_bits(), t.w as u64, t.h as u64]); }
        for t in &a.tiles {
            match t.stage_nm { Some(p) => key.extend([1, p[0].to_bits(), p[1].to_bits()]), None => key.push(0) }
        }
    } else { key.push(0); }
    key
}

/// Where one area's tiles are, in its mosaic and on the stage, and the covered region as a
/// signed distance field.
pub struct AreaGeometry {
    /// (mosaic centre um, stage centre nm) per tile with a stage position.
    tiles: Vec<([f64; 2], [f64; 2])>,
    sign: [f64; 2],
    /// Distance field cell (um) and size.
    cell: f64,
    gw: usize,
    gh: usize,
    /// Signed distance to the coverage edge (um; positive inside).
    uncovered: OnceLock<Vec<[usize;4]>>,
    reference:[OnceLock<Arc<DistanceField>>;2],
    budget:Arc<GeometryBudget>,
    rectangles: Vec<[usize; 4]>,
}

impl AreaGeometry {
    /// `None` for an area without placement or stage positions.
    pub fn new(a: &AreaRecord) -> Option<Arc<AreaGeometry>> {
        let key = geometry_key(a);
        let mut cached = a.geometry_cache.entry.lock().unwrap();
        if let Some((old, geometry)) = &*cached && old == &key { return geometry.clone(); }
        let geometry = Self::build(a).map(Arc::new);
        *cached = Some((key, geometry.clone()));
        geometry
    }

    fn build(a: &AreaRecord) -> Option<Self> {
        let pl = a.placement.as_ref()?;
        let k = a.um_per_px();
        let tiles: Vec<([f64; 2], [f64; 2])> = pl.tiles.iter().zip(&a.tiles)
            .filter_map(|(t,r)| Some(([(t.pos[0]+t.w as f64/2.0)*k,(t.pos[1]+t.h as f64/2.0)*k],r.stage_nm?))).collect();
        if tiles.is_empty() { return None; }
        let cell = 4.0;
        let (gw,gh) = (((pl.width as f64*k)/cell).ceil() as usize+2,((pl.height as f64*k)/cell).ceil() as usize+2);
        let rectangles = pl.tiles.iter().map(|t| [
            (t.pos[0]*k/cell).ceil().max(0.0) as usize,
            (t.pos[1]*k/cell).ceil().max(0.0) as usize,
            (((t.pos[0]+t.w as f64)*k/cell).floor().max(0.0) as usize).min(gw-2),
            (((t.pos[1]+t.h as f64)*k/cell).floor().max(0.0) as usize).min(gh-2),
        ]).filter(|r| r[0]<r[2] && r[1]<r[3]).collect();
        Some(Self { tiles,sign:a.stage_sign,cell,gw,gh,uncovered:OnceLock::new(),reference:Default::default(),budget:a.geometry_cache.budget.clone(),rectangles })
    }

    fn analytic(&self)->bool {
        // The reference EDT adds absolute squared coordinates in f32. Above
        // this exact-integer range its envelope can round differently from
        // geometric distance. Preserve those historical values, too.
        self.gw.saturating_mul(self.gw).saturating_add(self.gh.saturating_mul(self.gh)) < (1<<24)
    }
    fn reference_field(&self,covered:bool)->Arc<DistanceField> {
        let slot=&self.reference[covered as usize];
        if let Some(field)=slot.get() {return field.clone();}
        let reservation=self.budget.reserve(self.gw*self.gh*std::mem::size_of::<f32>());
        let make=|| {
            let mut cov=vec![false;self.gw*self.gh];
            for &[x0,y0,x1,y1] in &self.rectangles {for y in y0..y1 {cov[(y+1)*self.gw+x0+1..(y+1)*self.gw+x1+1].fill(true);}}
            let mut edges=vec![0,self.gw];
            for r in &self.rectangles {edges.extend([r[0]+1,r[2]+1]);}
            edges.sort_unstable();edges.dedup();
            if !covered {for value in &mut cov {*value = !*value;}}
            crate::segment::morph::distance_rectangles(&cov,self.gw,self.gh,&edges)
        };
        if reservation.is_some() {
            slot.get_or_init(||Arc::new(DistanceField {data:make(),_reservation:reservation})).clone()
        }else {
            // Oversized/many-area projects retain the same output, without
            // exceeding the project raster cache budget. One box reuses this
            // temporary field for all of its perimeter samples.
            Arc::new(DistanceField {data:make(),_reservation:None})
        }
    }

    // Horizontal slabs of the rectangle union's complement. No raster or EDT
    // is needed: distance to a union is the minimum distance to its rectangles.
    fn uncovered(&self) -> &Vec<[usize;4]> {
        self.uncovered.get_or_init(|| {
            let mut ys=vec![0,self.gh];
            for r in &self.rectangles {ys.extend([r[1]+1,r[3]+1]);}
            ys.sort_unstable();ys.dedup();
            let mut out=Vec::new();let mut spans=Vec::new();
            for pair in ys.windows(2) {
                let (y,end)=(pair[0],pair[1]);spans.clear();
                for r in &self.rectangles {if y>r[1] && y<r[3]+1 {spans.push((r[0]+1,r[2]+1));}}
                spans.sort_unstable();let mut x=0;
                for &(start,end) in &spans {
                    if start>x {out.push([x,y,start-1,pair[1]-1]);}
                    x=x.max(end);
                }
                if x<self.gw {out.push([x,y,self.gw-1,end-1]);}
            }
            out
        })
    }

    fn rectangle_distance(p:[i64;4], rectangles:impl Iterator<Item=[usize;4]>) -> f32 {
        let mut squared=1e20f32;
        for [x0,y0,x1,y1] in rectangles {
            let dx=((x0 as i64-p[2]).max(p[0]-x1 as i64).max(0)) as f32;
            let dy=((y0 as i64-p[3]).max(p[1]-y1 as i64).max(0)) as f32;
            squared=squared.min(dx*dx+dy*dy);
        }
        squared.sqrt()
    }

    /// Stage position (nm) of a mosaic point (um), through the nearest tile.
    pub fn to_stage(&self, p: [f64; 2]) -> [f64; 2] {
        let (m, s) = self.tiles.iter().min_by(|a, b| d2(a.0, p).total_cmp(&d2(b.0, p))).expect("tiles");
        [s[0] + self.sign[0] * (p[0] - m[0]) * 1000.0, s[1] + self.sign[1] * (p[1] - m[1]) * 1000.0]
    }

    /// Mosaic position (um) of a stage point (nm), through the nearest tile.
    pub fn to_mosaic(&self, s: [f64; 2]) -> [f64; 2] {
        let (m, st) = self.tiles.iter().min_by(|a, b| d2(a.1, s).total_cmp(&d2(b.1, s))).expect("tiles");
        [m[0] + (s[0] - st[0]) / (1000.0 * self.sign[0]), m[1] + (s[1] - st[1]) / (1000.0 * self.sign[1])]
    }

    #[cfg(test)]
    fn sdf_at(&self,x:f64,y:f64)->f64 {self.sdf_at_with(x,y,&mut [None,None])}
    fn sdf_at_with(&self, x: f64, y: f64, fields:&mut [Option<Arc<DistanceField>>;2]) -> f64 {
        let gx = (x / self.cell).floor() as i64 + 1;
        let gy = (y / self.cell).floor() as i64 + 1;
        if gx < 0 || gy < 0 || gx >= self.gw as i64 || gy >= self.gh as i64 {
            let dx = (-x).max(x - (self.gw - 2) as f64 * self.cell).max(0.0);
            let dy = (-y).max(y - (self.gh - 2) as f64 * self.cell).max(0.0);
            return -dx.hypot(dy) - self.cell;
        }
        let covered=self.rectangles.iter().any(|&[x0,y0,x1,y1]|gx>x0 as i64 && gx<=x1 as i64 && gy>y0 as i64 && gy<=y1 as i64);
        let p=[gx,gy,gx,gy];
        let distance=if !self.analytic() {fields[covered as usize].get_or_insert_with(||self.reference_field(covered)).data[gy as usize*self.gw+gx as usize]}
            else if covered {Self::rectangle_distance(p,self.uncovered().iter().copied())}
            else {Self::rectangle_distance(p,self.rectangles.iter().map(|&[x0,y0,x1,y1]|[x0+1,y0+1,x1,y1]))};
        (if covered {(distance-0.5)*self.cell as f32}else{-(distance-0.5)*self.cell as f32}) as f64
    }

    /// Distance from a box (um) to the covered region's edge: the smallest signed distance
    /// along its outline (negative when part of it is outside).
    pub fn interior(&self, b: [f64; 4]) -> f64 {
        let extent=(b[2]-b[0]).max(b[3]-b[1]);
        let steps=((extent/self.cell).ceil() as usize).max(1);
        let grid=[(b[0]/self.cell).floor() as i64+1,(b[1]/self.cell).floor() as i64+1,(b[2]/self.cell).floor() as i64+1,(b[3]/self.cell).floor() as i64+1];
        // The original perimeter has steps <= one cell. For a wholly covered
        // box it visits every integer along all four sides. The nearest empty
        // rectangle therefore has exactly the same distance to that perimeter
        // as to its integer bounding box. Crossing a gap keeps the sample path.
        if self.analytic() && (steps==1 || extent/(steps as f64)<self.cell*(1.-1e-12)) && grid[0]>=0 && grid[1]>=0 && grid[2]<self.gw as i64 && grid[3]<self.gh as i64 && grid[0]<=grid[2] && grid[1]<=grid[3]
            && !self.uncovered().iter().any(|&[x0,y0,x1,y1]|grid[0]<=x1 as i64 && grid[2]>=x0 as i64 && grid[1]<=y1 as i64 && grid[3]>=y0 as i64) {
            return ((Self::rectangle_distance(grid,self.uncovered().iter().copied())-0.5)*self.cell as f32) as f64;
        }
        let n = (((b[2] - b[0]).max(b[3] - b[1]) / self.cell).ceil() as usize).max(1);
        let mut fields=[None,None];
        let mut m = f64::INFINITY;
        for i in 0..=n {
            let t = i as f64 / n as f64;
            let (x, y) = (b[0] + t * (b[2] - b[0]), b[1] + t * (b[3] - b[1]));
            for (px, py) in [(x, b[1]), (x, b[3]), (b[0], y), (b[2], y)] {
                m = m.min(self.sdf_at_with(px, py,&mut fields));
            }
        }
        m
    }
}

fn d2(a: [f64; 2], b: [f64; 2]) -> f64 {
    (a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2)
}

fn find(p: &mut [usize], mut a: usize) -> usize {
    while p[a] != a {
        p[a] = p[p[a]];
        a = p[a];
    }
    a
}

/// Assigns every detection of `grains` (per area id) an owner area.
pub fn assign(areas: &[AreaRecord], grains: &BTreeMap<String, Vec<Grain>>, p: &OwnershipParams) -> Ownership {
    let samples = sample_groups(areas, p.merge_suffix);
    let geo: Vec<Option<Arc<AreaGeometry>>> = areas.iter().map(AreaGeometry::new).collect();
    // Every detection: (area index, grain), with its stage position, interior and cut flag.
    struct Det<'a> {
        area: usize,
        g: &'a Grain,
        stage: Option<[f64; 2]>,
        interior: f64,
        cut: bool,
    }
    let mut dets: Vec<Det> = Vec::new();
    for (ai, a) in areas.iter().enumerate() {
        for g in grains.get(&a.id).map_or(&[][..], |v| v.as_slice()).iter().filter(|g| g.is_grain()) {
            let (stage, interior) = match &geo[ai] {
                Some(ge) => (Some(ge.to_stage(g.centroid_um)), ge.interior(g.bbox_um)),
                None => (None, f64::INFINITY),
            };
            dets.push(Det { area: ai, g, stage, interior, cut: interior < p.edge_um });
        }
    }
    // Link detections of the same grain in different areas.
    let mut parent: Vec<usize> = (0..dets.len()).collect();
    let mut by_area: Vec<Vec<usize>> = vec![Vec::new(); areas.len()];
    for (i, d) in dets.iter().enumerate() {
        by_area[d.area].push(i);
    }
    for i in 0..dets.len() {
        let Some(s) = dets[i].stage else { continue };
        for (bi, gb) in geo.iter().enumerate() {
            let Some(gb) = gb else { continue };
            if bi == dets[i].area {
                continue;
            }
            let m = gb.to_mosaic(s);
            let r = dets[i].g.eq_diameter_um / 2.0;
            if gb.interior([m[0] - r, m[1] - r, m[0] + r, m[1] + r]) < -r {
                continue; // not in that area
            }
            // Same grain: centres close on the stage, or this detection's centre inside the
            // other area's outline. The second catches a piece of a grain (a CL-dark half, or a
            // grain cut by this mosaic's edge) that the other area found whole: its centre is
            // too far from the whole grain's centre, and printing it unlinked put the grain on
            // paper twice, under two samples (Grenville_XL_80X, HH3 and HH5).
            let best = by_area[bi]
                .iter()
                .map(|&j| (j, d2(dets[j].g.centroid_um, m).sqrt()))
                .filter(|&(j, d)| {
                    d < 0.5 * dets[i].g.eq_diameter_um.max(dets[j].g.eq_diameter_um) + p.match_um
                        || crate::segment::shape::inside(&dets[j].g.polygon_um, m[0], m[1])
                })
                .min_by(|a, b| a.1.total_cmp(&b.1));
            if let Some((j, _)) = best {
                let (ra, rb) = (find(&mut parent, i), find(&mut parent, j));
                if ra != rb {
                    parent[ra.max(rb)] = ra.min(rb);
                }
            }
        }
    }
    let score = |d: &Det| d.interior - if d.cut { 1e6 } else { 0.0 };
    let mut clusters: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for i in 0..dets.len() {
        let r = find(&mut parent, i);
        clusters.entry(r).or_default().push(i);
    }
    let drawn: Vec<Option<[f64; 4]>> = areas.iter().map(drawn_area_nm).collect();
    let mut out: Vec<Option<GrainOwner>> = vec![None; dets.len()];
    for members in clusters.values() {
        // The operator's drawn rectangles decide first: the grain belongs to the area whose
        // rectangle holds its centre. Where rectangles nest or overlap (HH11 drawn inside HH5 on
        // the Grenville 50X mount), the smallest one is the narrower, deliberate selection.
        let stages: Vec<[f64; 2]> = members.iter().filter_map(|&i| dets[i].stage).collect();
        let centre = (!stages.is_empty()).then(|| {
            let n = stages.len() as f64;
            [stages.iter().map(|s| s[0]).sum::<f64>() / n, stages.iter().map(|s| s[1]).sum::<f64>() / n]
        });
        let rect_area = |r: &[f64; 4]| (r[2] - r[0]) * (r[3] - r[1]);
        // A detection cut by its mosaic edge never owns a grain another area has whole.
        let whole = members.iter().any(|&i| !dets[i].cut);
        let by_drawn = centre.and_then(|c| {
            members
                .iter()
                .filter(|&&i| !(whole && dets[i].cut))
                .filter_map(|&i| drawn[dets[i].area].filter(|r| rect_contains(r, c)).map(|r| (dets[i].area, rect_area(&r))))
                .min_by(|a, b| a.1.total_cmp(&b.1).then(a.0.cmp(&b.0)))
                .map(|(area, _)| area)
        });
        let outside_drawn = by_drawn.is_none() && members.iter().any(|&i| drawn[dets[i].area].is_some());
        // Otherwise (and within the chosen area): the detection farthest inside its covered
        // mosaic; ties to the earlier area, then the earlier grain.
        let best = *members
            .iter()
            .filter(|&&i| by_drawn.is_none_or(|a| dets[i].area == a))
            .max_by(|&&a, &&b| score(&dets[a]).total_cmp(&score(&dets[b])).then(b.cmp(&a)))
            .expect("member");
        let owner_area = dets[best].area;
        for &i in members {
            let d = &dets[i];
            let duplicate_of = if d.area == owner_area {
                None
            } else {
                // The owner area's detection nearest on the stage.
                members
                    .iter()
                    .filter(|&&j| dets[j].area == owner_area)
                    .min_by(|&&a, &&b| {
                        let da = d.stage.zip(dets[a].stage).map_or(f64::INFINITY, |(x, y)| d2(x, y));
                        let db = d.stage.zip(dets[b].stage).map_or(f64::INFINITY, |(x, y)| d2(x, y));
                        da.total_cmp(&db)
                    })
                    .map(|&j| dets[j].g.id)
            };
            out[i] = Some(GrainOwner {
                area_id: areas[d.area].id.clone(),
                grain_id: d.g.id,
                owner_area: areas[owner_area].id.clone(),
                duplicate_of,
                cut: d.cut,
                interior_um: if d.interior.is_finite() { (d.interior * 10.0).round() / 10.0 } else { 0.0 },
                stage_nm: d.stage.map(|s| [s[0].round(), s[1].round()]),
                outside_drawn,
            });
        }
    }
    Ownership { grains: out.into_iter().flatten().collect(), samples }
}

#[cfg(test)]
mod geometry_tests {
    use super::*;
    use crate::mosaic::{Placement, TilePlacement};
    use crate::project::TileRef;

    fn record() -> AreaRecord {
        serde_json::from_value(serde_json::json!({
            "uuid":"10000000-0000-4000-8000-000000000001", "id":"invented", "name":"Invented",
            "pixel_size_nm":1000., "stage_sign":[1.,-1.], "tiles":[], "placement":null,
            "photometric":null,"mosaic":null
        })).unwrap()
    }
    fn tile(a: &mut AreaRecord, pos: [f64;2], w:usize, h:usize, stage:Option<[f64;2]>) {
        let pl=a.placement.get_or_insert_with(|| Placement { tiles:vec![],pairs:vec![],width:100,height:80,rms_residual:0.,max_residual:0. });
        pl.tiles.push(TilePlacement {index:pl.tiles.len(),failed:false,prior:pos,pos,x:0,y:0,w,h,drift:[0.;2]});
        a.tiles.push(TileRef {file:String::new(),sha256:String::new(),pos_um:pos,stage_nm:stage,pixel_size_nm:1000.,w,h});
    }
    // Independent original construction, deliberately retaining both full EDTs.
    fn original(a:&AreaRecord) -> Option<(Vec<bool>,Vec<f32>,usize,usize)> {
        let pl=a.placement.as_ref()?;
        if !pl.tiles.iter().zip(&a.tiles).any(|(_,r)|r.stage_nm.is_some()) {return None;}
        let k=a.um_per_px();let cell=4.;
        let (gw,gh)=((pl.width as f64*k/cell).ceil() as usize+2,(pl.height as f64*k/cell).ceil() as usize+2);
        let mut cov=vec![false;gw*gh];
        for t in &pl.tiles {
            let (x0,y0)=(t.pos[0]*k/cell,t.pos[1]*k/cell);
            let (x1,y1)=((t.pos[0]+t.w as f64)*k/cell,(t.pos[1]+t.h as f64)*k/cell);
            for y in y0.ceil().max(0.) as usize..(y1.floor().max(0.) as usize).min(gh-2) {
                for x in x0.ceil().max(0.) as usize..(x1.floor().max(0.) as usize).min(gw-2) {cov[(y+1)*gw+x+1]=true;}
            }
        }
        let inside=crate::segment::morph::distance(&cov,gw,gh);
        let outside=crate::segment::morph::distance(&cov.iter().map(|c|!c).collect::<Vec<_>>(),gw,gh);
        let sdf=cov.iter().enumerate().map(|(i,&c)|if c {(inside[i]-0.5)*4.}else{-(outside[i]-0.5)*4.}).collect();
        Some((cov,sdf,gw,gh))
    }
    #[test]
    fn rectangles_match_original_every_cell_and_box_bit_for_bit() {
        let mut seed=17u64;
        let mut rand=||{seed=seed.wrapping_mul(6364136223846793005).wrapping_add(1);(seed>>32) as usize};
        for case in 0..400 {
            let mut a=record();a.pixel_size_nm=[500.,1000.,1240.,1654.,4000.][case%5];
            a.stage_sign=[if case&1==0 {-1.}else{1.},if case&2==0 {-1.}else{1.}];
            for t in 0..case%13+1 {
                let pos=[(rand()%160) as f64-30.25,(rand()%120) as f64-20.75];
                tile(&mut a,pos,rand()%90,rand()%70,if case%17==0 {None}else{Some([t as f64*10000.,-300.])});
            }
            let got=AreaGeometry::new(&a);let expected=original(&a);
            assert_eq!(got.is_some(),expected.is_some());
            if let (Some(got),Some((_,sdf,gw,gh)))=(got,expected) {
                assert!(got.uncovered.get().is_none(),"stage-only construction must stay lazy");
                for y in 0..gh {for x in 0..gw {
                    assert_eq!(got.sdf_at((x as f64-1.)*4.,(y as f64-1.)*4.).to_bits(),(sdf[y*gw+x] as f64).to_bits(),"case {case} cell {x},{y}");
                }}
                let mut boxes=vec![[0f64,0.,20.,30.],[-40.,-30.,600.,200.],[15.1,30.8,18.,35.]];
                for _ in 0..25 {let x=(rand()%80) as f64+0.13;let y=(rand()%60) as f64+0.47;boxes.push([x,y,x+(rand()%40) as f64,y+(rand()%40) as f64]);}
                for b in boxes {
                    let n=(((b[2]-b[0]).max(b[3]-b[1])/4.).ceil() as usize).max(1);
                    let mut want=f64::INFINITY;
                    for i in 0..=n {let t=i as f64/n as f64;let (x,y)=(b[0]+t*(b[2]-b[0]),b[1]+t*(b[3]-b[1]));
                        for (px,py) in [(x,b[1]),(x,b[3]),(b[0],y),(b[2],y)] {
                            let gx=(px/4.).floor() as i64+1;let gy=(py/4.).floor() as i64+1;
                            let value=if gx<0||gy<0||gx>=gw as i64||gy>=gh as i64 {let dx=(-px).max(px-(gw-2) as f64*4.).max(0.);let dy=(-py).max(py-(gh-2) as f64*4.).max(0.);-dx.hypot(dy)-4.}else{sdf[gy as usize*gw+gx as usize] as f64};want=want.min(value);
                        }
                    }
                    assert_eq!(got.interior(b).to_bits(),want.to_bits());
                }
            }
        }
        // Long rows and columns exercise f32 envelope boundaries at mount scale.
        for (w,h) in [(14000,35),(18000,35),(35,18000),(3300,2100),(13484,2029)] {
            let mut a=record();tile(&mut a,[0.17,0.31],w-8,h-7,Some([0.,0.]));
            tile(&mut a,[13.,20.],w/2,h/2,Some([100.,200.]));
            if w==13484 {a.pixel_size_nm=1240.;}
            let pl=a.placement.as_mut().unwrap();pl.width=w;pl.height=h;
            let (_,sdf,gw,gh)=original(&a).unwrap();let got=AreaGeometry::new(&a).unwrap();
            for y in 0..gh {for x in 0..gw {assert_eq!(got.sdf_at((x as f64-1.)*4.,(y as f64-1.)*4.).to_bits(),(sdf[y*gw+x] as f64).to_bits());}}
        }
        for case in 0..24 {
            let (w,h)=if case%2==0 {(18000,60)}else{(60,18000)};
            let mut a=record();
            for _ in 0..1+rand()%20 {
                tile(&mut a,[(rand()%(w+20)) as f64-10.31,(rand()%(h+20)) as f64-10.17],rand()%(w/2+1),rand()%(h/2+1),Some([0.,0.]));
            }
            let pl=a.placement.as_mut().unwrap();pl.width=w;pl.height=h;
            let (_,sdf,gw,gh)=original(&a).unwrap();let got=AreaGeometry::new(&a).unwrap();
            for y in 0..gh {for x in 0..gw {assert_eq!(got.sdf_at((x as f64-1.)*4.,(y as f64-1.)*4.).to_bits(),(sdf[y*gw+x] as f64).to_bits(),"wide random {case}, {x},{y}");}}
        }
    }
    #[test]
    fn cache_is_exact_bounded_unserialized_and_project_local() {
        let mut a=record();tile(&mut a,[0.,0.],80,70,Some([100.,200.]));
        let original_json=serde_json::to_string(&a).unwrap();
        let first=AreaGeometry::new(&a).unwrap();
        assert!(Arc::ptr_eq(&first,&AreaGeometry::new(&a.clone()).unwrap()));
        first.interior([10.,10.,30.,30.]);
        assert_eq!(original_json,serde_json::to_string(&a).unwrap());
        let independent:AreaRecord=serde_json::from_str(&original_json).unwrap();
        assert!(!Arc::ptr_eq(&first,&AreaGeometry::new(&independent).unwrap()));
        let mut previous=first;
        for change in 0..12 {
            match change {
                0=>a.pixel_size_nm+=1.,1=>a.stage_sign[0] = -1.,2=>a.tiles[0].stage_nm.as_mut().unwrap()[0]+=1.,
                3=>a.tiles[0].stage_nm.as_mut().unwrap()[1]+=1.,4=>a.placement.as_mut().unwrap().width+=1,
                5=>a.placement.as_mut().unwrap().height+=1,6=>a.placement.as_mut().unwrap().tiles[0].pos[0]+=0.01,
                7=>a.placement.as_mut().unwrap().tiles[0].pos[1]+=0.01,8=>a.placement.as_mut().unwrap().tiles[0].w+=1,
                9=>a.placement.as_mut().unwrap().tiles[0].h+=1,10=>a.stage_sign[1]=1.,_=>tile(&mut a,[50.,2.],20,30,None),
            }
            let next=AreaGeometry::new(&a).unwrap();assert!(!Arc::ptr_eq(&previous,&next));
            let weak=Arc::downgrade(&previous);drop(previous);assert!(weak.upgrade().is_none(),"old entry retained");previous=next;
        }
        let weak=Arc::downgrade(&previous);drop(previous);drop(a);assert!(weak.upgrade().is_none());
        assert!(AreaGeometry::new(&record()).is_none());
    }

    #[test]
    fn wide_fields_are_lazy_and_share_a_released_project_budget() {
        let mut a=record();tile(&mut a,[0.,0.],18000,80,Some([0.,0.]));
        a.placement.as_mut().unwrap().width=18000;
        let mut areas=vec![a.clone(),a];project_geometry_budget(&mut areas);
        assert!(Arc::ptr_eq(&areas[0].geometry_cache.budget,&areas[1].geometry_cache.budget));
        let geo=AreaGeometry::new(&areas[0]).unwrap();assert!(!geo.analytic());
        geo.to_stage([10.,10.]);
        assert!(geo.reference.iter().all(|f|f.get().is_none()),"stage mappings must not construct either field");
        geo.interior([100.,20.,110.,30.]);
        assert!(geo.reference[1].get().is_some());assert!(geo.reference[0].get().is_none(),"unused outside transform");
        let budget=areas[0].geometry_cache.budget.clone();
        let used=budget.0.load(std::sync::atomic::Ordering::Relaxed);
        assert_eq!(used,geo.gw*geo.gh*4);
        let rest=budget.reserve(GEOMETRY_BYTES-used).unwrap();assert!(budget.reserve(1).is_none());
        drop(rest);drop(geo);drop(areas);assert_eq!(budget.0.load(std::sync::atomic::Ordering::Relaxed),0);
        let reservation=budget.reserve(GEOMETRY_BYTES).unwrap();drop(reservation);
    }
}
