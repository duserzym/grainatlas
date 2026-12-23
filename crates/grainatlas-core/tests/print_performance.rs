#[path = "../examples/support/print_mount.rs"]
mod print_mount;
#[path = "../examples/support/mod.rs"]
mod support;
use grainatlas_core::{
    layout::{
        AreaImage, print_work,
        sheets::{self, SheetArea, SheetParams},
    },
    segment::Grain,
};
use std::collections::BTreeMap;

#[test]
fn dense_mount_has_bounded_planner_work_and_repeatable_plan() {
    let (project, sizes) = print_mount::mount();
    let grains: BTreeMap<String, Vec<Grain>> =
        serde_json::from_value(project.extra["grainatlas_ui"]["grains"].clone()).unwrap();
    let areas: Vec<_> = project
        .areas
        .iter()
        .zip(sizes)
        .map(|(rec, (w, h))| SheetArea {
            rec,
            img: AreaImage {
                source_size_um: None,
                edits: None,
                id: &rec.id,
                name: &rec.name,
                sample: &rec.sample,
                w,
                h,
                px: &[],
                lut: std::array::from_fn(|i| i as u8),
                um_per_px: rec.um_per_px(),
            },
        })
        .collect();
    let own = grainatlas_core::ownership::assign(&project.areas, &grains, &Default::default());
    let params:SheetParams=serde_json::from_value(serde_json::json!({"planner_version":3,"template":"strip","landscape":true,"orientation":"landscape","grain_labels":false})).unwrap();
    print_work::take();
    let start = std::time::Instant::now();
    let first = sheets::plan_sheets(&params, &areas, &grains, &own, &Default::default());
    let work = print_work::take();
    assert!(work.crops < 100_000, "{work:?}");
    assert!(work.grain_visits < 60_000_000, "{work:?}");
    assert!(
        work.geometry_hits > work.crops,
        "candidate geometry should be shared: {work:?}"
    );
    let budget = if std::env::var_os("CI").is_some() {
        40.0
    } else {
        10.0
    };
    assert!(
        start.elapsed().as_secs_f64() < budget,
        "planner exceeded generous {budget} s guard: {:?}",
        start.elapsed()
    );
    let second = sheets::plan_sheets(&params, &areas, &grains, &own, &Default::default());
    assert_eq!(
        serde_json::to_vec(&first).unwrap(),
        serde_json::to_vec(&second).unwrap()
    );
    println!("{work:?}; {:?}", start.elapsed());
}

#[test]
fn missing_printable_area_is_an_error_but_unstitched_empty_areas_are_allowed() {
    let (mut session, mut project, _) = support::synthetic();
    let mut second = project.areas[0].clone();
    second.id = "not-loaded".into();
    second.uuid = uuid::Uuid::from_u128(987);
    project.areas.push(second);
    session.load_project(&project.to_json()).unwrap();
    let mut grains = project.extra["grainatlas_ui"]["grains"].clone();
    assert!(
        session
            .print_sheets("{}", &grains.to_string(), "{}")
            .is_ok()
    );
    grains["not-loaded"] = grains["a"].clone();
    let error=session.print_sheets("{}", &grains.to_string(), "{}").unwrap_err().to_string();
    assert!(error.contains("1 areas with printable grains are not loaded"),"{error}");
    // Section F deliberately permits pixel-free frames when dimensions exist.
    let opening=session.print_sheets_open("{}", &grains.to_string(), "{}", "");
    if project.areas[1].mosaic.is_some() {assert!(opening.is_ok(),"{opening:?}");}
    else {assert!(opening.unwrap_err().to_string().contains("mosaic dimensions are missing"));}
    for g in grains["not-loaded"].as_array_mut().unwrap() {
        g["artifact"] = "block".into();
    }
    assert!(
        session
            .print_sheets("{}", &grains.to_string(), "{}")
            .is_ok()
    );
}

#[test]
fn screen_frames_and_band_jobs_preserve_original_full_output() {
    for lazy in [false,true] {
    for processing in [false, true] {
        let (mut session, mut project) = support::print_edit();
        let gs: Vec<Grain> =
            serde_json::from_value(project.extra["grainatlas_ui"]["grains"]["a"].clone()).unwrap();
        let mut spots = Vec::new();
        for (i, g) in gs.iter().take(4).enumerate() {
            let mut spot = grainatlas_core::spots::new_spot(
                "a",
                "Sample 1",
                &gs,
                &[],
                &Default::default(),
                g.centroid_um[0],
                g.centroid_um[1],
                25.0,
                "",
            );
            spot.id = uuid::Uuid::from_u128(9000 + i as u128);
            spot.name = format!("Spot {}", i + 1);
            spots.push(spot);
        }
        project.extra.get_mut("grainatlas_ui").unwrap()["spots"] =
            serde_json::to_value(spots).unwrap();
        session.load_project(&project.to_json()).unwrap();
        let grains = project.extra["grainatlas_ui"]["grains"].to_string();
        let params=serde_json::json!({"spots":"placed","template":"strip","planner_version":3,"um_per_mm":3,"landscape":true,"printed":"fixed","enhance":{"denoise":processing,"sharpen":processing}}).to_string();
        let full = session.print_sheets(&params, &grains, "{}").unwrap();
        print_work::take();
        let frames: serde_json::Value = serde_json::from_str(
            &if lazy {session.print_sheets_lazy(&params,&grains,"{}","",0,&grainatlas_core::Ctl::NONE)}
                else {session.print_sheets_open(&params, &grains, "{}", "")}.unwrap(),
        )
        .unwrap();
        assert_eq!(
            print_work::take().images_encoded,
            0,
            "opening must not crop or encode band pictures"
        );
        let id = frames["job_id"].as_u64().unwrap() as usize;
        assert!(
            frames["pages"][0]
                .as_str()
                .unwrap()
                .contains("grainatlas-band:")
        );
        assert!(
            !frames["pages"][0]
                .as_str()
                .unwrap()
                .contains("data:image/png;base64")
        );
        for action in ["preview", "sharp"] {
            let bytes = session.print_task(id, action, 0).unwrap();
            let n = u32::from_le_bytes(bytes[..4].try_into().unwrap()) as usize;
            assert!(image::load_from_memory(&bytes[4..4 + n]).is_ok());
            assert!(image::load_from_memory(&bytes[4 + n..]).is_ok());
        }
        let work = print_work::take();
        assert!(
            work.images_encoded <= 2 && work.bytes_encoded < 4 * 1024 * 1024,
            "{work:?}"
        );
        session.print_task(id, "preview", 0).unwrap();
        session.print_task(id, "sharp", 0).unwrap();
        assert_eq!(
            print_work::take().images_encoded,
            0,
            "visited band pixels must be reused"
        );
        let expected: serde_json::Value = serde_json::from_str(&full).unwrap();
        for page in 0..frames["pages"].as_array().unwrap().len() {
            let screen: serde_json::Value =
                serde_json::from_slice(&session.print_task(id, "screen", page).unwrap()).unwrap();
            assert_eq!(
                screen["items"]["items"], expected["items"][page]["items"],
                "visible-page item and label geometry must match print"
            );
            let expected_page = expected["plan"]["item_context"]["spot_pages"]
                .as_array()
                .unwrap()
                .iter()
                .find(|p| p["sheet"] == page + 1);
            assert_eq!(
                screen.get("spot_page").filter(|p| !p.is_null()),
                expected_page,
                "page editor needs the same spot geometry"
            );
            assert_eq!(screen.get("report").filter(|p|!p.is_null()),expected_page.and_then(|p|p.get("report")),"both materialized and deferred screen paths expose this page's report");
        }
        for page in 0..frames["pages"].as_array().unwrap().len() {
            session.print_task(id, "quality", page).unwrap();
        }
        assert_eq!(full.as_bytes(), session.print_task(id, "full", 0).unwrap());
        // A late screen request must never replace finished export pages.
        session.print_task(id, "screen", 0).unwrap();
        assert_eq!(full.as_bytes(), session.print_task(id, "full", 0).unwrap());
    }
    }
}

#[test]
fn snapshot_shares_pixels_and_cancelled_planning_keeps_records() {
    let (session, project) = support::print_edit();
    let before = session.project_json().unwrap();
    let snapshot = session.print_snapshot().unwrap();
    let grains = project.extra["grainatlas_ui"]["grains"].to_string();
    let cancel = || true;
    let error = snapshot
        .print_sheets_open_controlled(
            "{}",
            &grains,
            "{}",
            "",
            &grainatlas_core::Ctl {
                cancel: &cancel,
                progress: &|_, _| {},
            },
        )
        .unwrap_err();
    assert!(error.to_string().contains("cancel"));
    assert_eq!(session.project_json().unwrap(), before);
    let params = "{\"printed\":\"fixed\",\"template\":\"strip\"}";
    assert_eq!(
        session.print_sheets(params, &grains, "{}").unwrap(),
        snapshot.print_sheets(params, &grains, "{}").unwrap()
    );
    assert_eq!(session.project_json().unwrap(), before);
}

#[test]
fn cached_screen_labels_do_not_restore_old_item_edits() {
    let (session, project) = support::print_edit();
    let grains = project.extra["grainatlas_ui"]["grains"].to_string();
    let frames: serde_json::Value = serde_json::from_str(
        &session
            .print_sheets_open("{\"template\":\"strip\"}", &grains, "{}", "")
            .unwrap(),
    )
    .unwrap();
    let job = frames["job_id"].as_u64().unwrap() as usize;
    session.print_task(job, "screen", 0).unwrap();
    let raw = "{\"version\":1,\"template\":\"strip\",\"all\":{\"title\":{\"style\":{\"color\":\"#135790\"}}}}";
    session.print_page_items("", raw, 1).unwrap();
    let screen: serde_json::Value =
        serde_json::from_slice(&session.print_task(job, "screen", 0).unwrap()).unwrap();
    assert!(screen["svg"].as_str().unwrap().contains("#135790"));
}

#[cfg(not(target_arch = "wasm32"))]
#[test]
fn a_late_cancelled_attempt_cannot_replace_a_new_job() {
    use std::sync::{
        Arc, Barrier,
        atomic::{AtomicBool, Ordering},
    };
    let (session, project) = support::print_edit();
    let first = session.print_snapshot().unwrap();
    let second = session.print_snapshot().unwrap();
    let grains = project.extra["grainatlas_ui"]["grains"].to_string();
    let older_grains = grains.clone();
    let entered = Arc::new(Barrier::new(2));
    let resume = Arc::new(Barrier::new(2));
    let a = entered.clone();
    let b = resume.clone();
    let worker = std::thread::spawn(move || {
        let paused = AtomicBool::new(false);
        let progress = |_: &str, _: f32| {
            if !paused.swap(true, Ordering::SeqCst) {
                a.wait();
                b.wait();
            }
        };
        first.print_sheets_open_controlled(
            "{\"template\":\"strip\"}",
            &older_grains,
            "{}",
            "",
            &grainatlas_core::Ctl {
                cancel: &|| false,
                progress: &progress,
            },
        )
    });
    entered.wait();
    let current: serde_json::Value = serde_json::from_str(
        &second
            .print_sheets_open("{\"template\":\"strip\"}", &grains, "{}", "")
            .unwrap(),
    )
    .unwrap();
    resume.wait();
    assert!(
        worker
            .join()
            .unwrap()
            .unwrap_err()
            .to_string()
            .contains("attempt replaced")
    );
    assert!(
        second
            .print_task(current["job_id"].as_u64().unwrap() as usize, "sharp", 0)
            .unwrap()
            .len()
            > 4
    );
}

#[test]
fn incremental_replay_matches_full_for_240_random_sequences_with_undo() {
    let (session,project)=support::print_edit();
    let raw=project.extra["grainatlas_ui"]["grains"].to_string();
    let opened:serde_json::Value=serde_json::from_str(&session.print_sheets_open("{\"template\":\"strip\",\"um_per_mm\":3}",&raw,"{}","").unwrap()).unwrap();
    let base:sheets::SheetPlan=serde_json::from_value(opened["plan"].clone()).unwrap();
    let grains:BTreeMap<String,Vec<Grain>>=serde_json::from_str(&raw).unwrap();
    // Geometry-only replay uses the invented mosaics' extents, never real pixels.
    let areas:Vec<_>=project.areas.iter().map(|rec|SheetArea{rec,img:AreaImage{source_size_um:None,edits:None,id:&rec.id,name:&rec.name,sample:&rec.sample,w:rec.mosaic.as_ref().unwrap().w,h:rec.mosaic.as_ref().unwrap().h,px:&[],lut:std::array::from_fn(|i|i as u8),um_per_px:rec.um_per_px()}}).collect();
    let mut seed=0x9134_4567u64;
    for sequence in 0..240 {
        let mut cache=sheets::ReplayCache::default();let mut edits=Vec::new();let mut redo=Vec::new();
        for step in 0..16 {
            seed=seed.wrapping_mul(6364136223846793005).wrapping_add(1);
            let strip=&base.strips[(seed as usize>>8)%base.strips.len()];
            if seed.is_multiple_of(7) && !edits.is_empty() {redo.push(edits.pop().unwrap());}
            else if seed.is_multiple_of(11) && !redo.is_empty(){edits.push(redo.pop().unwrap());}
            else {
                let edit=match (seed>>16)%15 {
                    0=>sheets::StripEdit::Label{strip:strip.key.clone(),text:format!("Invented {sequence}-{step}")},
                    1=>sheets::StripEdit::Move{strip:strip.key.clone(),sheet:strip.sheet,origin_mm:Some([strip.origin_mm[0]+(seed%4) as f64,strip.origin_mm[1]])},
                    2=>sheets::StripEdit::Lock{target:sheets::LockTarget::Sheet{sheet:strip.sheet},locked:seed&1==0},
                    3=>sheets::StripEdit::AddSheet{at:base.sheet_bodies.len()},
                    4=>sheets::StripEdit::Hide{strip:strip.key.clone()},
                    5=>sheets::StripEdit::Show{strip:strip.key.clone()},
                    6=>sheets::StripEdit::Crop{band:strip.bands[0].key.clone(),mosaic_rect_um:strip.bands[0].mosaic_rect_um},
                    7=>sheets::StripEdit::ScaleSection{strips:vec![strip.key.clone()],um_per_mm:Some(base.um_per_mm)},
                    8=>sheets::StripEdit::ScaleSample{sample:strip.sample.clone(),um_per_mm:None},
                    9=>sheets::StripEdit::MoveSheet{from:0,to:base.sheet_bodies.len().saturating_sub(1)},
                    10=>sheets::StripEdit::RemoveSheet{sheet:base.sheet_bodies.len(),move_content:false},
                    11=>sheets::StripEdit::Arrange{},
                    12=>sheets::StripEdit::Repack{},
                    13=>sheets::StripEdit::AutoArrange{strips:vec![strip.key.clone()]},
                    _=>sheets::StripEdit::UnplaceGrains{area:strip.area.clone(),grains:strip.bands[0].grains.iter().take(1).copied().collect()},
                };edits.push(edit);redo.clear();
            }
            print_work::take();
            let incremental=sheets::apply_edits_cached(&base,&edits,&areas,&grains,&mut cache);
            let work=print_work::take();
            let full=sheets::apply_edits(&base,&edits,&areas,&grains);
            assert_eq!(serde_json::to_value(&incremental).unwrap(),serde_json::to_value(&full).unwrap(),"sequence {sequence}, step {step}, work {work:?}");
            assert!(cache.retained_bytes()<=4*1024*1024);
        }
    }
}

#[test]
fn record_only_opening_and_later_pixels_produce_identical_plan_frames_labels_and_export() {
    for rotated in [false,true] {
        let (mut loaded,mut project,_)=support::synthetic();
        if rotated {
            project.image_edits=Some(serde_json::from_value(serde_json::json!({"version":1,"areas":{"a":{"rotate_deg":90,"flip_h":true,"flip_v":false,"masks":[],"levels":{"black":10,"white":240}}}})).unwrap());
            loaded.load_project(&project.to_json()).unwrap();
        }
        let mut record=grainatlas_core::project::session::Session::new("record only");
        record.load_project(&project.to_json()).unwrap();
        let before=record.project_json().unwrap();
        let grains=project.extra["grainatlas_ui"]["grains"].to_string();
        let params=r#"{"planner_version":3,"template":"strip","spots":"placed","printed":"fixed"}"#;
        print_work::take();
        let cold:serde_json::Value=serde_json::from_str(&record.print_sheets_open(params,&grains,"{}","").unwrap()).unwrap();
        assert_eq!(print_work::take().images_encoded,0);
        let warm:serde_json::Value=serde_json::from_str(&loaded.print_sheets_open(params,&grains,"{}","").unwrap()).unwrap();
        for key in ["plan","pages","registration","items","stats","ownership"] {assert_eq!(cold[key],warm[key],"{key}, rotated {rotated}");}
        let mut prepared=grainatlas_core::project::session::Session::new("prepared geometry");
        prepared.load_project(&project.to_json()).unwrap();
        let reused:serde_json::Value=serde_json::from_str(&prepared.print_plan_open(&cold["plan"].to_string(),"[]",&grains,"{}").unwrap()).unwrap();
        for key in ["plan","pages","registration","items","stats","ownership"] {assert_eq!(cold[key],reused[key],"prepared {key}, rotated {rotated}");}
        let id=cold["job_id"].as_u64().unwrap() as usize;
        let warm_id=warm["job_id"].as_u64().unwrap() as usize;
        assert_eq!(record.print_task(id,"screen",0).unwrap(),loaded.print_task(warm_id,"screen",0).unwrap());
        assert!(record.print_task(id,"quality",0).unwrap_err().to_string().contains("areas not loaded"));
        assert!(record.print_task(id,"sharp",0).unwrap_err().to_string().contains("not loaded"));
        assert!(record.print_sheets(params,&grains,"{}").unwrap_err().to_string().contains("not loaded"));
        assert_eq!(before,record.project_json().unwrap());
        // Loading the area after planning must not change its job or geometry.
        for page in 0..cold["pages"].as_array().unwrap().len() {loaded.print_task(warm_id,"quality",page).unwrap();}
        let expected=loaded.print_task(warm_id,"full",0).unwrap();
        record.outputs=std::mem::take(&mut loaded.outputs);
        for page in 0..cold["pages"].as_array().unwrap().len() {record.print_task(id,"quality",page).unwrap();}
        assert_eq!(record.print_task(id,"full",0).unwrap(),expected);
    }
}

#[test]
fn published_patch_and_resident_pixels_match_exactly_at_each_density_with_tone_and_image_edits() {
    use grainatlas_core::{layout::screen_crop,project::image_edits::AreaImageEdits};
    let (w,h)=(513,389);
    let raw=(0..w*h).map(|i|((i*17+i/w*31)%256) as u8).collect::<Vec<_>>();
    let pyramid=grainatlas_core::mosaic::pyramid::Pyramid::build(w,h,raw);
    for rotation in [0.0,90.0,23.0] {for flip in [false,true] {for needed in [0.5,1.0,2.0,4.0,100.0] {
        let edits:AreaImageEdits=serde_json::from_value(serde_json::json!({"rotate_deg":rotation,"flip_h":flip,"flip_v":!flip,"levels":{"black":13,"white":231},"masks":[{"points_um":[[70,80],[210,170]],"radius_um":25}],"crop":{"kind":"rect","points_um":[[30,25],[470,360]]}})).unwrap();
        let request=screen_crop::Request {area:"invented".into(),w,h,source_um_per_px:1.0,needed_um_per_px:needed,rect_um:[40.0,40.0,300.0,280.0],tone:grainatlas_core::photometric::ToneParams {exposure:0.37,contrast:20.0,..Default::default()},edits:Some(edits),max_level:pyramid.levels.len()-1};
        let plan=screen_crop::plan(request).unwrap();let (level,data)=&pyramid.levels[plan.level];
        let img=AreaImage {source_size_um:Some([w as f64,h as f64]),edits:plan.request.edits.as_ref(),id:"invented",name:"invented",sample:"invented",w:level.w,h:level.h,px:data,lut:grainatlas_core::photometric::tone::lut(&plan.request.tone),um_per_px:plan.scale as f64};
        let (cw,ch,expected,_)=sheets::band_pixels(&img,plan.request.rect_um,&[],&Default::default());
        let [x,y,pw,ph]=plan.patch;let mut patch=vec![];
        for row in y..y+ph {patch.extend_from_slice(&data[row*level.w+x..row*level.w+x+pw]);}
        let actual=screen_crop::pixels(&plan,&patch).unwrap();
        assert_eq!(actual,grainatlas_core::project::session::with_header(cw,ch,&expected),"rotation {rotation}, flip {flip}, needed {needed}");
        assert!(plan.scale as f64<=needed.max(1.0));
        assert!(patch.len()<=4*1024*1024);
        if !patch.is_empty() {assert!(screen_crop::pixels(&plan,&patch[..patch.len()-1]).is_err());}
    }}}
    let oversized=screen_crop::Request {area:"invented".into(),w:10000,h:10000,source_um_per_px:1.0,needed_um_per_px:1.0,rect_um:[0.0,0.0,10000.0,10000.0],tone:Default::default(),edits:None,max_level:8};
    assert!(screen_crop::plan(oversized).unwrap_err().to_string().contains("4 Mi pixel"));
}

#[test]
fn local_item_functions_do_not_cut_replay_encode_or_touch_other_pages() {
    let (session,project)=support::print_edit();
    let before=session.project_json().unwrap();
    let grains=project.extra["grainatlas_ui"]["grains"].to_string();
    let opened:serde_json::Value=serde_json::from_str(&session.print_sheets_open(r#"{"planner_version":3,"template":"strip","spots":"placed","um_per_mm":3}"#,&grains,"{}","").unwrap()).unwrap();
    let id=opened["job_id"].as_u64().unwrap() as usize;
    session.print_task(id,"screen",0).unwrap();
    for change in [serde_json::json!({"runs":[{"text":"Invented title"}]}),serde_json::json!({"style":{"color":"#135790"}}),serde_json::json!({"style":{"font":"plex-serif","bold":true,"italic":true,"underline":true}}),serde_json::json!({"style":{"size_mm":3,"line_height":1.2,"align":"right"}}),serde_json::json!({"positions":{"strip":{"x":20,"y":10}},"rotation":3}),serde_json::json!({"hidden":true})] {
        let items=serde_json::json!({"version":1,"template":"strip","all":{},"sheets":{opened["plan"]["sheet_keys"][0].as_str().unwrap():{"title":change}},"added":[]});
        print_work::take();session.print_page_items("",&items.to_string(),1).unwrap();
        let work=print_work::take();
        assert_eq!((work.item_pages,work.label_pages,work.crops,work.edits_applied,work.images_encoded),(1,0,0,0,0),"{work:?}");
    }
    assert_eq!(before,session.project_json().unwrap());
}

#[test]
fn frame_cache_matches_complete_for_edits_undo_redo_and_all_templates() {
    for template in ["strip","header","side","corner","bottom"] {
        let (session,project)=support::print_edit();
        let grains=project.extra["grainatlas_ui"]["grains"].to_string();
        let params=serde_json::json!({"planner_version":3,"template":template,"um_per_mm":3,"printed":"fixed"}).to_string();
        let base:serde_json::Value=serde_json::from_str(&session.print_sheets_delta(&params,&grains,"{}","",&grainatlas_core::Ctl::NONE).unwrap()).unwrap();
        let mut merged=base.clone();
        let plan=base["plan"].to_string();let strip=&base["plan"]["strips"][0];
        let mut edits=vec![];
        for step in 0..24 {
            if step%5==4 {edits.pop();} else {edits.push(serde_json::json!({"op":"label","strip":strip["key"],"text":format!("Invented {step}")}));}
            let edits=serde_json::to_string(&edits).unwrap();
            print_work::take();
            let mut delta:serde_json::Value=serde_json::from_str(&session.print_plan_delta(&plan,&edits,&grains,"{}").unwrap()).unwrap();
            let work=print_work::take();
            assert_eq!(work.outline_parses,0,"unchanged outlines must be shared: {work:?}");
            let complete:serde_json::Value=serde_json::from_str(&session.print_plan_open(&plan,&edits,&grains,"{}").unwrap()).unwrap();
            for field in ["pages","items"] {for (i,v) in delta[field].as_array_mut().unwrap().iter_mut().enumerate(){if v.is_null(){*v=merged[field][i].clone();}}}
            delta.as_object_mut().unwrap().remove("page_delta");
            for field in ["plan","pages","items","registration","stats","audit","problems","left_off","dropped"] {
                assert_eq!(delta[field],complete[field],"{template}, step {step}, {field}, {work:?}");
            }
            let changed=(0..complete["pages"].as_array().unwrap().len()).filter(|&i| {
                let strips=|v:&serde_json::Value|v["plan"]["strips"].as_array().unwrap().iter().filter(|s|s["sheet"]==i).cloned().collect::<Vec<_>>();
                merged["plan"]["sheet_bodies"][i]!=complete["plan"]["sheet_bodies"][i] || strips(&merged)!=strips(&complete)
            }).count().max(1);
            assert!(work.item_pages<=changed,"one sheet of work per changed geometry sheet: {template}, {step}, changed {changed}, {work:?}");
            assert!(work.validation_pages<=changed,"one sheet of validation per changed geometry sheet: {template}, {step}, changed {changed}, {work:?}");
            merged=delta;
        }
    }
}

#[test]
fn lazy_frames_keep_all_geometry_warnings_and_exports_without_changing_records() {
    let (session,project)=support::print_edit();let before=session.project_json().unwrap();
    let grains=project.extra["grainatlas_ui"]["grains"].to_string();
    let params=r#"{"planner_version":3,"template":"strip","um_per_mm":3,"printed":"fixed","spots":"placed"}"#;
    let complete:serde_json::Value=serde_json::from_str(&session.print_sheets_open(params,&grains,"{}","").unwrap()).unwrap();
    print_work::take();
    let lazy:serde_json::Value=serde_json::from_str(&session.print_sheets_lazy(params,&grains,"{}","",0,&grainatlas_core::Ctl::NONE).unwrap()).unwrap();
    let work=print_work::take();assert_eq!(work.item_pages,1,"{work:?}");assert_eq!(work.frame_pages,1,"{work:?}");
    for field in ["plan","registration","stats","audit","problems","left_off","dropped"] {assert_eq!(complete[field],lazy[field],"{field}");}
    assert_eq!(complete["pages"][0],lazy["pages"][0]);
    assert_eq!(complete["pages"].as_array().unwrap().len(),lazy["pages"].as_array().unwrap().len());
    for (i,page) in lazy["pages"].as_array().unwrap().iter().enumerate().skip(1) {
        assert!(page.as_str().unwrap().contains("data-print-deferred-sheet"));
        assert_eq!(lazy["items"][i]["warnings"],complete["items"][i]["warnings"]);
    }
    let id=lazy["job_id"].as_u64().unwrap() as usize;
    for page in 0..lazy["pages"].as_array().unwrap().len() {session.print_task(id,"quality",page).unwrap();}
    let full=session.print_task(id,"full",0).unwrap();
    assert_eq!(full,session.print_sheets(params,&grains,"{}").unwrap().as_bytes());
    assert_eq!(before,session.project_json().unwrap());
}

#[test]
fn lazy_edit_removing_the_visible_last_page_materializes_its_predecessor() {
    let (session,project)=support::print_edit();let before=session.project_json().unwrap();
    let grains=project.extra["grainatlas_ui"]["grains"].to_string();
    let params=r#"{"planner_version":3,"template":"strip","um_per_mm":3,"printed":"fixed"}"#;
    let opened:serde_json::Value=serde_json::from_str(&session.print_sheets_open(params,&grains,"{}","").unwrap()).unwrap();
    let base=opened["plan"].to_string();let n=opened["pages"].as_array().unwrap().len();
    let edits=serde_json::json!([{"op":"add_sheet","at":n},{"op":"remove_sheet","sheet":n}]).to_string();
    let lazy:serde_json::Value=serde_json::from_str(&session.print_plan_lazy(&base,&edits,&grains,"{}",n).unwrap()).unwrap();
    assert!(lazy.get("dropped").is_none_or(|v|v.as_array().is_some_and(Vec::is_empty)),"{lazy}");
    assert_eq!(lazy["pages"].as_array().unwrap().len(),n);
    assert!(!lazy["pages"][n-1].as_str().unwrap().contains("data-print-deferred-sheet"));
    let job=lazy["job_id"].as_u64().unwrap() as usize;
    let screen:serde_json::Value=serde_json::from_slice(&session.print_task(job,"screen",n-1).unwrap()).unwrap();
    assert!(screen["svg"].as_str().is_some());
    assert_eq!(before,session.project_json().unwrap());
}

#[test]
fn delta_matches_complete_after_long_random_operations_and_history_for_every_template() {
    for template in ["strip","header","side","corner","bottom"] {
        let (session,project)=support::print_edit();
        let grains=project.extra["grainatlas_ui"]["grains"].to_string();
        let params=serde_json::json!({"planner_version":3,"template":template,"um_per_mm":3,"printed":"fixed"}).to_string();
        let mut merged:serde_json::Value=serde_json::from_str(&session.print_sheets_delta(&params,&grains,"{}","",&grainatlas_core::Ctl::NONE).unwrap()).unwrap();
        let base=merged["plan"].to_string();let original=merged["plan"]["strips"][0].clone();let band=original["bands"][0].clone();
        let mut edits:Vec<serde_json::Value>=Vec::new();let mut redo=Vec::new();let mut seed=0x5284_7319u64;
        for step in 0..160 {
            seed=seed.wrapping_mul(6364136223846793005).wrapping_add(1);
            if step%9==7 && !edits.is_empty() {redo.push(edits.pop().unwrap());}
            else if step%9==8 && !redo.is_empty() {edits.push(redo.pop().unwrap());}
            else {
                let rect=band["mosaic_rect_um"].as_array().unwrap();
                let sheet=original["sheet"].as_u64().unwrap();
                let edit=match (seed>>32)%23 {
                    0=>serde_json::json!({"op":"move","strip":original["key"],"sheet":sheet,"origin_mm":[original["origin_mm"][0].as_f64().unwrap()+1.,original["origin_mm"][1]]}),
                    1=>serde_json::json!({"op":"label","strip":original["key"],"text":format!("Invented {step}")}),
                    2=>serde_json::json!({"op":"hide","strip":original["key"]}),
                    3=>serde_json::json!({"op":"show","strip":original["key"]}),
                    4=>serde_json::json!({"op":"lock","target":{"sheet":sheet},"locked":step%2==0}),
                    5=>serde_json::json!({"op":"add_sheet","at":merged["pages"].as_array().unwrap().len()}),
                    6=>serde_json::json!({"op":"remove_sheet","sheet":merged["pages"].as_array().unwrap().len().saturating_sub(1),"move_content":true}),
                    7=>serde_json::json!({"op":"move_sheet","from":0,"to":merged["pages"].as_array().unwrap().len().saturating_sub(1)}),
                    8=>serde_json::json!({"op":"crop","band":band["key"],"mosaic_rect_um":rect}),
                    9=>serde_json::json!({"op":"split","band":band["key"],"axis":"x","at_um":(rect[0].as_f64().unwrap()+rect[2].as_f64().unwrap())/2.}),
                    10=>serde_json::json!({"op":"join","band_a":band["key"],"band_b":merged["plan"]["strips"].as_array().unwrap().iter().flat_map(|s|s["bands"].as_array().unwrap()).find(|b|b["key"]!=band["key"]).unwrap_or(&band)["key"]}),
                    11=>serde_json::json!({"op":"scale_section","strips":[original["key"]],"um_per_mm":3.1}),
                    12=>serde_json::json!({"op":"scale_sample","sample":original["sample"],"um_per_mm":3.0}),
                    13=>serde_json::json!({"op":"arrange"}),
                    14=>serde_json::json!({"op":"transform","pieces":[{"strip":original["key"],"sheet":sheet,"origin_mm":original["origin_mm"],"scale":1.1,"rotation_deg":3.0}]}),
                    15=>serde_json::json!({"op":"unplace_grains","area":original["area"],"grains":[band["grains"][0]]}),
                    16=>serde_json::json!({"op":"move_grains","area":original["area"],"grains":[band["grains"][0]],"to":{"sheet":sheet}}),
                    17=>serde_json::json!({"op":"auto_arrange","strips":[original["key"]]}),
                    18=>serde_json::json!({"op":"rerun"}),
                    19=>serde_json::json!({"op":"repack"}),
                    20=>serde_json::json!({"op":"separate","strip":original["key"]}),
                    21=>serde_json::json!({"op":"place","strip":original["key"],"sheet":sheet,"row":0,"index":0}),
                    _=>serde_json::json!({"op":"order_samples","samples":[original["sample"]]}),
                };
                edits.push(edit);redo.clear();
            }
            let edit_json=serde_json::to_string(&edits).unwrap();
            let mut delta:serde_json::Value=serde_json::from_str(&session.print_plan_delta(&base,&edit_json,&grains,"{}").unwrap()).unwrap();
            let complete:serde_json::Value=serde_json::from_str(&session.print_plan_open(&base,&edit_json,&grains,"{}").unwrap()).unwrap();
            for field in ["pages","items"] {for (i,v) in delta[field].as_array_mut().unwrap().iter_mut().enumerate(){if v.is_null(){*v=merged[field][i].clone();}}}
            for field in ["plan","pages","items","registration","stats","audit","problems","left_off","dropped"] {assert_eq!(delta[field],complete[field],"{template}, step {step}, {field}");}
            assert!(delta["dropped"].as_array().into_iter().flatten().all(|d|!d["reason"].as_str().unwrap().is_empty()));
            merged=delta;
        }
    }
}

#[test]
fn lost_delta_reply_republishes_all_frames_and_legacy_frames_are_supported() {
    let (s,p)=support::print_edit();let grains=p.extra["grainatlas_ui"]["grains"].to_string();
    for params in [r#"{"planner_version":3,"template":"strip","um_per_mm":3}"#,r#"{"planner_version":0,"um_per_mm":3}"#] {
        let opened:serde_json::Value=serde_json::from_str(&s.print_sheets_delta(params,&grains,"{}","",&grainatlas_core::Ctl::NONE).unwrap()).unwrap();
        let base=opened["plan"].to_string();let id=opened["job_id"].as_u64().unwrap() as usize;
        let edit=serde_json::json!([{"op":"label","strip":opened["plan"]["strips"][0]["key"],"text":"Invented transport"}]).to_string();
        let _:serde_json::Value=serde_json::from_str(&s.print_plan_delta_from(&base,&edit,&grains,"{}",None,id).unwrap()).unwrap();
        let recovered:serde_json::Value=serde_json::from_str(&s.print_plan_delta_from(&base,&edit,&grains,"{}",None,id).unwrap()).unwrap();
        for field in ["pages","items"] {assert!(recovered[field].as_array().unwrap().iter().all(|v|!v.is_null()));}
        let full:serde_json::Value=serde_json::from_str(&s.print_plan_open(&base,&edit,&grains,"{}").unwrap()).unwrap();
        assert_eq!(recovered["pages"],full["pages"]);
        if full.get("items").is_some(){assert_eq!(recovered["items"],full["items"]);}
    }
}

#[test]
fn resident_item_edit_invalidates_the_frame_transport_predecessor() {
    let (s,p)=support::print_edit();let grains=p.extra["grainatlas_ui"]["grains"].to_string();
    let opened:serde_json::Value=serde_json::from_str(&s.print_sheets_delta(r#"{"planner_version":3,"template":"strip","um_per_mm":3}"#,&grains,"{}","",&grainatlas_core::Ctl::NONE).unwrap()).unwrap();
    let id=opened["job_id"].as_u64().unwrap() as usize;let base=opened["plan"].to_string();
    let items=serde_json::json!({"version":1,"template":"strip","sheets":{opened["plan"]["sheet_keys"][0].as_str().unwrap():{"title":{"runs":[{"text":"Invented local change"}]}}}});
    s.print_page_items("",&items.to_string(),1).unwrap();
    let restored:serde_json::Value=serde_json::from_str(&s.print_plan_delta_from(&base,"[]",&grains,"{}",None,id).unwrap()).unwrap();
    assert!(restored["pages"].as_array().unwrap().iter().all(|p|!p.is_null()));
    assert_eq!(restored["pages"],opened["pages"]);
}

#[test]
fn legacy_grain_number_counts_do_not_materialize_other_sheets() {
    let (session,project)=support::print_edit();
    let before=session.project_json().unwrap();
    let grains=project.extra["grainatlas_ui"]["grains"].to_string();
    for params in [
        r#"{"planner_version":3,"template":"strip","grain_labels":true,"um_per_mm":3,"printed":"fixed"}"#,
        r#"{"planner_version":2,"grain_labels":true,"um_per_mm":3,"printed":"fixed"}"#,
        r#"{"planner_version":0,"grain_labels":true,"um_per_mm":3,"printed":"fixed"}"#,
    ] {
        let eager:serde_json::Value=serde_json::from_str(&session.print_sheets_open(params,&grains,"{}","").unwrap()).unwrap();
        print_work::take();
        let lazy:serde_json::Value=serde_json::from_str(&session.print_sheets_lazy(params,&grains,"{}","",0,&grainatlas_core::Ctl::NONE).unwrap()).unwrap();
        let work=print_work::take();
        assert!(work.frame_pages<=1,"{work:?}");
        let pages=lazy["pages"].as_array().unwrap();assert!(pages.len()>1);
        for page in &pages[1..] {assert!(page.as_str().unwrap().contains("data-print-deferred-sheet"));}
        for field in ["plan","registration","stats","audit","problems","left_off","dropped"] {assert_eq!(lazy[field],eager[field],"{params}: {field}");}
        // A second identical call reuses frames but must retain all label counts.
        let repeat:serde_json::Value=serde_json::from_str(&session.print_sheets_lazy(params,&grains,"{}","",0,&grainatlas_core::Ctl::NONE).unwrap()).unwrap();
        assert_eq!(repeat["stats"],eager["stats"]);
        let id=repeat["job_id"].as_u64().unwrap() as usize;
        for page in 0..pages.len(){session.print_task(id,"quality",page).unwrap();}
        assert_eq!(session.print_task(id,"full",0).unwrap(),session.print_sheets(params,&grains,"{}").unwrap().as_bytes());
    }
    assert_eq!(before,session.project_json().unwrap());
}

#[test]
fn all_print_notices_are_available_without_export_or_other_page_frames() {
    let (mut session,mut project)=support::print_edit();
    let grains=project.extra["grainatlas_ui"]["grains"].to_string();
    let gs=project.extra["grainatlas_ui"]["grains"]["a"].as_array().unwrap().clone();
    let mut spots=Vec::new();
    for (i,g) in gs.iter().enumerate().step_by(10) {
        spots.push(serde_json::json!({"id":uuid::Uuid::from_u128(9000+i as u128),"area_id":"a","grain_id":g["id"],"name":format!("Invented{i:02}"),"sample":"zr","x_um":g["centroid_um"][0],"y_um":g["centroid_um"][1],"diameter_um":15,"kind":"spot","n":1}));
    }
    let mut off=spots[0].clone();off["id"]=serde_json::json!(uuid::Uuid::from_u128(9999));off["x_um"]=999999.into();off["name"]="Invented off band".into();spots.push(off);
    project.extra.get_mut("grainatlas_ui").unwrap()["spots"]=spots.into();
    session.load_project(&project.to_json()).unwrap();let before=session.project_json().unwrap();
    let params=r#"{"planner_version":3,"template":"strip","spots":"placed","um_per_mm":3,"printed":"fixed"}"#;
    print_work::take();
    let lazy:serde_json::Value=serde_json::from_str(&session.print_sheets_lazy(params,&grains,"{}","",0,&grainatlas_core::Ctl::NONE).unwrap()).unwrap();
    let work=print_work::take();assert_eq!(work.label_pages,0);assert_eq!(work.frame_pages,1);
    assert_eq!(lazy["stats"]["placed_spots_left_off"],1);
    assert_eq!(lazy["plan"]["item_context"]["spots_left_off"],serde_json::json!([uuid::Uuid::from_u128(9999)]));
    let id=lazy["job_id"].as_u64().unwrap() as usize;
    session.print_task(id,"screen",0).unwrap();
    let mut reports=Vec::new();
    for page in 0..lazy["pages"].as_array().unwrap().len() {
        print_work::take();
        let notice:serde_json::Value=serde_json::from_slice(&session.print_task(id,"notices",page).unwrap()).unwrap();
        let work=print_work::take();
        // Label solving needs one measured decoration layer, but no band frame,
        // crop, image encoding or any other page's placement.
        assert_eq!((work.frame_pages,work.crops,work.images_encoded),(0,0,0),"{work:?}");
        assert!(work.item_pages<=1 && work.label_pages<=1,"{work:?}");
        if !notice["spot_page"].is_null(){reports.push(notice["spot_page"]["report"].clone());}
    }
    let full:serde_json::Value=serde_json::from_str(&session.print_sheets(params,&grains,"{}").unwrap()).unwrap();
    assert_eq!(serde_json::json!(reports),full["registration"]["spot_labels"]);
    for page in 0..lazy["pages"].as_array().unwrap().len(){session.print_task(id,"quality",page).unwrap();}
    assert_eq!(session.print_task(id,"full",0).unwrap(),serde_json::to_vec(&full).unwrap());
    assert_eq!(before,session.project_json().unwrap());
}

#[test]
fn frame_resolution_warning_matches_full_native_crop_without_pixels() {
    let (session,project)=support::print_edit();
    let grains=project.extra["grainatlas_ui"]["grains"].to_string();
    for scale in [0.3,3.0,80.0] {
        let params=serde_json::json!({"planner_version":3,"template":"strip","um_per_mm":scale}).to_string();
        let full:serde_json::Value=serde_json::from_str(&session.print_sheets(&params,&grains,"{}").unwrap()).unwrap();
        let frames:serde_json::Value=serde_json::from_str(&session.print_sheets_lazy(&params,&grains,"{}","",0,&grainatlas_core::Ctl::NONE).unwrap()).unwrap();
        assert_eq!(full["stats"]["resolution"],frames["stats"]["resolution"],"{scale}");
        assert_eq!(full["registration"]["resolution"],frames["registration"]["resolution"],"{scale}");
    }
}

#[test]
fn background_strip_notices_match_complete_export_without_preparing_a_pdf() {
    let (session,project)=support::print_edit();let before=session.project_json().unwrap();
    let grains=project.extra["grainatlas_ui"]["grains"].to_string();
    let params=r#"{"planner_version":3,"template":"strip","um_per_mm":3,"printed":"fixed","enhance":{"strip":true}}"#;
    let lazy:serde_json::Value=serde_json::from_str(&session.print_sheets_lazy(params,&grains,"{}","",0,&grainatlas_core::Ctl::NONE).unwrap()).unwrap();
    let id=lazy["job_id"].as_u64().unwrap() as usize;
    let mut stripped=0;let mut refused=0;
    for band in 0..lazy["stats"]["bands"].as_u64().unwrap() as usize {
        let status:String=serde_json::from_slice(&session.print_task(id,"strip_notice",band).unwrap()).unwrap();
        stripped+=usize::from(status=="stripped");refused+=usize::from(status.starts_with("kept:"));
    }
    let full:serde_json::Value=serde_json::from_str(&session.print_sheets(params,&grains,"{}").unwrap()).unwrap();
    assert_eq!(full["stats"]["stripped"],serde_json::json!(stripped));assert_eq!(full["stats"]["strip_refused"].as_u64().unwrap_or_default(),refused as u64);
    assert_eq!(before,session.project_json().unwrap());
}
