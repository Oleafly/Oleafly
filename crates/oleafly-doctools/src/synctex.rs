use std::io::Read;
use std::path::Path;

pub use oleafly_synctex::{
    forward, forward_hit, forward_hit_exact, infer_roots, inverse, map_source_line,
    normalized_path, parse, tag_for_file, Doc, Found, GunzipError, SynctexForwardHit, SynctexHit,
    SynctexLine, SynctexMappedLine, SynctexRect, MAX_SYNCTEX_FILE_BYTES, MAX_SYNCTEX_TEXT_BYTES,
    SP_TO_BP,
};

use oleafly_core::encoding::{decode_line, file_code_page};

use crate::DocError;

pub fn gunzip(
    bytes: &[u8],
    max_file_bytes: u64,
    max_text_bytes: u64,
) -> Result<String, GunzipError> {
    gunzip_in(bytes, max_file_bytes, max_text_bytes, file_code_page())
}

fn gunzip_in(
    bytes: &[u8],
    max_file_bytes: u64,
    max_text_bytes: u64,
    code_page: Option<u32>,
) -> Result<String, GunzipError> {
    oleafly_synctex::gunzip_with(bytes, max_file_bytes, max_text_bytes, |line| {
        decode_line(line, code_page)
    })
}

pub fn read_synctex(build_dir: &Path) -> Result<String, DocError> {
    read_synctex_limited(build_dir, MAX_SYNCTEX_FILE_BYTES, MAX_SYNCTEX_TEXT_BYTES)
}

fn read_synctex_limited(
    build_dir: &Path,
    max_file_bytes: u64,
    max_text_bytes: u64,
) -> Result<String, DocError> {
    let path = build_dir.join(format!(
        "{}.synctex.gz",
        oleafly_core::engine_spec::ENTRY_STEM
    ));
    let opened = std::fs::symlink_metadata(&path).and_then(|metadata| {
        if metadata.is_file() {
            std::fs::File::open(&path)
        } else {
            Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "it isn't a regular file",
            ))
        }
    });
    let file = match opened {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(DocError::new(
                "synctex.not_compiled",
                "This project hasn't been compiled with SyncTeX yet.",
            ));
        }
        Err(error) => {
            return Err(DocError::other(format!(
                "failed to read synctex {path:?}: {error}"
            )))
        }
    };
    let read_error = |error: std::io::Error| {
        DocError::other(format!("failed to read synctex {path:?}: {error}"))
    };
    let length = file.metadata().map_err(read_error)?.len();
    if length > max_file_bytes {
        return Err(DocError::other(GunzipError::FileTooLarge.to_string()));
    }
    let mut bytes = Vec::with_capacity(usize::try_from(length).unwrap_or_default());
    file.take(max_file_bytes.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(read_error)?;
    gunzip(&bytes, max_file_bytes, max_text_bytes)
        .map_err(|error| DocError::other(error.to_string()))
}

/// Rewrites every source path to a plain absolute one, because other PDF
/// viewers don't understand Windows' `\\?\` paths or paths relative to a
/// folder they can't see.
pub fn with_plain_sources(text: &str, base: &Path) -> String {
    let mut plain = String::with_capacity(text.len());
    for line in text.split_inclusive('\n') {
        let entry = line
            .strip_prefix("Input:")
            .and_then(|rest| rest.split_once(':'))
            .filter(|(_, path)| !path.trim_end().is_empty());
        match entry {
            Some((tag, path)) => {
                let ending = &path[path.trim_end().len()..];
                plain.push_str("Input:");
                plain.push_str(tag);
                plain.push(':');
                plain.push_str(&plain_source(path.trim_end(), base));
                plain.push_str(ending);
            }
            None => plain.push_str(line),
        }
    }
    plain
}

fn plain_source(path: &str, base: &Path) -> String {
    let full = oleafly_core::plain_path(&base.join(path));
    let text = full.to_string_lossy().into_owned();
    let slashed = if cfg!(windows) {
        text.replace('\\', "/")
    } else {
        text
    };
    slashed
        .split('/')
        .filter(|part| *part != ".")
        .collect::<Vec<_>>()
        .join("/")
}

/// The project folder as SyncTeX may spell it (as given, and resolved).
pub fn project_roots(root: &Path) -> Vec<String> {
    let mut roots = vec![normalized_path(&root.to_string_lossy())];
    if let Ok(canonical) = root.canonicalize() {
        let canonical = normalized_path(&canonical.to_string_lossy());
        if !roots.contains(&canonical) {
            roots.push(canonical);
        }
    }
    roots
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gzip(bytes: &[u8]) -> Vec<u8> {
        use flate2::{write::GzEncoder, Compression};
        use std::io::Write;
        let mut encoder = GzEncoder::new(Vec::new(), Compression::best());
        encoder.write_all(bytes).unwrap();
        encoder.finish().unwrap()
    }

    fn synctex_file(build: &Path) -> std::path::PathBuf {
        build.join("_oleafly_entry.synctex.gz")
    }

    #[test]
    fn read_synctex_unzips_a_file_within_the_limits() {
        let build = tempfile::tempdir().unwrap();
        std::fs::write(synctex_file(build.path()), gzip(b"SyncTeX Version:1\n")).unwrap();
        assert_eq!(read_synctex(build.path()).unwrap(), "SyncTeX Version:1\n");
    }

    #[test]
    fn a_project_folder_written_in_the_windows_code_page_keeps_its_files() {
        let source = "SyncTeX Version:1\nInput:1:C:/\u{8bba}\u{6587}/main.tex\nInput:2:C:/\u{8bba}\u{6587}/\u{7b2c}\u{4e00}\u{7ae0}.tex\nContent:\n";
        let gbk = [
            &b"SyncTeX Version:1\nInput:1:C:/\xc2\xdb\xce\xc4/main.tex\n"[..],
            &b"Input:2:C:/\xc2\xdb\xce\xc4/\xb5\xda\xd2\xbb\xd5\xc2.tex\nContent:\n"[..],
        ]
        .concat();
        let read = |code_page| {
            let limits = (MAX_SYNCTEX_FILE_BYTES, MAX_SYNCTEX_TEXT_BYTES);
            gunzip_in(&gzip(&gbk), limits.0, limits.1, code_page).unwrap()
        };
        assert_eq!(read(Some(936)), source);
        let chapter = "\u{7b2c}\u{4e00}\u{7ae0}.tex";
        assert_eq!(
            tag_for_file(&parse(&read(Some(936))), chapter, &[]),
            Some(2)
        );
        assert_eq!(tag_for_file(&parse(&read(None)), "main.tex", &[]), Some(1));
    }

    #[test]
    fn read_synctex_stops_at_a_gzip_bomb_and_an_oversized_file() {
        let build = tempfile::tempdir().unwrap();
        let bomb = gzip(&vec![0_u8; 1 << 20]);
        assert!(bomb.len() < 64 * 1024, "{}", bomb.len());
        std::fs::write(synctex_file(build.path()), &bomb).unwrap();
        let error = read_synctex_limited(build.path(), 1 << 20, 64 * 1024).unwrap_err();
        assert!(error.message.contains("its text"), "{error}");
        assert_eq!(
            read_synctex_limited(build.path(), 1 << 20, 1 << 20)
                .unwrap()
                .len(),
            1 << 20
        );
        let error = read_synctex_limited(build.path(), 1024, 1 << 30).unwrap_err();
        assert!(error.message.contains("the file"), "{error}");
    }

    #[cfg(unix)]
    #[test]
    fn read_synctex_does_not_read_through_a_link() {
        let build = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        let real = elsewhere.path().join("other.synctex.gz");
        std::fs::write(&real, gzip(b"SyncTeX Version:1\n")).unwrap();
        std::os::unix::fs::symlink(&real, synctex_file(build.path())).unwrap();
        let error = read_synctex(build.path()).unwrap_err();
        assert_eq!(error.code, "doc.failed");
        assert!(error.message.contains("regular file"), "{error}");
    }

    #[test]
    fn read_synctex_names_a_missing_file_and_creates_nothing() {
        let directory = tempfile::tempdir().unwrap();
        let build = directory.path().join("build");
        let error = read_synctex(&build).unwrap_err();
        assert_eq!(error.code, "synctex.not_compiled");
        assert!(!build.exists());
    }
}
