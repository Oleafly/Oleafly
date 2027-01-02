use oleafly_core::context::filecontents::embedded_bibliographies;
use serde::Deserialize;

#[derive(Deserialize)]
struct Fixture {
    cases: Vec<Case>,
}

#[derive(Deserialize)]
struct Case {
    name: String,
    text: String,
    found: Vec<Found>,
}

#[derive(Debug, Deserialize, PartialEq)]
struct Found {
    name: String,
    body: String,
}

#[test]
fn every_case_matches_the_app() {
    let fixture: Fixture =
        serde_json::from_str(include_str!("fixtures/filecontents.json")).unwrap();
    assert!(fixture.cases.len() >= 20);
    for case in &fixture.cases {
        let found: Vec<Found> = embedded_bibliographies(&case.text)
            .into_iter()
            .map(|bibliography| Found {
                name: bibliography.name,
                body: case.text[bibliography.body].to_string(),
            })
            .collect();
        assert_eq!(found, case.found, "{}", case.name);
    }
}
