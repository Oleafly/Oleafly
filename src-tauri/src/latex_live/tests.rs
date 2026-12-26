use super::*;
use oleafly_latex_live::{PageInfo, PageOverlay, PixelRect};

#[test]
fn only_plain_paths_inside_the_documents_folder_reach_the_engine() {
    assert_eq!(inside("", "main.tex").as_deref(), Some("main.tex"));
    assert_eq!(
        inside("v2/", "v2/parts/a.tex").as_deref(),
        Some("parts/a.tex")
    );
    for path in [
        "main.tex",
        "v2/",
        "v2/../secret.tex",
        "v2/./a.tex",
        "v2//a.tex",
        "v2/C:/a.tex",
        "v2/a\\b.tex",
    ] {
        assert_eq!(inside("v2/", path), None, "{path}");
    }
    assert_eq!(inside("", ENTRY_TEX), None);
}

#[test]
fn the_engines_file_names_become_project_paths() {
    assert_eq!(project_path("v2/", "./a.tex").as_deref(), Some("v2/a.tex"));
    assert_eq!(project_path("", "a.tex").as_deref(), Some("a.tex"));
    assert_eq!(project_path("", ENTRY_TEX), None);
    assert_eq!(project_path("", "../a.tex"), None);
    let absolute = if cfg!(windows) {
        "C:/tex/article.cls"
    } else {
        "/tex/article.cls"
    };
    assert_eq!(project_path("", absolute), None);
}

#[test]
fn the_documents_folder_is_named_from_the_project() {
    let root = Path::new("project");
    assert_eq!(folder_prefix(root, Some(&root.join("a").join("b"))), "a/b/");
    assert_eq!(folder_prefix(root, Some(root)), "");
    assert_eq!(folder_prefix(root, None), "");
}

#[test]
fn problems_leave_out_chatter_and_put_errors_first() {
    let said = |severity, message: &str| Diagnostic {
        severity,
        path: Some("main.tex".into()),
        line: Some(3),
        message: message.into(),
        help: Vec::new(),
        source: None,
    };
    let problems = problems_of(
        "",
        vec![
            said(Severity::Info, "Checking defaults"),
            said(Severity::Warning, "No file _oleafly_entry.aux"),
            said(Severity::Warning, "Reference `a' undefined"),
            said(Severity::Error, "Undefined control sequence"),
            Diagnostic {
                path: Some(REST_TEX.into()),
                ..said(Severity::Error, "Missing $ inserted")
            },
        ],
    );
    let messages: Vec<&str> = problems
        .iter()
        .map(|problem| problem.message.as_str())
        .collect();
    assert_eq!(
        messages,
        ["Undefined control sequence", "Reference `a' undefined"]
    );
}

fn head_of(body: &[u8]) -> (serde_json::Value, &[u8]) {
    let length = u32::from_le_bytes(body[..4].try_into().unwrap()) as usize;
    (
        serde_json::from_slice(&body[4..4 + length]).unwrap(),
        &body[4 + length..],
    )
}

#[test]
fn a_reply_is_a_length_its_json_and_the_pixels_in_order() {
    let raster = |index, region, pixel: [u8; 4]| RasterPage {
        index,
        region,
        data: [
            &1_u32.to_le_bytes()[..],
            &1_u32.to_le_bytes()[..],
            &pixel[..],
        ]
        .concat(),
    };
    let frame = Frame {
        published: true,
        page_count: 2,
        changed: vec![0, 1],
        page_info: vec![PageInfo {
            index: 0,
            size: [612.0, 792.0],
            overlay: PageOverlay::default(),
        }],
        rasters: vec![
            raster(0, None, [1, 2, 3, 4]),
            raster(
                1,
                Some(PixelRect {
                    x: 7,
                    y: 9,
                    width: 1,
                    height: 1,
                }),
                [5, 6, 7, 8],
            ),
        ],
        outcome: Outcome::Spotless,
        aborted: None,
        tail_pending: true,
        messages: Vec::new(),
        tex_ms: 1.5,
        render_ms: 0.5,
        unsupported_pages: 0,
    };
    let body = encode_frame(&frame, Some(false), None).unwrap();
    let (head, pixels) = head_of(&body);
    assert_eq!(head["pageCount"], 2);
    assert_eq!(head["pages"][0]["width"], 612.0);
    assert_eq!(head["rasters"][0]["at"], serde_json::Value::Null);
    assert_eq!(head["rasters"][1]["at"], serde_json::json!([7, 9]));
    assert_eq!(head["rasters"][1]["bytes"], 4);
    assert_eq!(head["rerun"], false);
    assert_eq!(head["problems"], serde_json::Value::Null);
    assert_eq!(pixels, [1, 2, 3, 4, 5, 6, 7, 8]);
}

#[test]
fn a_strange_scale_is_brought_into_range() {
    assert_eq!(usable_scale(f32::NAN), 1.0);
    assert_eq!(usable_scale(1000.0), MAX_SCALE);
    assert_eq!(usable_scale(0.0), MIN_SCALE);
    assert_eq!(usable_scale(1.5), 1.5);
}

#[test]
fn a_session_that_ended_is_reported_as_stopped() {
    let error = open_session("no-such-project", 1).err().unwrap();
    assert_eq!(
        crate::app_error::code(&error).as_deref(),
        Some("live_pages.stopped")
    );
}
