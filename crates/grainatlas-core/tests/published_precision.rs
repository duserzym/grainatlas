use grainatlas_core::atlas::canonical;
use serde_json::json;

#[test]
fn published_elements_use_nine_significant_digits_without_erasing_real_edits() {
    // This is the representation boundary shared with the UI semantic diff.
    let mut elements = json!({
        "spots": [{"x_um": 12345.6789123, "diameter_um": 25.0}],
        "grains": [{"area_um2": 1234.56789123,
            "polygon_um": [[12345.6789123, 0.0], [20.0, 0.0], [0.0, 20.0]]}]
    });
    canonical(&mut elements);
    assert_eq!(elements["spots"][0]["x_um"], json!(12345.6789));
    assert_eq!(elements["grains"][0]["area_um2"], json!(1234.56789));
    assert_eq!(elements["grains"][0]["polygon_um"][0][0], json!(12345.6789));
    let original = elements.clone();
    canonical(&mut elements);
    assert_eq!(elements, original, "publication precision is idempotent");
    elements["spots"][0]["x_um"] = json!(12345.6799123);
    elements["grains"][0]["polygon_um"][0][0] = json!(12345.6799123);
    canonical(&mut elements);
    assert_ne!(elements["spots"][0], original["spots"][0]);
    assert_ne!(elements["grains"][0], original["grains"][0]);
}
