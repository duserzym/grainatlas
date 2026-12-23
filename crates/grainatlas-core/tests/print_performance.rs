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
            &session
                .print_sheets_open(&params, &grains, "{}", "")
                .unwrap(),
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
            if seed%7==0 && !edits.is_empty() {redo.push(edits.pop().unwrap());}
            else if seed%11==0 && !redo.is_empty(){edits.push(redo.pop().unwrap());}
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
