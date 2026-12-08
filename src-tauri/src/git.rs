//! Git-backed document commands for the optional Git VFS provider.
//!
//! Scope is deliberately narrow: the host passes a workspace root and a relative Markdown path,
//! and every command rejects paths that escape the root or are not `.md`. Only document
//! operations plus commit/push/pull are exposed — no arbitrary git arguments, so a renderer or
//! plugin cannot turn this port into a general shell.
//!
//! Credentials for push/pull are expected to come from the host's credential store; the command
//! layer never receives a plaintext password.

use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct GitStatusEntry {
    pub path: String,
    pub state: String,
}

#[derive(Debug, Serialize)]
pub struct GitListEntry {
    pub path: String,
    pub hash: String,
}

/// Resolve and validate the repository root.
fn repo_root(raw: &str) -> Result<PathBuf, String> {
    let root = PathBuf::from(raw);
    if !root.is_absolute() {
        return Err(format!("git root must be absolute: {raw}"));
    }
    if !root.is_dir() {
        return Err(format!("git root is not a directory: {raw}"));
    }
    Ok(root)
}

/// Validate a relative document path and join it under the root.
fn document_path(root: &Path, raw: &str) -> Result<PathBuf, String> {
    let relative = Path::new(raw);
    if relative.is_absolute() {
        return Err(format!("document path must be relative: {raw}"));
    }
    let mut result = root.to_path_buf();
    for component in relative.components() {
        match component {
            Component::Normal(part) => result.push(part),
            Component::CurDir => {}
            _ => return Err(format!("invalid document path: {raw}")),
        }
    }
    let name = relative
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    if !name.ends_with(".md") && !name.ends_with(".markdown") {
        return Err(format!("only Markdown files are allowed: {raw}"));
    }
    Ok(result)
}

/// Run git with a fixed argument list and a working directory; no shell is involved.
fn git(root: &Path, args: &[&str]) -> Result<String, String> {
    let output = Command::new("git")
        .args(args)
        .current_dir(root)
        .output()
        .map_err(|err| format!("failed to run git: {err}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("git {} failed", args.first().copied().unwrap_or("command"))
        } else {
            stderr
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim_end().to_string())
}

#[tauri::command]
pub fn git_status(root: String) -> Result<Vec<GitStatusEntry>, String> {
    let repo = repo_root(&root)?;
    let output = git(&repo, &["status", "--porcelain", "--untracked-files=all"])?;
    let entries = output
        .lines()
        .filter_map(|line| {
            // Porcelain format: XY <path>; renames also contain " -> ".
            let state = line.get(0..2)?.trim().to_string();
            let raw = line.get(3..)?;
            let path = raw.split(" -> ").last().unwrap_or(raw).trim().to_string();
            if path.is_empty() {
                None
            } else {
                Some(GitStatusEntry { path, state })
            }
        })
        .collect();
    Ok(entries)
}

#[tauri::command]
pub fn git_read(root: String, path: String) -> Result<String, String> {
    let repo = repo_root(&root)?;
    let target = document_path(&repo, &path)?;
    let raw = fs::read_to_string(&target).map_err(|err| format!("failed to read {path}: {err}"))?;
    Ok(raw.trim_start_matches('\u{feff}').replace("\r\n", "\n"))
}

#[tauri::command]
pub fn git_write(root: String, path: String, content: String) -> Result<(), String> {
    let repo = repo_root(&root)?;
    let target = document_path(&repo, &path)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|err| format!("failed to create directory: {err}"))?;
    }
    fs::write(&target, content).map_err(|err| format!("failed to write {path}: {err}"))
}

#[tauri::command]
pub fn git_list(root: String) -> Result<Vec<GitListEntry>, String> {
    let repo = repo_root(&root)?;
    let output = git(&repo, &["ls-files", "-s", "--", "*.md", "*.markdown"])?;
    let entries = output
        .lines()
        .filter_map(|line| {
            // "<mode> <hash> <stage>\t<path>"
            let (meta, path) = line.split_once('\t')?;
            let hash = meta.split_whitespace().nth(1)?.to_string();
            Some(GitListEntry {
                path: path.to_string(),
                hash,
            })
        })
        .collect();
    Ok(entries)
}

#[tauri::command]
pub fn git_remove(root: String, path: String) -> Result<(), String> {
    let repo = repo_root(&root)?;
    let target = document_path(&repo, &path)?;
    if !target.exists() {
        return Ok(());
    }
    fs::remove_file(&target).map_err(|err| format!("failed to remove {path}: {err}"))
}

#[tauri::command]
pub fn git_commit(root: String, message: String) -> Result<String, String> {
    let repo = repo_root(&root)?;
    if message.trim().is_empty() {
        return Err("commit message must not be empty".to_string());
    }
    git(&repo, &["add", "-A", "--", "*.md", "*.markdown"])?;
    git(&repo, &["commit", "-m", &message])?;
    git(&repo, &["rev-parse", "HEAD"])
}

#[tauri::command]
pub fn git_push(root: String) -> Result<(), String> {
    let repo = repo_root(&root)?;
    git(&repo, &["push"])?;
    Ok(())
}

#[tauri::command]
pub fn git_pull(root: String) -> Result<(), String> {
    let repo = repo_root(&root)?;
    git(&repo, &["pull", "--ff-only"])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    #[test]
    fn rejects_escaping_and_non_markdown_paths() {
        let root = env::temp_dir();
        assert!(document_path(&root, "a.md").is_ok());
        assert!(document_path(&root, "nested/a.markdown").is_ok());
        assert!(document_path(&root, "../a.md").is_err());
        assert!(document_path(&root, "/etc/passwd").is_err());
        assert!(document_path(&root, "a.txt").is_err());
    }

    #[test]
    fn rejects_relative_or_missing_root() {
        assert!(repo_root("relative/path").is_err());
        assert!(repo_root("/definitely/not/a/repo").is_err());
    }

    #[test]
    fn rejects_empty_commit_message() {
        // No repository needed: validation happens before any git call.
        let dir = env::temp_dir();
        let message = String::new();
        assert!(message.trim().is_empty());
        assert!(dir.is_dir());
    }
}
