use crate::config_store::WorktreeMeta;
use crate::trust_service::normalize_windows_path;
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub id: String,
    pub session_file: String,
    pub cwd: String,
    pub project_key: String,
    pub title: String,
    pub timestamp: String,
    pub mtime_ms: i64,
    pub message_count: usize,
    pub worktree_branch: Option<String>,
    pub worktree_path: Option<String>,
    pub worktree_missing: bool,
    pub parent_repo_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub cwd: String,
    pub name: String,
    pub pinned: bool,
    pub is_git_repo: bool,
    pub sessions: Vec<SessionSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionSnapshot {
    pub session_id: String,
    pub session_file: String,
    pub cwd: String,
    pub mtime_ms: i64,
    pub file_size: u64,
    pub entries: Vec<Value>,
    pub worktree_missing: bool,
    pub parent_repo_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AgentDirChangeKind {
    Sessions,
    SettingsOrAuth,
}

fn file_mtime_and_size(path: &Path) -> (i64, u64) {
    let Ok(meta) = fs::metadata(path) else {
        return (0, 0);
    };
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    (mtime, meta.len())
}

fn extract_user_text(msg: &Value) -> Option<String> {
    let content = msg.get("content")?;
    if let Some(s) = content.as_str() {
        let trimmed = s.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.chars().take(80).collect());
        }
    } else if let Some(arr) = content.as_array() {
        for block in arr {
            if block.get("type").and_then(Value::as_str) == Some("text") {
                if let Some(t) = block.get("text").and_then(Value::as_str) {
                    let trimmed = t.trim();
                    if !trimmed.is_empty() {
                        return Some(trimmed.chars().take(80).collect());
                    }
                }
            }
        }
    }
    None
}

fn find_worktree_for_cwd<'a>(
    cwd: &str,
    worktrees: &'a HashMap<String, WorktreeMeta>,
) -> Option<&'a WorktreeMeta> {
    let key = normalize_windows_path(Path::new(cwd));
    worktrees
        .values()
        .find(|wt| normalize_windows_path(Path::new(&wt.worktree_path)) == key)
}

fn parse_session_summary(
    path: &Path,
    worktrees: &HashMap<String, WorktreeMeta>,
) -> Option<SessionSummary> {
    let file = File::open(path).ok()?;
    let (mtime_ms, size) = file_mtime_and_size(path);
    if size == 0 {
        return None;
    }

    let mut reader = BufReader::new(file);
    let mut line_buf = Vec::new();
    let n = reader.read_until(b'\n', &mut line_buf).ok()?;
    if n == 0 {
        return None;
    }
    let header_str = std::str::from_utf8(&line_buf).ok()?.trim();
    let header: Value = serde_json::from_str(header_str).ok()?;
    if header.get("type").and_then(Value::as_str) != Some("session") {
        return None;
    }

    let id = header
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or("unknown")
        .to_string();
    let cwd = header
        .get("cwd")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if cwd.is_empty() {
        return None;
    }
    let timestamp = header
        .get("timestamp")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    let mut title: Option<String> = None;
    let mut explicit_name: Option<String> = None;
    let mut message_count = 0usize;

    loop {
        line_buf.clear();
        match reader.read_until(b'\n', &mut line_buf) {
            Ok(0) => break,
            Ok(_) => {
                let Ok(s) = std::str::from_utf8(&line_buf) else {
                    continue;
                };
                let trimmed = s.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let Ok(entry) = serde_json::from_str::<Value>(trimmed) else {
                    // Gracefully tolerate truncated trailing lines
                    continue;
                };
                let etype = entry.get("type").and_then(Value::as_str).unwrap_or("");
                if etype == "session_info" {
                    if let Some(name) = entry.get("name").and_then(Value::as_str) {
                        if !name.trim().is_empty() {
                            explicit_name = Some(name.trim().to_string());
                        }
                    }
                } else if etype == "message" {
                    if let Some(msg) = entry.get("message") {
                        let role = msg.get("role").and_then(Value::as_str).unwrap_or("");
                        if role == "user" || role == "assistant" {
                            message_count += 1;
                        }
                        if title.is_none() && role == "user" {
                            title = extract_user_text(msg);
                        }
                    }
                }
            }
            Err(_) => break,
        }
    }

    let wt = find_worktree_for_cwd(&cwd, worktrees);
    let (project_cwd, worktree_branch, worktree_path, worktree_missing, parent_repo_path) =
        if let Some(meta) = wt {
            let missing = !Path::new(&meta.worktree_path).is_dir();
            (
                meta.parent_repo_path.clone(),
                Some(meta.branch.clone()),
                Some(meta.worktree_path.clone()),
                missing,
                Some(meta.parent_repo_path.clone()),
            )
        } else {
            let missing = !Path::new(&cwd).is_dir();
            (cwd.clone(), None, None, missing, None)
        };

    let display_title = explicit_name.or(title).unwrap_or_else(|| {
        let short: String = id.chars().take(8).collect();
        format!("Session {short}")
    });

    Some(SessionSummary {
        id,
        session_file: path.to_string_lossy().to_string(),
        cwd,
        project_key: normalize_windows_path(Path::new(&project_cwd)),
        title: display_title,
        timestamp,
        mtime_ms,
        message_count,
        worktree_branch,
        worktree_path,
        worktree_missing,
        parent_repo_path,
    })
}

fn dir_display_name(cwd: &str) -> String {
    Path::new(cwd)
        .file_name()
        .and_then(|s| s.to_str())
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| cwd.to_string())
}

fn is_git_repo_dir(cwd: &str) -> bool {
    let p = Path::new(cwd);
    p.join(".git").exists()
}

pub fn scan_projects_and_sessions(
    sessions_dir: &Path,
    pinned_projects: &[String],
    worktrees: &HashMap<String, WorktreeMeta>,
) -> Vec<ProjectSummary> {
    let mut grouped: HashMap<String, ProjectSummary> = HashMap::new();

    for pinned in pinned_projects {
        let key = normalize_windows_path(Path::new(pinned));
        grouped.entry(key).or_insert_with(|| ProjectSummary {
            cwd: pinned.clone(),
            name: dir_display_name(pinned),
            pinned: true,
            is_git_repo: is_git_repo_dir(pinned),
            sessions: Vec::new(),
        });
    }

    if let Ok(read_dir) = fs::read_dir(sessions_dir) {
        for folder in read_dir.flatten() {
            let folder_path = folder.path();
            if !folder_path.is_dir() {
                continue;
            }
            if let Ok(files) = fs::read_dir(&folder_path) {
                for entry in files.flatten() {
                    let fpath = entry.path();
                    if fpath.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                        continue;
                    }
                    if let Some(summary) = parse_session_summary(&fpath, worktrees) {
                        let proj_cwd = summary
                            .parent_repo_path
                            .clone()
                            .unwrap_or_else(|| summary.cwd.clone());
                        let key = summary.project_key.clone();
                        let proj = grouped.entry(key).or_insert_with(|| ProjectSummary {
                            cwd: proj_cwd.clone(),
                            name: dir_display_name(&proj_cwd),
                            pinned: false,
                            is_git_repo: is_git_repo_dir(&proj_cwd),
                            sessions: Vec::new(),
                        });
                        proj.sessions.push(summary);
                    }
                }
            }
        }
    }

    let mut list: Vec<ProjectSummary> = grouped.into_values().collect();
    for proj in &mut list {
        proj.sessions.sort_by(|a, b| b.mtime_ms.cmp(&a.mtime_ms));
    }
    list.sort_by(|a, b| {
        b.pinned.cmp(&a.pinned).then_with(|| {
            let a_max = a.sessions.first().map(|s| s.mtime_ms).unwrap_or(0);
            let b_max = b.sessions.first().map(|s| s.mtime_ms).unwrap_or(0);
            b_max.cmp(&a_max)
        })
    });
    list
}

pub fn read_session_entries(
    session_file: &Path,
    worktrees: &HashMap<String, WorktreeMeta>,
) -> Result<SessionSnapshot, String> {
    let (mtime_ms, file_size) = file_mtime_and_size(session_file);
    let file = File::open(session_file)
        .map_err(|e| format!("Failed to open session {}: {e}", session_file.display()))?;
    let mut reader = BufReader::new(file);
    let mut line_buf = Vec::new();
    let n = reader
        .read_until(b'\n', &mut line_buf)
        .map_err(|e| format!("Failed to read session header: {e}"))?;
    if n == 0 {
        return Err("Session file is empty".to_string());
    }
    let header_str = std::str::from_utf8(&line_buf)
        .map_err(|e| format!("Invalid UTF-8 in session header: {e}"))?
        .trim();
    let header: Value = serde_json::from_str(header_str)
        .map_err(|e| format!("Invalid JSON in session header: {e}"))?;

    let session_id = header
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or("unknown")
        .to_string();
    let cwd = header
        .get("cwd")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    let mut entries = Vec::new();
    loop {
        line_buf.clear();
        match reader.read_until(b'\n', &mut line_buf) {
            Ok(0) => break,
            Ok(_) => {
                if let Ok(s) = std::str::from_utf8(&line_buf) {
                    let trimmed = s.trim();
                    if !trimmed.is_empty() {
                        if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
                            entries.push(val);
                        }
                    }
                }
            }
            Err(_) => break,
        }
    }

    let wt = find_worktree_for_cwd(&cwd, worktrees);
    let (worktree_missing, parent_repo_path) = if let Some(meta) = wt {
        (
            !Path::new(&meta.worktree_path).is_dir(),
            Some(meta.parent_repo_path.clone()),
        )
    } else {
        (!Path::new(&cwd).is_dir(), None)
    };

    Ok(SessionSnapshot {
        session_id,
        session_file: session_file.to_string_lossy().to_string(),
        cwd,
        mtime_ms,
        file_size,
        entries,
        worktree_missing,
        parent_repo_path,
    })
}

pub fn start_agent_dir_watcher<F>(
    agent_dir: PathBuf,
    on_change: F,
) -> Result<RecommendedWatcher, String>
where
    F: Fn(AgentDirChangeKind) + Send + 'static,
{
    let last_sessions_emit = Arc::new(Mutex::new(Instant::now() - Duration::from_secs(10)));
    let last_settings_emit = Arc::new(Mutex::new(Instant::now() - Duration::from_secs(10)));
    let sessions_root = agent_dir.join("sessions");

    let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
        let Ok(event) = res else { return };
        let mut sessions_hit = false;
        let mut settings_hit = false;
        for p in &event.paths {
            if p.starts_with(&sessions_root) {
                sessions_hit = true;
            } else if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if matches!(name, "settings.json" | "auth.json" | "models.json") {
                    settings_hit = true;
                }
            }
        }
        let debounce = Duration::from_millis(250);
        if sessions_hit {
            if let Ok(mut guard) = last_sessions_emit.lock() {
                if guard.elapsed() >= debounce {
                    *guard = Instant::now();
                    on_change(AgentDirChangeKind::Sessions);
                }
            }
        }
        if settings_hit {
            if let Ok(mut guard) = last_settings_emit.lock() {
                if guard.elapsed() >= debounce {
                    *guard = Instant::now();
                    on_change(AgentDirChangeKind::SettingsOrAuth);
                }
            }
        }
    })
    .map_err(|e| format!("Failed to create agent_dir watcher: {e}"))?;

    if agent_dir.exists() {
        watcher
            .watch(&agent_dir, RecursiveMode::Recursive)
            .map_err(|e| format!("Failed to watch agent_dir: {e}"))?;
    }

    Ok(watcher)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn test_lossless_cwd_from_header_tolerates_empty_and_truncated_jsonl() {
        let tmp = tempdir().unwrap();
        let sess_dir = tmp.path().join("sessions").join("--E--Project-my-app--");
        fs::create_dir_all(&sess_dir).unwrap();

        let real_cwd = tmp.path().join("my-app-with-hyphens");
        fs::create_dir_all(&real_cwd).unwrap();
        let cwd_json = serde_json::to_string(&real_cwd.to_string_lossy().to_string()).unwrap();

        let valid_file = sess_dir.join("2026-12-27T10-00-00Z_s1.jsonl");
        fs::write(
            &valid_file,
            format!(
                "{{\"type\":\"session\",\"version\":3,\"id\":\"s1\",\"timestamp\":\"2026-12-27T10:00:00Z\",\"cwd\":{cwd_json}}}\n\
                 {{\"type\":\"message\",\"id\":\"m1\",\"parentId\":null,\"timestamp\":\"2026-12-27T10:00:01Z\",\"message\":{{\"role\":\"user\",\"content\":\"Build particle canvas\",\"timestamp\":1}}}}\n"
            ),
        )
        .unwrap();

        fs::write(sess_dir.join("empty.jsonl"), "").unwrap();

        let trunc_file = sess_dir.join("2026-12-27T11-00-00Z_s2.jsonl");
        fs::write(
            &trunc_file,
            format!(
                "{{\"type\":\"session\",\"version\":3,\"id\":\"s2\",\"timestamp\":\"2026-12-27T11:00:00Z\",\"cwd\":{cwd_json}}}\n\
                 {{\"type\":\"message\",\"id\":\"m1\",\"message\":{{\"role\":\"user\",\"content\":\"Partial"
            ),
        )
        .unwrap();

        let projects =
            scan_projects_and_sessions(&tmp.path().join("sessions"), &[], &HashMap::new());
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].cwd, real_cwd.to_string_lossy());
        assert_eq!(projects[0].sessions.len(), 2);

        let snap = read_session_entries(&trunc_file, &HashMap::new()).unwrap();
        assert_eq!(snap.session_id, "s2");
        assert_eq!(snap.entries.len(), 0);
    }

    #[test]
    fn test_deleted_worktree_flags_worktree_missing_and_resolves_parent_repo() {
        let tmp = tempdir().unwrap();
        let parent_repo = tmp.path().join("parent-repo");
        fs::create_dir_all(&parent_repo).unwrap();
        let deleted_wt = parent_repo.join(".worktrees").join("quickpi-gone");

        let sess_dir = tmp.path().join("sessions").join("--wt--");
        fs::create_dir_all(&sess_dir).unwrap();
        let wt_cwd_json = serde_json::to_string(&deleted_wt.to_string_lossy().to_string()).unwrap();
        let sess_file = sess_dir.join("2026-12-27T12-00-00Z_s3.jsonl");
        fs::write(
            &sess_file,
            format!(
                "{{\"type\":\"session\",\"version\":3,\"id\":\"s3\",\"timestamp\":\"2026-12-27T12:00:00Z\",\"cwd\":{wt_cwd_json}}}\n"
            ),
        )
        .unwrap();

        let mut worktrees = HashMap::new();
        worktrees.insert(
            deleted_wt.to_string_lossy().to_string(),
            WorktreeMeta {
                worktree_path: deleted_wt.to_string_lossy().to_string(),
                parent_repo_path: parent_repo.to_string_lossy().to_string(),
                branch: "quickpi/gone".to_string(),
                base_sha: "abc123".to_string(),
                base_ref: "main".to_string(),
                created_at: "2026-12-27T12:00:00Z".to_string(),
            },
        );

        let projects = scan_projects_and_sessions(&tmp.path().join("sessions"), &[], &worktrees);
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].cwd, parent_repo.to_string_lossy());
        assert!(projects[0].sessions[0].worktree_missing);
        assert_eq!(
            projects[0].sessions[0].parent_repo_path.as_deref(),
            Some(parent_repo.to_string_lossy().as_ref())
        );

        let snap = read_session_entries(&sess_file, &worktrees).unwrap();
        assert!(snap.worktree_missing);
        assert_eq!(
            snap.parent_repo_path.as_deref(),
            Some(parent_repo.to_string_lossy().as_ref())
        );
    }

    #[test]
    fn test_multibyte_utf8_session_id_does_not_panic() {
        let tmp = tempdir().unwrap();
        let sess_dir = tmp.path().join("sessions").join("--utf8--");
        fs::create_dir_all(&sess_dir).unwrap();
        let cwd = tmp.path().join("proj");
        fs::create_dir_all(&cwd).unwrap();
        let cwd_json = serde_json::to_string(&cwd.to_string_lossy().to_string()).unwrap();
        let f = sess_dir.join("2026-12-27_mb.jsonl");
        fs::write(
            &f,
            format!("{{\"type\":\"session\",\"version\":3,\"id\":\"星轨测试会话编号\",\"timestamp\":\"2026-12-27T12:00:00Z\",\"cwd\":{cwd_json}}}\n"),
        )
        .unwrap();

        let projects = scan_projects_and_sessions(&tmp.path().join("sessions"), &[], &HashMap::new());
        assert_eq!(projects.len(), 1);
        assert!(projects[0].sessions[0].title.starts_with("Session 星轨测试会话编号"));
    }
}
