use crate::config_store::WorktreeMeta;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use uuid::Uuid;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitChangeFile {
    pub path: String,
    pub status: String,
    pub additions: usize,
    pub deletions: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitChangesSummary {
    pub is_git_repo: bool,
    pub branch: Option<String>,
    pub is_worktree: bool,
    pub base_ref: Option<String>,
    pub base_sha: Option<String>,
    pub files: Vec<GitChangeFile>,
    pub total_additions: usize,
    pub total_deletions: usize,
    pub dirty_working_tree: bool,
}

fn run_git(cwd: &Path, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new("git");
    cmd.args(args).current_dir(cwd);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd
        .output()
        .map_err(|e| format!("Failed to invoke git {:?}: {e}", args))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

fn parse_numstat(output: &str, files: &mut BTreeMap<String, GitChangeFile>, default_status: &str) {
    for line in output.lines() {
        let mut parts = line.split('\t');
        let Some(add_s) = parts.next() else { continue };
        let Some(del_s) = parts.next() else { continue };
        let Some(path) = parts.next() else { continue };
        let add = add_s.parse::<usize>().unwrap_or(0);
        let del = del_s.parse::<usize>().unwrap_or(0);
        let entry = files
            .entry(path.to_string())
            .or_insert_with(|| GitChangeFile {
                path: path.to_string(),
                status: default_status.to_string(),
                additions: 0,
                deletions: 0,
            });
        entry.additions = add;
        entry.deletions = del;
    }
}

pub fn get_changes(
    cwd: &Path,
    worktree_meta: Option<&WorktreeMeta>,
) -> Result<GitChangesSummary, String> {
    if !cwd.is_dir() {
        return Ok(GitChangesSummary {
            is_git_repo: false,
            branch: None,
            is_worktree: worktree_meta.is_some(),
            base_ref: worktree_meta.map(|w| w.base_ref.clone()),
            base_sha: worktree_meta.map(|w| w.base_sha.clone()),
            files: Vec::new(),
            total_additions: 0,
            total_deletions: 0,
            dirty_working_tree: false,
        });
    }

    let is_repo = run_git(cwd, &["rev-parse", "--is-inside-work-tree"])
        .map(|s| s.trim() == "true")
        .unwrap_or(false);
    if !is_repo {
        return Ok(GitChangesSummary {
            is_git_repo: false,
            branch: None,
            is_worktree: false,
            base_ref: None,
            base_sha: None,
            files: Vec::new(),
            total_additions: 0,
            total_deletions: 0,
            dirty_working_tree: false,
        });
    }

    let branch = run_git(cwd, &["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string());
    let porcelain_z = run_git(cwd, &["-c", "core.quotepath=false", "status", "--porcelain", "-z"])
        .unwrap_or_default();
    let dirty_working_tree = !porcelain_z.is_empty();

    let mut files: BTreeMap<String, GitChangeFile> = BTreeMap::new();

    if let Some(wt) = worktree_meta {
        // Combined diff: committed branch turns + uncommitted edits against base_sha
        if let Ok(ns) = run_git(cwd, &["diff", "--numstat", &wt.base_sha]) {
            parse_numstat(&ns, &mut files, "modified");
        }
        if let Ok(ns_name) = run_git(cwd, &["diff", "--name-status", &wt.base_sha]) {
            for line in ns_name.lines() {
                let mut parts = line.split('\t');
                let Some(code) = parts.next() else { continue };
                let Some(path) = parts.next() else { continue };
                let status = match code.chars().next().unwrap_or('M') {
                    'A' => "added",
                    'D' => "deleted",
                    'R' => "renamed",
                    _ => "modified",
                };
                if let Some(item) = files.get_mut(path) {
                    item.status = status.to_string();
                }
            }
        }
    } else {
        // Normal checkout: uncommitted working tree vs HEAD
        if let Ok(ns) = run_git(cwd, &["diff", "--numstat", "HEAD"]) {
            parse_numstat(&ns, &mut files, "modified");
        } else if let Ok(ns) = run_git(cwd, &["diff", "--numstat"]) {
            parse_numstat(&ns, &mut files, "modified");
        }
    }

    // Include untracked files and porcelain -z records (handles renames & UTF-8 filenames cleanly)
    let mut records = porcelain_z.split('\0').peekable();
    while let Some(rec) = records.next() {
        if rec.len() < 4 {
            continue;
        }
        let code = &rec[..2];
        let raw_path = rec[3..].to_string();
        let is_rename_or_copy = code.contains('R') || code.contains('C');
        if is_rename_or_copy {
            // In `status --porcelain -z`, the next NUL token is the original source path
            let _orig = records.next();
        }
        if code == "??" {
            let line_count = fs::read_to_string(cwd.join(&raw_path))
                .map(|c| c.lines().count())
                .unwrap_or(0);
            files.entry(raw_path.clone()).or_insert(GitChangeFile {
                path: raw_path,
                status: "untracked".into(),
                additions: line_count,
                deletions: 0,
            });
        } else if !files.contains_key(&raw_path) {
            let status = if is_rename_or_copy {
                "renamed"
            } else if code.contains('D') {
                "deleted"
            } else if code.contains('A') {
                "added"
            } else {
                "modified"
            };
            files.insert(
                raw_path.clone(),
                GitChangeFile {
                    path: raw_path,
                    status: status.into(),
                    additions: 0,
                    deletions: 0,
                },
            );
        }
    }

    let list: Vec<GitChangeFile> = files.into_values().collect();
    let total_additions = list.iter().map(|f| f.additions).sum();
    let total_deletions = list.iter().map(|f| f.deletions).sum();

    Ok(GitChangesSummary {
        is_git_repo: true,
        branch,
        is_worktree: worktree_meta.is_some(),
        base_ref: worktree_meta.map(|w| w.base_ref.clone()),
        base_sha: worktree_meta.map(|w| w.base_sha.clone()),
        files: list,
        total_additions,
        total_deletions,
        dirty_working_tree,
    })
}

pub fn get_file_diff(
    cwd: &Path,
    file_path: &str,
    base_sha: Option<&str>,
) -> Result<String, String> {
    let rel = Path::new(file_path);
    if rel.is_absolute()
        || rel
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir | std::path::Component::Prefix(_)))
    {
        return Err(format!("Refusing path outside repository: {file_path}"));
    }

    let diff = if let Some(base) = base_sha {
        run_git(cwd, &["-c", "core.quotepath=false", "diff", base, "--", file_path])
            .unwrap_or_default()
    } else {
        run_git(cwd, &["-c", "core.quotepath=false", "diff", "HEAD", "--", file_path])
            .or_else(|_| run_git(cwd, &["-c", "core.quotepath=false", "diff", "--", file_path]))
            .unwrap_or_default()
    };

    if !diff.trim().is_empty() {
        return Ok(diff);
    }

    // Untracked file preview formatted like a unified diff (strictly confined inside cwd)
    let canon_cwd = fs::canonicalize(cwd)
        .map_err(|e| format!("Failed to canonicalize cwd {}: {e}", cwd.display()))?;
    let full = cwd.join(rel);
    if full.is_file() {
        let canon_full = fs::canonicalize(&full)
            .map_err(|e| format!("Failed to canonicalize file {}: {e}", full.display()))?;
        if !canon_full.starts_with(&canon_cwd) {
            return Err(format!("Refusing file outside repository: {file_path}"));
        }
        let content = fs::read_to_string(&canon_full)
            .map_err(|e| format!("Failed to read file {}: {e}", canon_full.display()))?;
        let mut out = format!(
            "--- /dev/null\n+++ b/{file_path}\n@@ -0,0 +1,{} @@\n",
            content.lines().count()
        );
        for line in content.lines().take(500) {
            out.push('+');
            out.push_str(line);
            out.push('\n');
        }
        return Ok(out);
    }

    Ok(String::new())
}

fn sanitize_slug(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('-');
    if trimmed.is_empty() {
        "thread".to_string()
    } else {
        trimmed.chars().take(28).collect()
    }
}

fn ensure_git_info_exclude(repo_root: &Path) -> Result<(), String> {
    let git_dir_raw = run_git(repo_root, &["rev-parse", "--git-common-dir"])?;
    let git_dir_p = PathBuf::from(git_dir_raw.trim());
    let git_dir = if git_dir_p.is_absolute() {
        git_dir_p
    } else {
        repo_root.join(git_dir_p)
    };
    let info_dir = git_dir.join("info");
    fs::create_dir_all(&info_dir)
        .map_err(|e| format!("Failed to create .git/info dir: {e}"))?;
    let exclude_path = info_dir.join("exclude");
    let existing = fs::read_to_string(&exclude_path).unwrap_or_default();
    if !existing.lines().any(|l| l.trim() == ".worktrees/") {
        let mut updated = existing;
        if !updated.is_empty() && !updated.ends_with('\n') {
            updated.push('\n');
        }
        updated.push_str(".worktrees/\n");
        fs::write(&exclude_path, updated)
            .map_err(|e| format!("Failed to update .git/info/exclude: {e}"))?;
    }
    Ok(())
}

pub fn create_worktree(repo_root: &Path, slug: &str) -> Result<WorktreeMeta, String> {
    let top = run_git(repo_root, &["rev-parse", "--show-toplevel"])?;
    let root = PathBuf::from(top.trim());
    let base_sha = run_git(&root, &["rev-parse", "HEAD"])?.trim().to_string();
    let base_ref = run_git(&root, &["rev-parse", "--abbrev-ref", "HEAD"])
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "HEAD".to_string());

    ensure_git_info_exclude(&root)?;

    let short_id = &Uuid::new_v4().simple().to_string()[..6];
    let ts = Utc::now().format("%Y%m%d-%H%M%S").to_string();
    let clean_slug = sanitize_slug(slug);
    let dir_name = format!("quickpi-{ts}-{clean_slug}-{short_id}");
    let branch = format!("quickpi/{clean_slug}-{short_id}");

    let worktrees_parent = root.join(".worktrees");
    fs::create_dir_all(&worktrees_parent)
        .map_err(|e| format!("Failed to create .worktrees directory: {e}"))?;
    let wt_path = worktrees_parent.join(&dir_name);
    let wt_str = wt_path.to_string_lossy().to_string();

    run_git(&root, &["worktree", "add", "-b", &branch, &wt_str, &base_sha])?;

    Ok(WorktreeMeta {
        worktree_path: wt_str,
        parent_repo_path: root.to_string_lossy().to_string(),
        branch,
        base_sha,
        base_ref,
        created_at: Utc::now().to_rfc3339(),
    })
}

pub fn remove_worktree(
    worktree_path: &Path,
    force: bool,
    delete_branch: bool,
) -> Result<(), String> {
    if !worktree_path.exists() {
        return Ok(());
    }
    let branch = run_git(worktree_path, &["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string());
    let common_dir = run_git(worktree_path, &["rev-parse", "--git-common-dir"])
        .map(|s| PathBuf::from(s.trim().to_string()))
        .ok();
    let parent_repo = common_dir
        .as_deref()
        .and_then(|d| {
            let abs = if d.is_absolute() {
                d.to_path_buf()
            } else {
                worktree_path.join(d)
            };
            abs.parent().map(PathBuf::from)
        })
        .unwrap_or_else(|| worktree_path.to_path_buf());

    if !force {
        let porcelain = run_git(worktree_path, &["status", "--porcelain"]).unwrap_or_default();
        if !porcelain.trim().is_empty() {
            return Err("Worktree has uncommitted changes. Pass force=true after explicit confirmation.".to_string());
        }
    }

    let wt_str = worktree_path.to_string_lossy().to_string();
    if force {
        run_git(&parent_repo, &["worktree", "remove", "--force", &wt_str])?;
    } else {
        run_git(&parent_repo, &["worktree", "remove", &wt_str])?;
    }

    if delete_branch {
        if let Some(br) = branch {
            if br.starts_with("quickpi/") {
                let _ = run_git(&parent_repo, &["branch", "-D", &br]);
            }
        }
    }
    Ok(())
}

pub fn list_workspace_files(
    cwd: &Path,
    query: Option<&str>,
    limit: usize,
) -> Result<Vec<String>, String> {
    let q = query.unwrap_or("").trim().to_lowercase();
    let max_items = if limit == 0 { 50 } else { limit };

    let candidates: Vec<String> =
        if let Ok(out) = run_git(cwd, &["ls-files", "--cached", "--others", "--exclude-standard"]) {
            out.lines().map(|l| l.to_string()).collect()
        } else {
            let mut walked = Vec::new();
            walk_bounded(cwd, cwd, &mut walked, 0, 500);
            walked
        };

    let filtered = candidates
        .into_iter()
        .filter(|p| q.is_empty() || p.to_lowercase().contains(&q))
        .take(max_items)
        .collect();
    Ok(filtered)
}

fn walk_bounded(base: &Path, dir: &Path, out: &mut Vec<String>, depth: usize, cap: usize) {
    if depth > 4 || out.len() >= cap {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else { return };
    for entry in rd.flatten() {
        if out.len() >= cap {
            break;
        }
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if matches!(
            name.as_str(),
            ".git" | "node_modules" | "target" | "dist" | ".worktrees"
        ) {
            continue;
        }
        if p.is_dir() {
            walk_bounded(base, &p, out, depth + 1, cap);
        } else if let Ok(rel) = p.strip_prefix(base) {
            out.push(rel.to_string_lossy().replace('\\', "/"));
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFilePreview {
    pub path: String,
    pub content: String,
    pub truncated: bool,
    pub binary: bool,
    pub byte_size: u64,
}

pub fn read_workspace_file_preview(
    cwd: &Path,
    file_path: &str,
    max_bytes: usize,
) -> Result<WorkspaceFilePreview, String> {
    let rel = Path::new(file_path);
    if rel.is_absolute()
        || rel
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir | std::path::Component::Prefix(_)))
    {
        return Err(format!("Refusing path outside workspace: {file_path}"));
    }

    let canon_cwd = fs::canonicalize(cwd)
        .map_err(|e| format!("Failed to canonicalize workspace {}: {e}", cwd.display()))?;
    let full = cwd.join(rel);
    if !full.is_file() {
        return Err(format!("File not found: {file_path}"));
    }
    let canon_full = fs::canonicalize(&full)
        .map_err(|e| format!("Failed to canonicalize file {}: {e}", full.display()))?;
    if !canon_full.starts_with(&canon_cwd) {
        return Err(format!("Refusing file outside workspace: {file_path}"));
    }

    let meta = fs::metadata(&canon_full)
        .map_err(|e| format!("Failed to stat file {}: {e}", canon_full.display()))?;
    let byte_size = meta.len();

    use std::io::Read;
    let mut file = fs::File::open(&canon_full)
        .map_err(|e| format!("Failed to open file {}: {e}", canon_full.display()))?;
    let cap = max_bytes.max(1024);
    let mut raw = Vec::with_capacity((byte_size as usize).min(cap));
    file.by_ref()
        .take((cap + 1) as u64)
        .read_to_end(&mut raw)
        .map_err(|e| format!("Failed to read file {}: {e}", canon_full.display()))?;

    let truncated = raw.len() > cap;
    if truncated {
        raw.truncate(cap);
    }

    // Check first 8 KiB for NUL bytes to detect binary files
    let check_len = raw.len().min(8192);
    if raw[..check_len].contains(&0) {
        return Ok(WorkspaceFilePreview {
            path: file_path.to_string(),
            content: String::new(),
            truncated: false,
            binary: true,
            byte_size,
        });
    }

    let content = String::from_utf8_lossy(&raw).to_string();
    Ok(WorkspaceFilePreview {
        path: file_path.to_string(),
        content,
        truncated,
        binary: false,
        byte_size,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::process::Command;
    use tempfile::tempdir;

    fn git(dir: &Path, args: &[&str]) {
        let st = Command::new("git")
            .args(args)
            .current_dir(dir)
            .output()
            .expect("git must be installed");
        assert!(
            st.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&st.stderr)
        );
    }

    #[test]
    fn test_worktree_create_uses_git_info_exclude_and_tracks_base_sha_diff() {
        let tmp = tempdir().unwrap();
        let repo = tmp.path().join("repo");
        fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "-b", "main"]);
        git(&repo, &["config", "user.name", "Test"]);
        git(&repo, &["config", "user.email", "test@local"]);
        fs::write(repo.join("README.md"), "hello\n").unwrap();
        git(&repo, &["add", "."]);
        git(&repo, &["commit", "-m", "init"]);

        let meta = create_worktree(&repo, "particle").unwrap();
        assert!(!repo.join(".gitignore").exists());
        let exclude = fs::read_to_string(repo.join(".git").join("info").join("exclude")).unwrap();
        assert!(exclude.contains(".worktrees/"));

        let wt_dir = Path::new(&meta.worktree_path);
        fs::write(wt_dir.join("committed.ts"), "export const a = 1;\n").unwrap();
        git(wt_dir, &["add", "committed.ts"]);
        git(wt_dir, &["commit", "-m", "agent commit"]);
        fs::write(wt_dir.join("uncommitted.ts"), "export const b = 2;\n").unwrap();

        let summary = get_changes(wt_dir, Some(&meta)).unwrap();
        assert!(summary.is_worktree);
        assert!(summary.dirty_working_tree);
        let paths: Vec<&str> = summary.files.iter().map(|f| f.path.as_str()).collect();
        assert!(paths.contains(&"committed.ts"));
        assert!(paths.contains(&"uncommitted.ts"));

        assert!(remove_worktree(wt_dir, false, false).is_err());

        fs::remove_file(wt_dir.join("uncommitted.ts")).unwrap();
        remove_worktree(wt_dir, false, false).unwrap();
        assert!(!wt_dir.exists());

        let branches = Command::new("git")
            .args(["branch", "--list", &meta.branch])
            .current_dir(&repo)
            .output()
            .unwrap();
        assert!(String::from_utf8_lossy(&branches.stdout).contains(&meta.branch));
    }

    #[test]
    fn test_get_file_diff_blocks_path_traversal_and_absolute_paths() {
        let tmp = tempdir().unwrap();
        let repo = tmp.path().join("repo");
        fs::create_dir_all(&repo).unwrap();
        let secret = tmp.path().join("secret.txt");
        fs::write(&secret, "TOP_SECRET_TOKEN").unwrap();

        let err_rel = get_file_diff(&repo, "../secret.txt", None);
        assert!(err_rel.is_err(), "relative traversal must be rejected");

        let err_abs = get_file_diff(&repo, secret.to_str().unwrap(), None);
        assert!(err_abs.is_err(), "absolute path outside cwd must be rejected");
    }

    #[test]
    fn test_get_changes_handles_renamed_and_utf8_filenames() {
        let tmp = tempdir().unwrap();
        let repo = tmp.path().join("repo");
        fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "-b", "main"]);
        git(&repo, &["config", "user.name", "Test"]);
        git(&repo, &["config", "user.email", "test@local"]);
        fs::write(repo.join("old.txt"), "hello\n").unwrap();
        git(&repo, &["add", "."]);
        git(&repo, &["commit", "-m", "init"]);

        git(&repo, &["mv", "old.txt", "new.txt"]);
        fs::write(repo.join("星轨.md"), "line1\nline2\n").unwrap();

        let summary = get_changes(&repo, None).unwrap();
        let paths: Vec<&str> = summary.files.iter().map(|f| f.path.as_str()).collect();
        assert!(paths.contains(&"new.txt"), "renamed target should be new.txt, got {:?}", paths);
        assert!(!paths.iter().any(|p| p.contains(" -> ")), "must not leave raw 'old -> new'");
        let utf8_file = summary.files.iter().find(|f| f.path == "星轨.md");
        assert!(utf8_file.is_some(), "UTF-8 filename must not be octal-escaped: {:?}", paths);
        assert_eq!(utf8_file.unwrap().additions, 2);
    }

    #[test]
    fn test_read_workspace_file_preview_confinement_truncation_and_binary() {
        let tmp = tempdir().unwrap();
        let ws = tmp.path().join("ws");
        fs::create_dir_all(ws.join("src")).unwrap();
        fs::write(tmp.path().join("outside.txt"), "SECRET").unwrap();
        fs::write(ws.join("src").join("hello.ts"), "export const x = 42;\n").unwrap();
        fs::write(ws.join("big.txt"), "a".repeat(3000)).unwrap();
        fs::write(ws.join("bin.dat"), b"\x00\x01\x02\x03").unwrap();

        assert!(read_workspace_file_preview(&ws, "../outside.txt", 4096).is_err());

        let ok = read_workspace_file_preview(&ws, "src/hello.ts", 4096).unwrap();
        assert_eq!(ok.content, "export const x = 42;\n");
        assert!(!ok.truncated);
        assert!(!ok.binary);

        let big = read_workspace_file_preview(&ws, "big.txt", 1024).unwrap();
        assert!(big.truncated);
        assert_eq!(big.content.len(), 1024);

        let bin = read_workspace_file_preview(&ws, "bin.dat", 4096).unwrap();
        assert!(bin.binary);
        assert!(bin.content.is_empty());
    }
}
