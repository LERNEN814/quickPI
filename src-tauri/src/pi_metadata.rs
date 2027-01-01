use crate::config_store::{CachedPiMetadata, ConfigStore};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InitialPiMetadata {
    pub source: String,
    pub model: Option<Value>,
    pub available_models: Vec<Value>,
    pub thinking_level: Option<String>,
    pub available_thinking_levels: Vec<String>,
    pub commands: Vec<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavePiMetadataInput {
    pub model: Option<Value>,
    pub available_models: Vec<Value>,
    pub thinking_level: Option<String>,
    pub available_thinking_levels: Vec<String>,
    pub commands: Vec<Value>,
}

const CANONICAL_THINKING_LEVELS: &[&str] = &["minimal", "low", "medium", "high", "xhigh", "max"];

fn file_mtime_ms(path: &Path) -> i64 {
    fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn read_json_strip_bom(path: &Path) -> Option<Value> {
    let raw = fs::read_to_string(path).ok()?;
    let clean = raw.trim_start_matches('\u{feff}').trim();
    if clean.is_empty() {
        return None;
    }
    serde_json::from_str::<Value>(clean).ok()
}

fn derive_thinking_levels_for_raw_model(raw_model: &Value) -> Vec<String> {
    if let Some(map) = raw_model
        .get("thinkingLevelMap")
        .and_then(Value::as_object)
    {
        let mut levels = vec!["off".to_string()];
        for &lvl in CANONICAL_THINKING_LEVELS {
            if let Some(val) = map.get(lvl) {
                if !val.is_null() {
                    levels.push(lvl.to_string());
                }
            }
        }
        return levels;
    }
    if raw_model
        .get("reasoning")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        return vec![
            "off".to_string(),
            "low".to_string(),
            "medium".to_string(),
            "high".to_string(),
        ];
    }
    vec!["off".to_string()]
}

fn sanitize_model_entry(provider_key: &str, provider_obj: &Value, raw_model: &Value) -> Option<Value> {
    let id = raw_model.get("id").and_then(Value::as_str)?.trim();
    if id.is_empty() {
        return None;
    }
    let name = raw_model
        .get("name")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(id);

    let mut obj = serde_json::Map::new();
    obj.insert("id".to_string(), Value::String(id.to_string()));
    obj.insert("name".to_string(), Value::String(name.to_string()));
    obj.insert("provider".to_string(), Value::String(provider_key.to_string()));

    if let Some(api) = raw_model
        .get("api")
        .or_else(|| provider_obj.get("api"))
        .and_then(Value::as_str)
    {
        obj.insert("api".to_string(), Value::String(api.to_string()));
    }
    if let Some(base_url) = raw_model
        .get("baseUrl")
        .or_else(|| provider_obj.get("baseUrl"))
        .and_then(Value::as_str)
    {
        obj.insert("baseUrl".to_string(), Value::String(base_url.to_string()));
    }
    if let Some(reasoning) = raw_model.get("reasoning").and_then(Value::as_bool) {
        obj.insert("reasoning".to_string(), Value::Bool(reasoning));
    }
    if let Some(input) = raw_model.get("input").and_then(Value::as_array) {
        let filtered: Vec<Value> = input
            .iter()
            .filter_map(|v| v.as_str().map(|s| Value::String(s.to_string())))
            .collect();
        if !filtered.is_empty() {
            obj.insert("input".to_string(), Value::Array(filtered));
        }
    }
    if let Some(cw) = raw_model.get("contextWindow").and_then(Value::as_u64) {
        obj.insert("contextWindow".to_string(), json!(cw));
    }
    if let Some(mt) = raw_model.get("maxTokens").and_then(Value::as_u64) {
        obj.insert("maxTokens".to_string(), json!(mt));
    }
    if let Some(cost) = raw_model.get("cost").and_then(Value::as_object) {
        let mut safe_cost = serde_json::Map::new();
        for key in ["input", "output", "cacheRead", "cacheWrite"] {
            if let Some(v) = cost.get(key).and_then(Value::as_f64) {
                safe_cost.insert(key.to_string(), json!(v));
            }
        }
        if !safe_cost.is_empty() {
            obj.insert("cost".to_string(), Value::Object(safe_cost));
        }
    }
    Some(Value::Object(obj))
}

fn model_matches(m: &Value, provider: &str, id: &str) -> bool {
    m.get("provider").and_then(Value::as_str) == Some(provider)
        && m.get("id").and_then(Value::as_str) == Some(id)
}

pub fn load_initial_pi_metadata(
    agent_dir: &Path,
    config_store: &ConfigStore,
) -> InitialPiMetadata {
    let models_path = agent_dir.join("models.json");
    let settings_path = agent_dir.join("settings.json");
    let models_mtime = file_mtime_ms(&models_path);
    let settings_mtime = file_mtime_ms(&settings_path);

    let cfg = config_store.load().unwrap_or_default();
    let cached_opt = cfg.cached_pi_metadata;

    if let Some(ref cached) = cached_opt {
        if cached.models_mtime_ms == models_mtime
            && cached.settings_mtime_ms == settings_mtime
            && !cached.available_models.is_empty()
        {
            return InitialPiMetadata {
                source: "cache".to_string(),
                model: cached.model.clone(),
                available_models: cached.available_models.clone(),
                thinking_level: cached.thinking_level.clone(),
                available_thinking_levels: cached.available_thinking_levels.clone(),
                commands: cached.commands.clone(),
            };
        }
    }

    let preserved_commands = cached_opt
        .as_ref()
        .map(|c| c.commands.clone())
        .unwrap_or_default();

    let Some(models_doc) = read_json_strip_bom(&models_path) else {
        if let Some(cached) = cached_opt {
            if !cached.available_models.is_empty() {
                return InitialPiMetadata {
                    source: "cache".to_string(),
                    model: cached.model,
                    available_models: cached.available_models,
                    thinking_level: cached.thinking_level,
                    available_thinking_levels: cached.available_thinking_levels,
                    commands: cached.commands,
                };
            }
        }
        return InitialPiMetadata {
            source: "empty".to_string(),
            model: None,
            available_models: Vec::new(),
            thinking_level: None,
            available_thinking_levels: vec!["off".into(), "low".into(), "medium".into(), "high".into()],
            commands: preserved_commands,
        };
    };

    let mut parsed_pairs: Vec<(Value, Vec<String>)> = Vec::new();
    if let Some(providers) = models_doc.get("providers").and_then(Value::as_object) {
        for (provider_key, provider_val) in providers {
            if let Some(models_arr) = provider_val.get("models").and_then(Value::as_array) {
                for raw_model in models_arr {
                    if let Some(sanitized) =
                        sanitize_model_entry(provider_key, provider_val, raw_model)
                    {
                        let levels = derive_thinking_levels_for_raw_model(raw_model);
                        parsed_pairs.push((sanitized, levels));
                    }
                }
            }
        }
    }

    if parsed_pairs.is_empty() {
        return InitialPiMetadata {
            source: "empty".to_string(),
            model: None,
            available_models: Vec::new(),
            thinking_level: None,
            available_thinking_levels: vec!["off".into(), "low".into(), "medium".into(), "high".into()],
            commands: preserved_commands,
        };
    }

    let settings_doc = read_json_strip_bom(&settings_path);
    let def_provider = settings_doc
        .as_ref()
        .and_then(|s| s.get("defaultProvider"))
        .and_then(Value::as_str);
    let def_model = settings_doc
        .as_ref()
        .and_then(|s| s.get("defaultModel"))
        .and_then(Value::as_str);
    let def_thinking = settings_doc
        .as_ref()
        .and_then(|s| s.get("defaultThinkingLevel"))
        .and_then(Value::as_str);

    let selected_idx = def_provider
        .zip(def_model)
        .and_then(|(p, id)| {
            parsed_pairs
                .iter()
                .position(|(m, _)| model_matches(m, p, id))
        })
        .or_else(|| {
            let prev = cached_opt.as_ref()?.model.as_ref()?;
            let p = prev.get("provider")?.as_str()?;
            let id = prev.get("id")?.as_str()?;
            parsed_pairs
                .iter()
                .position(|(m, _)| model_matches(m, p, id))
        })
        .unwrap_or(0);

    let selected_model = parsed_pairs[selected_idx].0.clone();
    let available_thinking_levels = parsed_pairs[selected_idx].1.clone();

    let thinking_level = def_thinking
        .filter(|lvl| available_thinking_levels.iter().any(|l| l == lvl))
        .map(String::from)
        .or_else(|| {
            let cached_lvl = cached_opt.as_ref()?.thinking_level.as_deref()?;
            if available_thinking_levels.iter().any(|l| l == cached_lvl) {
                Some(cached_lvl.to_string())
            } else {
                None
            }
        })
        .or_else(|| {
            for preferred in ["medium", "high", "low"] {
                if available_thinking_levels.iter().any(|l| l == preferred) {
                    return Some(preferred.to_string());
                }
            }
            available_thinking_levels.last().cloned()
        });

    let available_models = parsed_pairs.into_iter().map(|(m, _)| m).collect();

    InitialPiMetadata {
        source: "models_json".to_string(),
        model: Some(selected_model),
        available_models,
        thinking_level,
        available_thinking_levels,
        commands: preserved_commands,
    }
}

pub fn save_cached_pi_metadata(
    agent_dir: &Path,
    config_store: &ConfigStore,
    input: SavePiMetadataInput,
) -> Result<(), String> {
    let models_mtime_ms = file_mtime_ms(&agent_dir.join("models.json"));
    let settings_mtime_ms = file_mtime_ms(&agent_dir.join("settings.json"));
    let next = CachedPiMetadata {
        models_mtime_ms,
        settings_mtime_ms,
        model: input.model,
        available_models: input.available_models,
        thinking_level: input.thinking_level,
        available_thinking_levels: input.available_thinking_levels,
        commands: input.commands,
    };
    config_store.update(|cfg| {
        cfg.cached_pi_metadata = Some(next);
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn test_parses_bom_models_json_strips_api_key_and_computes_thinking_levels() {
        let tmp = tempdir().unwrap();
        let agent_dir = tmp.path().join("agent");
        fs::create_dir_all(&agent_dir).unwrap();
        let store = ConfigStore::new(tmp.path().join("quickpi").join("config.json"));

        let models_raw = format!(
            "\u{feff}{}",
            json!({
                "providers": {
                    "cc-switch-deep-seek": {
                        "name": "DeepSeek",
                        "baseUrl": "https://api.deepseek.com/v1",
                        "api": "openai-completions",
                        "apiKey": "sk-super-secret-value-1234",
                        "models": [
                            {
                                "id": "deepseek-v4-pro",
                                "name": "DeepSeek V4 Pro",
                                "reasoning": true,
                                "input": ["text"],
                                "contextWindow": 1000000,
                                "maxTokens": 384000,
                                "thinkingLevelMap": {
                                    "minimal": null,
                                    "low": null,
                                    "medium": null,
                                    "high": "high",
                                    "max": "max"
                                }
                            },
                            {
                                "id": "deepseek-flash",
                                "name": "DeepSeek Flash",
                                "reasoning": false,
                                "input": ["text", "image"],
                                "contextWindow": 1000000,
                                "maxTokens": 384000
                            }
                        ]
                    }
                }
            })
        );
        fs::write(agent_dir.join("models.json"), models_raw).unwrap();
        fs::write(
            agent_dir.join("settings.json"),
            r#"{"defaultProvider":"cc-switch-deep-seek","defaultModel":"deepseek-v4-pro","defaultThinkingLevel":"high"}"#,
        )
        .unwrap();

        let meta = load_initial_pi_metadata(&agent_dir, &store);
        assert_eq!(meta.source, "models_json");
        assert_eq!(meta.available_models.len(), 2);
        assert_eq!(
            meta.model
                .as_ref()
                .and_then(|m| m.get("id"))
                .and_then(Value::as_str),
            Some("deepseek-v4-pro")
        );
        assert_eq!(meta.thinking_level.as_deref(), Some("high"));
        assert_eq!(meta.available_thinking_levels, vec!["off", "high", "max"]);

        let serialized = serde_json::to_string(&meta).unwrap();
        assert!(!serialized.contains("sk-super-secret-value-1234"));
        assert!(!serialized.contains("apiKey"));
    }

    #[test]
    fn test_returns_cached_metadata_when_mtimes_match_and_invalidates_on_models_change() {
        let tmp = tempdir().unwrap();
        let agent_dir = tmp.path().join("agent");
        fs::create_dir_all(&agent_dir).unwrap();
        let store = ConfigStore::new(tmp.path().join("quickpi").join("config.json"));

        fs::write(
            agent_dir.join("models.json"),
            r#"{"providers":{"ds":{"baseUrl":"https://api.deepseek.com/v1","models":[{"id":"m1","name":"M1","reasoning":true}]}}}"#,
        )
        .unwrap();

        save_cached_pi_metadata(
            &agent_dir,
            &store,
            SavePiMetadataInput {
                model: Some(json!({"provider":"ds","id":"m1","name":"M1","reasoning":true})),
                available_models: vec![
                    json!({"provider":"ds","id":"m1","name":"M1","reasoning":true}),
                ],
                thinking_level: Some("high".to_string()),
                available_thinking_levels: vec!["off".into(), "high".into()],
                commands: vec![json!({"name":"plan","source":"skill"})],
            },
        )
        .unwrap();

        let cached = load_initial_pi_metadata(&agent_dir, &store);
        assert_eq!(cached.source, "cache");
        assert_eq!(cached.commands.len(), 1);
        assert_eq!(cached.thinking_level.as_deref(), Some("high"));

        std::thread::sleep(std::time::Duration::from_millis(30));
        fs::write(
            agent_dir.join("models.json"),
            r#"{"providers":{"ds":{"baseUrl":"https://api.deepseek.com/v1","models":[{"id":"m2","name":"M2","reasoning":false}]}}}"#,
        )
        .unwrap();

        let refreshed = load_initial_pi_metadata(&agent_dir, &store);
        assert_eq!(refreshed.source, "models_json");
        assert_eq!(
            refreshed.available_models[0]
                .get("id")
                .and_then(Value::as_str),
            Some("m2")
        );
        assert_eq!(refreshed.commands.len(), 1);
    }
}
