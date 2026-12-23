//! Isolated invented-mount native export timing. No project writes.
use grainatlas_core::project::session::Session;
use serde_json::{Value, json};
use std::time::Instant;
fn main() {
    let input = std::env::args().nth(1).expect("invented input.json");
    let output = std::env::args().nth(2).map(std::path::PathBuf::from);
    let value: Value = serde_json::from_slice(&std::fs::read(input).unwrap()).unwrap();
    let mut s = Session::new("Invented engine perf");
    let project = value["project"].to_string();
    s.load_project(&project).unwrap();
    for (a, size) in value["sizes"].as_array().unwrap().iter().enumerate() {
        let (w, h) = (
            size[0].as_u64().unwrap() as usize,
            size[1].as_u64().unwrap() as usize,
        );
        let pixels = (0..w * h)
            .map(|i| (32 + (i % w / 17 + i / w / 13) % 180) as u8)
            .collect();
        s.load_bundle_area(&format!("a{a}"), w, h, pixels).unwrap();
    }
    s.load_project(&project).unwrap();
    let grains = value["project"]["grainatlas_ui"]["grains"].to_string();
    let tones = value["project"]["grainatlas_ui"]["tone"].to_string();
    let start = Instant::now();
    let opened: Value = serde_json::from_str(
        &s.print_sheets_open(&value["params"].to_string(), &grains, &tones, "")
            .unwrap(),
    )
    .unwrap();
    let open_ms = start.elapsed().as_secs_f64() * 1000.;
    let job = opened["job_id"].as_u64().unwrap() as usize;
    let pages = opened["pages"].as_array().unwrap().len();
    let start = Instant::now();
    for page in 0..pages {
        s.print_task(job, "quality", page).unwrap();
    }
    let quality_ms = start.elapsed().as_secs_f64() * 1000.;
    if let Some(output) = &output {
        std::fs::create_dir_all(output).unwrap();
        std::fs::write(
            output.join("full.json"),
            s.print_task(job, "full", 0).unwrap(),
        )
        .unwrap();
    }
    let start = Instant::now();
    s.print_task(job, "pdf_begin", 0).unwrap();
    let prepare_start = Instant::now();
    for page in 0..pages {
        s.print_task(job, "pdf_prepare", page).unwrap();
    }
    let prepare_ms = prepare_start.elapsed().as_secs_f64() * 1000.;
    let write_start = Instant::now();
    for page in 0..pages {
        s.print_task(job, "pdf_page", page).unwrap();
    }
    let write_ms = write_start.elapsed().as_secs_f64() * 1000.;
    let pdf = s.print_task(job, "pdf_finish", 0).unwrap();
    if let Some(output) = &output {
        std::fs::write(output.join("full.pdf"), &pdf).unwrap();
    }
    #[cfg(feature = "parallel")]
    let actual_threads = rayon::current_num_threads();
    #[cfg(not(feature = "parallel"))]
    let actual_threads = 1usize;
    println!(
        "{}",
        json!({"actual_threads":actual_threads,"threads":std::env::var("RAYON_NUM_THREADS").unwrap_or("all".into()),"pages":pages,"open_ms":open_ms,"quality_ms":quality_ms,"pdf_ms":start.elapsed().as_secs_f64()*1000.,"pdf_bytes":pdf.len(),"pdf_prepare_ms":prepare_ms,"pdf_write_ms":write_ms,"pdf_sha256":grainatlas_core::util::sha256_hex(&pdf)})
    );
}
