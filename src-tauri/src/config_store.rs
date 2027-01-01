use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use uuid::Uuid;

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
pub struct CachedPiMetadata {
    pub models_mtime_ms: i64,
    pub settings_mtime_ms: i64,
    #[serde(default)]
    pub model: Option<serde_json::Value>,
    #[serde(default)]
    pub available_models: Vec<serde_json::Value>,
    #[serde(default)]
    pub thinking_level: Option<String>,
    #[serde(default)]
    pub available_thinking_levels: Vec<String>,
    #[serde(default)]
    pub commands: Vec<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BalanceConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub auto_refresh_after_turn: bool,
}

fn default_true() -> bool {
    true
}

impl Default for BalanceConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            auto_refresh_after_turn: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    #[serde(default = "default_particle_preset")]
    pub particle_preset: String,
    #[serde(default)]
    pub pi_executable_path: Option<String>,
    #[serde(default)]
    pub default_workspace: Option<String>,
    #[serde(default)]
    pub pinned_projects: Vec<String>,
    #[serde(default)]
    pub pinned_sessions: Vec<String>,
    #[serde(default)]
    pub project_trust: HashMap<String, bool>,
    #[serde(default)]
    pub worktrees: HashMap<String, WorktreeMeta>,
    #[serde(default)]
    pub default_worktree_enabled: bool,
    #[serde(default)]
    pub last_outdated_check_ms: Option<i64>,
    #[serde(default)]
    pub cached_outdated: Option<OutdatedStatus>,
    #[serde(default)]
    pub cached_pi_metadata: Option<CachedPiMetadata>,
    #[serde(default)]
    pub balance_config: BalanceConfig,
    #[serde(default)]
    pub reduced_motion_override: Option<bool>,
    #[serde(default)]
    pub sidebar_width: Option<u32>,
    #[serde(default)]
    pub sidebar_collapsed: bool,
    #[serde(default)]
    pub right_pane_width: Option<u32>,
    #[serde(default)]
    pub terminal_height: Option<u32>,
}

fn default_particle_preset() -> String {
    "constellation".to_string()
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            particle_preset: default_particle_preset(),
            pi_executable_path: None,
            default_workspace: None,
            pinned_projects: Vec::new(),
            pinned_sessions: Vec::new(),
            project_trust: HashMap::new(),
            worktrees: HashMap::new(),
            default_worktree_enabled: false,
            last_outdated_check_ms: None,
            cached_outdated: None,
            cached_pi_metadata: None,
            balance_config: BalanceConfig::default(),
            reduced_motion_override: None,
            sidebar_width: None,
            sidebar_collapsed: false,
            right_pane_width: None,
            terminal_height: None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct ConfigStore {
    pub path: PathBuf,
    lock: Arc<Mutex<()>>,
}

pub(crate) fn atomic_replace(src: &Path, dst: &Path) -> Result<(), String> {
    #[cfg(windows)]
    unsafe {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::{
            MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
        };
        let src_w: Vec<u16> = src
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let dst_w: Vec<u16> = dst
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let ok = MoveFileExW(
            src_w.as_ptr(),
            dst_w.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        );
        if ok == 0 {
            return Err(format!(
                "MoveFileExW failed committing {}: {}",
                dst.display(),
                std::io::Error::last_os_error()
            ));
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        fs::rename(src, dst).map_err(|e| format!("Failed to commit config {}: {e}", dst.display()))
    }
}

impl ConfigStore {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            lock: Arc::new(Mutex::new(())),
        }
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

    fn load_unlocked(&self) -> Result<AppConfig, String> {
        if !self.path.exists() {
            return Ok(AppConfig::default());
        }
        let raw = fs::read_to_string(&self.path)
            .map_err(|e| format!("Failed to read config {}: {e}", self.path.display()))?;
        serde_json::from_str(&raw)
            .map_err(|e| format!("Failed to parse config {}: {e}", self.path.display()))
    }

    fn save_unlocked(&self, cfg: &AppConfig) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create config dir {}: {e}", parent.display()))?;
        }
        let json = serde_json::to_string_pretty(cfg)
            .map_err(|e| format!("Failed to serialize config: {e}"))?;
        let tmp_name = format!("config.{}.tmp", Uuid::new_v4().simple());
        let tmp_path = self.path.with_file_name(tmp_name);
        fs::write(&tmp_path, json)
            .map_err(|e| format!("Failed to write temp config {}: {e}", tmp_path.display()))?;
        if let Err(err) = atomic_replace(&tmp_path, &self.path) {
            let _ = fs::remove_file(&tmp_path);
            return Err(err);
        }
        Ok(())
    }

    pub fn load(&self) -> Result<AppConfig, String> {
        let _guard = self.lock.lock().map_err(|_| "Config lock poisoned".to_string())?;
        self.load_unlocked()
    }

    pub fn save(&self, cfg: &AppConfig) -> Result<(), String> {
        let _guard = self.lock.lock().map_err(|_| "Config lock poisoned".to_string())?;
        self.save_unlocked(cfg)
    }

    pub fn save_preserving_runtime_cache(&self, mut cfg: AppConfig) -> Result<(), String> {
        let _guard = self.lock.lock().map_err(|_| "Config lock poisoned".to_string())?;
        let existing = self.load_unlocked().unwrap_or_default();
        cfg.cached_pi_metadata = existing.cached_pi_metadata;
        self.save_unlocked(&cfg)
    }

    pub fn update<F>(&self, f: F) -> Result<AppConfig, String>
    where
        F: FnOnce(&mut AppConfig),
    {
        let _guard = self.lock.lock().map_err(|_| "Config lock poisoned".to_string())?;
        let mut cfg = self.load_unlocked().unwrap_or_default();
        f(&mut cfg);
        self.save_unlocked(&cfg)?;
        Ok(cfg)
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

    #[test]
    fn test_concurrent_update_serializes_and_preserves_both_writes() {
        let dir = tempdir().unwrap();
        let store = Arc::new(ConfigStore::new(dir.path().join("config.json")));
        let s1 = store.clone();
        let s2 = store.clone();
        let t1 = std::thread::spawn(move || {
            for i in 0..10 {
                s1.update(|cfg| {
                    cfg.project_trust.insert(format!("p1-{i}"), true);
                })
                .unwrap();
            }
        });
        let t2 = std::thread::spawn(move || {
            for i in 0..10 {
                s2.update(|cfg| {
                    cfg.project_trust.insert(format!("p2-{i}"), false);
                })
                .unwrap();
            }
        });
        t1.join().unwrap();
        t2.join().unwrap();

        let final_cfg = store.load().unwrap();
        assert_eq!(final_cfg.project_trust.len(), 20);
    }

    #[test]
    fn test_v01_config_json_deserializes_with_v02_defaults() {
        let dir = tempdir().unwrap();
        let cfg_path = dir.path().join("config.json");
        fs::write(
            &cfg_path,
            r#"{
                "particlePreset": "telemetry",
                "piExecutablePath": null,
                "pinnedProjects": ["E:\\Project\\quickPI"],
                "projectTrust": {},
                "worktrees": {},
                "defaultWorktreeEnabled": false,
                "lastOutdatedCheckMs": null,
                "cachedOutdated": null,
                "reducedMotionOverride": null
            }"#,
        )
        .unwrap();
        let store = ConfigStore::new(cfg_path);
        let loaded = store.load().unwrap();
        assert_eq!(loaded.particle_preset, "telemetry");
        assert_eq!(loaded.default_workspace, None);
        assert!(loaded.pinned_sessions.is_empty());
        assert!(!loaded.sidebar_collapsed);
        assert_eq!(loaded.sidebar_width, None);
        assert!(loaded.balance_config.enabled);
        assert!(loaded.balance_config.auto_refresh_after_turn);
    }

    #[test]
    fn test_save_preserving_runtime_cache_keeps_cached_pi_metadata() {
        let dir = tempdir().unwrap();
        let store = ConfigStore::new(dir.path().join("config.json"));
        store
            .update(|cfg| {
                cfg.cached_pi_metadata = Some(CachedPiMetadata {
                    models_mtime_ms: 123,
                    settings_mtime_ms: 456,
                    model: Some(serde_json::json!({"provider":"ds","id":"m1"})),
                    available_models: vec![serde_json::json!({"provider":"ds","id":"m1"})],
                    thinking_level: Some("high".into()),
                    available_thinking_levels: vec!["off".into(), "high".into()],
                    commands: vec![serde_json::json!({"name":"plan","source":"skill"})],
                });
            })
            .unwrap();

        // Frontend sends AppConfig without cached_pi_metadata (None) after resizing sidebar
        let mut frontend_cfg = AppConfig::default();
        frontend_cfg.sidebar_width = Some(300);
        assert!(frontend_cfg.cached_pi_metadata.is_none());

        store
            .save_preserving_runtime_cache(frontend_cfg)
            .unwrap();

        let reloaded = store.load().unwrap();
        assert_eq!(reloaded.sidebar_width, Some(300));
        let cached = reloaded
            .cached_pi_metadata
            .expect("cached_pi_metadata must survive frontend save_app_config");
        assert_eq!(cached.models_mtime_ms, 123);
        assert_eq!(cached.commands.len(), 1);
    }
}
