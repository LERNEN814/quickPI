use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TrustEvaluationStatus {
    NoProtectedResources,
    Approved,
    Denied,
    NeedsPrompt,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrustCheckResult {
    pub status: TrustEvaluationStatus,
    pub canonical_path: String,
    pub source: Option<String>,
    pub resources: Vec<String>,
}

pub fn normalize_windows_path(p: &Path) -> String {
    let resolved = fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let mut s = resolved.to_string_lossy().to_string();
    if let Some(stripped) = s.strip_prefix(r"\\?\UNC\") {
        s = format!(r"\\{stripped}");
    } else if let Some(stripped) = s.strip_prefix(r"\\?\") {
        s = stripped.to_string();
    }
    #[cfg(windows)]
    {
        s = s.replace('/', "\\");
        while s.len() > 3 && s.ends_with('\\') {
            s.pop();
        }
        s.to_lowercase()
    }
    #[cfg(not(windows))]
    {
        while s.len() > 1 && s.ends_with('/') {
            s.pop();
        }
        s
    }
}

fn ancestor_keys(cwd: &Path) -> Vec<String> {
    let resolved = fs::canonicalize(cwd).unwrap_or_else(|_| cwd.to_path_buf());
    let mut keys = Vec::new();
    let mut current = Some(resolved.as_path());
    while let Some(dir) = current {
        keys.push(normalize_windows_path(dir));
        current = dir.parent();
    }
    keys
}

pub fn detect_protected_resources(cwd: &Path) -> Vec<String> {
    let mut found = Vec::new();
    let dot_pi = cwd.join(".pi");
    let pi_checks = [
        ("settings.json", ".pi/settings.json", false),
        ("mcp.json", ".pi/mcp.json", false),
        ("SYSTEM.md", ".pi/SYSTEM.md", false),
        ("APPEND_SYSTEM.md", ".pi/APPEND_SYSTEM.md", false),
        ("extensions", ".pi/extensions", true),
        ("skills", ".pi/skills", true),
        ("prompts", ".pi/prompts", true),
        ("themes", ".pi/themes", true),
    ];
    for (rel, label, is_dir) in pi_checks {
        let p = dot_pi.join(rel);
        if (is_dir && p.is_dir()) || (!is_dir && p.is_file()) {
            found.push(label.to_string());
        }
    }

    // Check project .agents/skills in cwd or any ancestor directory, stopping before user home (~/.agents/skills is user-global, not project-local)
    let home_key = dirs::home_dir().map(|h| normalize_windows_path(&h));
    let resolved = fs::canonicalize(cwd).unwrap_or_else(|_| cwd.to_path_buf());
    let mut current = Some(resolved.as_path());
    while let Some(dir) = current {
        if home_key.as_deref() == Some(normalize_windows_path(dir).as_str()) {
            break;
        }
        let skills = dir.join(".agents").join("skills");
        if skills.is_dir() {
            if dir == resolved.as_path() {
                found.push(".agents/skills".to_string());
            } else {
                found.push(format!("{} (.agents/skills)", dir.display()));
            }
            break;
        }
        current = dir.parent();
    }

    found
}

fn read_cli_trust_map(agent_dir: &Path) -> HashMap<String, bool> {
    let trust_path = agent_dir.join("trust.json");
    let Ok(raw) = fs::read_to_string(trust_path) else {
        return HashMap::new();
    };
    let clean = raw.trim_start_matches('\u{feff}');
    let Ok(Value::Object(map)) = serde_json::from_str::<Value>(clean) else {
        return HashMap::new();
    };
    let mut normalized = HashMap::new();
    for (k, v) in map {
        if let Some(b) = v.as_bool() {
            normalized.insert(normalize_windows_path(Path::new(&k)), b);
        }
    }
    normalized
}

pub fn evaluate_project_trust(
    cwd: &Path,
    agent_dir: &Path,
    quickpi_trust: &HashMap<String, bool>,
) -> TrustCheckResult {
    let canonical_path = normalize_windows_path(cwd);
    let resources = detect_protected_resources(cwd);
    if resources.is_empty() {
        return TrustCheckResult {
            status: TrustEvaluationStatus::NoProtectedResources,
            canonical_path,
            source: None,
            resources,
        };
    }

    let mut normalized_qp = HashMap::new();
    for (k, v) in quickpi_trust {
        normalized_qp.insert(normalize_windows_path(Path::new(k)), *v);
    }
    let cli_trust = read_cli_trust_map(agent_dir);

    for anc in ancestor_keys(cwd) {
        if let Some(&approved) = normalized_qp.get(&anc) {
            return TrustCheckResult {
                status: if approved {
                    TrustEvaluationStatus::Approved
                } else {
                    TrustEvaluationStatus::Denied
                },
                canonical_path,
                source: Some("quickpi_config".to_string()),
                resources,
            };
        }
        if let Some(&approved) = cli_trust.get(&anc) {
            return TrustCheckResult {
                status: if approved {
                    TrustEvaluationStatus::Approved
                } else {
                    TrustEvaluationStatus::Denied
                },
                canonical_path,
                source: Some("cli_trust_json".to_string()),
                resources,
            };
        }
    }

    TrustCheckResult {
        status: TrustEvaluationStatus::NeedsPrompt,
        canonical_path,
        source: None,
        resources,
    }
}

pub fn trust_cli_args(eval: &TrustCheckResult) -> Vec<String> {
    match eval.status {
        TrustEvaluationStatus::Approved => vec!["--approve".to_string()],
        TrustEvaluationStatus::Denied => vec!["--no-approve".to_string()],
        _ => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use tempfile::tempdir;

    #[test]
    fn test_bare_dot_pi_requires_no_trust_while_protected_and_ancestor_agents_skills_do() {
        let tmp = tempdir().unwrap();
        let agent_dir = tmp.path().join("agent");
        fs::create_dir_all(&agent_dir).unwrap();

        let bare = tmp.path().join("bare-repo");
        fs::create_dir_all(bare.join(".pi")).unwrap();
        let res_bare = evaluate_project_trust(&bare, &agent_dir, &HashMap::new());
        assert_eq!(res_bare.status, TrustEvaluationStatus::NoProtectedResources);

        let with_mcp = tmp.path().join("mcp-repo");
        fs::create_dir_all(with_mcp.join(".pi")).unwrap();
        fs::write(with_mcp.join(".pi").join("mcp.json"), "{}").unwrap();
        let res_mcp = evaluate_project_trust(&with_mcp, &agent_dir, &HashMap::new());
        assert_eq!(res_mcp.status, TrustEvaluationStatus::NeedsPrompt);
        assert!(res_mcp.resources.iter().any(|r| r.contains(".pi/mcp.json")));

        let parent = tmp.path().join("mono");
        let child = parent.join("packages").join("app");
        fs::create_dir_all(parent.join(".agents").join("skills")).unwrap();
        fs::create_dir_all(&child).unwrap();
        let res_anc = evaluate_project_trust(&child, &agent_dir, &HashMap::new());
        assert_eq!(res_anc.status, TrustEvaluationStatus::NeedsPrompt);
        assert!(res_anc
            .resources
            .iter()
            .any(|r| r.contains(".agents/skills")));
    }

    #[test]
    fn test_windows_case_insensitive_and_unc_prefix_matching_and_readonly_cli_trust() {
        let tmp = tempdir().unwrap();
        let agent_dir = tmp.path().join("agent");
        fs::create_dir_all(&agent_dir).unwrap();
        let root = tmp.path().join("RootDir");
        let sub = root.join("SubPkg");
        fs::create_dir_all(sub.join(".pi")).unwrap();
        fs::write(sub.join(".pi").join("settings.json"), "{}").unwrap();

        let trust_file = agent_dir.join("trust.json");
        let root_str = root.to_string_lossy().to_string();
        let mut map = serde_json::Map::new();
        map.insert(root_str.to_uppercase(), serde_json::Value::Bool(true));
        fs::write(&trust_file, serde_json::Value::Object(map).to_string()).unwrap();
        let before = fs::read(&trust_file).unwrap();

        let unc_sub = PathBuf::from(format!("\\\\?\\{}", sub.to_string_lossy()));
        let res = evaluate_project_trust(&unc_sub, &agent_dir, &HashMap::new());
        assert_eq!(res.status, TrustEvaluationStatus::Approved);
        assert_eq!(res.source.as_deref(), Some("cli_trust_json"));
        assert_eq!(trust_cli_args(&res), vec!["--approve"]);
        assert_eq!(fs::read(&trust_file).unwrap(), before);
    }

    #[test]
    fn test_read_cli_trust_strips_utf8_bom() {
        let tmp = tempdir().unwrap();
        let agent_dir = tmp.path().join("agent");
        fs::create_dir_all(&agent_dir).unwrap();
        let repo = tmp.path().join("bom-repo");
        fs::create_dir_all(repo.join(".pi")).unwrap();
        fs::write(repo.join(".pi").join("mcp.json"), "{}").unwrap();

        let mut map = serde_json::Map::new();
        map.insert(repo.to_string_lossy().to_string(), serde_json::Value::Bool(true));
        let content = format!("\u{feff}{}", serde_json::Value::Object(map));
        fs::write(agent_dir.join("trust.json"), content).unwrap();

        let res = evaluate_project_trust(&repo, &agent_dir, &HashMap::new());
        assert_eq!(res.status, TrustEvaluationStatus::Approved);
        assert_eq!(res.source.as_deref(), Some("cli_trust_json"));
    }
}
