use crate::config_store::atomic_replace;
use chrono::Utc;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use url::Url;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BalanceCurrencyInfo {
    pub currency: String,
    pub total_balance: String,
    pub granted_balance: Option<String>,
    pub topped_up_balance: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuotaWindowInfo {
    pub label: String,
    pub used_percent: f64,
    pub status: Option<String>,
    pub resets_in_seconds: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderBalanceSnapshot {
    pub id: String,
    pub kind: String,
    pub display_name: String,
    pub source_label: String,
    pub key_hint: Option<String>,
    pub status: String,
    pub is_available: Option<bool>,
    pub primary_currency: Option<String>,
    pub primary_balance: Option<String>,
    pub balances: Vec<BalanceCurrencyInfo>,
    pub quota_windows: Vec<QuotaWindowInfo>,
    pub dashboard_url: Option<String>,
    pub error: Option<String>,
    pub fetched_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BalanceOverview {
    pub providers: Vec<ProviderBalanceSnapshot>,
    pub fetched_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BalanceKeyStatus {
    pub configured: bool,
    pub masked_hint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct BalanceSecretsFile {
    #[serde(default)]
    opencode_api_key: Option<String>,
}

#[derive(Debug, Clone)]
pub struct BalanceEndpoints {
    pub deepseek_balance_url: String,
    pub opencode_primary_url: String,
    pub opencode_fallback_url: String,
}

impl Default for BalanceEndpoints {
    fn default() -> Self {
        Self {
            deepseek_balance_url: "https://api.deepseek.com/user/balance".to_string(),
            opencode_primary_url: "https://opencode.ai/inference/go/v1/usage".to_string(),
            opencode_fallback_url: "https://opencode.ai/zen/go/v1/usage".to_string(),
        }
    }
}

#[derive(Debug, Clone)]
enum ProviderKind {
    DeepSeek,
    OpenCode,
}

#[derive(Debug, Clone)]
struct BalanceCandidate {
    id: String,
    kind: ProviderKind,
    display_name: String,
    source_label: String,
    api_key: String,
}

pub fn default_secrets_path() -> PathBuf {
    dirs::config_dir()
        .unwrap_or_else(|| {
            dirs::home_dir()
                .unwrap_or_else(|| PathBuf::from("."))
                .join("AppData")
                .join("Roaming")
        })
        .join("quickPI")
        .join("balance_secrets.json")
}

fn mask_api_key(key: &str) -> String {
    let trimmed = key.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() < 10 {
        return "***".to_string();
    }
    let prefix: String = chars[..3].iter().collect();
    let suffix: String = chars[chars.len() - 4..].iter().collect();
    format!("{prefix}...{suffix}")
}

fn read_json_strip_bom(path: &Path) -> Option<Value> {
    let raw = fs::read_to_string(path).ok()?;
    let clean = raw.trim_start_matches('\u{feff}').trim();
    if clean.is_empty() {
        return None;
    }
    serde_json::from_str::<Value>(clean).ok()
}

fn load_secrets(secrets_path: &Path) -> BalanceSecretsFile {
    let Ok(raw) = fs::read_to_string(secrets_path) else {
        return BalanceSecretsFile::default();
    };
    let clean = raw.trim_start_matches('\u{feff}').trim();
    serde_json::from_str::<BalanceSecretsFile>(clean).unwrap_or_default()
}

pub fn get_opencode_key_status(secrets_path: &Path) -> BalanceKeyStatus {
    let secrets = load_secrets(secrets_path);
    match secrets
        .opencode_api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(k) => BalanceKeyStatus {
            configured: true,
            masked_hint: Some(mask_api_key(k)),
        },
        None => BalanceKeyStatus {
            configured: false,
            masked_hint: None,
        },
    }
}

pub fn set_opencode_api_key(
    secrets_path: &Path,
    api_key: Option<String>,
) -> Result<BalanceKeyStatus, String> {
    let cleaned = api_key
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let mut secrets = load_secrets(secrets_path);
    secrets.opencode_api_key = cleaned.clone();

    if let Some(parent) = secrets_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create secrets dir {}: {e}", parent.display()))?;
    }
    let json = serde_json::to_string_pretty(&secrets)
        .map_err(|e| format!("Failed to serialize balance secrets: {e}"))?;
    let tmp_name = format!("balance_secrets.{}.tmp", Uuid::new_v4().simple());
    let tmp_path = secrets_path.with_file_name(tmp_name);
    fs::write(&tmp_path, json)
        .map_err(|e| format!("Failed to write temp secrets file: {e}"))?;
    if let Err(err) = atomic_replace(&tmp_path, secrets_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    Ok(match cleaned {
        Some(k) => BalanceKeyStatus {
            configured: true,
            masked_hint: Some(mask_api_key(&k)),
        },
        None => BalanceKeyStatus {
            configured: false,
            masked_hint: None,
        },
    })
}

fn resolve_key_value(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(var_name) = trimmed.strip_prefix('$') {
        let name = var_name.trim_matches(|c| c == '{' || c == '}');
        if !name.is_empty() {
            if let Ok(val) = std::env::var(name) {
                let v = val.trim().to_string();
                if !v.is_empty() {
                    return Some(v);
                }
            }
        }
        return None;
    }
    Some(trimmed.to_string())
}

fn extract_auth_entry_key(val: &Value) -> Option<String> {
    if let Some(s) = val.as_str() {
        return resolve_key_value(s);
    }
    let obj = val.as_object()?;
    for field in ["apiKey", "key", "access", "token"] {
        if let Some(s) = obj.get(field).and_then(Value::as_str) {
            if let Some(k) = resolve_key_value(s) {
                return Some(k);
            }
        }
    }
    None
}

fn url_host_lower(raw_url: &str) -> Option<String> {
    Url::parse(raw_url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.to_ascii_lowercase()))
}

fn discover_candidates(agent_dir: &Path, secrets_path: &Path) -> Vec<BalanceCandidate> {
    let mut deepseek_candidates: Vec<BalanceCandidate> = Vec::new();
    let mut seen_ds_keys: HashSet<String> = HashSet::new();
    let mut opencode_candidate: Option<BalanceCandidate> = None;

    // 1. Highest precedence for OpenCode: explicit quickPI balance_secrets.json override
    let secrets = load_secrets(secrets_path);
    if let Some(key) = secrets
        .opencode_api_key
        .as_deref()
        .and_then(resolve_key_value)
    {
        opencode_candidate = Some(BalanceCandidate {
            id: "opencode:quickpi-key".to_string(),
            kind: ProviderKind::OpenCode,
            display_name: "OpenCode Go".to_string(),
            source_label: "quickPI Settings".to_string(),
            api_key: key,
        });
    }

    // 2. Read-only scan of ~/.pi/agent/models.json
    if let Some(models_doc) = read_json_strip_bom(&agent_dir.join("models.json")) {
        if let Some(providers) = models_doc.get("providers").and_then(Value::as_object) {
            let mut keys: Vec<&String> = providers.keys().collect();
            keys.sort();
            for provider_key in keys {
                let pval = &providers[provider_key];
                let base_url = pval
                    .get("baseUrl")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                let host = url_host_lower(base_url).unwrap_or_default();
                let Some(api_key) = pval
                    .get("apiKey")
                    .and_then(Value::as_str)
                    .and_then(resolve_key_value)
                else {
                    continue;
                };

                if host == "api.deepseek.com" {
                    if seen_ds_keys.insert(api_key.clone()) {
                        deepseek_candidates.push(BalanceCandidate {
                            id: format!("deepseek:{provider_key}"),
                            kind: ProviderKind::DeepSeek,
                            display_name: "DeepSeek".to_string(),
                            source_label: format!("models.json · {provider_key}"),
                            api_key,
                        });
                    }
                } else if opencode_candidate.is_none()
                    && (host == "opencode.ai"
                        || host.ends_with(".opencode.ai")
                        || provider_key.to_ascii_lowercase().contains("opencode"))
                {
                    opencode_candidate = Some(BalanceCandidate {
                        id: format!("opencode:{provider_key}"),
                        kind: ProviderKind::OpenCode,
                        display_name: "OpenCode Go".to_string(),
                        source_label: format!("models.json · {provider_key}"),
                        api_key,
                    });
                }
            }
        }
    }

    // 3. Read-only scan of ~/.pi/agent/auth.json
    if let Some(auth_doc) = read_json_strip_bom(&agent_dir.join("auth.json")) {
        if let Some(map) = auth_doc.as_object() {
            for (k, v) in map {
                let k_low = k.to_ascii_lowercase();
                let Some(api_key) = extract_auth_entry_key(v) else {
                    continue;
                };
                if k_low == "deepseek" && seen_ds_keys.insert(api_key.clone()) {
                    deepseek_candidates.push(BalanceCandidate {
                        id: format!("deepseek:auth-{k}"),
                        kind: ProviderKind::DeepSeek,
                        display_name: "DeepSeek".to_string(),
                        source_label: format!("auth.json · {k}"),
                        api_key,
                    });
                } else if opencode_candidate.is_none() && k_low.contains("opencode") {
                    opencode_candidate = Some(BalanceCandidate {
                        id: format!("opencode:auth-{k}"),
                        kind: ProviderKind::OpenCode,
                        display_name: "OpenCode Go".to_string(),
                        source_label: format!("auth.json · {k}"),
                        api_key,
                    });
                }
            }
        }
    }

    // 4. Environment variables fallback
    if let Ok(ds_env) = std::env::var("DEEPSEEK_API_KEY") {
        let trimmed = ds_env.trim().to_string();
        if !trimmed.is_empty() && seen_ds_keys.insert(trimmed.clone()) {
            deepseek_candidates.push(BalanceCandidate {
                id: "deepseek:env".to_string(),
                kind: ProviderKind::DeepSeek,
                display_name: "DeepSeek".to_string(),
                source_label: "env · DEEPSEEK_API_KEY".to_string(),
                api_key: trimmed,
            });
        }
    }

    if opencode_candidate.is_none() {
        if let Ok(oc_env) = std::env::var("OPENCODE_API_KEY") {
            let trimmed = oc_env.trim().to_string();
            if !trimmed.is_empty() {
                opencode_candidate = Some(BalanceCandidate {
                    id: "opencode:env".to_string(),
                    kind: ProviderKind::OpenCode,
                    display_name: "OpenCode Go".to_string(),
                    source_label: "env · OPENCODE_API_KEY".to_string(),
                    api_key: trimmed,
                });
            }
        }
    }

    let mut out = deepseek_candidates;
    if let Some(oc) = opencode_candidate {
        out.push(oc);
    }
    out
}

fn format_balance_str(val: Option<&Value>) -> Option<String> {
    match val? {
        Value::String(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

async fn query_deepseek(
    client: &Client,
    cand: &BalanceCandidate,
    url: &str,
) -> ProviderBalanceSnapshot {
    let now = Utc::now().timestamp_millis();
    let base_snap = ProviderBalanceSnapshot {
        id: cand.id.clone(),
        kind: "deepseek".to_string(),
        display_name: cand.display_name.clone(),
        source_label: cand.source_label.clone(),
        key_hint: Some(mask_api_key(&cand.api_key)),
        status: "error".to_string(),
        is_available: None,
        primary_currency: None,
        primary_balance: None,
        balances: Vec::new(),
        quota_windows: Vec::new(),
        dashboard_url: Some("https://platform.deepseek.com/top_up".to_string()),
        error: None,
        fetched_at_ms: now,
    };

    let resp = match client
        .get(url)
        .header("Authorization", format!("Bearer {}", cand.api_key))
        .header("Accept", "application/json")
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return ProviderBalanceSnapshot {
                error: Some(format!("Network error: {e}")),
                ..base_snap
            };
        }
    };

    let code = resp.status().as_u16();
    if code == 401 || code == 403 {
        return ProviderBalanceSnapshot {
            status: "auth_error".to_string(),
            error: Some("Invalid DeepSeek API key".to_string()),
            ..base_snap
        };
    }
    if !resp.status().is_success() {
        return ProviderBalanceSnapshot {
            error: Some(format!("HTTP {code} from DeepSeek balance API")),
            ..base_snap
        };
    }

    let body: Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => {
            return ProviderBalanceSnapshot {
                error: Some(format!("Invalid JSON response: {e}")),
                ..base_snap
            };
        }
    };

    let is_available = body.get("is_available").and_then(Value::as_bool);
    let mut balances: Vec<BalanceCurrencyInfo> = Vec::new();
    if let Some(arr) = body.get("balance_infos").and_then(Value::as_array) {
        for item in arr {
            let currency = item
                .get("currency")
                .and_then(Value::as_str)
                .unwrap_or("CNY")
                .to_string();
            let total_balance =
                format_balance_str(item.get("total_balance")).unwrap_or_else(|| "0.00".to_string());
            let granted_balance = format_balance_str(item.get("granted_balance"));
            let topped_up_balance = format_balance_str(item.get("topped_up_balance"));
            balances.push(BalanceCurrencyInfo {
                currency,
                total_balance,
                granted_balance,
                topped_up_balance,
            });
        }
    }

    if is_available.is_none() && balances.is_empty() {
        return ProviderBalanceSnapshot {
            status: "error".to_string(),
            error: Some("Unexpected DeepSeek balance response".to_string()),
            ..base_snap
        };
    }

    let parse_bal = |b: &BalanceCurrencyInfo| b.total_balance.parse::<f64>().unwrap_or(0.0);

    // Prefer positive CNY -> any positive currency -> CNY -> first entry
    let primary = balances
        .iter()
        .find(|b| b.currency.eq_ignore_ascii_case("CNY") && parse_bal(b) > 0.0)
        .or_else(|| balances.iter().find(|b| parse_bal(b) > 0.0))
        .or_else(|| {
            balances
                .iter()
                .find(|b| b.currency.eq_ignore_ascii_case("CNY"))
        })
        .or_else(|| balances.first())
        .cloned();

    let (primary_currency, primary_balance, numeric_val) = match primary {
        Some(p) => {
            let n = parse_bal(&p);
            (Some(p.currency), Some(p.total_balance), n)
        }
        None => (None, None, 0.0),
    };

    let status = if is_available == Some(false) || numeric_val <= 0.0 {
        "exhausted".to_string()
    } else {
        let is_low = match primary_currency.as_deref() {
            Some(c) if c.eq_ignore_ascii_case("USD") => numeric_val < 2.0,
            _ => numeric_val < 10.0,
        };
        if is_low {
            "low".to_string()
        } else {
            "ok".to_string()
        }
    };

    ProviderBalanceSnapshot {
        status,
        is_available,
        primary_currency,
        primary_balance,
        balances,
        error: None,
        ..base_snap
    }
}

fn parse_opencode_quota_windows(body: &Value) -> Vec<QuotaWindowInfo> {
    let root = body.get("usage").filter(|v| v.is_object()).unwrap_or(body);
    let defs = [
        ("rolling", "5h"),
        ("fiveHour", "5h"),
        ("5h", "5h"),
        ("weekly", "Weekly"),
        ("monthly", "Monthly"),
    ];
    let mut windows = Vec::new();
    let mut seen_labels: HashSet<&str> = HashSet::new();

    for (key, label) in defs {
        if seen_labels.contains(label) {
            continue;
        }
        let Some(obj) = root.get(key).and_then(Value::as_object) else {
            continue;
        };
        let pct_raw = obj
            .get("percent")
            .or_else(|| obj.get("usedPercent"))
            .or_else(|| obj.get("used_percent"))
            .and_then(|v| {
                v.as_f64()
                    .or_else(|| v.as_str().and_then(|s| s.parse::<f64>().ok()))
            });
        let Some(pct) = pct_raw else {
            continue;
        };
        let used_percent = pct.clamp(0.0, 100.0);
        let status = obj.get("status").and_then(Value::as_str).map(String::from);
        let resets_in_seconds = obj
            .get("resets_in_seconds")
            .or_else(|| obj.get("resetsInSeconds"))
            .and_then(Value::as_u64);

        seen_labels.insert(label);
        windows.push(QuotaWindowInfo {
            label: label.to_string(),
            used_percent,
            status,
            resets_in_seconds,
        });
    }
    windows
}

async fn query_opencode(
    client: &Client,
    cand: &BalanceCandidate,
    endpoints: &BalanceEndpoints,
) -> ProviderBalanceSnapshot {
    let now = Utc::now().timestamp_millis();
    let base_snap = ProviderBalanceSnapshot {
        id: cand.id.clone(),
        kind: "opencode".to_string(),
        display_name: cand.display_name.clone(),
        source_label: cand.source_label.clone(),
        key_hint: Some(mask_api_key(&cand.api_key)),
        status: "error".to_string(),
        is_available: None,
        primary_currency: None,
        primary_balance: None,
        balances: Vec::new(),
        quota_windows: Vec::new(),
        dashboard_url: Some("https://opencode.ai/console".to_string()),
        error: None,
        fetched_at_ms: now,
    };

    let mut resp = match client
        .get(&endpoints.opencode_primary_url)
        .header("Authorization", format!("Bearer {}", cand.api_key))
        .header("Accept", "application/json")
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return ProviderBalanceSnapshot {
                error: Some(format!("Network error: {e}")),
                ..base_snap
            };
        }
    };

    let mut code = resp.status().as_u16();
    if code == 404 || code == 410 {
        resp = match client
            .get(&endpoints.opencode_fallback_url)
            .header("Authorization", format!("Bearer {}", cand.api_key))
            .header("Accept", "application/json")
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                return ProviderBalanceSnapshot {
                    error: Some(format!("Network error: {e}")),
                    ..base_snap
                };
            }
        };
        code = resp.status().as_u16();
    }

    if code == 401 || code == 403 {
        return ProviderBalanceSnapshot {
            status: "auth_error".to_string(),
            error: Some("OpenCode key unauthorized (check Go subscription key)".to_string()),
            ..base_snap
        };
    }
    if code == 404 || code == 410 {
        return ProviderBalanceSnapshot {
            error: Some("Go subscription quota unavailable for this key".to_string()),
            ..base_snap
        };
    }
    if !resp.status().is_success() {
        return ProviderBalanceSnapshot {
            error: Some(format!("HTTP {code} from OpenCode Go usage API")),
            ..base_snap
        };
    }

    let body: Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => {
            return ProviderBalanceSnapshot {
                error: Some(format!("Invalid JSON response: {e}")),
                ..base_snap
            };
        }
    };

    let quota_windows = parse_opencode_quota_windows(&body);
    if quota_windows.is_empty() {
        return ProviderBalanceSnapshot {
            error: Some("No Go quota windows found in response".to_string()),
            ..base_snap
        };
    }

    let is_rate_limited = quota_windows.iter().any(|w| {
        w.status
            .as_deref()
            .map(|s| s.eq_ignore_ascii_case("rate-limited"))
            .unwrap_or(false)
            || w.used_percent >= 100.0
    });
    let max_pct = quota_windows
        .iter()
        .map(|w| w.used_percent)
        .fold(0.0_f64, f64::max);

    let status = if is_rate_limited {
        "exhausted".to_string()
    } else if max_pct >= 85.0 {
        "low".to_string()
    } else {
        "ok".to_string()
    };

    ProviderBalanceSnapshot {
        status,
        is_available: Some(!is_rate_limited),
        quota_windows,
        error: None,
        ..base_snap
    }
}

pub async fn query_all_balances(
    agent_dir: &Path,
    secrets_path: &Path,
    endpoints: &BalanceEndpoints,
) -> BalanceOverview {
    let candidates = discover_candidates(agent_dir, secrets_path);
    let fetched_at_ms = Utc::now().timestamp_millis();
    if candidates.is_empty() {
        return BalanceOverview {
            providers: Vec::new(),
            fetched_at_ms,
        };
    }

    let client = Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .unwrap_or_else(|_| Client::new());

    let mut handles = Vec::with_capacity(candidates.len());
    for cand in candidates {
        let client_clone = client.clone();
        let ep_clone = endpoints.clone();
        handles.push(tokio::spawn(async move {
            match cand.kind {
                ProviderKind::DeepSeek => {
                    query_deepseek(&client_clone, &cand, &ep_clone.deepseek_balance_url).await
                }
                ProviderKind::OpenCode => query_opencode(&client_clone, &cand, &ep_clone).await,
            }
        }));
    }

    let mut providers = Vec::with_capacity(handles.len());
    for h in handles {
        if let Ok(snap) = h.await {
            providers.push(snap);
        }
    }

    BalanceOverview {
        providers,
        fetched_at_ms: Utc::now().timestamp_millis(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::collections::HashMap;
    use std::fs;
    use std::sync::Arc;
    use tempfile::tempdir;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn spawn_mock_http_server(
        routes: HashMap<String, (u16, String)>,
    ) -> (String, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let routes = Arc::new(routes);
        let handle = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let routes = routes.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let path = req
                        .lines()
                        .next()
                        .and_then(|l| l.split_whitespace().nth(1))
                        .unwrap_or("/");
                    let (code, body) = routes
                        .get(path)
                        .cloned()
                        .unwrap_or((404, r#"{"error":"not found"}"#.to_string()));
                    let status_text = match code {
                        200 => "OK",
                        401 => "Unauthorized",
                        403 => "Forbidden",
                        404 => "Not Found",
                        _ => "Error",
                    };
                    let resp = format!(
                        "HTTP/1.1 {code} {status_text}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                    let _ = socket.shutdown().await;
                });
            }
        });
        (format!("http://{addr}"), handle)
    }

    #[tokio::test]
    async fn test_discovers_bom_models_json_deepseek_and_masks_key() {
        let tmp = tempdir().unwrap();
        let agent_dir = tmp.path().join("agent");
        fs::create_dir_all(&agent_dir).unwrap();
        let secrets = tmp.path().join("quickpi").join("balance_secrets.json");

        let models_raw = format!(
            "\u{feff}{}",
            json!({
                "providers": {
                    "cc-switch-deep-seek": {
                        "name": "DeepSeek",
                        "baseUrl": "https://api.deepseek.com/v1",
                        "apiKey": "sk-secret-99887766",
                        "models": [{"id": "deepseek-v4-pro"}]
                    },
                    "yphb": {
                        "name": "relay",
                        "baseUrl": "https://yphbapi.site",
                        "apiKey": "sk-other-11223344",
                        "models": [{"id": "deepseek-v4.1-flash"}]
                    }
                }
            })
        );
        fs::write(agent_dir.join("models.json"), models_raw).unwrap();

        let mut routes = HashMap::new();
        routes.insert(
            "/user/balance".to_string(),
            (
                200,
                json!({
                    "is_available": true,
                    "balance_infos": [
                        {
                            "currency": "CNY",
                            "total_balance": "100.00",
                            "granted_balance": "2.00",
                            "topped_up_balance": "98.00"
                        }
                    ]
                })
                .to_string(),
            ),
        );
        let (base, srv) = spawn_mock_http_server(routes).await;
        let endpoints = BalanceEndpoints {
            deepseek_balance_url: format!("{base}/user/balance"),
            opencode_primary_url: format!("{base}/inference/go/v1/usage"),
            opencode_fallback_url: format!("{base}/zen/go/v1/usage"),
        };

        let overview = query_all_balances(&agent_dir, &secrets, &endpoints).await;
        srv.abort();

        assert_eq!(overview.providers.len(), 1);
        let ds = &overview.providers[0];
        assert_eq!(ds.kind, "deepseek");
        assert_eq!(ds.source_label, "models.json · cc-switch-deep-seek");
        assert_eq!(ds.key_hint.as_deref(), Some("sk-...7766"));
        assert_eq!(ds.status, "ok");
        assert_eq!(ds.primary_balance.as_deref(), Some("100.00"));
        let raw_json = serde_json::to_string(&overview).unwrap();
        assert!(!raw_json.contains("sk-secret-99887766"));
    }

    #[tokio::test]
    async fn test_deepseek_balance_low_exhausted_and_auth_error() {
        let tmp = tempdir().unwrap();
        let agent_dir = tmp.path().join("agent");
        fs::create_dir_all(&agent_dir).unwrap();
        let secrets = tmp.path().join("quickpi").join("balance_secrets.json");
        fs::write(
            agent_dir.join("models.json"),
            r#"{"providers":{"ds":{"baseUrl":"https://api.deepseek.com","apiKey":"sk-test-12345678"}}}"#,
        )
        .unwrap();

        let mut r_low = HashMap::new();
        r_low.insert(
            "/user/balance".into(),
            (
                200,
                r#"{"is_available":true,"balance_infos":[{"currency":"CNY","total_balance":"5.50","granted_balance":"0.00","topped_up_balance":"5.50"}]}"#.into(),
            ),
        );
        let (b1, h1) = spawn_mock_http_server(r_low).await;
        let o1 = query_all_balances(
            &agent_dir,
            &secrets,
            &BalanceEndpoints {
                deepseek_balance_url: format!("{b1}/user/balance"),
                ..Default::default()
            },
        )
        .await;
        h1.abort();
        assert_eq!(o1.providers[0].status, "low");

        let mut r_zero = HashMap::new();
        r_zero.insert(
            "/user/balance".into(),
            (
                200,
                r#"{"is_available":false,"balance_infos":[{"currency":"CNY","total_balance":"0.00","granted_balance":"0.00","topped_up_balance":"0.00"}]}"#.into(),
            ),
        );
        let (b2, h2) = spawn_mock_http_server(r_zero).await;
        let o2 = query_all_balances(
            &agent_dir,
            &secrets,
            &BalanceEndpoints {
                deepseek_balance_url: format!("{b2}/user/balance"),
                ..Default::default()
            },
        )
        .await;
        h2.abort();
        assert_eq!(o2.providers[0].status, "exhausted");

        let mut r_401 = HashMap::new();
        r_401.insert("/user/balance".into(), (401, r#"{"error":"invalid"}"#.into()));
        let (b3, h3) = spawn_mock_http_server(r_401).await;
        let o3 = query_all_balances(
            &agent_dir,
            &secrets,
            &BalanceEndpoints {
                deepseek_balance_url: format!("{b3}/user/balance"),
                ..Default::default()
            },
        )
        .await;
        h3.abort();
        assert_eq!(o3.providers[0].status, "auth_error");
    }

    #[tokio::test]
    async fn test_opencode_go_usage_404_fallback_and_rate_limited() {
        let tmp = tempdir().unwrap();
        let agent_dir = tmp.path().join("agent");
        fs::create_dir_all(&agent_dir).unwrap();
        let secrets = tmp.path().join("quickpi").join("balance_secrets.json");

        set_opencode_api_key(&secrets, Some("oc_sk_live_abcdefgh".to_string())).unwrap();
        let status = get_opencode_key_status(&secrets);
        assert!(status.configured);
        assert_eq!(status.masked_hint.as_deref(), Some("oc_...efgh"));

        let mut routes = HashMap::new();
        routes.insert("/inference/go/v1/usage".into(), (404, r#"{"error":"not found"}"#.into()));
        routes.insert(
            "/zen/go/v1/usage".into(),
            (
                200,
                json!({
                    "usage": {
                        "rolling": { "status": "rate-limited", "percent": 100, "resets_in_seconds": 1800 },
                        "weekly": { "status": "ok", "percent": 40, "resets_in_seconds": 86400 }
                    }
                })
                .to_string(),
            ),
        );
        let (base, srv) = spawn_mock_http_server(routes).await;
        let endpoints = BalanceEndpoints {
            deepseek_balance_url: format!("{base}/user/balance"),
            opencode_primary_url: format!("{base}/inference/go/v1/usage"),
            opencode_fallback_url: format!("{base}/zen/go/v1/usage"),
        };

        let overview = query_all_balances(&agent_dir, &secrets, &endpoints).await;
        srv.abort();

        assert_eq!(overview.providers.len(), 1);
        let oc = &overview.providers[0];
        assert_eq!(oc.kind, "opencode");
        assert_eq!(oc.status, "exhausted");
        assert_eq!(oc.quota_windows.len(), 2);
        assert_eq!(oc.quota_windows[0].label, "5h");
        assert_eq!(oc.quota_windows[0].used_percent, 100.0);
        assert_eq!(oc.quota_windows[1].label, "Weekly");
        assert_eq!(oc.quota_windows[1].used_percent, 40.0);

        let cleared = set_opencode_api_key(&secrets, None).unwrap();
        assert!(!cleared.configured);
        assert!(cleared.masked_hint.is_none());
    }

    #[tokio::test]
    async fn test_deepseek_multicurrency_usd_fallback_and_empty_200_error() {
        let tmp = tempdir().unwrap();
        let agent_dir = tmp.path().join("agent");
        fs::create_dir_all(&agent_dir).unwrap();
        let secrets = tmp.path().join("quickpi").join("balance_secrets.json");
        fs::write(
            agent_dir.join("models.json"),
            r#"{"providers":{"ds":{"baseUrl":"https://api.deepseek.com","apiKey":"sk-test-12345678"}}}"#,
        )
        .unwrap();

        // Multi-currency: CNY is 0.00, USD is 25.00, is_available is true -> must select USD and status "ok"
        let mut r_multi = HashMap::new();
        r_multi.insert(
            "/user/balance".into(),
            (
                200,
                r#"{"is_available":true,"balance_infos":[{"currency":"CNY","total_balance":"0.00","granted_balance":"0.00","topped_up_balance":"0.00"},{"currency":"USD","total_balance":"25.00","granted_balance":"0.00","topped_up_balance":"25.00"}]}"#.into(),
            ),
        );
        let (b1, h1) = spawn_mock_http_server(r_multi).await;
        let o1 = query_all_balances(
            &agent_dir,
            &secrets,
            &BalanceEndpoints {
                deepseek_balance_url: format!("{b1}/user/balance"),
                ..Default::default()
            },
        )
        .await;
        h1.abort();
        assert_eq!(o1.providers[0].primary_currency.as_deref(), Some("USD"));
        assert_eq!(o1.providers[0].primary_balance.as_deref(), Some("25.00"));
        assert_eq!(o1.providers[0].status, "ok");

        // Unexpected empty HTTP 200 JSON -> must report "error", NOT "exhausted"
        let mut r_empty = HashMap::new();
        r_empty.insert("/user/balance".into(), (200, "{}".into()));
        let (b2, h2) = spawn_mock_http_server(r_empty).await;
        let o2 = query_all_balances(
            &agent_dir,
            &secrets,
            &BalanceEndpoints {
                deepseek_balance_url: format!("{b2}/user/balance"),
                ..Default::default()
            },
        )
        .await;
        h2.abort();
        assert_eq!(o2.providers[0].status, "error");
        assert!(o2.providers[0].error.is_some());
    }
}
