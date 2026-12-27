use quickpi_lib::pi_resolver::{default_agent_dir, resolve_pi, PiResolutionSource};
use quickpi_lib::rpc_manager::{RpcManager, RpcSink, RpcStartOptions};
use quickpi_lib::session_store::scan_projects_and_sessions;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::sync::Arc;
use tempfile::tempdir;

struct NoopSink;
impl RpcSink for NoopSink {
    fn emit_rpc_event(&self, _: &str, _: Value) {}
    fn emit_ext_ui(&self, _: &str, _: Value) {}
    fn emit_worker_exit(&self, _: &str, _: Option<i32>, _: Vec<String>) {}
}

#[tokio::test]
async fn live_local_pi_v1_12_rpc_handshake_and_zero_mutation() {
    if std::env::var("QUICKPI_LIVE_SMOKE").is_err() {
        eprintln!("Skipping live Pi smoke test (set QUICKPI_LIVE_SMOKE=1 to run)");
        return;
    }

    let agent_dir = default_agent_dir();
    let settings_path = agent_dir.join("settings.json");
    let trust_path = agent_dir.join("trust.json");
    let settings_before = fs::read(&settings_path).ok();
    let trust_before = fs::read(&trust_path).ok();

    let resolved = resolve_pi(
        None,
        std::env::var("PI_EXECUTABLE").ok().as_deref(),
        &agent_dir,
        std::env::var_os("PATH").as_deref(),
    )
    .expect("Local Pi CLI must resolve");
    assert_eq!(resolved.source, PiResolutionSource::Managed);
    assert!(
        resolved.version.is_some(),
        "Expected managed Pi version to be detected"
    );

    let tmp_cwd = tempdir().unwrap();
    let mgr = RpcManager::new(Arc::new(NoopSink));
    mgr.start_thread(
        &resolved,
        RpcStartOptions {
            thread_id: "live-smoke".into(),
            cwd: tmp_cwd.path().to_path_buf(),
            session_file: None,
            fork_from: None,
            no_session: true,
            trust_args: vec!["--no-approve".into()],
            initial_name: None,
        },
    )
    .await
    .expect("Failed to start live Pi RPC subprocess");

    let state = mgr
        .send_command("live-smoke", json!({ "type": "get_state" }))
        .await
        .expect("get_state failed");
    assert_eq!(state["success"], true, "get_state response: {state}");

    let commands = mgr
        .send_command("live-smoke", json!({ "type": "get_commands" }))
        .await
        .expect("get_commands failed");
    assert_eq!(commands["success"], true, "get_commands response: {commands}");
    assert!(commands["data"]["commands"].is_array());

    let models = mgr
        .send_command("live-smoke", json!({ "type": "get_available_models" }))
        .await
        .expect("get_available_models failed");
    assert_eq!(models["success"], true, "get_available_models response: {models}");
    assert!(models["data"]["models"].is_array());

    mgr.close_thread("live-smoke")
        .await
        .expect("orderly shutdown failed");

    // Verify zero-process session scanner reads real ~/.pi/agent/sessions/
    let projects = scan_projects_and_sessions(&agent_dir.join("sessions"), &[], &HashMap::new());
    assert!(
        !projects.is_empty(),
        "Expected real ~/.pi/agent/sessions/ scan to discover projects"
    );

    // Strictly verify ZERO mutation to ~/.pi/agent/settings.json and trust.json
    assert_eq!(fs::read(&settings_path).ok(), settings_before);
    assert_eq!(fs::read(&trust_path).ok(), trust_before);
}
