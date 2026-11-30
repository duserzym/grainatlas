//! Small invented tile payloads for the 20,480 px viewer benchmark, never lab data.
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/viewer-perf-tiles");
    std::fs::create_dir_all(&root)?;
    for (w, h) in [
        (256, 256),
        (128, 256),
        (256, 128),
        (128, 128),
        (64, 256),
        (256, 64),
        (64, 64),
        (160, 160),
    ] {
        let pixels: Vec<u8> = (0..w * h)
            .map(|i| (35 + ((i % w / 16 + i / w / 16) % 2) * 150) as u8)
            .collect();
        let bytes = grainatlas_core::atlas::webp::encode_gray(w, h, &pixels, 100)?;
        std::fs::write(root.join(format!("{w}x{h}.webp")), bytes)?;
    }
    Ok(())
}
