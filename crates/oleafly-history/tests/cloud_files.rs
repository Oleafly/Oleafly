#![cfg(windows)]

use std::fs;
use std::os::windows::ffi::OsStrExt as _;
use std::os::windows::fs::MetadataExt as _;
use std::os::windows::io::AsRawHandle as _;
use std::path::Path;

use oleafly_history::{CaptureInput, Store};
use tempfile::tempdir;
use windows_sys::w;
use windows_sys::Win32::Storage::CloudFilters::{
    CfConvertToPlaceholder, CfRegisterSyncRoot, CfUnregisterSyncRoot, CF_CONVERT_FLAG_MARK_IN_SYNC,
    CF_HYDRATION_POLICY_FULL, CF_POPULATION_POLICY_ALWAYS_FULL, CF_REGISTER_FLAG_UPDATE,
    CF_SYNC_POLICIES, CF_SYNC_REGISTRATION,
};
use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;

const EXPOSE_PLACEHOLDERS: i8 = 2;

#[link(name = "ntdll", kind = "raw-dylib")]
extern "system" {
    fn RtlSetProcessPlaceholderCompatibilityMode(mode: i8) -> i8;
}

struct SyncedFolder(Vec<u16>);

impl SyncedFolder {
    fn register(folder: &Path) -> Self {
        let path: Vec<u16> = folder.as_os_str().encode_wide().chain([0]).collect();
        let registration = CF_SYNC_REGISTRATION {
            StructSize: size_of::<CF_SYNC_REGISTRATION>() as u32,
            ProviderName: w!("OleaflyTest"),
            ProviderVersion: w!("1.0"),
            ..Default::default()
        };
        let mut policies = CF_SYNC_POLICIES {
            StructSize: size_of::<CF_SYNC_POLICIES>() as u32,
            ..Default::default()
        };
        policies.Hydration.Primary = CF_HYDRATION_POLICY_FULL;
        policies.Population.Primary = CF_POPULATION_POLICY_ALWAYS_FULL;
        // SAFETY: the path is nul-terminated and every pointer outlives the call.
        let result = unsafe {
            CfRegisterSyncRoot(
                path.as_ptr(),
                &registration,
                &policies,
                CF_REGISTER_FLAG_UPDATE,
            )
        };
        assert_eq!(result, 0, "CfRegisterSyncRoot failed: {result:#x}");
        Self(path)
    }

    fn keep(&self, file: &Path) {
        let opened = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(file)
            .unwrap();
        let identity = b"oleafly";
        // SAFETY: the handle and the identity bytes outlive the call.
        let result = unsafe {
            CfConvertToPlaceholder(
                opened.as_raw_handle(),
                identity.as_ptr().cast(),
                identity.len() as u32,
                CF_CONVERT_FLAG_MARK_IN_SYNC,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        assert_eq!(result, 0, "CfConvertToPlaceholder failed: {result:#x}");
    }
}

impl Drop for SyncedFolder {
    fn drop(&mut self) {
        // SAFETY: the path is nul-terminated.
        unsafe { CfUnregisterSyncRoot(self.0.as_ptr()) };
    }
}

#[test]
fn a_file_kept_on_this_computer_by_a_cloud_folder_is_captured_whole() {
    // SAFETY: the mode is one of the documented values.
    assert!(unsafe { RtlSetProcessPlaceholderCompatibilityMode(EXPOSE_PLACEHOLDERS) } >= 0);
    let temp = tempdir().unwrap();
    let folder = temp.path().join("folder");
    fs::create_dir(&folder).unwrap();
    let main = folder.join("main.tex");
    let source = "\\documentclass{article}\n".repeat(4096);
    fs::write(&main, &source).unwrap();
    let synced = SyncedFolder::register(&folder);
    synced.keep(&main);

    let metadata = fs::symlink_metadata(&main).unwrap();
    assert_ne!(
        metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT,
        0,
        "{:#x}",
        metadata.file_attributes()
    );
    assert!(!oleafly_core::linked_capture::is_never_read(&metadata));

    let store = Store::open(temp.path().join("history")).unwrap();
    let inputs = [CaptureInput::explicit("main.tex").unwrap()];
    let candidate = store.stage_detached_candidate(&folder, &inputs).unwrap();
    let root = *candidate.snapshot_root();
    let evidence = oleafly_history::CompileEvidence::new(
        "tectonic",
        "tectonic-test@1",
        "main.tex",
        oleafly_history::ContentHash::digest(b"pdf"),
        1,
    )
    .unwrap();
    store.publish(candidate, evidence).unwrap();
    let restored = temp.path().join("restored");
    store.materialize(&root, &restored).unwrap();
    assert_eq!(
        fs::read_to_string(restored.join("main.tex")).unwrap(),
        source
    );
}
