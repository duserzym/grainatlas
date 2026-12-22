//! Compact headers for packed and edited placement. Legacy Lines drawing stays in sheets.rs.
use super::*;

/// All coordinates are relative to the header's top-left. Shared by measurement
/// and drawing, so wrapped acquisition values cannot consume the body.
struct HeaderText {
    x: f64,
    y: f64,
    size: f64,
    bold: bool,
    text: String,
}

pub(super) fn ellipsis(text: &str, width: f64, size: f64, bold: bool) -> String {
    if text_w(text, size, bold) <= width {
        return text.to_string();
    }
    let count = (width / text_w("x", size, bold)).floor().max(1.0) as usize;
    text.chars()
        .take(count.saturating_sub(1))
        .chain(['…'])
        .collect()
}

pub(super) fn wrap_header(text: &str, width: f64, size: f64) -> Vec<String> {
    let count = (width / text_w("x", size, false)).floor().max(1.0) as usize;
    let mut lines = vec![String::new()];
    for word in text.split_whitespace() {
        if !lines.last().unwrap().is_empty() {
            if lines.last().unwrap().chars().count() + 1 + word.chars().count() <= count {
                lines.last_mut().unwrap().push(' ');
            } else {
                lines.push(String::new());
            }
        }
        for c in word.chars() {
            if lines.last().unwrap().chars().count() == count {
                lines.push(String::new());
            }
            lines.last_mut().unwrap().push(c);
        }
    }
    lines
}

/// First metadata baseline, below the title and the counts line.
// Leave the counts' descenders clear of the middle column's 2.6 mm label.
const GRID_TOP_MM: f64 = 11.0;
/// The image metadata as one column of keys and wrapped values, `width` wide.
fn packed_grid(kv: &[(&str, String)], width: f64) -> (Vec<HeaderText>, f64) {
    let mut out = Vec::new();
    let mut y = GRID_TOP_MM;
    for (key, val) in kv {
        let lines = wrap_header(val, width - 16.0, 2.0);
        out.push(HeaderText { x: 0.0, y, size: 1.8, bold: false, text: key.to_uppercase() });
        let n = lines.len();
        out.extend(lines.into_iter().enumerate().map(|(line, text)| HeaderText { x: 16.0, y: y + line as f64 * 2.5, size: 2.0, bold: false, text }));
        y += n as f64 * 2.5;
    }
    (out, y)
}

struct HeaderKey {
    circles: Vec<(f64, f64, f64, f64)>,
    text: Vec<HeaderText>,
    height: f64,
}
fn packed_key(p: &SheetParams, k: f64, width: f64) -> HeaderKey {
    let (sizes, off) = key_spots(&p.spot_sizes_um, k);
    let mut key = HeaderKey {
        circles: Vec::new(),
        text: vec![HeaderText {
            x: 0.0,
            y: 2.2,
            size: 2.2,
            bold: false,
            text: if p.spot_sizes_um.is_empty() { "Spot sizes are shown with each piece".into() } else { "LASER SPOT Ø (µm)".into() },
        }],
        height: 2.5,
    };
    // The label on its own line, the circles in rows below it.
    let (mut x, mut y, mut row_h) = (0.0, 3.2, 0.0_f64);
    for d in sizes {
        let r = d / k / 2.0;
        if x + 2.0 * r > width {
            x = 0.0;
            y += row_h.max(3.0) + 1.0;
            row_h = 0.0;
        }
        key.circles.push((x + r, y + r, r, d));
        row_h = row_h.max(2.0 * r + 2.4);
        key.height = key.height.max(y + row_h);
        x += 2.0 * r + 4.0;
    }
    if !off.is_empty() {
        let note = format!(
            "{} µm left off: too small to draw or tell apart at this scale",
            off.iter()
                .map(|d| crate::layout::fmt_num(*d))
                .collect::<Vec<_>>()
                .join(", ")
        );
        for text in wrap_header(&note, width, 1.8) {
            key.text.push(HeaderText {
                x: 0.0,
                y: key.height + 2.3,
                size: 1.8,
                bold: false,
                text,
            });
            key.height += 2.7;
        }
    }
    key
}

/// Preserve sheet-1 title and counts, including long text. Extra baselines move
/// both the grid and the map, and are included in the placement header height.
fn first_heading(
    p: &SheetParams,
    meta: &SheetMeta,
    page: crate::layout::Paper,
    stats: &SheetStats,
    sheet: usize,
    sheets: usize,
) -> (Vec<HeaderText>, f64) {
    let width = text_width(p, page);
    let title = if p.title.is_empty() { &meta.package } else { &p.title };
    let number = format!(": Sheet {sheet} / {sheets}");
    // Keep "Sheet n / N" whole: it follows the last title line, or starts its own line.
    let wrap_w = width * 0.58 / 0.66;
    let mut title_lines = wrap_header(title, wrap_w, 4.0);
    let last = title_lines.last_mut().unwrap();
    if text_w(&format!("{last}{number}"), 4.0, true) <= width {
        last.push_str(&number);
    } else {
        title_lines.push(format!("Sheet {sheet} / {sheets}"));
    }
    let title_extra = (title_lines.len() - 1) as f64 * 5.0;
    let mut text: Vec<_> = title_lines
        .into_iter()
        .enumerate()
        .map(|(i, text)| HeaderText {
            x: 0.0,
            y: 4.0 + i as f64 * 5.0,
            size: 4.0,
            bold: true,
            text,
        })
        .collect();
    let counts = format!(
        "{} grains · {} bands · {} duplicates left to their owner area{}{}{}",
        stats.grains,
        stats.bands,
        stats.duplicates,
        if stats.strays > 0 {
            format!(" · {} strays left off", stats.strays)
        } else {
            String::new()
        },
        if stats.isolated > 0 {
            format!(" · {} isolated", stats.isolated)
        } else {
            String::new()
        },
        if p.printed.is_empty() {
            String::new()
        } else {
            format!(" · printed {}", p.printed)
        }
    );
    let count_lines = wrap_header(&counts, width, 1.9);
    let extra = title_extra + (count_lines.len() - 1) as f64 * 2.5;
    text.extend(
        count_lines
            .into_iter()
            .enumerate()
            .map(|(i, text)| HeaderText {
                x: 0.0,
                y: 7.8 + title_extra + i as f64 * 2.5,
                size: 1.9,
                bold: false,
                text,
            }),
    );
    (text, extra)
}
/// The sheet number sits with the title, so the map starts at the top of the header.
pub(super) fn map_top() -> f64 {
    1.0
}
/// Text area left of the map.
fn text_width(p: &SheetParams, page: crate::layout::Paper) -> f64 {
    page.w_mm - 2.0 * p.margin_mm - map_width(page) - 6.0
}
/// Metadata column; the rest of the text area, after a gap, is the centred middle block.
fn left_width(width: f64) -> f64 {
    width * 0.5
}
/// Height of "On this sheet" (label and up to two lines) above the spot key.
const ON_SHEET_MM: f64 = 9.6;

pub(super) fn heights(plan: &SheetPlan) -> [f64; 2] {
    if plan.params.planner_version >= 2 {
        let h = match plan.params.header.as_str() { "none" => 0.0, "full" => FULL_HEADER_MM, _ => plan.sheet_bodies.iter().map(|b|b.header_mm).fold(5.0,f64::max) };
        return [h,h];
    }
    let mut counts = plan.cut_stats.clone();
    counts.bands = plan.strips.iter().map(|s| s.bands.len()).sum();
    heights_for_mount(plan, &counts, plan.sheet_bodies.len())
}

/// A per-sample search still renders the mount-wide heading on every sheet.
pub(super) fn heights_for_mount(plan: &SheetPlan, counts: &SheetStats, sheets: usize) -> [f64; 2] {
    let page = crate::layout::Paper {
        w_mm: plan.paper_mm[0],
        h_mm: plan.paper_mm[1],
    };
    // Compact maps abbreviate and limit labels instead of growing with the mount.
    let width = text_width(&plan.params, page);
    let (left, mid) = (left_width(width), width - left_width(width) - 6.0);
    let (kv, _) = header_values(
        &plan.params,
        &plan.meta,
        plan.um_per_mm,
        &scale_note(plan.auto_scale.as_ref(), plan.um_per_mm),
    );
    let (_, mut grid_end) = packed_grid(&kv, left);
    // Counts may change after edits. Reserve their longest possible form so a
    // newly isolated target cannot make a wrapped stats line invade the grid.
    let mut counts = counts.clone();
    counts.isolated = counts.grains;
    let n = sheets.max(1);
    let (_, extra) = first_heading(&plan.params, &plan.meta, page, &counts, n, n);
    let mut key = packed_key(&plan.params, plan.um_per_mm, mid);
    if !plan.sample_scales.is_empty() || plan.strips.iter().any(|s|s.transform.is_some()) {
        let scales:Vec<_>=plan.strips.iter().filter(|s|!s.hidden).map(|s|sample_k(plan,s)/s.transform.unwrap_or_default().scale).collect();
        let mixed=scales.first().is_some_and(|first|scales.iter().any(|v|(v-first).abs()>1e-7));
        let k=if mixed {plan.um_per_mm} else {scales.first().copied().unwrap_or(plan.um_per_mm)};
        let params=SheetParams {spot_sizes_um:if mixed {Vec::new()} else {key_spots(&plan.params.spot_sizes_um,k).0},..plan.params.clone()};
        let note=if mixed {"Per-sample scale; see each scale bar".into()} else {scale_note(None,k)};
        let (values,_)=header_values(&params,&plan.meta,k,&note);
        grid_end=grid_end.max(packed_grid(&values,left).1);
        key.height=key.height.max(packed_key(&params,k,mid).height);
    }
    for a in plan.sample_scales.values() {
        let (values,_)=header_values(&plan.params,&plan.meta,a.um_per_mm,&scale_note(Some(a),a.um_per_mm));
        grid_end=grid_end.max(packed_grid(&values,left).1);
        key.height=key.height.max(packed_key(&plan.params,a.um_per_mm,mid).height);
    }
    // Every sheet carries the full instrument and acquisition header.
    // Metadata at the left; "On this sheet" and the spot key in the middle.
    let full = (grid_end + extra + 0.8).max(GRID_TOP_MM + extra + ON_SHEET_MM + key.height + 0.8).max(PACKED_FIRST_HEADER_MM);
    [full, full]
}
pub(super) fn map_width(page: crate::layout::Paper) -> f64 {
    (page.w_mm * 0.27).clamp(60.0, 100.0)
}

/// Centre a group of header lines as one block within `width`, keeping their alignment.
fn centre(texts: &mut [HeaderText], width: f64) {
    let left = texts.iter().map(|t| t.x).fold(f64::INFINITY, f64::min);
    let right = texts.iter().map(|t| t.x + text_w(&t.text, t.size, t.bold)).fold(f64::NEG_INFINITY, f64::max);
    if !left.is_finite() || !right.is_finite() { return; }
    let shift = ((width - (right - left)) / 2.0).max(0.0) - left;
    for t in texts { t.x += shift; }
}

fn header_text(s: &mut String, m: f64, t: &HeaderText) {
    let weight = if t.bold { "bold" } else { "normal" };
    let _ = write!(
        s,
        r#"<text x="{:.3}" y="{:.3}" font-size="{}" font-weight="{weight}" fill="{INK}">{}</text>"#,
        m + t.x,
        m + t.y,
        t.size,
        esc(&t.text)
    );
}

#[allow(clippy::too_many_arguments)]
pub(super) fn draw(
    s: &mut String,
    p: &SheetParams,
    meta: &SheetMeta,
    page: crate::layout::Paper,
    sheet: usize,
    sheets: usize,
    here: &[String],
    areas: &[SheetArea],
    printed: &[Vec<&Grain>],
    ownership: &Ownership,
    stats: &SheetStats,
    k: f64,
    header_mm: f64,
    kv: &[(&str, String)],
    bands: &[(usize, String, [f64; 4])],
) {
    let m = p.margin_mm;
    let width = text_width(p, page);
    let left = left_width(width);
    let (mid_x, mid_w) = (left + 6.0, width - left - 6.0);
    let _ = write!(s, r#"<g data-header="compact">"#);
    // Left: "title: Sheet n / N", counts, then the image metadata.
    let (heading, extra) = first_heading(p, meta, page, stats, sheet, sheets);
    for text in heading {
        header_text(s, m, &text);
    }
    let (grid, _) = packed_grid(kv, left);
    for mut t in grid {
        t.y += extra;
        header_text(s, m, &t);
    }
    // Middle, centred: on this sheet, then the spot key.
    let on_y = GRID_TOP_MM + extra;
    let mut on_sheet = vec![HeaderText {
        x: 0.0,
        y: on_y,
        size: 2.6,
        bold: false,
        text: "ON THIS SHEET".into(),
    }];
    centre(&mut on_sheet, mid_w);
    // Only areas actually placed here, at most two lines. Reserve the suffix
    // before accepting an entry, so even an oversized single name stays bounded.
    let entries: Vec<_> = here
        .iter()
        .map(|sn| {
            let ar: Vec<_> = areas
                .iter()
                .enumerate()
                .filter(|(ai, _)| bands.iter().any(|(j, sample, _)| j == ai && sample == sn))
                .map(|(_, a)| area_short(a.rec))
                .collect();
            let ng: usize = areas
                .iter()
                .enumerate()
                .map(|(ai, a)| {
                    printed[ai]
                        .iter()
                        .filter(|g| {
                            grain_sample(g, ownership.sample_of(&a.rec.id).unwrap_or(a.img.sample))
                                == sn
                        })
                        .count()
                })
                .sum();
            format!("{sn} · {ng} grain{} · area {}", if ng == 1 { "" } else { "s" }, ar.join(" + "))
        })
        .collect();
    let mut lines: Vec<String> = Vec::new();
    let mut accepted = String::new();
    for (i, entry) in entries.iter().enumerate() {
        let candidate = if accepted.is_empty() {
            entry.clone()
        } else {
            format!("{accepted} · {entry}")
        };
        let wrapped = wrap_header(&candidate, mid_w, 3.2);
        let remaining = entries.len() - i - 1;
        let suffix = if remaining > 0 {
            format!(" · + {remaining} more")
        } else {
            String::new()
        };
        // Reserve the suffix before accepting an entry. Names and areas that
        // fit are complete; omitted entries are counted rather than clipped.
        if wrapped.len() <= 2
            && text_w(&(wrapped.last().unwrap().clone() + &suffix), 3.2, false) <= mid_w
        {
            accepted = candidate;
            lines = wrapped;
        } else {
            let more = entries.len() - i;
            if let Some(last) = lines.last_mut() {
                last.push_str(&format!(" · + {more} more"));
            } else {
                lines.push(format!("+ {more} more"));
            }
            break;
        }
    }
    for (i, text) in lines.into_iter().enumerate() {
        let mut line = [HeaderText {
            x: 0.0,
            y: on_y + 4.2 + i as f64 * 4.0,
            size: 3.2,
            bold: i == 0,
            text,
        }];
        // A bold first line must still fit the middle block.
        if text_w(&line[0].text, 3.2, true) > mid_w { line[0].bold = false; }
        centre(&mut line, mid_w);
        on_sheet.extend(line);
    }
    for mut t in on_sheet {
        t.x += mid_x;
        header_text(s, m, &t);
    }
    let mut key = packed_key(p, k, mid_w);
    let key_top = (on_y + ON_SHEET_MM).min(header_mm - key.height - 0.8);
    // Centre each line of the spot key, and its circles as one group, in the middle block.
    for t in &mut key.text {
        let mut one = [HeaderText { x: t.x, y: t.y, size: t.size, bold: t.bold, text: std::mem::take(&mut t.text) }];
        centre(&mut one, mid_w);
        t.x = one[0].x + mid_x;
        t.text = std::mem::take(&mut one[0].text);
    }
    let circles_right = key.circles.iter().map(|c| c.0 + c.2).fold(0.0, f64::max);
    let shift = mid_x + ((mid_w - circles_right) / 2.0).max(0.0);
    for c in &mut key.circles { c.0 += shift; }
    for mut t in key.text {
        t.y += key_top;
        header_text(s, m, &t);
    }
    for (x, y, r, d) in key.circles {
        let _ = write!(
            s,
            r#"<circle cx="{:.3}" cy="{:.3}" r="{r:.3}" fill="none" stroke="{INK}" stroke-width="0.2"/>"#,
            m + x,
            m + key_top + y
        );
        let label = crate::layout::fmt_num(d);
        header_text(
            s,
            m,
            &HeaderText {
                x: x - text_w(&label, 1.8, false) / 2.0,
                y: key_top + y + r + 2.0,
                size: 1.8,
                bold: false,
                text: label,
            },
        );
    }
    let _ = write!(s, "</g>");
}
