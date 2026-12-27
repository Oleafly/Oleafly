use super::*;

#[test]
fn typst_packs_live_where_typst_compiles_look() {
    let assets = Path::new("assets");
    for pack in catalog() {
        let cache = if pack.typst {
            TYPST_FONT_PACKS_DIR
        } else {
            "fonts"
        };
        assert_eq!(pack_dir(assets, pack), assets.join(cache).join(&pack.id));
    }
}

#[test]
fn every_pack_file_carries_a_checksum() {
    for p in catalog() {
        for f in &p.files {
            let sum = f.sha256.as_deref().unwrap_or_default();
            assert!(
                sum.len() == 64 && sum.chars().all(|c| c.is_ascii_hexdigit()),
                "sha256 for {}/{}",
                p.id,
                f.name
            );
        }
    }
}

#[test]
fn fallbacks_name_real_pack_files_on_a_second_host() {
    let packs = catalog();
    let fallbacks = font_fallbacks();
    assert!(!fallbacks.is_empty());
    for (pack_id, files) in fallbacks {
        let pack = packs.iter().find(|p| &p.id == pack_id).unwrap();
        for (name, url) in files {
            let file = pack.files.iter().find(|f| &f.name == name).unwrap();
            assert!(url.starts_with("https://"), "https fallback: {url}");
            assert!(!url.contains("mirrors.oleafly.com"), "second host: {url}");
            assert_eq!(file_sources(pack_id, file), vec![file.url.as_str(), url]);
        }
    }
    for p in packs.iter().filter(|p| !p.typst) {
        for f in &p.files {
            assert_eq!(file_sources(&p.id, f).len(), 2, "fallback for {}", f.name);
        }
    }
}

fn test_client() -> reqwest::Client {
    reqwest::Client::builder().no_proxy().build().unwrap()
}

async fn serve(files: HashMap<String, Vec<u8>>) -> String {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let mut request = [0_u8; 1024];
            let read = socket.read(&mut request).await.unwrap_or(0);
            let request = String::from_utf8_lossy(&request[..read]);
            let path = request.split_whitespace().nth(1).unwrap_or("/").to_owned();
            let response = match files.get(&path) {
                Some(body) => {
                    let mut response = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    )
                    .into_bytes();
                    response.extend_from_slice(body);
                    response
                }
                None => b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    .to_vec(),
            };
            let _ = socket.write_all(&response).await;
            let _ = socket.shutdown().await;
        }
    });
    base
}

fn sha(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn pack_of(id: &str, base: &str, files: &[(&str, &[u8])]) -> FontPack {
    FontPack {
        id: id.into(),
        label: id.into(),
        description: String::new(),
        approx_bytes: 0,
        license: None,
        files: files
            .iter()
            .map(|(name, bytes)| AssetFile {
                name: (*name).into(),
                url: format!("{base}/{name}"),
                sha256: Some(sha(bytes)),
            })
            .collect(),
        typst: true,
        families: vec![],
    }
}

fn tree_names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

#[tokio::test]
async fn a_finished_pack_appears_in_one_step_and_leaves_nothing_behind() {
    let root = tempfile::tempdir().unwrap();
    let (dir, staging) = (root.path().join("typst-text"), root.path().join("staging"));
    let base = serve(HashMap::from([
        ("/a.otf".to_owned(), b"first font".to_vec()),
        ("/b.otf".to_owned(), b"second font".to_vec()),
    ]))
    .await;
    let pack = pack_of(
        "fixture",
        &base,
        &[("a.otf", b"first font"), ("b.otf", b"second font")],
    );
    let mut seen = Vec::new();
    install_pack_files(&test_client(), &pack, &dir, &staging, |progress| {
        seen.push((progress.done, progress.total, progress.received));
    })
    .await
    .unwrap();
    assert_eq!(tree_names(&dir), ["a.otf", "b.otf"]);
    assert!(!staging.exists());
    assert_eq!(seen.first(), Some(&(1, 2, 10)));
    assert_eq!(seen.last(), Some(&(2, 2, 11)));
}

#[tokio::test]
async fn a_stopped_download_never_touches_the_pack_folder() {
    let root = tempfile::tempdir().unwrap();
    let (dir, staging) = (root.path().join("typst-text"), root.path().join("staging"));
    let base = serve(HashMap::from([(
        "/a.otf".to_owned(),
        b"first font".to_vec(),
    )]))
    .await;
    let pack = pack_of(
        "fixture",
        &base,
        &[("a.otf", b"first font"), ("b.otf", b"second font")],
    );
    let failure = install_pack_files(&test_client(), &pack, &dir, &staging, |_| {})
        .await
        .unwrap_err();
    assert!(
        matches!(&failure, FontPackError::Download { file, .. } if file == "b.otf"),
        "{failure:?}"
    );
    assert!(
        !dir.exists(),
        "a half pack must stay out of the font folder"
    );
    assert_eq!(tree_names(&staging), ["a.otf"]);
}

#[tokio::test]
async fn a_retry_keeps_finished_files_and_clears_stale_parts() {
    let root = tempfile::tempdir().unwrap();
    let (dir, staging) = (root.path().join("typst-text"), root.path().join("staging"));
    std::fs::create_dir_all(&staging).unwrap();
    std::fs::write(staging.join("a.otf"), b"first font").unwrap();
    std::fs::write(staging.join("b.otf.part"), b"half").unwrap();
    let base = serve(HashMap::from([(
        "/b.otf".to_owned(),
        b"second font".to_vec(),
    )]))
    .await;
    let pack = pack_of(
        "fixture",
        &base,
        &[("a.otf", b"first font"), ("b.otf", b"second font")],
    );
    install_pack_files(&test_client(), &pack, &dir, &staging, |_| {})
        .await
        .unwrap();
    assert_eq!(tree_names(&dir), ["a.otf", "b.otf"]);
}

#[tokio::test]
async fn a_truncated_file_is_fetched_again_instead_of_being_skipped() {
    let root = tempfile::tempdir().unwrap();
    let (dir, staging) = (root.path().join("typst-text"), root.path().join("staging"));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("a.otf"), b"first font").unwrap();
    std::fs::write(dir.join("b.otf"), b"sec").unwrap();
    std::fs::write(dir.join("b.otf.part"), b"leftover").unwrap();
    let base = serve(HashMap::from([(
        "/b.otf".to_owned(),
        b"second font".to_vec(),
    )]))
    .await;
    let pack = pack_of(
        "fixture",
        &base,
        &[("a.otf", b"first font"), ("b.otf", b"second font")],
    );
    install_pack_files(&test_client(), &pack, &dir, &staging, |_| {})
        .await
        .unwrap();
    assert_eq!(tree_names(&dir), ["a.otf", "b.otf"]);
    assert_eq!(std::fs::read(dir.join("b.otf")).unwrap(), b"second font");
    assert_eq!(std::fs::read(dir.join("a.otf")).unwrap(), b"first font");
}

#[tokio::test]
async fn a_whole_pack_makes_no_requests() {
    let root = tempfile::tempdir().unwrap();
    let (dir, staging) = (root.path().join("typst-text"), root.path().join("staging"));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("a.otf"), b"first font").unwrap();
    let pack = pack_of("fixture", "http://127.0.0.1:9", &[("a.otf", b"first font")]);
    install_pack_files(&test_client(), &pack, &dir, &staging, |_| {})
        .await
        .unwrap();
    assert!(!staging.exists());
}

#[tokio::test]
async fn a_refused_or_corrupt_mirror_falls_back_to_the_next_source() {
    let root = tempfile::tempdir().unwrap();
    let dest = root.path().join("a.otf");
    let base = serve(HashMap::from([
        ("/corrupt".to_owned(), b"tampered".to_vec()),
        ("/good".to_owned(), b"first font".to_vec()),
    ]))
    .await;
    let expected = sha(b"first font");
    for mirror in ["missing", "corrupt"] {
        let sources = [format!("{base}/{mirror}"), format!("{base}/good")];
        let sources: Vec<&str> = sources.iter().map(String::as_str).collect();
        fetch_pack_file(
            &test_client(),
            "a.otf",
            Some(&expected),
            &sources,
            &dest,
            &mut |_, _| {},
        )
        .await
        .unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"first font");
        assert!(!root.path().join("a.otf.part").exists());
        std::fs::remove_file(&dest).unwrap();
    }
}

#[tokio::test]
async fn a_silent_server_fails_at_the_stall_limit_and_clears_its_part_file() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let root = tempfile::tempdir().unwrap();
    let dest = root.path().join("a.otf");
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/a.otf", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        let mut held = Vec::new();
        while let Ok((mut socket, _)) = listener.accept().await {
            let mut request = [0_u8; 1024];
            let _ = socket.read(&mut request).await;
            let head = "HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\npartial";
            let _ = socket.write_all(head.as_bytes()).await;
            held.push(socket);
        }
    });
    let client = reqwest::Client::builder()
        .no_proxy()
        .read_timeout(Duration::from_millis(200))
        .build()
        .unwrap();
    let failure = fetch_pack_file(
        &client,
        "a.otf",
        None,
        &[url.as_str()],
        &dest,
        &mut |_, _| {},
    )
    .await
    .unwrap_err();
    server.abort();
    assert!(
        matches!(failure, FontPackError::Download { .. }),
        "{failure:?}"
    );
    assert!(tree_names(root.path()).is_empty());
}

#[test]
fn an_empty_file_does_not_count_as_installed() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("a.otf");
    std::fs::write(&path, b"").unwrap();
    assert!(!holds_bytes(&path));
    assert!(!verified_file(&path, None));
    std::fs::write(&path, b"first font").unwrap();
    assert!(verified_file(&path, Some(&sha(b"first font"))));
    assert!(!verified_file(&path, Some(&sha(b"other"))));
}

#[test]
fn a_font_pack_nobody_publishes_is_not_asked_for() {
    let ids = ["Fandol", "ptserif", "typst-text"].map(String::from);
    let known: Vec<&str> = known_packs(&ids)
        .iter()
        .map(|pack| pack.id.as_str())
        .collect();
    assert_eq!(known, ["ptserif", "typst-text"]);
}

#[tokio::test]
async fn an_installed_pack_is_copied_next_to_the_project() {
    let (assets, project) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let base = serve(HashMap::from([(
        "/a.otf".to_owned(),
        b"first font".to_vec(),
    )]))
    .await;
    let pack = pack_of("fixture", &base, &[("a.otf", b"first font")]);
    assert!(!pack_installed(assets.path(), &pack));
    assert!(copy_into_project(assets.path(), &pack, project.path()).is_err());
    install_font_pack(assets.path(), &pack, |_| {})
        .await
        .unwrap();
    assert!(pack_installed(assets.path(), &pack));
    copy_into_project(assets.path(), &pack, project.path()).unwrap();
    assert_eq!(
        std::fs::read(project.path().join("fonts/a.otf")).unwrap(),
        b"first font"
    );
}
