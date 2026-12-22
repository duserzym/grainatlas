//! Synthetic contract fixture and pre-change golden capture. No source data.
#[allow(dead_code)]
mod support;
use grainatlas_core::layout::sheets::{SheetParams, SheetPlan};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
fn main() {
    let out = std::env::args().nth(1).expect("output JSON");
    assert!(
        std::env::args().any(|a| a == "--templates" || a == "--legacy-pdf")
            || !std::path::Path::new(&out).exists(),
        "refuse to overwrite golden captures"
    );
    let (mut session, mut project) = support::print_edit();
    if std::env::args().any(|a| a == "--legacy-pdf") {
        let out = std::path::Path::new(&out);
        std::fs::create_dir_all(out).unwrap();
        let captured: Value =
            serde_json::from_str(&std::fs::read_to_string(".refs/LEGACY-GOLDENS.json").unwrap())
                .unwrap();
        std::fs::write(out.join("source-project.json"), project.to_json()).unwrap();
        for (name, fixture) in captured["fixtures"].as_object().unwrap() {
            let response: Value = serde_json::from_str(
                &session
                    .print_plan_render(
                        &fixture["plan"].to_string(),
                        "",
                        &project.extra["grainatlas_ui"]["grains"].to_string(),
                        "{}",
                    )
                    .unwrap(),
            )
            .unwrap();
            let pages: Vec<String> = serde_json::from_value(response["pages"].clone()).unwrap();
            std::fs::write(
                out.join(format!("{name}.json")),
                serde_json::to_vec(&pages).unwrap(),
            )
            .unwrap();
            std::fs::write(
                out.join(format!("{name}.pdf")),
                grainatlas_core::layout::pdf::pdf_from_svgs(&pages).unwrap(),
            )
            .unwrap();
        }
        return;
    }
    let grains = project.extra["grainatlas_ui"]["grains"].to_string();
    let mut fixtures = serde_json::Map::new();
    if std::env::args().any(|a| a == "--templates") {
        let gs: std::collections::BTreeMap<String, Vec<grainatlas_core::segment::Grain>> =
            serde_json::from_str(&grains).unwrap();
        let (area, gs) = gs.iter().next().unwrap();
        let spots: Vec<_> = gs
            .iter()
            .take(4)
            .enumerate()
            .map(|(i, g)| {
                let mut spot = grainatlas_core::spots::new_spot(
                    area,
                    "Sample 1",
                    gs,
                    &[],
                    &Default::default(),
                    g.centroid_um[0],
                    g.centroid_um[1],
                    25.0,
                    "",
                );
                spot.id = uuid::Uuid::from_u128(0x90000000 + i as u128);
                spot.name = format!("S{}", i + 1);
                spot
            })
            .collect();
        project.extra.get_mut("grainatlas_ui").unwrap()["spots"] =
            serde_json::to_value(spots).unwrap();
        session.load_project(&project.to_json()).unwrap();
        for template in ["strip", "header", "side", "corner", "bottom"] {
            let mut p = serde_json::to_value(SheetParams::default()).unwrap();
            p["template"] = template.into();
            p["grain_labels"] = false.into();
            let response: Value =
                serde_json::from_str(&session.print_sheets(&p.to_string(), &grains, "{}").unwrap())
                    .unwrap();
            if let Some(dir) = std::env::var_os("PAGE_ITEMS_PREVIEW") {
                let dir = std::path::Path::new(&dir);
                std::fs::create_dir_all(dir).unwrap();
                let pages: Vec<String> = serde_json::from_value(response["pages"].clone()).unwrap();
                std::fs::write(dir.join(format!("{template}.svg")), &pages[0]).unwrap();
                std::fs::write(
                    dir.join(format!("{template}.pdf")),
                    grainatlas_core::layout::pdf::pdf_from_svgs(&pages).unwrap(),
                )
                .unwrap();
            }
            fixtures.insert(template.into(), response);
        }
        std::fs::write(
            out,
            serde_json::to_string_pretty(&json!({"synthetic":true,"templates":fixtures})).unwrap(),
        )
        .unwrap();
        return;
    }

    for version in [0, 2, 3] {
        for header in ["none", "compact", "full"] {
            let p = SheetParams {
                planner_version: version,
                header: header.into(),
                printed: "2026-01-01".into(),
                ..Default::default()
            };
            let result = session
                .print_sheets(&serde_json::to_string(&p).unwrap(), &grains, "{}")
                .unwrap();
            let v: Value = serde_json::from_str(&result).unwrap();
            let plan: SheetPlan = serde_json::from_value(v["plan"].clone()).unwrap();
            let hashes: Vec<_> = v["pages"]
                .as_array()
                .unwrap()
                .iter()
                .map(|s| format!("{:x}", Sha256::digest(s.as_str().unwrap().as_bytes())))
                .collect();
            fixtures.insert(
                format!("v{version}-{header}"),
                json!({"sha256_svg":hashes,"plan":plan}),
            );
        }
    }
    std::fs::write(
        out,
        serde_json::to_string_pretty(&json!({"synthetic":true,"fixtures":fixtures})).unwrap(),
    )
    .unwrap();
}
