use crate::config_store::{ConfigStore, OutdatedPackageInfo, OutdatedStatus};
use crate::pi_resolver::{read_managed_version, ResolvedPi};
use crate::rpc_manager::RpcManager;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::Path;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const OUTDATED_CACHE_TTL_MS: i64 = 6 * 60 * 60 * 1000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum UpdateTarget {
    SelfCore,
    Extensions,
    All,
    Models,
    SinglePackage { source: String },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPackage {
    pub source: String,
    pub name: String,
    pub scope: String,
    pub installed_version: Option<String>,
    pub filtered: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateLogEvent {
    pub run_id: String,
    pub stream: String,
    pub line: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateRunResult {
    pub status: String,
    pub exit_code: Option<i32>,
    pub streaming_thread_ids: Vec<String>,
    pub restarted_idle_threads: Vec<String>,
    pub busy_threads_needing_restart: Vec<String>,
    pub error: Option<String>,
}

pub fn update_target_args(target: &UpdateTarget) -> Vec<String> {
    match target {
        UpdateTarget::SelfCore => vec!["update".into(), "--self".into()],
        UpdateTarget::Extensions => vec!["update".into(), "--extensions".into()],
        UpdateTarget::All => vec!["update".into(), "--all".into()],
        UpdateTarget::Models => vec!["update".into(), "--models".into()],
        UpdateTarget::SinglePackage { source } => vec!["update".into(), source.clone()],
    }
}

pub async fn run_pi_cli_streaming<F>(
    resolved: &ResolvedPi,
    args: &[String],
    cwd: Option<&Path>,
    run_id: &str,
    on_log: F,
) -> Result<Option<i32>, String>
where
    F: Fn(UpdateLogEvent) + Send + Sync + 'static,
{
    let mut cmd = Command::new(&resolved.program);
    cmd.args(&resolved.prefix_args);
    cmd.args(args);
    for (k, v) in &resolved.extra_env {
        cmd.env(k, v);
    }
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    cmd.stdin(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to launch Pi CLI: {e}"))?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let cb = Arc::new(on_log);
    let run_out = run_id.to_string();
    let cb_out = cb.clone();
    let t_out = tokio::spawn(async move {
        if let Some(out) = stdout {
            let mut reader = BufReader::new(out);
            let mut buf = Vec::new();
            loop {
                buf.clear();
                match reader.read_until(b'\n', &mut buf).await {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        if buf.last() == Some(&b'\n') {
                            buf.pop();
                        }
                        if buf.last() == Some(&b'\r') {
                            buf.pop();
                        }
                        cb_out(UpdateLogEvent {
                            run_id: run_out.clone(),
                            stream: "stdout".into(),
                            line: String::from_utf8_lossy(&buf).into_owned(),
                        });
                    }
                }
            }
        }
    });

    let run_err = run_id.to_string();
    let cb_err = cb.clone();
    let t_err = tokio::spawn(async move {
        if let Some(err) = stderr {
            let mut reader = BufReader::new(err);
            let mut buf = Vec::new();
            loop {
                buf.clear();
                match reader.read_until(b'\n', &mut buf).await {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        if buf.last() == Some(&b'\n') {
                            buf.pop();
                        }
                        if buf.last() == Some(&b'\r') {
                            buf.pop();
                        }
                        cb_err(UpdateLogEvent {
                            run_id: run_err.clone(),
                            stream: "stderr".into(),
                            line: String::from_utf8_lossy(&buf).into_owned(),
                        });
                    }
                }
            }
        }
    });

    let status = child
        .wait()
        .await
        .map_err(|e| format!("Failed waiting for Pi CLI: {e}"))?;
    let _ = t_out.await;
    let _ = t_err.await;
    Ok(status.code())
}

pub async fn execute_update_with_lifecycle<F>(
    resolved: &ResolvedPi,
    target: UpdateTarget,
    cwd: Option<&Path>,
    force_while_streaming: bool,
    rpc: &RpcManager,
    run_id: &str,
    on_log: F,
) -> Result<UpdateRunResult, String>
where
    F: Fn(UpdateLogEvent) + Send + Sync + 'static,
{
    let streaming = rpc.list_streaming_threads().await;
    if !streaming.is_empty() && !force_while_streaming {
        return Ok(UpdateRunResult {
            status: "blocked_by_active_runs".into(),
            exit_code: None,
            streaming_thread_ids: streaming,
            restarted_idle_threads: Vec::new(),
            busy_threads_needing_restart: Vec::new(),
            error: None,
        });
    }

    let args = update_target_args(&target);
    let cb = Arc::new(on_log);
    cb(UpdateLogEvent {
        run_id: run_id.to_string(),
        stream: "system".into(),
        line: format!("$ pi {}", args.join(" ")),
    });

    let cb_inner = cb.clone();
    let exit_code =
        run_pi_cli_streaming(resolved, &args, cwd, run_id, move |ev| cb_inner(ev)).await?;
    if exit_code != Some(0) {
        return Ok(UpdateRunResult {
            status: "failed".into(),
            exit_code,
            streaming_thread_ids: Vec::new(),
            restarted_idle_threads: Vec::new(),
            busy_threads_needing_restart: Vec::new(),
            error: Some(format!("pi {} exited with code {:?}", args.join(" "), exit_code)),
        });
    }

    let restarted_idle = rpc.shutdown_idle_workers().await;
    let still_busy = rpc.list_streaming_threads().await;
    cb(UpdateLogEvent {
        run_id: run_id.to_string(),
        stream: "system".into(),
        line: format!(
            "Update complete. Recycled {} idle worker(s); {} active thread(s) will pick up changes on restart.",
            restarted_idle.len(),
            still_busy.len()
        ),
    });

    Ok(UpdateRunResult {
        status: "completed".into(),
        exit_code,
        streaming_thread_ids: Vec::new(),
        restarted_idle_threads: restarted_idle,
        busy_threads_needing_restart: still_busy,
        error: None,
    })
}

fn npm_pkg_name_from_source(source: &str) -> Option<String> {
    let stripped = source.strip_prefix("npm:")?;
    // Handle scoped packages like @scope/pkg@1.0.0 or unscoped pkg@1.0.0
    if let Some(rest) = stripped.strip_prefix('@') {
        let mut parts = rest.splitn(2, '/');
        let scope = parts.next()?;
        let after_slash = parts.next()?;
        let pkg = after_slash.split('@').next().unwrap_or(after_slash);
        Some(format!("@{scope}/{pkg}"))
    } else {
        Some(stripped.split('@').next().unwrap_or(stripped).to_string())
    }
}

fn is_pinned_npm_source(source: &str) -> bool {
    let Some(stripped) = source.strip_prefix("npm:") else {
        return true;
    };
    if let Some(rest) = stripped.strip_prefix('@') {
        rest.split('/').nth(1).map(|p| p.contains('@')).unwrap_or(false)
    } else {
        stripped.contains('@')
    }
}

fn read_npm_installed_version(agent_dir: &Path, pkg_name: &str) -> Option<String> {
    let mut pkg_dir = agent_dir.join("npm").join("node_modules");
    for seg in pkg_name.split('/') {
        pkg_dir = pkg_dir.join(seg);
    }
    let raw = fs::read_to_string(pkg_dir.join("package.json")).ok()?;
    let val: Value = serde_json::from_str(&raw).ok()?;
    val.get("version").and_then(Value::as_str).map(String::from)
}

fn read_packages_from_settings(
    settings_path: &Path,
    scope: &str,
    agent_dir: &Path,
) -> Vec<InstalledPackage> {
    let Ok(raw) = fs::read_to_string(settings_path) else {
        return Vec::new();
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return Vec::new();
    };
    let Some(arr) = val.get("packages").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in arr {
        let (source, filtered) = if let Some(s) = item.as_str() {
            (s.to_string(), false)
        } else if let Some(obj) = item.as_object() {
            let Some(src) = obj.get("source").and_then(Value::as_str) else {
                continue;
            };
            let has_filter = obj.contains_key("extensions")
                || obj.contains_key("skills")
                || obj.contains_key("prompts")
                || obj.contains_key("themes");
            (src.to_string(), has_filter)
        } else {
            continue;
        };

        let (name, installed_version) = if let Some(npm_name) = npm_pkg_name_from_source(&source) {
            let ver = read_npm_installed_version(agent_dir, &npm_name);
            (npm_name, ver)
        } else {
            (source.clone(), None)
        };

        out.push(InstalledPackage {
            source,
            name,
            scope: scope.to_string(),
            installed_version,
            filtered,
        });
    }
    out
}

pub fn list_installed_packages(
    agent_dir: &Path,
    project_cwd: Option<&Path>,
    project_trusted: bool,
) -> Result<Vec<InstalledPackage>, String> {
    let mut pkgs = read_packages_from_settings(&agent_dir.join("settings.json"), "user", agent_dir);
    if project_trusted {
        if let Some(cwd) = project_cwd {
            let proj_pkgs =
                read_packages_from_settings(&cwd.join(".pi").join("settings.json"), "project", agent_dir);
            pkgs.extend(proj_pkgs);
        }
    }
    Ok(pkgs)
}

pub fn npm_latest_url(pkg_name: &str) -> String {
    if let Some((scope, name)) = pkg_name.split_once('/') {
        format!(
            "https://registry.npmjs.org/{}/{}/latest",
            scope,
            urlencoding::encode(name)
        )
    } else {
        format!(
            "https://registry.npmjs.org/{}/latest",
            urlencoding::encode(pkg_name)
        )
    }
}

fn parse_semver(v: &str) -> Option<(u64, u64, u64, Option<String>)> {
    let trimmed = v.trim().trim_start_matches('v');
    let without_build = trimmed.split('+').next()?;
    let (core, pre) = match without_build.split_once('-') {
        Some((c, p)) => (c, Some(p.to_string())),
        None => (without_build, None),
    };
    let mut parts = core.split('.');
    let maj = parts.next()?.parse::<u64>().ok()?;
    let min = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let pat = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((maj, min, pat, pre))
}

pub fn is_version_outdated(installed: &str, latest: &str) -> bool {
    match (parse_semver(installed), parse_semver(latest)) {
        (Some((imaj, imin, ipat, ipre)), Some((lmaj, lmin, lpat, lpre))) => {
            match (imaj, imin, ipat).cmp(&(lmaj, lmin, lpat)) {
                std::cmp::Ordering::Less => true,
                std::cmp::Ordering::Greater => false,
                std::cmp::Ordering::Equal => match (ipre, lpre) {
                    (Some(_), None) => true,
                    (None, Some(_)) => false,
                    (None, None) => false,
                    (Some(a), Some(b)) => a < b,
                },
            }
        }
        _ => installed.trim() != latest.trim(),
    }
}

async fn fetch_npm_latest(client: &reqwest::Client, pkg_name: &str) -> Option<String> {
    let url = npm_latest_url(pkg_name);
    let resp = client.get(url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let val: Value = resp.json().await.ok()?;
    val.get("version").and_then(Value::as_str).map(String::from)
}

pub async fn check_outdated_cached(
    agent_dir: &Path,
    config: &ConfigStore,
    force: bool,
) -> OutdatedStatus {
    let now_ms = Utc::now().timestamp_millis();
    if !force {
        if let Ok(cfg) = config.load() {
            if let (Some(ts), Some(cached)) = (cfg.last_outdated_check_ms, cfg.cached_outdated) {
                if !cached.offline && now_ms - ts < OUTDATED_CACHE_TTL_MS {
                    return cached;
                }
            }
        }
    }

    let pi_installed = read_managed_version(agent_dir);
    let pkgs = list_installed_packages(agent_dir, None, false).unwrap_or_default();

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(4))
        .user_agent("quickPI/0.1")
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let pi_latest = fetch_npm_latest(&client, "@earendil-works/pi-coding-agent").await;
    let offline = pi_latest.is_none();
    let pi_outdated = match (&pi_installed, &pi_latest) {
        (Some(cur), Some(lat)) => is_version_outdated(cur, lat),
        _ => false,
    };

    let mut out_pkgs = Vec::new();
    let mut outdated_count = usize::from(pi_outdated);

    if !offline {
        for pkg in pkgs {
            if pkg.source.starts_with("npm:") && !is_pinned_npm_source(&pkg.source) {
                let latest = fetch_npm_latest(&client, &pkg.name).await;
                let is_out = match (&pkg.installed_version, &latest) {
                    (Some(cur), Some(lat)) => is_version_outdated(cur, lat),
                    _ => false,
                };
                if is_out {
                    outdated_count += 1;
                }
                out_pkgs.push(OutdatedPackageInfo {
                    name: pkg.name,
                    source: pkg.source,
                    installed_version: pkg.installed_version,
                    latest_version: latest,
                    outdated: is_out,
                });
            }
        }
    }

    let status = OutdatedStatus {
        checked_at_ms: now_ms,
        offline,
        pi_installed_version: pi_installed,
        pi_latest_version: pi_latest,
        pi_outdated,
        packages: out_pkgs,
        total_outdated_count: outdated_count,
    };

    if !offline {
        let _ = config.update(|cfg| {
            cfg.last_outdated_check_ms = Some(now_ms);
            cfg.cached_outdated = Some(status.clone());
        });
    }

    status
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pi_resolver::PiResolutionSource;
    use crate::rpc_manager::{RpcSink, RpcStartOptions};
    use serde_json::{json, Value};
    use std::path::PathBuf;
    use std::sync::Arc;
    use std::time::Duration;

    struct NoopSink;
    impl RpcSink for NoopSink {
        fn emit_rpc_event(&self, _: &str, _: Value) {}
        fn emit_ext_ui(&self, _: &str, _: Value) {}
        fn emit_worker_exit(&self, _: &str, _: Option<i32>, _: Vec<String>) {}
    }

    #[test]
    fn test_args_mapping_matches_pi_v1_12_cli() {
        assert_eq!(
            update_target_args(&UpdateTarget::SelfCore),
            vec!["update", "--self"]
        );
        assert_eq!(
            update_target_args(&UpdateTarget::Extensions),
            vec!["update", "--extensions"]
        );
        assert_eq!(
            update_target_args(&UpdateTarget::All),
            vec!["update", "--all"]
        );
        assert_eq!(
            update_target_args(&UpdateTarget::Models),
            vec!["update", "--models"]
        );
        assert_eq!(
            update_target_args(&UpdateTarget::SinglePackage {
                source: "npm:pi-lens".into()
            }),
            vec!["update", "npm:pi-lens"]
        );
    }

    #[tokio::test]
    async fn test_update_blocked_when_streaming_unless_forced_and_restarts_only_idle() {
        let worker_script = r#"
let buf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  let idx;
  while ((idx = buf.indexOf(10)) !== -1) {
    const line = buf.subarray(0, idx).toString('utf8').replace(/\r$/, '');
    buf = buf.subarray(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.type === 'busy') {
      process.stdout.write(JSON.stringify({ id: msg.id, type: 'response', command: 'busy', success: true }) + '\n');
      process.stdout.write(JSON.stringify({ type: 'agent_start' }) + '\n');
    }
  }
});
process.stdin.on('end', () => process.exit(0));
"#;
        let rpc = RpcManager::new(Arc::new(NoopSink));
        let worker_pi = ResolvedPi {
            program: PathBuf::from("node"),
            prefix_args: vec!["-e".into(), worker_script.into(), "--".into()],
            extra_env: vec![],
            version: Some("1.12.0".into()),
            source: PiResolutionSource::Override,
        };
        for tid in ["idle-t", "busy-t"] {
            rpc.start_thread(
                &worker_pi,
                RpcStartOptions {
                    thread_id: tid.into(),
                    cwd: std::env::current_dir().unwrap(),
                    session_file: None,
                    fork_from: None,
                    no_session: true,
                    trust_args: vec![],
                    initial_name: None,
                },
            )
            .await
            .unwrap();
        }
        rpc.send_command("busy-t", json!({"type": "busy"}))
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(60)).await;

        let update_pi = ResolvedPi {
            program: PathBuf::from("node"),
            prefix_args: vec![
                "-e".into(),
                "console.log('updated ok'); process.exit(0);".into(),
                "--".into(),
            ],
            extra_env: vec![],
            version: Some("1.12.0".into()),
            source: PiResolutionSource::Override,
        };

        let blocked = execute_update_with_lifecycle(
            &update_pi,
            UpdateTarget::All,
            None,
            false,
            &rpc,
            "run-1",
            |_| {},
        )
        .await
        .unwrap();
        assert_eq!(blocked.status, "blocked_by_active_runs");
        assert_eq!(blocked.streaming_thread_ids, vec!["busy-t"]);

        let forced = execute_update_with_lifecycle(
            &update_pi,
            UpdateTarget::All,
            None,
            true,
            &rpc,
            "run-2",
            |_| {},
        )
        .await
        .unwrap();
        assert_eq!(forced.status, "completed");
        assert_eq!(forced.restarted_idle_threads, vec!["idle-t"]);
        assert_eq!(forced.busy_threads_needing_restart, vec!["busy-t"]);

        rpc.shutdown_all().await;
    }

    #[test]
    fn test_scoped_npm_url_and_semver_comparison() {
        assert_eq!(
            npm_latest_url("@earendil-works/pi-coding-agent"),
            "https://registry.npmjs.org/@earendil-works/pi-coding-agent/latest"
        );
        assert_eq!(
            npm_latest_url("pi-lens"),
            "https://registry.npmjs.org/pi-lens/latest"
        );
        assert!(is_version_outdated("1.12.0", "1.12.1"));
        assert!(!is_version_outdated("1.13.0-beta.1", "1.12.1"));
        assert!(!is_version_outdated("1.12.0", "1.12.0"));
        assert!(is_version_outdated("1.12.0-beta.1", "1.12.0"));
    }

    #[tokio::test]
    async fn test_streaming_cli_handles_non_utf8_output_without_aborting_drain() {
        let resolved = ResolvedPi {
            program: PathBuf::from("node"),
            prefix_args: vec![
                "-e".into(),
                "process.stdout.write(Buffer.from([0xB2,0xE2,0x0A])); console.log('tail-ok');".into(),
                "--".into(),
            ],
            extra_env: vec![],
            version: None,
            source: PiResolutionSource::Override,
        };
        let lines = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let lines_c = lines.clone();
        let code = run_pi_cli_streaming(&resolved, &[], None, "r-utf8", move |ev| {
            lines_c.lock().unwrap().push(ev.line);
        })
        .await
        .unwrap();
        assert_eq!(code, Some(0));
        assert!(lines.lock().unwrap().iter().any(|l| l == "tail-ok"));
    }
}
