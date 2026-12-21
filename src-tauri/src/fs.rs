//! Local Markdown filesystem commands.
//!
//! Only exposes the ability to work with ".md files inside one workspace directory"; no general-purpose fs:
//! reads, writes and deletes are all restricted to Markdown extensions, and deleting moves a file to
//! `.vellink-trash/` instead of removing it, so the editor can't accidentally destroy the user's only copy.
//!
//! Writes go through "temp file + rename", so a crash or power loss never leaves a half-written file.
//!
//! Also provides a directory watcher: changes from external editors, `git pull`, or sync drives are
//! pushed to the frontend as events, replacing fixed-interval polling.

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{Emitter, Manager};

/// Event name the frontend listens for; the payload is the list of changed paths.
const WATCH_EVENT: &str = "vellink://fs-changed";

/// Metadata for a Markdown file; `path` is an absolute path and is also used by the frontend as the document id.
#[derive(Debug, Serialize)]
pub struct FsEntry {
    pub path: String,
    pub name: String,
    pub size: u64,
    /// Modification time (Unix milliseconds); the frontend uses it to detect external changes.
    pub modified: u64,
}

const MARKDOWN_EXTS: [&str; 2] = ["md", "markdown"];
/// Directory name for image assets (starts with a dot so it is skipped when listing notes and never treated as a document).
const ASSET_DIR: &str = ".vellink-assets";
const ASSET_EXTS: [&str; 5] = ["png", "jpg", "jpeg", "gif", "webp"];
/// 20 MB limit per image; keep in sync with the frontend's MAX_IMAGE_BYTES.
const MAX_ASSET_BYTES: usize = 20 * 1024 * 1024;
/// Maximum recursion depth when listing; note directories should never be deeper than this.
const MAX_DEPTH: usize = 6;
/// These directories are never writing content; skip them so listing doesn't hang on node_modules.
const SKIP_DIRS: [&str; 5] = ["node_modules", "target", "dist", "build", "vendor"];

fn is_markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| MARKDOWN_EXTS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// Noise we create ourselves: the trash directory, atomic-write temp files, and hidden files.
fn is_ignored(path: &Path) -> bool {
    if path.components().any(|part| {
        part.as_os_str() == ".vellink-trash"
            || part.as_os_str() == ".vellink-conflicts"
            || part.as_os_str() == ".vellink-locks"
    }) {
        return true;
    }
    let Some(name) = path.file_name().map(|name| name.to_string_lossy()) else {
        return true;
    };
    name.starts_with('.') || name.ends_with(".vellink.tmp")
}

fn to_string_path(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

fn modified_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn entry_of(path: &Path) -> FsEntry {
    let meta = fs::metadata(path).ok();
    FsEntry {
        path: to_string_path(path),
        name: path
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_default(),
        size: meta.as_ref().map(|m| m.len()).unwrap_or(0),
        modified: modified_ms(path),
    }
}

/// Validate and normalize a Markdown file path; reject directories and non-Markdown files.
pub(crate) fn markdown_path(raw: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(raw);
    if !path.is_absolute() {
        return Err(format!("path must be absolute: {raw}"));
    }
    if !is_markdown(&path) {
        return Err(format!("only .md / .markdown files are allowed: {raw}"));
    }
    Ok(path)
}

#[cfg(any(windows, target_os = "macos"))]
fn comparable_path(path: &Path) -> String {
    path.to_string_lossy().to_lowercase()
}

#[cfg(not(any(windows, target_os = "macos")))]
fn comparable_path(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

/// Resolve `raw` inside `root` after canonicalization, rejecting `..` and symlink escapes.
///
/// `root` is optional because reading a user-picked file from the OS dialog is a legitimate
/// out-of-workspace operation (import). Every command that can mutate workspace state passes a
/// root from the frontend; callers that intentionally work outside the workspace pass `None`.
/// A new file does not exist yet, so its parent is canonicalized and the file name re-appended.
pub(crate) fn scoped_path(root: Option<&str>, raw: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(raw);
    if !path.is_absolute() {
        return Err(format!("path must be absolute: {raw}"));
    }
    let Some(root) = root else {
        return Ok(path);
    };
    let root_path = PathBuf::from(root);
    if !root_path.is_absolute() {
        return Err(format!("workspace root must be absolute: {root}"));
    }
    let canonical_root = root_path
        .canonicalize()
        .map_err(|err| format!("invalid workspace root {root}: {err}"))?;
    let resolved = if path.exists() {
        path.canonicalize()
            .map_err(|err| format!("cannot resolve {raw}: {err}"))?
    } else {
        let parent = path
            .parent()
            .ok_or_else(|| format!("no parent directory for {raw}"))?;
        if !parent.exists() {
            // New documents inside a not-yet-created folder: canonicalize the nearest ancestor.
            let mut ancestor = parent;
            let mut tail = Vec::new();
            while !ancestor.exists() {
                if let (Some(name), Some(up)) = (ancestor.file_name(), ancestor.parent()) {
                    tail.push(name);
                    ancestor = up;
                } else {
                    break;
                }
            }
            let mut base = ancestor
                .canonicalize()
                .map_err(|err| format!("cannot resolve {raw}: {err}"))?;
            for part in tail.into_iter().rev() {
                base.push(part);
            }
            base.push(
                path.file_name()
                    .ok_or_else(|| format!("no file name for {raw}"))?,
            );
            base
        } else {
            parent
                .canonicalize()
                .map_err(|err| format!("cannot resolve {raw}: {err}"))?
                .join(
                    path.file_name()
                        .ok_or_else(|| format!("no file name for {raw}"))?,
                )
        }
    };
    let root_cmp = comparable_path(&canonical_root);
    let target_cmp = comparable_path(&resolved);
    if !target_cmp.starts_with(&root_cmp) {
        return Err(format!("path is outside the workspace: {raw}"));
    }
    Ok(path)
}

/// Markdown path that must stay inside `root` when one is supplied.
pub(crate) fn scoped_markdown_path(root: Option<&str>, raw: &str) -> Result<PathBuf, String> {
    let path = markdown_path(raw)?;
    scoped_path(root, raw)?;
    Ok(path)
}

/// Strip a UTF-8 BOM and normalize CRLF / lone CR to LF.
///
/// The editor internally uses only `\n`. Reading a Windows file as-is leaves an invisible
/// character at the end of every block and breaks round-trip serialization; normalizing at
/// the entry point is far cheaper than handling it in every view.
fn normalize_text(raw: String) -> String {
    let without_bom = raw.strip_prefix('\u{feff}').unwrap_or(&raw).to_string();
    without_bom.replace("\r\n", "\n").replace('\r', "\n")
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<FsEntry>) {
    if depth > MAX_DEPTH {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for item in entries.flatten() {
        let path = item.path();
        // Symlinked directories can form cycles; never follow them
        let Ok(file_type) = item.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        let name = item.file_name().to_string_lossy().to_string();
        if file_type.is_dir() {
            if name.starts_with('.') || SKIP_DIRS.contains(&name.as_str()) {
                continue;
            }
            walk(&path, depth + 1, out);
        } else if is_markdown(&path) {
            // Hidden Markdown files are app bookkeeping (e.g. conflict side copies), not notes.
            if !name.starts_with('.') {
                out.push(entry_of(&path));
            }
        }
    }
}

/// Default workspace: `~/Documents/Vellink` (falls back to the home directory if the Documents dir is unavailable).
#[tauri::command]
pub fn fs_default_root(app: tauri::AppHandle) -> Result<String, String> {
    let base = app
        .path()
        .document_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|err| format!("could not locate the Documents directory: {err}"))?;
    Ok(to_string_path(&base.join("Vellink")))
}

#[tauri::command]
pub fn fs_ensure_dir(path: String) -> Result<(), String> {
    fs::create_dir_all(&path).map_err(|err| format!("failed to create directory {path}: {err}"))
}

/// Recursively list all Markdown files in the workspace, newest first.
#[tauri::command]
pub fn fs_list_markdown(root: String) -> Result<Vec<FsEntry>, String> {
    let path = PathBuf::from(&root);
    if !path.is_dir() {
        return Ok(Vec::new());
    }
    let mut files = Vec::new();
    walk(&path, 0, &mut files);
    files.sort_by(|a, b| b.modified.cmp(&a.modified));
    Ok(files)
}

#[tauri::command]
pub fn fs_read_markdown(path: String, root: Option<String>) -> Result<String, String> {
    let target = scoped_markdown_path(root.as_deref(), &path)?;
    let raw = fs::read_to_string(&target).map_err(|err| format!("failed to read {path}: {err}"))?;
    Ok(normalize_text(raw))
}

/// Monotonic counter for atomic-write temp files. Combined with pid and a timestamp, it makes
/// every in-flight write use a distinct path, so two windows of the app (or any other process
/// using this function) can write the same document without clobbering each other's temp file.
static WRITE_SEQ: AtomicU64 = AtomicU64::new(0);

/// Atomic write: create a UNIQUE temp file in the same directory, fsync it, rename over the
/// target, then fsync the parent directory.
///
/// Users should never see a half-written file or data still sitting in the page cache: on a
/// power loss or crash the target is either the old content or the new content. The parent fsync
/// is what makes the rename itself durable — without it, the new content can be on disk while the
/// directory entry still points at the old inode after a crash.
fn write_atomic_bytes(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let path = to_string_path(target);
    let parent = target
        .parent()
        .ok_or_else(|| format!("no parent directory for {path}"))?;
    fs::create_dir_all(parent).map_err(|err| format!("failed to create directory: {err}"))?;

    let file_name = target
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "document.md".to_string());
    let pid = std::process::id();
    let seq = WRITE_SEQ.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    // Keep the `.vellink.tmp` suffix so the directory watcher keeps ignoring our own noise.
    let temp = target.with_file_name(format!(".{file_name}.{pid}-{seq}-{nanos}.vellink.tmp"));

    {
        // create_new (not create) guarantees we never reuse a temp file left by another writer,
        // even if pid/seq/time ever collide — a failed write must fail loudly, not clobber data.
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(|err| format!("failed to create temp file for {path}: {err}"))?;
        file.write_all(bytes)
            .map_err(|err| format!("failed to write {path}: {err}"))?;
        file.sync_all()
            .map_err(|err| format!("failed to flush {path} to disk: {err}"))?;
    }

    fs::rename(&temp, target).map_err(|err| {
        let _ = fs::remove_file(&temp);
        format!("failed to replace {path}: {err}")
    })?;

    sync_parent_dir(parent);
    Ok(())
}

/// Persist the directory entry changed by `rename`. Best-effort: the file itself is already
/// fsynced, and on Windows a directory handle cannot be fsynced portably, so failure here is
/// logged in debug builds but never turns a successful write into an error.
#[cfg(unix)]
fn sync_parent_dir(parent: &Path) {
    if let Ok(dir) = File::open(parent) {
        if let Err(err) = dir.sync_all() {
            #[cfg(debug_assertions)]
            eprintln!("[vellink] parent dir fsync failed: {err}");
            #[cfg(not(debug_assertions))]
            let _ = err;
        }
    }
}

#[cfg(not(unix))]
fn sync_parent_dir(_parent: &Path) {}

fn write_atomic(target: &Path, contents: &str) -> Result<(), String> {
    write_atomic_bytes(target, contents.as_bytes())
}

/// Error prefix returned when an `expected` snapshot in `fs_write_markdown` does not match disk.
///
/// The frontend compares by content, not mtime (`updatedAt` changes on every keystroke). The IPC
/// layer repeats that check immediately before `rename` to close the TOCTOU window between the
/// frontend's read and this write. A stable machine-readable prefix lets the caller tell a real
/// conflict from any other I/O error without coupling to the message text.
const CAS_CONFLICT_PREFIX: &str = "VELLINK_CAS_CONFLICT";

/// Read the current on-disk text for a compare-and-swap check.
///
/// Missing files count as an empty document: a first write has no content to conflict with.
/// Read failures are treated as "unknown", which is NOT a conflict — we would rather let the
/// write proceed (and let the OS report a genuine I/O error) than silently discard user work
/// because a transient read failed.
fn disk_text_for_cas(target: &Path) -> Option<String> {
    match fs::read_to_string(target) {
        Ok(raw) => Some(normalize_text(raw)),
        Err(_) => None,
    }
}

/// Write Markdown: create parent directories if needed, write a temp file, then rename over the target.
///
/// `expected`, when present, is the text the caller last read/saved. It is checked against the
/// actual disk contents immediately before the rename so an outside edit that landed after the
/// frontend's own check can never be silently overwritten. Passing `None` keeps the plain
/// "just write" behaviour used by imports, exports and document creation.
#[tauri::command]
pub fn fs_write_markdown(
    path: String,
    contents: String,
    expected: Option<String>,
    root: Option<String>,
) -> Result<FsEntry, String> {
    let target = scoped_markdown_path(root.as_deref(), &path)?;
    if let Some(expected_text) = expected {
        let expected_normalized = normalize_text(expected_text);
        let disk = disk_text_for_cas(&target).unwrap_or_default();
        if disk != expected_normalized {
            return Err(format!("{CAS_CONFLICT_PREFIX}: {path}"));
        }
    }
    write_atomic(&target, &contents)?;
    Ok(entry_of(&target))
}

/// Move a file to the trash directory (instead of deleting it) and return the new path.
///
/// `snake_case` is declared explicitly: this is the only underscored argument, so we don't rely
/// on Tauri's default renaming rules. The frontend's field names pass through unchanged, avoiding
/// silent IPC renames that would make "delete" appear to do nothing.
#[tauri::command(rename_all = "snake_case")]
pub fn fs_trash_markdown(
    path: String,
    trash_dir: String,
    root: Option<String>,
) -> Result<String, String> {
    let source = scoped_markdown_path(root.as_deref(), &path)?;
    let trash_path = scoped_path(root.as_deref(), &trash_dir)?;
    fs::create_dir_all(&trash_path)
        .map_err(|err| format!("failed to create trash directory: {err}"))?;

    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let name = source
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "document.md".to_string());

    let mut destination = trash_path.join(format!("{stamp}-{name}"));
    let mut index = 2;
    while destination.exists() {
        destination = trash_path.join(format!("{stamp}-{index}-{name}"));
        index += 1;
    }

    fs::rename(&source, &destination).map_err(|err| format!("failed to move to trash: {err}"))?;
    Ok(to_string_path(&destination))
}

/// Recursively copy a directory (fallback when a rename can't move across volumes).
fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for item in fs::read_dir(src)?.flatten() {
        let from = item.path();
        let to = dst.join(item.file_name());
        if item.file_type()?.is_dir() {
            copy_dir_recursive(&from, &to)?;
        } else {
            fs::copy(&from, &to)?;
        }
    }
    Ok(())
}

/// Move a whole subfolder of the workspace into the trash directory (folder-tree delete).
///
/// Same safety rules as `fs_trash_markdown`: the folder lands in `.vellink-trash/` (recoverable),
/// never deleted outright. Hidden directories are refused so the app can never trash its own
/// bookkeeping (`.vellink-trash` itself, `.vellink-assets`, …).
#[tauri::command(rename_all = "snake_case")]
pub fn fs_trash_folder(
    path: String,
    trash_dir: String,
    root: Option<String>,
) -> Result<String, String> {
    let source = scoped_path(root.as_deref(), &path)?;
    let trash_path = scoped_path(root.as_deref(), &trash_dir)?;
    if !source.is_dir() {
        return Err(format!("not a directory: {path}"));
    }
    let name = source
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();
    if name.is_empty() || name.starts_with('.') {
        return Err(format!("refusing to trash hidden directory: {path}"));
    }
    fs::create_dir_all(&trash_path)
        .map_err(|err| format!("failed to create trash directory: {err}"))?;

    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let mut destination = trash_path.join(format!("{stamp}-{name}"));
    let mut index = 2;
    while destination.exists() {
        destination = trash_path.join(format!("{stamp}-{index}-{name}"));
        index += 1;
    }

    if fs::rename(&source, &destination).is_err() {
        // Cross-volume move: rename fails, so copy everything then delete the original.
        copy_dir_recursive(&source, &destination)
            .map_err(|err| format!("failed to move to trash: {err}"))?;
        fs::remove_dir_all(&source)
            .map_err(|err| format!("failed to remove source after copy: {err}"))?;
    }
    Ok(to_string_path(&destination))
}

#[tauri::command]
pub fn fs_rename_markdown(
    from: String,
    to: String,
    root: Option<String>,
) -> Result<FsEntry, String> {
    let source = scoped_markdown_path(root.as_deref(), &from)?;
    let target = scoped_markdown_path(root.as_deref(), &to)?;
    if target.exists() {
        return Err(format!("target file already exists: {to}"));
    }
    fs::rename(&source, &target).map_err(|err| format!("failed to rename: {err}"))?;
    Ok(entry_of(&target))
}

/// Extensions allowed for exports. `.pdf` is intentionally absent: PDFs are written by the
/// system print dialog, the app does not encode PDFs itself.
const EXPORT_EXTS: [&str; 7] = ["md", "markdown", "html", "htm", "docx", "epub", "odt"];

/// Validate an export target: it must be an absolute path with an allowed extension.
///
/// Kept separate from `markdown_path` on purpose: the workspace only accepts `.md` (so the
/// editor can't open arbitrary files as notes), while exports must be able to write `.html`.
/// Mixing the two allowlists would eventually open the wrong one up.
fn export_target(raw: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(raw);
    if !path.is_absolute() {
        return Err(format!("export path must be absolute: {raw}"));
    }
    let allowed = path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| EXPORT_EXTS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false);
    if !allowed {
        return Err(format!("unsupported export extension: {raw}"));
    }
    Ok(path)
}

/// Write an export file (Markdown / HTML), also atomically.
#[tauri::command]
pub fn export_write_text(path: String, contents: String) -> Result<(), String> {
    let target = export_target(&path)?;
    write_atomic(&target, &contents)
}

/// Export binary formats (DOCX / EPUB / ODT): bytes arrive over IPC and are also written atomically.
#[tauri::command]
pub fn export_write_bytes(path: String, data: Vec<u8>) -> Result<(), String> {
    let target = export_target(&path)?;
    write_atomic_bytes(&target, &data)
}

/// Open the system print dialog.
///
/// PDFs don't use a custom renderer: the system print panel already supports "Save as PDF",
/// and fonts, pagination and CJK line breaking are all left to the platform, which is far more
/// reliable than rebuilding a layout engine in the app.
#[tauri::command]
pub fn export_print(app: tauri::AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    window.print().map_err(|err| format!("failed to open print dialog: {err}"))
}

/// Read images next to a source file when importing Markdown: must be an absolute path with an image extension.
#[tauri::command]
pub fn fs_read_image(path: String) -> Result<Vec<u8>, String> {
    let target = PathBuf::from(&path);
    if !target.is_absolute() {
        return Err(format!("path must be absolute: {path}"));
    }
    let ext = target
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp") {
        return Err(format!("only images may be read: {path}"));
    }
    fs::read(&target).map_err(|err| format!("failed to read image {path}: {err}"))
}

/* ------------------------------ Image assets ------------------------------ */

/// Asset filenames accept only "a plain filename + an image extension".
///
/// The name comes from the frontend's slug + content hash, but anything arriving over IPC is
/// untrusted: separators or `..` could escape the asset directory, a leading dot makes a hidden
/// file, and SVGs can carry scripts, so they are rejected too.
/// A configured folder is one safe path segment below the workspace root.
fn asset_folder(folder: Option<&str>) -> Result<&str, String> {
    let value = folder.unwrap_or(ASSET_DIR);
    if value.is_empty()
        || value.len() > 64
        || value.contains('/')
        || value.contains('\\')
        || value.contains("..")
        || value.chars().any(|c| c.is_control())
    {
        return Err(format!("invalid asset folder: {value}"));
    }
    Ok(value)
}

fn asset_target(root: &str, name: &str, folder: Option<&str>) -> Result<PathBuf, String> {
    let dir = PathBuf::from(root);
    if !dir.is_absolute() {
        return Err(format!("workspace path must be absolute: {root}"));
    }
    let folder = asset_folder(folder)?;
    if name.is_empty()
        || name.len() > 128
        || name.starts_with('.')
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
    {
        return Err(format!("invalid asset filename: {name}"));
    }
    let ext = Path::new(name)
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .unwrap_or_default();
    if !ASSET_EXTS.contains(&ext.as_str()) {
        return Err(format!("unsupported image format: {name}"));
    }
    Ok(dir.join(folder).join(name))
}

/// Write an image and return the relative path used in Markdown.
#[tauri::command]
pub fn fs_write_asset(
    root: String,
    name: String,
    data: Vec<u8>,
    folder: Option<String>,
) -> Result<String, String> {
    if data.len() > MAX_ASSET_BYTES {
        return Err(format!("image exceeds 20 MB ({} bytes)", data.len()));
    }
    let folder = asset_folder(folder.as_deref())?;
    let target = asset_target(&root, &name, Some(folder))?;
    write_atomic_bytes(&target, &data)?;
    Ok(format!("{folder}/{name}"))
}

/// Read an image back when exporting HTML / PDF, handing it to the frontend to convert to a data URI.
#[tauri::command]
pub fn fs_read_asset(root: String, name: String, folder: Option<String>) -> Result<Vec<u8>, String> {
    let target = asset_target(&root, &name, folder.as_deref())?;
    fs::read(&target).map_err(|err| format!("failed to read image {}: {err}", to_string_path(&target)))
}

/// List filenames in the workspace asset directory (names only, no content).
#[tauri::command]
pub fn fs_list_assets(root: String, folder: Option<String>) -> Result<Vec<String>, String> {
    let dir = PathBuf::from(&root).join(asset_folder(folder.as_deref())?);
    if !dir.exists() {
        return Ok(vec![]);
    }
    let mut out = vec![];
    for entry in fs::read_dir(&dir).map_err(|err| format!("failed to list assets: {err}"))? {
        let entry = entry.map_err(|err| format!("failed to list assets: {err}"))?;
        if entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
            if let Some(name) = entry.file_name().to_str() {
                out.push(name.to_string());
            }
        }
    }
    Ok(out)
}

/// Move orphaned assets to the trash (rather than deleting them, so they can be recovered).
#[tauri::command(rename_all = "snake_case")]
pub fn fs_trash_asset(
    root: String,
    name: String,
    trash_dir: String,
    folder: Option<String>,
) -> Result<String, String> {
    let asset = asset_target(&root, &name, folder.as_deref())?;
    fs::create_dir_all(&trash_dir).map_err(|err| format!("failed to create trash directory: {err}"))?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let target = PathBuf::from(&trash_dir).join(format!("{}-{}", stamp, name));
    fs::rename(&asset, &target).map_err(|err| format!("failed to trash asset: {err}"))?;
    Ok(to_string_path(&target))
}

/// Directory watcher for the current workspace; replacing it drops and stops the old one.
#[derive(Default)]
pub struct WatchState(pub Mutex<Option<RecommendedWatcher>>);

/// Start watching a directory (recursively).
///
/// Events carry only paths; the frontend decides whether to read them. A single save can
/// trigger multiple events, so deduplication is left to the frontend. The Rust side does no
/// throttling, avoiding a second set of timing windows on this side.
#[tauri::command]
pub fn fs_watch_start(
    app: tauri::AppHandle,
    state: tauri::State<'_, WatchState>,
    root: String,
) -> Result<(), String> {
    let path = PathBuf::from(&root);
    if !path.is_dir() {
        return Err(format!("directory does not exist: {root}"));
    }

    let mut guard = state
        .0
        .lock()
        .map_err(|_| "watcher state is invalid".to_string())?;
    *guard = None;

    let app_handle = app.clone();
    let mut watcher = notify::recommended_watcher(
        move |result: notify::Result<notify::Event>| {
            let Ok(event) = result else {
                return;
            };
            let changed: Vec<String> = event
                .paths
                .iter()
                .filter(|item| !is_ignored(item) && is_markdown(item))
                .map(|item| to_string_path(item))
                .collect();
            if changed.is_empty() {
                return;
            }
            // Leave a trace in debug builds: on the desktop we can't automate UI clicks, so logs are the only observable evidence
            #[cfg(debug_assertions)]
            eprintln!("[vellink] fs-changed: {changed:?}");
            let _ = app_handle.emit(WATCH_EVENT, changed);
        },
    )
    .map_err(|err| format!("failed to create watcher: {err}"))?;

    watcher
        .watch(&path, RecursiveMode::Recursive)
        .map_err(|err| format!("failed to watch directory {root}: {err}"))?;

    *guard = Some(watcher);
    #[cfg(debug_assertions)]
    eprintln!("[vellink] watching {root}");
    Ok(())
}

#[tauri::command]
pub fn fs_watch_stop(state: tauri::State<'_, WatchState>) -> Result<(), String> {
    let mut guard = state
        .0
        .lock()
        .map_err(|_| "watcher state is invalid".to_string())?;
    *guard = None;
    Ok(())
}

/// Arguments for `explorer` "reveal and select". Kept as a pure helper so the separator stays a
/// distinct argument — bundling it into the path makes `Command` quote the whole token on paths
/// with spaces, which explorer does not recognise as a `/select,` request.
#[cfg_attr(not(windows), allow(dead_code))]
fn explorer_reveal_args(path: &Path) -> Vec<std::ffi::OsString> {
    vec![
        std::ffi::OsString::from("/select,"),
        path.as_os_str().to_os_string(),
    ]
}

/// Reveal a file in the system file manager (select it on macOS, open its directory elsewhere).
#[tauri::command]
pub fn fs_reveal(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);

    #[cfg(target_os = "macos")]
    let mut command = {
        let mut cmd = std::process::Command::new("open");
        cmd.arg("-R").arg(&target);
        cmd
    };

    #[cfg(target_os = "windows")]
    let mut command = {
        let mut cmd = std::process::Command::new("explorer");
        cmd.args(explorer_reveal_args(&target));
        cmd
    };

    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let dir = target
            .parent()
            .map(|parent| parent.to_path_buf())
            .unwrap_or_else(|| target.clone());
        let mut cmd = std::process::Command::new("xdg-open");
        cmd.arg(&dir);
        cmd
    };

    command
        .spawn()
        .map(|_| ())
        .map_err(|err| format!("failed to open file manager: {err}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("vellink-test-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn accepts_export_extensions_only() {
        // Build absolute paths from the platform temp dir: `/tmp/...` is not absolute on Windows.
        let abs = |name: &str| to_string_path(&temp_dir("export").join(name));
        assert!(export_target(&abs("note.md")).is_ok());
        assert!(export_target(&abs("note.MARKDOWN")).is_ok());
        assert!(export_target(&abs("report.html")).is_ok());
        assert!(export_target(&abs("report.HTM")).is_ok());
        // PDFs are written by the system print panel, not encoded by the app
        assert!(export_target(&abs("report.pdf")).is_err());
        assert!(export_target(&abs("run.sh")).is_err());
        assert!(export_target(&abs("noext")).is_err());
        // Always reject relative paths: export paths must come from a save dialog
        assert!(export_target("note.md").is_err());
    }

    #[test]
    fn writes_export_atomically() {
        let dir = temp_dir("export-write");
        let target = dir.join("export.html");
        export_target(target.to_str().unwrap()).unwrap();
        write_atomic(&target, "<h1>hi</h1>").unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "<h1>hi</h1>");
        // Overwrite: no temp files should remain
        write_atomic(&target, "<h1>bye</h1>").unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "<h1>bye</h1>");
        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|entry| entry.file_name().to_string_lossy().ends_with(".vellink.tmp"))
            .collect();
        assert!(leftovers.is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn concurrent_writes_do_not_clobber_each_other() {
        let dir = temp_dir("concurrent-atomic");
        let target = dir.join("shared.md");

        // Eight writers race on the same target. Each payload is internally consistent: if two
        // writers shared a temp path, the final file would be a mix of two versions, or a writer
        // would fail with "temp file in use" on Windows.
        let mut handles = Vec::new();
        for i in 0..8 {
            let path = target.clone();
            handles.push(std::thread::spawn(move || {
                let body = format!("# version {i}\n{}", format!("line-{i}\n").repeat(500));
                write_atomic(&path, &body)
            }));
        }
        for handle in handles {
            handle.join().expect("writer panicked").expect("writer failed");
        }

        let content = fs::read_to_string(&target).unwrap();
        let version: usize = content
            .lines()
            .next()
            .and_then(|line| line.strip_prefix("# version "))
            .and_then(|value| value.parse().ok())
            .expect("final file has a complete header");
        let expected_line = format!("line-{version}");
        assert!(
            content.lines().skip(1).all(|line| line == expected_line),
            "final file must come from a single writer, not interleaved temp writes"
        );

        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|entry| entry.file_name().to_string_lossy().ends_with(".vellink.tmp"))
            .collect();
        assert!(leftovers.is_empty(), "no temp files should survive concurrent writes");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn recognizes_markdown_extensions() {
        assert!(is_markdown(Path::new("/tmp/a.md")));
        assert!(is_markdown(Path::new("/tmp/a.MARKDOWN")));
        assert!(!is_markdown(Path::new("/tmp/a.txt")));
        assert!(!is_markdown(Path::new("/tmp/md")));
    }

    #[test]
    fn normalizes_bom_and_newlines() {
        assert_eq!(normalize_text("\u{feff}# a\r\n\r\nb".to_string()), "# a\n\nb");
        assert_eq!(normalize_text("a\rb".to_string()), "a\nb");
    }

    #[test]
    fn rejects_non_markdown_and_relative_paths() {
        let abs = |name: &str| to_string_path(&temp_dir("mdpath").join(name));
        assert!(markdown_path("notes/a.md").is_err());
        assert!(markdown_path(&abs("a.txt")).is_err());
        assert!(markdown_path(&abs("a.md")).is_ok());
    }

    #[test]
    fn rejects_paths_outside_the_workspace_root() {
        let root = temp_dir("scope-root");
        let outside = temp_dir("scope-outside");
        let root_arg = to_string_path(&root);

        // A file inside the root is accepted, including one that does not exist yet (new doc).
        let inside = to_string_path(&root.join("notes").join("new.md"));
        assert!(scoped_markdown_path(Some(&root_arg), &inside).is_ok());

        // A real .md outside the root is rejected for every mutating command, even though it
        // passes the old extension/absolute checks.
        let outside_file = outside.join("secret.md");
        fs::write(&outside_file, "# secret").unwrap();
        let outside_arg = to_string_path(&outside_file);
        assert!(scoped_markdown_path(Some(&root_arg), &outside_arg).is_err());
        assert!(fs_read_markdown(outside_arg.clone(), Some(root_arg.clone())).is_err());
        assert!(fs_write_markdown(outside_arg.clone(), "# evil".into(), None, Some(root_arg.clone()))
            .is_err());
        assert!(fs_trash_markdown(
            outside_arg.clone(),
            to_string_path(&root.join(".vellink-trash")),
            Some(root_arg.clone())
        )
        .is_err());
        assert!(fs_rename_markdown(
            outside_arg,
            to_string_path(&root.join("moved.md")),
            Some(root_arg.clone())
        )
        .is_err());
        // The outside file was never touched.
        assert_eq!(fs::read_to_string(&outside_file).unwrap(), "# secret");

        // `..` traversal that resolves back inside is fine; traversal that escapes is refused.
        let via_dotdot = to_string_path(&root.join("notes").join("..").join("ok.md"));
        assert!(scoped_markdown_path(Some(&root_arg), &via_dotdot).is_ok());
        let escape = to_string_path(&root.join("..").join("scope-outside").join("secret.md"));
        assert!(scoped_markdown_path(Some(&root_arg), &escape).is_err());

        // A trash directory outside the root is refused too.
        let inside_file = root.join("note.md");
        fs_write_markdown(to_string_path(&inside_file), "# n".into(), None, None).unwrap();
        assert!(fs_trash_markdown(
            to_string_path(&inside_file),
            to_string_path(&outside),
            Some(root_arg.clone())
        )
        .is_err());

        // `None` keeps the legacy behavior for the legitimate dialog-import read path.
        assert!(fs_read_markdown(to_string_path(&inside_file), None).is_ok());

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn writes_lists_and_trashes() {
        let root = temp_dir("fs");
        let nested = root.join("notes").join("deep.md");
        let entry = fs_write_markdown(
            to_string_path(&nested),
            "# Deep\n\nbody".into(),
            None,
            None,
        )
        .unwrap();
        assert_eq!(entry.name, "deep.md");
        assert!(entry.modified > 0);
        assert_eq!(
            fs_read_markdown(to_string_path(&nested), None).unwrap(),
            "# Deep\n\nbody"
        );

        // Temp files should not remain
        let leftovers: Vec<_> = fs::read_dir(root.join("notes"))
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().contains("vellink.tmp"))
            .collect();
        assert!(leftovers.is_empty());

        let listed = fs_list_markdown(to_string_path(&root)).unwrap();
        assert_eq!(listed.len(), 1);

        let trashed = fs_trash_markdown(
            to_string_path(&nested),
            to_string_path(&root.join(".vellink-trash")),
            None,
        )
        .unwrap();
        assert!(Path::new(&trashed).exists());
        assert!(!nested.exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn cas_write_refuses_stale_expected_and_accepts_matching_one() {
        let dir = temp_dir("cas");
        let path = to_string_path(&dir.join("note.md"));

        // First write (no file on disk) with an empty expected snapshot succeeds.
        fs_write_markdown(path.clone(), "# v1".into(), Some(String::new()), None).unwrap();
        assert_eq!(fs_read_markdown(path.clone(), None).unwrap(), "# v1");

        // A stale snapshot is refused with a machine-readable marker; the file is untouched.
        let err = fs_write_markdown(path.clone(), "# v2 stale".into(), Some("# old".into()), None)
            .expect_err("stale expected must be refused");
        assert!(err.starts_with(CAS_CONFLICT_PREFIX), "unexpected error: {err}");
        assert_eq!(fs_read_markdown(path.clone(), None).unwrap(), "# v1");

        // An outside edit between read and write is caught even though the caller "knows" v1.
        fs::write(&dir.join("note.md"), "# outside\r\n").unwrap();
        let err = fs_write_markdown(path.clone(), "# v2".into(), Some("# v1".into()), None)
            .expect_err("outside edit must be refused");
        assert!(err.starts_with(CAS_CONFLICT_PREFIX));
        assert_eq!(fs_read_markdown(path.clone(), None).unwrap().trim_end(), "# outside");

        // Matching expected (CRLF on disk normalizes to LF, as the frontend sees it) succeeds.
        fs_write_markdown(path.clone(), "# v2".into(), Some("# outside\n".into()), None).unwrap();
        assert_eq!(fs_read_markdown(path.clone(), None).unwrap(), "# v2");

        // No expected means unconditional write (imports / creation / exports).
        fs_write_markdown(path.clone(), "# v3".into(), None, None).unwrap();
        assert_eq!(fs_read_markdown(path, None).unwrap(), "# v3");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn skips_hidden_and_heavy_directories() {
        let root = temp_dir("skip");
        for name in ["node_modules", ".git", "notes"] {
            fs::create_dir_all(root.join(name)).unwrap();
            fs::write(root.join(name).join("x.md"), "# x").unwrap();
        }
        let listed = fs_list_markdown(to_string_path(&root)).unwrap();
        assert_eq!(listed.len(), 1);
        // Compare via Path so Windows `\` and POSIX `/` separators both pass.
        assert!(Path::new(&listed[0].path).ends_with(Path::new("notes").join("x.md")));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn explorer_reveal_keeps_separator_and_path_apart() {
        // `explorer` expects `/select,"C:\my docs\x.md"`. If the separator is bundled with the
        // path, Command quotes the whole token and explorer loses the `/select,` prefix. Two
        // separate arguments let Command quote only the path.
        let path = Path::new("C:\\my docs\\note,一.md");
        let args = explorer_reveal_args(path);
        assert_eq!(args.len(), 2);
        assert_eq!(args[0], std::ffi::OsString::from("/select,"));
        assert_eq!(args[1], path.as_os_str());
    }

    #[test]
    fn ignores_own_noise() {
        assert!(is_ignored(Path::new("/docs/.vellink-trash/1-a.md")));
        assert!(is_ignored(Path::new("/docs/.vellink-locks/ab12.lock")));
        assert!(is_ignored(Path::new("/docs/.a.md.vellink.tmp")));
        assert!(is_ignored(Path::new("/docs/.hidden.md")));
        assert!(!is_ignored(Path::new("/docs/a.md")));
    }

    #[test]
    fn trashes_folder_recursively_and_refuses_hidden_dirs() {
        let root = temp_dir("fs-trash-folder");
        let folder = root.join("notes");
        fs::create_dir_all(folder.join("sub")).unwrap();
        fs::write(folder.join("a.md"), "# a").unwrap();
        fs::write(folder.join("sub").join("b.md"), "# b").unwrap();

        let trash = to_string_path(&root.join(".vellink-trash"));
        // Hidden directories are bookkeeping: never trashable
        assert!(
            fs_trash_folder(to_string_path(&root.join(".vellink-trash")), trash.clone(), None)
                .is_err()
        );

        let moved = fs_trash_folder(to_string_path(&folder), trash.clone(), None).unwrap();
        assert!(Path::new(&moved).is_dir());
        assert!(!folder.exists());
        assert_eq!(fs::read_to_string(Path::new(&moved).join("a.md")).unwrap(), "# a");
        assert_eq!(
            fs::read_to_string(Path::new(&moved).join("sub").join("b.md")).unwrap(),
            "# b"
        );
        // Relative paths are rejected
        assert!(fs_trash_folder("notes".to_string(), trash, None).is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn renames_and_refuses_occupied_target() {
        let root = temp_dir("rename");
        let source = root.join("old.md");
        fs_write_markdown(to_string_path(&source), "# Old".into(), None, None).unwrap();

        let target = root.join("new.md");
        let entry =
            fs_rename_markdown(to_string_path(&source), to_string_path(&target), None).unwrap();
        assert_eq!(entry.name, "new.md");
        assert!(!source.exists());
        assert_eq!(fs_read_markdown(to_string_path(&target), None).unwrap(), "# Old");

        // Reject an existing target; don't overwrite someone else's draft
        fs_write_markdown(to_string_path(&source), "# Created another".into(), None, None).unwrap();
        assert!(fs_rename_markdown(to_string_path(&source), to_string_path(&target), None).is_err());
        assert_eq!(
            fs_read_markdown(to_string_path(&target), None).unwrap(),
            "# Old"
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn watcher_reports_new_markdown_files() {
        let root = temp_dir("watch");
        let (tx, rx) = std::sync::mpsc::channel::<Vec<String>>();

        let mut watcher = notify::recommended_watcher(
            move |result: notify::Result<notify::Event>| {
                let Ok(event) = result else {
                    return;
                };
                let changed: Vec<String> = event
                    .paths
                    .iter()
                    .filter(|item| !is_ignored(item) && is_markdown(item))
                    .map(|item| to_string_path(item))
                    .collect();
                if !changed.is_empty() {
                    let _ = tx.send(changed);
                }
            },
        )
        .unwrap();
        watcher
            .watch(&root, RecursiveMode::Recursive)
            .unwrap();

        let target = root.join("new-file.md");
        fs::write(&target, "# New").unwrap();

        let hits = rx
            .recv_timeout(std::time::Duration::from_secs(10))
            .expect("watcher did not report the newly created Markdown file");
        assert!(hits.iter().any(|path| path.ends_with("new-file.md")));

        drop(watcher);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn asset_names_are_single_safe_files() {
        let dir = temp_dir("asset-name");
        let root = dir.to_str().unwrap();
        assert!(asset_target(root, "shot-a1b2c3d4.png", None).is_ok());
        assert!(asset_target(root, "photo.JPG", None).is_ok());
        // Must not escape the asset directory or masquerade as a hidden file
        assert!(asset_target(root, "../outside.png", None).is_err());
        assert!(asset_target(root, "sub/shot.png", None).is_err());
        assert!(asset_target(root, "..\\windows.png", None).is_err());
        assert!(asset_target(root, ".hidden.png", None).is_err());
        // SVGs can carry scripts, so they are not accepted as images
        assert!(asset_target(root, "x.svg", None).is_err());
        assert!(asset_target(root, "x.exe", None).is_err());
        assert!(asset_target(root, "a.png", Some("../escape")).is_err());
        assert!(asset_target(root, "a.png", Some("nested/folder")).is_err());
        assert!(asset_target("relative/root", "x.png", None).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn writes_and_reads_an_asset_atomically() {
        let dir = temp_dir("asset-write");
        let root = dir.to_str().unwrap();
        let rel = fs_write_asset(root.to_string(), "shot-1234abcd.png".into(), vec![1, 2, 3], None)
            .unwrap();
        assert_eq!(rel, ".vellink-assets/shot-1234abcd.png");
        assert_eq!(
            fs_read_asset(root.to_string(), "shot-1234abcd.png".into(), None).unwrap(),
            vec![1, 2, 3]
        );
        // Overwrite, and leave no temp files behind
        fs_write_asset(root.to_string(), "shot-1234abcd.png".into(), vec![9, 8], None).unwrap();
        assert_eq!(
            fs_read_asset(root.to_string(), "shot-1234abcd.png".into(), None).unwrap(),
            vec![9, 8]
        );
        let rel = fs_write_asset(
            root.to_string(),
            "other-1234abcd.png".into(),
            vec![4, 5],
            Some("images".into()),
        )
        .unwrap();
        assert_eq!(rel, "images/other-1234abcd.png");
        assert_eq!(
            fs_read_asset(root.to_string(), "other-1234abcd.png".into(), Some("images".into()))
                .unwrap(),
            vec![4, 5]
        );
        let leftovers: Vec<_> = fs::read_dir(dir.join(ASSET_DIR))
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().ends_with(".vellink.tmp"))
            .collect();
        assert!(leftovers.is_empty());
        let _ = fs::remove_dir_all(&dir);
    }
}
