pub mod balance_service;
pub mod config_store;
pub mod git_service;
pub mod handoff;
pub mod job_object;
pub mod pi_metadata;
pub mod pi_resolver;
pub mod pty_service;
pub mod rpc_manager;
pub mod session_store;
pub mod trust_service;
pub mod updater;

use balance_service::{
    default_secrets_path, get_opencode_key_status, query_all_balances, set_opencode_api_key,
    BalanceEndpoints, BalanceKeyStatus, BalanceOverview,
};
use config_store::{AppConfig, ConfigStore, OutdatedStatus, WorktreeMeta};
use git_service::{GitChangesSummary, WorkspaceFilePreview};
use handoff::{
    bridge_install_dir, is_bridge_installed, parse_quickpi_uri, register_hkcu_protocol,
    stage_bridge_to_uninstall_safe_dir, HandoffPayload,
};
use notify::RecommendedWatcher;
use pi_metadata::{
    load_initial_pi_metadata, save_cached_pi_metadata as persist_cached_pi_metadata,
    InitialPiMetadata, SavePiMetadataInput,
};
use pi_resolver::{default_agent_dir, read_managed_version, resolve_pi, PiResolutionSource};
use pty_service::{launch_external_terminal, PtyManager};
use rpc_manager::{RpcManager, RpcSink, RpcStartOptions};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use session_store::{
    read_session_entries, scan_projects_and_sessions_cached, search_sessions_and_messages,
    start_agent_dir_watcher, AgentDirChangeKind, ProjectSummary, SessionSearchHit, SessionSnapshot,
    SessionSummaryCache,
};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use trust_service::{
    evaluate_project_trust, normalize_windows_path, trust_cli_args, TrustCheckResult,
    TrustEvaluationStatus,
};
use updater::{
    check_outdated_cached, execute_update_with_lifecycle, list_installed_packages,
    run_pi_cli_streaming, InstalledPackage, UpdateRunResult, UpdateTarget,
};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PiStatus {
    pub found: bool,
    pub version: Option<String>,
    pub program_path: Option<String>,
    pub source: String,
    pub agent_dir: String,
    pub bridge_installed: bool,
    pub error: Option<String>,
}

pub struct AppState {
    pub config_store: ConfigStore,
    pub agent_dir: PathBuf,
    pub session_cache: Arc<SessionSummaryCache>,
    pub rpc: Arc<RpcManager>,
    pub pty: Arc<PtyManager>,
    pub watcher: Mutex<Option<RecommendedWatcher>>,
    pub pending_handoff: Mutex<Option<HandoffPayload>>,
}

struct TauriRpcSink {
    app: AppHandle,
    rpc_ref: Mutex<Option<Arc<RpcManager>>>,
}

impl TauriRpcSink {
    fn maybe_notify(&self, title: &str, body: &str) {
        let should_notify = self
            .app
            .get_webview_window("main")
            .map(|w| !w.is_visible().unwrap_or(false) || !w.is_focused().unwrap_or(false))
            .unwrap_or(true);
        if should_notify {
            let _ = self.app.notification().builder().title(title).body(body).show();
        }
    }

    fn refresh_tray_tooltip(&self) {
        let app = self.app.clone();
        let rpc_opt = self.rpc_ref.lock().unwrap().clone();
        if let Some(rpc) = rpc_opt {
            tauri::async_runtime::spawn(async move {
                let active = rpc.list_streaming_threads().await.len();
                let tip = if active == 0 {
                    "quickPI — Idle".to_string()
                } else if active == 1 {
                    "quickPI — 1 thread running".to_string()
                } else {
                    format!("quickPI — {active} threads running")
                };
                if let Some(tray) = app.tray_by_id("quickpi-tray") {
                    let _ = tray.set_tooltip(Some(tip));
                }
            });
        }
    }
}

impl RpcSink for TauriRpcSink {
    fn emit_rpc_event(&self, thread_id: &str, event: Value) {
        let etype = event.get("type").and_then(Value::as_str).unwrap_or("");
        if etype == "agent_settled" {
            let aborted = event
                .get("aborted")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if !aborted {
                self.maybe_notify("quickPI — Thread Completed", "An agent run has settled.");
            }
            self.refresh_tray_tooltip();
        } else if etype == "agent_start" {
            self.refresh_tray_tooltip();
        }
        let _ = self.app.emit(
            "quickpi://rpc-event",
            json!({ "threadId": thread_id, "event": event }),
        );
    }

    fn emit_ext_ui(&self, thread_id: &str, request: Value) {
        let method = request.get("method").and_then(Value::as_str).unwrap_or("");
        if matches!(method, "select" | "confirm" | "input" | "editor") {
            let title = request
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("Extension approval required");
            self.maybe_notify("quickPI — Approval Needed", title);
            if let Some(tray) = self.app.tray_by_id("quickpi-tray") {
                let _ = tray.set_tooltip(Some("quickPI — Approval needed"));
            }
        }
        let _ = self.app.emit(
            "quickpi://ext-ui",
            json!({ "threadId": thread_id, "request": request }),
        );
    }

    fn emit_worker_exit(&self, thread_id: &str, exit_code: Option<i32>, stderr_tail: Vec<String>) {
        self.maybe_notify(
            "quickPI — Pi Worker Exited",
            &format!("Thread worker exited (code {:?}).", exit_code),
        );
        self.refresh_tray_tooltip();
        let _ = self.app.emit(
            "quickpi://worker-exit",
            json!({
                "threadId": thread_id,
                "exitCode": exit_code,
                "stderrTail": stderr_tail,
            }),
        );
    }
}

fn resolve_current_pi(state: &AppState) -> Result<pi_resolver::ResolvedPi, String> {
    let cfg = state.config_store.load().unwrap_or_default();
    let env_ov = std::env::var("PI_EXECUTABLE").ok();
    resolve_pi(
        cfg.pi_executable_path.as_deref(),
        env_ov.as_deref(),
        &state.agent_dir,
        std::env::var_os("PATH").as_deref(),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn resolve_pi_status(state: State<'_, AppState>) -> Result<PiStatus, String> {
    let bridge_installed = is_bridge_installed(&state.agent_dir);
    let agent_dir = state.agent_dir.to_string_lossy().to_string();
    match resolve_current_pi(&state) {
        Ok(res) => {
            let src = match res.source {
                PiResolutionSource::Override => "override",
                PiResolutionSource::Env => "env",
                PiResolutionSource::Managed => "managed",
                PiResolutionSource::Path => "path",
            };
            let version = res
                .version
                .or_else(|| read_managed_version(&state.agent_dir));
            Ok(PiStatus {
                found: true,
                version,
                program_path: Some(res.program.to_string_lossy().to_string()),
                source: src.to_string(),
                agent_dir,
                bridge_installed,
                error: None,
            })
        }
        Err(err) => Ok(PiStatus {
            found: false,
            version: None,
            program_path: None,
            source: "missing".to_string(),
            agent_dir,
            bridge_installed,
            error: Some(err),
        }),
    }
}

#[tauri::command]
async fn get_app_config(state: State<'_, AppState>) -> Result<AppConfig, String> {
    state.config_store.load()
}

#[tauri::command]
async fn save_app_config(state: State<'_, AppState>, config: AppConfig) -> Result<(), String> {
    state.config_store.save_preserving_runtime_cache(config)
}

#[tauri::command]
async fn get_initial_pi_metadata(state: State<'_, AppState>) -> Result<InitialPiMetadata, String> {
    let agent_dir = state.agent_dir.clone();
    let store = state.config_store.clone();
    tokio::task::spawn_blocking(move || load_initial_pi_metadata(&agent_dir, &store))
        .await
        .map_err(|e| format!("Failed to load initial Pi metadata: {e}"))
}

#[tauri::command]
async fn save_cached_pi_metadata(
    state: State<'_, AppState>,
    metadata: SavePiMetadataInput,
) -> Result<(), String> {
    let agent_dir = state.agent_dir.clone();
    let store = state.config_store.clone();
    tokio::task::spawn_blocking(move || persist_cached_pi_metadata(&agent_dir, &store, metadata))
        .await
        .map_err(|e| format!("Failed to save Pi metadata cache: {e}"))?
}

#[tauri::command]
async fn balance_query_all(
    state: State<'_, AppState>,
    _force: bool,
) -> Result<BalanceOverview, String> {
    let agent_dir = state.agent_dir.clone();
    let secrets_path = default_secrets_path();
    let endpoints = BalanceEndpoints::default();
    Ok(query_all_balances(&agent_dir, &secrets_path, &endpoints).await)
}

#[tauri::command]
async fn balance_set_opencode_key(
    api_key: Option<String>,
) -> Result<BalanceKeyStatus, String> {
    let secrets_path = default_secrets_path();
    tokio::task::spawn_blocking(move || set_opencode_api_key(&secrets_path, api_key))
        .await
        .map_err(|e| format!("Failed to save OpenCode key: {e}"))?
}

#[tauri::command]
async fn balance_get_key_status() -> Result<BalanceKeyStatus, String> {
    let secrets_path = default_secrets_path();
    tokio::task::spawn_blocking(move || get_opencode_key_status(&secrets_path))
        .await
        .map_err(|e| format!("Failed to read OpenCode key status: {e}"))
}

#[tauri::command]
async fn list_projects_and_sessions(
    state: State<'_, AppState>,
) -> Result<Vec<ProjectSummary>, String> {
    let cfg = state.config_store.load().unwrap_or_default();
    let sessions_dir = state.agent_dir.join("sessions");
    let cache = state.session_cache.clone();
    let mut pinned = cfg.pinned_projects.clone();
    if let Some(ws) = cfg.default_workspace.as_deref() {
        let trimmed = ws.trim();
        if !trimmed.is_empty()
            && !pinned
                .iter()
                .any(|p| normalize_windows_path(Path::new(p)) == normalize_windows_path(Path::new(trimmed)))
        {
            pinned.insert(0, trimmed.to_string());
        }
    }
    tokio::task::spawn_blocking(move || {
        scan_projects_and_sessions_cached(
            &sessions_dir,
            &pinned,
            &cfg.worktrees,
            Some(&cache),
        )
    })
    .await
    .map_err(|e| format!("Session scan task failed: {e}"))
}

#[tauri::command]
async fn search_sessions(
    state: State<'_, AppState>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<SessionSearchHit>, String> {
    let cfg = state.config_store.load().unwrap_or_default();
    let sessions_dir = state.agent_dir.join("sessions");
    let cache = state.session_cache.clone();
    let cap = limit.unwrap_or(30);
    tokio::task::spawn_blocking(move || {
        search_sessions_and_messages(&sessions_dir, &query, &cfg.worktrees, Some(&cache), cap)
    })
    .await
    .map_err(|e| format!("Session search task failed: {e}"))
}

#[tauri::command]
async fn read_workspace_file(
    cwd: String,
    file_path: String,
) -> Result<WorkspaceFilePreview, String> {
    tokio::task::spawn_blocking(move || {
        git_service::read_workspace_file_preview(Path::new(&cwd), &file_path, 200 * 1024)
    })
    .await
    .map_err(|e| format!("Workspace file preview failed: {e}"))?
}

#[tauri::command]
async fn read_session_entries_cmd(
    state: State<'_, AppState>,
    session_file: String,
) -> Result<SessionSnapshot, String> {
    let cfg = state.config_store.load().unwrap_or_default();
    read_session_entries(Path::new(&session_file), &cfg.worktrees)
}

#[tauri::command]
async fn check_project_trust(
    state: State<'_, AppState>,
    cwd: String,
) -> Result<TrustCheckResult, String> {
    let cfg = state.config_store.load().unwrap_or_default();
    Ok(evaluate_project_trust(
        Path::new(&cwd),
        &state.agent_dir,
        &cfg.project_trust,
    ))
}

#[tauri::command]
async fn save_project_trust(
    state: State<'_, AppState>,
    cwd: String,
    approved: bool,
) -> Result<(), String> {
    let key = normalize_windows_path(Path::new(&cwd));
    state.config_store.update(|cfg| {
        cfg.project_trust.insert(key, approved);
    })?;
    Ok(())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartThreadInput {
    thread_id: String,
    cwd: String,
    session_file: Option<String>,
    fork_from: Option<String>,
    initial_name: Option<String>,
    trust_override: Option<bool>,
}

#[tauri::command]
async fn thread_start(state: State<'_, AppState>, input: StartThreadInput) -> Result<(), String> {
    let resolved = resolve_current_pi(&state)?;
    let cfg = state.config_store.load().unwrap_or_default();
    let cwd_path = PathBuf::from(&input.cwd);
    if !cwd_path.exists() {
        if let Some(def_ws) = cfg.default_workspace.as_deref() {
            if normalize_windows_path(&cwd_path) == normalize_windows_path(Path::new(def_ws)) {
                let _ = std::fs::create_dir_all(&cwd_path);
            }
        }
    }
    let trust_args = match input.trust_override {
        Some(true) => vec!["--approve".to_string()],
        Some(false) => vec!["--no-approve".to_string()],
        None => {
            let eval =
                evaluate_project_trust(Path::new(&input.cwd), &state.agent_dir, &cfg.project_trust);
            trust_cli_args(&eval)
        }
    };
    state
        .rpc
        .start_thread(
            &resolved,
            RpcStartOptions {
                thread_id: input.thread_id,
                cwd: PathBuf::from(&input.cwd),
                session_file: input.session_file.map(PathBuf::from),
                fork_from: input.fork_from.map(PathBuf::from),
                no_session: false,
                trust_args,
                initial_name: input.initial_name,
            },
        )
        .await
}

#[tauri::command]
async fn thread_send_rpc(
    state: State<'_, AppState>,
    thread_id: String,
    command: Value,
) -> Result<Value, String> {
    state.rpc.send_command(&thread_id, command).await
}

#[tauri::command]
async fn thread_respond_ext_ui(
    app: AppHandle,
    state: State<'_, AppState>,
    thread_id: String,
    response: Value,
) -> Result<(), String> {
    state.rpc.respond_extension_ui(&thread_id, response).await?;
    let active = state.rpc.list_streaming_threads().await.len();
    let tip = if active == 0 {
        "quickPI — Idle".to_string()
    } else if active == 1 {
        "quickPI — 1 thread running".to_string()
    } else {
        format!("quickPI — {active} threads running")
    };
    if let Some(tray) = app.tray_by_id("quickpi-tray") {
        let _ = tray.set_tooltip(Some(tip));
    }
    Ok(())
}

#[tauri::command]
async fn thread_close(state: State<'_, AppState>, thread_id: String) -> Result<(), String> {
    state.rpc.close_thread(&thread_id).await
}

#[tauri::command]
async fn git_get_changes(
    state: State<'_, AppState>,
    cwd: String,
) -> Result<GitChangesSummary, String> {
    let cfg = state.config_store.load().unwrap_or_default();
    let norm = normalize_windows_path(Path::new(&cwd));
    let meta = cfg
        .worktrees
        .values()
        .find(|w| normalize_windows_path(Path::new(&w.worktree_path)) == norm);
    git_service::get_changes(Path::new(&cwd), meta)
}

#[tauri::command]
async fn git_get_diff(
    state: State<'_, AppState>,
    cwd: String,
    file_path: String,
) -> Result<String, String> {
    let cfg = state.config_store.load().unwrap_or_default();
    let norm = normalize_windows_path(Path::new(&cwd));
    let base_sha = cfg
        .worktrees
        .values()
        .find(|w| normalize_windows_path(Path::new(&w.worktree_path)) == norm)
        .map(|w| w.base_sha.as_str());
    git_service::get_file_diff(Path::new(&cwd), &file_path, base_sha)
}

#[tauri::command]
async fn git_create_worktree(
    state: State<'_, AppState>,
    repo_root: String,
    slug: String,
) -> Result<WorktreeMeta, String> {
    let meta = git_service::create_worktree(Path::new(&repo_root), &slug)?;
    let key = normalize_windows_path(Path::new(&meta.worktree_path));
    let meta_clone = meta.clone();
    state.config_store.update(|cfg| {
        cfg.worktrees.insert(key, meta_clone);
    })?;
    Ok(meta)
}

#[tauri::command]
async fn git_remove_worktree(
    state: State<'_, AppState>,
    worktree_path: String,
    force: bool,
    delete_branch: bool,
) -> Result<(), String> {
    git_service::remove_worktree(Path::new(&worktree_path), force, delete_branch)?;
    // Keep WorktreeMeta in config so deleted-worktree historical sessions still resolve parentRepoPath
    let _ = state;
    Ok(())
}

#[tauri::command]
async fn list_workspace_files(
    cwd: String,
    query: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<String>, String> {
    git_service::list_workspace_files(Path::new(&cwd), query.as_deref(), limit.unwrap_or(40))
}

#[tauri::command]
async fn update_check_outdated(
    state: State<'_, AppState>,
    force: bool,
) -> Result<OutdatedStatus, String> {
    Ok(check_outdated_cached(&state.agent_dir, &state.config_store, force).await)
}

#[tauri::command]
async fn update_run_command(
    app: AppHandle,
    state: State<'_, AppState>,
    target: UpdateTarget,
    force_while_streaming: bool,
    cwd: Option<String>,
) -> Result<UpdateRunResult, String> {
    let resolved = resolve_current_pi(&state)?;
    let run_id = format!("upd-{}", Uuid::new_v4());
    let app_log = app.clone();
    let res = execute_update_with_lifecycle(
        &resolved,
        target,
        cwd.as_deref().map(Path::new),
        force_while_streaming,
        &state.rpc,
        &run_id,
        move |ev| {
            let _ = app_log.emit("quickpi://update-log", ev);
        },
    )
    .await?;
    let _ = app.emit("quickpi://update-done", &res);
    Ok(res)
}

#[tauri::command]
async fn pkg_list(
    state: State<'_, AppState>,
    project_cwd: Option<String>,
) -> Result<Vec<InstalledPackage>, String> {
    let cfg = state.config_store.load().unwrap_or_default();
    let trusted = project_cwd
        .as_deref()
        .map(|cwd| {
            let eval = evaluate_project_trust(Path::new(cwd), &state.agent_dir, &cfg.project_trust);
            eval.status == TrustEvaluationStatus::Approved
        })
        .unwrap_or(false);
    list_installed_packages(&state.agent_dir, project_cwd.as_deref().map(Path::new), trusted)
}

#[tauri::command]
async fn pkg_install(
    app: AppHandle,
    state: State<'_, AppState>,
    source: String,
    local: bool,
    cwd: Option<String>,
) -> Result<Option<i32>, String> {
    let resolved = resolve_current_pi(&state)?;
    let mut args = vec!["install".to_string(), source];
    if local {
        args.push("--local".to_string());
        if let Some(dir) = &cwd {
            let cfg = state.config_store.load().unwrap_or_default();
            let eval = evaluate_project_trust(Path::new(dir), &state.agent_dir, &cfg.project_trust);
            args.extend(trust_cli_args(&eval));
        }
    }
    let run_id = format!("pkg-{}", Uuid::new_v4());
    let app_log = app.clone();
    run_pi_cli_streaming(
        &resolved,
        &args,
        cwd.as_deref().map(Path::new),
        &run_id,
        move |ev| {
            let _ = app_log.emit("quickpi://update-log", ev);
        },
    )
    .await
}

#[tauri::command]
async fn pkg_remove(
    app: AppHandle,
    state: State<'_, AppState>,
    source: String,
    local: bool,
    cwd: Option<String>,
) -> Result<Option<i32>, String> {
    let resolved = resolve_current_pi(&state)?;
    let mut args = vec!["remove".to_string(), source];
    if local {
        args.push("--local".to_string());
        if let Some(dir) = &cwd {
            let cfg = state.config_store.load().unwrap_or_default();
            let eval = evaluate_project_trust(Path::new(dir), &state.agent_dir, &cfg.project_trust);
            args.extend(trust_cli_args(&eval));
        }
    }
    let run_id = format!("pkg-{}", Uuid::new_v4());
    let app_log = app.clone();
    run_pi_cli_streaming(
        &resolved,
        &args,
        cwd.as_deref().map(Path::new),
        &run_id,
        move |ev| {
            let _ = app_log.emit("quickpi://update-log", ev);
        },
    )
    .await
}

#[tauri::command]
async fn pty_spawn(
    app: AppHandle,
    state: State<'_, AppState>,
    pty_id: String,
    cwd: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let app_emit = app.clone();
    state
        .pty
        .spawn(pty_id, Path::new(&cwd), cols, rows, move |id, data| {
            let _ = app_emit.emit("quickpi://pty-data", json!({ "ptyId": id, "data": data }));
        })
}

#[tauri::command]
async fn pty_write(state: State<'_, AppState>, pty_id: String, data: String) -> Result<(), String> {
    state.pty.write(&pty_id, &data)
}

#[tauri::command]
async fn pty_resize(
    state: State<'_, AppState>,
    pty_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state.pty.resize(&pty_id, cols, rows)
}

#[tauri::command]
async fn pty_kill(state: State<'_, AppState>, pty_id: String) -> Result<(), String> {
    state.pty.kill(&pty_id);
    Ok(())
}

#[tauri::command]
async fn open_in_external_terminal(
    state: State<'_, AppState>,
    thread_id: Option<String>,
    cwd: String,
    session_file: Option<String>,
) -> Result<(), String> {
    let resolved = resolve_current_pi(&state)?;
    // Detach RPC worker first to guarantee exclusive write ownership on .jsonl
    if let Some(tid) = thread_id {
        state.rpc.close_thread(&tid).await?;
    }
    launch_external_terminal(
        &resolved,
        Path::new(&cwd),
        session_file.as_deref().map(Path::new),
    )
}

#[tauri::command]
async fn install_cli_bridge(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let resolved = resolve_current_pi(&state)?;
    let target = bridge_install_dir();
    let staged = stage_bridge_to_uninstall_safe_dir(&target)?;
    if let Ok(exe) = std::env::current_exe() {
        let _ = register_hkcu_protocol(&exe);
    }
    let args = vec![
        "install".to_string(),
        staged.to_string_lossy().to_string(),
    ];
    let run_id = format!("bridge-{}", Uuid::new_v4());
    let app_log = app.clone();
    let code = run_pi_cli_streaming(&resolved, &args, None, &run_id, move |ev| {
        let _ = app_log.emit("quickpi://update-log", ev);
    })
    .await?;
    if code != Some(0) {
        return Err(format!("pi install bridge exited with code {code:?}"));
    }
    Ok(())
}

#[tauri::command]
async fn uninstall_cli_bridge(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let resolved = resolve_current_pi(&state)?;
    let target = bridge_install_dir();
    let args = vec![
        "remove".to_string(),
        target.to_string_lossy().to_string(),
    ];
    let run_id = format!("bridge-{}", Uuid::new_v4());
    let app_log = app.clone();
    let code = run_pi_cli_streaming(&resolved, &args, None, &run_id, move |ev| {
        let _ = app_log.emit("quickpi://update-log", ev);
    })
    .await?;
    if code != Some(0) {
        return Err(format!("pi remove bridge exited with code {code:?}"));
    }
    Ok(())
}

#[tauri::command]
async fn take_pending_handoff(
    state: State<'_, AppState>,
) -> Result<Option<HandoffPayload>, String> {
    Ok(state.pending_handoff.lock().unwrap().take())
}

#[tauri::command]
async fn quit_app(
    app: AppHandle,
    state: State<'_, AppState>,
    force: bool,
) -> Result<Vec<String>, String> {
    let streaming = state.rpc.list_streaming_threads().await;
    if !streaming.is_empty() && !force {
        return Ok(streaming);
    }
    state.rpc.shutdown_all().await;
    state.pty.kill_all();
    app.exit(0);
    Ok(Vec::new())
}

fn emit_handoff_if_present(app: &AppHandle, args: &[String]) {
    for arg in args {
        if arg.starts_with("quickpi://") {
            if let Ok(payload) = parse_quickpi_uri(arg) {
                let _ = app.emit("quickpi://handoff-open", payload);
                return;
            }
        }
    }
}

fn focus_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            focus_main_window(app);
            emit_handoff_if_present(app, &args);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let handle = app.handle().clone();

            // Register user-scope quickpi:// URI protocol (zero admin UAC)
            if let Ok(exe) = std::env::current_exe() {
                let _ = register_hkcu_protocol(&exe);
            }

            let sink = Arc::new(TauriRpcSink {
                app: handle.clone(),
                rpc_ref: Mutex::new(None),
            });
            let rpc = Arc::new(RpcManager::new(sink.clone()));
            *sink.rpc_ref.lock().unwrap() = Some(rpc.clone());

            let agent_dir = default_agent_dir();
            let app_watch = handle.clone();
            let watcher = start_agent_dir_watcher(agent_dir.clone(), move |kind| {
                let label = match kind {
                    AgentDirChangeKind::Sessions => "sessions",
                    AgentDirChangeKind::SettingsOrAuth => "settings",
                };
                let _ = app_watch.emit("quickpi://sessions-changed", json!({ "kind": label }));
            })
            .ok();

            let initial_handoff: Option<HandoffPayload> = std::env::args()
                .find(|a| a.starts_with("quickpi://"))
                .and_then(|u| parse_quickpi_uri(&u).ok());

            let config_store = ConfigStore::new(ConfigStore::default_path());
            let should_prewarm = initial_handoff.is_none();
            let prewarm_cfg = config_store.load().unwrap_or_default();
            let prewarm_agent_dir = agent_dir.clone();
            let prewarm_rpc = rpc.clone();

            let state = AppState {
                config_store,
                agent_dir,
                session_cache: Arc::new(SessionSummaryCache::new()),
                rpc,
                pty: Arc::new(PtyManager::new()),
                watcher: Mutex::new(watcher),
                pending_handoff: Mutex::new(initial_handoff),
            };
            app.manage(state);

            // Pre-spawn defaultWorkspace Pi RPC worker in background before WebView finishes booting
            if should_prewarm {
                if let Some(ws) = prewarm_cfg
                    .default_workspace
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(PathBuf::from)
                {
                    if !ws.exists() {
                        let _ = std::fs::create_dir_all(&ws);
                    }
                    let eval = evaluate_project_trust(
                        &ws,
                        &prewarm_agent_dir,
                        &prewarm_cfg.project_trust,
                    );
                    if eval.status != TrustEvaluationStatus::NeedsPrompt {
                        let env_ov = std::env::var("PI_EXECUTABLE").ok();
                        if let Ok(resolved) = resolve_pi(
                            prewarm_cfg.pi_executable_path.as_deref(),
                            env_ov.as_deref(),
                            &prewarm_agent_dir,
                            std::env::var_os("PATH").as_deref(),
                        ) {
                            let trust_args = trust_cli_args(&eval);
                            tauri::async_runtime::spawn(async move {
                                let _ = prewarm_rpc
                                    .start_prewarmed(&resolved, ws, trust_args)
                                    .await;
                            });
                        }
                    }
                }
            }

            // System Tray setup
            let show_item = MenuItem::with_id(app, "show", "Show quickPI", true, None::<&str>)?;
            let new_thread_item =
                MenuItem::with_id(app, "new_thread", "New Thread", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit quickPI", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &new_thread_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::with_id("quickpi-tray")
                .menu(&menu)
                .tooltip("quickPI — Idle")
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => focus_main_window(app),
                    "new_thread" => {
                        focus_main_window(app);
                        let _ = app.emit("quickpi://tray-new-thread", json!({}));
                    }
                    "quit" => {
                        let app_q = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let st = app_q.state::<AppState>();
                            let streaming = st.rpc.list_streaming_threads().await;
                            if !streaming.is_empty() {
                                focus_main_window(&app_q);
                                let _ = app_q.emit(
                                    "quickpi://quit-requested",
                                    json!({ "streamingThreadIds": streaming }),
                                );
                            } else {
                                st.rpc.shutdown_all().await;
                                st.pty.kill_all();
                                app_q.exit(0);
                            }
                        });
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        focus_main_window(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _ = tray_builder.build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            resolve_pi_status,
            get_app_config,
            save_app_config,
            get_initial_pi_metadata,
            save_cached_pi_metadata,
            balance_query_all,
            balance_set_opencode_key,
            balance_get_key_status,
            list_projects_and_sessions,
            search_sessions,
            read_workspace_file,
            read_session_entries_cmd,
            check_project_trust,
            save_project_trust,
            thread_start,
            thread_send_rpc,
            thread_respond_ext_ui,
            thread_close,
            git_get_changes,
            git_get_diff,
            git_create_worktree,
            git_remove_worktree,
            list_workspace_files,
            update_check_outdated,
            update_run_command,
            pkg_list,
            pkg_install,
            pkg_remove,
            pty_spawn,
            pty_write,
            pty_resize,
            pty_kill,
            open_in_external_terminal,
            install_cli_bridge,
            uninstall_cli_bridge,
            take_pending_handoff,
            quit_app,
        ])
        .run(tauri::generate_context!())
        .expect("error while running quickPI application");
}
