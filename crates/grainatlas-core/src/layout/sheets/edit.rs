//! Ordered, pixel-free strip edits. Keys survive placement; split siblings retain a
//! parent snapshot for exact joins. Child counters increase within their parent's
//! area/hash family, in edit order, and are never reused during one replay.
use super::*;
use std::collections::{BTreeSet, BTreeMap};
#[path = "editor.rs"]
mod editor;
#[path = "arrange_pages.rs"]
mod arrange_pages;
pub use editor::{GrainDestination, LockTarget, StripAnchor, UnplacedGrain, UnplacedReason};
#[path = "editor_sections.rs"]
mod sections;
pub(super) use sections::{draw_section_references, page_notice};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum StripEdit {
    /// An absent origin chooses the first free place on the zero-based sheet.
    Move { strip: StripKey, sheet: usize, #[serde(default)] origin_mm: Option<[f64; 2]> },
    AddSheet { at: usize },
    RemoveSheet { sheet: usize, #[serde(default, skip_serializing_if = "std::ops::Not::not")] move_content: bool },
    MoveSheet { from: usize, to: usize },
    Crop { band: StripKey, mosaic_rect_um: [f64; 4] },
    Split { band: StripKey, axis: Axis, at_um: f64 },
    Join { band_a: StripKey, band_b: StripKey },
    Separate { strip: StripKey },
    Label { strip: StripKey, text: String },
    Hide { strip: StripKey },
    Show { strip: StripKey },
    Repack {},
    Arrange {},
    Transform { pieces: Vec<arrange::PiecePlacement> },
    AutoArrange { strips: Vec<StripKey> },
    /// Explicit per-edit opt-in; older apps retain the recipe as unsupported.
    TransformPage { pieces: Vec<arrange::PiecePlacement> },
    AutoArrangePage { strips: Vec<StripKey> },
    MoveGrains { area: String, grains: Vec<uuid::Uuid>, to: GrainDestination },
    Place { strip: StripKey, sheet: usize, row: usize, index: usize },
    OrderSamples { samples: Vec<String> },
    ScaleSample { sample: String, um_per_mm: Option<f64> },
    ScaleSection { strips: Vec<StripKey>, um_per_mm: Option<f64> },
    UnplaceGrains { area: String, grains: Vec<uuid::Uuid> },
    Lock { target: LockTarget, locked: bool },
    Rerun {},
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Axis { X, Y }
/// Resolved scale when the edits were made; zero means unknown in older edit lists.
#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct PrintEdits { #[serde(default = "legacy_version", deserialize_with = "print_version")] pub version: u32, pub params: SheetParams, #[serde(default)] pub um_per_mm: f64, pub edits: Vec<StripEdit>, #[serde(default)] pub anchors: Vec<StripAnchor>, #[serde(default)] pub base_plan: Option<Box<SheetPlan>> }
fn legacy_version() -> u32 { 1 }

fn print_version<'de,D:serde::Deserializer<'de>>(d:D)->Result<u32,D::Error> {
    let v=u32::deserialize(d)?;
    if (1..=3).contains(&v) {Ok(v)} else {Err(serde::de::Error::custom("unsupported print arrangement version"))}
}
impl Serialize for PrintEdits {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        let version = if self.edits.iter().any(editor::is_new) { 3 } else { self.version };
        let mut map = serializer.serialize_map(None)?;
        if version != 1 { map.serialize_entry("version", &version)?; }
        map.serialize_entry("params", &self.params)?;
        map.serialize_entry("um_per_mm", &self.um_per_mm)?;
        map.serialize_entry("edits", &self.edits)?;
        if !self.anchors.is_empty() { map.serialize_entry("anchors", &self.anchors)?; }
        if let Some(base) = &self.base_plan { map.serialize_entry("base_plan", base)?; }
        map.end()
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct DroppedEdit { pub index: usize, pub reason: String }
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProblemKind { Overlap, OutsideBody, GrainCut, PrintedTwice }
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Problem { pub kind: ProblemKind, pub strips: Vec<StripKey>, pub message: String }
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct LeftOff { #[serde(flatten)] pub grain: StrayGrain, pub reason: String }
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct LeftOffSummary { pub cropped: usize, pub hidden: usize }
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct EditSummary {
    pub moves: usize, pub crops: usize, pub splits: usize, pub joins: usize,
    pub separations: usize, pub label_changes: usize, pub hidden_strips: usize,
    pub sheets_added: usize, pub sheets_removed: usize, pub sheets_reordered: usize, pub repacks: usize,
    #[serde(default, skip_serializing_if = "is_zero")] pub grain_moves: usize,
    #[serde(default, skip_serializing_if = "is_zero")] pub placements: usize,
    #[serde(default, skip_serializing_if = "is_zero")] pub locks: usize,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct EditedPlan {
    pub plan: SheetPlan, pub applied: usize, pub dropped: Vec<DroppedEdit>,
    pub problems: Vec<Problem>, pub left_off: Vec<LeftOff>, pub summary: EditSummary,
}

/// One source of block geometry for rendering, packing, snapping and validation.
/// A shared-label lines strip reserves its divider to the left without moving pixels.
pub fn strip_block(s: &SheetStrip) -> SheetBlock {
    if s.transform.is_some() {
        let size = arrange::size(s);
        return SheetBlock { sheet:s.sheet+1,rect_mm:[s.origin_mm[0],s.origin_mm[1],s.origin_mm[0]+size[0],s.origin_mm[1]+size[1]] };
    }
    SheetBlock { sheet: s.sheet + 1, rect_mm: [s.origin_mm[0] - if s.labelled { 0.0 } else { PIECE_GAP_MM / 2.0 }, s.origin_mm[1], s.origin_mm[0] + s.size_mm[0], s.origin_mm[1] + s.size_mm[1]] }
}
pub(super) fn note_height(s: &SheetStrip) -> f64 {
    if s.neighbours.is_empty() { 0.0 } else { NOTE_MM }
}
pub(super) fn measure(s: &mut SheetStrip, k: f64) {
    let mut width: f64 = 0.0;
    let mut height: f64 = 0.0;
    for b in &s.bands {
        let end = b.offset_mm + (b.mosaic_rect_um[2] - b.mosaic_rect_um[0]) / k;
        width = width.max(end);
        height = height.max((b.mosaic_rect_um[3] - b.mosaic_rect_um[1]) / k);
    }
    if let Some(top) = s.image_top_mm {
        // Automatic frames and image offsets are independent paper geometry.
        // Editing must not insert the legacy label/reference rows.
        s.size_mm = [s.size_mm[0].max(width), top + height + note_height(s)];
        return;
    }
    s.size_mm = [width, LABEL_MM + height + note_height(s)];
    block_extent(s, k);
}
pub(super) fn block_extent(s: &mut SheetStrip, k: f64) {
    if s.labelled { s.size_mm[0] = s.size_mm[0].max(20.0).max(text_w(&s.sample, super::SAMPLE_PT, true) + 6.6 + text_w(&s.label, 2.5, false)); }
    for (i, b) in s.bands.iter().enumerate() {
        if let Some(gap) = b.gap_after_um {
            let mark = text_w("//", 2.4, false).max(text_w(&format!("{:.1} mm", gap / 1000.0), 1.7, false));
            s.size_mm[0] = s.size_mm[0].max(b.offset_mm + (b.mosaic_rect_um[2] - b.mosaic_rect_um[0]) / k + PIECE_GAP_MM / 2.0 + if i + 1 == s.bands.len() && s.shares_gap_with.is_some() { 0.0 } else { mark / 2.0 });
        }
    }
}
fn clear_shared_gaps(plan: &mut SheetPlan, keys: &BTreeSet<StripKey>) {
    for s in &mut plan.strips {
        if s.shares_gap_with.as_ref().is_some_and(|next| keys.contains(&s.key) || keys.contains(next)) {
            s.shares_gap_with = None; measure(s, plan.sample_scales.get(&s.sample).map_or(plan.um_per_mm, |a|a.um_per_mm));
        }
    }
}
fn relabel(s: &mut SheetStrip, k: f64) { s.shares_gap_with = None; s.labelled = true; measure(s, k); }
fn reflow(s: &mut SheetStrip, k: f64) {
    let mut x = 0.0;
    for b in &mut s.bands { b.offset_mm = x; x += (b.mosaic_rect_um[2] - b.mosaic_rect_um[0]) / k + PIECE_GAP_MM; }
    measure(s, k);
}
fn body(plan: &SheetPlan, i: usize) -> SheetBody {
    if plan.params.template.is_some() {let samples=plan.strips.iter().filter(|s|s.sheet==i&&!s.hidden).map(|s|&s.sample).collect::<BTreeSet<_>>().len();return items::body(&plan.params,plan.paper_mm,i,samples);}
    let m = plan.params.margin_mm;
    let header = plan.cut_stats.header_mm[usize::from(i > 0)];
    SheetBody { sheet: i + 1, header_mm: header, body_rect_mm: [m, m + header + 1.0, plan.paper_mm[0] - m, plan.paper_mm[1] - m - FOOTER_MM] }
}
fn bodies(plan: &mut SheetPlan, n: usize) {
    plan.sheet_bodies = (0..n).map(|i| body(plan, i)).collect();
    if !plan.sheet_keys.is_empty() {while plan.sheet_keys.len()<n {let key=items::new_page_key(plan);plan.sheet_keys.push(key);}plan.sheet_keys.truncate(n);}
}
fn locate(plan: &SheetPlan, key: &StripKey) -> Result<(usize, usize), String> {
    plan.strips.iter().enumerate().find_map(|(i, s)| s.bands.iter().position(|b| &b.key == key).map(|j| (i, j))).ok_or_else(missing)
}
fn strip(plan: &SheetPlan, key: &StripKey) -> Result<usize, String> { plan.strips.iter().position(|s| &s.key == key).ok_or_else(missing) }
fn missing() -> String { "strip no longer exists (grains or context changed)".into() }
fn piece<'g>(b: &SheetBand, gs: &'g [Grain]) -> Piece<'g> {
    Piece { grains: b.grains.iter().filter_map(|id| gs.iter().find(|g| g.id == *id)).collect(), x: b.offset_mm, rect: b.mosaic_rect_um, core: b.core_um, cuts: b.cuts.clone(), cut_sources: b.cut_sources.clone(), gap_after_um: b.gap_after_um }
}
fn clipped(a: [f64; 4], b: [f64; 4]) -> Option<[f64; 4]> {
    let r = [a[0].max(b[0]), a[1].max(b[1]), a[2].min(b[2]), a[3].min(b[3])];
    (r[0] < r[2] && r[1] < r[3]).then_some(r)
}
fn crosses(rect: [f64; 4], box_um: [f64; 4]) -> bool { intersects(rect, box_um) && !contains(rect, box_um) }

#[derive(Clone)]
struct SplitRecord { strip_key: StripKey, children: [StripKey; 2], parent: SheetBand, size: [f64; 2], offsets: Vec<(StripKey, f64)> }
#[derive(Clone)]
struct State {
    arrange_local: bool,
    hand_placed: BTreeSet<StripKey>,
    baseline: std::sync::Arc<SheetPlan>, replaying: bool, scales: BTreeMap<String, f64>, order: Vec<String>, modern: bool,
    touched: BTreeSet<StripKey>, edited: BTreeSet<StripKey>,
    original: BTreeMap<StripKey, Vec<[f64; 4]>>, splits: Vec<SplitRecord>,
    // Preserve the automatic plan's resolved samples, including area aliases.
    samples: BTreeMap<(String, uuid::Uuid), String>,
    counters: BTreeMap<(String, String), u32>, reasons: BTreeMap<(String, uuid::Uuid), String>,
}
impl State {
    fn same_sample(&self, area: &str, id: uuid::Uuid, sample: &str) -> bool {
        self.samples.get(&(area.to_string(), id)).is_some_and(|s| s == sample)
    }
    fn touch(&mut self, s: &SheetStrip) { self.touched.insert(s.key.clone()); self.touched.extend(s.bands.iter().map(|b| b.key.clone())); }
    fn child(&mut self, key: &StripKey) -> Result<StripKey, String> {
        let n = self.counters.entry((key.area.clone(), key.grains_hash.clone())).or_insert(key.split);
        *n = n.checked_add(1).ok_or("split key limit reached")?;
        Ok(StripKey { split: *n, ..key.clone() })
    }
}

/// Apply only to a freshly made automatic plan. Every refused edit leaves it unchanged.
pub fn apply_edits(plan: &SheetPlan, edits: &[StripEdit], areas: &[SheetArea], grains: &BTreeMap<String, Vec<Grain>>) -> EditedPlan {
    apply_with_anchors(plan, edits, &[], areas, grains, false, false)
}
fn apply_with_anchors(plan: &SheetPlan, edits: &[StripEdit], anchors: &[StripAnchor], areas: &[SheetArea], grains: &BTreeMap<String, Vec<Grain>>, modern: bool, replaying: bool) -> EditedPlan {
    apply_with_anchors_cached(plan,edits,anchors,areas,grains,modern,replaying,None)
}
/// Replay snapshots share the print cache's existing 64 MiB budget. Keep recent
/// states and sparse recovery points; failed/branched lookups never consume them.
pub const REPLAY_BUDGET: usize = 32 * 1024 * 1024;
pub struct ReplayCache {
    pub(crate) source: std::sync::Arc<str>,
    pub(crate) skip_audit: bool,
    checkpoints: std::collections::VecDeque<Checkpoint>,
    bytes: usize,
    budget: usize,
}
impl Default for ReplayCache {
    fn default()->Self {Self {source:Default::default(),skip_audit:false,checkpoints:Default::default(),bytes:0,budget:4*1024*1024}}
}
#[derive(Clone)]
struct Checkpoint {edits:Vec<StripEdit>,anchors:Vec<StripAnchor>,plan:SheetPlan,state:State,summary:EditSummary,applied:usize,dropped:Vec<DroppedEdit>,bytes:usize}
impl ReplayCache {
    pub(crate) fn use_print_budget(&mut self) {self.budget=REPLAY_BUDGET;}
    pub fn reset(&mut self) {self.checkpoints.clear();self.bytes=0;}
    pub fn retained_bytes(&self)->usize {self.bytes}
    fn retain(&mut self, mut checkpoint:Checkpoint) {
        checkpoint.bytes=checkpoint_bytes(&checkpoint);
        if checkpoint.bytes>self.budget {return;}
        // Replacing a prefix must also replace its diagnostics and exact state.
        if let Some(i)=self.checkpoints.iter().position(|c| c.edits==checkpoint.edits && c.anchors==checkpoint.anchors && c.state.baseline==checkpoint.state.baseline) {
            self.bytes-=self.checkpoints.remove(i).unwrap().bytes;
        }
        while self.bytes+checkpoint.bytes>self.budget || self.checkpoints.len()>=8 {
            self.bytes-=self.checkpoints.pop_front().unwrap().bytes;
        }
        self.bytes+=checkpoint.bytes;self.checkpoints.push_back(checkpoint);
    }
}
fn checkpoint_bytes(c:&Checkpoint)->usize {
    let _timing=crate::layout::print_work::Span::new(1);
    // Conservative allocation allowance for strings, trees and all owned plan
    // snapshots. Charge the shared baseline in each checkpoint as an upper bound.
    // Count actual variable-size edits/anchors, rather than a per-edit guess.
    crate::layout::print_work::plan_encode();
    let plan=serde_json::to_vec(&c.plan).map_or(usize::MAX/16,|v|v.len());
    crate::layout::print_work::plan_encode();
    let base=serde_json::to_vec(c.state.baseline.as_ref()).map_or(usize::MAX/16,|v|v.len());
    let edits=c.edits.iter().map(edit_bytes).sum::<usize>()
        +c.anchors.iter().map(|a| 256+a.key.area.len()+a.key.grains_hash.len()+a.grains.capacity()*32).sum::<usize>()
        +c.dropped.iter().map(|d|128+d.reason.len()).sum::<usize>();
    (plan+base+edits)*3+state_bytes(&c.state)
}
fn key_bytes(k:&StripKey)->usize {128+k.area.capacity()+k.grains_hash.capacity()}
fn band_bytes(b:&SheetBand)->usize {
    512+key_bytes(&b.key)+b.item_id.as_ref().map_or(0,String::capacity)+b.grains.capacity()*32
        +b.cuts.capacity()*32+b.cut_sources.iter().map(|s|64+s.capacity()).sum::<usize>()
        +b.repeated_um.as_ref().map_or(0,|v|v.capacity()*32)
}
fn state_bytes(s:&State)->usize {
    s.samples.iter().map(|((area,_),sample)|256+area.capacity()+sample.capacity()).sum::<usize>()
        +s.original.iter().map(|(k,v)|key_bytes(k)+128+v.capacity()*32).sum::<usize>()
        +s.touched.iter().chain(s.edited.iter()).chain(s.hand_placed.iter()).map(key_bytes).sum::<usize>()
        +s.splits.iter().map(|r|512+key_bytes(&r.strip_key)+r.children.iter().map(key_bytes).sum::<usize>()
            +band_bytes(&r.parent)+r.offsets.iter().map(|(k,_)|key_bytes(k)+32).sum::<usize>()).sum::<usize>()
        +s.scales.keys().chain(s.order.iter()).map(|v|128+v.capacity()).sum::<usize>()
        +s.counters.keys().map(|(a,b)|256+a.capacity()+b.capacity()).sum::<usize>()
        +s.reasons.iter().map(|((a,_),v)|256+a.capacity()+v.capacity()).sum::<usize>()
}
fn edit_bytes(e:&StripEdit)->usize {
    1024+match e {
        StripEdit::Label{strip,text}=>key_bytes(strip)+text.capacity(),
        StripEdit::Move{strip,..}|StripEdit::Separate{strip}|StripEdit::Hide{strip}|StripEdit::Show{strip}|StripEdit::Place{strip,..}=>key_bytes(strip),
        StripEdit::Crop{band,..}|StripEdit::Split{band,..}=>key_bytes(band),
        StripEdit::Join{band_a,band_b}=>key_bytes(band_a)+key_bytes(band_b),
        StripEdit::Transform{pieces}|StripEdit::TransformPage{pieces}=>pieces.iter().map(|p|256+key_bytes(&p.strip)).sum(),
        StripEdit::AutoArrange{strips}|StripEdit::AutoArrangePage{strips}|StripEdit::ScaleSection{strips,..}|StripEdit::Lock{target:LockTarget::Strips{strips},..}=>strips.iter().map(key_bytes).sum(),
        StripEdit::OrderSamples{samples}=>samples.iter().map(|s|128+s.capacity()).sum(),
        StripEdit::MoveGrains{area,grains,to}=>area.capacity()+grains.capacity()*32+match to {GrainDestination::Strip{strip}=>key_bytes(strip),_=>0},
        StripEdit::UnplaceGrains{area,grains}=>area.capacity()+grains.capacity()*32,
        StripEdit::ScaleSample{sample,..}=>sample.capacity(),
        _=>0,
    }
}
pub fn apply_edits_cached(plan:&SheetPlan,edits:&[StripEdit],areas:&[SheetArea],grains:&BTreeMap<String,Vec<Grain>>,cache:&mut ReplayCache)->EditedPlan {
    apply_with_anchors_cached(plan,edits,&[],areas,grains,false,false,Some(cache))
}
#[allow(clippy::too_many_arguments)]
fn apply_with_anchors_cached(plan:&SheetPlan,edits:&[StripEdit],anchors:&[StripAnchor],areas:&[SheetArea],grains:&BTreeMap<String,Vec<Grain>>,modern:bool,replaying:bool,mut cache:Option<&mut ReplayCache>)->EditedPlan {
    let _timing=crate::layout::print_work::Span::new(0);
    if edits.is_empty() && cache.as_ref().is_some_and(|c|c.skip_audit) {
        return EditedPlan{plan:plan.clone(),applied:0,dropped:Vec::new(),problems:Vec::new(),left_off:plan.left_off.clone(),summary:EditSummary::default()};
    }
    let modern=modern || !plan.edited_sheets.is_empty() || !plan.unplaced.is_empty() || edits.iter().any(editor::is_new);
    if let Some(cache)=&mut cache {
        cache.checkpoints.retain(|c| c.state.baseline.as_ref()==plan && c.anchors==anchors
            && c.state.replaying==replaying && c.state.modern==modern
            && (edits.starts_with(&c.edits) || c.edits.starts_with(edits)));
        cache.bytes=cache.checkpoints.iter().map(|c|c.bytes).sum();
    }
    let resumed=cache.as_ref().and_then(|c|c.checkpoints.iter().filter(|c|
        c.state.baseline.as_ref()==plan && c.anchors==anchors && c.state.replaying==replaying && c.state.modern==modern && edits.starts_with(&c.edits))
        .max_by_key(|c|c.edits.len()).cloned());
    let (mut plan,mut state,mut summary,mut applied,mut dropped,start)=if let Some(c)=resumed {
        crate::layout::print_work::replay(c.edits.len(),0);
        (c.plan,c.state,c.summary,c.applied,c.dropped,c.edits.len())
    } else {
    let plan = plan.clone();
    let mut state = State { arrange_local: false, hand_placed: BTreeSet::new(), baseline: std::sync::Arc::new(plan.clone()), replaying, scales: BTreeMap::new(), order: Vec::new(), modern: modern || !plan.edited_sheets.is_empty() || !plan.unplaced.is_empty() || edits.iter().any(editor::is_new), touched: BTreeSet::new(), edited: BTreeSet::new(), original: BTreeMap::new(), splits: Vec::new(), samples: BTreeMap::new(), counters: BTreeMap::new(), reasons: BTreeMap::new() };
    for s in &plan.strips {
        let gs: Vec<_> = grains[&s.area].iter().filter(|g| plan.targets[&s.area].contains(&g.id) && !plan.unplaced.iter().any(|u|u.area==s.area && u.grain==g.id)).collect();
        for b in &s.bands {
            for id in &b.grains { state.samples.insert((s.area.clone(), *id), s.sample.clone()); }
            state.original.insert(b.key.clone(), b.repeated_um.clone().unwrap_or_else(|| piece(b, &grains[&s.area]).repeated(&gs, plan.params.pad_um)));
            let count = state.counters.entry((b.key.area.clone(), b.key.grains_hash.clone())).or_default();
            *count = (*count).max(b.key.split);
        }
    }
    editor::seed_samples(&plan, areas, grains, &mut state);
    let summary = EditSummary::default();
    let applied = 0;
    let dropped = Vec::new();
        (plan,state,summary,applied,dropped,0)
    };
    for (index, saved) in edits.iter().enumerate().skip(start) {
        if index>start && (index%32==0 || index+1==edits.len()) {
            if let Some(cache)=&mut cache {
                cache.retain(Checkpoint{edits:edits[..index].to_vec(),anchors:anchors.to_vec(),plan:plan.clone(),state:state.clone(),summary:summary.clone(),applied,dropped:dropped.clone(),bytes:0});
            }
        }
        crate::layout::print_work::replay(0,1);
        let matched;
        let edit = if anchors.is_empty() { saved } else {
            let mut value = serde_json::to_value(saved).expect("edit serializes");
            if let Err(reason) = editor::match_keys(&mut value, &plan, anchors, grains) {
                let local = matches!(saved, StripEdit::TransformPage {..} | StripEdit::AutoArrangePage {..}) && plan.params.planner_version >= 2;
                dropped.push(DroppedEdit {index, reason: if local { arrange_pages::refusal(&plan, saved, reason) } else { reason }}); continue;
            }
            matched = serde_json::from_value(value).expect("matched edit");
            &matched
        };
        // Normalize only the explicitly marked edit, never its historical prefix.
        let normalized;
        let local = matches!(edit, StripEdit::TransformPage {..} | StripEdit::AutoArrangePage {..}) && plan.params.planner_version >= 2;
        let edit = match edit {
            StripEdit::TransformPage {pieces} => { normalized = StripEdit::Transform {pieces:pieces.clone()}; &normalized },
            StripEdit::AutoArrangePage {strips} => { normalized = StripEdit::AutoArrange {strips:strips.clone()}; &normalized },
            _ => edit,
        };
        // The first edit uses compact geometry even for first-free placement and
        // Repack. A refused edit restores the byte-identical automatic Lines plan.
        let automatic = (plan.lines.is_some() || (state.modern && applied == 0)).then(|| plan.clone());
        if let Some(automatic)=automatic.as_ref() && plan.params.planner_version < 2 && !matches!(edit, StripEdit::Lock {..}) {
            plan.cut_stats.header_mm = compact::heights(&plan);
            let count = plan.sheet_bodies.len(); bodies(&mut plan, count);
            for s in &mut plan.strips { if !state.modern || (!s.locked && !plan.locked_sheets.contains(&s.sheet) && !plan.edited_sheets.contains(&s.sheet) && s.transform.is_none()) { measure(s, plan.sample_scales.get(&s.sample).map_or(plan.um_per_mm, |a|a.um_per_mm)); } }
            if state.modern { editor::ensure_headers(&mut plan, automatic); }
        }
        let before = (plan.clone(), state.clone(), summary.clone());
        state.arrange_local = local;
        match editor::prepare_page(&mut plan, edit, &mut summary)
            .and_then(|()| editor::guard(&plan, edit))
            .and_then(|()| apply_one(&mut plan, edit, areas, grains, &mut state, &mut summary))
            .and_then(|()| editor::guard_reserved(&before.0, &plan, edit)) {
            Err(reason) => {
                (plan, state, summary) = before;
                if let Some(original) = automatic { plan = original; }
                dropped.push(DroppedEdit { index, reason: if local { arrange_pages::refusal(&plan, edit, reason) } else { reason } });
            },
            Ok(()) => {
                let validated = local.then(|| (plan.strips.clone(), plan.sheet_bodies.clone()));
                arrange_pages::remember_placement(&mut state.hand_placed, &before.0, &plan, edit);
                applied += 1;
                if !local { clear_shared_gaps(&mut plan, &state.touched); }
                plan.lines = None;
                plan.edit_summary = Some(summary.clone());
                let mut changed_pages = editor::affected(&plan, &before.0);
                if local {
                    changed_pages.extend(plan.sheet_bodies.iter().enumerate().filter_map(|(sheet, body)|
                        (before.0.sheet_bodies.get(sheet) != Some(body)).then_some(sheet)));
                }
                reconcile(&mut plan, grains, &mut state);
                if !state.arrange_local {
                    if state.modern {sections::sync(&mut plan);}
                    refresh_notes(&mut plan);
                }
                if state.arrange_local { arrange_pages::restore_other_pages(&mut plan, &before.0, &changed_pages); }
                else { editor::restore_unaffected(&mut plan, &before.0, edit, &changed_pages); }
                plan.cut_stats.header_mm = if before.0.strips.iter().any(|s| s.locked) || !before.0.locked_sheets.is_empty() { before.0.cut_stats.header_mm } else { compact::heights(&plan) };
                if !state.arrange_local { let count = plan.sheet_bodies.len(); bodies(&mut plan, count); }
                if state.modern || state.arrange_local {
                    if !state.arrange_local && !matches!(edit, StripEdit::Move {..} | StripEdit::MoveGrains {to: GrainDestination::Sheet {origin_mm:Some(_),..},..}) { editor::ensure_headers(&mut plan, &before.0); }
                    if !state.arrange_local { editor::finish_geometry(&mut plan, edit, &changed_pages); }
                    if !state.arrange_local && !matches!(edit,StripEdit::Rerun{}|StripEdit::AddSheet{..}|StripEdit::RemoveSheet{..}|StripEdit::MoveSheet{..}) {editor::cascade(&mut plan, &before.0);}
                    editor::mark_pages(&mut plan, &before.0, edit);
                    if plan.edit_base.is_none() { let mut base = state.baseline.as_ref().clone(); base.edit_base = None;
                        let pending:BTreeSet<_>=base.unplaced.iter().filter(|g|g.reason==UnplacedReason::New).map(|g|(g.area.clone(),g.grain)).collect();
                        for (area,ids) in &mut base.targets {ids.retain(|id|!pending.contains(&(area.clone(),*id)));} base.unplaced.retain(|g|g.reason!=UnplacedReason::New); plan.edit_base = Some(Box::new(base)); }
                }
                editor::restore_locked(&mut plan, &before.0, edit);
                let final_geometry = if let Some((strips, bodies)) = validated {
                    arrange_pages::validate(&plan, &before.0).and_then(|()| {
                        if plan.strips == strips && plan.sheet_bodies == bodies { return Ok(()); }
                        let sheet = plan.strips.iter().find(|s| strips.iter().find(|old| old.key == s.key) != Some(s)).map_or(0, |s| s.sheet);
                        Err(format!("Page {} needs different piece geometry. Move the selected piece to another page or Auto-arrange the affected pieces.", sheet + 1))
                    })
                } else { Ok(()) };
                if let Err(reason) = final_geometry {
                    (plan, state, summary) = before;
                    applied -= 1;
                    dropped.push(DroppedEdit { index, reason });
                }
            }
        }
    }
    if let Some(cache)=&mut cache {
        cache.retain(Checkpoint{edits:edits.to_vec(),anchors:anchors.to_vec(),plan:plan.clone(),state:state.clone(),summary:summary.clone(),applied,dropped:dropped.clone(),bytes:0});
    }
    // Validation uses the renderer's exact mapping and shared audit, without pixels.
    let problems=if cache.as_ref().is_some_and(|c|c.skip_audit){Vec::new()}else{render_plan_frames(&plan, areas, grains, &Ownership::default()).problems};
    EditedPlan { left_off: plan.left_off.clone(), plan, applied, dropped, problems, summary }
}

fn apply_one(plan: &mut SheetPlan, edit: &StripEdit, areas: &[SheetArea], grains: &BTreeMap<String, Vec<Grain>>, state: &mut State, summary: &mut EditSummary) -> Result<(), String> {
    let key = match edit {
        StripEdit::Move {strip,..} | StripEdit::Separate {strip} | StripEdit::Label {strip,..}
        | StripEdit::Hide {strip} | StripEdit::Show {strip} => Some(strip),
        StripEdit::Crop {band,..} | StripEdit::Split {band,..} => Some(band),
        StripEdit::Join {band_a,..} => Some(band_a), _ => None,
    };
    let k = key.and_then(|key|plan.strips.iter().find(|s|s.key==*key || s.bands.iter().any(|b|b.key==*key)))
        .map_or(plan.um_per_mm, |s|sample_k(plan,s));
    let n = plan.sheet_bodies.len();
    match edit {
        StripEdit::MoveGrains {..} | StripEdit::Place {..} | StripEdit::OrderSamples {..}
        | StripEdit::ScaleSample {..} | StripEdit::ScaleSection {..} | StripEdit::UnplaceGrains {..} | StripEdit::Lock {..} | StripEdit::Rerun {} => {
            editor::apply(plan, edit, areas, grains, state, summary)?;
        }
        StripEdit::TransformPage {..} | StripEdit::AutoArrangePage {..} => unreachable!("normalized page edit"),
        StripEdit::Arrange {} => {
            // A packed run may contain several image bands separated by a gap.
            // Each becomes its own paper object, retaining continuation context.
            let runs=plan.strips.iter().filter(|s|!s.hidden && s.bands.len()>1).map(|s|s.key.clone()).collect::<Vec<_>>();
            for strip in runs { apply_one(plan,&StripEdit::Separate{strip},areas,grains,state,summary)?; }
            let keys = plan.strips.iter().filter(|s| !s.hidden).map(|s|s.key.clone()).collect::<Vec<_>>();
            auto_arrange(plan,&keys)?;
            summary.repacks += 1;
        }
        StripEdit::AutoArrange { strips } => {
            if state.arrange_local {
                arrange_pages::auto_arrange(plan,strips,state)?;
            } else { auto_arrange(plan,strips)?; }
            summary.repacks += 1;
        }
        StripEdit::Transform { pieces } => {
            if pieces.is_empty() { return Err("select a piece".into()); }
            let mut candidate = plan.clone();
            let mut seen = BTreeSet::new();
            for p in pieces {
                if !seen.insert(p.strip.clone()) || p.sheet>=n || !p.scale.is_finite() || p.scale<=0.0 || !p.rotation_deg.is_finite() || p.origin_mm.iter().any(|v| !v.is_finite()) { return Err("invalid piece transform".into()); }
                let i = strip(&candidate,&p.strip)?;
                let s = &mut candidate.strips[i];
                s.sheet=p.sheet; s.origin_mm=p.origin_mm;
                // A v3 rigid move retains ordinary section geometry. Converting
                // it into an arranged piece would add a reference row and make
                // neighbouring Lines bands overlap before either has moved.
                // Saved v1/v2 transforms keep their original piece semantics.
                if !(state.modern || state.arrange_local) || s.transform.is_some() || p.scale != 1.0 || p.rotation_deg.rem_euclid(360.0) != 0.0 {
                    s.transform=Some(arrange::PieceTransform {scale:p.scale,rotation_deg:p.rotation_deg.rem_euclid(360.0)});
                    s.shares_gap_with=None; s.labelled=true;
                }
            }
            refresh_notes(&mut candidate);
            candidate.cut_stats.header_mm=compact::heights(&candidate); bodies(&mut candidate,n);
            if state.arrange_local {
                let pages: BTreeSet<_> = pieces.iter().map(|p|p.sheet).chain(plan.strips.iter().filter(|s|seen.contains(&s.key)).map(|s|s.sheet)).collect();
                candidate.sheet_bodies = plan.sheet_bodies.clone();
                for s in &mut candidate.strips { if !seen.contains(&s.key) && let Some(old) = plan.strips.iter().find(|old|old.key==s.key) { *s=old.clone(); } }
                clear_shared_gaps(&mut candidate,&seen);
                arrange_pages::references(&mut candidate,plan,&seen,&pages,&state.hand_placed)?;
                arrange_pages::reserve_headers(&mut candidate,plan,&seen,&pages,&state.hand_placed)?;
            } else if candidate.strips.iter().filter(|s|!s.hidden && !seen.contains(&s.key)).any(|s|s.origin_mm[1]<candidate.sheet_bodies[s.sheet].body_rect_mm[1]-1e-7) {
                return Err("Shared scale key needs more header space; move the other pieces down first".into());
            }
            if candidate.strips.iter().filter(|s|seen.contains(&s.key)).any(|s|s.bands.iter().any(|b|arrange::band_transform(s,b,sample_k(&candidate,s)).paper_to_mount.iter().any(|v|!v.is_finite()))) { return Err("invalid piece transform".into()); }
            // Clamp a selection as one rigid group, preserving its relative positions.
            for sheet in pieces.iter().map(|p|p.sheet).collect::<BTreeSet<_>>() {
                let body=candidate.sheet_bodies[sheet].body_rect_mm;
                let blocks:Vec<_>=candidate.strips.iter().filter(|s|s.sheet==sheet && seen.contains(&s.key)).map(|s|strip_block(s).rect_mm).collect();
                let r=[blocks.iter().map(|r|r[0]).fold(f64::INFINITY,f64::min),blocks.iter().map(|r|r[1]).fold(f64::INFINITY,f64::min),blocks.iter().map(|r|r[2]).fold(f64::NEG_INFINITY,f64::max),blocks.iter().map(|r|r[3]).fold(f64::NEG_INFINITY,f64::max)];
                if r[2]-r[0]>body[2]-body[0]+1e-7 || r[3]-r[1]>body[3]-body[1]+1e-7 {
                    if state.arrange_local && plan.sheet_bodies.get(sheet).is_some_and(|old|body[1]>old.body_rect_mm[1]+1e-7) { return Err(arrange_pages::no_room(sheet)); }
                    return Err(if state.arrange_local { arrange_pages::does_not_fit(sheet) } else { "piece group does not fit below the header".into() });
                }
                // The group's new top-left; a clamped edge lands exactly on the body edge.
                let target=[r[0].min(body[2]-(r[2]-r[0])).max(body[0]),r[1].min(body[3]-(r[3]-r[1])).max(body[1])];
                for s in candidate.strips.iter_mut().filter(|s|s.sheet==sheet && seen.contains(&s.key)) { for (d, origin) in s.origin_mm.iter_mut().enumerate() { *origin=(*origin-r[d])+target[d]; } }
            }
            // Refuse the whole group atomically. Bounding boxes intentionally keep
            // clearance around rotated corners and labels as well as their pixels.
            if state.arrange_local { arrange_pages::validate(&candidate,plan)?; }
            else { for a in candidate.strips.iter().filter(|s|seen.contains(&s.key) && !s.hidden) {
                for b in candidate.strips.iter().filter(|s|!s.hidden && s.sheet==a.sheet && s.key!=a.key) {
                    if packed::overlaps(strip_block(a).rect_mm,strip_block(b).rect_mm) { return Err("Pieces overlap; drop refused".into()); }
                }
            } }
            for s in candidate.strips.iter().filter(|s|seen.contains(&s.key)) { state.touch(s); }
            *plan=candidate; summary.moves += pieces.len();
        }
        StripEdit::Move { strip: key, sheet, origin_mm } => {
            let i = strip(plan, key)?;
            if *sheet >= n || origin_mm.is_some_and(|xy| xy.iter().any(|v| !v.is_finite())) { return Err("invalid sheet or origin".into()); }
            // Measure the independent strip and both sides of any broken shared gap
            // before packing. A refused thumbnail drop leaves the plan unchanged.
            let mut moved = plan.clone();
            clear_shared_gaps(&mut moved, &BTreeSet::from([key.clone()]));
            relabel(&mut moved.strips[i], k);
            moved.strips[i].sheet = *sheet;
            if moved.lines.is_some() { for s in &mut moved.strips { measure(s, moved.sample_scales.get(&s.sample).map_or(k, |a|a.um_per_mm)); } }
            refresh_notes(&mut moved);
            let origin = if let Some(xy) = origin_mm { *xy } else {
                let b = moved.sheet_bodies[*sheet].body_rect_mm;
                let taken: Vec<_> = moved.strips.iter().enumerate().filter(|(j, s)| *j != i && !s.hidden && s.sheet == *sheet).map(|(_, s)| SheetBlock { sheet: 1, ..strip_block(s) }).collect();
                let block = packed::pack_rectangles(&[moved.strips[i].size_mm], [b, b], &taken).remove(0);
                if block.sheet != 1 || !contains(b, block.rect_mm) { return Err(format!("no room on sheet {}", sheet + 1)); }
                [block.rect_mm[0], block.rect_mm[1]]
            };
            let s = &mut moved.strips[i]; state.touch(s); s.origin_mm = origin;
            *plan = moved; summary.moves += 1;
        }
        StripEdit::AddSheet { at } => {
            if *at > n { return Err("invalid sheet".into()); }
            for s in &mut plan.strips { if s.sheet >= *at { s.sheet += 1; } }
            for sheet in &mut plan.locked_sheets { if *sheet >= *at { *sheet += 1; } }
            editor::shift_page_metadata(plan, *at, true);
            bodies(plan, n + 1); summary.sheets_added += 1;
        }
        StripEdit::RemoveSheet { sheet, move_content } => {
            if *move_content { return editor::remove_page(plan,*sheet,summary); }
            if *sheet >= n { return Err("invalid sheet".into()); }
            if plan.strips.iter().any(|s| s.sheet == *sheet && !s.hidden) { return Err("sheet is not empty".into()); }
            if n == 1 { return Err("cannot remove the last sheet".into()); }
            for s in &mut plan.strips { if s.sheet > *sheet { s.sheet -= 1; } else if s.sheet == *sheet { s.sheet = (*sheet).min(n - 2); } }
            for locked in &mut plan.locked_sheets { if *locked > *sheet { *locked -= 1; } }
            editor::shift_page_metadata(plan, *sheet, false);
            bodies(plan, n - 1); summary.sheets_removed += 1;
        }
        StripEdit::MoveSheet { from, to } => {
            if *from >= n || *to >= n { return Err("invalid sheet".into()); }
            editor::move_page_metadata(plan,*from,*to);
            for s in &mut plan.strips {
                s.sheet = if s.sheet == *from { *to } else if from < to && s.sheet > *from && s.sheet <= *to { s.sheet - 1 } else if from > to && s.sheet >= *to && s.sheet < *from { s.sheet + 1 } else { s.sheet };
            }
            bodies(plan, n); summary.sheets_reordered += 1;
        }
        StripEdit::Crop { band, mosaic_rect_um } => {
            let (i, j) = locate(plan, band)?;
            let a = areas.iter().find(|a| a.rec.id == band.area).ok_or_else(missing)?;
            let mut rect = *mosaic_rect_um;
            if rect.iter().any(|v| !v.is_finite()) { return Err("invalid crop rectangle".into()); }
            for d in 0..2 { let limit = a.img.display_size()[d] as f64 * a.img.um_per_px; rect[d] = rect[d].clamp(0.0, limit); rect[d + 2] = rect[d + 2].clamp(0.0, limit); }
            if rect[0] >= rect[2] || rect[1] >= rect[3] { return Err("empty crop rectangle".into()); }
            for g in &grains[&band.area] { if !state.replaying && plan.targets[&band.area].contains(&g.id) && crosses(rect, g.bbox_um) { return Err(format!("would cut grain {}", g.number)); } }
            let s = &mut plan.strips[i]; state.touch(s);
            s.bands[j].mosaic_rect_um = rect;
            state.edited.insert(band.clone());
            for id in &s.bands[j].grains { state.reasons.insert((s.area.clone(), *id), "cropped".into()); }
            reflow(s, k); summary.crops += 1;
        }
        StripEdit::Split { band, axis, at_um } => {
            let (i, j) = locate(plan, band)?;
            let a = areas.iter().find(|a| a.rec.id == band.area).ok_or_else(missing)?;
            let d = usize::from(*axis == Axis::Y);
            if !at_um.is_finite() { return Err("invalid split coordinate".into()); }
            let gs: Vec<_> = grains[&band.area].iter().filter(|g| plan.targets[&band.area].contains(&g.id)).collect();
            let b = &plan.strips[i].bands[j];
            for g in &gs { if g.bbox_um[d] < *at_um && *at_um < g.bbox_um[d + 2] && (g.bbox_um[1-d] < b.mosaic_rect_um[3-d] && g.bbox_um[3-d] > b.mosaic_rect_um[1-d]) { return Err(format!("would cut grain {}", g.number)); } }
            let r = crate::segment::filter::reference_size(&gs.iter().map(|g| (*g).clone()).collect::<Vec<_>>());
            let c = if plan.params.context_um > 0.0 { plan.params.context_um } else { (3.0 * r).max(plan.params.gap_break_um) };
            let overlap = if plan.params.overlap_um > 0.0 { plan.params.overlap_um } else { r.max(c / 3.0) };
            let cut = CutContext { r, c, overlap, pad: plan.params.pad_um, min_group: plan.params.min_group, optional_min_group: 1, source: if d == 0 { "width" } else { "height_line" }, max_repeated_fraction: plan.params.max_repeated_fraction, grains: &gs };
            let q = piece(b, &grains[&band.area]);
            let (left, right) = split_at(&q, d, *at_um, &cut, &a.img).ok_or("split outside band core")?;
            if left.grains.is_empty() || right.grains.is_empty() { return Err("split would leave a side with no grain".into()); }
            let parent_id = items::band_id(&plan.strips[i], b);
            let parent = b.clone();
            if state.counters.get(&(band.area.clone(), band.grains_hash.clone())).copied().unwrap_or(band.split) > u32::MAX - 2 { return Err("split key limit reached".into()); }
            let keys = [state.child(band)?, state.child(band)?];
            let children: Vec<_> = [left, right].into_iter().zip(&keys).enumerate().map(|(n, (q, key))| SheetBand { item_id: Some(if n == 0 { parent_id.clone() } else { format!("{parent_id}.part.{}", key.split) }), key: key.clone(), offset_mm: 0.0, grains: q.grains.iter().map(|g| g.id).collect(), mosaic_rect_um: q.rect, core_um: q.core, cuts: q.cuts, cut_sources: q.cut_sources, gap_after_um: None, repeated_um: None }).collect();
            for b in &children {
                let mut original: Vec<_> = state.original[band].iter().filter_map(|r| clipped(*r, b.mosaic_rect_um)).collect();
                original.extend(piece(b, &grains[&band.area]).repeated(&gs, plan.params.pad_um));
                state.original.insert(b.key.clone(), original); state.edited.insert(b.key.clone()); state.touched.insert(b.key.clone());
            }
            let s = &mut plan.strips[i]; state.touch(s);
            state.splits.push(SplitRecord { strip_key: s.key.clone(), children: keys, parent, size: s.size_mm, offsets: s.bands.iter().map(|b| (b.key.clone(), b.offset_mm)).collect() });
            s.bands.splice(j..j+1, children); reflow(s, k); summary.splits += 1;
        }
        StripEdit::Join { band_a, band_b } => {
            let (i, a) = locate(plan, band_a)?; let (ib, b) = locate(plan, band_b)?;
            if plan.strips[i].area != plan.strips[ib].area || plan.strips[i].sample != plan.strips[ib].sample { return Err("bands belong to different areas or samples".into()); }
            let pos = state.splits.iter().position(|r| (r.children[0] == *band_a && r.children[1] == *band_b) || (r.children[1] == *band_a && r.children[0] == *band_b)).ok_or("bands are not direct split siblings")?;
            let record = state.splits.remove(pos);
            let parent_key = record.parent.key.clone();
            let parent_ids: BTreeSet<_> = record.parent.grains.iter().copied().collect();
            if i == ib {
                let s = &mut plan.strips[i]; state.touch(s);
                let lo = a.min(b); let hi = a.max(b);
                s.bands.remove(hi); s.bands[lo] = record.parent;
                for band in &mut s.bands { if let Some((_, x)) = record.offsets.iter().find(|(key, _)| key == &band.key) { band.offset_mm = *x; } }
                s.size_mm = record.size; block_extent(s, k);
            } else {
                // Separated siblings join at the first child's image origin. Other
                // bands and strips keep their places; notes now refer to the parent.
                let (first, fj) = locate(plan, &record.children[0])?;
                let (second, sj) = locate(plan, &record.children[1])?;
                state.touch(&plan.strips[first]); state.touch(&plan.strips[second]);
                let x = plan.strips[first].origin_mm[0] + plan.strips[first].bands[fj].offset_mm;
                let mut parent = record.parent; parent.offset_mm = 0.0;
                plan.strips[first].bands[fj] = parent;
                if plan.strips[first].bands.len() == 1 {
                    plan.strips[first].key = record.strip_key.clone(); plan.strips[first].origin_mm[0] = x;
                }
                plan.strips[second].bands.remove(sj);
                let parent_key = plan.strips[first].key.clone();
                if plan.strips[second].bands.is_empty() { plan.strips.remove(second); }
                for s in &mut plan.strips {
                    for neighbour in &mut s.neighbours { if record.children.contains(neighbour) { *neighbour = parent_key.clone(); } }
                    s.neighbours.retain(|key| key != &s.key); s.neighbours.dedup();
                }
                if let Some(s) = plan.strips.iter_mut().find(|s| s.key == parent_key) { measure(s, k); }
            }
            // Restoring the parent restores its owners, including any temporarily
            // adopted elsewhere while a child was cropped or hidden.
            let (pi, pj) = locate(plan, &parent_key)?;
            for (si, s) in plan.strips.iter_mut().enumerate() {
                if s.area == band_a.area { for (bi, b) in s.bands.iter_mut().enumerate() { if si != pi || bi != pj { b.grains.retain(|id| !parent_ids.contains(id)); } } }
            }
            state.edited.remove(band_a); state.edited.remove(band_b); state.edited.insert(parent_key); state.touch(&plan.strips[pi]); summary.joins += 1;
        }
        StripEdit::Separate { strip: key } => {
            let i = strip(plan, key)?;
            let old = plan.strips[i].clone(); state.touch(&old);
            let keys: Vec<_> = old.bands.iter().map(|b| b.key.clone()).collect();
            let mut pieces = Vec::new();
            for (j, mut b) in old.bands.clone().into_iter().enumerate() {
                let x = old.origin_mm[0] + b.offset_mm; b.offset_mm = 0.0; b.gap_after_um = None;
                let mut s = SheetStrip { key: b.key.clone(), bands: vec![b], origin_mm: [x, old.origin_mm[1]], neighbours: keys.iter().enumerate().filter(|(n, _)| n.abs_diff(j) == 1).map(|(_, k)| k.clone()).collect(), ..old.clone() };
                relabel(&mut s, k); state.touch(&s); pieces.push(s);
            }
            plan.strips.splice(i..i+1, pieces); summary.separations += 1;
        }
        StripEdit::Label { strip: key, text } => {
            let i = strip(plan, key)?; let s = &mut plan.strips[i]; state.touch(s); s.label = text.clone(); relabel(s, k); summary.label_changes += 1;
        }
        StripEdit::Hide { strip: key } | StripEdit::Show { strip: key } => {
            let i = strip(plan, key)?;
            let hide = matches!(edit, StripEdit::Hide { .. });
            state.touch(&plan.strips[i]);
            if hide { for b in &plan.strips[i].bands { for id in &b.grains { state.reasons.insert((key.area.clone(), *id), "hidden".into()); } } }
            else {
                let ids: BTreeSet<_> = plan.strips[i].bands.iter().flat_map(|b| &b.grains).copied().collect();
                for (j, s) in plan.strips.iter_mut().enumerate() { if j != i && s.area == key.area { for b in &mut s.bands { b.grains.retain(|id| !ids.contains(id)); } } }
            }
            plan.strips[i].hidden = hide; summary.hidden_strips += usize::from(hide);
        }
        StripEdit::Repack {} => {
            let pinned = |s: &SheetStrip| state.touched.contains(&s.key) || s.bands.iter().any(|b| state.touched.contains(&b.key));
            let indices: Vec<_> = plan.strips.iter().enumerate().filter(|(_, s)| !s.hidden && !pinned(s)).map(|(i, _)| i).collect();
            clear_shared_gaps(plan, &indices.iter().map(|&i| plan.strips[i].key.clone()).collect());
            let taken: Vec<_> = plan.strips.iter().filter(|s| !s.hidden && pinned(s)).map(strip_block).collect();
            for &i in &indices { let k=sample_k(plan,&plan.strips[i]); relabel(&mut plan.strips[i], k); }
            let sizes: Vec<_> = indices.iter().map(|&i| plan.strips[i].size_mm).collect();
            let placed = packed::pack_rectangles(&sizes, [body(plan, 0).body_rect_mm, body(plan, 1).body_rect_mm], &taken);
            let count = placed.iter().chain(&taken).map(|b| b.sheet).max().unwrap_or(1).max(1);
            for (&i, block) in indices.iter().zip(placed) { plan.strips[i].sheet = block.sheet - 1; plan.strips[i].origin_mm = [block.rect_mm[0], block.rect_mm[1]]; }
            for s in &mut plan.strips { if s.hidden { s.sheet = s.sheet.min(count - 1); } }
            bodies(plan, count); summary.repacks += 1;
        }
    }
    Ok(())
}

fn reconcile(plan: &mut SheetPlan, grains: &BTreeMap<String, Vec<Grain>>, state: &mut State) {
    let unplaced: BTreeSet<_> = plan.unplaced.iter().map(|g|(g.area.clone(),g.grain)).collect();
    let mut owned = BTreeSet::new();
    for s in &mut plan.strips {
        if s.hidden { continue; }
        for b in &mut s.bands {
            b.grains.retain(|id| !unplaced.contains(&(s.area.clone(),*id)) && state.same_sample(&s.area, *id, &s.sample) && grains[&s.area].iter().find(|g| g.id == *id).is_some_and(|g| state.replaying || contains(b.mosaic_rect_um, g.bbox_um)) && owned.insert((s.area.clone(), *id)));
        }
    }
    plan.left_off.clear();
    for (area, ids) in &plan.targets {
        for id in ids {
            if owned.contains(&(area.clone(), *id)) || unplaced.contains(&(area.clone(),*id)) { continue; }
            let Some(g) = grains.get(area).and_then(|gs| gs.iter().find(|g| g.id == *id)) else { continue; };
            if let Some(b) = plan.strips.iter_mut().filter(|s| !s.hidden && !s.locked && !plan.locked_sheets.contains(&s.sheet) && !plan.edited_sheets.contains(&s.sheet) && &s.area == area && state.same_sample(area, *id, &s.sample)).flat_map(|s| &mut s.bands).find(|b| contains(b.mosaic_rect_um, g.bbox_um)) {
                b.grains.push(*id); owned.insert((area.clone(), *id));
            } else {
                plan.left_off.push(LeftOff { grain: StrayGrain { area: area.clone(), id: *id, number: g.number, label: g.label.clone(), eq_diameter_um: g.eq_diameter_um, centroid_um: g.centroid_um, bbox_um: g.bbox_um }, reason: state.reasons.get(&(area.clone(), *id)).cloned().unwrap_or_else(|| "cropped".into()) });
            }
        }
    }
    let cores: Vec<_> = plan.strips.iter().filter(|s| !s.hidden).flat_map(|s| s.bands.iter().map(|b| (s.area.clone(), b.key.clone(), b.core_um))).collect();
    for s in &mut plan.strips {
        for b in &mut s.bands {
            if plan.params.planner_version >= 2 && !state.edited.contains(&b.key) { continue; }
            let base = state.original.get(&b.key).cloned().unwrap_or_default();
            let repeated = if state.edited.contains(&b.key) {
                let mut strips: Vec<_> = base.into_iter().filter_map(|r| clipped(r, b.mosaic_rect_um)).collect();
                for extra in cores.iter().filter(|(a, key, _)| a == &s.area && key != &b.key).filter_map(|(_, _, r)| clipped(*r, b.mosaic_rect_um)) {
                    let before = rect_union_area(&strips); strips.push(extra);
                    if rect_union_area(&strips) <= before + 1e-7 { strips.pop(); }
                }
                strips
            } else { base };
            let gs: Vec<_> = grains[&s.area].iter().filter(|g| plan.targets[&s.area].contains(&g.id) && !plan.unplaced.iter().any(|u|u.area==s.area && u.grain==g.id)).collect();
            b.repeated_um = (piece(b, &grains[&s.area]).repeated(&gs, plan.params.pad_um) != repeated).then_some(repeated);
        }
    }
}

/// Ignore display/header parameters. Report every cutting or placement difference by name.
pub fn replay(plan: &SheetPlan, stored: &PrintEdits, areas: &[SheetArea], grains: &BTreeMap<String, Vec<Grain>>) -> EditedPlan {
    replay_cached(plan,stored,areas,grains,None)
}
pub(super) fn replay_cached(plan:&SheetPlan,stored:&PrintEdits,areas:&[SheetArea],grains:&BTreeMap<String,Vec<Grain>>,cache:Option<&mut ReplayCache>)->EditedPlan {
    if !(1..=3).contains(&stored.version) {
        let mut result = apply_edits(plan,&[],areas,grains);
        result.dropped = stored.edits.iter().enumerate().map(|(index,_)|DroppedEdit {index,reason:"unsupported print arrangement version".into()}).collect();
        return result;
    }
    if stored.version == 3 || stored.edits.iter().any(editor::is_new) {
        return editor::replay(plan, stored, areas, grains,cache);
    }
    let old = serde_json::to_value(&stored.params).expect("parameters serialize");
    let new = serde_json::to_value(&plan.params).expect("parameters serialize");
    let fields = ["paper", "landscape", "margin_mm", "um_per_mm", "target_grain_mm", "pad_um", "gap_break_um", "context_um", "min_group", "min_cluster_grains", "overlap_um", "min_cut_grains", "max_repeated_fraction", "min_grain_um", "max_grain_um", "packing"];
    let changed: Vec<_> = fields.into_iter().filter(|key| old[key] != new[key]).collect();
    let scale_changed = stored.um_per_mm > 0.0 && (stored.um_per_mm - plan.um_per_mm).abs() > 1e-9 * stored.um_per_mm.abs().max(plan.um_per_mm.abs());
    let reason = if scale_changed { Some(format!("parameters changed (scale {} → {} µm/mm)", stored.um_per_mm, plan.um_per_mm)) }
        else if !changed.is_empty() { Some(format!("parameters changed ({})", changed.join(", "))) } else { None };
    if let Some(reason) = reason {
        let mut result = apply_edits(plan, &[], areas, grains);
        result.dropped = stored.edits.iter().enumerate().map(|(index, _)| DroppedEdit { index, reason: reason.clone() }).collect(); result
    } else { apply_edits(plan, &stored.edits, areas, grains) }
}

/// Problems are counted with the audit's image and block granularity, including both
/// when a strip's image and its block violate the same boundary or overlap.
pub(super) fn problems(plan: &SheetPlan, reg: &PrintRegistration, printed: &[Vec<&Grain>], areas: &[SheetArea]) -> Vec<Problem> {
    let mut out = Vec::new();
    let strips: Vec<_> = plan.strips.iter().filter(|s| !s.hidden).collect();
    let mut ordered = strips.clone();
    ordered.sort_by(|a, b| a.sheet.cmp(&b.sheet).then_with(|| if plan.lines.is_some() { std::cmp::Ordering::Equal } else { a.origin_mm[1].total_cmp(&b.origin_mm[1]).then(a.origin_mm[0].total_cmp(&b.origin_mm[0])) }));
    let band_keys: Vec<_> = ordered.iter().flat_map(|s| s.bands.iter().map(|_| s.key.clone())).collect();
    let owner = |b: &BandRecord| reg.bands.iter().position(|a| std::ptr::eq(a, b)).and_then(|i| band_keys.get(i)).cloned();
    let mut push = |kind, keys: Vec<StripKey>, message: &str| out.push(Problem { kind, strips: keys, message: message.into() });
    for (i, a) in reg.bands.iter().enumerate() {
        let keys: Vec<_> = owner(a).into_iter().collect();
        let body = reg.sheet_bodies.iter().find(|s| s.sheet == a.sheet).map_or(reg.body_rect_mm, |s| s.body_rect_mm);
        if !contains(body, a.sheet_rect_mm) || a.sheet_rect_mm.iter().any(|v| !v.is_finite()) { push(ProblemKind::OutsideBody, keys.clone(), "band outside sheet body"); }
        for b in &reg.bands[i+1..] { if a.sheet == b.sheet && packed::overlaps(a.sheet_rect_mm, b.sheet_rect_mm) { push(ProblemKind::Overlap, keys.iter().cloned().chain(owner(b)).collect(), "band images overlap"); } }
    }
    if plan.lines.is_none() {
        for (i, s) in strips.iter().enumerate() {
            let block = strip_block(s);
            let b = reg.sheet_bodies.iter().find(|b| b.sheet == block.sheet).map_or(reg.body_rect_mm, |b| b.body_rect_mm);
            if !contains(b, block.rect_mm) || block.rect_mm.iter().any(|v| !v.is_finite()) { push(ProblemKind::OutsideBody, vec![s.key.clone()], "strip outside sheet body"); }
            if covers_header(reg, &block) { push(ProblemKind::Overlap, vec![s.key.clone()], "strip covers sheet header"); }
            for other in &strips[i+1..] { if s.sheet == other.sheet && packed::overlaps(block.rect_mm, strip_block(other).rect_mm) { push(ProblemKind::Overlap, vec![s.key.clone(), other.key.clone()], "strip blocks overlap"); } }
        }
    }
    if plan.lines.is_some() {
        let blocks = legacy_blocks(reg, areas);
        for (i, a) in blocks.iter().enumerate() { for b in &blocks[i+1..] {
            if a.sheet == b.sheet && packed::overlaps(a.rect_mm, b.rect_mm) {
                let keys = strips.iter().filter(|s| s.sheet + 1 == a.sheet && (packed::overlaps(strip_block(s).rect_mm, a.rect_mm) || packed::overlaps(strip_block(s).rect_mm, b.rect_mm))).map(|s| s.key.clone()).collect();
                push(ProblemKind::Overlap, keys, "strip blocks overlap");
            }
        } }
    }
    for (ai, gs) in printed.iter().enumerate() {
        let mut owner_index:BTreeMap<_,Vec<_>>=BTreeMap::new();
        for band in reg.bands.iter().filter(|b|b.area==areas[ai].rec.id) {for id in band.grains.iter().map(|g|g.id).collect::<BTreeSet<_>>() {owner_index.entry(id).or_default().push(band);}}
        for g in gs {
            let owners=owner_index.get(&g.id).map_or(&[][..],Vec::as_slice);
            let keys: Vec<_> = owners.iter().filter_map(|b| owner(b)).collect();
            if (owners.is_empty() && !reg.unplaced.iter().any(|off| off.grain == g.id && off.area == areas[ai].rec.id) && !reg.left_off.iter().any(|off| off.grain.id == g.id && off.grain.area == areas[ai].rec.id)) || owners.iter().any(|b| !contains(b.mosaic_rect_um, g.bbox_um)) { push(ProblemKind::GrainCut, keys.clone(), "target grain has no whole owner band"); }
            if owners.len() > 1 { push(ProblemKind::PrintedTwice, keys, "target grain owned more than once"); }
        }
    }
    out
}

pub(super) fn covers_header(reg: &PrintRegistration, block: &SheetBlock) -> bool {
    let top = reg.sheet_bodies.iter().find(|b| b.sheet == block.sheet).map_or(reg.body_rect_mm[1], |b| b.body_rect_mm[1]);
    packed::overlaps(block.rect_mm, [0.0, 0.0, reg.paper_mm[0], top - 1.0])
}

/// Snap a block edge to its body or a 2.5 mm gap from another shown block.
/// The tolerance is in paper mm; callers bypass this helper while Alt is held.
pub fn snap_origin(plan: &SheetPlan, key: &StripKey, sheet: usize, origin: [f64; 2], tolerance_mm: f64) -> Option<[f64; 2]> {
    let s = plan.strips.iter().find(|s| &s.key == key)?;
    let mut moved = s.clone(); moved.origin_mm = origin;
    let r = strip_block(&moved).rect_mm;
    let b = plan.sheet_bodies.get(sheet)?.body_rect_mm;
    let mut result = origin;
    for d in 0..2 {
        let mut shifts = vec![b[d] - r[d], b[d+2] - r[d+2]];
        for other in plan.strips.iter().filter(|s| !s.hidden && s.sheet == sheet && &s.key != key) {
            let rect = strip_block(other).rect_mm;
            shifts.extend([rect[d] - 2.5 - r[d+2], rect[d+2] + 2.5 - r[d]]);
        }
        if let Some(shift) = shifts.into_iter().filter(|s| s.abs() <= tolerance_mm).min_by(|a, b| a.abs().total_cmp(&b.abs())) { result[d] += shift; }
    }
    Some(result)
}

pub(super) fn continuation_note(plan: &SheetPlan, strip: &SheetStrip) -> String {
    strip.neighbours.iter().filter_map(|key| plan.strips.iter().find(|s| &s.key == key && !s.hidden)).map(|s| format!("continues on sheet {}", s.sheet + 1)).collect::<Vec<_>>().join(" · ")
}
fn refresh_notes(plan: &mut SheetPlan) {
    let widths: Vec<_> = plan.strips.iter().map(|s| text_w(&continuation_note(plan,s),1.9,false)).collect();
    for (s, width) in plan.strips.iter_mut().zip(widths) {
        if !s.neighbours.is_empty() || s.transform.is_some() || s.section_references {
            let reserved=if s.transform.is_some() {s.size_mm[0]} else {0.0};
            measure(s, plan.sample_scales.get(&s.sample).map_or(plan.um_per_mm, |a|a.um_per_mm)); s.size_mm[0] = s.size_mm[0].max(width).max(reserved);
            if s.image_top_mm.is_none() && (s.transform.is_some() || s.section_references) {arrange::references(s,plan.sample_scales.get(&s.sample).map_or(plan.um_per_mm, |a|a.um_per_mm),&plan.params.spot_sizes_um);}
        }
    }
}

/// Same MaxRects algorithm and ordering as Automatic, with fixed pieces reserved.
fn auto_arrange(plan: &mut SheetPlan, keys: &[StripKey]) -> Result<(),String> {
    let mut next = plan.clone();
    let mut indices = Vec::new();
    for key in keys { let i=strip(&next,key)?; if !next.strips[i].hidden && !indices.contains(&i) { indices.push(i); } }
    for &i in &indices {
        let s=&mut next.strips[i]; s.transform=Some(arrange::PieceTransform::default());
        s.shares_gap_with=None; s.labelled=true;
    }
    clear_shared_gaps(&mut next,&keys.iter().cloned().collect());
    refresh_notes(&mut next);
    // Packing can allocate one new page per piece. Reserve the widest page
    // number now, then keep that width during subsequent moves and resizes.
    let page_limit=next.sheet_bodies.len()+next.strips.len();
    for &i in &indices {
        let s=&mut next.strips[i];
        let note=vec![format!("continues on sheet {page_limit}");s.neighbours.len()].join(" · ");
        s.size_mm[0]=s.size_mm[0].max(text_w(&note,1.9,false));
    }
    next.cut_stats.header_mm=compact::heights(&next);
    let taken:Vec<_>=next.strips.iter().enumerate().filter(|(i,s)|!s.hidden && !indices.contains(i)).map(|(_,s)|strip_block(s)).collect();
    if taken.iter().any(|b|b.rect_mm[1]<body(&next,b.sheet-1).body_rect_mm[1]-1e-7) {return Err("Shared scale key needs more header space; move the other pieces down first".into());}
    let sizes:Vec<_>=indices.iter().map(|&i|next.strips[i].size_mm).collect();
    let placed=packed::pack_rectangles(&sizes,[body(&next,0).body_rect_mm,body(&next,1).body_rect_mm],&taken);
    let count=placed.iter().chain(&taken).map(|b|b.sheet).max().unwrap_or(1).max(1);
    for (&i,b) in indices.iter().zip(placed) { next.strips[i].sheet=b.sheet-1; next.strips[i].origin_mm=[b.rect_mm[0],b.rect_mm[1]]; }
    bodies(&mut next,count);
    for s in &mut next.strips { s.sheet=s.sheet.min(count-1); }
    *plan=next; Ok(())
}

fn is_zero(n: &usize) -> bool { *n == 0 }

/// Sole automatic-planner boundary used by edit replay and rerun.
fn automatic_plan(p: &SheetParams, areas: &[SheetArea], grains: &BTreeMap<String, Vec<Grain>>, ownership: &Ownership, meta: &SheetMeta) -> SheetPlan {
    plan_sheets(p, areas, grains, ownership, meta)
}
