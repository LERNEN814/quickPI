# quickPI v0.2.1 — GPU Rendering, Startup Latency, Balance Card & Composer Telemetry Design

- **Date**: 2027-01-01
- **Status**: Approved (Builder-Check Completed)
- **Target Repo**: `e:\Project\quickPI`
- **Target Runtime**: External local `@earendil-works/pi-coding-agent` (verified on v1.12.0, managed install at `~/.pi/agent/`)
- **Primary Platform**: Windows 11 (Tauri 2 + WebView2 + Rust + React 19 + Zustand)
- **UI Language**: English-only (consistent with quickPI v0.1/v0.2 ADE chrome)

---

## 1. Intent & Why

Based on real daily usage of quickPI v0.2.0 on Windows 11, four concrete pain points and daily-driver gaps surfaced:

1. **Integrated GPU Saturation (95%+ iGPU load)**: Opening quickPI alongside other desktop apps spiked the user's Windows integrated GPU (which handles desktop compositing) to >95%. Root-cause audit of v0.2.0 revealed two compounding causes:
   - `ParticleCanvas.tsx` runs an uncapped `requestAnimationFrame` loop (60–240 Hz depending on monitor refresh rate) at up to `2x DPR`, never pauses when the window loses focus or is occluded behind other windows (`document.visibilityState` stays `"visible"`), and in the `pulse` preset redraws a full-screen `createRadialGradient` `fillRect` every frame.
   - **15+ `backdrop-blur-md/xl/2xl` layers** (`Titlebar`, `Sidebar`, `Composer`, `Timeline` strip, `ThinkingBlock`, `ToolChainGroup`, `ExtensionUiCard`, right drawers, `TerminalDrawer`, modals) sit directly over that continuously mutating full-screen `<canvas>`, forcing Chromium/WebView2 to recapture and run multi-pass Gaussian blur shaders on every panel every frame. Idle `qp-pulse-glow` dots on `Titlebar` and `Timeline` also keep the compositor permanently awake.
2. **Perceived Startup & Model/Thinking Picker Latency (5–7s wait)**: The user experienced several seconds of delay after launching quickPI before available models and thinking levels appeared. Empirical profiling on this machine (`Node v26.15.1`, Pi v1.12.0) showed:
   - `pi_resolver.rs` already bypasses `pwsh` and spawns `node.exe <cli.js> --mode rpc` directly (only the embedded ConPTY terminal uses `pwsh`).
   - Cold-starting `node.exe cli.js --mode rpc` takes **4.5–6.4s** to respond to `get_state` (~2.35s Pi core + ~2.2–4.0s across 9 user-installed Pi packages; `NODE_COMPILE_CACHE` gave no speedup).
   - `App.tsx` amplifies this with a serial waterfall: WebView2 boot → `hydrate()` → `await refreshWorkspace()` (disk scan of all sessions) → `takePendingHandoff()` → `thread_start` → `Promise.all` across 5 RPCs before `ModelPicker` renders real options.
3. **API Balance & Quota Visibility (CC Switch Style)**: The user primarily uses DeepSeek official API (configured via CC Switch in `~/.pi/agent/models.json` as provider `cc-switch-deep-seek` pointing to `https://api.deepseek.com/v1`) and plans to use OpenCode subscription/Zen API in the future. They want a compact balance card inspired by CC Switch without leaving quickPI or mutating `~/.pi/agent/`.
4. **Live & Historical Conversation Telemetry Row (DSH Style)**: Inspired by DeepSeek Harness (DSH), the user wants a single clean telemetry line directly beneath the Composer card displaying **average tokens/sec**, **total tokens**, **cache hit %**, and **context %** for the active conversation. Real `~/.pi/agent/sessions/*.jsonl` inspection confirmed Pi persists both `usage` (`input`, `output`, `cacheRead`, `cacheWrite`, `reasoning`, `totalTokens`) and `durationMs` on every `assistant` message — enabling accurate metrics for both live runs and 0-RAM historical sessions.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
1. **Order-of-Magnitude iGPU Load Reduction (User-Selected Approach A)**:
   - Retain quickPI's geek particle aesthetic while removing real-time `backdrop-blur` over the animated canvas and replacing it with crisp high-opacity OLED surfaces + subtle border highlights.
   - Make `ParticleCanvas` run at `1x DPR`, move focal halos to static CSS, cap FPS (active vs idle), batch canvas draw calls, and immediately pause rendering whenever the window loses focus, is minimized, or is hidden.
   - Eliminate infinite CSS pulse animations during `idle` state.
2. **Instant (0ms) Model/Thinking UI + Overlapped Startup Boot**:
   - Display the user's real models, active default model, and thinking levels at **0ms** on launch using a local quickPI metadata cache validated against `~/.pi/agent/models.json` & `settings.json` mtimes (with direct read-only `models.json` parsing fallback on first launch or after external edits).
   - Support optimistic model/thinking selection while Pi RPC is still warming up, reconciling cleanly once the worker responds.
   - Pre-spawn the `defaultWorkspace` Pi RPC worker inside Rust `setup()` before WebView2 finishes loading React, parallelize frontend startup, and claim that prewarmed worker atomically without double-spawning.
3. **CC Switch-Style Balance Card in Sidebar Footer**:
   - Add a compact Balance Card above `Updates & Plugins` in the Sidebar (and a compact icon + floating popover in collapsed-sidebar rail mode).
   - Automatically detect DeepSeek Official (`api.deepseek.com`, querying `GET https://api.deepseek.com/user/balance`) and OpenCode Go Subscription (`opencode.ai`, querying `GET https://opencode.ai/inference/go/v1/usage` with fallback `GET https://opencode.ai/zen/go/v1/usage`) by inspecting `~/.pi/agent/models.json`, `~/.pi/agent/auth.json`, and env vars strictly read-only in Rust.
   - Support an optional quickPI-owned OpenCode API Key override in `%APPDATA%\quickPI\balance_secrets.json` (useful if the user wants to monitor OpenCode Go before adding it to Pi, or override the detected key), plus a one-click link to `https://opencode.ai/console` (since OpenCode prepaid Console credits have no public Bearer balance endpoint).
   - Refresh once on launch, manually via `↻`, and automatically on `agent_settled` with a ≥60s per-provider debounce (zero continuous background polling).
4. **DSH-Style Single-Line Telemetry Bar Below Composer**:
   - Render a clean single-line status row immediately below the Composer card showing: average output speed (`tok/s`), total conversation tokens (`tok`), prompt cache hit rate (`Cache %`), and context usage (`%` with miniature circular progress ring).
   - Derive metrics accurately for both live streaming threads and 0-RAM cold historical sessions, with hover breakdown details.

### Non-Goals
- Rewriting the particle layer in WebGL, WebGPU, or OffscreenCanvas workers.
- Modifying, patching, or bypassing Pi CLI's extension loader or mutating `~/.pi/agent/settings.json` / `models.json` / `auth.json` / `trust.json`.
- Keeping a permanent background pool of multiple warm Node processes (which adds ~100MB+ idle RAM per worker).
- Building full billing/recharge management, arbitrary JS `usageScript` sandboxes, or supporting every third-party relay API in v0.2.1 (architecture should stay extensible for future adapters, while shipping rock-solid built-in DeepSeek Official + OpenCode adapters).
- Adding Chinese i18n across quickPI (UI chrome remains English-only).

### Anti-Goals
- **API Key Leakage to WebView**: Raw API keys read from `~/.pi/agent/` or `config.json` must NEVER be sent over Tauri IPC to frontend state/DOM (except when the user explicitly types a new optional OpenCode Console Key in Settings to save it; reads only return masked hints + boolean configured flags).
- **Double-Spawning or Orphaned Prewarm Workers**: Pre-warming in Rust `setup()` must never leave an orphaned `node.exe` process if the user opens a different workspace, launches via `quickpi://` handoff, or quits quickPI.
- **Overwriting Optimistic User Choices**: Late `get_state` responses arriving after a user already switched model or thinking level during warm-up must NEVER revert the user's selection.
- **Misleading Zero-Balance / Stale Metrics**: Exhausted DeepSeek balances (`0.00` or `is_available: false`) must display accurately as exhausted/zero rather than generic errors; `tok/s` must ignore 0-ms or 0-output error turns so averages never produce `Infinity`/`NaN`.

---

## 3. Hard Constraints

1. **Strict Host Boundary (Unchanged from v1/v2)**:
   - Zero writes to `~/.pi/agent/` (`models.json`, `auth.json`, `settings.json`, `trust.json`, `sessions/`). All quickPI-owned state (`cachedPiMetadata`, `balanceConfig`, etc.) lives exclusively in `%APPDATA%\quickPI\config.json` with `#[serde(default)]` backward compatibility for v0.1/v0.2 configs.
   - Zero new Rust crates or npm dependencies required (`reqwest`, `tokio`, `serde_json`, `chrono`, `lucide-react`, `zustand` are already present).
2. **Windows Process Hygiene**:
   - Any prewarmed `pi --mode rpc` worker MUST be assigned to the same Windows Job Object (`ProcessGuardian`, `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) and `CREATE_NO_WINDOW` flag as normal workers, and MUST be terminated cleanly by `shutdown_all()` and on claim mismatch or unclaimed timeout.
3. **Project Trust Integrity**:
   - Rust `setup()` pre-spawn MUST run `evaluate_project_trust()` first. If status is `NeedsPrompt`, pre-spawn MUST NOT run — wait for the interactive `ProjectTrustModal` in the frontend.
4. **CSP & Network Hygiene**:
   - All balance HTTP calls execute in Rust (`reqwest` + `rustls-tls`), requiring zero CSP relaxations in `tauri.conf.json` and avoiding browser CORS restrictions.
5. **Existing Test Compatibility**:
   - All existing Vitest (`pnpm test`) and Cargo (`cargo test`) suites must continue to pass, with updated/added tests for focus-pause canvas behavior, prewarm claim/expiry, local metadata hydration, balance parsing, and thread metrics derivation.

---

## 4. Approaches Considered

### Dropped Approaches
- **WebGL / OffscreenCanvas Particle Renderer**: On Windows integrated GPUs, initializing a dedicated WebGL context/shader pipeline has higher baseline GPU memory and compositor wake overhead than a `1x DPR` throttled 2D canvas without `backdrop-blur`.
- **Patching Pi CLI / Disabling Extensions Automatically**: Violates quickPI's non-invasive external host invariant.
- **Permanent Multi-Worker Warm Standby Pool**: Consumes ~100MB+ idle RAM per standby Node process even when the user isn't creating new threads.

### Evaluated Viable Approaches

| Approach | Summary | Trade-offs | Verdict |
|---|---|---|---|
| **Approach 1: Rust-Host-First + Zero-Invasion Thin Frontend** | Rust `setup()` pre-spawns `defaultWorkspace` worker into an atomic claimable slot; Rust parses `models.json`/`settings.json` + validates `config.json` metadata cache for 0ms UI; dedicated `balance_service.rs` keeps API keys strictly inside Rust; frontend handles pure CSS/Canvas GPU optimization and derived DSH telemetry bar. | Touches both Rust (`lib.rs`, `rpc_manager.rs`, `config_store.rs`, new `balance_service.rs`, `pi_metadata.rs`) and React/Zustand. Captures full 1–2s WebView-vs-Pi startup overlap, cleanest secret isolation, zero new dependencies. | **Selected (User Choice)** |
| **Approach 2: Frontend-Orchestrated Lightweight Pass** | Skip Rust `setup()` pre-spawn (only parallelize `App.tsx` + read `models.json`); use a thin generic Rust HTTP proxy invoked by frontend balance logic. | Less Rust code, but loses 1–2s of pre-WebView startup overlap and weakens API-key boundary by passing credentials/headers across IPC. | Rejected |

---

## 5. Detailed Design

### 5.1 Rendering & GPU Optimization (User-Selected Approach A)

#### A. Remove Real-Time `backdrop-blur` Over Animated Canvas
- Remove all Tailwind `backdrop-blur-sm`, `backdrop-blur-md`, `backdrop-blur-xl`, and `backdrop-blur-2xl` classes across the entire `src/` tree (including `Titlebar`, `Sidebar`, `Composer`, `ContextPill`, `Timeline`, `ThinkingBlock`, `ToolChainGroup`, `ExtensionUiCard`, `App` right pane, `ChangesDrawer`, `SessionTreeDrawer`, `TerminalDrawer`, `OnboardingView`, `UpdateCenterPopover`, `SettingsModal`, `CommandPalette`, `ProjectTrustModal`, `QuitConfirmModal`).
- Update surface opacity tokens in `src/components/particles/presets.ts`, `src/index.css`, and panel components so the UI preserves its rich dark OLED hierarchy without blur:
  - Panel chrome (`panelBg`): raise opacity to `0.94–0.96` (e.g., `constellation`: `rgba(9, 13, 22, 0.94)`, `telemetry`: `rgba(6, 9, 15, 0.95)`, `pulse`: `rgba(13, 16, 24, 0.94)`, `off`: `rgba(9, 13, 22, 0.98)`).
  - Floating cards & Composer: solid/near-opaque `#0B101E` (`bg-[#0B101E]/95`) with crisp `border-white/12` and subtle state border color transitions (`transition-colors duration-200`, avoiding `transition-all`).
  - Chat cards (`ThinkingBlock`, `ToolChainGroup`, `ExtensionUiCard`): `#0C1220`/92 solid-feel cards with clean borders — zero per-card compositor blur layers during scrolling.
  - Modals & popovers: `bg-black/70` scrim + solid `bg-[#0A0F1B]` modal card with crisp accent border.
  - The main central viewport behind `Timeline` remains transparent over `<ParticleCanvas />`, so particles stay gently visible in the open chat backdrop without any blurred panel repainting behind them.

#### B. Low-GPU `ParticleCanvas` Engine (`src/components/particles/ParticleCanvas.tsx` & `presets.ts`)
1. **`1x DPR` Canvas Resolution**: Set `const dpr = 1;` unconditionally (canvas backing buffer matches CSS pixel dimensions `Math.round(width) × Math.round(height)`). Eliminates 4× pixel fill cost on HiDPI Windows displays.
2. **Static CSS Focal Halo (Zero Per-Frame Gradient Fill)**:
   - Remove `ctx.createRadialGradient(...)` + `ctx.fillRect(0, 0, width, height)` from `drawFrame()`.
   - Render a lightweight fixed `<div>` (`pointer-events-none fixed inset-0 z-0`) with a CSS `radial-gradient(circle at 57% 48%, <haloColor>, transparent 48%)` whose opacity (`0` when `preset === "off"` or `(preset !== "pulse" && visualState === "idle")`, else `1`) and color only change when `preset` or `visualState` transitions.
3. **Adaptive FPS Throttling + Delta-Time Motion**:
   - Inside `drawFrame(now: number)`, compare `const elapsed = now - lastDrawMs;`.
   - Target frame intervals by `visualState`:
     - `tool_running`: `33ms` (~30 FPS)
     - `thinking` / `error`: `42ms` (~24 FPS)
     - `idle`: `83ms` (~12 FPS)
   - If `elapsed < targetIntervalMs`, skip drawing and schedule the next `requestAnimationFrame` without touching the canvas context.
   - Normalize particle movement by `const dtScale = Math.min(elapsed, 100) / 16.667` so motion speed stays identical across 60Hz/120Hz/144Hz/240Hz monitors and across active/idle FPS targets.
4. **Window Focus, Occlusion & Visibility Pausing**:
   - Maintain `isDocumentHidden` (`document.visibilityState === "hidden"`) and `isWindowFocused` (starts `true` unless `window` emits `blur`; set `false` on `window.blur`, `true` on `window.focus`).
   - Stop the `rAF` loop immediately (`cancelAnimationFrame`) whenever `isDocumentHidden || !isWindowFocused` (leaving the last frame statically visible on canvas — zero GPU draw calls while working in other apps!).
   - Resume immediately on `window.focus` (if `!isDocumentHidden`) or `visibilitychange` to `"visible"` (if `isWindowFocused`).
   - Also check `Tauri` window events? Browser `window` `blur`/`focus` fires reliably in WebView2 on Windows when switching apps, alt-tabbing, or hiding to tray, and is trivially unit-testable in jsdom/Vitest.
5. **Leaner Particle Counts & Batched Drawing**:
   - Tune `baseCount` in `presets.ts`: `constellation: 42`, `telemetry: 50`, `pulse: 34`, `off: 0`.
   - In `drawFrame()`:
     - Use squared distance `dx * dx + dy * dy < linkDistSq` before computing ratio.
     - Batch particle circles into **2 `ctx.fill()` calls** (one path for `accent`, one path for `secondary`, using a single uniform alpha per group) instead of 40–72 individual `beginPath() + fill()` calls.
     - Batch constellation links into **2 alpha buckets** (near `< 0.5 * linkDist` and far `>= 0.5 * linkDist`, just **2 `ctx.stroke()` calls per frame** instead of hundreds!).

#### C. Idle-Safe CSS Animations
- `Titlebar.tsx`: apply `qp-pulse-glow` to the brand dot ONLY when active thread `visualState !== "idle"`.
- `Timeline.tsx`: apply `qp-pulse-glow` to the state badge dot ONLY when `visualState !== "idle"`.
- Keep `qp-pulse-glow` on active streaming / approval-pending dots in `Sidebar.tsx` and active `ThinkingBlock.tsx`.

---

### 5.2 Pi Startup & Model/Thinking Picker Latency Optimization

#### A. Local Metadata Cache + Instant Read-Only Hydration (`src-tauri/src/pi_metadata.rs` & `config_store.rs`)
1. **Persisted Cache Schema (`AppConfig.cached_pi_metadata`)**:
   ```rust
   #[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
   #[serde(rename_all = "camelCase")]
   pub struct CachedPiMetadata {
       pub models_mtime_ms: i64,
       pub settings_mtime_ms: i64,
       pub model: Option<serde_json::Value>,
       pub available_models: Vec<serde_json::Value>,
       pub thinking_level: Option<String>,
       pub available_thinking_levels: Vec<String>,
       pub commands: Vec<serde_json::Value>,
   }
   ```
   Stored in `%APPDATA%\quickPI\config.json` with `#[serde(default)] pub cached_pi_metadata: Option<CachedPiMetadata>`.
2. **New Tauri Commands**:
   - `get_initial_pi_metadata() -> Result<InitialPiMetadata, String>`:
     - Reads current `mtime_ms` of `~/.pi/agent/models.json` and `~/.pi/agent/settings.json` (using `0` if missing).
     - If `config.cached_pi_metadata` exists AND matches both mtimes AND `!available_models.is_empty()`: returns it with `source: "cache"`.
     - Otherwise parses `~/.pi/agent/models.json` + `~/.pi/agent/settings.json` strictly read-only:
       - Extracts every model from `models.json.providers.<providerKey>.models[]` into sanitized `PiModel`-shaped JSON objects (`id`, `name`, `provider: providerKey`, `api`, `baseUrl`, `reasoning`, `input`, `contextWindow`, `maxTokens` — **never copying `apiKey`**).
       - Determines initial default model: matches `settings.json` `defaultProvider` + `defaultModel` if present; else if previous cache had a `model` that still exists in the newly parsed `available_models`, keeps it; else picks the first model in `available_models`.
       - Determines initial `available_thinking_levels`: if the selected model entry in `models.json` has `thinkingLevelMap` object, collects `["off"]` + keys whose value is non-null in canonical order (`minimal`, `low`, `medium`, `high`, `xhigh`, `max`); else if `reasoning == true`, defaults to `["off", "low", "medium", "high"]`; else `["off"]`.
       - Determines `thinking_level`: `settings.json.defaultThinkingLevel` if valid for the model, else cached `thinking_level` if valid, else `"medium"` / `"high"` / first non-off level or `"off"`.
       - Preserves cached `commands` if available (commands aren't in `models.json`), returned with `source: "models_json"`.
   - `save_cached_pi_metadata(metadata: SavePiMetadataInput) -> Result<(), String>`:
     - Records current disk mtimes of `models.json` & `settings.json` and saves the authoritative RPC metadata into `config.json` via `config_store.update(...)`.
3. **Frontend Optimistic Hydration & Pending Selection Reconciliation (`settingsStore.ts` + `threadStore.ts`)**:
   - `settingsStore.hydrate()` calls `getAppConfig()`, `resolvePiStatus()`, and `getInitialPiMetadata()` in parallel.
   - `makeBlankThread(...)` seeds `model`, `availableModels`, `thinkingLevel`, `availableThinkingLevels`, `commands` directly from `settingsStore.initialPiMetadata` so `ModelPicker` displays the real choices at **0ms**.
   - `ThreadRecord` adds:
     - `attaching: boolean` (true while `ensureAttached` is in flight)
     - `pendingModelOverride: { provider: string; modelId: string } | null`
     - `pendingThinkingOverride: ThinkingLevel | null`
   - If the user clicks `ModelPicker` while `!thread.attached` (still warming up):
     - `setModel` / `setThinkingLevel` immediately updates `thread.model` / `thread.thinkingLevel` (and recomputes `availableThinkingLevels` if switching to a known model), sets `pendingModelOverride` / `pendingThinkingOverride`, and triggers `ensureAttached(threadId)` if not already in flight.
     - Once `ensureAttached` completes `hydrateLiveMetadata`:
       - It does NOT overwrite `model`/`thinkingLevel` if a pending override exists; instead it sends `set_model` / `set_thinking_level` RPC immediately, refreshes `get_available_thinking_levels`, and clears the pending override.
   - `ModelPicker.tsx` displays a tiny subtle pulsing/spinning indicator dot (with tooltip `"Connecting Pi worker..."`) while `thread.attaching && !thread.attached`, without disabling the selects!
   - Also, when `quickpi://sessions-changed` fires with `kind === "settings"`, refresh `initialPiMetadata` in `settingsStore` so external CC Switch / `models.json` edits reflect immediately for new threads.

#### B. Rust `setup()` Early Pre-Spawn & Atomic Claim (`rpc_manager.rs` & `lib.rs`)
1. **Prewarm Slot in `RpcManager`**:
   - Change the worker's stdout/exit tasks in `RpcManager` to hold `thread_id: Arc<RwLock<String>>` (using `std::sync::RwLock` or `tokio::sync::RwLock` — `std::sync::RwLock` is tiny, zero-await in sync `RpcSink` callbacks) instead of an immutable `String`.
   - Add `prewarmed: Arc<Mutex<Option<PrewarmedSlot>>>` to `RpcManager`:
     ```rust
     struct PrewarmedSlot {
         cwd_key: String,
         trust_args: Vec<String>,
         handle: Arc<WorkerHandle>,
         thread_id: Arc<std::sync::RwLock<String>>,
         alive: Arc<AtomicBool>,
     }
     ```
   - `RpcManager::start_prewarmed(&self, resolved: &ResolvedPi, cwd: PathBuf, trust_args: Vec<String>) -> Result<(), String>`:
     - Spawns `node.exe <cli.js> --mode rpc` with `trust_args` (no `--session`, no `--fork`, no `--name`), full `ProcessGuardian` Job Object, and `CREATE_NO_WINDOW`.
     - Stores it in `self.prewarmed`.
     - Spawns a 30-second expiry timer task: if after 30s the slot still holds the exact same unclaimed handle (`Arc::ptr_eq`), removes it from `self.prewarmed` and gracefully closes it (`close_worker_handle`).
     - If the worker exits unexpectedly while unclaimed (`alive` becomes `false`), removes itself from `self.prewarmed` silently without emitting a spurious `worker-exit` event for a non-existent thread!
   - `RpcManager::start_thread(&self, resolved: &ResolvedPi, opts: RpcStartOptions)`:
     - Checks `self.prewarmed` first:
       - If a slot exists:
         - Take it out of `self.prewarmed`.
         - If `slot.alive.load(SeqCst)` AND `opts.session_file.is_none() && opts.fork_from.is_none() && opts.initial_name.is_none() && !opts.no_session` AND `slot.cwd_key == normalize_windows_path(&opts.cwd)` AND `slot.trust_args == opts.trust_args`:
           - Write `opts.thread_id` into `*slot.thread_id.write().unwrap()`, insert `slot.handle` into `self.workers[opts.thread_id]`, and return `Ok(())` immediately!
         - Otherwise (mismatch or dead): spawn a background `tokio::spawn(Self::close_worker_handle(slot.handle))` so the mismatched prewarmed worker exits cleanly immediately without blocking `start_thread`, then proceed to normal spawn.
   - `RpcManager::shutdown_all(&self)`: also drains and closes `self.prewarmed` if present!
2. **Triggering Pre-Spawn in `lib.rs` `setup()`**:
   - Right after `app.manage(state)`:
     - Only if `initial_handoff.is_none()`:
     - Load `config.default_workspace`; if present & non-empty:
       - Ensure directory exists (same rule as `thread_start`), evaluate `evaluate_project_trust(&ws_path, &agent_dir, &cfg.project_trust)`.
       - If `eval.status != TrustEvaluationStatus::NeedsPrompt` AND `resolve_pi(...)` succeeds:
         - `tauri::async_runtime::spawn` calling `rpc.start_prewarmed(&resolved, ws_path, trust_cli_args(&eval))`.
3. **Parallelize Frontend Startup & Split RPC Hydration**:
   - In `App.tsx` startup `useEffect`:
     - `await hydrate();` (fast: config + pi status + initial metadata).
     - Kick off `void refreshWorkspace()`, `void refreshPackages()`, `void checkOutdated(false)` WITHOUT awaiting them before `takePendingHandoff()` / `createNewThread(defaultWs)`!
     - `takePendingHandoff()` resolves in <1ms; if null and `defaultWorkspace` is set, immediately call `selectProject(defaultWs)` + `void createNewThread(defaultWs)` which claims the already-booting Rust prewarmed worker!
   - In `threadStore.ts`:
     - Split `hydrateLiveMetadata()` into **Fast Tier** (`Promise.all([get_state, get_available_models, get_available_thinking_levels])` → update store immediately & persist cache via `saveCachedPiMetadata`) followed by **Background Tier** (`get_commands`, `get_session_stats`, and `get_messages` when needed).
     - In `createNewThread(cwd)` (when `!opts?.useWorktree && !opts?.forkFrom`): if there is already an untouched empty blank thread for the same normalized `cwd` (`!t.sessionFile && t.stream.messages.length === 0 && !t.draft.trim() && !t.stream.isStreaming`), simply select that thread instead of spawning a second duplicate blank Pi process!

---

### 5.3 CC Switch-Style Balance Card (Sidebar Footer)

#### A. Rust Balance Service (`src-tauri/src/balance_service.rs`)
1. **Configuration & Secret Separation (`%APPDATA%\quickPI\`)**:
   ```rust
   #[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
   #[serde(rename_all = "camelCase")]
   pub struct BalanceConfig {
       #[serde(default = "default_true")]
       pub enabled: bool,
       #[serde(default = "default_true")]
       pub auto_refresh_after_turn: bool,
   }
   ```
   - `AppConfig` (`%APPDATA%\quickPI\config.json`) stores ONLY non-secret preferences (`#[serde(default)] pub balance_config: BalanceConfig`), ensuring `get_app_config` / `save_app_config` round-trips never expose or clobber raw API keys in the WebView.
   - `%APPDATA%\quickPI\balance_secrets.json` (same atomic write pattern as `ConfigStore`, strictly under `%APPDATA%\quickPI\`, zero writes to `~/.pi/agent/`) stores `{ "opencodeApiKey": "..." }` (optional override/standalone OpenCode Go API key).
   - Dedicated Tauri commands:
     - `balance_query_all(force: bool) -> Result<BalanceOverview, String>`
     - `balance_set_opencode_key(api_key: Option<String>) -> Result<BalanceKeyStatus, String>` (saves or clears optional OpenCode key in `balance_secrets.json`, returns `{ configured: bool, maskedHint: Option<String> }`)
     - `balance_get_key_status() -> Result<BalanceKeyStatus, String>` (returns only `{ configured, maskedHint }` — raw key NEVER leaves Rust!).

2. **Provider Auto-Discovery (Read-Only)**:
   - Scans in priority order:
     1. `~/.pi/agent/models.json` → `providers` map (e.g., `"cc-switch-deep-seek"` with `baseUrl: "https://api.deepseek.com/v1"`, `apiKey: "sk-..."`).
     2. `~/.pi/agent/auth.json` → provider entries (`key` or `apiKey` or `access` token fields if string).
     3. Process environment variables (`DEEPSEEK_API_KEY`, `OPENCODE_API_KEY`).
     4. `%APPDATA%\quickPI\balance_secrets.json` (`opencodeApiKey`, overrides any auto-detected OpenCode key when non-empty).
   - **Matching Rules**:
     - **DeepSeek Official**: parsed `baseUrl` host is `api.deepseek.com` (case-insensitive, handles `/v1` suffix or trailing slash), OR `auth.json` key is `deepseek`, OR `DEEPSEEK_API_KEY` env var is non-empty. Deduplicate by masked key / host so DeepSeek is queried once per distinct key.
     - **OpenCode Go Subscription**: `%APPDATA%\quickPI\balance_secrets.json` `opencodeApiKey` is set, OR parsed `baseUrl` host ends with `opencode.ai`, OR provider key contains `opencode`, OR `auth.json` has `opencode`, OR `OPENCODE_API_KEY` env var is set.

3. **Adapter Query Contracts & Error Handling (10s HTTP timeout via `reqwest`)**:
   - **DeepSeek Official (`kind: "deepseek"`)**:
     - `GET https://api.deepseek.com/user/balance`
     - Header: `Authorization: Bearer <key>`, `Accept: application/json`.
     - Parses:
       ```json
       {
         "is_available": true,
         "balance_infos": [
           { "currency": "CNY", "total_balance": "100.00", "granted_balance": "2.00", "topped_up_balance": "98.00" }
         ]
       }
       ```
     - Status mapping:
       - `200 OK` + `is_available == true` + primary `total_balance > 0`: `status: "ok"` (marks `status: "low"` if CNY `< 10.0` or USD `< 2.0`).
       - `200 OK` + (`is_available == false` OR `total_balance == 0`): `status: "exhausted"` (displays `¥0.00 · Exhausted` accurately!).
       - `401`/`403`: `status: "auth_error"`, concise error `"Invalid API key"`.
       - Network / timeout / non-200: `status: "error"`, concise error message.
     - Recharge URL metadata: `https://platform.deepseek.com/top_up`.
   - **OpenCode Go Subscription (`kind: "opencode"`)** *(Agent call settled after builder check)*:
     - **Why this contract**: OpenCode's official Console API v2 exposes no standalone Bearer prepaid-balance endpoint (internal Console billing routes require `x-org-id` + dashboard session), whereas OpenCode Go subscriptions expose a Bearer-authenticated quota endpoint directly compatible with the user's OpenCode inference/Go API key (zero `x-org-id` needed).
     - Primary endpoint: `GET https://opencode.ai/inference/go/v1/usage` with `Authorization: Bearer <key>`, `Accept: application/json`.
     - Fallback endpoint: if primary returns HTTP `404` or `410`, retry once against `GET https://opencode.ai/zen/go/v1/usage` with the same Bearer header.
     - Verified JSON response schema:
       ```json
       {
         "usage": {
           "rolling": { "status": "ok", "percent": 42, "resets_in_seconds": 3600 },
           "weekly":  { "status": "ok", "percent": 18, "resets_in_seconds": 259200 },
           "monthly": { "status": "ok", "percent": 9,  "resets_in_seconds": 1209600 }
         }
       }
       ```
     - Parser extracts `rolling` (labeled `"5h"`), `weekly` (labeled `"Weekly"`), and `monthly` (labeled `"Monthly"`) from either `root.usage` or `root`, reading `percent` (clamped `0..=100`), `status`, and `resets_in_seconds` (converted into human-readable reset hint like `"in 1h"` / `"in 3d"`).
     - Status mapping:
       - `200 OK`: if any window has `status == "rate-limited"` or `percent >= 100` → `status: "exhausted"`; else if any window `percent >= 85` → `status: "low"`; else `status: "ok"`.
       - `401`/`403`: `status: "auth_error"`, concise error `"OpenCode key unauthorized (check Go subscription key)"`.
       - `404` on both endpoints: `status: "error"`, concise error `"Go subscription quota unavailable for this key"` (with direct Console link).
       - Network / timeout / other non-200: `status: "error"`.
     - Console URL metadata: `https://opencode.ai/console`.
   - **Extensibility**: Internally structured via a clean `BalanceProviderCandidate` + `query_provider(...)` dispatch enum so adding SiliconFlow, OpenRouter, or custom HTTP endpoints in v0.2.2+ requires adding only one match arm.

4. **DTO Returned Over IPC (`BalanceOverview`)**:
   ```ts
   export interface BalanceCurrencyInfo {
     currency: string;          // "CNY" | "USD"
     totalBalance: string;      // "100.00"
     grantedBalance: string | null;
     toppedUpBalance: string | null;
   }

   export interface QuotaWindowInfo {
     label: string;             // e.g. "5h" | "Weekly" | "Monthly"
     usedPercent: number;       // 0..100
     status: string | null;     // e.g. "ok" | "rate-limited"
     resetsInSeconds: number | null;
   }

   export interface ProviderBalanceSnapshot {
     id: string;                // e.g. "deepseek:cc-switch-deep-seek"
     kind: "deepseek" | "opencode";
     displayName: string;       // e.g. "DeepSeek" | "OpenCode Go"
     sourceLabel: string;       // e.g. "models.json · cc-switch-deep-seek"
     keyHint: string | null;    // e.g. "sk-...8f2a"
     status: "ok" | "low" | "exhausted" | "auth_error" | "error";
     isAvailable: boolean | null;
     primaryCurrency: string | null;
     primaryBalance: string | null;
     balances: BalanceCurrencyInfo[];
     quotaWindows: QuotaWindowInfo[];
     dashboardUrl: string | null;
     error: string | null;
     fetchedAtMs: number;
   }

   export interface BalanceOverview {
     providers: ProviderBalanceSnapshot[];
     fetchedAtMs: number;
   }
   ```

#### B. Sidebar Footer Balance Card UI (`src/components/layout/BalanceCard.tsx` + `src/stores/balanceStore.ts`)
- **Expanded Sidebar Placement**: Directly above the `Updates & Plugins` button inside the bottom footer section of `Sidebar.tsx`.
  ```text
  ┌──────────────────────────────────┐
  │ ◉ API Balance            ↻   ⚙  │
  │ DeepSeek                 ¥100.00 │
  │ Top-up ¥98.00 · Grant ¥2.00      │
  │ ──────────────────────────────── │  (only if OpenCode detected/configured)
  │ OpenCode Go              5h 24%  │
  │ [████░░░░] Wk 18% · Mo 9%        │
  │ Updated just now                 │
  └──────────────────────────────────┘
  │ ⚡ Updates & Plugins           ✓ │
  ```
- **Interaction Details**:
  - Clicking `↻` immediately calls `balanceStore.refresh(true)` (spinning icon while loading, preserves last good values during refresh).
  - Clicking `⚙` opens `SettingsModal` scrolled/focused to the **API Balance & Quota** section (where user can toggle auto-refresh after turns, toggle card visibility, and set/clear the optional standalone OpenCode Go API Key override).
  - Clicking a provider row toggles a compact inline detail expansion showing: full currency rows, source provider ID (`cc-switch-deep-seek`), masked key tail, and an `"Open Dashboard ↗"` button (via `@tauri-apps/plugin-opener`).
  - If `providers` is empty (e.g., user only has an unsupported custom relay and no OpenCode key configured), render a single slim 1-line prompt (`API Balance · Configure ⚙`) rather than a tall empty box.
- **Collapsed Sidebar Rail**:
  - Compact wallet icon button (`Wallet` from `lucide-react`) directly above the `Zap` (`Updates & Plugins`) icon, with a small status dot (emerald / amber / rose).
  - Clicking toggles a clean fixed floating popover (`left-14 bottom-12 w-64`) rendering the same `BalanceCard` details + refresh/settings controls.
- **Refresh Policy**:
  - Startup: `void useBalanceStore.getState().refresh(false)` once after `hydrate()` (non-blocking).
  - Post-turn: on `agent_settled` in `threadStore.handleRpcEvent`, call `useBalanceStore.getState().refreshIfStale(60_000)` (only fires if `balanceConfig.enabled && balanceConfig.autoRefreshAfterTurn` and ≥60s have elapsed since `lastFetchedAtMs`).
  - Config watcher: when `quickpi://sessions-changed` emits `kind === "settings"`, debounced (2s) re-query if balance card is enabled so CC Switch edits update automatically.

---

### 5.4 DSH-Style Single-Line Thread Telemetry Bar (`src/lib/threadMetrics.ts` + `src/components/composer/ThreadMetricsBar.tsx`)

#### A. Metric Formulas & Edge Cases
Add optional `durationMs?: number` to `AssistantMessage` in `src/types/pi.ts`, and track `activeTurnStartMs: number | null` in `ThreadStreamState` (`streamReconstructor.ts`: set `Date.now()` on assistant `message_start`, attach computed fallback `durationMs` on assistant `message_end` ONLY if `msg.durationMs` is absent/undefined, reset to `null` on `message_end`/`agent_settled`).

Pure selector `deriveThreadMetrics(thread: ThreadRecord, fallbackModels?: PiModel[]) -> ThreadMetrics`:
1. **Total Tokens (`totalTokens`)**:
   - Sum `usage.totalTokens` (or `input + output + cacheRead + cacheWrite` if `totalTokens` missing) across all `assistant` messages in `thread.stream.messages`, plus `streamingMessage.usage.totalTokens` if currently streaming.
   - Take `Math.max(summedTotalTokens, thread.stats?.tokens?.total ?? 0)` so compacted sessions preserve cumulative token totals.
   - Formatting: `< 1,000` → `842 tok`; `1K..999.9K` → `28.5K tok`; `>= 1M` → `62.3M tok`.
2. **Cache Hit % (`cacheHitPercent: number | null`)**:
   - If `thread.stats?.tokens` has `total >= summedTotalTokens`, use `stats.tokens` (`input`, `cacheRead`, `cacheWrite`); otherwise use summed message `input`, `cacheRead`, `cacheWrite`.
   - `promptTotal = input + cacheRead + cacheWrite`.
   - If `promptTotal === 0`: `null` (render `Cache —`).
   - Else: `Math.min(100, Math.round((cacheRead / promptTotal) * 100))` (render `Cache 98%`).
3. **Average Tokens/sec (`avgTokensPerSec: number | null`)**:
   - Across all `assistant` messages where `usage.output > 0 && durationMs > 0`:
     - `totalTimedOutput += usage.output`
     - `totalDurationMs += durationMs`
   - If `totalDurationMs > 0`: `Math.round(totalTimedOutput / (totalDurationMs / 1000))` (or 1 decimal place when `< 10`, e.g., `8.4 tok/s`, integer when `>= 10`, e.g., `205 tok/s`).
   - If `totalDurationMs === 0`: `null` (render `— tok/s`).
4. **Context Usage % (`contextPercent: number | null`, `contextUsedTokens: number | null`, `contextWindow: number | null`)**:
   - Primary: `thread.stats?.contextUsage` (`percent`, `tokens`, `contextWindow`) when `percent != null`.
   - Fallback (for unattached 0-RAM historical sessions or before `get_session_stats` returns):
     - Find the last `assistant` message with `usage` (`latestTokens = input + cacheRead + cacheWrite + output`).
     - Resolve `contextWindow` from `thread.model?.contextWindow`, or match `(msg.provider, msg.model)` / `msg.model` in `thread.availableModels` or `fallbackModels` (`settingsStore.initialPiMetadata?.availableModels`).
     - If both exist and `contextWindow > 0`: `Math.min(100, Math.round((latestTokens / contextWindow) * 100))`.
5. **Turns & Steps (Hover Tooltip Context)**:
   - `userTurns`: count of `user` messages in `thread.stream.messages`.
   - `assistantSteps`: count of `assistant` messages in `thread.stream.messages`.

#### B. Visual Integration in `Composer.tsx`
- Render `<ThreadMetricsBar />` directly beneath the rounded Composer card inside `Composer.tsx` (in the same `max-w-3xl mx-auto` container, single sleek horizontal row, centered like DSH):
  ```text
    ⏱ 205 tok/s     ·     🛢 62.3M tok · Cache 98%     ·     ◔ 12%
  ```
- Styling:
  - `flex items-center justify-center flex-wrap gap-x-4 gap-y-1 pt-1 text-[11px] font-mono-code text-slate-400 select-none`
  - Group 1: `Gauge` icon (`w-3 h-3 text-slate-500`) + `205 tok/s` (tooltip: `Average output speed across N steps · M turns`)
  - Group 2: `Database` icon (`w-3 h-3 text-slate-500`) + `62.3M tok · Cache 98%` (tooltip: `Input / Output / Cache Read / Cache Write breakdown`)
  - Group 3: Miniature `12×12` SVG circular progress ring (`stroke-dasharray` proportional to `contextPercent`, colored `sky-400` `<75%`, `amber-400` `75–89%`, `rose-400` `>=90%`) + `12%` (tooltip: `Context window: 120K / 1.0M tokens`).
- Keep `ContextPill` inside the Composer toolbar as the `"Compact"` action trigger (and optionally remove the redundant `CTX %` text from the top `Timeline` strip or leave it unobtrusive — builder may keep `Timeline` strip clean by keeping `CTX %` only in `ContextPill` + `ThreadMetricsBar` to avoid triple duplication).

---

## 6. What's Left to the Builder

The builder has freedom to decide implementation-level details that don't alter the above user-facing contracts:
- Exact helper function names, file splits inside `src-tauri/src/` (e.g., placing metadata parsing in `pi_metadata.rs` vs a submodule of `pi_resolver.rs`), and internal Zustand store action decomposition.
- Exact visual polish of Tailwind spacing, hover tooltips, and SVG ring stroke width, provided zero `backdrop-blur` remains and English ADE aesthetics stay cohesive.
- Whether `Timeline.tsx` removes its duplicate `CTX %` text once `ThreadMetricsBar` displays it cleanly under the Composer.
- Exact unit/integration test structure across Vitest (`ParticleCanvas`, `threadMetrics`, `BalanceCard`, `ModelPicker` optimistic state) and Rust `cargo test` (`rpc_manager` prewarm claim/expiry/mismatch, `pi_metadata` read-only parsing & cache invalidation, `balance_service` DeepSeek + OpenCode parsing & error mapping).
