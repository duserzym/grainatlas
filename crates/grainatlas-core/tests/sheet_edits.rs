// Historical planner assertions explicitly use planner_version 0; v2 is tested in automatic_layout.rs.
//! Entirely generated grains, pixels and stable ids for the strip-edit contract.
#[path = "../examples/support/mod.rs"] mod support;
use std::collections::{BTreeMap, BTreeSet};
use grainatlas_core::{layout::{AreaImage, sheets::{self, *}, sheets::edit::Axis}, ownership::Ownership, project::AreaRecord, segment::Grain};
use serde_json::json;

struct Fixture { rec: AreaRecord, px: Vec<u8>, gs: BTreeMap<String, Vec<Grain>>, params: SheetParams }
impl Fixture {
    fn new() -> Self {
        let (_, project, _) = support::synthetic();
        let mut rec = project.areas[0].clone(); rec.id = "A1".into(); rec.name = "zr-1".into(); rec.sample = "zr-1".into(); rec.mosaic = None; rec.placement = None;
        let gs = (0..8).map(|i| {
            let x = 80.0 + i as f64 * 160.0;
            serde_json::from_value(json!({ "id": format!("10000000-0000-4000-8000-{:012}", i+1), "number": i+1,
                "polygon_um": [[x-20.0,80.0],[x+20.0,80.0],[x+20.0,140.0],[x-20.0,140.0]],
                "bbox_um": [x-20.0,80.0,x+20.0,140.0], "centroid_um": [x,110.0], "area_um2":2400.0,
                "eq_diameter_um":55.0,"major_um":60.0,"minor_um":40.0,"orientation_deg":0.0,"mean_intensity":0.5,"manual":true,"scale_bar_um":20.0 })).unwrap()
        }).collect();
        Self { rec, px: vec![110; 1600*300], gs: BTreeMap::from([("A1".into(), gs)]), params: SheetParams { planner_version: 0, packing: Packing::Packed, um_per_mm: 8.0, context_um: 180.0, pad_um: 10.0, min_cluster_grains: 0, min_cut_grains: 1, enhance: Default::default(), ..Default::default() } }
    }
    fn areas(&self) -> Vec<SheetArea<'_>> { vec![SheetArea { rec: &self.rec, img: AreaImage { source_size_um: None, edits: None, id: "A1", name: "zr-1", sample: "zr-1", w:1600, h:300, px:&self.px, lut:std::array::from_fn(|i| i as u8), um_per_px:1.0 } }] }
    fn plan(&self) -> SheetPlan { plan_sheets(&self.params, &self.areas(), &self.gs, &Ownership::default(), &SheetMeta { package:"mount A".into(), ..Default::default() }) }
    fn apply(&self, plan: &SheetPlan, edits: &[StripEdit]) -> EditedPlan { apply_edits(plan, edits, &self.areas(), &self.gs) }
    fn render(&self, p: &SheetPlan) -> SheetResult { render_plan(p, &self.areas(), &self.gs, &Ownership::default()) }
    fn check(&self, p: &SheetPlan) {
        let r = self.render(p);
        for b in &r.registration.bands {
            for d in 0..2 { assert!(((b.sheet_rect_mm[d+2] - b.sheet_rect_mm[d]) * p.um_per_mm - (b.mosaic_rect_um[d+2] - b.mosaic_rect_um[d])).abs() < 1e-8); }
        }
        for (area, ids) in &p.targets { for id in ids {
            let owners: Vec<_> = r.registration.bands.iter().filter(|b| &b.area == area && b.grains.iter().any(|g| &g.id == id)).collect();
            let off = p.left_off.iter().filter(|g| &g.grain.area == area && &g.grain.id == id).count();
            assert_eq!(owners.len() + off, 1, "one owner or left off");
            if let Some(b) = owners.first() { let g = self.gs[area].iter().find(|g| &g.id == id).unwrap(); for d in 0..2 { assert!(b.mosaic_rect_um[d] <= g.bbox_um[d] && b.mosaic_rect_um[d+2] >= g.bbox_um[d+2]); } }
        } }
        for (kind, count) in [(ProblemKind::Overlap,r.stats.bands_overlapping),(ProblemKind::OutsideBody,r.stats.bands_outside_body),(ProblemKind::GrainCut,r.stats.grains_cut),(ProblemKind::PrintedTwice,r.stats.grains_twice)] { assert_eq!(r.problems.iter().filter(|p| p.kind == kind).count(), count, "audit agrees with {kind:?}"); }
    }
}
fn keys(plan: &SheetPlan) -> (StripKey, StripKey) { (plan.strips[0].key.clone(), plan.strips[0].bands[0].key.clone()) }
fn split_edit(band: &StripKey) -> StripEdit { StripEdit::Split { band:band.clone(), axis:Axis::X, at_um:640.0 } }

#[test]
fn project_print_edits_round_trip_preserves_registered_data_and_unknown_keys() {
    use grainatlas_core::project::Project;
    let (_,mut project,_)=support::synthetic();
    project.extra.insert("future_key".into(),json!({"ids":["A1","zr-1"],"value":42,"nested":{"keep":true}}));
    let legacy=project.to_json();let reopened=Project::from_json(&legacy).unwrap();
    assert!(reopened.print_sheets.is_none());assert!(!serde_json::to_value(&reopened).unwrap().as_object().unwrap().contains_key("print_sheets"));assert_eq!(reopened.to_json(),legacy);
    let f=Fixture::new();let plan=f.plan();let (strip,band)=keys(&plan);
    let stored=PrintEdits {base_plan:None,anchors:vec![],version:1,params:plan.params.clone(),um_per_mm:plan.um_per_mm,edits:vec![StripEdit::Label {strip:strip.clone(),text:"zr-1".into()},split_edit(&band),StripEdit::Hide {strip}]};
    // Simulate the previously untyped extra key as it appears in an existing project.json.
    let mut old:serde_json::Value=serde_json::from_str(&legacy).unwrap();old["print_sheets"]=serde_json::to_value(&stored).unwrap();
    let typed=Project::from_json(&old.to_string()).unwrap();assert_eq!(typed.print_sheets,Some(stored.into()));assert!(!typed.extra.contains_key("print_sheets"));
    let mut without_print=typed.clone();without_print.print_sheets=None;
    assert_eq!(without_print.to_json(),legacy,"every other key, including grains, spots, labels, ids, grainatlas_ui and upbdb survives");
    let saved=typed.to_json();assert_eq!(Project::from_json(&saved).unwrap().to_json().as_bytes(),saved.as_bytes());
}

#[test]
fn unreadable_project_print_edits_preserve_raw_json_and_registered_data() {
    use grainatlas_core::project::{Project, StoredPrintEdits};
    let (mut session,mut project,_)=support::synthetic();
    project.extra.insert("future_key".into(),json!({"ids":["A1","zr-1"],"nested":{"keep":true}}));
    let baseline=project.to_json();let before:serde_json::Value=serde_json::from_str(&baseline).unwrap();
    let atlas=session.atlas_files(&baseline,"").unwrap();let published_before:serde_json::Value=serde_json::from_slice(&atlas.iter().find(|(name,_)|name=="project.json").unwrap().1).unwrap();
    let raw=json!({"params":{"packing":"packed"},"um_per_mm":8.0,"edits":[{"op":"repack"},{"op":"future_edit","strip":{"area":"A1","grains_hash":"a1","split":0},"value":[42.12345678912345,{"keep":true}]}],"future_key":"zr-1"});
    for raw in [raw,json!({"params":{},"edits":[{"op":"move","sheet":"bad"}]}),json!({"params":42,"edits":[]}),json!(null),json!(false),json!([42]),json!("zr-1")] {
        let mut input=before.clone();input["print_sheets"]=raw.clone();let input=serde_json::to_string_pretty(&input).unwrap();
        let loaded=Project::from_json(&input).unwrap();assert_eq!(loaded.print_sheets,Some(StoredPrintEdits::Raw(raw.clone())));
        assert_eq!(serde_json::from_str::<Project>(&input).unwrap(),loaded);
        let saved=loaded.to_json();let mut value:serde_json::Value=serde_json::from_str(&saved).unwrap();
        assert_eq!(value["print_sheets"].to_string().as_bytes(),raw.to_string().as_bytes(),"raw JSON value survives byte-for-byte");
        value.as_object_mut().unwrap().remove("print_sheets");assert_eq!(value,before,"all other project keys survive");
        assert_eq!(Project::from_json(&saved).unwrap().to_json().as_bytes(),saved.as_bytes());
        session.load_project(&saved).unwrap();assert_eq!(session.project.as_ref().unwrap(),&loaded);
        let files=session.project_files(&saved).unwrap();let folder=&files.iter().find(|(name,_)|name=="project.json").unwrap().1;
        assert_eq!(serde_json::from_slice::<serde_json::Value>(folder).unwrap()["print_sheets"],raw);
        let atlas=session.atlas_files(&saved,"").unwrap();let mut published:serde_json::Value=serde_json::from_slice(&atlas.iter().find(|(name,_)|name=="project.json").unwrap().1).unwrap();
        assert_eq!(published["print_sheets"].to_string().as_bytes(),raw.to_string().as_bytes());
        published.as_object_mut().unwrap().remove("print_sheets");assert_eq!(published,published_before);
    }
}

#[test]
fn reopened_project_replays_the_same_registration_and_survives_all_save_records() {
    use grainatlas_core::project::session::Session;
    let (mut session,mut project,pixels)=support::synthetic();
    let gs=project.extra["grainatlas_ui"]["grains"].to_string();
    let params=SheetParams { planner_version: 0,packing:Packing::Packed,um_per_mm:8.0,enhance:Default::default(),..Default::default()};let params_json=serde_json::to_string(&params).unwrap();
    let automatic:serde_json::Value=serde_json::from_str(&session.print_sheets(&params_json,&gs,"{}").unwrap()).unwrap();
    let plan:SheetPlan=serde_json::from_value(automatic["plan"].clone()).unwrap();
    project.print_sheets=Some(PrintEdits {base_plan:None,anchors:vec![],version:1,params:plan.params.clone(),um_per_mm:plan.um_per_mm,edits:vec![StripEdit::AddSheet {at:1},StripEdit::Move {strip:plan.strips[0].key.clone(),sheet:1,origin_mm:Some([20.0,90.0])}]}.into());
    let edits=serde_json::to_string(project.print_sheets.as_ref().unwrap()).unwrap();
    let before:serde_json::Value=serde_json::from_str(&session.print_plan_render(&automatic["plan"].to_string(),&edits,&gs,"{}").unwrap()).unwrap();assert!(before.get("dropped").is_none_or(|d|d.as_array().unwrap().is_empty()));assert_eq!(before["registration"]["bands"][0]["sheet"],2);
    let saved=project.to_json();
    let files=session.project_files(&saved).unwrap();let folder=&files.iter().find(|(name,_)| name=="project.json").unwrap().1;
    assert_eq!(serde_json::from_slice::<serde_json::Value>(folder).unwrap(),serde_json::from_str::<serde_json::Value>(&saved).unwrap());
    let atlas=session.atlas_files(&saved,"").unwrap();let published=&atlas.iter().find(|(name,_)| name=="project.json").unwrap().1;
    let mut expected=serde_json::to_value(&project.print_sheets).unwrap();grainatlas_core::atlas::canonical(&mut expected);
    assert_eq!(serde_json::from_slice::<serde_json::Value>(published).unwrap()["print_sheets"],expected);
    let mut reopened=Session::new("mount A");reopened.load_project(&saved).unwrap();reopened.load_bundle_area("a",support::W,support::H,pixels).unwrap();
    assert_eq!(reopened.project.as_ref().unwrap().to_json().as_bytes(),saved.as_bytes());
    let automatic:serde_json::Value=serde_json::from_str(&reopened.print_sheets(&params_json,&gs,"{}").unwrap()).unwrap();
    let stored=serde_json::to_string(reopened.project.as_ref().unwrap().print_sheets.as_ref().unwrap()).unwrap();
    let after:serde_json::Value=serde_json::from_str(&reopened.print_plan_render(&automatic["plan"].to_string(),&stored,&gs,"{}").unwrap()).unwrap();
    assert!(after.get("dropped").is_none_or(|d|d.as_array().unwrap().is_empty()));assert_eq!(before["registration"].to_string().as_bytes(),after["registration"].to_string().as_bytes());assert_eq!(before["pages"],after["pages"]);
}

#[test]
fn moving_changes_only_sheet_and_paper_translation() {
    let f=Fixture::new(); let p=f.plan(); let (strip,_)=keys(&p); let before=f.render(&p);
    let result=f.apply(&p,&[StripEdit::AddSheet {at:1},StripEdit::Move {strip,sheet:1,origin_mm:Some([30.0,90.0])}]);
    assert_eq!(result.applied,2); assert!(result.dropped.is_empty()); let after=f.render(&result.plan);
    for (a,b) in before.registration.bands.iter().zip(&after.registration.bands) { let mut a=a.clone(); a.sheet=b.sheet; a.sheet_rect_mm=b.sheet_rect_mm; assert_eq!(&a,b); }
    f.check(&result.plan);
}
#[test]
fn crop_refuses_target_crossings_and_clamps_to_image_edges() {
    let f=Fixture::new();let p=f.plan();let (_,band)=keys(&p);
    let bad=f.apply(&p,&[StripEdit::Crop {band:band.clone(),mosaic_rect_um:[80.0,0.0,1600.0,300.0]}]);
    assert_eq!(bad.applied,0);assert_eq!(bad.plan,p);assert_eq!(bad.dropped[0].reason,"would cut grain 1");
    let good=f.apply(&p,&[StripEdit::Crop {band,mosaic_rect_um:[-50.0,-20.0,2000.0,400.0]}]);
    assert_eq!(good.plan.strips[0].bands[0].mosaic_rect_um,[0.0,0.0,1600.0,300.0]);f.check(&good.plan);
}
#[test]
fn shrinking_and_growing_crops_account_for_every_target() {
    let f=Fixture::new();let p=f.plan();let (_,band)=keys(&p);
    let shrink=StripEdit::Crop {band:band.clone(),mosaic_rect_um:[300.0,60.0,1250.0,160.0]};
    let r=f.apply(&p,std::slice::from_ref(&shrink));
    assert_eq!(r.left_off.iter().map(|g|g.grain.number).collect::<Vec<_>>(),[1,2]);assert!(r.left_off.iter().all(|g|g.reason=="cropped"));f.check(&r.plan);
    let grown=f.apply(&p,&[shrink,StripEdit::Crop {band,mosaic_rect_um:p.strips[0].bands[0].mosaic_rect_um}]);
    assert!(grown.left_off.is_empty());f.check(&grown.plan);
}
#[test]
fn growth_adds_context_without_stealing_and_crop_loss_is_adopted() {
    let mut f=Fixture::new();f.params.context_um=20.0;let p=f.plan();assert!(p.strips.len()>=2);
    let a=p.strips[0].bands[0].key.clone();let b=p.strips[1].bands[0].key.clone();
    let grow=StripEdit::Crop {band:a.clone(),mosaic_rect_um:[30.0,60.0,290.0,160.0]};
    let r=f.apply(&p,std::slice::from_ref(&grow));let rendered=f.render(&r.plan);
    let first=rendered.registration.bands.iter().find(|b|b.grains.iter().any(|g|g.number==1)).unwrap();
    assert_eq!(first.grains.len(),1);assert!(first.context.iter().any(|g|g.number==2));f.check(&r.plan);
    let adopted=f.apply(&p,&[grow,StripEdit::Crop {band:b,mosaic_rect_um:[260.0,60.0,290.0,160.0]}]);
    assert!(adopted.left_off.is_empty());assert_eq!(adopted.plan.strips[0].bands[0].grains.len(),2);f.check(&adopted.plan);
}
#[test]
fn split_uses_repeated_cut_geometry_and_join_restores_parent() {
    let f=Fixture::new();let p=f.plan();let (_,band)=keys(&p);
    let split=f.apply(&p,&[split_edit(&band)]);assert!(split.dropped.is_empty());let bs=&split.plan.strips[0].bands;assert_eq!(bs.len(),2);assert!(f.render(&split.plan).registration.bands.iter().all(|b|!b.repeated_um.is_empty()));
    let join=StripEdit::Join {band_a:bs[0].key.clone(),band_b:bs[1].key.clone()};
    let r=f.apply(&p,&[split_edit(&band),join]);assert!(r.dropped.is_empty());
    // Inverse edits restore packed pages and band records, strays and left_off.
    // Registration still says edited and retains the split/join counts.
    let before=f.render(&p);let after=f.render(&r.plan);assert_eq!(serde_json::to_vec(&before.registration.bands).unwrap(),serde_json::to_vec(&after.registration.bands).unwrap());assert_eq!(before.pages,after.pages);
    assert_eq!(before.registration.strays,after.registration.strays);assert!(before.registration.left_off.is_empty() && after.registration.left_off.is_empty());
    assert_eq!(before.registration.layout,"packed");assert!(before.registration.edits.is_none());assert_eq!(after.registration.layout,"edited");
    let counts=after.registration.edits.unwrap();assert_eq!((counts.splits,counts.joins),(1,1));f.check(&r.plan);
    let bad=f.apply(&p,&[StripEdit::Split {band,axis:Axis::X,at_um:80.0}]);assert_eq!(bad.dropped[0].reason,"would cut grain 1");
}
#[test]
fn hide_show_restores_geometry_ownership_and_svg() {
    let f=Fixture::new();let p=f.plan();let (strip,_)=keys(&p);let hide=StripEdit::Hide {strip:strip.clone()};
    let hidden=f.apply(&p,std::slice::from_ref(&hide));assert_eq!(f.render(&hidden.plan).left_off_summary.hidden,8);assert_eq!(hidden.left_off.len(),8);assert!(hidden.left_off.iter().all(|g|g.reason=="hidden"));assert!(f.render(&hidden.plan).registration.bands.is_empty());f.check(&hidden.plan);
    // Inverse edits restore packed pages and band records, strays and left_off.
    // Registration still says edited and retains the hide count.
    let shown=f.apply(&p,&[hide,StripEdit::Show {strip}]);let a=f.render(&p);let b=f.render(&shown.plan);assert_eq!(a.pages,b.pages);assert_eq!(a.registration.bands,b.registration.bands);assert!(shown.left_off.is_empty());assert_eq!(shown.plan.strips,p.strips);
    assert_eq!(a.registration.strays,b.registration.strays);assert!(a.registration.left_off.is_empty() && b.registration.left_off.is_empty());assert_eq!(a.registration.layout,"packed");assert!(a.registration.edits.is_none());assert_eq!(b.registration.layout,"edited");assert_eq!(b.registration.edits.unwrap().hidden_strips,1);f.check(&shown.plan);
}
#[test]
fn separated_notes_follow_neighbours_sheet_at_render_time() {
    let f=Fixture::new();let p=f.plan();let (strip,band)=keys(&p);
    let split=f.apply(&p,&[split_edit(&band)]);let second=split.plan.strips[0].bands[1].key.clone();
    let edits=[split_edit(&band),StripEdit::Separate {strip},StripEdit::AddSheet {at:1},StripEdit::Move {strip:second,sheet:1,origin_mm:Some([10.0,80.0])}];
    let r=f.apply(&p,&edits);assert!(r.dropped.is_empty());assert_eq!(r.plan.strips.len(),2);assert!(r.plan.strips.iter().all(|s|s.labelled && s.bands.len()==1));
    let rendered=f.render(&r.plan);assert!(rendered.pages[0].contains("continues on sheet 2"));assert!(rendered.pages[1].contains("continues on sheet 1"));f.check(&r.plan);
}
#[test]
fn overlap_bounds_and_header_problems_agree_with_audit() {
    let mut f=Fixture::new();f.params.context_um=20.0;let p=f.plan();let first=&p.strips[0];let key=p.strips[1].key.clone();
    for origin in [first.origin_mm,[0.0,0.0],[420.0,270.0]] { let r=f.apply(&p,&[StripEdit::Move {strip:key.clone(),sheet:0,origin_mm:Some(origin)}]);assert!(!r.problems.is_empty());f.check(&r.plan); }
}
#[test]
fn replay_reports_parameter_and_missing_key_changes() {
    let f=Fixture::new();let p=f.plan();let (strip,_)=keys(&p);let edits=vec![StripEdit::Hide {strip}];
    let mut stored=PrintEdits {base_plan:None,anchors:vec![],version:1,um_per_mm:p.um_per_mm,params:p.params.clone(),edits:edits.clone()};stored.params.um_per_mm=16.0;
    let r=replay(&p,&stored,&f.areas(),&f.gs);assert_eq!(r.applied,0);assert_eq!(r.dropped[0].reason,"parameters changed (um_per_mm)");
    let mut changed=p.clone();changed.strips[0].key.grains_hash="removed".into();
    let r=f.apply(&changed,&edits);assert_eq!(r.dropped[0].reason,"strip no longer exists (grains or context changed)");
    stored.params=p.params.clone();stored.params.title="mount A".into();stored.params.enhance.denoise=true;stored.params.spot_sizes_um=vec![12.0];
    assert_eq!(replay(&p,&stored,&f.areas(),&f.gs).applied,1);
}
#[test]
fn deterministic_repack_pins_touched_strips_and_leaves_no_overlaps() {
    let mut f=Fixture::new();f.params.context_um=20.0;let p=f.plan();let key=p.strips[0].key.clone();let origin=[30.0,100.0];
    let edits=[StripEdit::Move {strip:key.clone(),sheet:0,origin_mm:Some(origin)},StripEdit::Repack {}];
    let a=f.apply(&p,&edits);let b=f.apply(&p,&edits);assert_eq!(a.plan.strips[0].origin_mm,origin);assert!(a.problems.is_empty(),"{:?}",a.problems);assert_eq!(serde_json::to_vec(&f.render(&a.plan)).unwrap(),serde_json::to_vec(&f.render(&b.plan)).unwrap());f.check(&a.plan);
    assert_eq!(sheets::edit::snap_origin(&a.plan,&key,0,[8.1,100.0],0.2).unwrap()[0],8.0);
}
#[test]
fn lines_drop_separators_keep_dividers_and_label_independent_strips() {
    let mut f=Fixture::new();f.params.context_um=20.0;f.params.packing=Packing::Lines;let p=f.plan();let i=p.strips.iter().position(|s|!s.labelled).unwrap();let s=&p.strips[i];let key=s.key.clone();
    let r=f.apply(&p,&[StripEdit::AddSheet {at:1}]);assert!(r.plan.lines.is_none());assert!(r.plan.strips.iter().zip(&p.strips).all(|(a,b)|a.origin_mm==b.origin_mm && a.bands==b.bands));
    assert_eq!(r.plan.cut_stats.header_mm, [40.0, 40.0]);
    for body in &r.plan.sheet_bodies {
        assert_eq!(body.header_mm, 40.0, "every sheet carries the full header");
        assert_eq!(body.body_rect_mm[1], 9.0 + body.header_mm);
    }
    for (before, after) in p.strips.iter().zip(&r.plan.strips) { assert!((before.size_mm[1] - after.size_mm[1] - 4.2).abs() < 1e-7); }
    let block=sheets::edit::strip_block(&r.plan.strips[i]);assert_eq!(block.rect_mm[0],s.origin_mm[0]-2.5);
    let moved=f.apply(&p,&[StripEdit::Move {strip:key,sheet:s.sheet,origin_mm:Some(s.origin_mm)}]);assert!(moved.plan.strips[i].labelled);assert_eq!(moved.plan.strips[i].bands[0].offset_mm,s.bands[0].offset_mm);f.check(&moved.plan);
}
#[test]
fn sheet_operations_require_empty_removal_and_preserve_positions() {
    let f=Fixture::new();let p=f.plan();let bad=f.apply(&p,&[StripEdit::RemoveSheet {sheet:0,move_content:false}]);assert_eq!(bad.dropped[0].reason,"sheet is not empty");
    let r=f.apply(&p,&[StripEdit::AddSheet {at:0},StripEdit::MoveSheet {from:1,to:0},StripEdit::RemoveSheet {sheet:1,move_content:false}]);assert_eq!(r.applied,3);assert_eq!(r.plan.strips[0].origin_mm,p.strips[0].origin_mm);assert_eq!(r.plan.sheet_bodies,p.sheet_bodies);f.check(&r.plan);
}
#[test]
fn fixed_seed_edit_sequences_keep_exact_ownership_and_mapping() {
    let f=Fixture::new();let p=f.plan();let (strip,band)=keys(&p);let mut edits=Vec::new();let mut seed=23u64;
    for _ in 0..50 { seed=seed.wrapping_mul(6364136223846793005).wrapping_add(1);let op=match (seed>>32)%5 {
        0=>StripEdit::Hide {strip:strip.clone()},1=>StripEdit::Show {strip:strip.clone()},
        2=>StripEdit::Crop {band:band.clone(),mosaic_rect_um:[if seed&1==0 {300.0}else{0.0},60.0,1250.0,160.0]},
        3=>StripEdit::Move {strip:strip.clone(),sheet:0,origin_mm:Some([8.0+(seed%20) as f64,80.0])},
        _=>StripEdit::Label {strip:strip.clone(),text:"area A1".into()} };
        edits.push(op);let r=f.apply(&p,&edits);assert!(r.dropped.is_empty());f.check(&r.plan);
        let owned:BTreeSet<_>=r.plan.strips.iter().filter(|s|!s.hidden).flat_map(|s|s.bands.iter().flat_map(|b|b.grains.iter())).collect();assert_eq!(owned.len()+r.left_off.len(),8);
    }
}
#[test]
fn session_renders_edits_and_band_endpoint_returns_embedded_pixels() {
    let (session,project,_)=support::synthetic();let gs=serde_json::to_string(&project.extra["grainatlas_ui"]["grains"]).unwrap();let p=SheetParams { planner_version: 0,packing:Packing::Packed,um_per_mm:8.0,enhance:Default::default(),..Default::default()};
    let automatic:serde_json::Value=serde_json::from_str(&session.print_sheets(&serde_json::to_string(&p).unwrap(),&gs,"{}").unwrap()).unwrap();
    let plan:SheetPlan=serde_json::from_value(automatic["plan"].clone()).unwrap();let key=plan.strips[0].key.clone();let rect=plan.strips[0].bands[0].mosaic_rect_um;
    let edits=vec![StripEdit::Move {strip:key,sheet:0,origin_mm:Some([20.0,90.0])}];
    let output:serde_json::Value=serde_json::from_str(&session.print_plan_render(&automatic["plan"].to_string(),&serde_json::to_string(&edits).unwrap(),&gs,"{}").unwrap()).unwrap();
    assert_eq!(output["registration"]["layout"],"edited");assert_eq!(output["plan"]["strips"][0]["origin_mm"],json!([20.0,90.0]));
    let png=session.print_band_image("a",rect,"{}").unwrap();let encoded=grainatlas_core::layout::base64(&png);assert!(output["pages"][0].as_str().unwrap().contains(&encoded));
    assert!(session.print_band_image("a",[0.0,0.0,0.0,1.0],"{}").is_err());
    let mut invalid=plan.clone();invalid.strips[0].bands[0].key.area="missing".into();
    assert!(session.print_plan_render(&serde_json::to_string(&invalid).unwrap(),"[]",&gs,"{}").is_err());
    invalid=plan.clone();invalid.lines=Some(vec![SheetLine {sheet:0,origin_mm:[0.0,0.0],band_height_mm:1.0,right_mm:1.0,strips:vec![999]}]);
    assert!(session.print_plan_render(&serde_json::to_string(&invalid).unwrap(),"[]",&gs,"{}").is_err());
}

#[test]
fn join_after_separation_and_nested_split_replays_by_direct_parent_key() {
    let f=Fixture::new();let p=f.plan();let (strip,band)=keys(&p);
    let split=f.apply(&p,&[split_edit(&band)]);let children=&split.plan.strips[0].bands;
    let joined=f.apply(&p,&[split_edit(&band),StripEdit::Separate {strip},StripEdit::Join {band_a:children[1].key.clone(),band_b:children[0].key.clone()}]);
    assert!(joined.dropped.is_empty(),"{:?}",joined.dropped);assert_eq!(joined.plan.strips.len(),1);assert_eq!(joined.plan.strips[0].bands[0].key,band);f.check(&joined.plan);
    let nested=StripEdit::Split {band:children[0].key.clone(),axis:Axis::X,at_um:320.0};
    let r=f.apply(&p,&[split_edit(&band),nested.clone()]);assert!(r.dropped.is_empty());let bs=&r.plan.strips[0].bands;
    let edits=[split_edit(&band),nested,StripEdit::Join {band_a:bs[0].key.clone(),band_b:bs[1].key.clone()},StripEdit::Join {band_a:children[0].key.clone(),band_b:children[1].key.clone()}];
    let r=f.apply(&p,&edits);assert!(r.dropped.is_empty());assert_eq!(f.render(&r.plan).pages,f.render(&p).pages);f.check(&r.plan);
}

#[test]
fn cached_session_move_on_three_hundred_bands() {
    let (session,project,_)=support::synthetic();
    let prototype:Grain=serde_json::from_value(project.extra["grainatlas_ui"]["grains"]["a"][0].clone()).unwrap();
    let gs:Vec<_>=(0..300).map(|i| {
        let mut g=prototype.clone();g.id=uuid::Uuid::from_u128(i+1);g.number=(i+1) as u32;g.label=None;
        let x=6.0+(i%20) as f64*18.0;let y=7.0+(i/20) as f64*20.0;
        g.bbox_um=[x-4.0,y-4.0,x+4.0,y+4.0];g.centroid_um=[x,y];g.polygon_um=vec![[x-4.0,y-4.0],[x+4.0,y-4.0],[x+4.0,y+4.0],[x-4.0,y+4.0]];g
    }).collect();
    let grains=serde_json::to_string(&BTreeMap::from([("a",gs)])).unwrap();
    let p=SheetParams { planner_version: 0,packing:Packing::Packed,um_per_mm:8.0,context_um:1.0,pad_um:0.0,min_group:1,min_cluster_grains:0,enhance:grainatlas_core::photometric::enhance::EnhanceParams {denoise:true,sharpen:true,..Default::default()},..Default::default()};
    let r:SheetResult=serde_json::from_str(&session.print_sheets(&serde_json::to_string(&p).unwrap(),&grains,"{}").unwrap()).unwrap();assert_eq!(r.stats.bands,300);
    let s=&r.plan.strips[0];let edits=vec![StripEdit::Move {strip:s.key.clone(),sheet:s.sheet,origin_mm:Some([s.origin_mm[0]+0.5,s.origin_mm[1]])}];
    let start=std::time::Instant::now();let output:SheetResult=serde_json::from_str(&session.print_plan_render(&serde_json::to_string(&r.plan).unwrap(),&serde_json::to_string(&edits).unwrap(),&grains,"{}").unwrap()).unwrap();
    eprintln!("cached move, 300 bands: {:.1} ms",start.elapsed().as_secs_f64()*1000.0);assert_eq!(output.stats.bands,300);assert_eq!(output.registration.bands[0].mosaic_rect_um,r.registration.bands[0].mosaic_rect_um);
}

#[test]
fn replay_detects_resolved_auto_scale_drift_and_accepts_unknown_or_roundoff() {
    let mut f=Fixture::new();f.params.um_per_mm=0.0;let p=f.plan();let (strip,band)=keys(&p);
    let stored=PrintEdits {base_plan:None,anchors:vec![],version:1,params:p.params.clone(),um_per_mm:p.um_per_mm,edits:vec![StripEdit::Hide {strip},StripEdit::Label {strip:p.strips[0].key.clone(),text:"area A1".into()}]};
    for g in f.gs.get_mut("A1").unwrap() { g.eq_diameter_um*=2.0; }
    let changed=f.plan();assert_ne!(changed.um_per_mm,p.um_per_mm);assert_eq!(changed.params,p.params);assert_eq!(changed.strips[0].bands[0].key,band);
    let r=replay(&changed,&stored,&f.areas(),&f.gs);assert_eq!(r.applied,0);assert_eq!(r.plan,changed);assert_eq!(r.dropped.len(),2);
    for (i,d) in r.dropped.iter().enumerate() { assert_eq!(d.index,i);assert_eq!(d.reason,format!("parameters changed (scale {} → {} µm/mm)",p.um_per_mm,changed.um_per_mm)); }
    let mut close=stored.clone();close.um_per_mm=changed.um_per_mm*(1.0+0.5e-9);assert_eq!(replay(&changed,&close,&f.areas(),&f.gs).applied,2);
    close.um_per_mm=changed.um_per_mm*(1.0+2e-9);assert_eq!(replay(&changed,&close,&f.areas(),&f.gs).applied,0);
    let mut legacy=serde_json::to_value(&stored).unwrap();legacy.as_object_mut().unwrap().remove("um_per_mm");
    let legacy:PrintEdits=serde_json::from_value(legacy).unwrap();assert_eq!(legacy.um_per_mm,0.0);assert_eq!(replay(&changed,&legacy,&f.areas(),&f.gs).applied,2);
}

#[test]
fn lines_shared_gap_blocks_touch_until_either_strip_is_touched() {
    let mut f=Fixture::new();f.params.packing=Packing::Lines;
    // Keep the first strip wider than its (larger) sample label, so the next strip follows it directly.
    f.gs.get_mut("A1").unwrap().retain(|g|g.number<=4 || g.number>=6);
    let p=f.plan();assert_eq!(p.strips.len(),2);let (a,b)=(&p.strips[0],&p.strips[1]);
    assert!(!b.labelled);assert!(a.bands.last().unwrap().gap_after_um.is_some());assert_eq!(a.shares_gap_with.as_ref(),Some(&b.key));
    let add=StripEdit::AddSheet {at:p.sheet_bodies.len()};let r=f.apply(&p,std::slice::from_ref(&add));
    assert!(r.dropped.is_empty());assert!(r.problems.is_empty(),"{:?}",r.problems);assert_eq!(f.render(&r.plan).stats.bands_overlapping,0);
    assert_eq!(sheets::edit::strip_block(&r.plan.strips[0]).rect_mm[2],sheets::edit::strip_block(&r.plan.strips[1]).rect_mm[0]);f.check(&r.plan);
    for key in [&a.key,&b.key] {
        let r=f.apply(&p,&[add.clone(),StripEdit::Move {strip:key.clone(),sheet:0,origin_mm:Some([8.0,120.0])}]);
        assert!(r.dropped.is_empty());assert!(r.problems.is_empty(),"{:?}",r.problems);assert_eq!(f.render(&r.plan).stats.bands_overlapping,0);
        assert!(r.plan.strips.iter().all(|s|s.shares_gap_with.is_none()));f.check(&r.plan);
    }
    let first_free=f.apply(&p,&[StripEdit::Move {strip:b.key.clone(),sheet:0,origin_mm:None}]);
    assert!(first_free.dropped.is_empty());assert!(first_free.problems.is_empty(),"{:?}",first_free.problems);f.check(&first_free.plan);
    for edit in [StripEdit::Label {strip:b.key.clone(),text:"area A1".into()},StripEdit::Separate {strip:b.key.clone()}] {
        let r=f.apply(&p,&[edit]);assert!(r.dropped.is_empty());assert!(r.plan.strips.iter().all(|s|s.shares_gap_with.is_none()));
        assert!(sheets::edit::strip_block(&r.plan.strips[0]).rect_mm[2]>sheets::edit::strip_block(&p.strips[0]).rect_mm[2]);
    }
}

#[test]
fn repack_removes_only_trailing_empty_sheets_and_keeps_one() {
    let mut f=Fixture::new();f.params.context_um=20.0;let p=f.plan();let (key,_)=keys(&p);
    let add=[StripEdit::AddSheet {at:1},StripEdit::AddSheet {at:2},StripEdit::AddSheet {at:3}];
    let mut edits=add.to_vec();edits.push(StripEdit::Repack {});let r=f.apply(&p,&edits);
    assert!(r.dropped.is_empty());assert_eq!(r.plan.sheet_bodies.len(),1);assert!(r.problems.is_empty());f.check(&r.plan);
    let mut edits=add.to_vec();edits.extend([StripEdit::Move {strip:key,sheet:2,origin_mm:None},StripEdit::Repack {}]);let r=f.apply(&p,&edits);
    assert!(r.dropped.is_empty());assert_eq!(r.plan.sheet_bodies.len(),3);assert!(!r.plan.strips.iter().any(|s|!s.hidden && s.sheet==1));assert_eq!(r.plan.strips[0].sheet,2);assert!(r.problems.is_empty());f.check(&r.plan);
    let mut edits=add.to_vec();edits.extend(p.strips.iter().map(|s|StripEdit::Hide {strip:s.key.clone()}));edits.push(StripEdit::Repack {});let r=f.apply(&p,&edits);
    assert_eq!(r.plan.sheet_bodies.len(),1);assert!(r.problems.is_empty());assert_eq!(r.left_off.len(),8);assert!(r.plan.strips.iter().all(|s|s.sheet==0));f.check(&r.plan);
}

#[test]
fn thumbnail_move_uses_first_free_place_ignores_self_and_hidden_and_refuses_full_sheet() {
    let mut f=Fixture::new();f.params.context_um=20.0;let p=f.plan();let (a,b)=(&p.strips[0],&p.strips[1]);
    let body=p.sheet_bodies[0].body_rect_mm;
    let r=f.apply(&p,&[StripEdit::Move {strip:a.key.clone(),sheet:0,origin_mm:None}]);
    assert!(r.dropped.is_empty());assert_eq!(r.plan.strips[0].origin_mm,[body[0],body[1]]);assert!(r.problems.is_empty());f.check(&r.plan);
    let edits=[StripEdit::AddSheet {at:1},StripEdit::Move {strip:b.key.clone(),sheet:1,origin_mm:None},StripEdit::Move {strip:a.key.clone(),sheet:1,origin_mm:None}];
    let r=f.apply(&p,&edits);assert!(r.dropped.is_empty());let b=sheets::edit::strip_block(&r.plan.strips[1]);
    assert_eq!(r.plan.strips[0].origin_mm,[b.rect_mm[2]+2.5,b.rect_mm[1]]);assert!(r.problems.is_empty());f.check(&r.plan);
    let mut hidden=edits[..2].to_vec();hidden.extend([StripEdit::Hide {strip:p.strips[1].key.clone()},edits[2].clone()]);let r=f.apply(&p,&hidden);
    assert_eq!(r.plan.strips[0].origin_mm,[r.plan.sheet_bodies[1].body_rect_mm[0],r.plan.sheet_bodies[1].body_rect_mm[1]]);assert!(r.problems.is_empty());f.check(&r.plan);
    let mut full=p.clone();full.strips[1].origin_mm=[body[0],body[1]];full.strips[1].size_mm=[body[2]-body[0],body[3]-body[1]];
    let edit=StripEdit::Move {strip:a.key.clone(),sheet:0,origin_mm:None};let r=f.apply(&full,std::slice::from_ref(&edit));assert_eq!(r.applied,0);assert_eq!(r.plan,full);assert_eq!(r.dropped[0].reason,"no room on sheet 1");
    let mut json=serde_json::to_value(&edit).unwrap();assert!(json["origin_mm"].is_null());json.as_object_mut().unwrap().remove("origin_mm");assert_eq!(serde_json::from_value::<StripEdit>(json).unwrap(),edit);
    let mut oversize=p.clone();oversize.strips[0].label="A1 ".repeat(200);let r=f.apply(&oversize,&[edit]);assert_eq!(r.dropped[0].reason,"no room on sheet 1");assert_eq!(r.plan,oversize);
}

#[test]
fn note_allowance_returns_on_separate_and_can_report_new_overlap() {
    let f = Fixture::new();
    let p = f.plan();
    let (strip, band) = keys(&p);
    let height = |s: &SheetStrip| s.bands.iter().map(|b| (b.mosaic_rect_um[3] - b.mosaic_rect_um[1]) / p.um_per_mm).fold(0.0_f64, f64::max);
    assert_eq!(p.strips[0].size_mm[1], 4.6 + height(&p.strips[0]));
    let split = f.apply(&p, &[split_edit(&band)]);
    assert_eq!(split.plan.strips[0].size_mm[1], 4.6 + height(&split.plan.strips[0]));
    let separated = f.apply(&p, &[split_edit(&band), StripEdit::Separate { strip }]);
    assert!(separated.dropped.is_empty());
    for s in &separated.plan.strips {
        assert!(!s.neighbours.is_empty());
        assert_eq!(s.size_mm[1], 4.6 + height(s) + 4.2);
        let block = sheets::edit::strip_block(s);
        assert!((block.rect_mm[3] - block.rect_mm[1] - s.size_mm[1]).abs() < 1e-7);
    }
    f.check(&separated.plan);
    // The note grows the block rather than moving a neighbouring strip silently.
    let mut stacked = split.plan.clone();
    let mut other = p.strips[0].clone();
    other.key.split = 99;
    for b in &mut other.bands { b.grains.clear(); }
    other.origin_mm[1] = stacked.strips[0].origin_mm[1] + stacked.strips[0].size_mm[1] + 2.5;
    stacked.strips.push(other);
    let grown = f.apply(&stacked, &[StripEdit::Separate { strip: stacked.strips[0].key.clone() }]);
    assert!(grown.problems.iter().any(|p| p.kind == ProblemKind::Overlap));
    f.check(&grown.plan);
}

#[test]
fn arranged_resize_rotation_and_registration_round_trip_keep_mount_coordinates() {
    use sheets::arrange::{self, PiecePlacement};
    let f=Fixture::new();let base=f.plan();
    let arranged=f.apply(&base,&[StripEdit::Arrange{}]);assert!(arranged.dropped.is_empty());
    let s=&arranged.plan.strips[0];
    for angle in [0.0,90.0,180.0,270.0,23.125,-17.75] {
        let placement=PiecePlacement{strip:s.key.clone(),sheet:0,origin_mm:[80.123456,80.654321],scale:0.73,rotation_deg:angle};
        let result=f.apply(&base,&[StripEdit::Arrange{},StripEdit::Transform{pieces:vec![placement]}]);
        assert!(result.dropped.is_empty(),"{angle}: {:?}",result.dropped);
        let transformed=&result.plan.strips[0];
        assert_eq!(transformed.bands,s.bands,"source crops and owners never move");
        assert_eq!(transformed.size_mm,s.size_mm,"uniform scaling keeps source aspect");
        let rendered=f.render(&result.plan);assert!(rendered.problems.is_empty(),"{:?}",rendered.problems);
        for b in &rendered.registration.bands {
            let t=b.transform.as_ref().unwrap();
            for grain in &b.grains {
                let g=f.gs[&b.area].iter().find(|g|g.id==grain.id).unwrap();
                let paper=arrange::point(t.mount_to_paper,g.centroid_um);
                let mount=arrange::point(t.paper_to_mount,paper);
                for (actual, expected) in mount.into_iter().zip(g.centroid_um) {assert!((actual-expected).abs()<0.01);}
            }
            assert_eq!(t.crop_um,b.mosaic_rect_um);
            assert!((t.um_per_mm-base.um_per_mm/0.73).abs()<1e-10);
            for (a,b) in arrange::bounds(t.mount_to_paper,b.mosaic_rect_um).iter().zip(b.sheet_rect_mm) { assert!((a-b).abs()*t.um_per_mm<0.01); }
        }
        let doc=roxmltree::Document::parse(&rendered.pages[0]).unwrap();
        let group=doc.descendants().find(|n|n.attribute("data-piece").is_some()).unwrap();
        assert!(group.attribute("transform").unwrap().starts_with("matrix("));
        if angle!=0.0 {assert!(rendered.pages[0].contains("mount +y"));}
    }
}

#[test]
fn arranged_group_scaling_clamps_together_and_overlap_refuses_atomically() {
    use sheets::arrange::PiecePlacement;
    let mut f=Fixture::new();f.params.context_um=1.0;f.params.min_group=0;
    let base=f.plan();let arranged=f.apply(&base,&[StripEdit::Arrange{}]);let p=&arranged.plan;
    assert!(p.strips.len()>2);
    let anchor=p.strips[0].origin_mm;
    let pieces=p.strips.iter().map(|s|PiecePlacement{strip:s.key.clone(),sheet:0,origin_mm:[anchor[0]+(s.origin_mm[0]-anchor[0])*0.5,anchor[1]+(s.origin_mm[1]-anchor[1])*0.5-500.0],scale:0.5,rotation_deg:0.0}).collect();
    let scaled=f.apply(&base,&[StripEdit::Arrange{},StripEdit::Transform{pieces}]);assert!(scaled.dropped.is_empty());
    let top=p.sheet_bodies[0].body_rect_mm[1];
    assert!((scaled.plan.strips.iter().map(|s|s.origin_mm[1]).fold(f64::INFINITY,f64::min)-top).abs()<1e-8);
    for (s,old) in scaled.plan.strips.iter().zip(&p.strips) {
        assert_eq!(s.transform.unwrap().scale,0.5);
        assert!((s.origin_mm[0]-anchor[0]-(old.origin_mm[0]-anchor[0])*0.5).abs()<1e-8);
        assert!((s.origin_mm[1]-scaled.plan.strips[0].origin_mm[1]-(old.origin_mm[1]-anchor[1])*0.5).abs()<1e-8);
    }
    let a=&p.strips[0];let b=&p.strips[1];
    let refused=f.apply(&base,&[StripEdit::Arrange{},StripEdit::Transform{pieces:vec![PiecePlacement{strip:a.key.clone(),sheet:b.sheet,origin_mm:b.origin_mm,scale:1.0,rotation_deg:0.0}]}]);
    assert_eq!(refused.dropped.len(),1);assert!(refused.dropped[0].reason.contains("drop refused"));assert_eq!(refused.plan,*p);
}

#[test]
fn auto_arrange_scope_restores_packed_geometry_and_preserves_the_other_pieces() {
    use sheets::arrange::PiecePlacement;
    let mut f=Fixture::new();f.params.context_um=1.0;f.params.min_group=0;
    let base=f.plan();let initial=f.apply(&base,&[StripEdit::Arrange{}]);let s=&initial.plan.strips[0];
    let transform=StripEdit::Transform{pieces:vec![PiecePlacement{strip:s.key.clone(),sheet:0,origin_mm:s.origin_mm,scale:0.5,rotation_deg:0.0}]};
    let moved=f.apply(&base,&[StripEdit::Arrange{},transform.clone()]);
    let others=moved.plan.strips.iter().skip(1).map(|s|s.key.clone()).collect();
    let unselected=f.apply(&base,&[StripEdit::Arrange{},transform.clone(),StripEdit::AutoArrange{strips:others}]);
    assert_eq!(unselected.plan.strips[0],moved.plan.strips[0]);
    let all=base.strips.iter().map(|s|s.key.clone()).collect();
    let restored=f.apply(&base,&[StripEdit::Arrange{},transform,StripEdit::AutoArrange{strips:all}]);
    for (a,b) in initial.plan.strips.iter().zip(&restored.plan.strips) {assert_eq!(a.origin_mm,b.origin_mm);assert_eq!(a.transform,b.transform);}
    assert!(f.render(&restored.plan).problems.is_empty());
}

#[test]
fn version_two_arrangement_survives_save_mirror_and_staged_pdf_geometry() {
    use grainatlas_core::project::Project;
    let (session,mut project)=support::print_edit();
    let grains=project.extra["grainatlas_ui"]["grains"].to_string();
    let params=json!({"packing":"packed","um_per_mm":8,"enhance":{"denoise":false,"sharpen":false}}).to_string();
    let initial:serde_json::Value=serde_json::from_str(&session.print_sheets(&params,&grains,"{}").unwrap()).unwrap();
    let plan:SheetPlan=serde_json::from_value(initial["plan"].clone()).unwrap();
    let edits=PrintEdits{base_plan:None,anchors:vec![],version:2,params:plan.params.clone(),um_per_mm:plan.um_per_mm,edits:vec![StripEdit::Arrange{},StripEdit::AddSheet{at:1},StripEdit::Transform{pieces:vec![sheets::arrange::PiecePlacement{strip:plan.strips[0].key.clone(),sheet:1,origin_mm:[20.0,80.0],scale:0.6,rotation_deg:17.5}]}]};
    let baseline=project.clone();project.print_sheets=Some(edits.clone().into());
    let reopened=Project::from_json(&project.to_json()).unwrap();assert_eq!(reopened.print_sheets,project.print_sheets);
    let mut without=reopened.clone();without.print_sheets=None;assert_eq!(without,baseline);
    let files=session.atlas_files(&reopened.to_json(),"").unwrap();
    let mirror:serde_json::Value=serde_json::from_slice(&files.iter().find(|(name,_)|name=="project.json").unwrap().1).unwrap();
    assert_eq!(mirror["print_sheets"]["version"],2);
    let edit_json=serde_json::to_string(&edits).unwrap();
    let preview:serde_json::Value=serde_json::from_str(&session.print_plan_preview(&initial["plan"].to_string(),&edit_json,&grains,"{}").unwrap()).unwrap();
    let full:serde_json::Value=serde_json::from_str(&session.print_plan_render(&initial["plan"].to_string(),&edit_json,&grains,"{}").unwrap()).unwrap();
    assert!(full.get("dropped").is_none_or(|v|v.as_array().unwrap().is_empty()));
    assert!(full["registration"]["bands"].as_array().unwrap().iter().any(|b|b["sheet"]==2 && b["transform"]["rotation_deg"]==17.5));
    assert_eq!(preview["registration"],full["registration"]);
    let id=preview["job_id"].as_u64().unwrap() as usize;
    for i in 0..preview["pages"].as_array().unwrap().len(){session.print_task(id,"quality",i).unwrap();}
    let staged:serde_json::Value=serde_json::from_slice(&session.print_task(id,"full",0).unwrap()).unwrap();
    assert_eq!(staged["pages"],full["pages"]);assert_eq!(staged["registration"],full["registration"]);
    session.print_task(id,"pdf_begin",0).unwrap();
    for action in ["pdf_prepare","pdf_page"] {for i in 0..staged["pages"].as_array().unwrap().len(){session.print_task(id,action,i).unwrap();}}
    let pdf=session.print_task(id,"pdf_finish",0).unwrap();assert!(pdf.starts_with(b"%PDF"));assert!(pdf.windows(14).any(|b|b==b"/EmbeddedFiles"));
}

#[test]
fn arranged_spot_labels_follow_piece_transform_with_six_point_minimum() {
    let f=Fixture::new();let mut base=f.plan();let g=&f.gs["A1"][0];
    let spot:grainatlas_core::spots::Spot=serde_json::from_value(json!({"id":"70000000-0000-4000-8000-000000000001","area_id":"A1","name":"Spot 1","grain_id":g.id,"grain_number":g.number,"x_um":g.centroid_um[0],"y_um":g.centroid_um[1],"diameter_um":15.0})).unwrap();
    base.print_spots=Some(vec![spot.clone()]);
    let result=f.apply(&base,&[StripEdit::Arrange{},StripEdit::Transform{pieces:vec![sheets::arrange::PiecePlacement{strip:base.strips[0].key.clone(),sheet:0,origin_mm:[20.0,80.0],scale:0.5,rotation_deg:90.0}]}]);
    assert!(result.dropped.is_empty());let rendered=f.render(&result.plan);
    let doc=roxmltree::Document::parse(&rendered.pages[0]).unwrap();let label=doc.descendants().find(|n|n.attribute("data-spot-label")==Some(spot.id.to_string().as_str())).unwrap();
    let size:f64=label.attribute("font-size").unwrap().parse().unwrap();assert!(size*0.5>=6.0*25.4/72.0);
    assert_eq!(label.text(),Some("Spot 1"));assert_eq!(result.plan.print_spots,Some(vec![spot]));
}

#[test]
fn arrange_turns_each_band_into_an_independent_piece_without_recutting() {
    let f=Fixture::new();let base=f.plan();let (_,band)=keys(&base);
    let split=f.apply(&base,&[split_edit(&band)]);assert!(split.plan.strips.iter().any(|s|s.bands.len()>1));
    let arranged=f.apply(&base,&[split_edit(&band),StripEdit::Arrange{}]);assert!(arranged.dropped.is_empty());
    assert!(arranged.plan.strips.iter().all(|s|s.bands.len()==1));
    let sources=|p:&SheetPlan|p.strips.iter().flat_map(|s|s.bands.iter().map(|b|(b.key.clone(),b.mosaic_rect_um,b.grains.clone()))).collect::<Vec<_>>();
    assert_eq!(sources(&split.plan),sources(&arranged.plan));assert!(f.render(&arranged.plan).problems.is_empty());
}

#[test]
fn enlarged_shared_scale_key_is_measured_before_header_clamping() {
    let mut f=Fixture::new();f.params.spot_sizes_um=vec![120.0];
    let base=f.plan();let arranged=f.apply(&base,&[StripEdit::Arrange{}]);
    assert_eq!(arranged.plan.strips.len(),1);
    let s=&arranged.plan.strips[0];
    let enlarged=f.apply(&base,&[StripEdit::Arrange{},StripEdit::Transform{pieces:vec![sheets::arrange::PiecePlacement{strip:s.key.clone(),sheet:0,origin_mm:[8.0,-100.0],scale:2.0,rotation_deg:0.0}]}]);
    assert!(enlarged.dropped.is_empty(),"{:?}",enlarged.dropped);
    assert!(enlarged.plan.sheet_bodies[0].header_mm>arranged.plan.sheet_bodies[0].header_mm);
    assert!(enlarged.plan.strips[0].origin_mm[1]>=enlarged.plan.sheet_bodies[0].body_rect_mm[1]);
    assert!(f.render(&enlarged.plan).problems.is_empty());
}

// Version 3 operations use only synthetic grains and immutable spot coordinates.
use sheets::edit::{GrainDestination, LockTarget, StripAnchor};
fn assert_v3(f: &Fixture, p: &SheetPlan) {
    let r = f.render(p);
    assert_eq!(r.audit, sheets::Audit{unplaced:p.unplaced.len(),..Default::default()}, "{:?}", r.problems);
    assert!(p.left_off.is_empty());
    let mut counts = BTreeMap::new();
    for b in &r.registration.bands {
        let source = p.strips.iter().find(|s| s.sheet + 1 == b.sheet && s.area == b.area && s.bands.iter().any(|band| band.grains.iter().any(|id| b.grains.iter().any(|g| g.id == *id)))).unwrap();
        let k = sheets::sample_k(p, source);
        for d in 0..2 { assert!(((b.sheet_rect_mm[d+2]-b.sheet_rect_mm[d])*k-(b.mosaic_rect_um[d+2]-b.mosaic_rect_um[d])).abs()<1e-7); }
        for g in &b.grains {
            *counts.entry((b.area.clone(),g.id)).or_insert(0) += 1;
            // A registered spot at the source grain's centre must round-trip
            // through the exported mapping, on its one owning band.
            let spot = f.gs[&b.area].iter().find(|v| v.id == g.id).unwrap().centroid_um;
            let paper = [b.sheet_rect_mm[0]+(spot[0]-b.mosaic_rect_um[0])/k,b.sheet_rect_mm[1]+(spot[1]-b.mosaic_rect_um[1])/k];
            assert!(paper[0]>b.sheet_rect_mm[0] && paper[0]<b.sheet_rect_mm[2] && paper[1]>b.sheet_rect_mm[1] && paper[1]<b.sheet_rect_mm[3]);
            let mount = if let Some(t) = &b.transform { sheets::arrange::point(t.paper_to_mount,paper) }
                else { [b.mosaic_rect_um[0]+(paper[0]-b.sheet_rect_mm[0])*k,b.mosaic_rect_um[1]+(paper[1]-b.sheet_rect_mm[1])*k] };
            for d in 0..2 { assert!((spot[d]-mount[d]).abs()<1e-8); }
        }
    }
    for (area, ids) in &p.targets { for id in ids { assert_eq!(counts.get(&(area.clone(),*id)).copied().unwrap_or(0)+p.unplaced.iter().filter(|g|g.area==*area && g.grain==*id).count(),1); } }
}
fn pieces(f: &Fixture) -> SheetPlan {
    let p=f.plan();let (s,b)=keys(&p);
    let r=f.apply(&p,&[split_edit(&b),StripEdit::Separate{strip:s}]); assert!(r.dropped.is_empty()); r.plan
}
#[test]
fn v3_grain_moves_own_once_merge_and_create_without_source_mutation() {
    let f=Fixture::new();let p=pieces(&f);let source=f.gs.clone();let id=p.strips[0].bands[0].grains[1];
    let edits=[StripEdit::MoveGrains{area:"A1".into(),grains:vec![id,id],to:GrainDestination::Strip{strip:p.strips[1].key.clone()}}];
    let merged=f.apply(&p,&edits);assert!(merged.dropped.is_empty());assert_eq!(merged.summary.grain_moves,1);assert_v3(&f,&merged.plan);
    assert!(merged.plan.strips[1].bands[0].grains.contains(&id));assert!(!merged.plan.strips[0].bands[0].grains.contains(&id));
    let moved=f.apply(&merged.plan,&[StripEdit::AddSheet{at:1},StripEdit::MoveGrains{area:"A1".into(),grains:merged.plan.strips[0].bands[0].grains.clone(),to:GrainDestination::Sheet{sheet:1,origin_mm:Some([20.0,80.0])}}]);
    assert!(moved.dropped.is_empty());assert_v3(&f,&moved.plan);assert_eq!(f.gs,source);
    let dest=moved.plan.strips.iter().find(|s| s.sheet==1).unwrap();assert_eq!(dest.origin_mm,[20.0,80.0]);
    assert!(!moved.plan.strips.iter().any(|s| s.key==merged.plan.strips[0].key));
}
#[test]
fn v3_place_reorders_rows_and_sheets_atomically() {
    let f=Fixture::new();let p=pieces(&f);let a=p.strips[0].key.clone();let b=p.strips[1].key.clone();
    let edits=[StripEdit::Place{strip:a.clone(),sheet:0,row:0,index:1},StripEdit::Place{strip:b.clone(),sheet:0,row:1,index:0},StripEdit::AddSheet{at:1},StripEdit::Place{strip:a.clone(),sheet:1,row:0,index:0}];
    for n in 1..=edits.len() { let r=f.apply(&p,&edits[..n]);assert!(r.dropped.is_empty(),"{:?}",r.dropped);assert_v3(&f,&r.plan); }
    for (sheet,row,index) in [(9,0,0),(0,99,0),(0,0,99)] { let r=f.apply(&p,&[StripEdit::Place{strip:a.clone(),sheet,row,index}]);assert_eq!(r.plan,p);assert_eq!(r.applied,0);assert_eq!(r.summary.placements,0); }
}
#[test]
fn v3_sample_scale_is_shared_and_null_restores_automatic() {
    let f=Fixture::new();let p=pieces(&f);let sample=p.strips[0].sample.clone();
    let r=f.apply(&p,&[StripEdit::ScaleSample{sample:sample.clone(),um_per_mm:Some(16.0)}]);assert!(r.dropped.is_empty());assert_v3(&f,&r.plan);
    for s in &r.plan.strips { assert_eq!(sheets::sample_k(&r.plan,s),16.0); }
    let reset=f.apply(&p,&[StripEdit::ScaleSample{sample:sample.clone(),um_per_mm:Some(16.0)},StripEdit::ScaleSample{sample:sample.clone(),um_per_mm:None}]);assert_v3(&f,&reset.plan);
    for s in &reset.plan.strips { assert_eq!(sheets::sample_k(&reset.plan,s),8.0); }
    for k in [0.0,-1.0,f64::NAN,f64::INFINITY] { let r=f.apply(&p,&[StripEdit::ScaleSample{sample:sample.clone(),um_per_mm:Some(k)}]);assert_eq!(r.plan,p);assert_eq!(r.dropped.len(),1); }
}
#[test]
fn v3_locks_refuse_old_and_new_edits_and_rerun_is_exact() {
    let f=Fixture::new();let p=pieces(&f);let key=p.strips[0].key.clone();
    let locked=f.apply(&p,&[StripEdit::Lock{target:LockTarget::Strips{strips:vec![key.clone()]},locked:true}]);assert!(locked.dropped.is_empty());
    let snapshot=serde_json::to_vec(&locked.plan.strips).unwrap();
    let r=f.apply(&locked.plan,&[StripEdit::Rerun{}]);assert!(r.dropped.is_empty());assert_eq!(serde_json::to_vec(&r.plan.strips).unwrap(),snapshot);assert_v3(&f,&r.plan);
    for edit in [StripEdit::Move{strip:key.clone(),sheet:0,origin_mm:Some([20.0,80.0])},StripEdit::Hide{strip:key.clone()},StripEdit::ScaleSample{sample:p.strips[0].sample.clone(),um_per_mm:Some(16.0)},StripEdit::Crop{band:p.strips[0].bands[0].key.clone(),mosaic_rect_um:p.strips[0].bands[0].mosaic_rect_um}] {
        let r=f.apply(&locked.plan,&[edit]);assert_eq!(r.plan,locked.plan);assert_eq!(r.dropped[0].reason,"Row is locked");
    }
    let unlocked=f.apply(&locked.plan,&[StripEdit::Lock{target:LockTarget::Strips{strips:vec![key]},locked:false},StripEdit::Rerun{}]);assert!(unlocked.dropped.is_empty());assert_v3(&f,&unlocked.plan);
}
#[test]
fn v3_sheet_lock_reserves_empty_space_and_tracks_insert_remove() {
    let f=Fixture::new();let p=pieces(&f);let key=p.strips[1].key.clone();
    let setup=[StripEdit::AddSheet{at:1},StripEdit::Place{strip:key.clone(),sheet:1,row:0,index:0},StripEdit::Lock{target:LockTarget::Sheet{sheet:1},locked:true}];
    let locked=f.apply(&p,&setup);let snapshot=locked.plan.strips.iter().find(|s|s.key==key).unwrap().clone();
    let rerun=f.apply(&locked.plan,&[StripEdit::Rerun{}]);assert_eq!(rerun.plan.strips.iter().find(|s|s.key==key),Some(&snapshot));assert_v3(&f,&rerun.plan);
    let shifted=f.apply(&locked.plan,&[StripEdit::AddSheet{at:0}]);assert_eq!(shifted.plan.locked_sheets,vec![2]);assert_eq!(shifted.plan.strips.iter().find(|s|s.key==key).unwrap().sheet,2);
    let removed=f.apply(&shifted.plan,&[StripEdit::RemoveSheet{sheet:0,move_content:false}]);assert_eq!(removed.plan.locked_sheets,vec![1]);assert_v3(&f,&removed.plan);
    let refused=f.apply(&locked.plan,&[StripEdit::Place{strip:p.strips[0].key.clone(),sheet:1,row:1,index:0}]);assert_eq!(refused.dropped[0].reason,"Sheet is locked");
}
#[test]
fn v3_anchors_follow_added_deleted_grains_and_reject_zero_survivors() {
    let mut f=Fixture::new();let old=f.plan();let anchor=StripAnchor{key:old.strips[0].key.clone(),grains:old.strips[0].bands.iter().flat_map(|b|b.grains.clone()).collect()};
    let stored=PrintEdits{base_plan:None,version:3,params:old.params.clone(),um_per_mm:old.um_per_mm,anchors:vec![anchor.clone()],edits:vec![StripEdit::Lock{target:LockTarget::Strips{strips:vec![anchor.key.clone()]},locked:true}]};
    f.gs.get_mut("A1").unwrap().pop();let mut new=f.gs["A1"][6].clone();new.id=uuid::Uuid::from_u128(500);new.centroid_um[1]+=1.0;f.gs.get_mut("A1").unwrap().push(new);
    let p=f.plan();assert_ne!(p.strips[0].key,anchor.key);let r=replay(&p,&stored,&f.areas(),&f.gs);assert!(r.dropped.is_empty());assert!(r.plan.strips[0].locked);assert_v3(&f,&r.plan);
    let mut gone=stored.clone();gone.anchors[0].grains=vec![uuid::Uuid::from_u128(900)];let r=replay(&p,&gone,&f.areas(),&f.gs);assert_eq!(r.applied,0);assert!(r.dropped[0].reason.contains("no surviving"));assert_eq!(r.plan,p);
}
#[test]
fn v3_serialization_promotes_only_new_ops_and_empty_reset_is_exact() {
    let f=Fixture::new();let p=f.plan();
    for version in [1,2] { let list=PrintEdits{base_plan:None,version,params:p.params.clone(),um_per_mm:p.um_per_mm,anchors:vec![],edits:vec![StripEdit::Label{strip:p.strips[0].key.clone(),text:"A1".into()}]};let value=serde_json::to_value(&list).unwrap();if version==1 { assert!(value.get("version").is_none()); } else { assert_eq!(value["version"],2); } }
    let edits=vec![StripEdit::OrderSamples{samples:vec!["zr-1".into()]},StripEdit::ScaleSample{sample:"zr-1".into(),um_per_mm:Some(12.5)},StripEdit::Rerun{}];
    let stored=PrintEdits{base_plan:None,version:1,params:p.params.clone(),um_per_mm:p.um_per_mm,anchors:vec![],edits:edits.clone()};let value=serde_json::to_value(&stored).unwrap();assert_eq!(value["version"],3);
    let roundtrip:PrintEdits=serde_json::from_value(value).unwrap();assert_eq!(roundtrip.edits,edits);assert_eq!(f.apply(&p,&[]).plan,p);
    assert_eq!(f.apply(&p,&edits[..2]),f.apply(&p,&roundtrip.edits[..2]));
    let mut future=roundtrip;future.version=4;let r=replay(&p,&future,&f.areas(),&f.gs);assert_eq!(r.applied,0);assert_eq!(r.dropped.len(),3);
}
#[test]
fn v3_random_edit_sequences_keep_registered_grains_and_source_coordinates() {
    let f=Fixture::new();let p=pieces(&f);let source=serde_json::to_vec(&f.gs).unwrap();let mut edits=vec![];let mut seed=9237u64;
    for _ in 0..36 {
        let current=f.apply(&p,&edits);assert!(current.dropped.is_empty(),"{:?}",current.dropped);assert_v3(&f,&current.plan);
        seed=seed.wrapping_mul(6364136223846793005).wrapping_add(1);
        let visible:Vec<_>=current.plan.strips.iter().filter(|s| !s.hidden).collect();let s=visible[seed as usize%visible.len()];
        let edit=match seed%5 {
            0=>StripEdit::MoveGrains{area:s.area.clone(),grains:vec![s.bands[0].grains[0]],to:GrainDestination::Sheet{sheet:0,origin_mm:None}},
            1=>StripEdit::ScaleSample{sample:s.sample.clone(),um_per_mm:Some(if seed&8==0 {16.0}else{8.0})},
            2=>StripEdit::Place{strip:s.key.clone(),sheet:0,row:0,index:0},
            3=>StripEdit::OrderSamples{samples:vec![s.sample.clone()]},
            _=>StripEdit::Rerun{},
        };edits.push(edit);
    }
    let r=f.apply(&p,&edits);assert!(r.dropped.is_empty(),"{:?}",r.dropped);assert_v3(&f,&r.plan);assert_eq!(serde_json::to_vec(&f.gs).unwrap(),source);
}

#[test]
fn v3_multi_sample_order_scale_and_cross_sample_move_keep_one_scale_each() {
    let mut f=Fixture::new();
    for (i,g) in f.gs.get_mut("A1").unwrap().iter_mut().enumerate() { g.sample=Some(if i<4 {"S1"}else{"S2"}.into()); }
    let p=f.plan();assert_eq!(p.strips.len(),2);let source=serde_json::to_vec(&f.gs).unwrap();
    let edits=[StripEdit::OrderSamples{samples:vec!["S2".into(),"S2".into(),"unknown".into()]},StripEdit::ScaleSample{sample:"S1".into(),um_per_mm:Some(16.0)},StripEdit::MoveGrains{area:"A1".into(),grains:vec![f.gs["A1"][0].id],to:GrainDestination::Sheet{sheet:0,origin_mm:Some([20.0,140.0])}}];
    for n in 1..=edits.len() { let r=f.apply(&p,&edits[..n]);assert!(r.dropped.is_empty(),"{:?}",r.dropped);assert_v3(&f,&r.plan);if n>1 { for s in &r.plan.strips { assert_eq!(sheets::sample_k(&r.plan,s),if s.sample=="S1" {16.0}else{8.0}); } } }
    let reordered=f.apply(&p,&edits[..1]);assert_eq!(reordered.plan.strips.iter().find(|s|s.sample=="S2").unwrap().sheet,0);
    let r=f.apply(&p,&[StripEdit::MoveGrains{area:"A1".into(),grains:vec![f.gs["A1"][0].id],to:GrainDestination::Strip{strip:p.strips[1].key.clone()}}]);assert_eq!(r.applied,0);assert_eq!(r.plan,p);
    assert_eq!(source,serde_json::to_vec(&f.gs).unwrap());
}
#[test]
fn v3_automatic_balanced_rerun_and_anchors_keep_locked_sample_scale() {
    let mut f=Fixture::new();f.params.um_per_mm=0.0;
    for (i,g) in f.gs.get_mut("A1").unwrap().iter_mut().enumerate() { g.sample=Some(if i<4 {"S1"}else{"S2"}.into()); }
    let p=f.plan();let key=p.strips[0].key.clone();let oldk=sheets::sample_k(&p,&p.strips[0]);
    let locked=f.apply(&p,&[StripEdit::Lock{target:LockTarget::Strips{strips:vec![key.clone()]},locked:true}]);
    let r=f.apply(&locked.plan,&[StripEdit::OrderSamples{samples:vec!["S2".into()]},StripEdit::Rerun{}]);assert!(r.dropped.is_empty());assert_v3(&f,&r.plan);
    let s=r.plan.strips.iter().find(|s|s.key==key).unwrap();assert_eq!(sheets::sample_k(&r.plan,s),oldk);assert_eq!(s,&locked.plan.strips[0]);
    let stored=PrintEdits{base_plan:None,version:3,params:p.params.clone(),um_per_mm:p.um_per_mm,anchors:vec![StripAnchor{key:key.clone(),grains:p.strips[0].bands.iter().flat_map(|b|b.grains.clone()).collect()}],edits:vec![StripEdit::Lock{target:LockTarget::Strips{strips:vec![key]},locked:true}]};
    f.gs.get_mut("A1").unwrap().remove(0);let changed=f.plan();let replayed=replay(&changed,&stored,&f.areas(),&f.gs);assert!(replayed.dropped.is_empty());assert!(replayed.plan.strips.iter().any(|s|s.locked));assert_v3(&f,&replayed.plan);
}
fn row_fixture() -> (Fixture,SheetPlan) {
    let mut f=Fixture::new();f.params.paper="letter".into();f.params.spot_sizes_um=vec![5.0,10.0];f.params.context_um=1.0;f.params.min_group=0;
    let p=f.plan();let mut p=f.apply(&p,&[StripEdit::Arrange{},StripEdit::AddSheet{at:1}]).plan;
    assert_eq!(p.strips.len(),8);
    for (i,s) in p.strips.iter_mut().enumerate() { s.transform=None;s.sheet=i/4;s.origin_mm=[8.0,55.0+(i%4) as f64*20.0]; }
    (f,p)
}
#[test]
fn v3_overflow_cascades_multiple_pages_and_oversized_rows_terminate() {
    let (f,p)=row_fixture();
    let r=f.apply(&p,&[StripEdit::ScaleSample{sample:"zr-1".into(),um_per_mm:Some(1.1)}]);
    assert!(r.dropped.is_empty());assert!(r.plan.sheet_bodies.len()>=4,"sheets={} {:?}",r.plan.sheet_bodies.len(),r.plan.strips.iter().map(|s|(s.sheet,s.origin_mm,s.size_mm)).collect::<Vec<_>>());assert_v3(&f,&r.plan);
    let big=f.apply(&p,&[StripEdit::ScaleSample{sample:"zr-1".into(),um_per_mm:Some(0.1)}]);
    assert_eq!(big.plan.sheet_bodies.len(),2);assert!(big.problems.iter().any(|p|p.kind==ProblemKind::OutsideBody));assert_eq!(big.plan.targets,p.targets);
}
#[test]
fn v3_overflow_skips_sheet_locks_and_locked_overflow_is_reported() {
    let (f,p)=row_fixture();
    // Put two rows near the footer, then enlarge only a separate, unlocked row.
    let mut p=p;let key=p.strips[0].key.clone();let bottom=p.sheet_bodies[0].body_rect_mm[3];
    p.strips[0].origin_mm[1]=bottom+2.0;
    let locked=f.apply(&p,&[StripEdit::Lock{target:LockTarget::Sheet{sheet:0},locked:true}]);
    let r=f.apply(&locked.plan,&[StripEdit::Rerun{}]);assert_eq!(r.plan.locked_sheets,vec![0]);assert_eq!(r.plan.strips.iter().find(|s|s.key==key),locked.plan.strips.iter().find(|s|s.key==key));assert!(r.problems.iter().any(|p|p.kind==ProblemKind::OutsideBody));
}
#[test]
fn v3_anchor_half_overlap_boundary_and_nested_destination_are_deterministic() {
    let mut f=Fixture::new();f.params.context_um=1.0;f.params.min_group=0;
    let p=f.plan();let p=f.apply(&p,&[StripEdit::Arrange{}]).plan;
    let old=StripKey{area:"A1".into(),grains_hash:"previous".into(),split:0};
    let ids:Vec<_>=f.gs["A1"].iter().map(|g|g.id).collect();
    let list=|seeds:Vec<uuid::Uuid>, edit:StripEdit| PrintEdits{base_plan:None,version:3,params:p.params.clone(),um_per_mm:p.um_per_mm,anchors:vec![StripAnchor{key:old.clone(),grains:seeds}],edits:vec![edit]};
    let tied=list(ids[..2].to_vec(),StripEdit::Lock{target:LockTarget::Strips{strips:vec![old.clone()]},locked:true});let a=replay(&p,&tied,&f.areas(),&f.gs);let b=replay(&p,&tied,&f.areas(),&f.gs);assert_eq!(a,b);assert_eq!(a.applied,1);
    let below=list(ids[..3].to_vec(),StripEdit::Lock{target:LockTarget::Strips{strips:vec![old.clone()]},locked:true});let r=replay(&p,&below,&f.areas(),&f.gs);assert_eq!(r.applied,0);assert!(r.dropped[0].reason.contains("half"));assert_eq!(r.plan,p);
    let nested=list(ids[..1].to_vec(),StripEdit::MoveGrains{area:"A1".into(),grains:vec![ids[1]],to:GrainDestination::Strip{strip:old.clone()}});let r=replay(&p,&nested,&f.areas(),&f.gs);assert_eq!(r.applied,1);assert_v3(&f,&r.plan);
}
#[test]
fn v3_row_and_sheet_locks_are_independent_and_locked_rows_refuse_destinations() {
    let f=Fixture::new();let p=pieces(&f);let a=p.strips[0].key.clone();let b=p.strips[1].key.clone();
    let setup=[StripEdit::Place{strip:b.clone(),sheet:0,row:1,index:0},StripEdit::Lock{target:LockTarget::Strips{strips:vec![a.clone()]},locked:true},StripEdit::Lock{target:LockTarget::Sheet{sheet:0},locked:true}];
    let locked=f.apply(&p,&setup);assert!(locked.dropped.is_empty());
    let row=f.apply(&locked.plan,&[StripEdit::Lock{target:LockTarget::Strips{strips:vec![a.clone()]},locked:false},StripEdit::Place{strip:a.clone(),sheet:0,row:1,index:0}]);assert_eq!(row.plan.locked_sheets,vec![0]);assert!(!row.plan.strips[0].locked);assert_eq!(row.dropped[0].reason,"Sheet is locked");
    let sheet=f.apply(&locked.plan,&[StripEdit::Lock{target:LockTarget::Sheet{sheet:0},locked:false}]);assert!(sheet.plan.locked_sheets.is_empty());assert!(sheet.plan.strips[0].locked);
    let blocked=f.apply(&sheet.plan,&[StripEdit::Place{strip:b.clone(),sheet:0,row:0,index:0}]);assert_eq!(blocked.dropped[0].reason,"Row is locked");assert_eq!(blocked.plan,sheet.plan);
    let free=f.apply(&sheet.plan,&[StripEdit::Place{strip:b,sheet:0,row:2,index:0},StripEdit::Rerun{}]);assert!(free.dropped.is_empty());assert_v3(&f,&free.plan);
}

#[test]
fn v3_rotated_flipped_area_registered_spots_survive_every_operation() {
    use grainatlas_core::project::{AreaImageEdits,ImageEdits};
    let (mut session,mut project)=support::print_edit();
    let registered=project.extra["grainatlas_ui"].clone();
    project.image_edits=Some(ImageEdits{areas:BTreeMap::from([("a".into(),AreaImageEdits{rotate_deg:90.0,flip_h:true,..Default::default()})]),..Default::default()});
    session.load_project(&project.to_json()).unwrap();
    let grain_json=registered["grains"].to_string();
    let params=json!({"packing":"packed","um_per_mm":8.0,"min_cluster_grains":0,"enhance":{"denoise":false,"sharpen":false}}).to_string();
    let output:SheetResult=serde_json::from_str(&session.print_sheets(&params,&grain_json,"{}").unwrap()).unwrap();
    let mut p=output.plan;p.print_spots=Some(serde_json::from_value(registered["spots"].clone()).unwrap());p.print_labels=Some(Default::default());
    let spots=p.print_spots.clone().unwrap();let key=p.strips[0].key.clone();let sample=p.strips[0].sample.clone();let area=p.strips[0].area.clone();let id=p.strips[0].bands[0].grains[0];
    let mut edits=vec![];
    for edit in [StripEdit::ScaleSection{strips:vec![key.clone()],um_per_mm:Some(12.5)},StripEdit::ScaleSample{sample:sample.clone(),um_per_mm:Some(10.0)},StripEdit::OrderSamples{samples:vec![sample]},StripEdit::AddSheet{at:p.sheet_bodies.len()},StripEdit::Place{strip:key.clone(),sheet:p.sheet_bodies.len(),row:0,index:0},StripEdit::MoveGrains{area,grains:vec![id],to:GrainDestination::Sheet{sheet:0,origin_mm:None}},StripEdit::Rerun{}] {
        edits.push(edit);
        let r:SheetResult=serde_json::from_str(&session.print_plan_render(&serde_json::to_string(&p).unwrap(),&serde_json::to_string(&edits).unwrap(),&grain_json,"{}").unwrap()).unwrap();
        assert!(r.dropped.is_empty(),"{:?}",r.dropped);assert_eq!(r.audit,sheets::Audit::default(),"{:?}",r.problems);assert_eq!(r.plan.print_spots.as_ref(),Some(&spots));
        for spot in &spots {
            let owners:Vec<_>=r.registration.bands.iter().filter(|b| b.area==spot.area_id).filter(|b| {
                let t=b.transform.as_ref().unwrap();let q=sheets::arrange::point(t.mount_to_paper,[spot.x_um,spot.y_um]);
                q[0]>b.sheet_rect_mm[0] && q[0]<b.sheet_rect_mm[2] && q[1]>b.sheet_rect_mm[1] && q[1]<b.sheet_rect_mm[3]
            }).collect();
            assert!(!owners.is_empty(),"spot {} has a paper band",spot.name);
            for b in owners { let t=b.transform.as_ref().unwrap();let paper=sheets::arrange::point(t.mount_to_paper,[spot.x_um,spot.y_um]);let mount=sheets::arrange::point(t.paper_to_mount,paper);assert!((mount[0]-spot.x_um).abs()<1e-8 && (mount[1]-spot.y_um).abs()<1e-8); }
        }
        assert_eq!(session.project.as_ref().unwrap().extra["grainatlas_ui"],registered);
    }
}

#[test]
fn v3_rerun_preserves_hand_scaled_pages_and_reports_oversize() {
    let mut f=Fixture::new();f.params.spot_sizes_um=vec![5.0,10.0];
    let p=f.plan();
    let edits=[StripEdit::ScaleSample{sample:"zr-1".into(),um_per_mm:Some(1.0)},StripEdit::Rerun{}];
    let enlarged=f.apply(&p,&edits[..1]);assert!(enlarged.problems.iter().any(|p|p.kind==ProblemKind::OutsideBody));
    let r=f.apply(&p,&edits);assert!(r.dropped.is_empty());assert_eq!(r.plan.targets,p.targets);
    // CONTRACT-3 protects hand-edited pages even when the explicit scale is too large.
    assert_eq!(r.plan.strips,enlarged.plan.strips);assert_eq!(r.plan.sheet_bodies,enlarged.plan.sheet_bodies);
    assert!(r.problems.iter().any(|p|p.kind==ProblemKind::OutsideBody));
    let audit=f.render(&r.plan).audit;assert_eq!(audit.cut,0);assert_eq!(audit.twice,0);assert_eq!(audit.unmarked,0);for s in &r.plan.strips {assert_eq!(sheets::sample_k(&r.plan,s),1.0);}
}

/// Integration regressions use complete saved lists on the automatic plan,
/// rather than applying a second action to an already edited preview.
#[test]
fn int_legacy_saved_lists_with_anchors_replay_exactly() {
    let mut f = Fixture::new();
    f.params.um_per_mm = 4.0;
    let p = f.plan();
    let anchors = p.strips.iter().map(|s| StripAnchor {
        key: s.key.clone(), grains: s.bands.iter().flat_map(|b| b.grains.clone()).collect(),
    }).collect::<Vec<_>>();
    let lists = [
        (1, vec![StripEdit::Move { strip: p.strips[0].key.clone(), sheet: 0, origin_mm: Some([20.0, 80.0]) }]),
        (2, vec![StripEdit::Arrange {}, StripEdit::Transform { pieces: vec![arrange::PiecePlacement {
            strip: p.strips[0].key.clone(), sheet: 0, origin_mm: [20.0, 80.0], scale: 0.5, rotation_deg: 17.5,
        }] }]),
    ];
    for (version, edits) in lists {
        let expected = f.apply(&p, &edits);
        assert!(expected.dropped.is_empty(), "{:?}", expected.dropped);
        let stored = PrintEdits { version, params: p.params.clone(), um_per_mm: p.um_per_mm, edits, anchors: anchors.clone(), base_plan: None };
        let reopened: PrintEdits = serde_json::from_slice(&serde_json::to_vec(&stored).unwrap()).unwrap();
        let actual = replay(&p, &reopened, &f.areas(), &f.gs);
        assert!(actual.dropped.is_empty(), "{:?}", actual.dropped);
        assert_eq!(actual.plan, expected.plan);
        assert_eq!(f.render(&actual.plan).registration, f.render(&expected.plan).registration);
        if version == 2 {
            let rendered = f.render(&actual.plan);
            let transform = rendered.registration.bands[0].transform.as_ref().unwrap();
            assert_eq!(transform.rotation_deg, 17.5);
            assert_eq!(transform.um_per_mm, 8.0);
        }
    }
}

#[test]
fn int_v3_complete_lists_keep_both_placements_crop_scale_and_locked_rerun() {
    let f = Fixture::new();
    let p = f.plan();
    let (key, band) = keys(&p);
    let setup = vec![split_edit(&band), StripEdit::Separate { strip: key }];
    let pieces = f.apply(&p, &setup).plan;
    let key = pieces.strips[0].key.clone();
    let mut crop = pieces.strips[0].bands[0].mosaic_rect_um;
    crop[1] -= 1.0;
    crop[2] = 640.0; // Empty gap between whole grains, outside repeated context.
    let mut edits = setup;
    edits.extend([
        StripEdit::Place { strip: key.clone(), sheet: 0, row: 1, index: 0 },
        StripEdit::Place { strip: key.clone(), sheet: 0, row: 0, index: 0 },
        StripEdit::Crop { band: pieces.strips[0].bands[0].key.clone(), mosaic_rect_um: crop },
        StripEdit::ScaleSample { sample: pieces.strips[0].sample.clone(), um_per_mm: Some(5.0) },
        StripEdit::Lock { target: LockTarget::Strips { strips: vec![key.clone()] }, locked: true },
        StripEdit::Rerun {},
    ]);
    let anchors = p.strips.iter().chain(&pieces.strips).flat_map(|s| {
        std::iter::once(StripAnchor { key: s.key.clone(), grains: s.bands.iter().flat_map(|b| b.grains.clone()).collect() })
            .chain(s.bands.iter().map(|b| StripAnchor { key: b.key.clone(), grains: b.grains.clone() }))
    }).collect::<Vec<_>>();
    let mut locked = None;
    for n in 1..=edits.len() {
        let stored = PrintEdits { version: 3, params: p.params.clone(), um_per_mm: p.um_per_mm, edits: edits[..n].to_vec(), anchors: anchors.clone(), base_plan: None };
        let actual = replay(&p, &stored, &f.areas(), &f.gs);
        assert!(actual.dropped.is_empty(), "prefix {n}: {:?}", actual.dropped);
        assert_eq!(actual.applied, n);
        assert_v3(&f, &actual.plan);
        if n == edits.len() - 1 { locked = actual.plan.strips.iter().find(|s| s.key == key).cloned(); }
        if n == edits.len() { assert_eq!(actual.plan.strips.iter().find(|s| s.key == key), locked.as_ref()); }
    }
}

#[test]
fn int_v3_grain_move_list_replays_to_zero_based_second_sheet() {
    let f = Fixture::new();
    let p = f.plan();
    let (key, band) = keys(&p);
    let mut edits = vec![split_edit(&band), StripEdit::Separate { strip: key }, StripEdit::AddSheet { at: 1 }];
    let pieces = f.apply(&p, &edits).plan;
    let grain = pieces.strips[0].bands[0].grains[0];
    edits.push(StripEdit::MoveGrains { area: "A1".into(), grains: vec![grain], to: GrainDestination::Strip { strip: pieces.strips[1].key.clone() } });
    edits.push(StripEdit::MoveGrains { area: "A1".into(), grains: vec![grain], to: GrainDestination::Sheet { sheet: 1, origin_mm: None } });
    let stored = PrintEdits { version: 3, params: p.params.clone(), um_per_mm: p.um_per_mm, edits, anchors: vec![], base_plan: None };
    let actual = replay(&p, &stored, &f.areas(), &f.gs);
    assert!(actual.dropped.is_empty(), "{:?}", actual.dropped);
    let owners = actual.plan.strips.iter().filter(|s| s.bands.iter().any(|b| b.grains.contains(&grain))).collect::<Vec<_>>();
    assert_eq!(owners.len(), 1);
    assert_eq!(owners[0].sheet, 1);
    assert_v3(&f, &actual.plan);
}

#[path = "sheet_edits/contract23.rs"]
mod contract23;

#[test]
fn int_v3_lines_group_translation_keeps_geometry_without_arrange_references() {
    let (_, project) = support::print_edit();
    let gs: BTreeMap<String, Vec<Grain>> = serde_json::from_value(project.extra["grainatlas_ui"]["grains"].clone()).unwrap();
    let px = vec![110; 1600 * 2400];
    let areas = vec![SheetArea { rec: &project.areas[0], img: AreaImage { source_size_um: None, edits: None, id: "a", name: "A1", sample: "A1", w: 1600, h: 2400, px: &px, lut: std::array::from_fn(|i| i as u8), um_per_px: 1.0 } }];
    let params: SheetParams = serde_json::from_value(json!({"paper":"tabloid","landscape":true,"um_per_mm":4.0,"packing":"lines","min_grain_um":0,"enhance":{"denoise":false,"sharpen":false}})).unwrap();
    let plan = plan_sheets(&params, &areas, &gs, &Ownership::default(), &SheetMeta::default());
    let edit = StripEdit::Transform { pieces: plan.strips.iter().take(2).map(|s| arrange::PiecePlacement {strip:s.key.clone(), sheet:s.sheet, origin_mm:[s.origin_mm[0]+0.5,s.origin_mm[1]], scale:1.0, rotation_deg:0.0}).collect() };
    let saved = PrintEdits {version:3,params:plan.params.clone(),um_per_mm:plan.um_per_mm,edits:vec![edit],anchors:vec![],base_plan:Some(Box::new(plan.clone()))};
    let result = sheets::replay(&plan,&saved,&areas,&gs);
    assert!(result.dropped.is_empty(),"{:?}",result.dropped);
    for (old, moved) in plan.strips.iter().zip(&result.plan.strips).take(2) {
        assert!(moved.transform.is_none());
        assert_eq!(moved.origin_mm[0],old.origin_mm[0]+0.5);
    }
    assert!(result.problems.is_empty(),"{:?}",result.problems);
    // Legacy version 2 still takes the original arranged-piece path.
    let mut legacy=saved;legacy.version=2;legacy.base_plan=None;
    assert_eq!(sheets::replay(&plan,&legacy,&areas,&gs).dropped[0].reason,"Pieces overlap; drop refused");
}

#[test]
fn int_38_grain_lines_plan_is_valid_at_the_session_boundary() {
    let (mut session, mut project)=support::print_edit();
    let template=project.extra["grainatlas_ui"]["grains"]["a"][0].clone();
    let grains: Vec<serde_json::Value>=(0..38).map(|i| {
        let x=100.0+(i%19) as f64*35.0;let y=160.0+(i/19) as f64*800.0;
        let mut g=template.clone();g["id"]=json!(format!("40000000-0000-4000-8000-{:012}",i+1));g["number"]=json!(i+1);g["sample"]=json!("A1");
        g["bbox_um"]=json!([x,y,x+20.0,y+40.0]);g["polygon_um"]=json!([[x,y],[x+20.0,y],[x+20.0,y+40.0],[x,y+40.0]]);g["centroid_um"]=json!([x+10.0,y+20.0]);g["area_um2"]=json!(800.0);g["eq_diameter_um"]=json!(32.0);g["major_um"]=json!(40.0);g["minor_um"]=json!(20.0);g
    }).collect();
    project.extra.get_mut("grainatlas_ui").unwrap()["grains"]["a"]=json!(grains);
    let gs: BTreeMap<String, Vec<Grain>>=serde_json::from_value(project.extra["grainatlas_ui"]["grains"].clone()).unwrap();
    let px=vec![110;1600*2400];
    let areas=vec![SheetArea {rec:&project.areas[0],img:AreaImage {source_size_um:None,edits:None,id:"a",name:"A1",sample:"A1",w:1600,h:2400,px:&px,lut:std::array::from_fn(|i|i as u8),um_per_px:1.0}}];
    let params:SheetParams=serde_json::from_value(json!({"paper":"tabloid","landscape":true,"um_per_mm":4.0,"packing":"lines","min_grain_um":0,"enhance":{"denoise":false,"sharpen":false}})).unwrap();
    let plan=plan_sheets(&params,&areas,&gs,&Ownership::default(),&SheetMeta::default());
    assert_eq!(plan.strips.len(),2);
    assert!(plan.lines.as_ref().unwrap().iter().all(|l|l.strips.iter().all(|i|*i<plan.strips.len())),"{:?}",plan.lines);
    session.load_project(&project.to_json()).unwrap();
    let output=session.print_sheets(&serde_json::to_string(&params).unwrap(),&serde_json::to_string(&gs).unwrap(),"{}").unwrap();
    let rendered:serde_json::Value=serde_json::from_str(&output).unwrap();
    assert_eq!(rendered["stats"]["grains"],38);
}

#[path = "sheet_edits/arr1.rs"]
mod arr1;
