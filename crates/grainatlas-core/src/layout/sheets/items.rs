//! Pixel-free page design, live fields, measured display list and scientific guards.
//! All drawing consumes this display list; items never mutate registered data.
use super::item_fonts as fonts;
use super::*;
use crate::layout::fmt_num;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "lowercase")]
pub enum TemplateId {
    #[default]
    Strip,
    Header,
    Side,
    Corner,
    Bottom,
}
impl TemplateId {
    pub fn from_header(header: &str) -> Self {
        if header == "full" {
            Self::Header
        } else {
            Self::Strip
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct TemplateInfo {
    pub id: TemplateId,
    pub name: String,
}
pub fn templates() -> Vec<TemplateInfo> {
    [
        (TemplateId::Strip, "Slim strip"),
        (TemplateId::Header, "Tightened header"),
        (TemplateId::Side, "Side panel"),
        (TemplateId::Corner, "Corner block"),
        (TemplateId::Bottom, "Details at the bottom"),
    ]
    .into_iter()
    .map(|(id, name)| TemplateInfo {
        id,
        name: name.into(),
    })
    .collect()
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum TextRun {
    Text { text: String },
    Field { field: FieldName },
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FieldName {
    Title,
    Sheet,
    Sheets,
    Sample,
    Grains,
    Area,
    Scale,
    Magnification,
    Median,
    Imaged,
    Printed,
    Details,
    Instrument,
    Detector,
    Beam,
    Scan,
    Tiles,
    Tone,
    Package,
    Total,
    Registration,
    Source,
}
impl FieldName {
    fn dependent(self) -> bool {
        matches!(
            self,
            Self::Sheet
                | Self::Sample
                | Self::Grains
                | Self::Area
                | Self::Scale
                | Self::Magnification
                | Self::Median
                | Self::Details
        )
    }
}
/// Live tokens removed by typing, including one of several identical tokens.
fn replaced_fields(before: &[TextRun], after: &[TextRun]) -> Vec<FieldName> {
    before
        .iter()
        .filter_map(|run| {
            let TextRun::Field { field } = run else {
                return None;
            };
            let count = |runs: &[TextRun]| {
                runs.iter()
                    .filter(|r| matches!(r, TextRun::Field { field: f } if f == field))
                    .count()
            };
            (count(after) < count(before)).then_some(*field)
        })
        .collect()
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct TextStyle {
    pub font: String,
    pub size_mm: f64,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub color: String,
    pub align: String,
    pub line_height: f64,
}
impl Default for TextStyle {
    fn default() -> Self {
        Self {
            font: "plex-sans".into(),
            size_mm: 2.5,
            bold: false,
            italic: false,
            underline: false,
            color: "#181818".into(),
            align: "left".into(),
            line_height: 1.25,
        }
    }
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ItemKind {
    Text,
    Spotkey,
    Map,
    Line,
    Rect,
    Marks,
    Scalebar,
    Spotdot,
    Grainlabel,
    Group,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct TextLine {
    pub text: String,
    pub x: f64,
    pub baseline: f64,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct PageItem {
    #[serde(skip)]
    context_sample: Option<String>,
    #[serde(skip)]
    context_area: Option<String>,
    pub id: String,
    pub kind: ItemKind,
    pub sheet: usize,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runs: Option<Vec<TextRun>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolved: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lines: Vec<TextLine>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<TextStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    pub z: i32,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hidden: bool,
    pub edited: bool,
    pub sheet_dependent: bool,
    pub true_scale: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub overlaps: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bar_um: Option<f64>,
}
impl PageItem {
    fn new(id: impl Into<String>, kind: ItemKind, sheet: usize, r: [f64; 4]) -> Self {
        Self {
            context_sample: None,
            context_area: None,
            id: id.into(),
            kind,
            sheet,
            x: r[0],
            y: r[1],
            w: r[2],
            h: r[3],
            rotation: None,
            runs: None,
            resolved: None,
            lines: vec![],
            style: None,
            group: None,
            z: if kind == ItemKind::Group { 0 } else { 10 },
            hidden: false,
            edited: false,
            sheet_dependent: false,
            true_scale: false,
            overlaps: vec![],
            stroke: None,
            fill: None,
            bar_um: None,
        }
    }
    fn rect(&self) -> [f64; 4] {
        let r = self.rotation.unwrap_or(0.0).to_radians();
        let (sn, cs) = r.sin_cos();
        let pts = [[0.0, 0.0], [self.w, 0.0], [0.0, self.h], [self.w, self.h]]
            .map(|[x, y]| [self.x + x * cs - y * sn, self.y + x * sn + y * cs]);
        [
            pts.iter().map(|p| p[0]).fold(f64::INFINITY, f64::min),
            pts.iter().map(|p| p[1]).fold(f64::INFINITY, f64::min),
            pts.iter().map(|p| p[0]).fold(f64::NEG_INFINITY, f64::max),
            pts.iter().map(|p| p[1]).fold(f64::NEG_INFINITY, f64::max),
        ]
    }
}
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(default, deny_unknown_fields)]
pub struct Geometry {
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub w: Option<f64>,
    pub h: Option<f64>,
    pub rotation: Option<f64>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct ItemOverride {
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub w: Option<f64>,
    pub h: Option<f64>,
    pub rotation: Option<f64>,
    pub runs: Option<Vec<TextRun>>,
    pub style: Option<Value>,
    pub z: Option<i32>,
    pub hidden: Option<bool>,
    pub stroke: Option<String>,
    pub fill: Option<String>,
    pub bar_um: Option<f64>,
    pub group: Option<String>,
    pub positions: BTreeMap<TemplateId, Geometry>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct AddedItem {
    pub id: String,
    pub kind: ItemKind,
    pub scope: String,
    #[serde(flatten)]
    pub properties: ItemOverride,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ZonePosition {
    pub rect_mm: [f64; 4],
}
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Zone {
    #[serde(default)]
    pub positions: BTreeMap<TemplateId, ZonePosition>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct PrintItems {
    pub version: u32,
    pub template: TemplateId,
    pub all: BTreeMap<String, ItemOverride>,
    pub sheets: BTreeMap<String, BTreeMap<String, ItemOverride>>,
    pub added: Vec<AddedItem>,
    pub zone: Option<Zone>,
    pub fit_grains_around_items: bool,
}
impl Default for PrintItems {
    fn default() -> Self {
        Self {
            version: 1,
            template: TemplateId::Strip,
            all: BTreeMap::new(),
            sheets: BTreeMap::new(),
            added: vec![],
            zone: None,
            fit_grains_around_items: false,
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ItemPage {
    pub sheet: usize,
    pub key: String,
    pub items: Vec<PageItem>,
    pub svg: String,
    pub warnings: Vec<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ItemArea {
    pub id: String,
    pub uuid: String,
    pub name: String,
    pub sample: String,
    pub size_um: [f64; 2],
    /// Signed SEM stage box, independent of the image-edit transform.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stage_rect_um: Option<[f64; 4]>,
    #[serde(default = "identity_matrix")]
    pub mount_to_display: [f64; 6],
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ItemGrain {
    pub id: uuid::Uuid,
    pub number: u32,
    pub label: Option<String>,
    pub bbox_um: [f64; 4],
}
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct ItemContext {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub spot_pages: Vec<SpotPage>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub spots_left_off: Vec<String>,
    pub areas: Vec<ItemArea>,
    pub grains: BTreeMap<String, Vec<ItemGrain>>,
}
fn identity_matrix() -> [f64; 6] {
    [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
}
pub fn context(areas: &[SheetArea], grains: &BTreeMap<String, Vec<Grain>>) -> ItemContext {
    ItemContext {
        spot_pages: Vec::new(),
        spots_left_off: Vec::new(),
        areas: areas
            .iter()
            .map(|a| ItemArea {
                id: a.rec.id.clone(),
                uuid: a.rec.uuid.to_string(),
                name: a.rec.name.clone(),
                sample: a.img.sample.into(),
                mount_to_display: a.img.image_transform(),
                stage_rect_um: stage_box(a.rec),
                size_um: [
                    a.img.display_size()[0] as f64 * a.img.um_per_px,
                    a.img.display_size()[1] as f64 * a.img.um_per_px,
                ],
            })
            .collect(),
        grains: grains
            .iter()
            .map(|(id, gs)| {
                (
                    id.clone(),
                    gs.iter()
                        .map(|g| ItemGrain {
                            id: g.id,
                            number: g.number,
                            label: g.label.clone(),
                            bbox_um: g.bbox_um,
                        })
                        .collect(),
                )
            })
            .collect(),
    }
}
pub fn enabled(plan: &SheetPlan) -> bool {
    plan.params.planner_version >= 3 && plan.params.template.is_some()
}
pub fn parse(raw: Option<&Value>) -> Result<PrintItems, String> {
    let Some(raw) = raw else {
        return Ok(PrintItems::default());
    };
    if raw.get("version").and_then(Value::as_u64) != Some(1) {
        return Err(format!(
            "Unknown print_items version {}; preserved unchanged",
            raw.get("version").unwrap_or(&Value::Null)
        ));
    }
    serde_json::from_value(raw.clone()).map_err(|e| format!("Invalid print_items: {e}"))
}
fn spot_rows(p: &SheetParams, k: f64, width: f64, size: f64) -> Vec<Vec<(f64, f64)>> {
    styled_spot_rows(
        p,
        k,
        width,
        &TextStyle {
            size_mm: size,
            ..TextStyle::default()
        },
    )
}
fn styled_spot_rows(
    p: &SheetParams,
    k: f64,
    width: f64,
    style: &TextStyle,
) -> Vec<Vec<(f64, f64)>> {
    let mut rows: Vec<Vec<(f64, f64)>> = vec![vec![]];
    let mut x = 0.0;
    for um in key_spots(&p.spot_sizes_um, k).0 {
        let cell = (um / k)
            .max(fonts::measure(
                &fmt_num(um),
                &style.font,
                style.size_mm,
                style.bold,
                style.italic,
            ))
            .max(5.0)
            + 3.0;
        if x + cell > width && !rows.last().unwrap().is_empty() {
            rows.push(vec![]);
            x = 0.0;
        }
        rows.last_mut().unwrap().push((um, cell));
        x += cell;
    }
    rows
}
fn key_height(p: &SheetParams, width: f64, k: f64) -> f64 {
    3.5 + spot_rows(p, k, width, 2.5)
        .iter()
        .map(|row| row.iter().map(|(d, _)| d / k).fold(0.0, f64::max) + 4.125)
        .sum::<f64>()
}
fn reserved_key(p: &SheetParams, width: f64) -> f64 {
    key_height(p, width, p.item_scale_um_per_mm.unwrap_or(8.0)).max(13.0)
}
fn corner_height(p: &SheetParams) -> f64 {
    92.0 + reserved_key(p, 86.0)
}
fn bottom_height(p: &SheetParams, narrow: bool) -> f64 {
    if narrow {
        44.0_f64.max(28.0 + reserved_key(p, 72.0))
    } else {
        25.0_f64.max(2.0 + reserved_key(p, 71.0))
    }
}
/// Body envelope and excluded detail boxes. The row query, not the envelope,
/// decides each band's usable width in the corner template.
pub fn body(p: &SheetParams, page: [f64; 2], sheet: usize, samples: usize) -> SheetBody {
    let m = p.margin_mm;
    let w = page[0] - 2.0 * m;
    let n = samples.max(1) as f64;
    let template = p.template.unwrap_or_default();
    let narrow = w < 330.0;
    let top = match template {
        TemplateId::Strip => {
            (if narrow {
                56.0_f64.max(30.0 + reserved_key(p, 72.0))
            } else {
                21.0_f64.max(reserved_key(p, 100.0))
                    + if p.item_details_empty == Some(true) {
                        0.0
                    } else {
                        5.0
                    }
            }) + 5.0 * (n - 1.0)
        }
        TemplateId::Header => {
            (if narrow {
                58.0_f64.max(36.0 + reserved_key(p, 72.0))
            } else {
                43.0_f64.max(26.0 + reserved_key(p, (w * 0.22).max(10.0)))
                    - if n == 1.0 && p.item_details_empty == Some(true) {
                        5.0
                    } else {
                        0.0
                    }
            }) + 5.0 * (n - 1.0)
        }
        TemplateId::Side => 0.0,
        TemplateId::Corner | TemplateId::Bottom => 8.0 + 5.0 * (n - 1.0),
    };
    let bottom = if template == TemplateId::Bottom {
        bottom_height(p, narrow)
    } else {
        0.0
    };
    let left = if template == TemplateId::Side {
        58.0
    } else {
        0.0
    };
    let mut r = [
        m + left,
        m + top + 1.0,
        page[0] - m,
        page[1] - m - FOOTER_MM - bottom,
    ];
    if let Ok(items) = parse(p.print_items.as_ref())
        && let Some(z) = items.zone.and_then(|z| z.positions.get(&template).cloned())
    {
        r = [
            z.rect_mm[0].clamp(r[0], r[2] - 10.0),
            z.rect_mm[1].clamp(r[1], r[3] - 10.0),
            z.rect_mm[2].clamp(r[0] + 10.0, r[2]),
            z.rect_mm[3].clamp(r[1] + 10.0, r[3]),
        ];
    }
    SheetBody {
        sheet: sheet + 1,
        header_mm: top,
        body_rect_mm: r,
    }
}
pub fn exclusions(p: &SheetParams, page: [f64; 2]) -> Vec<[f64; 4]> {
    let m = p.margin_mm;
    if p.template == Some(TemplateId::Corner) {
        vec![[page[0] - m - 86.0, m, page[0] - m, m + corner_height(p)]]
    } else {
        vec![]
    }
}
pub fn row_rect(p: &SheetParams, page: [f64; 2], body: [f64; 4], y: f64, h: f64) -> [f64; 4] {
    let mut r = [body[0], y, body[2], y + h];
    for e in exclusions(p, page) {
        if y < e[3] && y + h > e[1] {
            r[2] = r[2].min(e[0] - 4.0);
        }
    }
    r
}
pub fn new_page_key(plan: &mut SheetPlan) -> String {
    plan.next_sheet_id += 1;
    format!("page:{}", plan.next_sheet_id)
}
pub fn assign_keys(plan: &mut SheetPlan) {
    let Some(ctx) = &plan.item_context else {
        return;
    };
    let mut parts: BTreeMap<String, usize> = BTreeMap::new();
    plan.sheet_keys = plan
        .sheet_bodies
        .iter()
        .map(|b| {
            let first = plan
                .strips
                .iter()
                .find(|s| s.sheet + 1 == b.sheet)
                .and_then(|s| ctx.areas.iter().find(|a| a.id == s.area))
                .map_or("empty", |a| a.uuid.as_str());
            let part = parts.entry(first.into()).or_default();
            *part += 1;
            format!("{first}:{part}")
        })
        .collect();
}
fn literal(s: impl Into<String>) -> TextRun {
    TextRun::Text { text: s.into() }
}
fn field(f: FieldName) -> TextRun {
    TextRun::Field { field: f }
}
fn size(style: &TextStyle, text: &str) -> f64 {
    fonts::measure(text, &style.font, style.size_mm, style.bold, style.italic)
}
/// Hard line breaks plus Unicode character wrapping; no heuristic width guesses.
fn wrap(text: &str, width: f64, style: &TextStyle) -> Vec<String> {
    let mut out = Vec::new();
    for para in text.split('\n') {
        let mut line = String::new();
        let mut advance = 0.0;
        for c in para.chars() {
            let next = fonts::measure(
                &c.to_string(),
                &style.font,
                style.size_mm,
                style.bold,
                style.italic,
            );
            if advance + next > width + 1e-9 && !line.is_empty() {
                out.push(line.trim_end().into());
                line = String::new();
                advance = 0.0;
            }
            if line.is_empty() && c == ' ' {
                continue;
            }
            line.push(c);
            advance += next;
        }
        out.push(line);
    }
    out
}
fn measure_item(item: &mut PageItem) {
    if item.id == "title" && !item.edited {
        let Some(style) = item.style.as_mut() else {
            return;
        };
        let text = item.resolved.as_deref().unwrap_or("");
        if let Some((mount, number)) = text.rsplit_once(": Sheet ") {
            let suffix = format!("Sheet {number}");
            let mut shown = text.to_string();
            if item.h >= 10.0 {
                // The narrow side panel has a deliberate mount line and an atomic number line.
                shown = format!("{mount}\n{suffix}");
            }
            let widest = shown.lines().map(|l| size(style, l)).fold(0.0, f64::max);
            style.size_mm = (style.size_mm * item.w / widest.max(item.w)).max(2.2);
            let mut name = mount.to_string();
            while size(
                style,
                if item.h >= 10.0 {
                    shown.lines().next().unwrap_or("")
                } else {
                    &shown
                },
            ) > item.w
                && !name.is_empty()
            {
                name.pop();
                shown = if item.h >= 10.0 {
                    format!("{name}…\n{suffix}")
                } else {
                    format!("{name}…: {suffix}")
                };
            }
            item.lines = shown
                .lines()
                .enumerate()
                .map(|(i, l)| TextLine {
                    text: l.into(),
                    x: item.x,
                    baseline: item.y + style.size_mm * 0.85 + i as f64 * style.size_mm * 1.25,
                })
                .collect();
            return;
        }
    }
    let Some(style) = &item.style else { return };
    let text = item.resolved.as_deref().unwrap_or("");
    let mut lines = wrap(text, item.w.max(0.01), style);
    let step = style.size_mm * style.line_height;
    let limit = ((item.h / step).floor() as usize).max(1);
    if lines.len() > limit {
        lines.truncate(limit);
        let last = lines.last_mut().unwrap();
        while !last.is_empty() && size(style, &format!("{last}…")) > item.w {
            last.pop();
        }
        if size(style, "…") <= item.w {
            last.push('…');
        }
    }
    item.lines = lines
        .into_iter()
        .enumerate()
        .map(|(i, text)| {
            let width = size(style, &text);
            let x = match style.align.as_str() {
                "right" => item.w - width,
                "center" => (item.w - width) / 2.0,
                _ => 0.0,
            };
            TextLine {
                text,
                x: item.x + x.max(0.0),
                baseline: item.y + style.size_mm * 0.85 + i as f64 * step,
            }
        })
        .collect();
}
fn sample_details(meta: &SheetMeta, sample: &str) -> String {
    super::automatic::details(meta, sample).1
}
fn basename(s: &str) -> &str {
    s.rsplit(['/', '\\']).find(|v| !v.is_empty()).unwrap_or("")
}
struct Fields<'a> {
    plan: &'a SheetPlan,
    sheet: usize,
    sample: String,
    area: String,
    grains: usize,
    k: f64,
}
impl Fields<'_> {
    fn value(&self, f: FieldName) -> String {
        let p = &self.plan.params;
        let m = &self.plan.meta;
        match f {
            FieldName::Title => {
                if p.title.is_empty() {
                    basename(&m.package).into()
                } else {
                    p.title.clone()
                }
            }
            FieldName::Sheet => self.sheet.to_string(),
            FieldName::Sheets => self.plan.sheet_bodies.len().to_string(),
            FieldName::Sample => self.sample.clone(),
            FieldName::Grains => self.grains.to_string(),
            FieldName::Area => self
                .plan
                .item_context
                .as_ref()
                .and_then(|c| c.areas.iter().find(|a| a.id == self.area))
                .map_or_else(|| self.area.clone(), |a| a.name.clone()),
            FieldName::Scale => fmt_num(self.k),
            FieldName::Magnification => fmt_num(1000.0 / self.k),
            FieldName::Median => self
                .plan
                .sample_scales
                .get(&self.sample)
                .map_or(String::new(), |a| fmt_num(a.median_um)),
            FieldName::Imaged => format!("{} {}–{}", m.date, m.t_start, m.t_end)
                .trim()
                .trim_end_matches('–')
                .into(),
            FieldName::Printed => p.printed.clone(),
            FieldName::Details => sample_details(m, &self.sample),
            FieldName::Instrument => format!(
                "{}{}",
                m.instrument,
                if m.serial.is_empty() {
                    String::new()
                } else {
                    format!(" · S/N {}", m.serial)
                }
            ),
            FieldName::Detector => m.detector.clone(),
            FieldName::Beam => [
                m.kv.map(|v| format!("{} kV", fmt_num(v))),
                m.emission_ua.map(|v| format!("emission {} µA", fmt_num(v))),
                m.wd_mm.map(|v| format!("WD {} mm", fmt_num(v))),
            ]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" · "),
            FieldName::Scan => [&m.magnification, &m.scan]
                .into_iter()
                .filter(|s| !s.is_empty())
                .cloned()
                .collect::<Vec<_>>()
                .join(" · "),
            FieldName::Tiles => format!(
                "{} at {} µm/px · {} areas, {} tiles",
                m.tile_px
                    .map_or(String::new(), |[w, h]| format!("{w}×{h} px")),
                fmt_num(m.um_per_px),
                m.areas,
                m.tiles
            ),
            FieldName::Tone => {
                let mut parts = vec!["Editor tone".to_string()];
                if p.enhance.denoise {
                    parts.push("NLM denoise".into());
                }
                if p.enhance.sharpen {
                    parts.push("unsharp mask".into());
                }
                parts.push(if p.enhance.strip {
                    format!("background grey {}", p.enhance.strip_grey)
                } else {
                    "background kept".into()
                });
                parts.join(" · ")
            }
            FieldName::Package => format!(
                "{}{}",
                basename(&m.package),
                if m.comment.is_empty() {
                    String::new()
                } else {
                    format!(" · {}", m.comment)
                }
            ),
            FieldName::Total => format!(
                "{} grains · {} bands · {} duplicates · {} isolated",
                self.plan.targets.values().map(Vec::len).sum::<usize>(),
                self.plan
                    .strips
                    .iter()
                    .map(|s| s.bands.len())
                    .sum::<usize>(),
                self.plan.cut_stats.duplicates,
                self.plan.cut_stats.isolated
            ),
            FieldName::Registration => {
                if p.registration_file.is_empty() {
                    format!("{}_print_registration.json", basename(&m.package))
                } else {
                    basename(&p.registration_file).into()
                }
            }
            FieldName::Source => basename(&m.source).into(),
        }
    }
    fn resolve(&self, item: &mut PageItem) {
        if let Some(runs) = &item.runs {
            item.resolved = Some(
                runs.iter()
                    .map(|r| match r {
                        TextRun::Text { text } => text.clone(),
                        TextRun::Field { field } => self.value(*field),
                    })
                    .collect(),
            );
        }
        if matches!(item.kind, ItemKind::Text | ItemKind::Grainlabel) {
            measure_item(item);
        }
    }
}
fn text(
    items: &mut Vec<PageItem>,
    f: &Fields,
    id: impl Into<String>,
    r: [f64; 4],
    runs: Vec<TextRun>,
    size_mm: f64,
    bold: bool,
) {
    let mut it = PageItem::new(id, ItemKind::Text, f.sheet, r);
    it.context_sample = Some(f.sample.clone());
    it.context_area = Some(f.area.clone());
    it.sheet_dependent = runs
        .iter()
        .any(|r| matches!(r,TextRun::Field{field} if field.dependent()));
    it.runs = Some(runs);
    it.style = Some(TextStyle {
        size_mm,
        bold,
        ..Default::default()
    });
    f.resolve(&mut it);
    items.push(it);
}
fn fact(
    items: &mut Vec<PageItem>,
    f: &Fields,
    key: &str,
    label: &str,
    value: Vec<TextRun>,
    r: [f64; 4],
    stack: bool,
) {
    let lw = if stack { r[2] } else { 17.0 };
    let fs = if r[3] >= 3.125 { 2.5 } else { 2.2 };
    text(
        items,
        f,
        format!("fact.{key}.label"),
        [r[0], r[1], lw, 2.8],
        vec![literal(label)],
        fs,
        false,
    );
    text(
        items,
        f,
        format!("fact.{key}.value"),
        [
            r[0] + if stack { 0.0 } else { lw },
            r[1] + if stack { 3.0 } else { 0.0 },
            r[2] - if stack { 0.0 } else { lw },
            r[3] - if stack { 3.0 } else { 0.0 },
        ],
        value,
        fs,
        false,
    );
    if let Some(it) = items.iter_mut().rev().nth(1) {
        it.style.as_mut().unwrap().color = "#666666".into();
    }
}
fn defaults(plan: &SheetPlan, sheet: usize) -> Vec<PageItem> {
    let p = &plan.params;
    let m = p.margin_mm;
    let [pw, ph] = plan.paper_mm;
    let width = pw - 2.0 * m;
    let template = p.template.unwrap_or_default();
    let narrow = width < 330.0;
    let strips: Vec<_> = plan
        .strips
        .iter()
        .filter(|s| s.sheet + 1 == sheet && !s.hidden)
        .collect();
    let names: Vec<_> = strips
        .iter()
        .map(|s| s.sample.clone())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let first = strips.first();
    let f = Fields {
        plan,
        sheet,
        sample: first.map_or(String::new(), |s| s.sample.clone()),
        area: first.map_or(String::new(), |s| s.area.clone()),
        grains: strips
            .iter()
            .flat_map(|s| &s.bands)
            .map(|b| b.grains.len())
            .sum(),
        k: first.map_or(plan.um_per_mm, |s| {
            sample_k(plan, s) / s.transform.unwrap_or_default().scale
        }),
    };
    let mut items = Vec::new();
    let block_y = if template == TemplateId::Bottom {
        ph - m - FOOTER_MM - bottom_height(p, narrow)
    } else {
        m
    };
    let header_width = width
        - if template == TemplateId::Corner {
            90.0
        } else {
            0.0
        };
    let titlew = if template == TemplateId::Side {
        56.0
    } else if matches!(template, TemplateId::Corner | TemplateId::Bottom) {
        fonts::measure(
            &format!(
                "{}: Sheet {} / {}",
                f.value(FieldName::Title),
                sheet,
                plan.sheet_bodies.len()
            ),
            "plex-sans",
            4.4,
            true,
            false,
        )
        .min(header_width * 0.40)
    } else if narrow {
        width - 78.0
    } else if template == TemplateId::Header {
        width * 0.54
    } else {
        66.0
    };
    let titleh = if template == TemplateId::Side {
        12.0
    } else {
        5.8
    };
    text(
        &mut items,
        &f,
        "title",
        [m, m, titlew, titleh],
        vec![
            field(FieldName::Title),
            literal(": Sheet "),
            field(FieldName::Sheet),
            literal(" / "),
            field(FieldName::Sheets),
        ],
        4.4,
        true,
    );
    let detail_y = m + if narrow {
        49.0_f64.max(26.0 + reserved_key(p, 72.0))
    } else {
        22.0_f64.max(1.0 + reserved_key(p, 100.0))
    };
    let mut sample_y = match template {
        TemplateId::Strip => m + 5.4,
        TemplateId::Header => {
            m + if narrow {
                49.0_f64.max(31.0 + reserved_key(p, 72.0))
            } else {
                37.0_f64.max(21.0 + reserved_key(p, width * 0.22))
            }
        }
        TemplateId::Side => m + 15.0,
        _ => m,
    };
    let sample_x = if matches!(template, TemplateId::Corner | TemplateId::Bottom) {
        m + titlew + 3.0
    } else {
        m
    };
    let side_two = template == TemplateId::Side && names.len() > 6;
    let side_pitch = if names
        .iter()
        .any(|n| !sample_details(&plan.meta, n).is_empty())
    {
        14.0
    } else {
        9.0
    };
    for (i, name) in names.iter().enumerate() {
        let ss: Vec<_> = strips.iter().filter(|s| &s.sample == name).collect();
        let area = ss
            .iter()
            .map(|s| s.area.as_str())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect::<Vec<_>>()
            .join(", ");
        let fs = Fields {
            sample: name.clone(),
            area: area.clone(),
            grains: ss
                .iter()
                .flat_map(|s| &s.bands)
                .map(|b| b.grains.len())
                .sum(),
            k: ss.first().map_or(f.k, |s| {
                sample_k(plan, s) / s.transform.unwrap_or_default().scale
            }),
            ..f
        };
        let id = if names.iter().filter(|n| *n == name).count() > 1 {
            format!("{}.{i}", area)
        } else {
            area
        };
        let (x, y, w, h, sz) = match template {
            TemplateId::Strip if i == 0 => (
                m,
                sample_y,
                if narrow { width - 78.0 } else { 66.0 },
                6.0,
                5.0,
            ),
            TemplateId::Strip => (
                m,
                detail_y + i as f64 * 5.0
                    - if p.item_details_empty == Some(true) {
                        5.0
                    } else {
                        0.0
                    },
                width * 0.45,
                4.5,
                3.2,
            ),
            TemplateId::Header => (
                m,
                sample_y,
                fonts::measure(name, "plex-sans", 3.8, true, false).min(width * 0.48),
                5.0,
                3.8,
            ),
            TemplateId::Side if side_two => (
                m + 28.0 * (i % 2) as f64,
                m + 15.0 + (i / 2) as f64 * side_pitch,
                26.0,
                5.0,
                2.6,
            ),
            TemplateId::Side => (m, sample_y, 56.0, 5.0, 3.4),
            _ => (
                sample_x,
                sample_y,
                fonts::measure(name, "plex-sans", 3.6, true, false)
                    .min((header_width - titlew - 3.0) * 0.48),
                5.0,
                3.6,
            ),
        };
        text(
            &mut items,
            &fs,
            format!("sample.{id}"),
            [x, y, w, h],
            vec![field(FieldName::Sample)],
            sz,
            true,
        );
        let same_area = fs.value(FieldName::Area) == *name;
        let mut count_runs = vec![field(FieldName::Grains), literal(" grains")];
        if !same_area {
            count_runs.extend([literal(" · area "), field(FieldName::Area)]);
        }
        let details = fs.value(FieldName::Details);
        if template == TemplateId::Header && !narrow && names.len() == 1 {
            // Keep the stable heading id for edits; the middle block already names the sample.
            items.last_mut().unwrap().hidden = true;
        }
        if template == TemplateId::Strip && i == 0 {
            text(
                &mut items,
                &fs,
                format!("count.{id}"),
                [m, m + 11.2, w, 3.2],
                count_runs.clone(),
                2.6,
                false,
            );
            text(
                &mut items,
                &fs,
                "printed",
                [m, m + 15.0, w, 3.0],
                vec![literal("printed "), field(FieldName::Printed)],
                2.5,
                false,
            );
            if !details.is_empty() {
                text(
                    &mut items,
                    &fs,
                    format!("details.{id}"),
                    [m, detail_y, width, 4.0],
                    vec![field(FieldName::Details)],
                    2.6,
                    false,
                );
            }
        } else if template == TemplateId::Side {
            text(
                &mut items,
                &fs,
                format!("count.{id}"),
                [x, y + 5.0, w, 3.0],
                count_runs.clone(),
                2.5,
                false,
            );
            if !details.is_empty() {
                text(
                    &mut items,
                    &fs,
                    format!("details.{id}"),
                    [x, y + 8.0, w, 5.6],
                    vec![field(FieldName::Details)],
                    2.2,
                    false,
                );
            }
            sample_y = (y + side_pitch).max(sample_y);
        } else {
            let dx = x + w + 3.0;
            let dw = (m + header_width - dx).max(4.0);
            let count_w = fonts::measure(
                &count_runs
                    .iter()
                    .map(|r| match r {
                        TextRun::Text { text } => text.clone(),
                        TextRun::Field { field } => fs.value(*field),
                    })
                    .collect::<String>(),
                "plex-sans",
                2.5,
                false,
                false,
            )
            .min(dw);
            text(
                &mut items,
                &fs,
                format!("count.{id}"),
                [dx, y, count_w, 4.0],
                count_runs.clone(),
                2.5,
                false,
            );
            if !details.is_empty() {
                text(
                    &mut items,
                    &fs,
                    format!("details.{id}"),
                    [dx + count_w + 3.0, y, (dw - count_w - 3.0).max(0.1), 4.0],
                    vec![field(FieldName::Details)],
                    2.5,
                    false,
                );
            }
            if template == TemplateId::Header && !narrow && names.len() == 1 {
                for it in items.iter_mut().filter(|it| it.id == format!("count.{id}")) {
                    it.hidden = true;
                }
                if let Some(it) = items.iter_mut().find(|it| it.id == format!("details.{id}")) {
                    it.x = m;
                    it.w = width;
                }
            }
            sample_y += 5.0;
        }
    }
    let (mut map_r, mut key_r, fx, fy, fw, step, stack) = match template {
        TemplateId::Side => {
            let nheight = sample_y - m;
            let kh = reserved_key(p, 56.0);
            let spare = ph - 2.0 * m - FOOTER_MM - nheight - kh - 64.0;
            let map_min = 2.0
                + 2.2
                    * 1.25
                    * plan
                        .item_context
                        .as_ref()
                        .map_or(1, |c| c.areas.len().div_ceil(2)) as f64;
            let mh = 37.0_f64.min(spare.max(map_min));
            let keyy = m + nheight + mh + 2.0;
            let fy = keyy + kh + 2.0;
            (
                [m, m + nheight, 56.0, mh],
                [m, keyy, 56.0, kh],
                m,
                fy,
                56.0,
                ((ph - m - FOOTER_MM - fy) / 10.0).min(8.4),
                true,
            )
        }
        TemplateId::Corner => (
            [pw - m - 86.0, m, 86.0, 45.0],
            [pw - m - 86.0, m + 48.0, 86.0, reserved_key(p, 86.0)],
            pw - m - 86.0,
            m + 50.0 + reserved_key(p, 86.0),
            86.0,
            4.0,
            false,
        ),
        TemplateId::Header if !narrow => (
            [pw - m - 80.0, m, 80.0, 36.0],
            [
                m + width * 0.56,
                m + 20.0,
                width * 0.22,
                reserved_key(p, width * 0.22),
            ],
            m,
            m + 6.0,
            width * 0.54,
            3.125,
            false,
        ),
        TemplateId::Header => (
            [pw - m - 72.0, m, 72.0, 27.0],
            [pw - m - 72.0, m + 30.0, 72.0, reserved_key(p, 72.0)],
            m,
            m + 12.0,
            width - 78.0,
            3.5,
            false,
        ),
        TemplateId::Strip if !narrow => (
            [pw - m - 72.0, m, 72.0, 21.0],
            [pw - m - 145.0, m, 69.0, reserved_key(p, 100.0).max(19.0)],
            m + 70.0,
            m,
            width - 70.0 - 149.0,
            3.6,
            false,
        ),
        TemplateId::Strip => (
            [pw - m - 72.0, m, 72.0, 23.0],
            [pw - m - 72.0, m + 25.0, 72.0, reserved_key(p, 72.0)],
            m,
            m + 20.0,
            width - 78.0,
            5.4,
            false,
        ),
        TemplateId::Bottom if !narrow => (
            [pw - m - 80.0, block_y + 3.0, 80.0, 21.0],
            [pw - m - 155.0, block_y + 3.0, 71.0, reserved_key(p, 71.0)],
            m,
            block_y + 3.0,
            width - 159.0,
            4.0,
            false,
        ),
        TemplateId::Bottom => (
            [pw - m - 72.0, block_y + 3.0, 72.0, 21.0],
            [pw - m - 72.0, block_y + 26.0, 72.0, reserved_key(p, 72.0)],
            m,
            block_y + 3.0,
            width - 78.0,
            5.4,
            false,
        ),
    };
    text(
        &mut items,
        &f,
        "on.this.sheet",
        match template {
            TemplateId::Header if !narrow => [m + width * 0.56, m + 3.0, width * 0.22, 3.0],
            TemplateId::Side => [m, m + 12.0, 56.0, 3.0],
            _ => [map_r[0], map_r[1] + map_r[3] - 3.0, map_r[2], 3.0],
        },
        vec![literal("ON THIS SHEET")],
        2.2,
        false,
    );
    items.last_mut().unwrap().hidden =
        !matches!(template, TemplateId::Side) && !(template == TemplateId::Header && !narrow);
    if template == TemplateId::Header && !narrow {
        text(
            &mut items,
            &f,
            "on.this.sheet.sample",
            [m + width * 0.56, m + 7.0, width * 0.22, 6.0],
            vec![field(FieldName::Sample)],
            5.0,
            true,
        );
        text(
            &mut items,
            &f,
            "on.this.sheet.count",
            [m + width * 0.56, m + 14.0, width * 0.22, 4.0],
            if f.value(FieldName::Area) == f.sample {
                vec![field(FieldName::Grains), literal(" grains")]
            } else {
                vec![
                    field(FieldName::Grains),
                    literal(" grains · area "),
                    field(FieldName::Area),
                ]
            },
            2.6,
            false,
        );
    }
    let mixed_scale = strips
        .iter()
        .any(|s| (sample_k(plan, s) / s.transform.unwrap_or_default().scale - f.k).abs() > 1e-7);
    let facts = [
        (
            "instrument",
            "INSTRUMENT",
            vec![field(FieldName::Instrument)],
        ),
        ("detector", "DETECTOR", vec![field(FieldName::Detector)]),
        ("beam", "BEAM", vec![field(FieldName::Beam)]),
        ("scan", "SCAN", vec![field(FieldName::Scan)]),
        ("tiles", "TILES", vec![field(FieldName::Tiles)]),
        ("imaged", "IMAGED", vec![field(FieldName::Imaged)]),
        (
            "print",
            "PRINT",
            if mixed_scale {
                vec![literal("Scales differ; see each scale bar")]
            } else {
                vec![
                    literal("1 mm = "),
                    field(FieldName::Scale),
                    literal(" µm ("),
                    field(FieldName::Magnification),
                    literal("×) · median "),
                    field(FieldName::Median),
                    literal(" µm"),
                ]
            },
        ),
        ("tone", "TONE", vec![field(FieldName::Tone)]),
        ("package", "PACKAGE", vec![field(FieldName::Package)]),
        ("total", "TOTAL", vec![field(FieldName::Total)]),
    ];
    let two = matches!(template, TemplateId::Strip | TemplateId::Bottom);
    let natural: Vec<f64> = facts
        .iter()
        .map(|(_, _, runs)| {
            let value: String = runs
                .iter()
                .map(|r| match r {
                    TextRun::Text { text } => text.clone(),
                    TextRun::Field { field } => f.value(*field),
                })
                .collect();
            17.0 + fonts::measure(&value, "plex-sans", 2.5, false, false)
        })
        .collect();
    let widths = if two && !narrow {
        let a = natural[..5].iter().copied().fold(0.0, f64::max);
        let b = natural[5..].iter().copied().fold(0.0, f64::max);
        let key_width = spot_rows(p, f.k, 1000.0, 2.5)[0]
            .iter()
            .map(|(_, w)| w)
            .sum::<f64>()
            .clamp(52.0, 100.0);
        let available = (pw - m - fx - key_width - 72.0 - 12.0).min(fw - 4.0);
        let ratio = (available / (a + b)).min(1.0);
        [a * ratio, b * ratio]
    } else {
        [fw, fw]
    };
    if two && !narrow {
        let key_width = spot_rows(p, f.k, 1000.0, 2.5)[0]
            .iter()
            .map(|(_, w)| w)
            .sum::<f64>()
            .max(52.0);
        let used = widths[0] + widths[1] + 4.0;
        key_r[0] = fx + used + 4.0;
        key_r[2] = key_width.min(100.0);
        map_r[0] = key_r[0] + key_r[2] + 4.0;
        map_r[2] = pw - m - map_r[0];
    }
    for (i, (key, label, value)) in facts.into_iter().enumerate() {
        let col = if two { i / 5 } else { 0 };
        let row = if two { i % 5 } else { i };
        let (x, y, w, h) = if template == TemplateId::Side && step < 7.5 {
            // Several samples plus two detail lines can fill a short side panel.
            // Keep the facts compact and readable by sharing five rows.
            (
                fx + (i % 2) as f64 * 29.0,
                fy + (i / 2) as f64 * step * 2.0,
                27.0,
                step * 2.0,
            )
        } else if two && narrow {
            (fx, fy + (col * 5 + row) as f64 * step / 2.0, fw, step / 2.0)
        } else {
            (
                fx + if col == 1 { widths[0] + 4.0 } else { 0.0 },
                fy + row as f64 * step,
                widths[col],
                step,
            )
        };
        fact(&mut items, &f, key, label, value, [x, y, w, h], stack);
    }
    let mut map = PageItem::new("map", ItemKind::Map, sheet, map_r);
    map.z = 0;
    items.push(map);
    mount_items(&mut items, &f, &strips, map_r);
    if matches!(template, TemplateId::Strip | TemplateId::Bottom) {
        // Keep the reserved zone unchanged; only its visible frame hugs the drawing.
        let children: Vec<_> = items
            .iter()
            .filter(|it| it.group.as_deref() == Some("map"))
            .map(PageItem::rect)
            .collect();
        if !children.is_empty() {
            let x0 = children.iter().map(|r| r[0]).fold(f64::INFINITY, f64::min);
            let y0 = children.iter().map(|r| r[1]).fold(f64::INFINITY, f64::min);
            let x1 = children
                .iter()
                .map(|r| r[2])
                .fold(f64::NEG_INFINITY, f64::max);
            let y1 = children
                .iter()
                .map(|r| r[3])
                .fold(f64::NEG_INFINITY, f64::max);
            let w = x1 - x0 + 4.0;
            let h = y1 - y0 + 4.0;
            let x = pw - m - w;
            let y = map_r[1] + (map_r[3] - h) / 2.0;
            for it in items
                .iter_mut()
                .filter(|it| it.group.as_deref() == Some("map"))
            {
                it.x += x + 2.0 - x0;
                it.y += y + 2.0 - y0;
            }
            let map = items.iter_mut().find(|it| it.id == "map").unwrap();
            map.x = x;
            map.y = y;
            map.w = w;
            map.h = h;
        }
    }
    let mut key = PageItem::new("spotkey", ItemKind::Spotkey, sheet, key_r);
    key.style = Some(TextStyle::default());
    key.true_scale = true;
    key.sheet_dependent = true;
    items.push(key);
    let footer_y = ph - m - 3.0;
    text(
        &mut items,
        &f,
        "footer.left",
        [m, footer_y, width - 42.0, 3.0],
        vec![
            literal("registration "),
            field(FieldName::Registration),
            literal(" · source "),
            field(FieldName::Source),
        ],
        2.2,
        false,
    );
    text(
        &mut items,
        &f,
        "page.number",
        [pw - m - 40.0, footer_y, 40.0, 3.0],
        vec![
            literal("Page "),
            field(FieldName::Sheet),
            literal(" / "),
            field(FieldName::Sheets),
        ],
        2.2,
        true,
    );
    items.last_mut().unwrap().style.as_mut().unwrap().align = "right".into();
    for (i, [x, y]) in [
        [m / 2.0, m / 2.0],
        [pw - m / 2.0, m / 2.0],
        [m / 2.0, ph - m / 2.0],
        [pw - m / 2.0, ph - m / 2.0],
    ]
    .into_iter()
    .enumerate()
    {
        let mut marks = PageItem::new(
            format!("marks.{i}"),
            ItemKind::Marks,
            sheet,
            [x - 1.8, y - 1.8, 3.6, 3.6],
        );
        marks.stroke = Some("#777777".into());
        items.push(marks);
    }
    for (i, x) in [fx - 2.0, fx + widths[0] + 2.0, key_r[0] - 2.0]
        .into_iter()
        .enumerate()
    {
        if two && !narrow {
            let mut line = PageItem::new(
                format!("divider.{i}"),
                ItemKind::Line,
                sheet,
                [
                    x,
                    block_y
                        + if template == TemplateId::Bottom {
                            3.0
                        } else {
                            0.0
                        },
                    0.0,
                    17.0,
                ],
            );
            line.stroke = Some("#dddddd".into());
            items.push(line);
        }
    }
    if p.header == "none" && p.print_items.is_none() {
        for it in &mut items {
            if it.id.starts_with("fact.") || it.id.starts_with("map") || it.id == "spotkey" {
                it.hidden = true;
            }
        }
    }
    annotations(plan, sheet, &mut items);
    placed_items(plan, sheet, &mut items);
    items
}
/// One uniform mount transform preserves stage offsets and aspect ratios. Label
/// rails have an explicit minimum pitch; dense mounts use both sides of the map.
fn mount_items(items: &mut Vec<PageItem>, f: &Fields, strips: &[&SheetStrip], r: [f64; 4]) {
    let Some(ctx) = &f.plan.item_context else {
        return;
    };
    let n = ctx.areas.len();
    if n == 0 {
        return;
    }
    let boxes: Vec<_> = ctx
        .areas
        .iter()
        .enumerate()
        .map(|(i, a)| {
            a.stage_rect_um.unwrap_or([
                0.0,
                i as f64 * (a.size_um[1] + 80.0),
                a.size_um[0],
                i as f64 * (a.size_um[1] + 80.0) + a.size_um[1],
            ])
        })
        .collect();
    let cy = |i: usize| (boxes[i][1] + boxes[i][3]) / 2.0;
    let cx = |i: usize| (boxes[i][0] + boxes[i][2]) / 2.0;
    let same_row = (0..n)
        .any(|i| (i + 1..n).any(|j| (cy(i) - cy(j)).abs() < 1e-6 && (cx(i) - cx(j)).abs() > 1e-6));
    let two = n as f64 * 2.2 * 1.25 > r[3] - 4.0 || same_row;
    let rows = if two { n.div_ceil(2) } else { n };
    let fs = ((r[3] - 4.0) / (rows as f64 * 1.25)).clamp(2.2, 2.5);
    let pitch = fs * 1.25;
    let label_w = ctx
        .areas
        .iter()
        .map(|a| {
            fonts::measure(
                if a.sample.is_empty() {
                    &a.name
                } else {
                    &a.sample
                },
                "plex-sans",
                fs,
                true,
                false,
            )
        })
        .fold(0.0, f64::max)
        .min(if two { r[2] * 0.32 } else { r[2] * 0.55 });
    let bounds = [
        boxes.iter().map(|b| b[0]).fold(f64::INFINITY, f64::min),
        boxes.iter().map(|b| b[1]).fold(f64::INFINITY, f64::min),
        boxes.iter().map(|b| b[2]).fold(f64::NEG_INFINITY, f64::max),
        boxes.iter().map(|b| b[3]).fold(f64::NEG_INFINITY, f64::max),
    ];
    let gw = (r[2] - 4.0 - label_w - if two { label_w + 4.0 } else { 2.0 }).max(2.0);
    let scale = (gw / (bounds[2] - bounds[0]).max(1.0))
        .min((r[3] - 4.0) / (bounds[3] - bounds[1]).max(1.0));
    let actual_w = (bounds[2] - bounds[0]) * scale;
    let left_w = if two { label_w + 2.0 } else { 0.0 };
    let ox = r[0] + (r[2] - (actual_w + label_w + 2.0 + left_w)) / 2.0 + left_w;
    let oy = r[1] + (r[3] - (bounds[3] - bounds[1]) * scale) / 2.0;
    let rects: Vec<_> = boxes
        .iter()
        .map(|b| {
            [
                ox + (b[0] - bounds[0]) * scale,
                oy + (b[1] - bounds[1]) * scale,
                (b[2] - b[0]) * scale,
                (b[3] - b[1]) * scale,
            ]
        })
        .collect();
    let mut order: Vec<_> = (0..n).collect();
    order.sort_by(|&a, &b| {
        if two && same_row {
            cx(a)
                .total_cmp(&cx(b))
                .then(cy(a).total_cmp(&cy(b)))
                .then(a.cmp(&b))
        } else {
            cy(a)
                .total_cmp(&cy(b))
                .then(cx(a).total_cmp(&cx(b)))
                .then(a.cmp(&b))
        }
    });
    let mut sides = if two {
        vec![order[..rows].to_vec(), order[rows..].to_vec()]
    } else {
        vec![vec![], order]
    };
    for (side, ids) in sides.iter_mut().enumerate() {
        ids.sort_by(|&a, &b| {
            cy(a)
                .total_cmp(&cy(b))
                .then(cx(a).total_cmp(&cx(b)))
                .then(a.cmp(&b))
        });
        let left = side == 0;
        // Equal-height samples get distinct attachment points on their own edges.
        // Horizontal stems end at a common rail; its ordered fan cannot cross.
        let mut anchors: Vec<_> = ids
            .iter()
            .map(|&i| rects[i][1] + rects[i][3] / 2.0)
            .collect();
        let mut start = 0;
        while start < ids.len() {
            let mut end = start + 1;
            while end < ids.len() && (anchors[end] - anchors[start]).abs() < 1e-6 {
                end += 1;
            }
            let centre = anchors[start];
            let mut spread = ids[start..end]
                .iter()
                .map(|&i| rects[i][3] * 0.25)
                .fold(0.1, f64::min);
            // Keep ties between their neighbours even when stage rows nearly coincide.
            if start > 0 {
                spread = spread.min((centre - anchors[start - 1]).max(0.0));
            }
            if end < ids.len() {
                spread = spread.min((anchors[end] - centre).max(0.0));
            }
            for (j, y) in anchors[start..end].iter_mut().enumerate() {
                *y = centre + spread * ((j as f64 + 0.5) / (end - start) as f64 - 0.5);
            }
            start = end;
        }
        for (row, &i) in ids.iter().enumerate() {
            let a = &ctx.areas[i];
            let ar = rects[i];
            let on = strips.iter().any(|s| s.area == a.id);
            let mut area = PageItem::new(format!("map.area.{}", a.id), ItemKind::Rect, f.sheet, ar);
            area.fill = Some(if on { "#222222" } else { "#dddddd" }.into());
            area.z = 1;
            area.group = Some("map".into());
            items.push(area);
            let lx = if left {
                ox - label_w - 2.0
            } else {
                ox + actual_w + 2.0
            };
            let ly = r[1] + (r[3] - ids.len() as f64 * pitch) / 2.0 + row as f64 * pitch;
            let edge = if left { ar[0] } else { ar[0] + ar[2] };
            let rail = if left { ox - 0.8 } else { ox + actual_w + 0.8 };
            let target = if left { lx + label_w + 0.4 } else { lx - 0.4 };
            for (id, rr) in [
                (
                    format!("map.leader.{}.stem", a.id),
                    [edge, anchors[row], rail - edge, 0.0],
                ),
                (
                    format!("map.leader.{}", a.id),
                    [
                        rail,
                        anchors[row],
                        target - rail,
                        ly + fs * 0.5 - anchors[row],
                    ],
                ),
            ] {
                let mut leader = PageItem::new(id, ItemKind::Line, f.sheet, rr);
                leader.stroke = Some("#999999".into());
                leader.group = Some("map".into());
                leader.z = 2;
                items.push(leader);
            }
            text(
                items,
                f,
                format!("map.label.{}", a.id),
                [lx, ly, label_w, pitch],
                vec![literal(if a.sample.is_empty() {
                    &a.name
                } else {
                    &a.sample
                })],
                fs,
                on,
            );
            items.last_mut().unwrap().group = Some("map".into());
        }
    }
}

fn pocket(bounds: [f64; 4], wh: [f64; 2], busy: &[[f64; 4]]) -> Option<[f64; 4]> {
    if wh[0] > bounds[2] - bounds[0] || wh[1] > bounds[3] - bounds[1] {
        return None;
    }
    let inset = 3.0_f64
        .min((bounds[2] - bounds[0] - wh[0]) / 2.0)
        .min((bounds[3] - bounds[1] - wh[1]) / 2.0)
        .max(0.0);
    let mut candidates = vec![
        [bounds[2] - wh[0] - inset, bounds[3] - wh[1] - inset],
        [bounds[0] + inset, bounds[3] - wh[1] - inset],
        [bounds[2] - wh[0] - inset, bounds[1] + inset],
        [bounds[0] + inset, bounds[1] + inset],
    ];
    let free = |r: [f64; 4]| contains(bounds, r) && busy.iter().all(|b| !intersects(*b, r));
    if let Some(r) = candidates
        .iter()
        .map(|[x, y]| [*x, *y, *x + wh[0], *y + wh[1]])
        .find(|r| free(*r))
    {
        return Some(r);
    }
    candidates.clear();
    for step in 0..=12 {
        let y =
            bounds[1] + inset + (bounds[3] - bounds[1] - wh[1] - 2.0 * inset) * step as f64 / 12.0;
        for side in 0..=12 {
            candidates.push([
                bounds[0]
                    + inset
                    + (bounds[2] - bounds[0] - wh[0] - 2.0 * inset) * side as f64 / 12.0,
                y,
            ]);
        }
    }
    // Once all corners are occupied, choose the clearest pocket. Stable ties
    // prefer the lower right, preserving the visual rhythm across bands.
    let clearance = |r: [f64; 4]| {
        busy.iter()
            .map(|b| {
                let dx = (r[0] - b[2]).max(b[0] - r[2]).max(0.0);
                let dy = (r[1] - b[3]).max(b[1] - r[3]).max(0.0);
                dx * dx + dy * dy
            })
            .fold(f64::INFINITY, f64::min)
    };
    candidates
        .into_iter()
        .map(|[x, y]| [x, y, x + wh[0], y + wh[1]])
        .filter(|r| free(*r))
        .max_by(|a, b| {
            clearance(*a)
                .total_cmp(&clearance(*b))
                .then(a[1].total_cmp(&b[1]))
                .then(a[0].total_cmp(&b[0]))
        })
}
fn snap_bar(v: f64) -> f64 {
    if !v.is_finite() || v <= 1.0 {
        return 1.0;
    }
    let base = 10_f64.powf(v.log10().floor());
    [1.0, 2.0, 5.0, 10.0]
        .into_iter()
        .map(|k| (base * k).round().max(1.0))
        .min_by(|a, b| (a - v).abs().total_cmp(&(b - v).abs()))
        .unwrap()
}
// A hand-resized or rotated band can be too small for a readable reference.
// Keep the reference beside that band, in the page body, rather than losing it.
fn reference_pocket(
    plan: &SheetPlan,
    strip: &SheetStrip,
    bounds: [f64; 4],
    wh: [f64; 2],
    busy: &[[f64; 4]],
) -> Option<[f64; 4]> {
    pocket(bounds, wh, busy).or_else(|| {
        strip.transform?;
        let body = plan.sheet_bodies[strip.sheet].body_rect_mm;
        if wh[0] > body[2] - body[0] || wh[1] > body[3] - body[1] {
            return None;
        }
        let x = bounds[0].clamp(body[0], body[2] - wh[0]);
        [
            [x, bounds[3] + 0.8],
            [x, bounds[1] - wh[1] - 0.8],
            [bounds[2] + 0.8, bounds[1]],
            [bounds[0] - wh[0] - 0.8, bounds[1]],
        ]
        .into_iter()
        .map(|[x, y]| [x, y, x + wh[0], y + wh[1]])
        .find(|r| contains(body, *r) && busy.iter().all(|b| !intersects(*b, *r)))
    })
}
// Pins are paper offsets from their marker, and may land on another band's
// image. Reserve the plate and connector on every band of that page.
fn pin_obstacles(plan: &SheetPlan, sheet: usize) -> Vec<[f64; 4]> {
    let mut busy = Vec::new();
    let (Some(options), Some(spots)) = (&plan.print_labels, &plan.print_spots) else {
        return busy;
    };
    for (key, [dx, dy]) in &options.pins {
        let Some((id, occurrence)) = key.split_once('/') else {
            continue;
        };
        let Some(spot) = spots.iter().find(|p| p.id.to_string() == id) else {
            continue;
        };
        let source = plan
            .strips
            .iter()
            .filter(|s| s.sheet + 1 == sheet && !s.hidden)
            .find_map(|s| {
                s.bands
                    .iter()
                    .find(|b| {
                        serde_json::to_string(&(&b.key.area, &b.key.grains_hash, b.key.split))
                            .is_ok_and(|key| key == occurrence)
                    })
                    .map(|b| (s, b))
            });
        let Some((strip, band)) = source else {
            continue;
        };
        let matrix = plan
            .item_context
            .as_ref()
            .and_then(|c| c.areas.iter().find(|a| a.id == strip.area))
            .map_or_else(identity_matrix, |a| a.mount_to_display);
        let centre = [
            spot.x2_um.map_or(spot.x_um, |v| (v + spot.x_um) / 2.0),
            spot.y2_um.map_or(spot.y_um, |v| (v + spot.y_um) / 2.0),
        ];
        let anchor = arrange::point(
            arrange::band_transform(strip, band, sample_k(plan, strip)).mount_to_paper,
            arrange::point(matrix, centre),
        );
        let fs = options.size();
        let [w, h] = spot_text_size(&spot.name, fs);
        // Match the label renderer's final body clamp as well as its font metrics.
        let body = plan.sheet_bodies[sheet - 1].body_rect_mm;
        let x = (anchor[0] + dx).clamp(body[0], (body[2] - w).max(body[0]));
        let y = (anchor[1] + dy).clamp(body[1], (body[3] - h).max(body[1]));
        busy.push([x - 1.5, y - 1.5, x + w + 1.5, y + h + 1.5]);
        let end = [anchor[0].clamp(x, x + w), anchor[1].clamp(y, y + h)];
        let steps =
            (((end[0] - anchor[0]).hypot(end[1] - anchor[1]) / 2.0).ceil() as usize).clamp(1, 4096);
        for i in 0..steps {
            let at = |t: f64| {
                [
                    anchor[0] + (end[0] - anchor[0]) * t,
                    anchor[1] + (end[1] - anchor[1]) * t,
                ]
            };
            let a = at(i as f64 / steps as f64);
            let b = at((i + 1) as f64 / steps as f64);
            busy.push([
                a[0].min(b[0]) - 1.0,
                a[1].min(b[1]) - 1.0,
                a[0].max(b[0]) + 1.0,
                a[1].max(b[1]) + 1.0,
            ]);
        }
    }
    busy
}
fn annotations(plan: &SheetPlan, sheet: usize, items: &mut Vec<PageItem>) {
    let pin_boxes = pin_obstacles(plan, sheet);
    let Some(ctx) = &plan.item_context else {
        return;
    };
    let mut label_owners = BTreeMap::new();
    if plan.params.grain_labels {
        for strip in &plan.strips {
            for band in &strip.bands {
                let id = band_id(strip, band);
                for grain in &band.grains {
                    label_owners
                        .entry((&strip.area, *grain))
                        .and_modify(|owner: &mut String| {
                            if id < *owner {
                                *owner = id.clone();
                            }
                        })
                        .or_insert_with(|| id.clone());
                }
            }
        }
    }
    for s in plan
        .strips
        .iter()
        .filter(|s| s.sheet + 1 == sheet && !s.hidden)
    {
        let k = sample_k(plan, s) / s.transform.unwrap_or_default().scale;
        let mut references = Vec::new();
        for band in &s.bands {
            let tr = arrange::band_transform(s, band, sample_k(plan, s));
            let bounds =
                arrange::bounds(arrange::matrix(s), [0.0, 0.0, s.size_mm[0], s.size_mm[1]]);
            let gs: Vec<_> = ctx
                .grains
                .get(&s.area)
                .into_iter()
                .flatten()
                .filter(|g| band.grains.contains(&g.id))
                .collect();
            let grain_boxes: Vec<_> = gs
                .iter()
                .map(|g| {
                    let b = g.bbox_um;
                    let pts = [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]]
                        .map(|p| arrange::point(tr.mount_to_paper, p));
                    [
                        pts.iter().map(|p| p[0]).fold(f64::INFINITY, f64::min),
                        pts.iter().map(|p| p[1]).fold(f64::INFINITY, f64::min),
                        pts.iter().map(|p| p[0]).fold(f64::NEG_INFINITY, f64::max),
                        pts.iter().map(|p| p[1]).fold(f64::NEG_INFINITY, f64::max),
                    ]
                })
                .collect();
            let mut busy: Vec<_> = s
                .bands
                .iter()
                .flat_map(|visible| {
                    let matrix =
                        arrange::band_transform(s, visible, sample_k(plan, s)).mount_to_paper;
                    ctx.grains
                        .get(&s.area)
                        .into_iter()
                        .flatten()
                        .filter(move |g| intersects(g.bbox_um, visible.mosaic_rect_um))
                        .map(move |g| {
                            // Only pixels in this crop occupy the band. Neighbours
                            // outside it must not turn plain black padding into obstacles.
                            let b = g.bbox_um;
                            let crop = visible.mosaic_rect_um;
                            arrange::bounds(
                                matrix,
                                [
                                    b[0].max(crop[0]),
                                    b[1].max(crop[1]),
                                    b[2].min(crop[2]),
                                    b[3].min(crop[3]),
                                ],
                            )
                        })
                })
                .filter(|r| intersects(bounds, *r))
                .collect();
            busy.extend_from_slice(&pin_boxes);
            busy.extend_from_slice(&references);
            let id = band_id(s, band);
            let bar = arrange::scale_bar(k, ((bounds[2] - bounds[0]) * 0.12).min(20.0)).max(1.0);
            let d = if plan.params.spot_sizes_um.contains(&25.0) {
                25.0
            } else {
                plan.params.spot_sizes_um.first().copied().unwrap_or(25.0)
            };
            let fs = 2.6;
            let bw = (bar / k).max(fonts::measure(
                &format!("{} µm", fmt_num(bar)),
                "plex-sans",
                fs,
                false,
                false,
            )) + 1.0;
            let dw = (d / k).max(fonts::measure(
                &format!("{} µm", fmt_num(d)),
                "plex-sans",
                fs,
                false,
                false,
            )) + 1.0;
            let h = (fs * 1.3 + 1.4).max(fs * 1.3 + d / k + 0.5);
            // Reserve the pair together: both marks share the same physical baseline.
            if let Some(r) = reference_pocket(plan, s, bounds, [bw + 2.0 + dw, h], &busy) {
                for (kind, suffix, x, w, um) in [
                    (ItemKind::Scalebar, "scalebar", r[0], bw, bar),
                    (ItemKind::Spotdot, "spotdot", r[0] + bw + 2.0, dw, d),
                ] {
                    let mut it =
                        PageItem::new(format!("{id}.{suffix}"), kind, sheet, [x, r[1], w, h]);
                    it.true_scale = true;
                    it.sheet_dependent = true;
                    it.bar_um = Some(um);
                    it.style = Some(TextStyle {
                        size_mm: fs,
                        align: "center".into(),
                        color: "#ffffff".into(),
                        ..Default::default()
                    });
                    items.push(it);
                }
                busy.push(r);
                references.push(r);
            }
            if s.transform.is_some_and(|t| t.rotation_deg.abs() > 1e-7)
                && let Some(r) = reference_pocket(plan, s, bounds, [26.0, 8.0], &busy)
            {
                let mut label = PageItem::new(
                    format!("{id}.orientation"),
                    ItemKind::Text,
                    sheet,
                    [r[0] + 6.0, r[1] + 2.0, 20.0, 4.0],
                );
                label.runs = Some(vec![literal("mount +y")]);
                label.style = Some(TextStyle {
                    color: "#ffffff".into(),
                    ..Default::default()
                });
                fields_for(plan, sheet, &label).resolve(&mut label);
                items.push(label);
                let mut arrow = PageItem::new(
                    format!("{id}.orientation.arrow"),
                    ItemKind::Line,
                    sheet,
                    [r[0] + 3.0, r[1] + 2.0, 0.0, 3.0],
                );
                arrow.rotation = Some(s.transform.unwrap_or_default().rotation_deg);
                arrow.stroke = Some("#ffffff".into());
                items.push(arrow);
                busy.push(r);
            }
            if plan.params.grain_labels {
                for (g, b) in gs.iter().zip(&grain_boxes) {
                    let label = g.label.clone().unwrap_or_else(|| g.number.to_string());
                    let wh = [
                        fonts::measure(&label, "plex-sans", 2.2, false, false) + 0.6,
                        3.0,
                    ];
                    let x = (b[0] + b[2] - wh[0]) / 2.0;
                    let candidates = [
                        [x, b[1] - wh[1] - 0.5],
                        [x, b[3] + 0.5],
                        [b[2] + 0.5, b[1]],
                        [b[0] - wh[0] - 0.5, b[1]],
                    ];
                    let chosen = candidates
                        .into_iter()
                        .map(|[x, y]| [x, y, x + wh[0], y + wh[1]])
                        .find(|r| contains(bounds, *r) && busy.iter().all(|b| !intersects(*b, *r)));
                    if let Some(r) = chosen {
                        let mut it = PageItem::new(
                            {
                                let primary = label_owners.get(&(&s.area, g.id));
                                let base = format!("grainlabel.{}.{}", s.area, g.id);
                                if primary == Some(&id) {
                                    base
                                } else {
                                    format!("{base}.in.{id}")
                                }
                            },
                            ItemKind::Grainlabel,
                            sheet,
                            [r[0], r[1], wh[0], wh[1]],
                        );
                        it.runs = Some(vec![literal(label.clone())]);
                        it.resolved = Some(label);
                        it.style = Some(TextStyle {
                            color: "#ffffff".into(),
                            ..Default::default()
                        });
                        it.context_sample = Some(s.sample.clone());
                        it.context_area = Some(s.area.clone());
                        it.group = Some("grainlabels".into());
                        measure_item(&mut it);
                        items.push(it);
                        busy.push(r);
                    }
                }
            }
        }
    }
    let mut style = PageItem::new("grainlabels", ItemKind::Group, sheet, [0.0, 0.0, 0.0, 0.0]);
    style.style = Some(TextStyle::default());
    items.push(style);
}
fn apply(
    it: &mut PageItem,
    ov: &ItemOverride,
    template: TemplateId,
    stored: TemplateId,
    all: bool,
) -> Result<(), String> {
    let geo = ov
        .positions
        .get(&template)
        .cloned()
        .or_else(|| {
            (template == stored).then_some(Geometry {
                x: ov.x,
                y: ov.y,
                w: ov.w,
                h: ov.h,
                rotation: ov.rotation,
            })
        })
        .unwrap_or_default();
    let geo_values = [geo.x, geo.y, geo.w, geo.h, geo.rotation];
    if geo_values.into_iter().flatten().any(|v| !v.is_finite()) {
        return Err(format!("{}: geometry must be finite", it.id));
    }
    if geo.w.is_some_and(|v| v < 0.0) || geo.h.is_some_and(|v| v < 0.0) {
        return Err(format!("{}: width and height must be non-negative", it.id));
    }
    if it.id.starts_with("spotmarker.")
        && (geo_values.iter().any(Option::is_some) || ov.group.is_some() || ov.bar_um.is_some())
    {
        return Err(format!(
            "{}: registered spot geometry can only change in Canvas",
            it.id
        ));
    }
    if it.id.starts_with("spotname.") && ov.runs.is_some() {
        return Err(format!(
            "{}: spot names are generated from registered names; edit style or position",
            it.id
        ));
    }
    if it.kind == ItemKind::Marks
        && (geo.x.is_some()
            || geo.y.is_some()
            || geo.w.is_some()
            || geo.h.is_some()
            || geo.rotation.is_some()
            || ov.group.is_some())
    {
        return Err(format!(
            "{}: corner registration marks cannot be moved or resized",
            it.id
        ));
    }
    if let Some(runs) = &ov.runs {
        if it.true_scale {
            return Err(format!(
                "{}: scale labels are generated from the physical size; edit style or bar_um",
                it.id
            ));
        }
        if all && let Some(field) = replaced_fields(it.runs.as_deref().unwrap_or_default(), runs)
            .into_iter().find(|field| field.dependent())
        {
            return Err(format!(
                "{}: {:?} differs between sheets; typed text must apply to THIS sheet, not all sheets",
                it.id, field
            ));
        }
        it.runs = Some(runs.clone());
    }
    if let Some(style) = &ov.style {
        let mut raw = serde_json::to_value(it.style.clone().unwrap_or_default()).unwrap();
        let Some(properties) = style.as_object() else {
            return Err(format!("{}: style must be an object", it.id));
        };
        for (key, value) in properties {
            raw[key] = value.clone();
        }
        let style: TextStyle =
            serde_json::from_value(raw).map_err(|e| format!("{}: invalid style: {e}", it.id))?;
        if !style.size_mm.is_finite()
            || style.size_mm <= 0.0
            || !style.line_height.is_finite()
            || style.line_height < 0.1
        {
            return Err(format!(
                "{}: text size and line height must be positive",
                it.id
            ));
        }
        if !fonts::fonts().iter().any(|f| f.info.id == style.font) {
            return Err(format!("{}: unknown font {}", it.id, style.font));
        }
        it.style = Some(style);
    }
    if let Some(x) = geo.x {
        it.x = x;
    }
    if let Some(y) = geo.y {
        it.y = y;
    }
    if let Some(w) = geo.w {
        it.w = w;
    }
    if let Some(h) = geo.h {
        it.h = h;
    }
    if let Some(r) = geo.rotation {
        it.rotation = Some(r);
    }
    if it.true_scale && geo.rotation.is_some_and(|r| r != 0.0) {
        return Err(format!(
            "{}: true-scale references cannot be rotated",
            it.id
        ));
    }
    if let Some(z) = ov.z {
        it.z = z;
    }
    if let Some(h) = ov.hidden {
        it.hidden = h;
    }
    if let Some(s) = &ov.stroke {
        it.stroke = Some(s.clone());
    }
    if let Some(s) = &ov.fill {
        it.fill = Some(s.clone());
    }
    if let Some(g) = &ov.group {
        it.group = Some(g.clone());
    }
    if let Some(bar) = ov.bar_um {
        if it.kind != ItemKind::Scalebar {
            return Err(format!("{}: only scale bars accept bar_um", it.id));
        }
        if !bar.is_finite() || bar <= 0.0 {
            return Err(format!("{}: bar_um must be positive", it.id));
        }
        it.bar_um = Some(snap_bar(bar));
    }
    it.edited = true;
    Ok(())
}
pub(super) fn band_id(strip: &SheetStrip, band: &SheetBand) -> String {
    if let Some(id) = &band.item_id {
        return id.clone();
    }
    // An untouched zero-key band always retains its saved overrides. In older
    // plans where the strip key aliases another band, only that other band gains a suffix.
    let strip_alias = band.key.split == strip.key.split
        && !strip.bands.iter().any(|b| {
            b.key.grains_hash == band.key.grains_hash && b.key.split == 0 && band.key.split != 0
        });
    let part = if band.key.split == 0 || strip_alias {
        String::new()
    } else {
        format!(".part.{}", band.key.split)
    };
    format!(
        "band.{}.{}.{}{part}",
        strip.area, band.key.grains_hash, strip.key.split
    )
}
fn band_owns_item(strip: &SheetStrip, band: &SheetBand, id: &str) -> bool {
    id.strip_prefix(&band_id(strip, band))
        .is_some_and(|suffix| {
            matches!(
                suffix,
                ".scalebar" | ".spotdot" | ".orientation" | ".orientation.arrow"
            )
        })
}
fn fields_for<'a>(plan: &'a SheetPlan, sheet: usize, item: &PageItem) -> Fields<'a> {
    let id = item
        .id
        .strip_prefix("sample.")
        .or_else(|| item.id.strip_prefix("details."))
        .or_else(|| item.id.strip_prefix("count."));
    let band_area = item
        .id
        .strip_prefix("band.")
        .or_else(|| item.id.strip_prefix("grainlabel."))
        .and_then(|id| id.split_once('.').map(|(a, _)| a));
    let s = plan
        .strips
        .iter()
        .filter(|s| s.sheet + 1 == sheet && !s.hidden)
        .find(|s| {
            if item.id.starts_with("band.") {
                s.bands.iter().any(|b| band_owns_item(s, b, &item.id))
            } else {
                id.or(band_area).is_none_or(|id| id == s.area)
            }
        })
        .or_else(|| plan.strips.iter().find(|s| s.sheet + 1 == sheet));
    let sample = item
        .context_sample
        .clone()
        .unwrap_or_else(|| s.map_or(String::new(), |s| s.sample.clone()));
    let area = item
        .context_area
        .clone()
        .unwrap_or_else(|| s.map_or(String::new(), |s| s.area.clone()));
    let grain_ids: BTreeSet<_> = plan
        .strips
        .iter()
        .filter(|s| {
            s.sheet + 1 == sheet
                && !s.hidden
                && (item.context_sample.is_none() && id.is_none() || s.sample == sample)
        })
        .flat_map(|s| &s.bands)
        .flat_map(|b| &b.grains)
        .collect();
    Fields {
        plan,
        sheet,
        sample,
        area,
        grains: grain_ids.len(),
        k: s.map_or(plan.um_per_mm, |s| {
            sample_k(plan, s) / s.transform.unwrap_or_default().scale
        }),
    }
}
/// Validate the actual rendered plan, including its freshly generated spot items.
/// Hosts must call this after placement/replay and before accepting an export job.
pub fn validate_pages(plan: &SheetPlan) -> Result<(), String> {
    if enabled(plan) {
        for sheet in 1..=plan.sheet_bodies.len() {
            page_validate(plan, None, sheet)?;
        }
    }
    Ok(())
}
/// No planning, image access, PNG encoding or PDF conversion. One sheet only.
pub fn page(plan: &SheetPlan, raw: Option<&Value>, sheet: usize) -> Result<ItemPage, String> {
    page_mode(plan, raw, sheet, 0, true)
}
/// Initial frames keep the map's area boxes; grain dots arrive with the visible page.
pub fn page_frames(plan: &SheetPlan, raw: Option<&Value>, sheet: usize) -> Result<ItemPage, String> {
    page_mode(plan, raw, sheet, 2, true)
}
pub fn page_screen(plan: &SheetPlan, raw: Option<&Value>, sheet: usize) -> Result<ItemPage, String> {
    page_mode(plan, raw, sheet, 1, true)
}
pub fn page_validate(plan: &SheetPlan, raw: Option<&Value>, sheet: usize) -> Result<ItemPage, String> {
    page_mode(plan, raw, sheet, 0, false)
}
fn page_mode(plan: &SheetPlan, raw: Option<&Value>, sheet: usize, screen: u8, render: bool) -> Result<ItemPage, String> {
    crate::layout::print_work::item_page(render);
    if sheet == 0 || sheet > plan.sheet_bodies.len() {
        return Err("invalid sheet (1-based)".into());
    }
    let mut items = defaults(plan, sheet);
    let original_map = items.iter().find(|it| it.id == "map").cloned();
    let key = plan
        .sheet_keys
        .get(sheet - 1)
        .cloned()
        .unwrap_or_else(|| format!("legacy:{sheet}"));
    let mut warnings = Vec::new();
    if let Some(c) = &plan.item_context
        && !c.spots_left_off.is_empty()
    {
        warnings.push(format!(
            "{} placed spots outside printed bands or not visible; ids: {}",
            c.spots_left_off.len(),
            c.spots_left_off.join(", ")
        ));
    }
    let stored = match parse(raw.or(plan.params.print_items.as_ref())) {
        Ok(v) => v,
        Err(reason) if reason.starts_with("Unknown") => {
            warnings.push(reason);
            PrintItems::default()
        }
        Err(reason) => return Err(reason),
    };
    let template = plan.params.template.unwrap_or(stored.template);
    let local = stored.sheets.get(&key);
    // Reserved registered ids remain protected even before the spot placement
    // cache has been populated or when their owner is on a different sheet.
    for (id, ov) in stored
        .all
        .iter()
        .chain(local.into_iter().flat_map(|m| m.iter()))
    {
        if id.starts_with("spotname.") && ov.runs.is_some() {
            return Err(format!(
                "{id}: spot names are generated from registered names; edit style or position"
            ));
        }
        if id.starts_with("spotmarker.")
            && (ov.x.is_some()
                || ov.y.is_some()
                || ov.w.is_some()
                || ov.h.is_some()
                || ov.rotation.is_some()
                || !ov.positions.is_empty()
                || ov.group.is_some()
                || ov.bar_um.is_some())
        {
            return Err(format!(
                "{id}: registered spot geometry can only change in Canvas"
            ));
        }
    }
    let mut ids = BTreeSet::new();
    for item in &items {
        if !ids.insert(item.id.clone()) {
            return Err(format!(
                "duplicate page item id {} on sheet {sheet}",
                item.id
            ));
        }
    }
    for added in &stored.added {
        if added.scope != "all" && added.scope != key {
            continue;
        }
        if !matches!(
            added.kind,
            ItemKind::Text | ItemKind::Line | ItemKind::Rect | ItemKind::Group
        ) {
            return Err(format!(
                "{}: added items must be text, line, rect or group",
                added.id
            ));
        }
        if !ids.insert(added.id.clone()) {
            return Err(format!("duplicate page item id {}", added.id));
        }
        let mut it = PageItem::new(
            &added.id,
            added.kind,
            sheet,
            if added.kind == ItemKind::Group {
                [0.0, 0.0, 0.0, 0.0]
            } else {
                [10.0, 10.0, 50.0, 10.0]
            },
        );
        it.style = Some(TextStyle::default());
        apply(&mut it, &added.properties, template, stored.template, false)?;
        items.push(it);
    }
    for it in &mut items {
        let original_runs = it.runs.clone().unwrap_or_default();
        if let Some(ov) = stored.all.get(&it.id) {
            apply(it, ov, template, stored.template, true)?;
        }
        if let Some(ov) = local.and_then(|l| l.get(&it.id)) {
            apply(it, ov, template, stored.template, false)?;
        }
        fields_for(plan, sheet, it).resolve(it);
        if !stored.added.iter().any(|added| added.id == it.id)
            && !replaced_fields(&original_runs, it.runs.as_deref().unwrap_or_default()).is_empty()
        {
            warnings.push(format!(
                "{}: typed, no longer updates; Use live value",
                it.id
            ));
        }
    }
    // A group is a translated container. Original child positions stay in paper
    // coordinates; nested groups compose translation, visibility and shared style.
    let groups: BTreeMap<_, _> = items
        .iter()
        .filter(|it| it.kind == ItemKind::Group || it.kind == ItemKind::Map)
        .map(|it| (it.id.clone(), it.clone()))
        .collect();
    for it in &mut items {
        let mut seen = BTreeSet::from([it.id.clone()]);
        let mut parent = it.group.clone();
        while let Some(id) = parent {
            if !seen.insert(id.clone()) {
                return Err(format!("{}: cyclic item group", it.id));
            }
            let Some(group) = groups.get(&id) else { break };
            if group.kind == ItemKind::Group {
                if it.kind == ItemKind::Marks && (group.x != 0.0 || group.y != 0.0) {
                    return Err("corner registration marks cannot be moved by a group".into());
                }
                it.x += group.x;
                it.y += group.y;
                it.z = it.z.saturating_add(group.z);
                let patches = stored
                    .added
                    .iter()
                    .filter(|a| a.id == group.id)
                    .filter_map(|a| a.properties.style.as_ref())
                    .chain(stored.all.get(&group.id).and_then(|o| o.style.as_ref()))
                    .chain(
                        local
                            .and_then(|l| l.get(&group.id))
                            .and_then(|o| o.style.as_ref()),
                    );
                for patch in patches {
                    if let Some(own) = &mut it.style {
                        let mut value = serde_json::to_value(&*own).unwrap();
                        for (key, val) in
                            patch.as_object().ok_or("group style must be an object")?
                        {
                            value[key] = val.clone();
                        }
                        *own = serde_json::from_value(value).map_err(|e| e.to_string())?;
                    }
                }
            }
            if group.kind == ItemKind::Map
                && let Some(original) = &original_map
            {
                let sx = group.w / original.w;
                let sy = group.h / original.h;
                it.x = group.x + (it.x - original.x) * sx;
                it.y = group.y + (it.y - original.y) * sy;
                it.w *= sx;
                it.h *= sy;
                if let Some(style) = &mut it.style {
                    style.size_mm *= sx.min(sy);
                }
            }
            it.hidden |= group.hidden;
            parent = group.group.clone();
        }
        fields_for(plan, sheet, it).resolve(it);
    }
    for it in &mut items {
        prepare_scientific(plan, sheet, it);
    }
    // Scientific annotations belong on the bands. Their intentional proximity
    // to grains and each other is never a decoration-overlap warning.
    let scientific = |it: &PageItem| {
        it.id.starts_with("band.")
            || it.id.starts_with("grainlabel.")
            || it.id.starts_with("spotname.")
            || it.id.starts_with("spotmarker.")
            || it.id == "spotnames"
    };
    let bounds = [0.0, 0.0, plan.paper_mm[0], plan.paper_mm[1]];
    let frames: Vec<_> = plan
        .strips
        .iter()
        .filter(|s| s.sheet + 1 == sheet && !s.hidden)
        .map(|s| {
            (
                format!("band.{}.{}.{}", s.area, s.key.grains_hash, s.key.split),
                edit::strip_block(s).rect_mm,
            )
        })
        .collect();
    for i in 0..items.len() {
        if items[i].hidden || items[i].kind == ItemKind::Group || scientific(&items[i]) {
            continue;
        }
        let r = items[i].rect();
        if !contains(bounds, r) {
            warnings.push(format!("{}: outside paper", items[i].id));
        }
        for (id, frame) in &frames {
            if intersects(r, *frame) {
                items[i].overlaps.push(id.clone());
            }
        }
        for j in 0..i {
            if !items[j].hidden
                && items[j].kind != ItemKind::Group
                && !scientific(&items[j])
                && (items[i].edited || items[j].edited)
                && items[i].group.as_deref() != Some(&items[j].id)
                && items[j].group.as_deref() != Some(&items[i].id)
                && !(items[i].group.is_some() && items[i].group == items[j].group)
                && intersects(r, items[j].rect())
            {
                let id = items[j].id.clone();
                items[i].overlaps.push(id);
                let id = items[i].id.clone();
                items[j].overlaps.push(id);
            }
        }
    }
    items.sort_by(|a, b| a.z.cmp(&b.z).then(a.id.cmp(&b.id)));
    let svg = if render { draw(plan, sheet, &items, screen) } else { String::new() };
    Ok(ItemPage {
        sheet,
        key,
        items,
        svg,
        warnings,
    })
}
fn draw_text(s: &mut String, it: &PageItem) {
    let Some(style) = &it.style else { return };
    let font = fonts::select(&style.font, style.bold, style.italic);
    for line in &it.lines {
        if let Some(id) = it.id.strip_prefix("spotname.") {
            // A literal text node preserves the existing spot-label SVG API.
            // Explicit x positions still use the same real glyph advances as PDF.
            let mut x = line.x;
            let mut positions = Vec::new();
            let mut rendered = String::new();
            for c in line.text.chars() {
                let f = fonts::glyph_font(font, c);
                positions.push(format!("{x:.6}"));
                rendered.push(fonts::character(f, c));
                x += fonts::advance(f, c, style.size_mm);
            }
            let _ = write!(
                s,
                "<text data-spot-label=\"{}\" x=\"{}\" y=\"{}\" font-size=\"{}\" font-family=\"{}, DejaVu Sans\" font-weight=\"{}\" font-style=\"{}\" font-kerning=\"none\" style=\"font-variant-ligatures:none\" fill=\"{}\"{}>{}</text>",
                esc(id),
                positions.join(" "),
                line.baseline,
                style.size_mm,
                font.info.family,
                if style.bold { 700 } else { 400 },
                if style.italic { "italic" } else { "normal" },
                esc(&style.color),
                if style.underline {
                    " text-decoration=\"underline\""
                } else {
                    ""
                },
                esc(&rendered)
            );
            continue;
        }
        let _ = write!(
            s,
            "<text x=\"{}\" y=\"{}\" font-size=\"{}\" font-family=\"{}, DejaVu Sans\" font-weight=\"{}\" font-style=\"{}\" font-kerning=\"none\" fill=\"{}\"{}>",
            line.x,
            line.baseline,
            style.size_mm,
            font.info.family,
            if style.bold { 700 } else { 400 },
            if style.italic { "italic" } else { "normal" },
            esc(&style.color),
            if style.underline {
                " text-decoration=\"underline\""
            } else {
                ""
            }
        );
        let mut x = line.x;
        for c in line.text.chars() {
            let f = fonts::glyph_font(font, c);
            let actual = fonts::character(f, c);
            let _ = write!(
                s,
                "<tspan x=\"{x:.6}\" font-family=\"{}\">{}</tspan>",
                f.info.family,
                esc(&actual.to_string())
            );
            x += fonts::advance(f, c, style.size_mm);
        }
        s.push_str("</text>");
    }
}
fn generated_lines(it: &PageItem, text: String, x: f64, y: f64, w: f64, h: f64) -> Vec<TextLine> {
    let mut t = it.clone();
    t.runs = None;
    t.resolved = Some(text);
    t.x = x;
    t.y = y;
    t.w = w;
    t.h = h;
    measure_item(&mut t);
    t.lines
}
fn key_circles(plan: &SheetPlan, sheet: usize, it: &PageItem) -> Vec<(f64, f64, f64)> {
    let k = fields_for(plan, sheet, it).k;
    let fs = it.style.as_ref().map_or(2.2, |s| s.size_mm);
    let mut circles = vec![];
    let mut y = it.y + 3.5;
    for row in styled_spot_rows(&plan.params, k, it.w, it.style.as_ref().unwrap()) {
        let diameter = row.iter().map(|(d, _)| d / k).fold(0.0, f64::max);
        let mut x = it.x;
        for (um, cell) in row {
            circles.push((um, x + cell / 2.0, y + diameter / 2.0));
            x += cell;
        }
        y += diameter + fs * 1.2 + 1.0;
    }
    circles
}
fn prepare_scientific(plan: &SheetPlan, sheet: usize, it: &mut PageItem) {
    if it.id.starts_with("spotmarker.") {
        return;
    }
    if !matches!(
        it.kind,
        ItemKind::Spotkey | ItemKind::Spotdot | ItemKind::Scalebar
    ) {
        return;
    }
    let f = fields_for(plan, sheet, it);
    let k = f.k;
    let fs = it.style.as_ref().map_or(2.2, |s| s.size_mm);
    it.lines.clear();
    if it.kind == ItemKind::Spotkey {
        let old_width = it.w;
        let mixed = plan
            .strips
            .iter()
            .filter(|s| s.sheet + 1 == sheet && !s.hidden)
            .any(|s| (sample_k(plan, s) / s.transform.unwrap_or_default().scale - k).abs() > 1e-7);
        let title = if mixed {
            "Scales differ; see each scale bar"
        } else {
            "LASER SPOT Ø AT PRINT SCALE (µm)"
        };
        it.resolved = Some(title.into());
        it.lines.extend(generated_lines(
            it,
            title.into(),
            it.x,
            it.y,
            it.w,
            fs * 1.2,
        ));
        if !mixed {
            for (um, cx, cy) in key_circles(plan, sheet, it) {
                let d = um / k;
                let text = fmt_num(um);
                let style = it.style.as_ref().unwrap();
                let w = fonts::measure(&text, &style.font, fs, style.bold, style.italic);
                it.lines.extend(generated_lines(
                    it,
                    text,
                    cx - w / 2.0,
                    cy + d / 2.0 + 0.5,
                    w + 0.01,
                    fs * 1.3,
                ));
                it.w = it.w.max(cx + d / 2.0 - it.x);
                it.h = it.h.max(cy + d / 2.0 + 0.5 + fs * 1.3 - it.y);
            }
        }
        if it.w > old_width + 1e-7 {
            prepare_scientific(plan, sheet, it);
        }
    } else {
        let um = it.bar_um.unwrap_or(25.0);
        let length = um / k;
        let text = format!("{} µm", fmt_num(um));
        it.resolved = Some(text.clone());
        it.w = it.w.max(length).max(fonts::measure(
            &text,
            &it.style.as_ref().unwrap().font,
            fs,
            it.style.as_ref().unwrap().bold,
            it.style.as_ref().unwrap().italic,
        ));
        it.h = it.h.max(if it.kind == ItemKind::Spotdot {
            length + 0.5 + fs * 1.3
        } else {
            fs * 1.3 + 1.4
        });
        it.lines = generated_lines(it, text, it.x, it.y, it.w, fs * 1.3);
    }
}
fn draw(plan: &SheetPlan, sheet: usize, items: &[PageItem], screen: u8) -> String {
    let [w, h] = plan.paper_mm;
    let mut s = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{w}mm\" height=\"{h}mm\" viewBox=\"0 0 {w} {h}\"><g data-page-items=\"{sheet}\">"
    );
    for it in items.iter().filter(|it| !it.hidden) {
        let _ = write!(
            s,
            "<g data-page-item=\"{}\" aria-label=\"{}\"{}>",
            esc(&it.id),
            esc(it.resolved.as_deref().unwrap_or("")),
            it.rotation
                .filter(|v| *v != 0.0)
                .map_or(String::new(), |v| format!(
                    " transform=\"rotate({v} {} {})\"",
                    it.x, it.y
                ))
        );
        if it.id.ends_with(".orientation") {
            let rotation = plan
                .strips
                .iter()
                .filter(|s| s.sheet + 1 == sheet)
                .find(|s| s.bands.iter().any(|b| band_owns_item(s, b, &it.id)))
                .and_then(|s| s.transform)
                .map_or(0.0, |t| t.rotation_deg);
            let _ = write!(
                s,
                "<g data-orientation=\"{rotation}\" aria-label=\"mount +y\">"
            );
        }
        if matches!(
            it.kind,
            ItemKind::Scalebar | ItemKind::Spotdot | ItemKind::Grainlabel
        ) {
            let r = it.rect();
            let _ = write!(
                s,
                "<g data-annotation-box=\"{:.5} {:.5} {:.5} {:.5}\"/>",
                r[0], r[1], r[2], r[3]
            );
        }
        let stroke = esc(it.stroke.as_deref().unwrap_or("#777777"));
        let fill = esc(it.fill.as_deref().unwrap_or("none"));
        let (x, y, w, h) = (it.x, it.y, it.w, it.h);
        match it.kind {
            ItemKind::Text | ItemKind::Grainlabel => {
                if it.id.starts_with("spotname.") {
                    draw_placed_name(&mut s, plan, sheet, it);
                } else {
                    draw_text(&mut s, it);
                }
            }
            ItemKind::Line => {
                let _ = write!(
                    s,
                    "<path d=\"M{x} {y} l{w} {h}\" stroke=\"{stroke}\" stroke-width=\"0.2\"/>"
                );
                if it.id.ends_with(".orientation.arrow") {
                    let _ = write!(
                        s,
                        "<path d=\"M{} {} l-1 -1.5 m1 1.5 l1 -1.5\" stroke=\"{stroke}\" fill=\"none\" stroke-width=\"0.2\"/>",
                        x + w,
                        y + h
                    );
                }
            }
            ItemKind::Rect | ItemKind::Map => {
                let _ = write!(
                    s,
                    "<rect x=\"{x}\" y=\"{y}\" width=\"{w}\" height=\"{h}\" fill=\"{fill}\" stroke=\"{stroke}\" stroke-width=\"0.2\"/>"
                );
                if screen == 2 { s.push_str("</g>"); continue; }
                if let Some(area) = it.id.strip_prefix("map.area.")
                    && let Some(ctx) = &plan.item_context
                    && let Some(a) = ctx.areas.iter().find(|a| a.id == area)
                {
                    for g in ctx.grains.get(area).into_iter().flatten() {
                        let b = arrange::bounds(a.mount_to_display, g.bbox_um);
                        let gx = x + b[0] / a.size_um[0] * w;
                        let gy = y + b[1] / a.size_um[1] * h;
                        let gw = (b[2] - b[0]) / a.size_um[0] * w;
                        let gh = (b[3] - b[1]) / a.size_um[1] * h;
                        let dot = if fill == "#222222" {
                            "#eeeeee"
                        } else {
                            "#888888"
                        };
                        if screen > 0 {
                            let _ = write!(s, "<ellipse cx=\"{:.3}\" cy=\"{:.3}\" rx=\"{:.3}\" ry=\"{:.3}\" fill=\"{dot}\"/>", gx+gw/2.0, gy+gh/2.0, gw/2.0, gh/2.0);
                            continue;
                        }
                        let _ = write!(
                            s,
                            "<ellipse cx=\"{}\" cy=\"{}\" rx=\"{}\" ry=\"{}\" fill=\"{dot}\"/>",
                            gx + gw / 2.0,
                            gy + gh / 2.0,
                            gw / 2.0,
                            gh / 2.0
                        );
                    }
                }
            }
            ItemKind::Marks => {
                let cx = x + w / 2.0;
                let cy = y + h / 2.0;
                let _ = write!(
                    s,
                    "<circle cx=\"{cx}\" cy=\"{cy}\" r=\"1.1\" fill=\"none\" stroke=\"{stroke}\" stroke-width=\"0.15\"/><path d=\"M{x} {cy} h{w} M{cx} {y} v{h}\" stroke=\"{stroke}\" stroke-width=\"0.15\"/>"
                );
            }
            ItemKind::Scalebar | ItemKind::Spotdot if it.id.starts_with("spotmarker.") => {
                if let Some(marker) = plan
                    .item_context
                    .as_ref()
                    .and_then(|c| c.spot_pages.iter().find(|p| p.sheet == sheet))
                    .and_then(|p| {
                        p.markers
                            .iter()
                            .find(|m| it.id == format!("spotmarker.{}", m.id))
                    })
                {
                    draw_placed_marker(&mut s, marker);
                }
            }
            ItemKind::Scalebar | ItemKind::Spotdot => {
                let k = fields_for(plan, sheet, it).k;
                let um = it.bar_um.unwrap_or(25.0);
                let length = um / k;
                let color = esc(it.style.as_ref().map_or("#ffffff", |s| s.color.as_str()));
                if it.kind == ItemKind::Scalebar {
                    let dot = if plan.params.spot_sizes_um.contains(&25.0) {
                        25.0
                    } else {
                        plan.params.spot_sizes_um.first().copied().unwrap_or(25.0)
                    };
                    let by = y + h - 0.6 - dot / k / 2.0;
                    let x = x + (w - length) / 2.0;
                    let f = fields_for(plan, sheet, it);
                    let base = plan
                        .sample_scales
                        .get(&f.sample)
                        .map_or(plan.um_per_mm, |s| s.um_per_mm);
                    let scale = base / k;
                    // Preserve the source-scale path coordinates and expose the physical
                    // value for existing editors; the group transform draws actual mm.
                    let strips: Vec<_> = plan
                        .strips
                        .iter()
                        .filter(|s| s.sheet + 1 == sheet && !s.hidden)
                        .collect();
                    let first = strips.first().and_then(|s| {
                        s.bands
                            .first()
                            .map(|b| format!("{}.scalebar", band_id(s, b)))
                    });
                    let shared = strips.first().map_or(k, |s| {
                        sample_k(plan, s) / s.transform.unwrap_or_default().scale
                    });
                    let mixed = strips.iter().any(|s| {
                        (sample_k(plan, s) / s.transform.unwrap_or_default().scale - shared).abs()
                            > 1e-7
                    });
                    // Historical SVG consumers identify the shared page key with
                    // data-scale-um; data-bar-um identifies every physical bar.
                    let legacy = if mixed || first.as_deref() == Some(&it.id) {
                        format!(r#" data-scale-um="{um}""#)
                    } else {
                        String::new()
                    };
                    let source_length = length / scale;
                    let cap_y = -0.6 / scale;
                    let cap_h = 1.2 / scale;
                    let pen = 0.25 / scale;
                    let _ = write!(
                        s,
                        r#"<g{legacy} transform="matrix({scale} 0 0 {scale} {x} {by})"><path d="M0 0 h{source_length}" data-bar-um="{um}" fill="none" stroke="{color}" stroke-width="{pen}"/><path d="M0 {cap_y} v{cap_h} M{source_length} {cap_y} v{cap_h}" fill="none" stroke="{color}" stroke-width="{pen}"/>"#
                    );
                    // Keep the label with its physical bar for SVG consumers. Text
                    // coordinates are already in page mm, so undo the path transform.
                    let _ = write!(
                        s,
                        r#"<g transform="matrix({inv} 0 0 {inv} {tx} {ty})">"#,
                        inv = 1.0 / scale,
                        tx = -x / scale,
                        ty = -by / scale
                    );
                    draw_text(&mut s, it);
                    s.push_str("</g></g>");
                } else {
                    let r = length / 2.0;
                    let _ = write!(
                        s,
                        "<circle data-spot-um=\"{um}\" cx=\"{}\" cy=\"{}\" r=\"{r}\" fill=\"{color}\"/>",
                        x + w / 2.0,
                        y + h - 0.6 - r
                    );
                }
                if it.kind == ItemKind::Spotdot {
                    draw_text(&mut s, it);
                }
            }
            ItemKind::Spotkey => {
                let f = fields_for(plan, sheet, it);
                let mixed = plan
                    .strips
                    .iter()
                    .filter(|s| s.sheet + 1 == sheet && !s.hidden)
                    .any(|s| {
                        (sample_k(plan, s) / s.transform.unwrap_or_default().scale - f.k).abs()
                            > 1e-7
                    });
                if !mixed {
                    for (um, cx, cy) in key_circles(plan, sheet, it) {
                        let r = um / f.k / 2.0;
                        let _ = write!(
                            s,
                            "<circle data-spot-um=\"{um}\" cx=\"{cx}\" cy=\"{cy}\" r=\"{r}\" fill=\"none\" stroke=\"{stroke}\" stroke-width=\"0.2\"/>"
                        );
                    }
                }
                draw_text(&mut s, it);
            }
            ItemKind::Group => (),
        }
        if it.id.ends_with(".orientation") {
            s.push_str("</g>");
        }
        s.push_str("</g>");
    }
    s.push_str("</g></svg>");
    s
}
/// Overlay inner markup; the outer document owns the shared @font-face bytes.
pub fn inner(svg: &str) -> &str {
    svg.split_once('>')
        .map_or("", |(_, s)| s.strip_suffix("</svg>").unwrap_or(s))
}
/// Largest unobstructed rectangular body shared by the automatic pages. Using
/// one body keeps sample scales coherent. Hand-edited/locked pages are excluded.
fn fitted_rect(plan: &SheetPlan) -> Result<Option<[f64; 4]>, String> {
    let protected = |sheet: usize| {
        plan.locked_sheets.contains(&sheet)
            || plan.edited_sheets.contains(&sheet)
            || plan.strips.iter().any(|s| s.sheet == sheet && s.locked)
    };
    let mut bodies = plan.sheet_bodies.iter().filter(|b| !protected(b.sheet - 1));
    let Some(first) = bodies.next() else {
        return Ok(None);
    };
    let mut body = first.body_rect_mm;
    for b in bodies {
        body = [
            body[0].max(b.body_rect_mm[0]),
            body[1].max(b.body_rect_mm[1]),
            body[2].min(b.body_rect_mm[2]),
            body[3].min(b.body_rect_mm[3]),
        ];
    }
    let mut obstacles = Vec::new();
    for sheet in 1..=plan.sheet_bodies.len() {
        if protected(sheet - 1) {
            continue;
        }
        for it in page_validate(plan, None, sheet)?.items {
            if !it.hidden
                && it.edited
                && !it.id.starts_with("band.")
                && !it.id.starts_with("grainlabel.")
                && !matches!(it.kind, ItemKind::Group | ItemKind::Marks)
            {
                let r = it.rect();
                let r = [
                    r[0].max(body[0]),
                    r[1].max(body[1]),
                    r[2].min(body[2]),
                    r[3].min(body[3]),
                ];
                if r[0] < r[2] && r[1] < r[3] {
                    obstacles.push(r);
                }
            }
        }
    }
    if obstacles.is_empty() {
        return Ok(None);
    }
    obstacles.sort_by(|a, b| {
        a.iter()
            .zip(b)
            .map(|(a, b)| a.total_cmp(b))
            .find(|c| !c.is_eq())
            .unwrap_or(Ordering::Equal)
    });
    obstacles.dedup();
    let mut ys = vec![body[1], body[3]];
    for r in &obstacles {
        ys.extend([r[1], r[3]]);
    }
    ys.sort_by(f64::total_cmp);
    ys.dedup();
    let mut best: Option<([f64; 4], f64)> = None;
    for (i, &top) in ys.iter().enumerate() {
        for &bottom in &ys[i + 1..] {
            if bottom - top < 10.0 {
                continue;
            }
            let mut intervals: Vec<_> = obstacles
                .iter()
                .filter(|r| r[1] < bottom - 1e-8 && r[3] > top + 1e-8)
                .map(|r| [r[0], r[2]])
                .collect();
            intervals.sort_by(|a, b| a[0].total_cmp(&b[0]));
            let mut x = body[0];
            intervals.push([body[2], body[2]]);
            for r in intervals {
                if r[0] - x >= 10.0 {
                    let area = (r[0] - x) * (bottom - top);
                    if best.is_none_or(|b| area > b.1 + 1e-7) {
                        best = Some(([x, top, r[0], bottom], area));
                    }
                }
                x = x.max(r[1]);
            }
        }
    }
    best.map(|(r, _)| Some(r))
        .ok_or_else(|| "Page items leave no readable grain body (minimum 10 mm by 10 mm)".into())
}
/// Explicit fit/zone replanning. Protected page contents and keys remain exact.
/// No pixels are read here. All grain membership is passed through planner 3.
pub fn reflow(
    plan: &SheetPlan,
    areas: &[SheetArea],
    grains: &BTreeMap<String, Vec<Grain>>,
    own: &Ownership,
) -> Result<SheetPlan, String> {
    let stored = parse(plan.params.print_items.as_ref())?;
    let fitted = if stored.fit_grains_around_items {
        fitted_rect(plan)?
    } else {
        None
    };
    if fitted.is_none() && stored.zone.is_none() {
        return Ok(plan.clone());
    }
    let protected: BTreeSet<_> = plan
        .sheet_bodies
        .iter()
        .filter(|b| {
            plan.locked_sheets.contains(&(b.sheet - 1))
                || plan.edited_sheets.contains(&(b.sheet - 1))
                || plan
                    .strips
                    .iter()
                    .any(|s| s.sheet + 1 == b.sheet && s.locked)
        })
        .map(|b| b.sheet - 1)
        .collect();
    let retained_ids: BTreeSet<_> = plan
        .strips
        .iter()
        .filter(|s| protected.contains(&s.sheet))
        .flat_map(|s| {
            s.bands
                .iter()
                .flat_map(|b| b.grains.iter().map(|id| (s.area.clone(), *id)))
        })
        .collect();
    let mut source = grains.clone();
    for (area, gs) in &mut source {
        gs.retain(|g| {
            !retained_ids.contains(&(area.clone(), g.id))
                && !plan
                    .unplaced
                    .iter()
                    .any(|u| u.area == *area && u.grain == g.id)
        });
    }
    let mut parameters = plan.params.clone();
    let mut fitted_items = stored.clone();
    fitted_items.fit_grains_around_items = false;
    if let Some(rect_mm) = fitted {
        fitted_items
            .zone
            .get_or_insert_with(Zone::default)
            .positions
            .insert(
                plan.params.template.unwrap_or_default(),
                ZonePosition { rect_mm },
            );
    }
    parameters.print_items = Some(serde_json::to_value(fitted_items).map_err(|e| e.to_string())?);
    // Calling the planner's internal entry avoids another fit pass.
    let mut fresh = super::automatic::plan(&parameters, areas, &source, own, &plan.meta);
    fresh.item_context = Some(context(areas, grains));
    assign_keys(&mut fresh);
    fresh.params.print_items = plan.params.print_items.clone();
    if protected.is_empty() {
        return Ok(fresh);
    }
    let mut result = plan.clone();
    result.strips.retain(|s| protected.contains(&s.sheet));
    let mut slots: Vec<_> = (0..plan.sheet_bodies.len())
        .filter(|s| !protected.contains(s))
        .collect();
    while slots.len() < fresh.sheet_bodies.len() {
        slots.push(result.sheet_bodies.len());
        result.sheet_bodies.push(first_body(plan));
        result.sheet_keys.push(new_page_key(&mut fresh));
    }
    for (i, b) in fresh.sheet_bodies.iter().enumerate() {
        let slot = slots[i];
        let mut body = b.clone();
        body.sheet = slot + 1;
        result.sheet_bodies[slot] = body;
        if slot >= plan.sheet_keys.len() {
            let key = fresh.sheet_keys[i].clone();
            result.sheet_keys[slot] = if result
                .sheet_keys
                .iter()
                .enumerate()
                .any(|(j, k)| j != slot && *k == key)
            {
                new_page_key(&mut result)
            } else {
                key
            };
        }
    }
    for (sample, k) in &fresh.sample_scales {
        if !result.strips.iter().any(|s| s.sample == *sample) {
            result.sample_scales.insert(sample.clone(), k.clone());
        }
    }
    for source_strip in &fresh.strips {
        let mut s = source_strip.clone();
        let fitted_k = sample_k(&fresh, source_strip);
        let base_k = sample_k(&result, &s);
        // Protected pages retain their original shared scale. Rebase new local
        // geometry and use a section transform when the same sample now fits
        // another scale on an automatic page.
        if (base_k - fitted_k).abs() > 1e-10 {
            let ratio = fitted_k / base_k;
            for d in &mut s.size_mm {
                *d *= ratio;
            }
            if let Some(top) = &mut s.image_top_mm {
                *top *= ratio;
            }
            for band in &mut s.bands {
                band.offset_mm *= ratio;
            }
            s.section_um_per_mm = Some(fitted_k);
            s.transform = Some(arrange::PieceTransform {
                scale: base_k / fitted_k,
                rotation_deg: 0.0,
            });
        }
        s.sheet = slots[source_strip.sheet];
        result.strips.push(s);
    }
    result.targets = fresh.targets.clone();
    for s in &result.strips {
        for b in &s.bands {
            let ids = result.targets.entry(s.area.clone()).or_default();
            for id in &b.grains {
                if !ids.contains(id) {
                    ids.push(*id);
                }
            }
        }
    }
    result.item_context = Some(context(areas, grains));
    result.lines = None;
    result.cut_stats.grains = result.targets.values().map(Vec::len).sum();
    Ok(result)
}
fn first_body(plan: &SheetPlan) -> SheetBody {
    plan.sheet_bodies[0].clone()
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct SpotMarker {
    pub id: String,
    pub occurrence: String,
    pub shape: super::super::labels::Marker,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct SpotPage {
    pub sheet: usize,
    pub markers: Vec<SpotMarker>,
    pub report: super::super::labels::Report,
}
fn spot_text_size(text: &str, size: f64) -> [f64; 2] {
    [
        fonts::measure(text, "plex-sans", size, false, false) + 0.8,
        size * 1.2 + 0.5,
    ]
}
/// Slow placement is cached in the returned plan. Item-only redraw reads this
/// display geometry and never runs the label solver or touches source pixels.
pub fn prepare_spots(
    plan: &mut SheetPlan,
    areas: &[SheetArea],
    grains: &BTreeMap<String, Vec<Grain>>,
) {
    prepare_spots_page(plan, areas, grains, None);
}

/// Compute project-wide visibility in the same serial anchor-claim order, without
/// polygons, text placement or page frames. Zero denotes no placement page.
pub fn prepare_spot_coverage(plan: &mut SheetPlan, areas: &[SheetArea], grains: &BTreeMap<String, Vec<Grain>>) {
    prepare_spots_page(plan, areas, grains, Some(0));
}

/// A screen page needs placement only for its own labels. Other bands still
/// claim anchors in the same order, preserving once-only spot ownership.
pub fn prepare_spots_page(plan: &mut SheetPlan, areas: &[SheetArea], grains: &BTreeMap<String, Vec<Grain>>, only: Option<usize>) {
    use super::super::labels;
    if !enabled(plan) {
        return;
    }
    let Some(context) = plan.item_context.as_mut() else {
        return;
    };
    if let Some(sheet) = only {context.spot_pages.retain(|p|p.sheet != sheet);} else {context.spot_pages.clear();}
    context.spots_left_off.clear();
    if plan.params.spots == SpotsMode::None {
        return;
    }
    let Some(spots) = plan.print_spots.as_ref() else {
        return;
    };
    let mut seen = BTreeSet::new();
    let mut pages = Vec::new();
    for sheet in 1..=plan.sheet_bodies.len() {
        let body = plan.sheet_bodies[sheet - 1].body_rect_mm;
        // An impossible scale/key can consume the entire page. Keep that
        // invalid geometry for the export audit; there is no label surface to
        // clamp into. Unprinted spots remain in the named left-off report.
        if body.iter().any(|v| !v.is_finite()) || body[0] >= body[2] || body[1] >= body[3] {
            continue;
        }
        let mut page = labels::Page::new(body);
        page.measure_text = Some(spot_text_size);
        for strip in plan
            .strips
            .iter()
            .filter(|s| !s.hidden && s.sheet + 1 == sheet)
        {
            let Some(area) = areas.iter().find(|a| a.rec.id == strip.area) else {
                continue;
            };
            for band in &strip.bands {
                let image = labels::Image {
                    area: &strip.area,
                    occurrence: serde_json::to_string(&(
                        &band.key.area,
                        &band.key.grains_hash,
                        band.key.split,
                    ))
                    .unwrap(),
                    crop: band.mosaic_rect_um,
                    display_to_paper: arrange::band_transform(strip, band, sample_k(plan, strip))
                        .mount_to_paper,
                    mount_to_display: area.img.image_transform(),
                    edits: area.img.edits,
                    repeated: Vec::new(),
                };
                page.image(
                    &image,
                    spots.iter().filter(|spot| {
                        if seen.contains(&spot.id) || spot.area_id != strip.area {
                            return false;
                        }
                        spot.grain_id.is_none_or(|id| band.grains.contains(&id))
                    }),
                );
                // Page::image verifies crop, visibility and physical diameter.
                for anchor in &page.anchors {
                    if let Ok(id) = anchor.spot_id.parse::<uuid::Uuid>() {
                        seen.insert(id);
                    }
                }
                if only.is_some_and(|target| target != sheet) {continue;}
                for grain in grains
                    .get(&strip.area)
                    .into_iter()
                    .flatten()
                    .filter(|g| intersects(g.bbox_um, band.mosaic_rect_um))
                {
                    page.grain(&image, &grain.polygon_um);
                }
            }
        }
        if only.is_some_and(|target| target != sheet) || page.anchors.is_empty() {
            continue;
        }
        pages.push((sheet,page));
    }
    // Claim anchors in the established serial order, then solve independent
    // pages on native workers. par_into_map remains serial on wasm; collection order
    // and all label/registration bytes remain identical.
    let placed=crate::util::par_into_map(pages,|(sheet,mut page)| {
        let earlier=crate::layout::print_work::take();
        if let Ok(items) = self::page(plan, None, sheet) {
            labels::decorations(&items.svg, &mut page);
            if plan.params.spot_names == SpotNames::Short {
                shorten_spot_names(&mut page, &items.items, plan, sheet);
            }
        }
        let mut options = plan.print_labels.clone().unwrap_or_default();
        // The templates' default is readable; an explicit user size can be smaller.
        if options.size_mm == 0.0 {
            options.size_mm = 2.4;
        }
        crate::layout::print_work::label_page();
        let (page, mut report) = labels::place_background(page, &options);
        report.sheet = sheet;
        let markers = page
            .anchors
            .into_iter()
            .map(|a| SpotMarker {
                id: a.spot_id,
                occurrence: a.occurrence,
                shape: a.marker,
            })
            .collect();
        let result=SpotPage {
            sheet,
            markers,
            report,
        };
        let work=crate::layout::print_work::take();
        crate::layout::print_work::add(earlier);
        (result,work)
    });
    let pages:Vec<_>=placed.into_iter().map(|(page,work)|{crate::layout::print_work::add(work);page}).collect();
    let context = plan.item_context.as_mut().unwrap();
    context.spots_left_off = spots
        .iter()
        .filter(|s| !seen.contains(&s.id))
        .map(|s| s.id.to_string())
        .collect();
    context.spot_pages.extend(pages);
    context.spot_pages.sort_by_key(|p|p.sheet);
}
/// Shortening is display-only and sheet-local. A hidden, clipped or typed-over
/// sample heading cannot justify removing that sample from a spot's name.
fn shorten_spot_names(
    page: &mut super::super::labels::Page,
    items: &[PageItem],
    plan: &SheetPlan,
    sheet: usize,
) {
    let samples: BTreeSet<_> = plan
        .strips
        .iter()
        .filter(|s| !s.hidden && s.sheet + 1 == sheet)
        .map(|s| s.sample.as_str())
        .filter(|sample| {
            !sample.is_empty()
                && items.iter().any(|it| {
                    !it.hidden
                        && (it.id.starts_with("sample.") || it.id == "on.this.sheet.sample")
                        && it
                            .lines
                            .iter()
                            .map(|l| l.text.as_str())
                            .collect::<Vec<_>>()
                            .join(" ")
                            == *sample
                })
        })
        .collect();
    let proposed: Vec<_> = page
        .anchors
        .iter()
        .map(|a| {
            let sample = plan
                .print_spots
                .as_ref()
                .and_then(|spots| spots.iter().find(|s| s.id.to_string() == a.spot_id))
                .and_then(|spot| {
                    plan.strips.iter().find(|s| {
                        !s.hidden
                            && s.sheet + 1 == sheet
                            && s.area == spot.area_id
                            && spot
                                .grain_id
                                .is_none_or(|id| s.bands.iter().any(|b| b.grains.contains(&id)))
                    })
                })
                .map(|s| s.sample.as_str());
            sample
                .filter(|s| samples.contains(s))
                .and_then(|s| a.name.strip_prefix(s))
                .filter(|suffix| suffix.starts_with([' ', '-', '_', ':']))
                .map(|suffix| suffix.trim_start_matches([' ', '-', '_', ':']))
                .map(|suffix| {
                    suffix
                        .rsplit_once('-')
                        .map_or(suffix, |(_, last)| last)
                        .trim()
                })
                .filter(|short| !short.is_empty())
                .unwrap_or(&a.name)
                .to_string()
        })
        .collect();
    let mut counts = BTreeMap::new();
    for name in &proposed {
        *counts.entry(name.as_str()).or_insert(0) += 1;
    }
    for (anchor, short) in page.anchors.iter_mut().zip(&proposed) {
        if counts[short.as_str()] == 1 {
            anchor.name = short.clone();
        }
    }
}
fn marker_rect(shape: &super::super::labels::Marker) -> [f64; 4] {
    use super::super::labels::Marker;
    match shape {
        Marker::Circle([x, y], r) => [x - r, y - r, x + r, y + r],
        Marker::Line([x, y], [u, v], r) => {
            [x.min(*u) - r, y.min(*v) - r, x.max(*u) + r, y.max(*v) + r]
        }
        Marker::Polygon(p) => p.iter().fold(
            [
                f64::INFINITY,
                f64::INFINITY,
                f64::NEG_INFINITY,
                f64::NEG_INFINITY,
            ],
            |r, p| {
                [
                    r[0].min(p[0]),
                    r[1].min(p[1]),
                    r[2].max(p[0]),
                    r[3].max(p[1]),
                ]
            },
        ),
    }
}
fn placed_items(plan: &SheetPlan, sheet: usize, items: &mut Vec<PageItem>) {
    if plan.params.spots == SpotsMode::None {
        return;
    }
    let Some(page) = plan
        .item_context
        .as_ref()
        .and_then(|c| c.spot_pages.iter().find(|p| p.sheet == sheet))
    else {
        return;
    };
    let mut group = PageItem::new("spotnames", ItemKind::Group, sheet, [0.0; 4]);
    group.style = Some(TextStyle::default());
    items.push(group);
    for marker in &page.markers {
        let r = marker_rect(&marker.shape);
        let mut item = PageItem::new(
            format!("spotmarker.{}", marker.id),
            ItemKind::Spotdot,
            sheet,
            [r[0], r[1], r[2] - r[0], r[3] - r[1]],
        );
        item.true_scale = true;
        item.z = 20;
        items.push(item);
    }
    for label in &page.report.labels {
        let r = label.box_mm;
        let mut item = PageItem::new(
            format!("spotname.{}", label.spot_id),
            ItemKind::Text,
            sheet,
            [r[0], r[1], r[2] - r[0], r[3] - r[1]],
        );
        item.resolved = Some(label.name.clone());
        item.group = Some("spotnames".into());
        item.z = 21;
        item.style = Some(TextStyle {
            size_mm: page.report.size_mm,
            color: "#ffffff".into(),
            ..Default::default()
        });
        measure_item(&mut item);
        items.push(item);
    }
}
fn draw_placed_marker(svg: &mut String, marker: &SpotMarker) {
    use super::super::labels::Marker;
    let _ = write!(
        svg,
        "<g data-spot-marker=\"{}\" fill=\"none\" stroke=\"#333333\" stroke-width=\"0.36\">",
        esc(&marker.id)
    );
    let mut shape = String::new();
    match &marker.shape {
        Marker::Circle([x, y], r) => {
            let _ = write!(shape, "<circle cx=\"{x}\" cy=\"{y}\" r=\"{r}\"/>");
        }
        Marker::Line([x, y], [u, v], r) => {
            let _ = write!(
                shape,
                "<path d=\"M{x} {y} L{u} {v}\" stroke-width=\"{}\" stroke-linecap=\"round\"/>",
                2.0 * r
            );
        }
        Marker::Polygon(points) => {
            let points = points
                .iter()
                .map(|p| format!("{},{}", p[0], p[1]))
                .collect::<Vec<_>>()
                .join(" ");
            let _ = write!(shape, "<polygon points=\"{points}\"/>");
        }
    }
    let light = if let Marker::Line(_, _, r) = &marker.shape {
        shape.replace(
            &format!("stroke-width=\"{}\"", 2.0 * r),
            &format!("stroke-width=\"{}\"", (2.0 * r - 0.18).max(2.0 * r * 0.6)),
        )
    } else {
        shape.clone()
    };
    svg.push_str(&shape);
    let _ = write!(
        svg,
        "<g stroke=\"white\" stroke-width=\"0.18\">{light}</g></g>"
    );
}
fn draw_placed_name(svg: &mut String, plan: &SheetPlan, sheet: usize, item: &PageItem) {
    let Some(id) = item.id.strip_prefix("spotname.") else {
        return;
    };
    let Some(label) = plan
        .item_context
        .as_ref()
        .and_then(|c| c.spot_pages.iter().find(|p| p.sheet == sheet))
        .and_then(|p| p.report.labels.iter().find(|l| l.spot_id == id))
    else {
        return;
    };
    let mut points = label.leader.clone();
    if item.edited
        || (item.x - label.box_mm[0]).abs() > 1e-7
        || (item.y - label.box_mm[1]).abs() > 1e-7
    {
        let p = label.anchor_mm;
        let target = [
            p[0].clamp(item.x, item.x + item.w),
            p[1].clamp(item.y, item.y + item.h),
        ];
        let start = plan
            .item_context
            .as_ref()
            .and_then(|c| c.spot_pages.iter().find(|p| p.sheet == sheet))
            .and_then(|p| p.markers.iter().find(|m| m.id == id))
            .map_or(p, |m| match &m.shape {
                super::super::labels::Marker::Circle(_, r) => {
                    let d = (target[0] - p[0]).hypot(target[1] - p[1]);
                    if d > *r {
                        [
                            p[0] + (target[0] - p[0]) * r / d,
                            p[1] + (target[1] - p[1]) * r / d,
                        ]
                    } else {
                        p
                    }
                }
                _ => label.leader.first().copied().unwrap_or(p),
            });
        points = vec![start, target];
    }
    if points.len() > 1 {
        let n = points.len();
        let prev = points[n - 2];
        let end = points[n - 1];
        let length = (end[0] - prev[0]).hypot(end[1] - prev[1]);
        let gap = 0.3_f64.min(length * 0.4);
        if length > 0.0 {
            points[n - 1] = [
                end[0] + (prev[0] - end[0]) * gap / length,
                end[1] + (prev[1] - end[1]) * gap / length,
            ];
        }
        let angle = item.rotation.unwrap_or(0.0);
        if angle != 0.0 {
            let _ = write!(
                svg,
                "<g transform=\"rotate({} {} {})\">",
                -angle, item.x, item.y
            );
        }
        let d = points
            .iter()
            .enumerate()
            .map(|(i, p)| format!("{}{} {}", if i == 0 { "M" } else { "L" }, p[0], p[1]))
            .collect::<Vec<_>>()
            .join(" ");
        let _ = write!(
            svg,
            "<g data-spot-leader=\"{}\" fill=\"none\"><path d=\"{d}\" stroke=\"#222222\" stroke-width=\"0.42\"/><path d=\"{d}\" stroke=\"white\" stroke-width=\"0.20\"/></g>",
            esc(id)
        );
        if angle != 0.0 {
            svg.push_str("</g>");
        }
    }
    let _ = write!(
        svg,
        "<g data-spot-label-box=\"{}\" data-occurrence=\"{}\" stroke=\"#333333\" stroke-width=\"0.55\" paint-order=\"stroke fill\" stroke-linejoin=\"round\">",
        esc(id),
        esc(&label.occurrence)
    );
    draw_text(svg, item);
    svg.push_str("</g>");
}

#[cfg(test)]
mod live_field_tests {
    use super::*;
    macro_rules! field_test {
        ($name:ident, $variant:ident, $dependent:expr) => {
            #[test]
            fn $name() {
                let field = FieldName::$variant;
                assert_eq!(field.dependent(), $dependent);
                let before = vec![TextRun::Field { field }, literal(" / "), TextRun::Field { field }];
                let after = vec![literal("Invented value / "), TextRun::Field { field }];
                let mut item = PageItem::new("invented", ItemKind::Text, 1, [8.0, 8.0, 50.0, 10.0]);
                item.runs = Some(before.clone());
                let mut style_only = ItemOverride::default();
                style_only.x = Some(20.0);
                style_only.style = Some(serde_json::json!({"bold": true}));
                apply(&mut item, &style_only, TemplateId::Strip, TemplateId::Strip, true).unwrap();
                assert!(replaced_fields(&before, item.runs.as_deref().unwrap()).is_empty());
                let typed = ItemOverride { runs: Some(after.clone()), ..Default::default() };
                assert_eq!(apply(&mut item.clone(), &typed, TemplateId::Strip, TemplateId::Strip, true).is_err(), $dependent);
                apply(&mut item, &typed, TemplateId::Strip, TemplateId::Strip, false).unwrap();
                assert!(!replaced_fields(&before, item.runs.as_deref().unwrap()).is_empty());
                let live = ItemOverride { runs: Some(before.clone()), ..Default::default() };
                apply(&mut item, &live, TemplateId::Strip, TemplateId::Strip, false).unwrap();
                assert!(replaced_fields(&before, item.runs.as_deref().unwrap()).is_empty());
            }
        }
    }
    field_test!(title, Title, false);
    field_test!(sheet, Sheet, true);
    field_test!(sheets, Sheets, false);
    field_test!(sample, Sample, true);
    field_test!(grains, Grains, true);
    field_test!(area, Area, true);
    field_test!(scale, Scale, true);
    field_test!(magnification, Magnification, true);
    field_test!(median, Median, true);
    field_test!(imaged, Imaged, false);
    field_test!(printed, Printed, false);
    field_test!(details, Details, true);
    field_test!(instrument, Instrument, false);
    field_test!(detector, Detector, false);
    field_test!(beam, Beam, false);
    field_test!(scan, Scan, false);
    field_test!(tiles, Tiles, false);
    field_test!(tone, Tone, false);
    field_test!(package, Package, false);
    field_test!(total, Total, false);
    field_test!(registration, Registration, false);
    field_test!(source, Source, false);
}
