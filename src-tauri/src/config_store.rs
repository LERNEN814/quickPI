use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeMeta {
    pub worktree_path: String,
    pub parent_repo_path: String,
    pub branch: String,
    pub base_sha: String,
    pub base_ref: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OutdatedPackageInfo {
    pub name: String,
    pub source: String,
    pub installed_version: Option<String>,
    pub latest_version: Option<String>,
    pub outdated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OutdatedStatus {
    pub checked_at_ms: i64,
    pub offline: bool,
    pub pi_installed_version: Option<String>,
    pub pi_latest_version: Option<String>,
    pub pi_outdated: bool,
    pub packages: Vec<OutdatedPackageInfo>,
    pub total_outdated_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub particle_preset: String,
    pub pi_executable_path: Option<String>,
    pub pinned_projects: Vec<String>,
    pub project_trust: HashMap<String, bool>,
    pub worktrees: HashMap<String, WorktreeMeta>,
    pub default_worktree_enabled: bool,
    pub last_outdated_check_ms: Option<i64>,
    pub cached_outdated: Option<OutdatedStatus>,
    pub reduced_motion_override: Option<bool>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            particle_preset: "constellation".to_string(),
            pi_executable_path: None,
            pinned_projects: Vec::new(),
            project_trust: HashMap::new(),
            worktrees: HashMap::new(),
            default_worktree_enabled: false,
            last_outdated_check_ms: None,
            cached_outdated: None,
            reduced_motion_override: None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct ConfigStore {
    pub path: PathBuf,
}

impl ConfigStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn default_path() -> PathBuf {
        dirs::config_dir()
            .unwrap_or_else(|| {
                dirs::home_dir()
                    .unwrap_or_else(|| PathBuf::from("."))
                    .join("AppData")
                    .join("Roaming")
            })
            .join("quickPI")
            .join("config.json")
    }

    pub fn load(&self) -> Result<AppConfig, String> {
        if !self.path.exists() {
            return Ok(AppConfig::default());
        }
        let raw = fs::read_to_string(&self.path)
            .map_err(|e| format!("Failed to read config {}: {e}", self.path.display()))?;
        serde_json::from_str(&raw)
            .map_err(|e| format!("Failed to parse config {}: {e}", self.path.display()))
    }

    pub fn save(&self, cfg: &AppConfig) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create config dir {}: {e}", parent.display()))?;
        }
        let json = serde_json::to_string_pretty(cfg)
            .map_err(|e| format!("Failed to serialize config: {e}"))?;
        let tmp_path = self.path.with_extension("json.tmp");
        fs::write(&tmp_path, json)
            .map_err(|e| format!("Failed to write temp config {}: {e}", tmp_path.display()))?;
        if self.path.exists() {
            let _ = fs::remove_file(&self.path);
        }
        fs::rename(&tmp_path, &self.path)
            .map_err(|e| format!("Failed to commit config {}: {e}", self.path.display()))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_roundtrip_atomic_save_and_default_path_not_under_dot_pi() {
        let default_p = ConfigStore::default_path();
        let default_str = default_p.to_string_lossy().to_lowercase();
        assert!(
            default_str.ends_with("quickpi\\config.json")
                || default_str.ends_with("quickpi/config.json")
        );
        assert!(!default_str.contains(".pi"));

        let dir = tempdir().unwrap();
        let store = ConfigStore::new(dir.path().join("nested").join("config.json"));
        let mut cfg = AppConfig::default();
        cfg.particle_preset = "telemetry".to_string();
        cfg.pinned_projects.push("E:\\Project\\quickPI".to_string());
        cfg.project_trust
            .insert("e:\\project\\quickpi".to_string(), true);

        store.save(&cfg).unwrap();
        let loaded = store.load().unwrap();
        assert_eq!(loaded, cfg);
    }
}
