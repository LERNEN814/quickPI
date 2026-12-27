pub mod config_store;
pub mod git_service;
pub mod job_object;
pub mod pi_resolver;
pub mod rpc_manager;
pub mod session_store;
pub mod trust_service;
pub mod updater;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("error while running quickPI application");
}
