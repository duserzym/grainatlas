//! Six invented samples; generated files belong under target/, never fixtures.
use grainatlas_core::project::session::Session;
#[path = "support/print_mount.rs"]
mod print_mount;
use serde_json::{Value, json};
use std::time::Instant;
fn main() {
    let out = std::env::args()
        .nth(1)
        .unwrap_or("target/print-perf/native".into());
    std::fs::create_dir_all(&out).unwrap();
    let (mut project, sizes) = if std::env::var_os("PRINT_PERF_HARD").is_some() { print_mount::mount_with_detail(true) } else { print_mount::mount() };
    let grains = project.extra["grainatlas_ui"]["grains"].clone();
    let tones = project.extra["grainatlas_ui"]["tone"].clone();
    let params=json!({"planner_version":3,"template":"strip","landscape":true,"orientation":"landscape","grain_labels":false,"spots":"placed","printed":"fixed","print_items":project.print_items}).to_string();
    let grains = serde_json::to_string(&grains).unwrap();
    let tone = serde_json::to_string(&tones).unwrap();
    let mut session = Session::new("Invented");
    let start = Instant::now();
    session.load_project(&project.to_json()).unwrap();
    let load = start.elapsed().as_secs_f64() * 1000.0;
    let start = Instant::now();
    for (a, (w, h)) in sizes.iter().copied().enumerate() {
        let pixels: Vec<_> = (0..w * h)
            .map(|i| (32 + ((i % w / 17 + i / w / 13) % 180)) as u8)
            .collect();
        std::fs::write(format!("{out}/a{a}.raw"), &pixels).unwrap();
        let mosaic: Value = serde_json::from_str(
            &session
                .load_bundle_area(&format!("a{a}"), w, h, pixels)
                .unwrap(),
        )
        .unwrap();
        project.areas[a].mosaic = Some(serde_json::from_value(mosaic).unwrap());
    }
    let images = start.elapsed().as_secs_f64() * 1000.0;
    session.load_project(&project.to_json()).unwrap();
    let styled = Instant::now();
    for a in 0..6 {
        let id = format!("a{a}");
        session
            .set_grains(
                &id,
                &project.extra["grainatlas_ui"]["grains"][&id].to_string(),
            )
            .unwrap();
        session
            .retone(
                &id,
                &project.extra["grainatlas_ui"]["tone"][&id].to_string(),
            )
            .unwrap();
    }
    let style_ms = styled.elapsed().as_secs_f64() * 1000.0;
    std::fs::write(format!("{out}/input.json"),json!({"project":project,"params":serde_json::from_str::<Value>(&params).unwrap(),"sizes":sizes}).to_string()).unwrap();
    if std::env::var_os("PRINT_PERF_INPUT_ONLY").is_some() {return;}
    if std::env::var_os("PRINT_PERF_ATLAS").is_some() {
        for (path, bytes) in session.atlas_files(&project.to_json(), "").unwrap() {
            let path = std::path::Path::new(&out).join("atlas").join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, bytes).unwrap();
        }
    }
    let start = Instant::now();
    let preview = session
        .print_sheets_open(&params, &grains, &tone, "")
        .unwrap();
    let preview_ms = start.elapsed().as_secs_f64() * 1000.0;
    let value: Value = serde_json::from_str(&preview).unwrap();
    let id = value["job_id"].as_u64().unwrap() as usize;
    let start = Instant::now();
    let screen = session.print_task(id, "screen", 0).unwrap();
    let screen_ms = start.elapsed().as_secs_f64()*1000.0;
    let start = Instant::now();
    for page in 0..value["pages"].as_array().unwrap().len() {
        session.print_task(id, "quality", page).unwrap();
    }
    let quality_ms = start.elapsed().as_secs_f64() * 1000.0;
    std::fs::write(
        format!("{out}/full.json"),
        session.print_task(id, "full", 0).unwrap(),
    )
    .unwrap();
    let start = Instant::now();
    session.print_task(id, "pdf_begin", 0).unwrap();
    for action in ["pdf_prepare", "pdf_page"] {
        for page in 0..value["pages"].as_array().unwrap().len() {
            session.print_task(id, action, page).unwrap();
        }
    }
    std::fs::write(
        format!("{out}/full.pdf"),
        session.print_task(id, "pdf_finish", 0).unwrap(),
    )
    .unwrap();
    println!(
        "{}",
        json!({"load_project_ms":load,"images_load_ms":images,"image_style_clahe_ms":style_ms,"preview_ms":preview_ms,"quality_ms":quality_ms,"pdf_ms":start.elapsed().as_secs_f64()*1000.0,"pages":value["pages"].as_array().unwrap().len(),"preview_bytes":preview.len(),"screen_ms":screen_ms,"screen_bytes":screen.len()})
    );
    println!("work: {:?}", grainatlas_core::layout::print_work::take());
}
