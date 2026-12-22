//! Public CLI contract; all records and pixels are invented.
#[allow(dead_code)]
#[path = "../../grainatlas-core/examples/support/mod.rs"]
mod support;
use serde_json::{Value, json};
use std::process::Command;
#[test]
fn params_select_templates_store_items_and_default_to_placed_canvas_spots() {
    let temp = tempfile::tempdir().unwrap();
    let folder = temp.path().join("mount.grainatlas");
    std::fs::create_dir_all(folder.join("mosaic/a/0")).unwrap();
    let (_, mut project, px) = support::synthetic();
    let mosaic = grainatlas_core::mosaic::pyramid::MosaicJson {
        w: support::W,
        h: support::H,
        um_per_px: 1.0,
        origin_um: [0.0, 0.0],
        tile_size: 512,
        format: "png".into(),
        levels: vec![],
        sha256: grainatlas_core::util::sha256_hex(&px),
    };
    project.areas[0].mosaic = Some(mosaic.clone());
    let before = project.to_json();
    std::fs::write(folder.join("project.json"), &before).unwrap();
    std::fs::write(
        folder.join("mosaic/a/mosaic.json"),
        serde_json::to_vec(&mosaic).unwrap(),
    )
    .unwrap();
    std::fs::write(
        folder.join("mosaic/a/0/0_0.png"),
        grainatlas_core::image::encode_png_gray(support::W, support::H, &px),
    )
    .unwrap();
    for template in ["strip", "header", "side", "corner", "bottom"] {
        let params = temp.path().join("params.json");
        let mut value = json!({"um_per_mm":8.0,"template":template,"print_items":{"version":1,"template":template,"all":{"title":{"runs":[{"field":"title"},{"text":" Sheet "},{"field":"sheet"},{"text":" / "},{"field":"sheets"}] }},"added":[{"id":"note","kind":"text","scope":"all","x":30,"y":60,"w":40,"h":10,"runs":[{"text":"CLI page item"}]}]}});
        // The missing template on the first request selects strip.
        if template == "strip" {
            value.as_object_mut().unwrap().remove("template");
        }
        std::fs::write(&params, serde_json::to_vec(&value).unwrap()).unwrap();
        let out = temp.path().join(template);
        let result = Command::new(env!("CARGO_BIN_EXE_grainatlas"))
            .arg("sheets")
            .arg(&folder)
            .args(["--out"])
            .arg(&out)
            .args(["--svg", "--params"])
            .arg(&params)
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        let files: Vec<_> = std::fs::read_dir(&out)
            .unwrap()
            .map(|f| f.unwrap().path())
            .collect();
        let stats: Value = serde_json::from_slice(
            &std::fs::read(
                files
                    .iter()
                    .find(|f| f.to_string_lossy().ends_with("stats.json"))
                    .unwrap(),
            )
            .unwrap(),
        )
        .unwrap();
        assert!(!stats["spot_labels"].as_array().unwrap().is_empty());
        let svg = std::fs::read_to_string(
            files
                .iter()
                .find(|f| f.extension().is_some_and(|s| s == "svg"))
                .unwrap(),
        )
        .unwrap();
        assert!(svg.contains("data-page-items="));
        assert!(svg.contains("data-page-item=\"note\""));
        assert!(svg.contains("data-spot-marker="));
        assert_eq!(
            std::fs::read_to_string(folder.join("project.json")).unwrap(),
            before
        );
    }
}
