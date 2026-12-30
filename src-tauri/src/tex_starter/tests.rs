use oleafly_core::engine_spec::{
    latex_entry_source, tectonic_args, tex_bundle_url, EngineFlags, ENTRY_TEX,
};

use super::*;

const URL: &str = "https://mirror.test/bundle.tar";
const HASH: &str = "https,58,,47,,47,mirror.test,47,bundle.tar";
const LOCK: &str = "https,58,,47,,47,mirror.test,47,bundle.lock";
const DIGEST: &str = "abc123";

fn pack(dir: &Path, files: &[(&str, &str)]) -> PathBuf {
    let path = dir.join("pack.tar.zst");
    let mut builder = tar::Builder::new(Vec::new());
    let named = files
        .iter()
        .map(|(name, text)| (format!("files/{name}"), *text));
    for (name, text) in [
        ("SHA256SUM".into(), DIGEST),
        ("index".into(), "a.sty 0 1\n"),
    ]
    .into_iter()
    .chain(named)
    {
        let mut header = tar::Header::new_ustar();
        header.set_size(text.len() as u64);
        header.set_mode(0o644);
        header.set_cksum();
        builder
            .append_data(&mut header, name, text.as_bytes())
            .unwrap();
    }
    let mut encoder = zstd::stream::write::Encoder::new(Vec::new(), 3).unwrap();
    encoder.include_checksum(true).unwrap();
    io::Write::write_all(&mut encoder, &builder.into_inner().unwrap()).unwrap();
    fs::write(&path, encoder.finish().unwrap()).unwrap();
    path
}

fn names(folder: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(folder)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[test]
fn a_fresh_cache_gets_every_file_and_a_current_bundle_name() {
    let dir = tempfile::tempdir().unwrap();
    let bundles = dir.path().join("Tectonic").join("bundles");
    let pack = pack(dir.path(), &[("a.sty", "a"), ("b.sty", "b")]);
    unpack(&pack, &bundles, &[URL.to_string()]).unwrap();

    assert_eq!(names(&bundles), ["data", "hashes"]);
    let data = bundles.join("data");
    assert_eq!(names(&data), [DIGEST, "abc123.index", MARKER]);
    assert_eq!(names(&data.join(DIGEST)), ["a.sty", "b.sty"]);
    let hashes = bundles.join("hashes");
    assert_eq!(names(&hashes), [LOCK, HASH]);
    assert_eq!(fs::read_to_string(hashes.join(HASH)).unwrap(), DIGEST);
    let checked: u64 = fs::read_to_string(hashes.join(LOCK))
        .unwrap()
        .parse()
        .unwrap();
    assert!(checked > 1_700_000_000);
}

#[test]
fn a_cache_in_use_only_gains_what_it_lacks() {
    let dir = tempfile::tempdir().unwrap();
    let bundles = dir.path().join("bundles");
    let own = bundles.join("data").join(DIGEST);
    fs::create_dir_all(&own).unwrap();
    fs::create_dir_all(bundles.join("hashes")).unwrap();
    fs::write(own.join("a.sty"), "mine").unwrap();
    fs::write(bundles.join("hashes").join(HASH), "newer").unwrap();
    let pack = pack(dir.path(), &[("a.sty", "a"), ("b.sty", "b")]);
    unpack(&pack, &bundles, &[URL.to_string()]).unwrap();

    assert_eq!(fs::read_to_string(own.join("a.sty")).unwrap(), "mine");
    assert_eq!(fs::read_to_string(own.join("b.sty")).unwrap(), "b");
    assert_eq!(names(&bundles.join("hashes")), [HASH]);
    assert_eq!(
        fs::read_to_string(bundles.join("hashes").join(HASH)).unwrap(),
        "newer"
    );
}

#[test]
fn a_pack_is_unpacked_once() {
    let dir = tempfile::tempdir().unwrap();
    let bundles = dir.path().join("bundles");
    let pack = pack(dir.path(), &[("a.sty", "a")]);
    unpack(&pack, &bundles, &[]).unwrap();
    let file = bundles.join("data").join(DIGEST).join("a.sty");
    fs::remove_file(&file).unwrap();
    unpack(&pack, &bundles, &[]).unwrap();
    assert!(!file.exists());
}

#[test]
fn a_damaged_pack_leaves_the_cache_as_it_was() {
    let dir = tempfile::tempdir().unwrap();
    let bundles = dir.path().join("bundles");
    let pack = pack(dir.path(), &[("a.sty", "a")]);
    let mut bytes = fs::read(&pack).unwrap();
    *bytes.last_mut().unwrap() ^= 0xff;
    fs::write(&pack, bytes).unwrap();
    unpack(&pack, &bundles, &[URL.to_string()]).unwrap_err();
    assert_eq!(names(&bundles), ["data"]);
    assert!(names(&bundles.join("data")).is_empty());
}

fn shipped_pack() -> Option<PathBuf> {
    let pack = Path::new(env!("CARGO_MANIFEST_DIR")).join(PACK);
    assert!(
        pack.is_file() || std::env::var_os("OLEAFLY_REQUIRE_TEX_STARTER").is_none(),
        "run node scripts/fetch-tex-starter.mjs"
    );
    pack.is_file().then_some(pack)
}

fn templates_without_font_downloads() -> Vec<PathBuf> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/templates");
    fs::read_dir(root)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|folder| folder.join("main.tex").is_file())
        .filter(|folder| {
            let manifest = fs::read(folder.join("template.json")).unwrap();
            let manifest: serde_json::Value = serde_json::from_slice(&manifest).unwrap();
            manifest["requires"]["fonts"]
                .as_array()
                .is_none_or(Vec::is_empty)
        })
        .collect()
}

#[test]
fn the_shipped_pack_compiles_every_latex_template_without_a_connection() {
    let Some(pack) = shipped_pack() else {
        return;
    };
    let tectonic = crate::document_engine::resolve_bundled_sidecar("tectonic").unwrap();
    let dir = tempfile::tempdir().unwrap();
    let cache = dir.path().join("cache");
    let url = tex_bundle_url();
    unpack(&pack, &cache.join("bundles"), std::slice::from_ref(&url)).unwrap();
    let flags = EngineFlags {
        halt_on_error: true,
        ..EngineFlags::default()
    };

    let templates = templates_without_font_downloads();
    assert!(templates.len() >= 18, "{}", templates.len());
    let failures: Vec<String> = templates
        .iter()
        .filter_map(|template| {
            let build = tempfile::tempdir().unwrap();
            let entry = build.path().join(ENTRY_TEX);
            fs::write(&entry, latex_entry_source("main.tex").unwrap()).unwrap();
            let output = std::process::Command::new(&tectonic)
                .args(tectonic_args(
                    build.path(),
                    &[template],
                    &entry,
                    Some(&url),
                    flags,
                ))
                .current_dir(template)
                .env("TECTONIC_CACHE_DIR", &cache)
                .env("HTTPS_PROXY", "http://127.0.0.1:9")
                .output()
                .unwrap();
            (!output.status.success()).then(|| {
                format!(
                    "{}\n{}",
                    template.display(),
                    String::from_utf8_lossy(&output.stderr)
                )
            })
        })
        .collect();
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
