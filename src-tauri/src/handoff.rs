use crate::trust_service::normalize_windows_path;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use url::Url;

const BRIDGE_PACKAGE_JSON: &str =
    include_str!("../../packages/quickpi-cli-bridge/package.json");
const BRIDGE_EXTENSION_TS: &str =
    include_str!("../../packages/quickpi-cli-bridge/extensions/quickpi.ts");

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HandoffPayload {
    pub cwd: String,
    pub session_file: Option<String>,
    pub new_session: bool,
}

pub fn parse_quickpi_uri(uri: &str) -> Result<HandoffPayload, String> {
    let parsed = Url::parse(uri).map_err(|e| format!("Invalid handoff URI: {e}"))?;
    if parsed.scheme() != "quickpi" {
        return Err(format!("Unsupported URI scheme: {}", parsed.scheme()));
    }
    let mut cwd: Option<String> = None;
    let mut session_file: Option<String> = None;
    let mut new_session = false;
    for (k, v) in parsed.query_pairs() {
        match k.as_ref() {
            "cwd" if !v.trim().is_empty() => cwd = Some(v.into_owned()),
            "session" if !v.trim().is_empty() => session_file = Some(v.into_owned()),
            "newSession" => new_session = v == "1" || v.eq_ignore_ascii_case("true"),
            _ => {}
        }
    }
    let cwd = cwd.ok_or_else(|| "Missing required `cwd` parameter in quickpi:// URI".to_string())?;
    Ok(HandoffPayload {
        cwd,
        session_file,
        new_session,
    })
}

pub fn bridge_install_dir() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(|| {
            dirs::home_dir()
                .unwrap_or_else(|| PathBuf::from("."))
                .join("AppData")
                .join("Local")
        })
        .join("quickPI-bridge")
}

pub fn stage_bridge_to_uninstall_safe_dir(target_dir: &Path) -> Result<PathBuf, String> {
    let ext_dir = target_dir.join("extensions");
    fs::create_dir_all(&ext_dir)
        .map_err(|e| format!("Failed to create bridge directory {}: {e}", ext_dir.display()))?;
    fs::write(target_dir.join("package.json"), BRIDGE_PACKAGE_JSON)
        .map_err(|e| format!("Failed to write bridge package.json: {e}"))?;
    fs::write(ext_dir.join("quickpi.ts"), BRIDGE_EXTENSION_TS)
        .map_err(|e| format!("Failed to write bridge extension: {e}"))?;
    Ok(target_dir.to_path_buf())
}

#[cfg(windows)]
fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

pub fn register_hkcu_protocol(exe_path: &Path) -> Result<(), String> {
    #[cfg(windows)]
    unsafe {
        use std::ptr::null_mut;
        use windows_sys::Win32::System::Registry::{
            RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE,
            REG_OPTION_NON_VOLATILE, REG_SZ,
        };

        let set_sz = |subkey: &str, name: Option<&str>, value: &str| -> Result<(), String> {
            let mut hkey: HKEY = null_mut();
            let subkey_w = to_wide_null(subkey);
            let status = RegCreateKeyExW(
                HKEY_CURRENT_USER,
                subkey_w.as_ptr(),
                0,
                null_mut(),
                REG_OPTION_NON_VOLATILE,
                KEY_WRITE,
                null_mut(),
                &mut hkey,
                null_mut(),
            );
            if status != 0 {
                return Err(format!("RegCreateKeyExW({subkey}) failed with code {status}"));
            }
            let name_w = name.map(to_wide_null);
            let val_w = to_wide_null(value);
            let set_status = RegSetValueExW(
                hkey,
                name_w.as_ref().map(|v| v.as_ptr()).unwrap_or(std::ptr::null()),
                0,
                REG_SZ,
                val_w.as_ptr() as *const u8,
                (val_w.len() * 2) as u32,
            );
            RegCloseKey(hkey);
            if set_status != 0 {
                return Err(format!("RegSetValueExW({subkey}) failed with code {set_status}"));
            }
            Ok(())
        };

        let exe_str = exe_path.to_string_lossy();
        set_sz(r"Software\Classes\quickpi", None, "URL:quickPI Protocol")?;
        set_sz(r"Software\Classes\quickpi", Some("URL Protocol"), "")?;
        set_sz(
            r"Software\Classes\quickpi\shell\open\command",
            None,
            &format!("\"{exe_str}\" \"%1\""),
        )?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = exe_path;
        Ok(())
    }
}

pub fn is_bridge_installed(agent_dir: &Path) -> bool {
    let settings_path = agent_dir.join("settings.json");
    let Ok(raw) = fs::read_to_string(settings_path) else {
        return false;
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return false;
    };
    let Some(arr) = val.get("packages").and_then(Value::as_array) else {
        return false;
    };
    let expected_norm = normalize_windows_path(&bridge_install_dir());
    arr.iter().any(|item| {
        let src = item
            .as_str()
            .or_else(|| item.get("source").and_then(Value::as_str))
            .unwrap_or("");
        src.contains("quickpi-cli-bridge")
            || normalize_windows_path(Path::new(src)) == expected_norm
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn test_parse_quickpi_uri_session_and_new_session() {
        let p1 = parse_quickpi_uri(
            "quickpi://open?session=C%3A%5CUsers%5Cme%5Cs.jsonl&cwd=E%3A%5CProject%5Cfoo",
        )
        .unwrap();
        assert_eq!(p1.cwd, "E:\\Project\\foo");
        assert_eq!(p1.session_file.as_deref(), Some("C:\\Users\\me\\s.jsonl"));
        assert!(!p1.new_session);

        let p2 =
            parse_quickpi_uri("quickpi://open?cwd=E%3A%5CProject%5Cfoo&newSession=1").unwrap();
        assert_eq!(p2.cwd, "E:\\Project\\foo");
        assert!(p2.session_file.is_none());
        assert!(p2.new_session);

        assert!(parse_quickpi_uri("https://example.com").is_err());
        assert!(parse_quickpi_uri("quickpi://open?session=foo").is_err());
    }

    #[test]
    fn test_stage_bridge_writes_standalone_pi_package_outside_app_dir() {
        let dir = tempdir().unwrap();
        let target = dir.path().join("quickPI-bridge");
        let staged = stage_bridge_to_uninstall_safe_dir(&target).unwrap();
        assert_eq!(staged, target);
        let pkg_raw = fs::read_to_string(staged.join("package.json")).unwrap();
        let pkg: serde_json::Value = serde_json::from_str(&pkg_raw).unwrap();
        assert_eq!(pkg["keywords"][0], "pi-package");
        assert!(pkg.get("dependencies").is_none());
        assert!(staged.join("extensions").join("quickpi.ts").is_file());
    }
}
