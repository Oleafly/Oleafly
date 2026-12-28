use super::*;
use std::io::Write;
use std::sync::atomic::{AtomicUsize, Ordering};

fn spec(text: &str) -> PackageSpec {
    PackageSpec::parse(text).unwrap()
}

fn specs(texts: &[&str]) -> BTreeSet<PackageSpec> {
    texts.iter().map(|text| spec(text)).collect()
}

fn write(path: &Path, text: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

fn archive(files: &[(&str, &str)]) -> Vec<u8> {
    let mut builder = tar::Builder::new(Vec::new());
    for (name, text) in files {
        let mut header = tar::Header::new_gnu();
        header.as_gnu_mut().unwrap().name[..name.len()].copy_from_slice(name.as_bytes());
        header.set_size(text.len() as u64);
        header.set_mode(0o644);
        header.set_cksum();
        builder.append(&header, text.as_bytes()).unwrap();
    }
    let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    encoder.write_all(&builder.into_inner().unwrap()).unwrap();
    encoder.finish().unwrap()
}

/// A registry with two packages: `outer` imports `inner` and both draw a word.
struct Registry {
    url: String,
    requests: Arc<AtomicUsize>,
}

fn package(name: &str, version: &str, body: &str) -> Vec<u8> {
    let manifest = format!(
        "[package]\nname = \"{name}\"\nversion = \"{version}\"\nentrypoint = \"src/lib.typ\"\n"
    );
    archive(&[
        ("./LICENSE", "MIT"),
        ("src/lib.typ", "#import \"parts/body.typ\": *\n"),
        ("src/parts/body.typ", body),
        ("typst.toml", &manifest),
    ])
}

fn registry() -> Registry {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let requests = Arc::new(AtomicUsize::new(0));
    let seen = requests.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let mut request = [0_u8; 2048];
            let length = stream.read(&mut request).unwrap_or(0);
            seen.fetch_add(1, Ordering::SeqCst);
            let request = String::from_utf8_lossy(&request[..length]).into_owned();
            let body = match request.split(' ').nth(1) {
                Some("/preview/zz-outer-1.0.0.tar.gz") => package(
                    "zz-outer",
                    "1.0.0",
                    "#import \"@preview/zz-inner:2.0.0\": word\n#let outer = word\n",
                ),
                Some("/preview/zz-inner-2.0.0.tar.gz") => {
                    package("zz-inner", "2.0.0", "#let word = [Inner]\n")
                }
                _ => Vec::new(),
            };
            let status = if body.is_empty() {
                "404 Not Found"
            } else {
                "200 OK"
            };
            let head = format!(
                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(&body);
        }
    });
    Registry { url, requests }
}

struct Fixture {
    installer: Installer,
    main: PathBuf,
    root: PathBuf,
    registry: Registry,
    _dir: tempfile::TempDir,
}

fn fixture(main: &str) -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("project");
    write(&root.join("main.typ"), main);
    let registry = registry();
    Fixture {
        installer: Installer {
            registry: registry.url.clone(),
            dirs: TypstPackageDirs::app(&dir.path().join("data")),
            memory: Arc::default(),
        },
        main: root.join("main.typ"),
        root,
        registry,
        _dir: dir,
    }
}

impl Fixture {
    async fn fetch(&self) -> Vec<String> {
        let fetched = Mutex::new(Vec::new());
        self.installer
            .fetch_missing(&self.main, &self.root, &|spec| {
                lock(&fetched).push(spec.to_string())
            })
            .await;
        fetched.into_inner().unwrap()
    }

    fn folder(&self, text: &str) -> PathBuf {
        self.installer.folder(&spec(text))
    }

    fn missing(&self) -> BTreeSet<PackageSpec> {
        self.installer.missing(&self.main, &self.root, &read_disk)
    }
}

const OUTER: &str = "@preview/zz-outer:1.0.0";
const INNER: &str = "@preview/zz-inner:2.0.0";
const IMPORTS_OUTER: &str = "#import \"@preview/zz-outer:1.0.0\": outer\n#outer\n";

fn not_found(directory: &Path) -> String {
    format!(
        "error: file not found (searched at {}{}typst.toml)\n  ┌─ main.typ:1:8\n",
        directory.display(),
        std::path::MAIN_SEPARATOR
    )
}

#[test]
fn imports_are_followed_through_the_files_of_the_project_only() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("paper");
    write(
        &root.join("main.typ"),
        "#import \"@preview/one:0.1.0\": a\n// #import \"@preview/commented:0.1.0\"\n#include \"parts/a.typ\"\n#include \"/shared/b.typ\"\n#include \"../outside.typ\"\n",
    );
    write(
        &root.join("parts/a.typ"),
        "#import \"@preview/two:0.1.0\"\n#include \"../main.typ\"\n",
    );
    write(
        &root.join("shared/b.typ"),
        "#import \"@local/mine:1.0.0\"\n",
    );
    write(
        &root.join("unused.typ"),
        "#import \"@preview/unused:0.1.0\"\n",
    );
    write(
        &dir.path().join("outside.typ"),
        "#import \"@preview/outside:0.1.0\"\n",
    );
    assert_eq!(
        imports(&root.join("main.typ"), &root, &read_disk),
        specs(&[
            "@preview/one:0.1.0",
            "@preview/two:0.1.0",
            "@local/mine:1.0.0"
        ])
    );
}

#[test]
fn unsaved_text_counts_instead_of_the_file() {
    let fixture = fixture("= Nothing imported\n");
    let main = fixture.main.clone();
    let unsaved = move |path: &Path| (path == main).then(|| IMPORTS_OUTER.to_owned());
    let missing = fixture
        .installer
        .missing(&fixture.main, &fixture.root, &unsaved);
    assert_eq!(missing, specs(&[OUTER]));
    assert!(fixture.missing().is_empty());
}

#[tokio::test]
async fn packages_and_what_they_import_arrive_whole() {
    let fixture = fixture(IMPORTS_OUTER);
    assert_eq!(fixture.fetch().await, [OUTER, INNER]);
    assert!(fixture.missing().is_empty());
    for (package, body) in [(OUTER, "#let outer = word"), (INNER, "#let word")] {
        let folder = fixture.folder(package);
        let text = std::fs::read_to_string(folder.join("src/parts/body.typ")).unwrap();
        assert!(text.contains(body), "{text}");
        assert!(folder.join("LICENSE").is_file());
        let beside = std::fs::read_dir(folder.parent().unwrap()).unwrap().count();
        assert_eq!(beside, 1, "the staging folder is gone");
    }
    assert!(fixture.fetch().await.is_empty());
    assert_eq!(fixture.registry.requests.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn the_editor_and_a_build_fetch_a_package_once() {
    let fixture = fixture(IMPORTS_OUTER);
    let (editor, build) = tokio::join!(fixture.fetch(), fixture.fetch());
    assert!(editor.contains(&OUTER.to_owned()) || build.contains(&OUTER.to_owned()));
    assert!(fixture.missing().is_empty());
    assert_eq!(fixture.registry.requests.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn a_package_that_cannot_be_fetched_is_left_to_typst_for_a_while() {
    let fixture = fixture("#import \"@preview/zz-unknown:1.0.0\"\n#import \"@local/mine:1.0.0\"\n");
    assert_eq!(fixture.fetch().await, ["@preview/zz-unknown:1.0.0"]);
    assert!(!fixture.folder("@preview/zz-unknown:1.0.0").exists());
    assert!(fixture.fetch().await.is_empty());
    assert_eq!(fixture.registry.requests.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn a_build_that_finds_half_a_package_completes_it_and_runs_again() {
    let fixture = fixture(IMPORTS_OUTER);
    let folder = fixture.folder(OUTER);
    write(&folder.join("LICENSE"), "MIT");
    write(&folder.join("src/parts/body.typ"), "#import \"@prev");
    let log = not_found(&folder);
    assert!(fixture.installer.mend(&log).await);
    assert!(folder.join("typst.toml").is_file());
    let body = std::fs::read_to_string(folder.join("src/parts/body.typ")).unwrap();
    assert!(body.contains("#let outer = word"), "{body}");
    assert_eq!(fixture.missing(), specs(&[INNER]));

    fixture.installer.mend(&log).await;
    assert!(!fixture.installer.mend(&log).await, "checked once");
    assert_eq!(fixture.registry.requests.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn a_package_that_another_program_unpacks_is_waited_for() {
    let fixture = fixture(IMPORTS_OUTER);
    let folder = fixture.folder(INNER);
    let files = unpack(&package("zz-inner", "2.0.0", "#let word = [Inner]\n")).unwrap();
    write(&folder.join("LICENSE"), "MIT");
    let other = {
        let folder = folder.clone();
        let files = files.clone();
        std::thread::spawn(move || {
            for (path, bytes) in files {
                std::thread::sleep(Duration::from_millis(400));
                let path = folder.join(path);
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(path, bytes).unwrap();
            }
        })
    };
    assert!(fixture.installer.mend(&not_found(&folder)).await);
    assert!(other.is_finished(), "the other program was done first");
    assert!(unfinished(&files, &folder).is_empty());
}

#[tokio::test]
async fn a_file_that_arrived_after_the_build_is_worth_one_more() {
    let fixture = fixture(IMPORTS_OUTER);
    fixture.fetch().await;
    let log = not_found(&fixture.folder(OUTER));
    assert!(fixture.installer.mend(&log).await, "the first check");
    assert!(fixture.installer.mend(&log).await, "the file is there now");
    assert!(!fixture.installer.mend(&log).await, "late only once");
    std::fs::remove_file(fixture.folder(INNER).join("LICENSE")).unwrap();
    let gone = not_found(&fixture.folder(INNER)).replace("typst.toml", "LICENSE");
    assert!(fixture.installer.mend(&gone).await, "completed");
    std::fs::remove_file(fixture.folder(INNER).join("LICENSE")).unwrap();
    assert!(!fixture.installer.mend(&gone).await, "still missing");
    let elsewhere = not_found(&fixture.root);
    assert!(!fixture.installer.mend(&elsewhere).await);
}

#[tokio::test]
async fn a_failed_check_is_tried_again_later_and_does_not_repeat_the_build() {
    let fixture = fixture("");
    let folder = fixture.folder("@preview/zz-unknown:1.0.0");
    write(&folder.join("LICENSE"), "MIT");
    assert!(!fixture.installer.mend(&not_found(&folder)).await);
    assert!(lock(&fixture.installer.memory.checked).is_empty());
}

#[test]
fn a_folder_that_appears_first_is_completed_instead_of_replaced() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path().join("1.0.0");
    write(&folder.join("typst.toml"), "[pack");
    let files = unpack(&package("zz-inner", "2.0.0", "#let word = 1\n")).unwrap();
    install(&files, &folder).unwrap();
    assert!(unfinished(&files, &folder).is_empty());
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[test]
fn a_file_that_someone_changed_stays_as_it_is() {
    let dir = tempfile::tempdir().unwrap();
    let files = unpack(&package("zz-inner", "2.0.0", "#let word = 1\n")).unwrap();
    let folder = dir.path().join("1.0.0");
    install(&files, &folder).unwrap();
    let body = folder.join("src/parts/body.typ");
    std::fs::remove_file(folder.join("LICENSE")).unwrap();
    for mine in [
        "#let word = 2\n",
        "#let word = 1\n#let more = 2\n",
        "#let w",
    ] {
        std::fs::write(&body, mine).unwrap();
        complete(&files, &folder).unwrap();
        let kept = std::fs::read_to_string(&body).unwrap() == mine;
        assert_eq!(kept, mine != "#let w", "{mine}");
        assert!(folder.join("LICENSE").is_file());
    }
}

#[test]
fn an_archive_cannot_write_outside_its_folder() {
    for path in ["../escape.typ", "/absolute.typ", "a/../../escape.typ"] {
        assert!(unpack(&archive(&[(path, "x")])).is_err(), "{path}");
    }
    assert!(unpack(&archive(&[])).is_err());
    assert!(unpack(b"not an archive").is_err());
}

#[test]
fn only_errors_that_damage_explains_point_at_a_package() {
    let cache = Path::new("C:/data\\packages-cache");
    let log = "error: file not found (searched at C:/data\\packages-cache\\preview/cetz/0.4.2\\typst.toml)\n  ┌─ main.typ:1:8\n";
    assert_eq!(suspects(log, cache), specs(&["@preview/cetz:0.4.2"]));

    let log = "error: unclosed delimiter\n   ┌─ @preview/cetz:0.4.2/src/draw.typ:12:3\n\nerror: failed to load package (failed to move downloaded package directory: file exists)\n  ┌─ main.typ:2:8\n  │\n2 │ #import \"@preview/codly:1.3.0\": *\n";
    assert_eq!(
        suspects(log, cache),
        specs(&["@preview/cetz:0.4.2", "@preview/codly:1.3.0"])
    );

    let mistakes = "error: assertion failed: a coordinate is needed\n   ┌─ @preview/cetz:0.4.2/src/draw.typ:12:3\nwarning: unknown font\n  ┌─ @preview/codly:1.3.0/src/lib.typ:2:8\nerror: file not found (searched at C:/paper/figure.png)\n  ┌─ main.typ:9:8\nerror: failed to download package (@preview/tablex:0.0.8)\n";
    assert!(suspects(mistakes, cache).is_empty());
}

/// Typst itself is the judge: it fails on the damaged package and builds once
/// the package is mended.
#[tokio::test]
async fn the_bundled_typst_builds_after_a_damaged_package_is_mended() {
    let Some(typst) = super::super::tests::bundled_typst() else {
        eprintln!("Typst sidecar is not staged; skipping the damaged package build");
        return;
    };
    let fixture = fixture(IMPORTS_OUTER);
    fixture.fetch().await;
    let build = || async {
        let mut command = tokio::process::Command::new(&typst);
        command
            .args(["compile", "--root"])
            .args([&fixture.root, &fixture.main, &fixture.root.join("out.pdf")])
            .envs(fixture.installer.dirs.environment())
            .envs(super::super::offline_environment());
        let output = command.output().await.unwrap();
        let log = String::from_utf8_lossy(&output.stderr).into_owned();
        (output.status.success(), log)
    };
    let (built, log) = build().await;
    assert!(built, "{log}");

    let inner = fixture.folder(INNER);
    std::fs::remove_file(inner.join("typst.toml")).unwrap();
    std::fs::write(
        fixture.folder(OUTER).join("src/parts/body.typ"),
        "#import \"@preview/zz-inner",
    )
    .unwrap();
    for _ in 0..2 {
        let (built, log) = build().await;
        assert!(!built);
        assert!(fixture.installer.mend(&log).await, "{log}");
    }
    let (built, log) = build().await;
    assert!(built, "{log}");
}
