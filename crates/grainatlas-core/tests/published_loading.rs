#[path = "../examples/support/mod.rs"]
mod support;
use grainatlas_core::{project::session::Session, util::sha256_hex};
use std::time::Instant;

#[test]
#[ignore = "manual generated 162 MP loading measurement"]
fn published_loading_scale() {
    let (_, mut project, _) = support::synthetic();
    let template = project.areas[0].clone();
    project.areas = (0..6)
        .map(|i| {
            let mut a = template.clone();
            a.id = format!("area-{i}");
            a.mosaic = None;
            a
        })
        .collect();
    let mut session = Session::new("invented");
    session.load_project(&project.to_json()).unwrap();
    let start = Instant::now();
    let mut heavy_peak = 0;
    for area in &project.areas {
        let pixels: Vec<u8> = (0..13_500 * 2_000)
            .map(|i| ((i % 13_500 + i / 13_500) % 256) as u8)
            .collect();
        let hash = sha256_hex(&pixels);
        let step = Instant::now();
        session
            .load_bundle_area(&area.id, 13_500, 2_000, pixels)
            .unwrap();
        let out = &session.outputs[&area.id];
        assert_eq!(out.mosaic_json.sha256, hash);
        assert_eq!(out.histogram.iter().sum::<u32>(), 27_000_000);
        heavy_peak = heavy_peak.max(out.linear.px.len() * 4 + out.coverage.len() * 4);
        println!(
            "{} load_ms={:.2}",
            area.id,
            step.elapsed().as_secs_f64() * 1000.0
        );
    }
    assert_eq!(
        heavy_peak, 0,
        "database load must not allocate unused f32 buffers"
    );
    let params = serde_json::to_string(&project.areas[0].params).unwrap();
    let preview = Instant::now();
    let mut preview_hash = String::new();
    for _ in 0..10 {
        preview_hash = sha256_hex(&session.preview("area-0", &params, 4).unwrap());
    }
    println!(
        "preview10_ms={:.2} preview_samples={} preview_sha256={preview_hash}",
        preview.elapsed().as_secs_f64() * 1000.0,
        session.bundle_preview_samples
    );
    println!(
        "mount_ms={:.2} heavy_peak_bytes={heavy_peak} resident_bytes={}",
        start.elapsed().as_secs_f64() * 1000.0,
        session.memory_report().total
    );
}

#[test]
fn published_bytes_pyramid_histogram_tone_and_auto_are_identical_without_load_heavy_work() {
    use grainatlas_core::{
        image::Gray,
        mosaic::pyramid::Pyramid,
        photometric::{ToneParams, tone},
        project::pipeline,
    };
    use std::sync::Arc;
    let (_, project, _) = support::synthetic();
    let record = &project.areas[0];
    let (w, h) = (1031, 137);
    let pixels: Vec<u8> = (0..w * h)
        .map(|i| ((i * 131 + i / w) % 256) as u8)
        .collect();
    let source = Arc::new(pixels.clone());
    let linear = Gray {
        w,
        h,
        px: pixels.iter().map(|&v| v as f32 / 255.0).collect(),
    };
    let coverage = vec![1.0; pixels.len()];
    let pyramid = Pyramid::build_shared(w, h, source.clone());
    let output = pipeline::bundle_output_light(record, w, h, source.clone());
    assert!(output.linear.px.is_empty());
    assert!(output.coverage.is_empty());
    assert!(Arc::ptr_eq(&output.base, &output.pyramid.levels[0].1));
    assert!(Arc::ptr_eq(&source, &output.base));
    assert_eq!(
        output.histogram,
        pipeline::base_histogram(&pixels, &coverage)
    );
    for ((info, bytes), (old_info, old_bytes)) in output.pyramid.levels.iter().zip(&pyramid.levels)
    {
        assert_eq!(info, old_info);
        assert_eq!(bytes, old_bytes);
    }
    let mut session = Session::new("invented");
    session.load_project(&project.to_json()).unwrap();
    let before = session.project_json().unwrap();
    let mosaic = session.load_bundle_area("a", w, h, pixels.clone()).unwrap();
    assert_eq!(mosaic, serde_json::to_string(&output.mosaic_json).unwrap());
    assert_eq!(session.rebuild_heavy_calls, 0);
    assert!(
        session.outputs["a"].linear.px.is_empty(),
        "Session database loading must select the byte-only constructor"
    );
    assert!(session.outputs["a"].coverage.is_empty());
    let mut tones = vec![ToneParams::neutral()];
    let mut global = ToneParams::neutral();
    global.gamma = 1.6;
    global.low_pct = 12.0;
    tones.push(global.clone());
    global.clahe = true;
    tones.push(global);
    for params in &tones {
        let expected = if *params == ToneParams::neutral() {
            pixels.clone()
        } else {
            pipeline::tone_base_with_hist(&linear, &coverage, params, &[], record.um_per_px(), None)
        };
        session
            .retone("a", &serde_json::to_string(params).unwrap())
            .unwrap();
        assert_eq!(&*session.outputs["a"].base, &expected);
        let mut p = record.params.clone();
        p.tone = params.clone();
        let auto: grainatlas_core::project::AreaParams = serde_json::from_str(
            &session
                .auto_params("a", &serde_json::to_string(&p).unwrap())
                .unwrap(),
        )
        .unwrap();
        assert_eq!(
            auto.tone,
            tone::auto(&linear, Some(&coverage), record.um_per_px(), params)
        );
    }
    assert_eq!(
        session.project_json().unwrap(),
        before,
        "loading and tone do not rewrite raw records"
    );
}

#[test]
fn bundle_previews_cache_exact_unrounded_averages_with_a_source_work_budget() {
    use grainatlas_core::{image::Gray, photometric::ToneParams, project::pipeline};
    let (mut session, project, _) = support::synthetic();
    let (source_w, source_h) = (67usize, 35usize);
    let pixels: Vec<u8> = (0..source_w * source_h)
        .map(|i| ((i * 73 + i / source_w) % 256) as u8)
        .collect();
    session
        .load_bundle_area("a", source_w, source_h, pixels.clone())
        .unwrap();
    let record = &project.areas[0];
    for level in [1, 3, 1] {
        let k = 1usize << level;
        let (w, h) = (source_w.div_ceil(k), source_h.div_ceil(k));
        let mut values = Vec::new();
        for y in 0..h {
            for x in 0..w {
                let mut sum = 0u64;
                let mut count = 0;
                for yy in y * k..((y + 1) * k).min(source_h) {
                    for xx in x * k..((x + 1) * k).min(source_w) {
                        sum += pixels[yy * source_w + xx] as u64;
                        count += 1;
                    }
                }
                values.push(sum as f32 / count as f32 / 255.0);
            }
        }
        let linear = Gray { w, h, px: values };
        let before = session.bundle_preview_samples;
        for clahe in [false, true, false] {
            let mut params = record.params.clone();
            params.tone = ToneParams::neutral();
            if clahe {
                params.tone.gamma = 1.3;
                params.tone.clahe = true;
            }
            let mut tone = params.tone.clone();
            tone.clahe_tile = (tone.clahe_tile / k).max(8);
            let expected = if params.tone == ToneParams::neutral() {
                linear.to_u8()
            } else {
                pipeline::tone_base_with_hist(
                    &linear,
                    &vec![1.0; w * h],
                    &tone,
                    &[],
                    record.um_per_px() * k as f64,
                    None,
                )
            };
            let preview = session
                .preview("a", &serde_json::to_string(&params).unwrap(), level)
                .unwrap();
            assert_eq!(&preview[8..], &expected);
        }
        assert_eq!(
            session.bundle_preview_samples - before,
            pixels.len(),
            "slider changes may scan the full source only once per level"
        );
        assert_eq!(session.rebuild_heavy_calls, 0);
    }
    session.evict_to(0);
    let before = session.bundle_preview_samples;
    session
        .preview("a", &serde_json::to_string(&record.params).unwrap(), 1)
        .unwrap();
    assert_eq!(session.bundle_preview_samples - before, pixels.len());
}
