//! Invented dense print mount. Geometry only; no stored image fixture.
use grainatlas_core::{
    project::Project,
    readers::{AreaMeta, PackageInfo},
};
use serde_json::json;
use std::collections::BTreeMap;
pub fn mount() -> (Project, Vec<(usize, usize)>) {
    mount_with_detail(false)
}

/// Uneven, touching, densely sampled outlines and clustered spots. Invented only.
pub fn mount_with_detail(hard: bool) -> (Project, Vec<(usize, usize)>) {
    let counts: [usize; 6] = if hard {[364,364,364,364,364,363]} else {[367,367,367,367,366,366]};
    let sizes = [
        (4000, 1100),
        (5900, 1280),
        (7800, 1460),
        (9700, 1640),
        (11600, 1820),
        (13500, 2000),
    ];
    let mut info = PackageInfo {
        reader: "synthetic".into(),
        kind: "package".into(),
        name: "Invented print mount".into(),
        areas: vec![],
        meta: Default::default(),
        navigation: None,
    };
    for a in 0..6 {
        info.areas.push(AreaMeta {
            id: format!("a{a}"),
            name: format!("Sample {}", a + 1),
            grid: None,
            pixel_size_nm: 1240.0 + 82.0 * a as f64,
            field_um: None,
            pitch_um: None,
            stage_sign: [1.0, 1.0],
            tiles: vec![],
            meta: Default::default(),
        });
    }
    let mut project = Project::new(&info, "", "2026-01-01T00:00:00Z");
    project.uuid = "10000000-0000-4000-8000-000000000001".parse().unwrap();
    project.print_items = Some(json!({"version":1,"template":"strip"}));
    let mut grains = BTreeMap::new();
    let mut spots = vec![];
    let mut tones = BTreeMap::new();
    for a in 0..6 {
        let rec = &mut project.areas[a];
        rec.uuid = uuid::Uuid::from_u128(0x30000000000040008000000000000000 + a as u128);
        rec.sample = format!("Sample {}", a + 1);
        rec.params.tone.clahe = true;
        rec.params.tone.grain_norm.enabled = true;
        let u = rec.um_per_px();
        let (w, h) = sizes[a];
        let cols = counts[a].div_ceil(6usize);
        let mut gs = vec![];
        for n in 0..counts[a] {
            let x = 100.0 + (n % cols) as f64 * (w as f64 * u - 200.0) / (cols - 1) as f64;
            let y = 110.0 + (n / cols) as f64 * (h as f64 * u - 220.0) / 5.0;
            let r = if hard { match n % 31 { 0 => 90.0, 1..=6 => 60.0, _ => 28.0 + (n % 29) as f64 } } else { 40.0 + (n % 11) as f64 };
            let vertices = if hard { 256 + n % 3 * 64 } else { 32 };
            let id =
                uuid::Uuid::from_u128(0x40000000000040008000000000000000 + (a * 500 + n) as u128);
            let polygon: Vec<_> = (0..vertices)
                .map(|v| {
                    let angle = v as f64 * std::f64::consts::TAU / vertices as f64;
                    let radius = if hard {r * (0.88 + 0.06 * (angle*7.0).cos() + 0.06 * (angle*13.0).cos())} else {r};
                    [x + radius * angle.cos(), y + radius * angle.sin()]
                })
                .collect();
            gs.push(json!({"id":id,"number":n+1,"label":format!("G{}",n+1),"sample":rec.sample,"polygon_um":polygon,"bbox_um":[x-r,y-r,x+r,y+r],"centroid_um":[x,y],"area_um2":std::f64::consts::PI*r*r,"eq_diameter_um":r*2.0,"major_um":r*2.0,"minor_um":r*2.0,"orientation_deg":0,"mean_intensity":0.6,"manual":true,"scale_bar_um":20}));
            if spots.len() < (a + 1) * (if hard {341} else {340}) / 6 && (if hard && a % 2 == 1 {n % cols < 10} else {n % 6 == 0}) {
                spots.push(json!({"id":uuid::Uuid::from_u128(0x50000000000040008000000000000000+spots.len() as u128),"area_id":rec.id,"name":format!("Sample {} spot {}",a+1,n+1),"sample":rec.sample,"grain_id":id,"grain_number":n+1,"n":1,"x_um":x,"y_um":y,"diameter_um":25}));
            }
        }
        tones.insert(rec.id.clone(), rec.params.tone.clone());
        grains.insert(rec.id.clone(), gs);
    }
    project.extra.insert(
        "grainatlas_ui".into(),
        json!({"grains":grains,"spots":spots,"tone":tones,"labels":[]}),
    );
    (project, sizes.to_vec())
}
