//! Session calls for cross-area grain ownership and print sheets (Boise SEM
//! run, 2026-11-03). Kept apart from `session.rs`; same JSON-in, JSON-out style.

use std::collections::BTreeMap;

use super::{Session, invalid};
use crate::layout::sheets::{self, SheetArea, SheetMeta, SheetParams};
use crate::ownership::{self, OwnershipParams};
use crate::photometric::ToneParams;
use crate::photometric::enhance::{self, EnhanceParams};
use crate::segment::Grain;
use crate::project::image_edits::{printable_grains, oriented_grains};
use crate::{Error, Result};

fn parse<T: serde::de::DeserializeOwned + Default>(s: &str) -> Result<T> {
    if s.trim().is_empty() { Ok(T::default()) } else { serde_json::from_str(s).map_err(invalid) }
}

// A missing planner version in an old nonempty recipe means planner 0.
// Fresh JSON {}, explicit templates and planner-3 requests select page items.
fn sheet_request(params:&str,edits:&str)->Result<(SheetParams,bool)> {
    let mut p:SheetParams=parse(params)?;
    let raw=serde_json::from_str::<serde_json::Value>(params).ok();
    let new_request=edits.trim().is_empty() && raw.as_ref().is_some_and(|v|
        v.as_object().is_some_and(|m|m.is_empty()) || v.get("template").is_some() || v.get("print_items").is_some() || v.get("planner_version").and_then(|v|v.as_u64()).is_some_and(|v|v>=3));
    if new_request {
        if !raw.as_ref().is_some_and(|v|v.get("planner_version").is_some()){p.planner_version=3;}
        if p.planner_version>=3 && !raw.as_ref().is_some_and(|v|v.get("grain_labels").is_some()){p.grain_labels=false;}
    }
    Ok((p,new_request))
}

enum SheetRender<'a> {
    Full,
    Preview,
    Frames(&'a crate::Ctl<'a>),
    Incremental(&'a crate::Ctl<'a>),
    Lazy(&'a crate::Ctl<'a>,usize),
    DeltaFrom(&'a crate::Ctl<'a>,usize,Option<usize>),
}

impl Session {
    /// Immutable print view: share resident pixels, never copy f32 work buffers.
    /// Native hosts create this under the session lock and do CPU work outside it.
    pub fn print_snapshot(&self) -> Result<Self> {
        let mut view = Self::new("print");
        view.project = self.project.clone();
        view.project_path = self.project_path.clone();
        view.print_meta = Some(self.acquisition_meta()?);
        view.sheet_images = self.sheet_images.clone();
        view.outputs = self.outputs.iter().map(|(id,o)| (id.clone(),super::pipeline::AreaOutput {
            placement:o.placement.clone(), linear:crate::image::Gray {w:o.linear.w,h:o.linear.h,px:Vec::new()}, coverage:Vec::new(),
            base:o.base.clone(), histogram:Vec::new(), auto_tone:o.auto_tone.clone(),auto_photometric:o.auto_photometric.clone(),auto_blend:o.auto_blend.clone(),
            pyramid:o.pyramid.clone(),mosaic_json:o.mosaic_json.clone()
        })).collect();
        Ok(view)
    }

    /// Whole area on one sheet. WholeParams JSON and `{area_id: ToneParams}` JSON;
    /// returns `{pages, registration, stats}`. Only borrows the base mosaic, even
    /// after heavy-buffer eviction. Hosts turn pages into PDF with pdf_from_svgs.
    pub fn print_whole(&self, params_json: &str, tone_json: &str) -> Result<String> {
        self.print_whole_mode(params_json, tone_json, false)
    }
    pub fn print_whole_preview(&self, params: &str, tone: &str) -> Result<String> {
        self.print_whole_mode(params, tone, true)
    }
    fn print_whole_mode(&self, params_json: &str, tone_json: &str, preview: bool) -> Result<String> {
        let p: crate::layout::whole::WholeParams = parse(params_json)?;
        let tone: BTreeMap<String, ToneParams> = parse(tone_json)?;
        let project = self
            .project
            .as_ref()
            .ok_or_else(|| Error::Invalid("no project".into()))?;
        let rec = p.select_area(&project.areas)?;
        let o = self
            .outputs
            .get(&rec.id)
            .ok_or_else(|| Error::Invalid(format!("area {} has no stitched mosaic", rec.id)))?;
        let area = SheetArea {
            rec,
            img: print_image(project, rec, o, tone.get(&rec.id).unwrap_or(&rec.params.tone)),
        };
        let mut meta = self.meta()?;
        if let Ok(pkg) = self.pkg() {
            let mut info = pkg.info().clone();
            info.areas.retain(|a| a.id == rec.id);
            meta = sheets::sheet_meta(&info);
        }
        meta.areas = 1;
        meta.tiles = rec.tiles.len();
        meta.um_per_px = rec.um_per_px();
        let mut r = if preview {
            crate::layout::whole::whole_sheet_with_image(&p, &area, &meta, &|img, w, h| {
                let target = (img.w as f64 / w.min(1600) as f64).max(img.h as f64 / h.min(1600) as f64);
                let level = o.pyramid.levels.iter().find(|(i, _)| i.scale as f64 >= target).unwrap_or_else(|| o.pyramid.levels.last().unwrap());
                let img = crate::layout::AreaImage { w: level.0.w, h: level.0.h, px: &level.1, um_per_px: img.um_per_px * level.0.scale as f64, ..*img };
                sheets::band_png(&img, [0.0,0.0,img.display_size()[0] as f64*img.um_per_px,img.display_size()[1] as f64*img.um_per_px], &[], &EnhanceParams::default()).0
            })?
        } else { crate::layout::whole::whole_sheet(&p, &area, &meta)? };
        if project.image_edits.is_some() { r.registration.mapping="mount_um = band.paper_to_mount × [sheet_x_mm, sheet_y_mm, 1]; SVG affine order [a,b,c,d,e,f]. mosaic_rect_um is in the oriented display frame; image_crop is in mount µm".into(); }
        r.registration.project_uuid = Some(project.uuid);
        r.registration.project_path = self.project_path.clone();
        if preview { self.fallback_job(FullRequest::Whole { params: params_json.into(), tone: tone_json.into() }, serde_json::to_value(r).map_err(invalid)?) }
        else { serde_json::to_string(&r).map_err(invalid) }
    }

    /// Cross-area ownership of the UI's grains (`{area_id: [Grain]}` JSON) with
    /// [`OwnershipParams`] JSON ("" = defaults). Returns [`ownership::Ownership`] JSON: for every
    /// detection its owner area and, for a duplicate, the owner's grain id; and the samples.
    pub fn ownership(&self, grains: &str, params: &str) -> Result<String> {
        let grains: BTreeMap<String, Vec<Grain>> = parse(grains)?;
        let p: OwnershipParams = parse(params)?;
        let project = self.project.as_ref().ok_or_else(|| Error::Invalid("no project".into()))?;
        serde_json::to_string(&ownership::assign(&project.areas, &grains, &p)).map_err(invalid)
    }

    /// Header metadata for print sheets ([`SheetMeta`] JSON), from the open package's sidecars,
    /// or the project's areas when the package is not open.
    pub fn sheet_meta(&self) -> Result<String> {
        serde_json::to_string(&self.meta()?).map_err(invalid)
    }

    fn meta(&self) -> Result<SheetMeta> {
        let mut meta = self.acquisition_meta()?;
        if let Some(value) = self.project.as_ref().and_then(|p|p.extra.get("sample_metadata")) {
            meta.sample_metadata = serde_json::from_value(value.clone()).map_err(invalid)?;
        }
        Ok(meta)
    }
    fn acquisition_meta(&self) -> Result<SheetMeta> {
        if let Some(meta) = &self.print_meta { return Ok(meta.clone()); }
        if let Ok(pkg) = self.pkg() {
            return Ok(sheets::sheet_meta(pkg.info()));
        }
        let project = self.project.as_ref().ok_or_else(|| Error::Invalid("no project".into()))?;
        Ok(SheetMeta {
            package: project.package.name.clone(),
            areas: project.areas.len(),
            tiles: project.areas.iter().map(|a| a.tiles.len()).sum(),
            um_per_px: project.areas.first().map_or(0.0, |a| a.um_per_px()),
            ..Default::default()
        })
    }

    /// Pixel-free item-only redraw. Never reads mosaics or touches the image cache.
    pub fn print_page_items(&self, plan:&str, print_items:&str, sheet:usize)->Result<String> {
        // Match renderer lock order. A local item update changes the client's
        // predecessor even though no strip geometry changed.
        let mut frames=self.sheet_images.frames.lock().unwrap();
        let raw:Option<serde_json::Value>=if print_items.trim().is_empty(){None}else{Some(serde_json::from_str(print_items).map_err(invalid)?)};
        let page=if plan.trim().is_empty() {
            let mut guard=self.sheet_images.job.lock().unwrap();
            let job=guard.as_mut().ok_or_else(||invalid("no cached print plan"))?;
            let plan=job.plan.as_mut().ok_or_else(||invalid("cached print has no page items"))?;
            if let Some(context)=&mut plan.item_context {
                for screen in job.screen.values() {
                    if let Some(value)=screen.get("spot_page").filter(|v|!v.is_null()) {
                        let page:sheets::items::SpotPage=serde_json::from_value(value.clone()).map_err(invalid)?;
                        context.spot_pages.retain(|p|p.sheet!=page.sheet);context.spot_pages.push(page);
                    }
                }
                context.spot_pages.sort_by_key(|p|p.sheet);
            }
            let page=visible_items_page(plan,raw.as_ref(),sheet).map_err(invalid)?;
            // Validate before updating any cached state. The PDF is invalidated;
            // band PNGs and the planner result are retained without modification.
            update_item_page(&mut job.result,&page)?;
            if let Some(raw)=raw {job.plan.as_mut().unwrap().params.print_items=Some(raw.clone());job.result["plan"]["params"]["print_items"]=raw;}
            job.items_dirty=true;job.pdf=None;job.screen.clear();
            frames.clear();
            page
        } else {
            let plan:sheets::SheetPlan=serde_json::from_str(plan).map_err(invalid)?;
            visible_items_page(&plan,raw.as_ref(),sheet).map_err(invalid)?
        };
        serde_json::to_string(&page).map_err(invalid)
    }
    /// Explicit fit or zone change. Only automatic, unlocked pages are replanned.
    pub fn print_reflow_items(&self,plan:&str,print_items:&str,grains:&str,tone:&str)->Result<String> {
        let mut plan:sheets::SheetPlan=serde_json::from_str(plan).map_err(invalid)?;
        plan.params.print_items=Some(serde_json::from_str(print_items).map_err(invalid)?);
        let gs:BTreeMap<String,Vec<Grain>>=parse(grains)?;
        let tones:BTreeMap<String,ToneParams>=parse(tone)?;
        let project=self.project.as_ref().ok_or_else(||invalid("no project"))?;
        let areas:Vec<_>=project.areas.iter().filter_map(|rec|Some(SheetArea{rec,img:print_image(project,rec,self.outputs.get(&rec.id)?,tones.get(&rec.id).unwrap_or(&rec.params.tone))})).collect();
        let gs:BTreeMap<_,_>=areas.iter().map(|a|{let gs=printable_grains(a.rec,gs.get(&a.rec.id).map_or(&[],Vec::as_slice),a.img.edits);(a.rec.id.clone(),oriented_grains(&gs,a.img.image_transform()))}).collect();
        validate_plan(&plan,&areas,&gs)?;
        let own=ownership::assign(&project.areas,&gs,&OwnershipParams::default());
        let plan=sheets::items::reflow(&plan,&areas,&gs,&own).map_err(invalid)?;
        // Render the already planned result; no edit replay can rewrite protected pages.
        let mut result=sheets::render_plan_checked(&plan,&areas,&gs,&own).map_err(invalid)?;
        add_image_left_off(&mut result,project,grains)?;
        result.registration.project_uuid=Some(project.uuid);
        result.registration.project_path=self.project_path.clone();
        let mut value=serde_json::to_value(&result).map_err(invalid)?;
        value["ownership"]=serde_json::to_value(&own).map_err(invalid)?;
        serde_json::to_string(&value).map_err(invalid)
    }
    pub fn print_fonts(&self)->Result<String> {sheets::item_fonts::data_json()}

    /// Print sheets of every stitched area ([`SheetParams`] JSON; grains `{area_id: [Grain]}`;
    /// tone `{area_id: ToneParams}`, missing areas use their own). Returns
    /// `{"pages": [svg…], "registration": PrintRegistration, "stats": SheetStats,
    /// "ownership": Ownership}`; the PDF comes from `pdf_from_svgs(pages)`.
    pub fn print_sheets(&self, params: &str, grains: &str, tone: &str) -> Result<String> {
        self.print_sheets_with_edits(params, grains, tone, "")
    }

    /// Optional stored edit replay, preserving the existing print_sheets signature.
    pub fn print_sheets_with_edits(&self, params: &str, grains: &str, tone: &str, edits: &str) -> Result<String> {
        let request=sheet_request(params,edits)?;
        self.render_sheets(Some(request), None, edits, grains, tone, SheetRender::Full)
    }

    /// Apply a fresh ordered edit list to the automatic plan, then render it.
    /// A PrintEdits object is also accepted for parameter-checked replay.
    pub fn print_plan_render(&self, plan_json: &str, edits_json: &str, grains_json: &str, tone_json: &str) -> Result<String> {
        let plan: sheets::SheetPlan = serde_json::from_str(plan_json).map_err(invalid)?;
        if plan.edit_summary.is_some() { return Err(Error::Invalid("expected an automatic plan".into())); }
        self.render_sheets(None, Some(plan), edits_json, grains_json, tone_json, SheetRender::Full)
    }

    fn render_sheets(&self, params: Option<(SheetParams,bool)>, plan: Option<sheets::SheetPlan>, edits: &str, grains_json: &str, tone_json: &str, mode: SheetRender<'_>) -> Result<String> {
        let opening=params.is_some();
        let incremental=matches!(&mode,SheetRender::Incremental(_)|SheetRender::Lazy(..)|SheetRender::DeltaFrom(..));
        let expected=if let SheetRender::DeltaFrom(_,from,_)=&mode {Some(*from)}else{None};
        let requested=match &mode {SheetRender::Lazy(_,page)=>Some(*page),SheetRender::DeltaFrom(_,_,page)=>*page,_=>None};
        let (preview,frames,ctl)=match mode {SheetRender::Full=>(false,false,&crate::Ctl::NONE),SheetRender::Preview=>(true,false,&crate::Ctl::NONE),SheetRender::Frames(ctl)|SheetRender::Incremental(ctl)|SheetRender::Lazy(ctl,_)|SheetRender::DeltaFrom(ctl,..)=>(true,true,ctl)};
        let ticket = preview.then(|| self.sheet_images.sequence.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1);
        let tone: BTreeMap<String, ToneParams> = parse(tone_json)?;
        let project = self.project.as_ref().ok_or_else(|| Error::Invalid("no project".into()))?;
        // Exact ephemeral source identity, including dimensions acquired after a
        // metadata-only opening. Do not parse/copy every outline on each edit.
        let dimensions:Vec<_>=project.areas.iter().map(|rec|print_geometry(project,rec,self.outputs.get(&rec.id),tone.get(&rec.id).unwrap_or(&rec.params.tone)).map(|img|(img.w,img.h,img.um_per_px,img.image_transform()))).collect();
        let record_source=serde_json::to_string(&(&project.areas,&project.image_edits,dimensions)).map_err(invalid)?;
        let mut geometry=self.sheet_images.geometry.lock().unwrap();
        if geometry.as_ref().is_none_or(|c|c.source.strip_prefix(grains_json).and_then(|s|s.strip_prefix(':'))!=Some(record_source.as_str())) {
            let source=format!("{grains_json}:{record_source}");
            crate::layout::print_work::outline_parse();
            let raw:BTreeMap<String,Vec<Grain>>=parse(grains_json)?;
            let own=ownership::assign(&project.areas,&raw,&OwnershipParams::default());
            let grains=project.areas.iter().map(|rec| {
                let gs=printable_grains(rec,raw.get(&rec.id).map_or(&[],Vec::as_slice),project.image_edits.as_ref().filter(|e|e.version==1).and_then(|e|e.areas.get(&rec.id)));
                let gs=if let Some(img)=print_geometry(project,rec,self.outputs.get(&rec.id),tone.get(&rec.id).unwrap_or(&rec.params.tone)){oriented_grains(&gs,img.image_transform())}else{gs};
                (rec.id.clone(),gs)
            }).collect();
            *geometry=Some(std::sync::Arc::new(PrintGeometry {source:source.into(),own,grains:std::sync::Arc::new(grains)}));
        }
        let input=geometry.as_ref().unwrap().clone();drop(geometry);let geometry=input;
        let own=&geometry.own;let grains=geometry.grains.clone();
        let missing = project.areas.iter().filter(|rec| !self.outputs.contains_key(&rec.id)
            && grains.get(&rec.id).is_some_and(|gs| gs.iter().any(Grain::is_grain))).count();
        if missing > 0 && !frames { return Err(invalid(format!("{missing} areas with printable grains are not loaded; wait for images to finish loading"))); }
        let areas: Vec<SheetArea> = project.areas.iter().filter_map(|rec| {
            let img = if frames { print_geometry(project, rec, self.outputs.get(&rec.id), tone.get(&rec.id).unwrap_or(&rec.params.tone)) }
                else { self.outputs.get(&rec.id).map(|o| print_image(project,rec,o,tone.get(&rec.id).unwrap_or(&rec.params.tone))) }?;
            Some(SheetArea { rec, img })
        }).collect();
        if project.areas.iter().any(|rec| grains.get(&rec.id).is_some_and(|gs| gs.iter().any(Grain::is_grain)) && !areas.iter().any(|a| a.rec.id==rec.id)) {
            return Err(invalid("mosaic dimensions are missing; stitch the grain areas before planning print sheets"));
        }
        if areas.is_empty() { return Err(Error::Invalid("no stitched area to print".into())); }
        let params=params.map(|(mut p,page_item_request)| {
            if p.print_items.is_none(){p.print_items=project.print_items.clone();}
            if (page_item_request || p.print_items.is_some()) && p.planner_version>=3 && p.template.is_none() && edits.trim().is_empty(){p.template=Some(p.print_items.as_ref().and_then(|_|sheets::items::parse(p.print_items.as_ref()).ok()).map_or_else(||sheets::items::TemplateId::from_header(&p.header),|i|i.template));}
            p
        });
        let mut plan = match plan { Some(plan) => plan, None => sheets::plan_sheets_controlled(&params.expect("parameters or plan"), &areas, &grains, own, &self.meta()?, ctl)? };
        plan.meta.sample_metadata = self.meta()?.sample_metadata;
        if plan.params.print_items.is_none() {plan.params.print_items=project.print_items.clone();}
        if plan.params.print_items.is_some() && plan.params.planner_version>=3 && plan.params.template.is_none() {
            plan.params.template=Some(sheets::items::parse(plan.params.print_items.as_ref()).map(|i|i.template).unwrap_or_default());
        }
        if plan.params.template.is_some() {plan.item_context=Some(sheets::items::context(&areas,&grains));if plan.sheet_keys.is_empty(){sheets::items::assign_keys(&mut plan);}}
        if sheets::items::enabled(&plan) && sheets::items::parse(plan.params.print_items.as_ref()).is_ok_and(|i|i.fit_grains_around_items) {plan=sheets::items::reflow(&plan,&areas,&grains,own).map_err(invalid)?;}
        // Reject stale or malformed host plans before the renderer dereferences their ids.
        validate_plan(&plan, &areas, &grains)?;
        let mut replay_cache=self.sheet_images.replay.lock().unwrap();
        replay_cache.skip_audit=true;
        replay_cache.use_print_budget();
        if replay_cache.source!=geometry.source {replay_cache.reset();replay_cache.source=geometry.source.clone();}
        let mut edited = if edits.trim().is_empty() { sheets::apply_edits_cached(&plan, &[], &areas, &grains,&mut replay_cache) }
            else if edits.trim_start().starts_with('[') { sheets::apply_edits_cached(&plan, &serde_json::from_str::<Vec<sheets::StripEdit>>(edits).map_err(invalid)?, &areas, &grains,&mut replay_cache) }
            else { sheets::replay_cached(&plan, &serde_json::from_str::<sheets::PrintEdits>(edits).map_err(invalid)?, &areas, &grains,Some(&mut replay_cache)) };
        drop(replay_cache);
        self.sheet_images.trim_images();
        if sheets::items::enabled(&edited.plan) && edited.plan.params.spots==sheets::SpotsMode::Placed && edited.plan.print_spots.is_none() {
            let ui=project.extra.get("grainatlas_ui");
            edited.plan.print_spots=ui.and_then(|v|v.get("spots")).map(|v|serde_json::from_value(v.clone()).map_err(invalid)).transpose()?;
            if edited.plan.print_labels.is_none() {edited.plan.print_labels=Some(crate::layout::labels::Options {size_mm:ui.and_then(|v|v.get("print_label_size_mm")).and_then(|v|v.as_f64()).unwrap_or_default(),pins:ui.and_then(|v|v.get("print_label_pins")).map(|v|serde_json::from_value(v.clone()).map_err(invalid)).transpose()?.unwrap_or_default()});}
        }
        if frames {sheets::items::prepare_spot_coverage(&mut edited.plan,&areas,&grains);}
        let last_sheet = LastSheet { params: edited.plan.params.clone(), grains: grains.clone() };
        let styles: Vec<_> = areas.iter().map(|a| image_style(&edited.plan.params.enhance, &a.img, grains.get(&a.rec.id).map_or(&[], Vec::as_slice))).collect();
        ctl.check()?;
        let mut frame_cache=self.sheet_images.frames.lock().unwrap();
        // Removing the visible last sheet moves the screen to its predecessor.
        // The page is a display hint; the edit and saved plan remain unchanged.
        let requested=requested.map(|page|page.min(edited.plan.sheet_bodies.len().saturating_sub(1)));
        frame_cache.requested=requested;
        if requested.is_some_and(|page|page>=edited.plan.sheet_bodies.len()) {return Err(invalid("invalid requested print sheet"));}
        let frame_source=&geometry.source;
        let mut r = if incremental {sheets::render_plan_frames_cached(&edited.plan,&areas,&grains,own,frame_source,&mut frame_cache).map_err(invalid)?}
            else if frames { sheets::render_plan_frames(&edited.plan, &areas, &grains, own) } else { sheets::render_plan_with_images(&edited.plan, &areas, &grains, own, &|ai, rect| {
            let a = &areas[ai];
            if preview && !edited.plan.params.enhance.denoise && !edited.plan.params.enhance.sharpen && !edited.plan.params.enhance.strip { return preview_band(a, rect, &self.outputs[&a.rec.id], edited.plan.sample_scales.values().map(|a|a.um_per_mm).fold(edited.plan.um_per_mm,f64::min), edited.plan.paper_mm); }
            self.sheet_images.image(&a.img, rect, &styles[ai], &self.outputs[&a.rec.id].base, grains.get(&a.rec.id).map_or(&[], Vec::as_slice), &edited.plan.params.enhance)
        }) };
        if !incremental {sheets::items::validate_pages(&r.plan).map_err(invalid)?;}
        add_image_left_off(&mut r, project, grains_json)?;
        if project.image_edits.is_some() { r.registration.mapping="mount_um = band.paper_to_mount × [sheet_x_mm, sheet_y_mm, 1]; SVG affine order [a,b,c,d,e,f]. mosaic_rect_um is in the oriented display frame; image_crop is in mount µm".into(); }
        r.registration.project_uuid = Some(project.uuid);
        r.registration.project_path = self.project_path.clone();
        r.dropped = edited.dropped;
        let cached_plan=r.plan.clone();
        // Leave unchanged frame trees out of serde traversal. Clone their JSON
        // values so a candidate cannot consume the displayed job's state.
        let frame_pages=incremental.then(||std::mem::take(&mut r.pages));
        let frame_items=incremental.then(||std::mem::take(&mut r.items));
        let mut value = crate::layout::print_work::result_json(||serde_json::to_value(&r)).map_err(invalid)?;
        value["ownership"] = serde_json::to_value(own).map_err(invalid)?;
        ctl.check()?;
        if let Some(id) = ticket {
            let mut job = self.sheet_images.job.lock().unwrap();
            if self.sheet_images.sequence.load(std::sync::atomic::Ordering::SeqCst) != id {frame_cache.clear();return Err(invalid("print attempt replaced; make sheets again"));}
            value["job_id"] = id.into();
            let json=if incremental {
                let previous=job.jobs.get(&frame_cache.published).filter(|j|!j.ready && !j.items_dirty);
                let (mut old_pages,mut old_items)=if let Some(previous)=previous {
                    (previous.result["pages"].clone(),previous.result["items"].clone())
                }else{(serde_json::Value::Null,serde_json::Value::Null)};
                let reuse_value=|old:&mut serde_json::Value,i:usize| -> Option<serde_json::Value> {
                    if frame_cache.changed.contains(&i) {return None;}
                    old.as_array_mut().and_then(|a|a.get_mut(i)).map(serde_json::Value::take).filter(|v|!v.is_null())
                };
                let pages=serde_json::Value::Array(frame_pages.unwrap().into_iter().enumerate().map(|(i,page)|reuse_value(&mut old_pages,i).unwrap_or_else(||page.into())).collect());
                let items=serde_json::Value::Array(frame_items.unwrap().into_iter().enumerate().map(|(i,page)|reuse_value(&mut old_items,i).map(Ok).unwrap_or_else(||serde_json::to_value(page))).collect::<std::result::Result<_,_>>().map_err(invalid)?);
                value.as_object_mut().unwrap().remove("pages");value.as_object_mut().unwrap().remove("items");
                let all=(0..pages.as_array().unwrap().len()).collect::<Vec<_>>();
                let changes=if opening || expected.is_some_and(|from|from!=frame_cache.published) {&all}else{&frame_cache.changed};
                #[derive(serde::Serialize)]
                struct Delta<'a> {
                    #[serde(flatten)] rest: &'a serde_json::Value,
                    pages: Vec<Option<&'a serde_json::Value>>,
                    items: Vec<Option<&'a serde_json::Value>>,
                    page_delta: bool,
                    frame_base: usize,
                }
                let json=crate::layout::print_work::result_json(||serde_json::to_string(&Delta {rest:&value,
                    pages:pages.as_array().unwrap().iter().enumerate().map(|(i,v)|changes.contains(&i).then_some(v)).collect(),
                    items:items.as_array().unwrap().iter().enumerate().map(|(i,v)|changes.contains(&i).then_some(v)).collect(),page_delta:true,frame_base:frame_cache.published})).map_err(invalid)?;
                value["pages"]=pages;value["items"]=items; json
            } else {crate::layout::print_work::result_json(||serde_json::to_string(&value)).map_err(invalid)?};
            if incremental {frame_cache.published=id;}
            if job.active.is_none() { *self.sheet_images.last.lock().unwrap() = Some(last_sheet); }
            job.insert(PrintJob { screen: BTreeMap::new(), items_dirty: false, id, next: 0, ready: false, sources: self.outputs.iter().map(|(id,o)| (id.clone(),(o.mosaic_json.w,o.mosaic_json.h,o.mosaic_json.sha256.clone()))).collect(), styles: areas.iter().zip(styles).map(|(a,style)| (a.rec.id.clone(),style)).collect(), plan: Some(cached_plan), grains, tone, full: BTreeMap::new(), result: value, fallback: None, pdf: None });
            Ok(json)
        } else { *self.sheet_images.last.lock().unwrap() = Some(last_sheet); serde_json::to_string(&value).map_err(invalid) }
    }

    fn fallback_job(&self, request: FullRequest, mut result: serde_json::Value) -> Result<String> {
        let id = self.sheet_images.sequence.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
        result["job_id"] = id.into();
        self.sheet_images.job.lock().unwrap().insert(PrintJob { screen: BTreeMap::new(), items_dirty: false, id, next: 0, ready: false, sources: self.outputs.iter().map(|(id,o)| (id.clone(),(o.mosaic_json.w,o.mosaic_json.h,o.mosaic_json.sha256.clone()))).collect(), styles: BTreeMap::new(), plan: None, grains: Default::default(), tone: BTreeMap::new(), full: BTreeMap::new(), result: result.clone(), fallback: Some(request), pdf: None });
        serde_json::to_string(&result).map_err(invalid)
    }
    pub fn layout_preview(&self, params: &str, grains: &str, spots: &str, labels: &str, tone: &str) -> Result<String> {
        let p: crate::layout::LayoutParams = serde_json::from_str(params).map_err(invalid)?;
        let gs: BTreeMap<String,Vec<Grain>> = parse(grains)?; let ss: Vec<crate::spots::Spot> = parse(spots)?; let ls: Vec<crate::spots::Label> = parse(labels)?;
        let tones: BTreeMap<String,ToneParams> = parse(tone)?;
        let project = self.project.as_ref().ok_or_else(|| invalid("no project"))?;
        let areas: Vec<_> = project.areas.iter().filter_map(|rec| Some(SheetArea { rec, img: print_image(project, rec, self.outputs.get(&rec.id)?, tones.get(&rec.id).unwrap_or(&rec.params.tone)) })).collect();
        let imgs = areas.iter().map(|a| crate::layout::AreaImage { ..a.img }).collect::<Vec<_>>();
        let gs=areas.iter().map(|a| (a.rec.id.clone(),oriented_grains(&printable_grains(a.rec,gs.get(&a.rec.id).map_or(&[],Vec::as_slice),a.img.edits),a.img.image_transform()))).collect();
        let paper = p.page();
        let r = crate::layout::layout_with_images(&p, &imgs, &gs, &ss, &ls, &|a, rect, k| {
            let area = areas.iter().find(|v| v.rec.id == a.id).unwrap();
            preview_band(area, rect, &self.outputs[a.id], k, [paper.w_mm, paper.h_mm]).0
        });
        self.fallback_job(FullRequest::Layout { params: params.into(), tone: tone.into(), grains: grains.into(), spots: spots.into(), labels: labels.into() }, serde_json::to_value(r).map_err(invalid)?)
    }
    /// Interactive preview: identical planning, pyramid pixels, no export enhancement.
    pub fn print_sheets_preview(&self, params: &str, grains: &str, tone: &str, edits: &str) -> Result<String> {
        let request=sheet_request(params,edits)?;
        self.render_sheets(Some(request), None, edits, grains, tone, SheetRender::Preview)
    }
    pub fn print_plan_preview(&self, plan: &str, edits: &str, grains: &str, tone: &str) -> Result<String> {
        let plan: sheets::SheetPlan = serde_json::from_str(plan).map_err(invalid)?;
        if plan.edit_summary.is_some() { return Err(invalid("expected an automatic plan")); }
        self.render_sheets(None, Some(plan), edits, grains, tone, SheetRender::Preview)
    }
    /// A bounded unit of background work. Hosts yield/check cancellation between pages.
    /// Screen-only opening: no band crop, encoding or embedded font copies.
    pub fn print_sheets_open(&self, params: &str, grains: &str, tone: &str, edits: &str) -> Result<String> {
        self.render_sheets(Some(sheet_request(params, edits)?), None, edits, grains, tone, SheetRender::Frames(&crate::Ctl::NONE))
    }
    pub fn print_sheets_open_controlled(&self, params: &str, grains: &str, tone: &str, edits: &str, ctl: &crate::Ctl) -> Result<String> {
        self.render_sheets(Some(sheet_request(params, edits)?), None, edits, grains, tone, SheetRender::Frames(ctl))
    }
    pub fn print_plan_open(&self, plan: &str, edits: &str, grains: &str, tone: &str) -> Result<String> {
        let plan: sheets::SheetPlan = serde_json::from_str(plan).map_err(invalid)?;
        if plan.edit_summary.is_some() { return Err(invalid("expected an automatic plan")); }
        self.render_sheets(None, Some(plan), edits, grains, tone, SheetRender::Frames(&crate::Ctl::NONE))
    }

    pub fn print_sheets_lazy(&self,params:&str,grains:&str,tone:&str,edits:&str,page:usize,ctl:&crate::Ctl)->Result<String> {
        self.render_sheets(Some(sheet_request(params,edits)?),None,edits,grains,tone,SheetRender::Lazy(ctl,page))
    }
    pub fn print_plan_lazy(&self,plan:&str,edits:&str,grains:&str,tone:&str,page:usize)->Result<String> {
        let plan:sheets::SheetPlan=serde_json::from_str(plan).map_err(invalid)?;
        if plan.edit_summary.is_some(){return Err(invalid("expected an automatic plan"));}
        self.render_sheets(None,Some(plan),edits,grains,tone,SheetRender::Lazy(&crate::Ctl::NONE,page))
    }
    /// A missing/lost transport predecessor receives a complete frame response,
    /// even when geometry itself can be reused. This prevents stale-page merges.
    pub fn print_plan_delta_from(&self,plan:&str,edits:&str,grains:&str,tone:&str,page:Option<usize>,from:usize)->Result<String> {
        let plan:sheets::SheetPlan=serde_json::from_str(plan).map_err(invalid)?;
        if plan.edit_summary.is_some(){return Err(invalid("expected an automatic plan"));}
        self.render_sheets(None,Some(plan),edits,grains,tone,SheetRender::DeltaFrom(&crate::Ctl::NONE,from,page))
    }
    /// Screen delta transport. Null page/item entries retain the previous frame;
    /// complete opening and export APIs keep their original wire contracts.
    pub fn print_sheets_delta(&self, params:&str, grains:&str, tone:&str, edits:&str, ctl:&crate::Ctl)->Result<String> {
        self.render_sheets(Some(sheet_request(params,edits)?),None,edits,grains,tone,SheetRender::Incremental(ctl))
    }
    pub fn print_plan_delta(&self, plan:&str, edits:&str, grains:&str, tone:&str)->Result<String> {
        let plan:sheets::SheetPlan=serde_json::from_str(plan).map_err(invalid)?;
        if plan.edit_summary.is_some(){return Err(invalid("expected an automatic plan"));}
        self.render_sheets(None,Some(plan),edits,grains,tone,SheetRender::Incremental(&crate::Ctl::NONE))
    }

    pub fn print_task(&self, id: usize, action: &str, page: usize) -> Result<Vec<u8>> {
        self.print_task_with_paper(id, action, page, None)
    }
    pub fn print_task_with_paper(&self, id: usize, action: &str, page: usize, paper: Option<crate::layout::paper_lift::PaperBrightness>) -> Result<Vec<u8>> {
        let mut guard = self.sheet_images.job.lock().unwrap();
        if action == "cancel" { guard.remove(id); return Ok(b"{}".to_vec()); }
        if action == "accept" {
            let job=guard.jobs.get(&id).ok_or_else(||invalid("print job replaced; make sheets again"))?;
            if let Some(plan)=&job.plan { *self.sheet_images.last.lock().unwrap()=Some(LastSheet {params:plan.params.clone(),grains:job.grains.clone()}); }
            guard.active=Some(id);
            return Ok(b"{}".to_vec());
        }
        let job = guard.jobs.get_mut(&id).ok_or_else(|| invalid("print job replaced; make sheets again"))?;
        if action == "pdf_abort" { job.pdf = None; return Ok(b"{}".to_vec()); }
        if !job.sources.iter().all(|(id, source)| self.outputs.get(id).is_some_and(|o| source.0==o.mosaic_json.w && source.1==o.mosaic_json.h && source.2==o.mosaic_json.sha256)) { return Err(invalid("print source changed; make sheets again")); }
        // A metadata-only job binds each source when its pixels first arrive.
        // Subsequent reloads must preserve that content identity.
        for (id, output) in &self.outputs {
            if !job.sources.iter().any(|(source, _)| source == id) {
                job.sources.push((id.clone(), (output.mosaic_json.w, output.mosaic_json.h, output.mosaic_json.sha256.clone())));
            }
        }
        if action == "notices" || action == "screen" {
            let project = self.project.as_ref().ok_or_else(|| invalid("no project"))?;
            let plan=job.plan.as_ref().ok_or_else(||invalid("this print job has no bands"))?;
            if page>=plan.sheet_bodies.len(){return Err(invalid("invalid notice page"));}
            if !plan.item_context.as_ref().is_some_and(|c|c.spot_pages.iter().any(|p|p.sheet==page+1)) {
                let areas:Vec<_>=project.areas.iter().filter_map(|rec|Some(SheetArea{rec,img:print_geometry(project,rec,self.outputs.get(&rec.id),job.tone.get(&rec.id).unwrap_or(&rec.params.tone))?})).collect();
                sheets::items::prepare_spots_page(job.plan.as_mut().unwrap(),&areas,&job.grains,Some(page+1));
            }
            if action=="notices" && !sheets::items::enabled(job.plan.as_ref().unwrap()) {
                let areas:Vec<_>=project.areas.iter().filter_map(|rec|Some(SheetArea{rec,img:print_geometry(project,rec,self.outputs.get(&rec.id),job.tone.get(&rec.id).unwrap_or(&rec.params.tone))?})).collect();
                let own=serde_json::from_value(job.result["ownership"].clone()).map_err(invalid)?;
                let result=sheets::render_plan_frames_page(job.plan.as_ref().unwrap(),&areas,&job.grains,&own,page);
                return serde_json::to_vec(&serde_json::json!({"report":result.stats.spot_labels.iter().flatten().find(|r|r.sheet==page+1)})).map_err(invalid);
            }
            if action=="notices" {
                let context=job.plan.as_ref().and_then(|p|p.item_context.as_ref());
                return serde_json::to_vec(&serde_json::json!({"spot_page":context.and_then(|c|c.spot_pages.iter().find(|p|p.sheet==page+1))})).map_err(invalid);
            }
            if !job.screen.contains_key(&page) {
                if job.screen.len() >= 2 { job.screen.clear(); }
                let project = self.project.as_ref().ok_or_else(|| invalid("no project"))?;
                let areas: Vec<_> = project.areas.iter().filter_map(|rec| Some(SheetArea {rec, img:print_geometry(project,rec,self.outputs.get(&rec.id),job.tone.get(&rec.id).unwrap_or(&rec.params.tone))?})).collect();
                let mut screen_plan = job.plan.as_ref().ok_or_else(|| invalid("this print job has no bands"))?.clone();
                // The complete renderer measures items against visible strips.
                // Keep the saved/job plan intact, but use that same view here
                // for the fast labelled-frame path (including TOTAL fields).
                screen_plan.strips.retain(|s| !s.hidden);
                let plan = &mut screen_plan;
                if let Some(context)=&mut plan.item_context {context.spot_pages.retain(|p|p.sheet==page+1 || job.screen.contains_key(&(p.sheet-1)));}
                // A materialized geometry frame is immutable for this job. Only
                // replace its item layer after label placement; no registration,
                // masks or project-wide audit is needed for this screen reply.
                let cached=job.result["pages"][page].as_str().zip(job.result["items"][page]["svg"].as_str())
                    .filter(|(svg,_)|!job.ready && !svg.contains("data-print-deferred-sheet="));
                let labelled=cached.and_then(|(svg,items)|sheets::labelled_frame(svg,items,plan,page).ok());
                let (svg,items,reports)=if let Some((svg,items))=labelled {
                    let reports=plan.item_context.as_ref().and_then(|c|(!c.spot_pages.is_empty()).then(||c.spot_pages.iter().map(|p|p.report.clone()).collect::<Vec<_>>()));
                    (svg,Some(items),reports)
                }else {
                    let own = serde_json::from_value(job.result["ownership"].clone()).map_err(invalid)?;
                    let r=sheets::render_plan_frames_page(plan,&areas,&job.grains,&own,page);
                    (r.pages.get(page).ok_or_else(||invalid("invalid screen page"))?.clone(),r.items.into_iter().next(),r.stats.spot_labels)
                };
                job.screen.insert(page,serde_json::json!({"report":reports.iter().flatten().find(|report|report.sheet==page+1),"svg":svg,"items":items,"spot_labels":reports,"spot_page":plan.item_context.as_ref().and_then(|c|c.spot_pages.iter().find(|p|p.sheet==page+1)),"spots_left_off":plan.item_context.as_ref().map(|c|&c.spots_left_off)}));
            }
            return serde_json::to_vec(&job.screen[&page]).map_err(invalid);
        }
        // The plan is immutable for this job. A band is requested only when
        // its page is visible; its two PNGs are shared by all screen references.
        if action == "preview" || action == "sharp" || action.starts_with("sharp:") {
            let pixels=if action=="preview" {640.0} else if action=="sharp" {1600.0} else {action[6..].parse::<f64>().ok().filter(|n|n.is_finite() && *n>0.0).ok_or_else(||invalid("invalid print screen density"))?};
            let plan = job.plan.as_ref().ok_or_else(|| invalid("this print job has no bands"))?;
            let (strip, band) = plan.strips.iter().filter(|s| !s.hidden)
                .flat_map(|s| s.bands.iter().map(move |b| (s,b))).nth(page)
                .ok_or_else(|| invalid("invalid preview band"))?;
            let project = self.project.as_ref().ok_or_else(|| invalid("no project"))?;
            let rec = project.areas.iter().find(|a| a.id == strip.area).ok_or_else(|| invalid("preview area missing"))?;
            let output = self.outputs.get(&strip.area).ok_or_else(|| invalid("preview images not loaded"))?;
            let a = SheetArea {rec, img: print_image(project, rec, output, job.tone.get(&rec.id).unwrap_or(&rec.params.tone))};
            let k = sheets::sample_k(plan, strip);
            let image = if plan.params.enhance.denoise || plan.params.enhance.sharpen || plan.params.enhance.strip {
                self.sheet_images.image(&a.img,band.mosaic_rect_um,&job.styles[&rec.id],&output.base,job.grains.get(&rec.id).map_or(&[],Vec::as_slice),&plan.params.enhance)
            } else { preview_band_at(&a, band.mosaic_rect_um, output, k / strip.transform.unwrap_or_default().scale, plan.paper_mm, pixels, Some((&self.sheet_images, &job.styles[&rec.id]))) };
            let frame = sheets::preview_background(&image.0, band.mosaic_rect_um, job.grains.get(&rec.id).map_or(&[],Vec::as_slice));
            let n = image.0.len() as u32;
            let mut bytes = n.to_le_bytes().to_vec(); bytes.extend(image.0); bytes.extend(frame);
            return Ok(bytes);
        }
        if action == "strip_notice" {
            let plan=job.plan.as_ref().ok_or_else(||invalid("this print job has no bands"))?;
            if !plan.params.enhance.strip {return Err(invalid("background stripping is not enabled"));}
            let (strip,band)=plan.strips.iter().filter(|s|!s.hidden).flat_map(|s|s.bands.iter().map(move |b|(s,b))).nth(page).ok_or_else(||invalid("invalid notice band"))?;
            let project=self.project.as_ref().ok_or_else(||invalid("no project"))?;
            let rec=project.areas.iter().find(|a|a.id==strip.area).ok_or_else(||invalid("notice area missing"))?;
            let output=self.outputs.get(&rec.id).ok_or_else(||invalid("notice images not loaded"))?;
            let img=print_image(project,rec,output,job.tone.get(&rec.id).unwrap_or(&rec.params.tone));
            // Share the bounded enhancement cache with sharp screens and export.
            // Keep only the status in the UI, never all full-quality page images.
            let (_,status)=self.sheet_images.image(&img,band.mosaic_rect_um,&job.styles[&rec.id],&output.base,job.grains.get(&rec.id).map_or(&[],Vec::as_slice),&plan.params.enhance);
            return serde_json::to_vec(&status).map_err(invalid);
        }
        if action == "quality" {
            // A metadata-only job can acquire pixels later, but full quality must
            // never omit an area, index a missing source, or export screen tiles.
            if let Some(plan)=&job.plan {
                let missing:Vec<_>=plan.strips.iter().filter(|s|!s.hidden && !self.outputs.contains_key(&s.area)).map(|s|s.area.as_str()).collect();
                if !missing.is_empty() { return Err(invalid(format!("areas not loaded: {}; wait for full-resolution images before export",missing.join(", ")))); }
            }
            let total = job.result["pages"].as_array().map_or(0, Vec::len);
            if page != job.next || page >= total { return Err(invalid("invalid print page order")); }
            if let Some(plan) = &job.plan {
                let project = self.project.as_ref().ok_or_else(|| invalid("no project"))?;
                let areas: Vec<_> = project.areas.iter().filter_map(|rec| Some(SheetArea { rec, img: print_image(project, rec, self.outputs.get(&rec.id)?, job.tone.get(&rec.id).unwrap_or(&rec.params.tone)) })).collect();
                let bands: Vec<_> = plan.strips.iter().filter(|s| !s.hidden && s.sheet == page).flat_map(|s| s.bands.iter().map(move |b| (&s.area, b.mosaic_rect_um))).collect();
                let images = crate::util::par_map(bands.len(), |i| {
                    let (id, rect) = bands[i]; let a = areas.iter().find(|a| &a.rec.id == id).unwrap();
                    let gs: &[Grain] = job.grains.get(id).map_or(&[], Vec::as_slice);
                    let image = self.sheet_images.image(&a.img, rect, &job.styles[id], &self.outputs[id].base, gs, &plan.params.enhance);
                    (band_key(id, rect), image)
                });
                job.full.extend(images);
                if page + 1 == plan.sheet_bodies.len() {
                    // Ownership was measured in the original mount frame, before display orientation.
                    let own: ownership::Ownership = serde_json::from_value(job.result["ownership"].clone()).map_err(invalid)?;
                    let mut r = sheets::render_plan_with_images(plan, &areas, &job.grains, &own, &|ai, rect| job.full[&band_key(&areas[ai].rec.id, rect)].clone());
                    sheets::items::validate_pages(&r.plan).map_err(invalid)?;
                    if project.image_edits.is_some() { r.registration.mapping="mount_um = band.paper_to_mount × [sheet_x_mm, sheet_y_mm, 1]; SVG affine order [a,b,c,d,e,f]. mosaic_rect_um is in the oriented display frame; image_crop is in mount µm".into(); }
        r.registration.project_uuid = Some(project.uuid); r.registration.project_path = self.project_path.clone();
                    if let Some(off)=job.result.get("left_off").and_then(|v| v.as_array()) {
                        for value in off { let item: sheets::LeftOff=serde_json::from_value(value.clone()).map_err(invalid)?; if !r.left_off.iter().any(|o| o.grain.id==item.grain.id) { r.registration.left_off.push(item.clone()); r.left_off.push(item); } }
                        r.left_off_summary.cropped=r.left_off.iter().filter(|o| o.reason=="cropped").count();
                    }
                    r.dropped = job.result.get("dropped").map(|v| serde_json::from_value(v.clone()).map_err(invalid)).transpose()?.unwrap_or_default();
                    job.result = serde_json::to_value(r).map_err(invalid)?;
                    job.result["ownership"] = serde_json::to_value(own).map_err(invalid)?;
                    job.full.clear();
                }
            } else if let Some(request) = &job.fallback {
                let full = match request {
                    FullRequest::Whole { params, tone } => self.print_whole(params, tone)?,
                    FullRequest::Layout { params, tone, grains, spots, labels } => self.layout_page(params, grains, spots, labels, tone, Some(page))?,
                };
                let full: serde_json::Value = serde_json::from_str(&full).map_err(invalid)?;
                if matches!(request, FullRequest::Layout { .. }) { job.result["pages"][page] = full["pages"][0].clone(); }
                else { job.result = full; }
            }
            job.next += 1;
            job.ready = job.next == total;
            if job.ready { job.result.as_object_mut().unwrap().remove("job_id"); }
            let resident_bytes: usize = job.result["pages"].as_array().into_iter().flatten().filter_map(|v| v.as_str()).map(str::len).sum::<usize>() + job.full.values().map(|v| v.0.len()).sum::<usize>();
            return serde_json::to_vec(&serde_json::json!({"ready":job.ready,"resident_bytes":resident_bytes})).map_err(invalid);
        }
        if !job.ready { return Err(invalid("print quality is not ready")); }
        if job.items_dirty && let Some(plan)=&job.plan {
            for sheet in 1..=plan.sheet_bodies.len() {
                let page=sheets::items::page(plan,None,sheet).map_err(invalid)?;
                update_item_page(&mut job.result,&page)?;
            }
            job.items_dirty=false;
        }
        if action == "summary" {
            return serde_json::to_vec(&serde_json::json!({"registration":job.result["registration"],"stats":job.result["stats"],"spots_left_off":job.result["plan"]["item_context"]["spots_left_off"]})).map_err(invalid);
        }
        if action == "full" { return serde_json::to_vec(&job.result).map_err(invalid); }
        if action == "pdf_begin" {
            let mut pdf = crate::layout::pdf::PdfBuilder::new();
            if let Some(paper) = paper { pdf.set_paper(paper); }
            if !job.result["registration"].is_null() { pdf.attach(job.result["registration"]["registration_file"].as_str().filter(|s| !s.is_empty()).unwrap_or("print_registration.json"), serde_json::to_vec_pretty(&job.result["registration"]).map_err(invalid)?); }
            job.pdf = Some(pdf);
        }
        else if action == "pdf_prepare" {
            let svg = job.result["pages"][page].as_str().ok_or_else(|| invalid("invalid PDF page"))?;
            let pdf = job.pdf.as_mut().ok_or_else(|| invalid("PDF not started"))?;
            if pdf.prepared() != page || !pdf.is_empty() { return Err(invalid("invalid PDF preparation order")); }
            let _ = svg;
            let pages:Vec<_>=job.result["pages"].as_array().unwrap()[page..].iter().take(4).map(|v|v.as_str().ok_or_else(||invalid("invalid PDF page"))).collect::<Result<_>>()?;
            pdf.prepare_window(&pages)?;
        }
        else if action == "pdf_page" {
            let svg = job.result["pages"][page].as_str().ok_or_else(|| invalid("invalid PDF page"))?;
            let pdf = job.pdf.as_mut().ok_or_else(|| invalid("PDF not started"))?;
            if Some(pdf.prepared()) != job.result["pages"].as_array().map(Vec::len) { return Err(invalid("PDF font preparation incomplete")); }
            if pdf.len() != page { return Err(invalid("invalid PDF page order")); }
            let _ = svg;
            let pages:Vec<_>=job.result["pages"].as_array().unwrap()[page..].iter().take(4).map(|v|v.as_str().ok_or_else(||invalid("invalid PDF page"))).collect::<Result<_>>()?;
            pdf.push_window(&pages)?;
        } else if action == "pdf_finish" {
            if job.pdf.as_ref().is_none_or(|p| Some(p.len()) != job.result["pages"].as_array().map(Vec::len)) { return Err(invalid("PDF pages incomplete")); }
            return Ok(job.pdf.take().unwrap().finish());
        }
        else { return Err(invalid("unknown print task")); }
        Ok(b"{}".to_vec())
    }

    /// Strip dragging uses the same processing and display tone as pages.
    pub fn print_band_preview(&self, area_id: &str, rect: [f64;4], tone_json: &str) -> Result<Vec<u8>> {
        let tone: BTreeMap<String,ToneParams> = parse(tone_json)?;
        let project = self.project.as_ref().ok_or_else(|| invalid("no project"))?;
        let rec = self.rec(area_id)?; let output = self.out(area_id)?;
        let area = SheetArea { rec, img: print_image(project, rec, output, tone.get(area_id).unwrap_or(&rec.params.tone)) };
        let guard = self.sheet_images.job.lock().unwrap();
        let plan = guard.as_ref().and_then(|j| j.plan.as_ref()).ok_or_else(|| invalid("make sheets before editing strips"))?;
        if plan.params.enhance.denoise || plan.params.enhance.sharpen || plan.params.enhance.strip {
            drop(guard);
            return self.print_band_image(area_id, rect, tone_json);
        }
        let k=plan.sample_scales.values().map(|s|s.um_per_mm).fold(plan.um_per_mm,f64::min);
        Ok(preview_band(&area, rect, output, k, plan.paper_mm).0)
    }

    /// Pixels identical to the last sheet render for this rectangle and display tone.
    pub fn print_band_image(&self, area_id: &str, rect: [f64; 4], tone_json: &str) -> Result<Vec<u8>> {
        let tone: BTreeMap<String, ToneParams> = parse(tone_json)?;
        let project = self.project.as_ref().ok_or_else(|| invalid("no project"))?;
        let rec = self.rec(area_id)?;
        let o = self.out(area_id)?;
        let img = print_image(project, rec, o, tone.get(area_id).unwrap_or(&rec.params.tone));
        if rect.iter().any(|v| !v.is_finite()) || rect[0] < 0.0 || rect[1] < 0.0 || rect[2] > img.display_size()[0] as f64 * img.um_per_px || rect[3] > img.display_size()[1] as f64 * img.um_per_px || rect[0] >= rect[2] || rect[1] >= rect[3] { return Err(Error::Invalid("invalid band rectangle".into())); }
        let last = self.sheet_images.last.lock().unwrap();
        let defaults = LastSheet::default();
        let last = last.as_ref().unwrap_or(&defaults);
        let grains: &[Grain] = last.grains.get(area_id).map_or(&[], Vec::as_slice);
        Ok(self.sheet_images.image(&img, rect, &image_style(&last.params.enhance, &img, grains), &o.base, grains, &last.params.enhance).0)
    }

    /// The mosaic as PNG with the display tone and, as [`EnhanceParams`] asks, NLM denoising,
    /// unsharp masking and background stripping (`grains` = the area's grains JSON, needed to
    /// strip). The stored mosaic is not changed.
    pub fn export_png_enhanced(&self, area_id: &str, tone: &str, enhance_params: &str, grains: &str) -> Result<Vec<u8>> {
        let tone: ToneParams = serde_json::from_str(tone).map_err(invalid)?;
        let e: EnhanceParams = parse(enhance_params)?;
        let gs: Vec<Grain> = parse(grains)?;
        let o = self.out(area_id)?;
        let rec = self.rec(area_id)?;
        let lut = crate::photometric::tone::lut(&tone);
        let (w, h) = (o.linear.w, o.linear.h);
        let g = crate::image::Gray { w, h, px: o.base.iter().map(|&v| lut[v as usize] as f32 / 255.0).collect() };
        let mut g = enhance::denoise_sharpen(&g, &e);
        if e.strip {
            let mask = enhance::grain_mask(w, h, [0.0, 0.0], rec.um_per_px(), &gs, e.strip_margin_um).ok_or_else(|| Error::Invalid("a grain has no closed outline; background not stripped".into()))?;
            enhance::strip_background(&mut g, &mask, e.strip_grey as f32 / 255.0, rec.um_per_px()).map_err(|_| Error::Invalid("something outside every grain outline stands out; background not stripped".into()))?;
        }
        Ok(crate::image::encode_png_display_gray(w, h, &g.to_u8()))
    }
}

// A Weak retains source allocation identity without keeping replaced mosaics alive.
// Its control block prevents pointer reuse until the cached entry is removed.
struct CachedBand { used: usize, area: String, source: std::sync::Weak<Vec<u8>>, image: (Vec<u8>, String) }
#[derive(Default)]
struct LastSheet { params: SheetParams, grains: std::sync::Arc<BTreeMap<String, Vec<Grain>>> }
struct PrintGeometry { source:std::sync::Arc<str>, own:ownership::Ownership, grains:std::sync::Arc<BTreeMap<String,Vec<Grain>>> }
pub(super) struct BandImageCache {
    images: std::sync::Mutex<BTreeMap<String, CachedBand>>,
    replay: std::sync::Mutex<sheets::ReplayCache>,
    frames: std::sync::Mutex<sheets::FrameCache>,
    geometry: std::sync::Mutex<Option<std::sync::Arc<PrintGeometry>>>,
    budget: usize,
    last: std::sync::Mutex<Option<LastSheet>>,
    sequence: std::sync::atomic::AtomicUsize,
    clock: std::sync::atomic::AtomicUsize,
    job: std::sync::Mutex<PrintJobs>,
    #[cfg(test)]
    misses: std::sync::atomic::AtomicUsize,
}
impl Default for BandImageCache {
    fn default() -> Self {
        Self { geometry:Default::default(), frames: Default::default(), replay: Default::default(), images: Default::default(), budget: 64 * 1024 * 1024,
            last: Default::default(), sequence: Default::default(), clock: Default::default(), job: Default::default(),
            #[cfg(test)] misses: Default::default() }
    }
}
impl BandImageCache {
    pub(super) fn replay_bytes(&self)->usize { self.replay.lock().unwrap().retained_bytes() }
    pub(super) fn clear(&self) { *self.geometry.lock().unwrap()=None; self.frames.lock().unwrap().clear(); *self.replay.lock().unwrap()=Default::default(); self.sequence.fetch_add(1, std::sync::atomic::Ordering::SeqCst); self.images.lock().unwrap().clear(); *self.last.lock().unwrap() = None; *self.job.lock().unwrap() = PrintJobs::default(); }
    fn trim_images(&self) {
        let budget=self.budget.saturating_sub(self.replay_bytes());
        let mut cache=self.images.lock().unwrap();
        let mut bytes:usize=cache.values().map(|v|v.image.0.len()).sum();
        while bytes>budget {
            let key=cache.iter().min_by_key(|(_,v)|v.used).map(|(k,_)|k.clone()).unwrap();
            bytes-=cache.remove(&key).unwrap().image.0.len();
        }
    }
    fn image(&self, img: &crate::layout::AreaImage, rect: [f64; 4], style: &str, source: &std::sync::Arc<Vec<u8>>, grains: &[Grain], enhance: &EnhanceParams) -> (Vec<u8>, String) {
        let key = format!("{}:{:p}:{}:{}:{}:{:?}:{}", img.id, std::sync::Arc::as_ptr(source), img.w, img.h, img.um_per_px.to_bits(), rect.map(f64::to_bits), style);
        let used = self.clock.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        if let Some(entry) = self.images.lock().unwrap().get_mut(&key) { entry.used = used; return entry.image.clone(); }
        #[cfg(test)]
        self.misses.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let image = sheets::band_png(img, rect, grains, enhance);
        let mut cache = self.images.lock().unwrap();
        cache.retain(|_, v| v.source.strong_count() > 0 && (v.area != img.id || v.source.ptr_eq(&std::sync::Arc::downgrade(source))));
        let budget = self.budget.saturating_sub(self.replay_bytes());
        if image.0.len() > budget { return image; }
        while cache.values().map(|v| v.image.0.len()).sum::<usize>() + image.0.len() > budget {
            let oldest = cache.iter().min_by_key(|(_, v)| v.used).map(|(k, _)| k.clone()).unwrap(); cache.remove(&oldest);
        }
        cache.insert(key, CachedBand { used, area: img.id.into(), source: std::sync::Arc::downgrade(source), image: image.clone() }); image
    }
}
fn image_style(enhance: &EnhanceParams, img: &crate::layout::AreaImage, grains: &[Grain]) -> String {
    let mut bytes = serde_json::to_vec(enhance).expect("enhancement serializes");
    bytes.extend_from_slice(&img.lut);
    bytes.extend(serde_json::to_vec(&img.edits).expect("edits serialize"));
    if enhance.strip { bytes.extend(serde_json::to_vec(grains).expect("grains serialize")); }
    crate::util::sha256_hex(&bytes)
}
// Screen/item-only measurements share render_plan_mode's visible-strip view.
// Hidden strips remain in the original plan for replay, history and registration.
fn visible_items_page(plan:&sheets::SheetPlan,raw:Option<&serde_json::Value>,sheet:usize)->std::result::Result<sheets::items::ItemPage,String> {
    if !plan.strips.iter().any(|s|s.hidden) {return sheets::items::page(plan,raw,sheet);}
    let mut visible=plan.clone();visible.strips.retain(|s|!s.hidden);
    sheets::items::page(&visible,raw,sheet)
}

fn validate_plan(plan: &sheets::SheetPlan, areas: &[SheetArea], grains: &BTreeMap<String, Vec<Grain>>) -> Result<()> {
    let valid = plan.um_per_mm.is_finite() && plan.um_per_mm > 0.0 && !plan.sheet_bodies.is_empty()
        && plan.sample_scales.values().all(|a| a.um_per_mm.is_finite() && a.um_per_mm > 0.0)
        && plan.targets.iter().all(|(id, ids)| areas.iter().any(|a| &a.rec.id == id) && ids.iter().all(|idg| grains.get(id).is_some_and(|gs| gs.iter().any(|g| &g.id == idg))))
        && areas.iter().all(|a| plan.targets.contains_key(&a.rec.id))
        && plan.sheet_bodies.iter().enumerate().all(|(i, b)| b.sheet == i + 1 && b.body_rect_mm.iter().all(|v| v.is_finite()))
        && plan.lines.as_ref().is_none_or(|lines| lines.iter().all(|ln| ln.sheet < plan.sheet_bodies.len() && ln.strips.iter().all(|i| *i < plan.strips.len())))
        && plan.strips.iter().all(|s| !s.hidden && s.key.area == s.area && s.sheet < plan.sheet_bodies.len() && s.origin_mm.iter().chain(&s.size_mm).all(|v| v.is_finite()) && plan.targets.get(&s.area).is_some_and(|ids| s.bands.iter().all(|b| b.key.area == s.area && b.mosaic_rect_um.iter().all(|v| v.is_finite()) && b.mosaic_rect_um[0] < b.mosaic_rect_um[2] && b.mosaic_rect_um[1] < b.mosaic_rect_um[3] && b.grains.iter().all(|id| ids.contains(id)))));
    if valid { Ok(()) } else { Err(Error::Invalid("invalid plan or source grains changed; make sheets again".into())) }
}

/// Geometry is identical with or without resident pixels. Never sample this
/// empty pixel slice: only frame planning, labels and item pages use this view.
fn print_geometry<'a>(project: &'a crate::project::Project, rec: &'a crate::project::AreaRecord, out: Option<&'a super::pipeline::AreaOutput>, tone: &ToneParams) -> Option<crate::layout::AreaImage<'a>> {
    if let Some(out)=out {return Some(print_image(project,rec,out,tone));}
    let mosaic=rec.mosaic.as_ref()?;
    if mosaic.w==0 || mosaic.h==0 || !rec.um_per_px().is_finite() || rec.um_per_px()<=0.0 {return None;}
    let u=rec.um_per_px();
    Some(crate::layout::AreaImage {
        source_size_um:Some([mosaic.w as f64*u,mosaic.h as f64*u]),
        edits:project.image_edits.as_ref().filter(|e|e.version==1).and_then(|e|e.areas.get(&rec.id)),
        id:&rec.id,name:&rec.name,sample:if rec.sample.is_empty(){&rec.name}else{&rec.sample},
        w:mosaic.w,h:mosaic.h,px:&[],lut:crate::photometric::tone::lut(tone),um_per_px:u,
    })
}

pub(super) fn print_image<'a>(project: &'a crate::project::Project, rec: &'a crate::project::AreaRecord, out: &'a super::pipeline::AreaOutput, tone: &ToneParams) -> crate::layout::AreaImage<'a> {
    let mut img=super::pipeline::area_image(rec,out,tone);
    img.source_size_um=Some([img.w as f64*img.um_per_px,img.h as f64*img.um_per_px]);
    img.edits=project.image_edits.as_ref().filter(|e| e.version==1).and_then(|e| e.areas.get(&rec.id)); img
}
fn add_image_left_off(r: &mut sheets::SheetResult, project: &crate::project::Project, source: &str) -> Result<()> {
    if project.image_edits.is_none() {return Ok(());}
    let grains: BTreeMap<String,Vec<Grain>>=parse(source)?;
    for area in &project.areas {
        let e=project.image_edits.as_ref().filter(|e| e.version==1).and_then(|e| e.areas.get(&area.id));
        for g in grains.get(&area.id).into_iter().flatten().filter(|g| e.is_some_and(|e| !e.visible(g.centroid_um))) {
            let off=sheets::LeftOff { grain: sheets::StrayGrain { area:area.id.clone(),id:g.id,number:g.number,label:g.label.clone(),eq_diameter_um:g.eq_diameter_um,centroid_um:g.centroid_um,bbox_um:g.bbox_um },reason:"cropped".into() };
            r.left_off.push(off.clone()); r.registration.left_off.push(off);
        }
    }
    r.left_off_summary.cropped=r.left_off.iter().filter(|o| o.reason=="cropped").count(); Ok(())
}

fn band_key(area: &str, rect: [f64; 4]) -> String { format!("{area}:{:?}", rect.map(f64::to_bits)) }
enum FullRequest {
    Whole { params: String, tone: String },
    Layout { params: String, tone: String, grains: String, spots: String, labels: String },
}
struct PrintJob {
    screen: BTreeMap<usize,serde_json::Value>,
    items_dirty: bool,
    id: usize,
    next: usize,
    ready: bool,
    sources: Vec<(String, (usize, usize, String))>,
    styles: BTreeMap<String,String>,
    plan: Option<sheets::SheetPlan>,
    grains: std::sync::Arc<BTreeMap<String, Vec<Grain>>>,
    tone: BTreeMap<String, ToneParams>,
    full: BTreeMap<String, (Vec<u8>, String)>,
    result: serde_json::Value,
    fallback: Option<FullRequest>,
    pdf: Option<crate::layout::pdf::PdfBuilder>,
}
// Candidates own their state until the caller explicitly accepts or cancels them.
// The displayed job remains addressable across failed renders and stale replies.
#[derive(Default)]
struct PrintJobs { active: Option<usize>, jobs: BTreeMap<usize,PrintJob> }
impl PrintJobs {
    fn insert(&mut self, job:PrintJob) {
        // One accepted job and one successor; superseded probes are disposable.
        self.jobs.retain(|id,_|Some(*id)==self.active);
        self.jobs.insert(job.id,job);
    }
    fn remove(&mut self,id:usize) { self.jobs.remove(&id);if self.active==Some(id){self.active=None;} }
    fn current(&self)->Option<usize> { self.active.or_else(||self.jobs.last_key_value().map(|(id,_)|*id)) }
    fn as_ref(&self)->Option<&PrintJob> { self.jobs.get(&self.current()?) }
    fn as_mut(&mut self)->Option<&mut PrintJob> { let id=self.current()?;self.jobs.get_mut(&id) }
}
fn preview_band(a: &SheetArea, rect: [f64; 4], output: &super::pipeline::AreaOutput, k: f64, paper: [f64; 2]) -> (Vec<u8>, String) {
    // Compatibility API: persisted legacy-preview goldens retain their pixels.
    // Interactive screens use preview_band_at with the actual device density.
    let target_u=k*paper[0].max(paper[1])/1600.0;
    let level=output.pyramid.levels.iter().find(|(i,_)|a.img.um_per_px*i.scale as f64>=target_u).unwrap_or_else(||output.pyramid.levels.last().unwrap());
    let img=crate::layout::AreaImage {w:level.0.w,h:level.0.h,px:&level.1,um_per_px:a.img.um_per_px*level.0.scale as f64,..a.img};
    sheets::band_png(&img,rect,&[],&EnhanceParams::default())
}
fn preview_band_at(a: &SheetArea, rect: [f64; 4], output: &super::pipeline::AreaOutput, k: f64, paper: [f64; 2], pixels: f64, cache: Option<(&BandImageCache, &str)>) -> (Vec<u8>, String) {
    let target_u = k * paper[0].max(paper[1]) / pixels;
    let level = output.pyramid.levels.iter().rev().find(|(i, _)| a.img.um_per_px * i.scale as f64 <= target_u).unwrap_or(&output.pyramid.levels[0]);
    let img = crate::layout::AreaImage { w: level.0.w, h: level.0.h, px: &level.1, um_per_px: a.img.um_per_px * level.0.scale as f64, ..a.img };
    if let Some((cache, style)) = cache { cache.image(&img, rect, &format!("screen:{style}"), &output.base, &[], &EnhanceParams::default()) }
    else { sheets::band_png(&img, rect, &[], &EnhanceParams::default()) }
}

fn update_item_page(result:&mut serde_json::Value,page:&sheets::items::ItemPage)->Result<()> {
    let index=page.sheet-1;
    let previous=result["items"][index]["svg"].as_str().ok_or_else(||invalid("cached page has no item layer; render the plan once"))?;
    let svg=result["pages"][index].as_str().ok_or_else(||invalid("invalid cached page"))?;
    let old=sheets::items::inner(previous);
    if !svg.contains(old) {return Err(invalid("cached item layer changed; render the plan once"));}
    let mut svg=svg.replacen(old,sheets::items::inner(&page.svg),1);
    if let Some(start)=svg.find("<style data-page-fonts=") {
        let end=svg[start..].find("</style>").ok_or_else(||invalid("cached font style is incomplete"))?+start+8;
        svg.replace_range(start..end,&sheets::item_fonts::svg_style_for(&page.items));
    }
    result["pages"][index]=svg.into();result["items"][index]=serde_json::to_value(page).map_err(invalid)?;
    Ok(())
}


#[cfg(test)]
mod tests {
    #[test]
    fn clearing_print_caches_releases_the_retired_source_identity() {
        let cache=super::BandImageCache::default();
        let source:std::sync::Arc<str>="invented retired source".into();
        let retired=std::sync::Arc::downgrade(&source);
        cache.replay.lock().unwrap().source=source.clone();
        *cache.geometry.lock().unwrap()=Some(std::sync::Arc::new(super::PrintGeometry {source:source.clone(),own:Default::default(),grains:Default::default()}));
        drop(source);assert!(retired.upgrade().is_some());
        cache.clear();assert!(retired.upgrade().is_none());
    }
    use super::*;
    #[test]
    fn band_cache_evicts_the_least_recently_used_and_refuses_oversized_images() {
        let source = std::sync::Arc::new(vec![128; 64*64]);
        let img = crate::layout::AreaImage { source_size_um: None, edits: None, id:"a",name:"a",sample:"a",w:64,h:64,px:&source,lut:std::array::from_fn(|i| i as u8),um_per_px:1.0 };
        let e = EnhanceParams::default(); let style = image_style(&e,&img,&[]);
        let a = [0.0,0.0,16.0,16.0]; let b = [16.0,0.0,32.0,16.0]; let c = [32.0,0.0,48.0,16.0];
        let bytes = sheets::band_png(&img,a,&[],&e).0.len();
        let cache = BandImageCache { budget: bytes*2, ..Default::default() };
        cache.image(&img,a,&style,&source,&[],&e); cache.image(&img,b,&style,&source,&[],&e);
        cache.image(&img,a,&style,&source,&[],&e); cache.image(&img,c,&style,&source,&[],&e);
        assert_eq!(cache.images.lock().unwrap().len(),2);
        cache.image(&img,a,&style,&source,&[],&e);
        assert_eq!(cache.misses.load(std::sync::atomic::Ordering::Relaxed),3);
        cache.image(&img,b,&style,&source,&[],&e);
        assert_eq!(cache.misses.load(std::sync::atomic::Ordering::Relaxed),4);
        assert!(cache.images.lock().unwrap().values().map(|v| v.image.0.len()).sum::<usize>() <= bytes*2);
        let small = BandImageCache { budget: bytes-1, ..Default::default() };
        small.image(&img,a,&style,&source,&[],&e); assert!(small.images.lock().unwrap().is_empty());
    }
    #[test]
    fn band_images_reuse_enhancement_and_invalidate_source_tone_and_rectangle() {
        let cache = BandImageCache::default();
        let source = std::sync::Arc::new((0..64*64).map(|i| (i % 255) as u8).collect::<Vec<_>>());
        let mut img = crate::layout::AreaImage { source_size_um: None, edits: None, id: "A1", name: "zr-1", sample: "zr-1", w: 64, h: 64, px: &source, lut: std::array::from_fn(|i| i as u8), um_per_px: 1.0 };
        let e = EnhanceParams { denoise: true, sharpen: true, ..Default::default() };
        let rect = [0.0, 0.0, 50.0, 50.0];
        let style = image_style(&e, &img, &[]);
        let first = cache.image(&img, rect, &style, &source, &[], &e);
        assert_eq!(first, cache.image(&img, rect, &style, &source, &[], &e));
        assert_eq!(cache.misses.load(std::sync::atomic::Ordering::Relaxed), 1);
        let cropped = cache.image(&img, [0.0, 0.0, 40.0, 50.0], &style, &source, &[], &e); assert_ne!(first.0, cropped.0);
        img.lut = crate::photometric::tone::lut(&ToneParams { exposure: 0.7, contrast: 40.0, ..ToneParams::neutral() });
        let retone = cache.image(&img, rect, &image_style(&e, &img, &[]), &source, &[], &e); assert_ne!(first.0, retone.0);
        let next = std::sync::Arc::new(vec![1; 64*64]); img.px = &next;
        let replaced = cache.image(&img, rect, &image_style(&e, &img, &[]), &next, &[], &e); assert_ne!(retone.0, replaced.0);
        assert_eq!(cache.misses.load(std::sync::atomic::Ordering::Relaxed), 4);
        assert_eq!(cache.images.lock().unwrap().len(), 1);
    }
}
