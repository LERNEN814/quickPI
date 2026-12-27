use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::ffi::OsStr;
use std::fs;
use std::path::{Component, Path, PathBuf};
use thiserror::Error;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PiResolutionSource {
    Override,
    Env,
    Managed,
    Path,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedPi {
    pub program: PathBuf,
    pub prefix_args: Vec<String>,
    pub extra_env: Vec<(String, String)>,
    pub version: Option<String>,
    pub source: PiResolutionSource,
}

#[derive(Debug, Error)]
pub enum PiResolveError {
    #[error("Pi CLI not found. Install @earendil-works/pi-coding-agent or configure a custom path in Settings.")]
    NotFound,
    #[error("Invalid Pi installation: {0}")]
    Invalid(String),
}

pub fn default_agent_dir() -> PathBuf {
    if let Ok(env_dir) = std::env::var("PI_CODING_AGENT_DIR") {
        if !env_dir.trim().is_empty() {
            return PathBuf::from(env_dir);
        }
    }
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".pi")
        .join("agent")
}

fn is_valid_version_token(ver: &str) -> bool {
    !ver.is_empty()
        && ver != "."
        && ver != ".."
        && ver
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'+' | b'-'))
}

pub fn read_managed_version(agent_dir: &Path) -> Option<String> {
    let current_file = agent_dir.join("install").join("current-version");
    let raw = fs::read_to_string(current_file).ok()?;
    let ver = raw.trim().to_string();
    if is_valid_version_token(&ver) {
        Some(ver)
    } else {
        None
    }
}

fn find_in_path(candidates: &[&str], path_env: Option<&OsStr>) -> Option<PathBuf> {
    let paths = path_env?;
    for dir in std::env::split_paths(paths) {
        for cand in candidates {
            let full = dir.join(cand);
            if full.is_file() {
                return Some(full);
            }
        }
    }
    None
}

fn resolve_node_binary(path_env: Option<&OsStr>) -> Option<PathBuf> {
    #[cfg(windows)]
    let names = &["node.exe", "node"];
    #[cfg(not(windows))]
    let names = &["node"];
    find_in_path(names, path_env)
}

fn try_unwrap_cmd_shim(cmd_path: &Path, path_env: Option<&OsStr>) -> Option<ResolvedPi> {
    let dir = cmd_path.parent()?;
    let node = resolve_node_binary(path_env)?;
    // 1. Check standard npm global shim sibling paths
    let candidates = [
        dir.join("pi-launcher.js"),
        dir.join("node_modules")
            .join("@earendil-works")
            .join("pi-coding-agent")
            .join("dist")
            .join("cli.js"),
        dir.join("node_modules")
            .join("@mariozechner")
            .join("pi-coding-agent")
            .join("dist")
            .join("cli.js"),
    ];
    for cand in candidates {
        if cand.is_file() {
            return Some(ResolvedPi {
                program: node,
                prefix_args: vec![cand.to_string_lossy().to_string()],
                extra_env: Vec::new(),
                version: None,
                source: PiResolutionSource::Path,
            });
        }
    }
    None
}

fn resolve_explicit_path(
    raw: &str,
    source: PiResolutionSource,
    path_env: Option<&OsStr>,
) -> Result<ResolvedPi, PiResolveError> {
    let p = PathBuf::from(raw.trim());
    if !p.is_file() {
        return Err(PiResolveError::Invalid(format!(
            "Configured Pi executable does not exist: {}",
            p.display()
        )));
    }
    if p.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("js") || e.eq_ignore_ascii_case("mjs"))
        .unwrap_or(false)
    {
        let node = resolve_node_binary(path_env)
            .ok_or_else(|| PiResolveError::Invalid("Node.js not found in PATH".to_string()))?;
        return Ok(ResolvedPi {
            program: node,
            prefix_args: vec![p.to_string_lossy().to_string()],
            extra_env: Vec::new(),
            version: None,
            source,
        });
    }
    Ok(ResolvedPi {
        program: p,
        prefix_args: Vec::new(),
        extra_env: Vec::new(),
        version: None,
        source,
    })
}

fn resolve_managed_install(
    agent_dir: &Path,
    path_env: Option<&OsStr>,
) -> Result<Option<ResolvedPi>, PiResolveError> {
    let install_root = agent_dir.join("install");
    let manifest = install_root.join("managed-install.json");
    if !manifest.is_file() {
        return Ok(None);
    }
    let version = read_managed_version(agent_dir).ok_or_else(|| {
        PiResolveError::Invalid("Managed install current-version is missing or invalid".to_string())
    })?;
    let pkg_dir = install_root
        .join("releases")
        .join(&version)
        .join("node_modules")
        .join("@earendil-works")
        .join("pi-coding-agent");
    let pkg_json_path = pkg_dir.join("package.json");
    let pkg_raw = fs::read_to_string(&pkg_json_path).map_err(|e| {
        PiResolveError::Invalid(format!(
            "Failed to read managed release package.json {}: {e}",
            pkg_json_path.display()
        ))
    })?;
    let pkg_json: Value = serde_json::from_str(&pkg_raw)
        .map_err(|e| PiResolveError::Invalid(format!("Invalid release package.json: {e}")))?;

    let bin_rel = match pkg_json.get("bin") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Object(map)) => map
            .get("pi")
            .and_then(Value::as_str)
            .ok_or_else(|| PiResolveError::Invalid("No `bin.pi` in release package.json".to_string()))?
            .to_string(),
        _ => {
            return Err(PiResolveError::Invalid(
                "Missing `bin` field in release package.json".to_string(),
            ))
        }
    };

    let rel_path = Path::new(&bin_rel);
    if rel_path.is_absolute()
        || rel_path
            .components()
            .any(|c| matches!(c, Component::ParentDir))
    {
        return Err(PiResolveError::Invalid(format!(
            "Unsafe bin path in package.json: {bin_rel}"
        )));
    }

    let cli_path = pkg_dir.join(rel_path);
    if !cli_path.is_file() {
        return Err(PiResolveError::Invalid(format!(
            "Managed Pi CLI entrypoint missing: {}",
            cli_path.display()
        )));
    }

    let node = resolve_node_binary(path_env)
        .ok_or_else(|| PiResolveError::Invalid("Node.js not found in PATH".to_string()))?;

    Ok(Some(ResolvedPi {
        program: node,
        prefix_args: vec![cli_path.to_string_lossy().to_string()],
        extra_env: vec![(
            "PI_MANAGED_INSTALL_ROOT".to_string(),
            install_root.to_string_lossy().to_string(),
        )],
        version: Some(version),
        source: PiResolutionSource::Managed,
    }))
}

pub fn resolve_pi(
    override_path: Option<&str>,
    env_override: Option<&str>,
    agent_dir: &Path,
    path_env: Option<&OsStr>,
) -> Result<ResolvedPi, PiResolveError> {
    if let Some(ov) = override_path.filter(|s| !s.trim().is_empty()) {
        return resolve_explicit_path(ov, PiResolutionSource::Override, path_env);
    }
    if let Some(ev) = env_override.filter(|s| !s.trim().is_empty()) {
        return resolve_explicit_path(ev, PiResolutionSource::Env, path_env);
    }
    if let Some(managed) = resolve_managed_install(agent_dir, path_env)? {
        return Ok(managed);
    }

    // Check pi-launcher.js inside agent_dir/bin if present
    let launcher_js = agent_dir.join("bin").join("pi-launcher.js");
    if launcher_js.is_file() {
        if let Some(node) = resolve_node_binary(path_env) {
            return Ok(ResolvedPi {
                program: node,
                prefix_args: vec![launcher_js.to_string_lossy().to_string()],
                extra_env: Vec::new(),
                version: read_managed_version(agent_dir),
                source: PiResolutionSource::Managed,
            });
        }
    }

    #[cfg(windows)]
    let pi_names = &["pi.exe", "pi.cmd", "pi"];
    #[cfg(not(windows))]
    let pi_names = &["pi"];

    if let Some(found) = find_in_path(pi_names, path_env) {
        if found
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"))
            .unwrap_or(false)
        {
            if let Some(unwrapped) = try_unwrap_cmd_shim(&found, path_env) {
                return Ok(unwrapped);
            }
        }
        return Ok(ResolvedPi {
            program: found,
            prefix_args: Vec::new(),
            extra_env: Vec::new(),
            version: None,
            source: PiResolutionSource::Path,
        });
    }

    Err(PiResolveError::NotFound)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    fn write_fake_release(agent_dir: &Path, version: &str) -> PathBuf {
        let pkg_dir = agent_dir
            .join("install")
            .join("releases")
            .join(version)
            .join("node_modules")
            .join("@earendil-works")
            .join("pi-coding-agent");
        let dist_dir = pkg_dir.join("dist");
        fs::create_dir_all(&dist_dir).unwrap();
        fs::write(
            pkg_dir.join("package.json"),
            format!(
                r#"{{"name":"@earendil-works/pi-coding-agent","version":"{version}","bin":{{"pi":"dist/cli.js"}}}}"#
            ),
        )
        .unwrap();
        let cli = dist_dir.join("cli.js");
        fs::write(&cli, "console.log('ok');").unwrap();
        cli
    }

    #[test]
    fn test_resolves_managed_install_current_version_and_picks_up_version_bump() {
        let tmp = tempdir().unwrap();
        let agent_dir = tmp.path().join(".pi").join("agent");
        let install_dir = agent_dir.join("install");
        fs::create_dir_all(&install_dir).unwrap();
        fs::write(
            install_dir.join("managed-install.json"),
            r#"{"kind":"pi-managed-install","schemaVersion":1}"#,
        )
        .unwrap();
        let cli_v1 = write_fake_release(&agent_dir, "1.12.0");
        let cli_v2 = write_fake_release(&agent_dir, "1.13.0");
        fs::write(install_dir.join("current-version"), "1.12.0\n").unwrap();

        let r1 = resolve_pi(None, None, &agent_dir, std::env::var_os("PATH").as_deref()).unwrap();
        assert_eq!(r1.source, PiResolutionSource::Managed);
        assert_eq!(r1.version.as_deref(), Some("1.12.0"));
        assert_eq!(PathBuf::from(&r1.prefix_args[0]), cli_v1);
        assert!(r1
            .extra_env
            .iter()
            .any(|(k, _)| k == "PI_MANAGED_INSTALL_ROOT"));

        fs::write(install_dir.join("current-version"), "1.13.0\n").unwrap();
        let r2 = resolve_pi(None, None, &agent_dir, std::env::var_os("PATH").as_deref()).unwrap();
        assert_eq!(r2.version.as_deref(), Some("1.13.0"));
        assert_eq!(PathBuf::from(&r2.prefix_args[0]), cli_v2);
    }

    #[test]
    fn test_override_takes_precedence_and_missing_returns_not_found() {
        let tmp = tempdir().unwrap();
        let fake_bin = tmp.path().join("custom-pi.exe");
        fs::write(&fake_bin, "bin").unwrap();

        let r = resolve_pi(
            Some(fake_bin.to_str().unwrap()),
            None,
            &tmp.path().join("empty-agent"),
            Some(OsStr::new("")),
        )
        .unwrap();
        assert_eq!(r.source, PiResolutionSource::Override);
        assert_eq!(r.program, fake_bin);

        let err = resolve_pi(
            None,
            None,
            &tmp.path().join("empty-agent"),
            Some(OsStr::new("")),
        );
        assert!(matches!(err, Err(PiResolveError::NotFound)));
    }

    #[test]
    fn test_pi_cmd_shim_resolves_directly_to_node_cli_js_avoiding_cmd_shell() {
        let tmp = tempdir().unwrap();
        let bin_dir = tmp.path().join("npm-bin");
        let pkg_dist = bin_dir
            .join("node_modules")
            .join("@earendil-works")
            .join("pi-coding-agent")
            .join("dist");
        fs::create_dir_all(&pkg_dist).unwrap();
        let cli_js = pkg_dist.join("cli.js");
        fs::write(&cli_js, "console.log('hi');").unwrap();
        fs::write(
            bin_dir.join("pi.cmd"),
            "@ECHO off\r\nnode \"%~dp0\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\cli.js\" %*\r\n",
        )
        .unwrap();

        let path_val = format!(
            "{};{}",
            bin_dir.to_string_lossy(),
            std::env::var("PATH").unwrap_or_default()
        );
        let resolved = resolve_pi(
            None,
            None,
            &tmp.path().join("no-managed"),
            Some(OsStr::new(&path_val)),
        )
        .unwrap();
        assert_eq!(resolved.source, PiResolutionSource::Path);
        assert!(
            resolved
                .program
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_lowercase()
                .starts_with("node"),
            "expected direct node binary instead of .cmd shim, got {:?}",
            resolved.program
        );
        assert_eq!(PathBuf::from(&resolved.prefix_args[0]), cli_js);
    }
}
