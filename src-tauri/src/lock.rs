//! Cross-platform advisory locks for the active document.
//!
//! Each lock is a hidden file under `<workspace>/.vellink-locks/`, named by a stable hash of the
//! canonical document path. The OS lock is the authority: it is released automatically when the
//! owning file handle closes (window destroy, crash, process exit), so no lease/heartbeat is
//! needed. The JSON metadata inside the lock file is only for the "who is editing this?" message
//! shown to a second window; it is overwritten by the next successful acquirer and never deleted
//! on release (deleting after unlock races with a new holder on Unix).
//!
//! Locks are advisory: external editors do not participate, so writes still go through the
//! content-level CAS in `fs.rs`. This module only prevents two Vellink windows from both entering
//! an editable session on the same document.

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Seek, Write};
use std::path::{Path, PathBuf};
#[cfg(test)]
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use fs4::{FileExt, TryLockError};
use serde::{Deserialize, Serialize};

/// Machine-readable prefix returned when another window owns the lock.
pub const LOCK_HELD_PREFIX: &str = "VELLINK_LOCK_HELD";
/// Machine-readable prefix returned when the OS/filesystem cannot lock at all.
pub const LOCK_UNAVAILABLE_PREFIX: &str = "VELLINK_LOCK_UNAVAILABLE";

const LOCK_DIR: &str = ".vellink-locks";

/// Metadata written by the holder, read by a refused acquirer for the UI message.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct LockInfo {
    pub path: String,
    pub owner: String,
    pub host: String,
    pub pid: u32,
    pub since: u64,
    /// Refreshed by `renew_in`; the browser backend uses it to expire abandoned locks. The native
    /// side keeps the field for a common wire format even though the kernel already handles death.
    pub renewed: u64,
}

pub struct HeldLock {
    file: File,
    info: LockInfo,
}

/// Tauri-managed state. One entry per canonical document path; the map also makes two windows in
/// the same process deterministic on platforms whose `flock` semantics are per-process.
#[derive(Default)]
pub struct LockState(pub Mutex<HashMap<String, HeldLock>>);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn host_name() -> String {
    #[cfg(windows)]
    {
        std::env::var("COMPUTERNAME").unwrap_or_else(|_| "unknown".to_string())
    }
    #[cfg(not(windows))]
    {
        std::env::var("HOSTNAME").unwrap_or_else(|_| "unknown".to_string())
    }
}

/// FNV-1a: deterministic across Rust versions, unlike `DefaultHasher`. A collision would only
/// cause a false "file is locked" message, never a shared write, so no cryptographic hash is needed.
fn fnv1a(value: &str) -> u64 {
    let mut hash = 0xcbf2_9ce4_8422_2325_u64;
    for byte in value.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    hash
}

/// Canonical key: parent directory resolved through the filesystem (handles `..`, symlinks and
/// Windows drive-letter case), file name preserved, path lowercased only on case-insensitive
/// platforms so `A.md` and `a.md` cannot each hold a separate lock there.
fn canonical_key(path: &str) -> Result<String, String> {
    let target = crate::fs::markdown_path(path)?;
    let parent = target
        .parent()
        .ok_or_else(|| format!("no parent directory for {path}"))?;
    fs::create_dir_all(parent)
        .map_err(|err| format!("failed to create {}: {err}", parent.display()))?;
    let parent = parent
        .canonicalize()
        .unwrap_or_else(|_| parent.to_path_buf());
    let name = target
        .file_name()
        .ok_or_else(|| format!("no file name for {path}"))?;
    let full = parent.join(name).to_string_lossy().to_string();
    #[cfg(any(windows, target_os = "macos"))]
    let full = full.to_lowercase();
    Ok(full)
}

fn lock_dir(root: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(root);
    if !path.is_absolute() {
        return Err(format!("workspace path must be absolute: {root}"));
    }
    fs::create_dir_all(&path).map_err(|err| format!("failed to create workspace {root}: {err}"))?;
    let canonical = path.canonicalize().unwrap_or(path);
    let dir = canonical.join(LOCK_DIR);
    fs::create_dir_all(&dir)
        .map_err(|err| format!("failed to create lock directory {}: {err}", dir.display()))?;
    Ok(dir)
}

fn lock_file(root: &str, path: &str) -> Result<PathBuf, String> {
    let key = canonical_key(path)?;
    Ok(lock_dir(root)?.join(format!("{:016x}.lock", fnv1a(&key))))
}

fn write_metadata(file: &mut File, info: &LockInfo) -> Result<(), String> {
    let bytes = serde_json::to_vec(info).map_err(|err| format!("invalid lock metadata: {err}"))?;
    file.set_len(0)
        .map_err(|err| format!("failed to reset lock metadata: {err}"))?;
    file.rewind()
        .map_err(|err| format!("failed to rewind lock metadata: {err}"))?;
    file.write_all(&bytes)
        .map_err(|err| format!("failed to write lock metadata: {err}"))?;
    file.sync_all()
        .map_err(|err| format!("failed to flush lock metadata: {err}"))?;
    Ok(())
}

fn read_metadata(file_path: &Path, info: &LockInfo) -> LockInfo {
    fs::read(file_path)
        .ok()
        .and_then(|raw| serde_json::from_slice::<LockInfo>(&raw).ok())
        .unwrap_or_else(|| info.clone())
}

pub fn held_error(info: &LockInfo) -> String {
    let payload = serde_json::to_string(info).unwrap_or_default();
    format!("{LOCK_HELD_PREFIX}:{payload}")
}

/** Extract the holder metadata from a `LOCK_HELD` IPC error (used by tests and future IPC helpers). */
#[allow(dead_code)]
pub fn held_info_from_error(error: &str) -> Option<LockInfo> {
    let payload = error
        .strip_prefix(LOCK_HELD_PREFIX)?
        .trim_start_matches(':');
    serde_json::from_str(payload).ok()
}

fn unavailable(error: impl std::fmt::Display) -> String {
    format!("{LOCK_UNAVAILABLE_PREFIX}: {error}")
}

fn acquire_in(state: &LockState, root: &str, path: &str, owner: &str) -> Result<LockInfo, String> {
    let file_path = lock_file(root, path)?;
    let key = canonical_key(path)?;
    let mut guard = state
        .0
        .lock()
        .map_err(|_| unavailable("lock state is invalid"))?;

    // Same window re-activating the same document: idempotent, no OS call.
    if let Some(held) = guard.get(&key) {
        if held.info.owner == owner {
            return Ok(held.info.clone());
        }
        return Err(held_error(&held.info));
    }

    let mut file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&file_path)
        .map_err(|err| unavailable(format!("failed to open lock file: {err}")))?;
    // Fully-qualified call: Rust 1.89+ adds an inherent File::try_lock returning
    // std::fs::TryLockError, which would otherwise shadow fs4's trait method and break the match
    // below. This keeps fs4's error type (and its older-Rust compatibility) intact.
    match FileExt::try_lock(&file) {
        Ok(()) => {
            let info = LockInfo {
                path: path.to_string(),
                owner: owner.to_string(),
                host: host_name(),
                pid: std::process::id(),
                since: now_ms(),
                renewed: now_ms(),
            };
            write_metadata(&mut file, &info)?;
            guard.insert(
                key,
                HeldLock {
                    file,
                    info: info.clone(),
                },
            );
            Ok(info)
        }
        Err(TryLockError::WouldBlock) => {
            let placeholder = LockInfo {
                path: path.to_string(),
                owner: "unknown".to_string(),
                host: "unknown".to_string(),
                pid: 0,
                since: 0,
                renewed: 0,
            };
            Err(held_error(&read_metadata(&file_path, &placeholder)))
        }
        Err(TryLockError::Error(err)) => Err(unavailable(format!("failed to lock: {err}"))),
    }
}

fn release_in(state: &LockState, root: &str, path: &str, owner: &str) -> Result<(), String> {
    let key = canonical_key(path)?;
    // Touching the directory keeps the path shape validated even on a pure release.
    let _ = lock_dir(root)?;
    let mut guard = state
        .0
        .lock()
        .map_err(|_| unavailable("lock state is invalid"))?;
    let allowed = guard.get(&key).map(|held| held.info.owner == owner);
    match allowed {
        Some(true) => {
            guard.remove(&key);
            Ok(())
        }
        Some(false) => Err(unavailable(format!(
            "lock is owned by {}",
            guard[&key].info.owner
        ))),
        None => Ok(()),
    }
}

fn renew_in(
    state: &LockState,
    root: &str,
    path: &str,
    owner: &str,
) -> Result<Option<LockInfo>, String> {
    let key = canonical_key(path)?;
    let _ = lock_dir(root)?;
    let mut guard = state
        .0
        .lock()
        .map_err(|_| unavailable("lock state is invalid"))?;
    let Some(held) = guard.get_mut(&key) else {
        return Ok(None);
    };
    if held.info.owner != owner {
        return Err(held_error(&held.info));
    }
    held.info.renewed = now_ms();
    let info = held.info.clone();
    write_metadata(&mut held.file, &info)?;
    Ok(Some(info))
}

pub fn release_all_in(state: &LockState, owner: &str) {
    if let Ok(mut guard) = state.0.lock() {
        // Dropping the retained File releases the OS lock; metadata stays for the next holder.
        guard.retain(|_, held| held.info.owner != owner);
    }
}

/// Acquire the exclusive advisory lock for one document. `owner` is the WebView window label.
#[tauri::command]
pub fn fs_lock_acquire(
    root: String,
    path: String,
    owner: String,
    state: tauri::State<'_, LockState>,
) -> Result<LockInfo, String> {
    acquire_in(&state, &root, &path, &owner)
}

#[tauri::command]
pub fn fs_lock_release(
    root: String,
    path: String,
    owner: String,
    state: tauri::State<'_, LockState>,
) -> Result<(), String> {
    release_in(&state, &root, &path, &owner)
}

#[tauri::command]
pub fn fs_lock_renew(
    root: String,
    path: String,
    owner: String,
    state: tauri::State<'_, LockState>,
) -> Result<Option<LockInfo>, String> {
    renew_in(&state, &root, &path, &owner)
}

#[tauri::command]
pub fn fs_lock_release_all(
    owner: String,
    state: tauri::State<'_, LockState>,
) -> Result<(), String> {
    release_all_in(&state, &owner);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    static SEQ: AtomicU64 = AtomicU64::new(0);

    fn temp_root(tag: &str) -> PathBuf {
        let seq = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("vellink-lock-{}-{}-{seq}", std::process::id(), tag));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn path_in(root: &Path, name: &str) -> String {
        root.join(name).to_string_lossy().to_string()
    }

    #[test]
    fn two_owners_cannot_hold_the_same_document() {
        let root = temp_root("owners");
        let root_s = root.to_string_lossy().to_string();
        let doc = path_in(&root, "note.md");
        let state = LockState::default();

        let first = acquire_in(&state, &root_s, &doc, "window-a").unwrap();
        assert_eq!(first.owner, "window-a");
        assert_eq!(first.pid, std::process::id());

        let err = acquire_in(&state, &root_s, &doc, "window-b").unwrap_err();
        let holder = held_info_from_error(&err).expect("held error carries readable metadata");
        assert_eq!(holder.owner, "window-a");
        assert!(err.starts_with(LOCK_HELD_PREFIX));

        release_in(&state, &root_s, &doc, "window-a").unwrap();
        let second = acquire_in(&state, &root_s, &doc, "window-b").unwrap();
        assert_eq!(second.owner, "window-b");
        release_in(&state, &root_s, &doc, "window-b").unwrap();
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn reacquire_by_same_owner_is_idempotent() {
        let root = temp_root("reacquire");
        let root_s = root.to_string_lossy().to_string();
        let doc = path_in(&root, "note.md");
        let state = LockState::default();

        let first = acquire_in(&state, &root_s, &doc, "window-a").unwrap();
        let again = acquire_in(&state, &root_s, &doc, "window-a").unwrap();
        assert_eq!(first.since, again.since);
        assert_eq!(state.0.lock().unwrap().len(), 1);
        release_in(&state, &root_s, &doc, "window-a").unwrap();
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn only_the_owner_can_release_or_renew() {
        let root = temp_root("owner-check");
        let root_s = root.to_string_lossy().to_string();
        let doc = path_in(&root, "note.md");
        let state = LockState::default();

        acquire_in(&state, &root_s, &doc, "window-a").unwrap();
        assert!(release_in(&state, &root_s, &doc, "window-b").is_err());
        assert!(renew_in(&state, &root_s, &doc, "window-b").is_err());
        let renewed = renew_in(&state, &root_s, &doc, "window-a")
            .unwrap()
            .unwrap();
        assert_eq!(renewed.owner, "window-a");
        assert!(renewed.renewed >= renewed.since);
        release_in(&state, &root_s, &doc, "window-a").unwrap();
        // Idempotent cleanup: a missing lock is not an error.
        release_in(&state, &root_s, &doc, "window-a").unwrap();
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn release_all_drops_only_that_owners_locks() {
        let root = temp_root("release-all");
        let root_s = root.to_string_lossy().to_string();
        let a = path_in(&root, "a.md");
        let b = path_in(&root, "b.md");
        let state = LockState::default();

        acquire_in(&state, &root_s, &a, "window-a").unwrap();
        acquire_in(&state, &root_s, &b, "window-b").unwrap();
        release_all_in(&state, "window-a");

        assert!(acquire_in(&state, &root_s, &a, "window-c").is_ok());
        assert!(
            held_info_from_error(&acquire_in(&state, &root_s, &b, "window-c").unwrap_err())
                .is_some()
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn lock_files_are_hidden_and_never_listed_as_notes() {
        let root = temp_root("hidden");
        let root_s = root.to_string_lossy().to_string();
        let doc = path_in(&root, "note.md");
        let state = LockState::default();

        acquire_in(&state, &root_s, &doc, "window-a").unwrap();
        let lock_dir = root.join(LOCK_DIR);
        let entries: Vec<_> = fs::read_dir(&lock_dir).unwrap().flatten().collect();
        assert_eq!(entries.len(), 1);
        assert!(entries[0].file_name().to_string_lossy().ends_with(".lock"));
        assert!(crate::fs::fs_list_markdown(root_s.clone())
            .unwrap()
            .is_empty());
        release_in(&state, &root_s, &doc, "window-a").unwrap();
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn lock_key_is_stable_for_equivalent_paths() {
        let root = temp_root("key");
        let direct = root.join("note.md").to_string_lossy().to_string();
        let dotted = root.join(".").join("note.md").to_string_lossy().to_string();
        assert_eq!(
            canonical_key(&direct).unwrap(),
            canonical_key(&dotted).unwrap()
        );
        assert_eq!(fnv1a("same"), fnv1a("same"));
        assert_ne!(fnv1a("same"), fnv1a("other"));
        let _ = fs::remove_dir_all(root);
    }
}
