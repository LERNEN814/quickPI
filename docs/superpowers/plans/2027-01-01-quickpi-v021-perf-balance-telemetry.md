# quickPI v0.2.1 Performance, Startup, Balance & Telemetry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reduce quickPI's Windows iGPU load by removing real-time `backdrop-blur` and optimizing `ParticleCanvas`, eliminate perceived Pi startup & model-picker wait via 0ms local metadata hydration + Rust `setup()` pre-warming, add a CC Switch-style Sidebar footer Balance Card for DeepSeek Official and OpenCode Go, and add a DSH-style single-line conversation telemetry bar beneath the Composer.

**Architecture:** Rust-host-first, zero-invasion Tauri 2 + React 19/Zustand architecture. All `~/.pi/agent/` reads (`models.json`, `settings.json`, `auth.json`) and balance HTTP calls stay strictly inside Rust (`pi_metadata.rs`, `balance_service.rs`, `rpc_manager.rs`), persisting quickPI-owned state solely in `%APPDATA%\quickPI\config.json` and `%APPDATA%\quickPI\balance_secrets.json`. The React frontend removes compositor blur layers, throttles/pauses `1x DPR` Canvas particles on blur/idle, hydrates model/thinking controls optimistically at 0ms, and derives DSH telemetry purely from persisted/live Pi `AssistantMessage` + `SessionStats` data.

**Tech Stack:** Rust (`tauri 2`, `tokio`, `reqwest 0.12` + `rustls-tls`, `serde`/`serde_json`, `chrono`, `url`), React 19, TypeScript, Zustand 5, Tailwind CSS v4, Vitest + Testing Library, Cargo test.

**Spec:** [docs/superpowers/specs/2027-01-01-quickpi-v021-perf-balance-telemetry-design.md](../specs/2027-01-01-quickpi-v021-perf-balance-telemetry-design.md)

## Global Constraints

- **Zero writes to `~/.pi/agent/`**: quickPI must never mutate `models.json`, `auth.json`, `settings.json`, `trust.json`, or `sessions/`. All quickPI state lives exclusively in `%APPDATA%\quickPI\config.json` (with `#[serde(default)]` backward compatibility for v0.1/v0.2) and `%APPDATA%\quickPI\balance_secrets.json`.
- **Zero new dependencies**: No new crates in `src-tauri/Cargo.toml` and no new packages in `package.json`.
- **Zero API-key leakage to WebView**: Raw API keys read from `~/.pi/agent/` or `balance_secrets.json` must never be returned over Tauri IPC; only masked hints (`sk-...8f2a`) and boolean status flags cross IPC.
- **Windows process & trust hygiene**: Any prewarmed `pi --mode rpc` worker must use `CREATE_NO_WINDOW` and `ProcessGuardian` (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`), must respect `evaluate_project_trust()` (never pre-spawning on `NeedsPrompt`), and must terminate cleanly on claim mismatch, 30s unclaimed expiry, or `shutdown_all()`.
- **UI Language & CSP**: English-only UI chrome; all balance HTTP calls run in Rust via `reqwest` with zero CSP relaxations in `tauri.conf.json`.
- **Verification**: Both `pnpm test` (`vitest run`), `pnpm build` (`tsc && vite build`), and `cargo test` (in `src-tauri/`) must pass cleanly.

## Review Focus

1. **UTF-8 BOM or partial JSON in `~/.pi/agent/models.json`, `settings.json`, or `auth.json`**: Windows tools/CC Switch may emit UTF-8 BOM (`\u{feff}`) or omit optional fields; Rust parsers must strip BOM, ignore missing fields gracefully, and never copy `apiKey` into frontend metadata (tested in Tasks 3 and 5).
2. **Optimistic model/thinking selection while Pi RPC is still warming up**: Changing model or thinking level before `ensureAttached` resolves must update UI immediately and dispatch `set_model`/`set_thinking_level` once attached without being overwritten by stale `get_state` (tested in Task 4).
3. **Prewarmed worker lifecycle mismatches and unclaimed crashes**: Launching via `quickpi://` handoff, opening a non-default project, or a prewarmed worker exiting early before claim must clean up the prewarmed process silently without leaking `node.exe` or emitting a bogus `worker-exit` event (tested in Task 3).
4. **DeepSeek exhausted balance (`0.00` / `is_available: false`) and OpenCode `/inference/go/v1/usage` 404/410 fallback**: Exhausted DeepSeek accounts must map to `status: "exhausted"` (not error); OpenCode 404/410 on primary must fall back to `/zen/go/v1/usage` and map `rate-limited` windows accurately (tested in Task 5).
5. **Compacted, unattached historical, or missing-`durationMs` conversations in DSH telemetry**: `deriveThreadMetrics` must never produce `NaN`/`Infinity` on zero tokens/duration, must track fallback elapsed duration on live turns without `durationMs`, and must retain cumulative session totals across compactions via `Math.max(summed, stats.tokens.total)` (tested in Task 7).

---

## File Structure Map

| File | Action | Responsibility |
|---|---|---|
| `src/components/particles/presets.ts` | Modify | Raise OLED surface opacities (`0.94–0.98`) to replace blur; lower particle `baseCount` (`42 / 50 / 34 / 0`). |
| `src/components/particles/ParticleCanvas.tsx` | Modify | `1x DPR`, static CSS focal halo, adaptive FPS cap (`30/24/12`), `window` `blur`/`focus` + `visibilitychange` pause, squared distance + batched fills/strokes. |
| `src/index.css` & UI components (`App.tsx`, `Titlebar.tsx`, `Sidebar.tsx`, `Composer.tsx`, `ContextPill.tsx`, `Timeline.tsx`, `ThinkingBlock.tsx`, `ToolChainGroup.tsx`, `ExtensionUiCard.tsx`, `ChangesDrawer.tsx`, `SessionTreeDrawer.tsx`, `TerminalDrawer.tsx`, `OnboardingView.tsx`, `UpdateCenterPopover.tsx`, `SettingsModal.tsx`, `CommandPalette.tsx`, `ProjectTrustModal.tsx`, `QuitConfirmModal.tsx`) | Modify | Remove all `backdrop-blur-*` classes; replace with crisp high-opacity OLED surfaces; gate `qp-pulse-glow` on active states only. |
| `src-tauri/src/pi_metadata.rs` | Create | Read-only BOM-safe `~/.pi/agent/models.json` + `settings.json` parser, mtime cache validation, zero-key-leak sanitization. |
| `src-tauri/src/config_store.rs` | Modify | Add `#[serde(default)]` `cached_pi_metadata: Option<CachedPiMetadata>` and `balance_config: BalanceConfig`; export `atomic_replace` helper for `balance_secrets.json`. |
| `src-tauri/src/rpc_manager.rs` | Modify | Rebindable `Arc<RwLock<String>>` worker `thread_id`, `PrewarmedSlot`, `start_prewarmed()`, atomic claim/mismatch cleanup in `start_thread()`, 30s unclaimed expiry, `shutdown_all()` drain. |
| `src-tauri/src/balance_service.rs` | Create | Read-only provider discovery (`models.json`, `auth.json`, env, `balance_secrets.json`), DeepSeek Official + OpenCode Go HTTP adapters (configurable base URLs for unit tests), secret isolation. |
| `src-tauri/src/lib.rs` | Modify | Wire `pi_metadata` & `balance_service` modules, register new Tauri commands, spawn `defaultWorkspace` prewarm in `setup()` when safe/trusted. |
| `src/types/pi.ts` & `src/types/quickpi.ts` | Modify | Add `durationMs?: number` to `AssistantMessage`; add `InitialPiMetadata`, `BalanceConfig`, `BalanceOverview`, `ProviderBalanceSnapshot`, `BalanceKeyStatus`. |
| `src/lib/ipc.ts` | Modify | Add IPC bindings for `getInitialPiMetadata`, `saveCachedPiMetadata`, `balanceQueryAll`, `balanceSetOpencodeKey`, `balanceGetKeyStatus`. |
| `src/stores/settingsStore.ts` | Modify | Parallel `initialPiMetadata` hydration, `refreshInitialPiMetadata`, `setBalanceConfig`. |
| `src/stores/threadStore.ts` | Modify | 0ms metadata seeding in `makeBlankThread`, `attaching` / optimistic `pendingModelOverride` & `pendingThinkingOverride` reconciliation, two-tier `hydrateLiveMetadata` + cache persistence, blank-draft dedup, `agent_settled` balance debounce hook. |
| `src/components/composer/ModelPicker.tsx` | Modify | Show subtle non-blocking connecting indicator while `attaching && !attached`. |
| `src/stores/balanceStore.ts` & `src/components/layout/BalanceCard.tsx` | Create | Zustand balance state with 60s `refreshIfStale` debounce; Sidebar footer card + collapsed-rail popover. |
| `src/lib/threadMetrics.ts` & `src/components/composer/ThreadMetricsBar.tsx` | Create | Pure DSH telemetry derivation (`tok/s`, total `tok`, `Cache %`, `Context %` + turns/steps) & single-line Composer footer component with circular SVG ring. |
| `src/lib/streamReconstructor.ts` | Modify | Track `activeTurnStartMs` on assistant `message_start` and stamp fallback `durationMs` on `message_end` when provider omits it. |

---

### Task 1: Low-GPU Surfaces — Remove `backdrop-blur` & Gate Idle `qp-pulse-glow`

**Files:**
- Modify: `src/components/particles/presets.ts:16-69`
- Modify: `src/index.css:6-12`
- Modify: `src/App.tsx:440-445`
- Modify: `src/components/layout/Titlebar.tsx:50-75`
- Modify: `src/components/layout/Sidebar.tsx:108-115,254-262`
- Modify: `src/components/layout/OnboardingView.tsx:20-23`
- Modify: `src/components/layout/TerminalDrawer.tsx:185-190`
- Modify: `src/components/composer/Composer.tsx:262-298`
- Modify: `src/components/composer/ContextPill.tsx:38-42`
- Modify: `src/components/modals/CommandPalette.tsx:238-248`
- Modify: `src/components/modals/ProjectTrustModal.tsx:17-21`
- Modify: `src/components/modals/QuitConfirmModal.tsx:10-14`
- Modify: `src/components/modals/SettingsModal.tsx:68-76`
- Modify: `src/components/review/ChangesDrawer.tsx:74-78`
- Modify: `src/components/review/SessionTreeDrawer.tsx:103-107`
- Modify: `src/components/stream/ExtensionUiCard.tsx:19-23`
- Modify: `src/components/stream/ThinkingBlock.tsx:16-20`
- Modify: `src/components/stream/Timeline.tsx:322-332`
- Modify: `src/components/stream/ToolChainGroup.tsx:27-31`
- Modify: `src/components/updates/UpdateCenterPopover.tsx:52-56`
- Create Test: `src/components/particles/__tests__/LowGpuSurfaces.test.tsx`

**Interfaces:**
- Consumes: `deriveAgentVisualState` from `src/lib/streamReconstructor.ts`, `PARTICLE_PRESETS` from `src/components/particles/presets.ts`.
- Produces: Zero `backdrop-blur` across `src/`, opaque/high-opacity `PARTICLE_PRESETS.*.panelBg` (`0.94–0.98`), idle-static status dots in `Titlebar` and `Timeline`.

- [ ] **Step 1: Write the failing test in `src/components/particles/__tests__/LowGpuSurfaces.test.tsx`**

```tsx
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { createInitialStreamState } from "../../../lib/streamReconstructor";
import { useSettingsStore } from "../../../stores/settingsStore";
import { useThreadStore } from "../../../stores/threadStore";
import { Titlebar } from "../../layout/Titlebar";
import { Timeline } from "../../stream/Timeline";

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "__tests__") out.push(...collectSourceFiles(full));
    } else if (/\.(tsx|ts|css)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("Low-GPU surfaces and idle-safe animations", () => {
  beforeEach(() => {
    useSettingsStore.setState({ loaded: true });
    useThreadStore.setState({ threads: {}, activeThreadId: null });
  });

  it("contains zero backdrop-blur classes across all non-test src files", () => {
    const srcRoot = join(process.cwd(), "src");
    const offenders = collectSourceFiles(srcRoot).filter((file) =>
      /backdrop-blur|backdrop-filter/.test(readFileSync(file, "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it("disables qp-pulse-glow on Titlebar and Timeline when agent visualState is idle", () => {
    const idleThread = {
      id: "t-idle",
      cwd: "E:\\Project\\quickPI",
      parentRepoPath: null,
      worktreeBranch: null,
      worktreeMissing: false,
      sessionFile: null,
      lastMtimeMs: 0,
      title: "Idle",
      attached: true,
      needsRestartAfterUpdate: false,
      workerExited: null,
      model: null,
      availableModels: [],
      thinkingLevel: "medium" as const,
      availableThinkingLevels: ["off", "medium"] as const,
      commands: [],
      stats: null,
      tree: null,
      changes: null,
      draft: "",
      stream: createInitialStreamState(),
    };
    useThreadStore.setState({
      threads: { "t-idle": { ...idleThread, availableThinkingLevels: ["off", "medium"] } },
      activeThreadId: "t-idle",
    });

    const { container: titleDom } = render(<Titlebar />);
    expect(titleDom.querySelector(".qp-pulse-glow")).toBeNull();

    const { container: timeDom } = render(
      <Timeline
        thread={{ ...idleThread, availableThinkingLevels: ["off", "medium"] }}
        onRespondExtUi={() => {}}
        onForkToParent={() => {}}
        onReconnect={() => {}}
      />,
    );
    expect(timeDom.querySelector(".qp-pulse-glow")).toBeNull();
  });

  it("enables qp-pulse-glow on Titlebar and Timeline while streaming (thinking)", () => {
    const busyStream = { ...createInitialStreamState(), isStreaming: true };
    const busyThread = {
      id: "t-busy",
      cwd: "E:\\Project\\quickPI",
      parentRepoPath: null,
      worktreeBranch: null,
      worktreeMissing: false,
      sessionFile: null,
      lastMtimeMs: 0,
      title: "Busy",
      attached: true,
      needsRestartAfterUpdate: false,
      workerExited: null,
      model: null,
      availableModels: [],
      thinkingLevel: "medium" as const,
      availableThinkingLevels: ["off", "medium"],
      commands: [],
      stats: null,
      tree: null,
      changes: null,
      draft: "",
      stream: busyStream,
    };
    useThreadStore.setState({
      threads: { "t-busy": busyThread },
      activeThreadId: "t-busy",
    });

    const { container: titleDom } = render(<Titlebar />);
    expect(titleDom.querySelector(".qp-pulse-glow")).not.toBeNull();

    const { container: timeDom } = render(
      <Timeline
        thread={busyThread}
        onRespondExtUi={() => {}}
        onForkToParent={() => {}}
        onReconnect={() => {}}
      />,
    );
    expect(timeDom.querySelector(".qp-pulse-glow")).not.toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test src/components/particles/__tests__/LowGpuSurfaces.test.tsx`
Expected: FAIL listing `backdrop-blur` files and `.qp-pulse-glow` present in idle state.

- [ ] **Step 3: Remove all `backdrop-blur-*` classes, raise OLED panel opacity, and gate idle `qp-pulse-glow`**

- In `src/components/particles/presets.ts`: update `panelBg` values to `constellation: "rgba(9, 13, 22, 0.94)"`, `telemetry: "rgba(6, 9, 15, 0.95)"`, `pulse: "rgba(13, 16, 24, 0.94)"`, `off: "rgba(9, 13, 22, 0.98)"`.
- In `src/index.css`: raise `--qp-panel` to `rgba(9, 13, 22, 0.94)`, `--qp-surface` to `rgba(11, 16, 30, 0.95)`, `--qp-surface-elevated` to `rgba(15, 23, 42, 0.97)`.
- Remove every `backdrop-blur-sm`, `backdrop-blur-md`, `backdrop-blur-xl`, `backdrop-blur-2xl` across the 18 UI component files listed above, bumping translucent card backgrounds to crisp solid/near-opaque fills (`bg-[#0A0F1B]` for modals/popovers/dropdowns, `bg-[#0B101E]/95` for Composer with `transition-colors duration-200`, `bg-[#080C16]/94` for side drawers & Timeline strip, `bg-[#0C1220]/92` for `ThinkingBlock`, `bg-[#0A101D]/92` for `ToolChainGroup`, `bg-[#1B150A]/92` for `ExtensionUiCard`, `bg-black/70` for modal scrims).
- In `src/components/layout/Titlebar.tsx`: compute `visualState = activeThread ? deriveAgentVisualState(activeThread.stream) : "idle"` and apply `qp-pulse-glow` to the brand dot only when `visualState !== "idle"`.
- In `src/components/stream/Timeline.tsx`: apply `qp-pulse-glow` to the status badge dot only when `visualState !== "idle"`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test`
Expected: All Vitest suites PASS including `LowGpuSurfaces.test.tsx`.

- [ ] **Step 5: Commit**

```bash
git add src/
git commit -m "perf(ui): remove real-time backdrop-blur layers and idle pulse animations"
```

---

### Task 2: Low-GPU `ParticleCanvas` Engine (`1x DPR`, Static CSS Halo, FPS Cap, Window Blur Pause, Batched Draws)

**Files:**
- Modify: `src/components/particles/presets.ts:16-69`
- Modify: `src/components/particles/ParticleCanvas.tsx:1-244`
- Modify Test: `src/components/particles/__tests__/ParticleCanvas.test.tsx:1-67`

**Interfaces:**
- Consumes: `PARTICLE_PRESETS` from `src/components/particles/presets.ts`, `AgentVisualState` & `ParticlePreset` from `src/types/quickpi.ts`.
- Produces: `<ParticleCanvas preset visualState reducedMotionOverride />` with `1x DPR`, static CSS halo `div`, FPS intervals (`tool_running: 33ms`, `thinking`/`error: 42ms`, `idle: 83ms`), `window.blur`/`window.focus` + `visibilitychange` pausing, and batched canvas paths.

- [ ] **Step 1: Expand `src/components/particles/__tests__/ParticleCanvas.test.tsx` with failing tests for the new low-GPU invariants**

Add test cases verifying:
1. `caps canvas backing buffer to 1x DPR even on 2x HiDPI screens`: set `devicePixelRatio = 2`, assert `canvas.width === Math.round(width)` and `ctx.setTransform` called with `(1, 0, 0, 1, 0, 0)`.
2. `uses static CSS halo instead of per-frame createRadialGradient and fillRect`: render `preset="pulse"`, invoke captured rAF callback at `t=0` and `t=100`, assert `ctx.createRadialGradient` and `ctx.fillRect` are NEVER called and `[data-testid="particle-focal-halo"]` exists.
3. `pauses animation on window blur and resumes on window focus`: dispatch `window.dispatchEvent(new Event("blur"))` → assert `cancelAnimationFrame` called; dispatch `window.dispatchEvent(new Event("focus"))` → assert `requestAnimationFrame` scheduled again.
4. `throttles idle draws to >= 83ms intervals and batches particle fill/stroke calls`: invoke rAF at `t=100` (draws), `t=120` (20ms later — skipped, `clearRect` count stays 1), `t=200` (100ms later — draws, `clearRect` count becomes 2); assert `ctx.fill` calls per drawn frame `<= 2` and `ctx.stroke` calls per drawn frame `<= 2`.

- [ ] **Step 2: Run test to verify new tests fail**

Run: `pnpm test src/components/particles/__tests__/ParticleCanvas.test.tsx`
Expected: FAIL on DPR, halo gradient calls, window blur pause, and FPS throttling/batching assertions.

- [ ] **Step 3: Implement low-GPU `ParticleCanvas.tsx` and tune `presets.ts` particle counts**

- In `src/components/particles/presets.ts`: update `baseCount` to `constellation: 42`, `telemetry: 50`, `pulse: 34`, `off: 0`.
- In `src/components/particles/ParticleCanvas.tsx`:
  - Cap `const dpr = 1;`.
  - Remove `ctx.createRadialGradient` / `ctx.fillRect` from `drawFrame`; render `<div data-testid="particle-focal-halo" aria-hidden="true" ... />` with static CSS `radial-gradient(circle at 57% 48%, <haloColor>, transparent 48%)` whose opacity is `0` when `effectiveOff || (preset !== "pulse" && visualState === "idle")`, else `1`, with `transition-opacity duration-500`.
  - Track `let lastDrawMs = -Infinity;`, `let windowFocused = true;`. In `drawFrame(now: number)`:
    - Compute `targetInterval = st === "tool_running" ? 33 : st === "thinking" || st === "error" ? 42 : 83`.
    - If `lastDrawMs !== -Infinity && now - lastDrawMs < targetInterval`, reschedule `rafId = requestAnimationFrame(drawFrame)` without clearing/drawing.
    - Otherwise compute `dtScale = lastDrawMs === -Infinity ? 1 : Math.min(now - lastDrawMs, 100) / 16.667`, update `lastDrawMs = now`, move particles scaled by `dtScale`.
    - Draw particles in at most 2 batched `ctx.fill()` calls (group `!p.alt` with `accent`, group `p.alt` with `secondary`, using `ctx.moveTo(p.x + p.r, p.y); ctx.arc(...)` inside one `beginPath()` per color).
    - For `cfg.linkDist > 0`, precompute `linkDistSq = cfg.linkDist * cfg.linkDist` and `nearDistSq = linkDistSq * 0.25`; collect near and far segment endpoints into two small arrays and issue at most 2 `ctx.stroke()` calls (near alpha `st === "idle" ? 0.1 : 0.2`, far alpha `st === "idle" ? 0.05 : 0.1`).
  - Pause via `stopLoop()` on `visibilitychange` (`hidden`) OR `window.blur` (`windowFocused = false`); resume via `startLoop()` (resetting `lastDrawMs = -Infinity` so no jump) on `window.focus` (`windowFocused = true`) and `visibilitychange` (`visible`) only when `document.visibilityState !== "hidden" && windowFocused`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test src/components/particles/__tests__/ParticleCanvas.test.tsx`
Expected: All tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/particles/
git commit -m "perf(particles): cap 1x DPR, static CSS halo, adaptive FPS, blur pause, and batched draws"
```

---

### Task 3: Rust Startup Acceleration — `pi_metadata.rs` Local Hydration/Cache & `RpcManager` Prewarm Slot + `setup()` Early Pre-Spawn

**Files:**
- Create: `src-tauri/src/pi_metadata.rs`
- Modify: `src-tauri/src/config_store.rs:42-96,104-142`
- Modify: `src-tauri/src/rpc_manager.rs:64-390`
- Modify: `src-tauri/src/lib.rs:1-45,190-210,760-870`

**Interfaces:**
- Consumes: `ConfigStore`, `evaluate_project_trust`, `trust_cli_args`, `normalize_windows_path`, `resolve_pi`, `ProcessGuardian`.
- Produces:
  - `config_store::CachedPiMetadata`, `config_store::atomic_replace` (`pub(crate)`).
  - `pi_metadata::InitialPiMetadata`, `pi_metadata::SavePiMetadataInput`, `pi_metadata::load_initial_pi_metadata(agent_dir, config_store) -> InitialPiMetadata`, `pi_metadata::save_cached_pi_metadata(agent_dir, config_store, input) -> Result<(), String>`.
  - `rpc_manager::RpcManager::start_prewarmed(&self, resolved, cwd, trust_args) -> Result<(), String>` + automatic atomic claim / mismatch close inside `start_thread(...)` + 30s unclaimed expiry + `shutdown_all()` drain.
  - Tauri commands: `get_initial_pi_metadata`, `save_cached_pi_metadata`.

- [ ] **Step 1: Write failing Rust unit & async tests in `pi_metadata.rs` and `rpc_manager.rs`**

In `src-tauri/src/pi_metadata.rs` `#[cfg(test)]`:
- `test_parses_bom_models_json_strips_api_key_and_computes_thinking_levels`: writes UTF-8 BOM-prefixed `models.json` (matching user's `cc-switch-deep-seek` schema with `apiKey` and `thinkingLevelMap`) + `settings.json`, calls `load_initial_pi_metadata`, asserts `source == "models_json"`, 2 models returned, serialized JSON contains zero occurrences of the secret `apiKey`, and `available_thinking_levels == ["off", "high", "max"]`.
- `test_returns_cached_metadata_when_mtimes_match_and_invalidates_on_models_change`: calls `save_cached_pi_metadata`, asserts next `load_initial_pi_metadata` returns `source == "cache"` with cached commands/model; modifies `models.json` (bumping mtime/content), asserts next call falls back to `source == "models_json"`.

In `src-tauri/src/rpc_manager.rs` `#[cfg(test)]`:
- `test_prewarmed_worker_is_claimed_atomically_on_matching_cwd_and_trust`: calls `start_prewarmed` with mock Node script writing its `process.pid` on `get_state`, then `start_thread` with matching `cwd` and `trust_args`, asserts `send_command("t-claim", {"type":"get_state"})` returns the SAME PID (no second process spawned) and events emit under `"t-claim"`.
- `test_prewarmed_worker_mismatch_closes_prewarm_and_unclaimed_crash_emits_no_exit`: starts prewarmed worker that exits immediately (code 1), waits 200ms, asserts `sink.exits` is EMPTY; then starts live prewarmed worker for `cwd_a`, calls `start_thread` with `session_file: Some(...)` (mismatch), verifies new worker runs cleanly and prewarmed slot is cleared; verifies `shutdown_all()` terminates an unclaimed prewarmed worker cleanly.

- [ ] **Step 2: Run Cargo tests to verify they fail**

Run: `cargo test --manifest-path src-tauri/Cargo.toml pi_metadata` and `cargo test --manifest-path src-tauri/Cargo.toml prewarmed`
Expected: FAIL (module/method not yet defined).

- [ ] **Step 3: Implement `CachedPiMetadata`, `pi_metadata.rs`, `RpcManager` prewarm slot, and `lib.rs` wiring**

- `src-tauri/src/config_store.rs`:
  - Make `pub(crate) fn atomic_replace(src: &Path, dst: &Path) -> Result<(), String>`.
  - Add `CachedPiMetadata` struct (`models_mtime_ms: i64`, `settings_mtime_ms: i64`, `model: Option<serde_json::Value>`, `available_models: Vec<serde_json::Value>`, `thinking_level: Option<String>`, `available_thinking_levels: Vec<String>`, `commands: Vec<serde_json::Value>`) and `#[serde(default)] pub cached_pi_metadata: Option<CachedPiMetadata>` on `AppConfig`.
- `src-tauri/src/pi_metadata.rs`:
  - Implement `load_initial_pi_metadata` and `save_cached_pi_metadata` per Spec §5.2.A: strip UTF-8 BOM `\u{feff}`, strictly extract safe fields (`id`, `name`, `provider`, `api`, `baseUrl`, `reasoning`, `input`, `contextWindow`, `maxTokens` — never `apiKey`), compute thinking levels from `thinkingLevelMap` (`["off"]` + non-null canonical levels `minimal`, `low`, `medium`, `high`, `xhigh`, `max`) or `reasoning` boolean fallback.
- `src-tauri/src/rpc_manager.rs`:
  - Refactor worker spawn into shared internal helper `spawn_worker_process(resolved, opts, thread_id_cell: Arc<std::sync::RwLock<String>>, claimed: Arc<AtomicBool>, prewarmed_slot: Arc<Mutex<Option<PrewarmedSlot>>>)`.
  - Only emit `sink.emit_worker_exit(...)` when `claimed.load(Ordering::SeqCst)` is true; if unclaimed on exit, silently clear `prewarmed` if `Arc::ptr_eq`.
  - Implement `start_prewarmed(&self, resolved, cwd, trust_args)` with 30-second auto-expiry task (configurable internal helper `start_prewarmed_with_ttl` for fast unit testing if desired).
  - In `start_thread(...)`, inspect `self.prewarmed` first: if alive and `session_file.is_none() && fork_from.is_none() && initial_name.is_none() && !no_session && cwd_key matches && trust_args match`, rebind `*slot.thread_id.write().unwrap() = opts.thread_id.clone()`, set `slot.claimed.store(true, SeqCst)`, insert into `self.workers`, return `Ok(())`. On mismatch, close `slot.handle` asynchronously in `tokio::spawn`.
  - Drain & close `self.prewarmed` in `shutdown_all()`.
- `src-tauri/src/lib.rs`:
  - Add `pub mod pi_metadata;`, commands `get_initial_pi_metadata` and `save_cached_pi_metadata`, and register them in `tauri::generate_handler![]`.
  - In `setup()` right after `app.manage(state)`: if `initial_handoff.is_none()` and `cfg.default_workspace` is non-empty, ensure directory exists, evaluate trust (`evaluate_project_trust`); if `status != NeedsPrompt` and `resolve_pi` succeeds, `tauri::async_runtime::spawn` calling `rpc.start_prewarmed(&resolved, ws_path, trust_cli_args(&eval))`.

- [ ] **Step 4: Run Cargo test suite to verify all Rust tests pass**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: All existing + new `pi_metadata` and `rpc_manager` prewarm tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/
git commit -m "perf(startup): add read-only Pi metadata hydration cache and Rust setup RPC pre-warming"
```

---

### Task 4: Frontend 0ms Model/Thinking Hydration, Optimistic Selection & Parallel Startup

**Files:**
- Modify: `src/types/quickpi.ts:32-75`
- Modify: `src/lib/ipc.ts:35-55`
- Modify: `src/stores/settingsStore.ts:15-85`
- Modify: `src/stores/threadStore.ts:27-160,210-420,690-805`
- Modify: `src/components/composer/ModelPicker.tsx:1-64`
- Modify: `src/components/composer/Composer.tsx:358-368`
- Modify: `src/App.tsx:85-145,205-215`
- Create Test: `src/stores/__tests__/StartupAndOptimisticPicker.test.tsx`

**Interfaces:**
- Consumes: Tauri commands `get_initial_pi_metadata` and `save_cached_pi_metadata` from Task 3.
- Produces:
  - `InitialPiMetadata` type in `src/types/quickpi.ts`
  - `settingsStore.initialPiMetadata`, `settingsStore.refreshInitialPiMetadata()`
  - `ThreadRecord` optional fields `attaching?: boolean`, `pendingModelOverride?: { provider: string; modelId: string } | null`, `pendingThinkingOverride?: ThinkingLevel | null`
  - Non-blocking `attaching?: boolean` indicator prop on `<ModelPicker />`

- [ ] **Step 1: Write failing tests in `src/stores/__tests__/StartupAndOptimisticPicker.test.tsx`**

```tsx
describe("0ms metadata hydration and optimistic model/thinking selection", () => {
  it("seeds blank thread immediately with initialPiMetadata models and thinking levels before RPC responds", ...);
  it("preserves user's optimistic model & thinking pick made while attaching and syncs via set_model/set_thinking_level instead of letting stale get_state overwrite it", ...);
  it("focuses existing untouched blank draft thread for the same cwd instead of spawning a duplicate worker", ...);
  it("renders subtle connecting indicator in ModelPicker while attaching without disabling selects", ...);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test src/stores/__tests__/StartupAndOptimisticPicker.test.tsx`
Expected: FAIL (`initialPiMetadata` / optimistic behavior / `attaching` prop not implemented).

- [ ] **Step 3: Implement frontend 0ms hydration, optimistic reconciliation, parallel startup & split RPC hydration**

- `src/types/quickpi.ts`: add `InitialPiMetadata` interface (`source: "cache" | "models_json" | "empty"`, `model: PiModel | null`, `availableModels: PiModel[]`, `thinkingLevel: ThinkingLevel | null`, `availableThinkingLevels: ThinkingLevel[]`, `commands: DiscoverableCommand[]`).
- `src/lib/ipc.ts`: add `getInitialPiMetadata: () => invoke<InitialPiMetadata>("get_initial_pi_metadata")` and `saveCachedPiMetadata: (metadata: Omit<InitialPiMetadata, "source">) => invoke<void>("save_cached_pi_metadata", { metadata })`.
- `src/stores/settingsStore.ts`: add `initialPiMetadata: InitialPiMetadata | null` and `refreshInitialPiMetadata()`; call `ipc.getInitialPiMetadata().catch(() => null)` in `Promise.all` inside `hydrate()`.
- `src/stores/threadStore.ts`:
  - Add optional `attaching?: boolean`, `pendingModelOverride?: { provider: string; modelId: string } | null`, `pendingThinkingOverride?: ThinkingLevel | null` to `ThreadRecord`.
  - In `makeBlankThread`: seed `model`, `availableModels`, `thinkingLevel`, `availableThinkingLevels`, `commands` from `useSettingsStore.getState().initialPiMetadata` when present.
  - In `createNewThread(cwd, opts)`: when `!opts?.useWorktree && !opts?.forkFrom`, check for an existing untouched blank thread (`!t.sessionFile && t.stream.messages.length === 0 && !t.draft.trim() && !t.stream.isStreaming && normalizeSessionKey(t.cwd) === normalizeSessionKey(cwd)`) — if found, `selectThread(existing.id)` and return `existing.id`.
  - In `ensureAttached`: set `attaching: true` on entry, clear `attaching: false` in `finally`.
  - In `setModel` & `setThinkingLevel`: when `!thread.attached`, immediately apply optimistic update (`model` / `thinkingLevel`) + set `pendingModelOverride` / `pendingThinkingOverride`, then `void get().ensureAttached(threadId)` (do not wait before updating UI!).
  - In `hydrateLiveMetadata`:
    - **Fast Tier**: `Promise.all([get_state, get_available_models, get_available_thinking_levels])`. Check latest `pendingModelOverride` / `pendingThinkingOverride` from `get().threads[threadId]`: never clobber user's pending pick with `stateRes`; if pending override(s) exist, immediately fire `set_model` / `set_thinking_level` RPC (plus re-query `get_available_thinking_levels` after `set_model`) and clear pending fields. Persist authoritative `{ model, availableModels, thinkingLevel, availableThinkingLevels, commands }` via `void ipc.saveCachedPiMetadata(...)` (updating `settingsStore.initialPiMetadata` too).
    - **Background Tier** (non-blocking `void (async () => { ... })()`): `get_commands`, `get_session_stats`, and `get_messages` when needed (re-saving `commands` into `saveCachedPiMetadata` once resolved).
- `src/components/composer/ModelPicker.tsx` & `Composer.tsx`: accept `attaching?: boolean`; render a tiny non-blocking sky status pulse dot (`title="Connecting Pi worker..."`, `aria-label="Connecting Pi worker"`) beside the selects when `attaching && !attached` while keeping both `<select>` controls fully interactive.
- `src/App.tsx`:
  - In startup `useEffect`: `await hydrate()`; immediately kick off `void refreshWorkspace()`, `void refreshPackages()`, `void checkOutdated(false)` WITHOUT awaiting `refreshWorkspace()` before `takePendingHandoff()` and `createNewThread(defaultWs)`.
  - In `quickpi://sessions-changed` listener: when `payload.kind === "settings"`, also call `void useSettingsStore.getState().refreshInitialPiMetadata()`.

- [ ] **Step 4: Run full frontend test suite & build**

Run: `pnpm test && pnpm build`
Expected: All tests PASS and TypeScript/Vite build succeeds with 0 errors.

- [ ] **Step 5: Commit**

```bash
git add src/
git commit -m "perf(startup): hydrate models at 0ms, support optimistic selection, and parallelize launch"
```

---

### Task 5: Rust Balance Service (`balance_service.rs`) & Secret-Isolated Tauri IPC

**Files:**
- Create: `src-tauri/src/balance_service.rs`
- Modify: `src-tauri/src/config_store.rs:42-96`
- Modify: `src-tauri/src/lib.rs:1-45,760-870`

**Interfaces:**
- Consumes: `ConfigStore`, `config_store::atomic_replace`, `reqwest::Client`, `dirs`.
- Produces:
  - `config_store::BalanceConfig { enabled: bool, auto_refresh_after_turn: bool }` on `AppConfig` (`#[serde(default)]`).
  - `balance_service::{BalanceOverview, ProviderBalanceSnapshot, BalanceCurrencyInfo, QuotaWindowInfo, BalanceKeyStatus, BalanceEndpoints, query_all_balances, set_opencode_api_key, get_opencode_key_status}`.
  - Tauri commands: `balance_query_all`, `balance_set_opencode_key`, `balance_get_key_status`.

- [ ] **Step 1: Write failing Rust unit & offline mock-HTTP tests in `src-tauri/src/balance_service.rs`**

Include tests using a local `tokio::net::TcpListener` HTTP mock server (via internal `BalanceEndpoints` struct):
1. `test_discovers_bom_models_json_deepseek_and_masks_key`: writes UTF-8 BOM `models.json` containing `"cc-switch-deep-seek"` (`baseUrl: "https://api.deepseek.com/v1"`, `apiKey: "sk-secret-99887766"`) and non-DeepSeek `"yphb"`, verifies only DeepSeek is discovered with `source_label == "models.json · cc-switch-deep-seek"` and `key_hint == Some("sk-...7766")` (raw key never appears in serialized `BalanceOverview`).
2. `test_deepseek_balance_ok_low_exhausted_and_auth_error`: drives mock HTTP server returning (a) `is_available: true, total_balance: "100.00", granted: "2.00", topped_up: "98.00"` → `status == "ok"`, (b) `total_balance: "5.50"` CNY → `status == "low"`, (c) `is_available: false, total_balance: "0.00"` → `status == "exhausted"`, (d) HTTP 401 → `status == "auth_error"`.
3. `test_opencode_go_usage_primary_and_zen_404_fallback_and_rate_limited`: drives mock HTTP server where `/inference/go/v1/usage` returns HTTP `404` and `/zen/go/v1/usage` returns HTTP `200` with `{ "usage": { "rolling": { "status": "rate-limited", "percent": 100, "resets_in_seconds": 1800 }, "weekly": { "status": "ok", "percent": 40, "resets_in_seconds": 86400 } } }`; asserts automatic fallback succeeded, `quota_windows` has `"5h"` (`100%`) and `"Weekly"` (`40%`), and `status == "exhausted"`.
4. `test_balance_secrets_atomic_save_clear_and_override_precedence`: tests `set_opencode_api_key` / `get_opencode_key_status` in a temp dir (never touching `.pi/`), verifying atomic write, masked hint only, override precedence over `models.json`, and clean removal on `None`/empty string.

- [ ] **Step 2: Run Cargo tests to verify they fail**

Run: `cargo test --manifest-path src-tauri/Cargo.toml balance_service`
Expected: FAIL (`balance_service` module does not exist yet).

- [ ] **Step 3: Implement `BalanceConfig` in `config_store.rs`, `balance_service.rs`, and Tauri commands in `lib.rs`**

- `src-tauri/src/config_store.rs`: add `BalanceConfig { enabled: bool, auto_refresh_after_turn: bool }` (both default `true`) and `#[serde(default)] pub balance_config: BalanceConfig` on `AppConfig`; verify v0.1/v0.2 config JSON test deserializes cleanly with `balance_config.enabled == true`.
- `src-tauri/src/balance_service.rs`:
  - `default_secrets_path()` → `<config_dir>/quickPI/balance_secrets.json` (sibling of `config.json`, zero writes to `~/.pi/agent/`).
  - Read-only discovery from `agent_dir/models.json`, `agent_dir/auth.json`, env (`DEEPSEEK_API_KEY`, `OPENCODE_API_KEY`), and `balance_secrets.json` (`opencodeApiKey` overrides detected OpenCode key). Strip UTF-8 BOM on all JSON reads.
  - Match DeepSeek Official when `url::Url::parse(base_url)` host equals `api.deepseek.com` (case-insensitive), or `auth.json` has `deepseek`, or `DEEPSEEK_API_KEY` env is set.
  - Match OpenCode Go when `balance_secrets.json` has `opencodeApiKey`, or `base_url` host ends with `opencode.ai`, or provider key contains `opencode`, or `auth.json` has `opencode`, or `OPENCODE_API_KEY` env is set.
  - `reqwest::Client::builder().timeout(Duration::from_secs(10))` querying DeepSeek (`GET {base}/user/balance`) and OpenCode (`GET {primary}` → if 404/410 fallback `GET {fallback}`) concurrently via `futures`/joined `tokio` tasks.
  - Mask key hint helper (`mask_key`: first 3 chars + `"..."` + last 4 chars for keys >= 10 chars, else `"***"`).
- `src-tauri/src/lib.rs`: add `pub mod balance_service;` and Tauri commands `balance_query_all`, `balance_set_opencode_key`, `balance_get_key_status`, registered in `tauri::generate_handler![]`.

- [ ] **Step 4: Run Cargo tests to verify they pass**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: All Rust tests PASS (including offline mock-HTTP balance tests).

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/
git commit -m "feat(balance): add Rust read-only DeepSeek Official & OpenCode Go balance service"
```

---

### Task 6: CC Switch-Style Sidebar Balance Card, Collapsed Rail Popover & Settings Integration

**Files:**
- Create: `src/stores/balanceStore.ts`
- Create: `src/components/layout/BalanceCard.tsx`
- Modify: `src/types/quickpi.ts:32-75`
- Modify: `src/lib/ipc.ts:95-115`
- Modify: `src/stores/settingsStore.ts:15-120`
- Modify: `src/stores/threadStore.ts:565-590`
- Modify: `src/components/layout/Sidebar.tsx:100-170,480-520`
- Modify: `src/components/modals/SettingsModal.tsx:1-287`
- Modify: `src/App.tsx:85-100,205-215`
- Create Test: `src/components/layout/__tests__/BalanceCard.test.tsx`

**Interfaces:**
- Consumes: Tauri commands `balance_query_all`, `balance_set_opencode_key`, `balance_get_key_status` from Task 5; `openUrl` from `@tauri-apps/plugin-opener`.
- Produces: `useBalanceStore` (`overview`, `loading`, `keyStatus`, `refresh(force)`, `refreshIfStale(minIntervalMs)`, `setOpencodeKey`, `loadKeyStatus`), `<BalanceCard />` (expanded sidebar card + collapsed rail popover), SettingsModal **API Balance & Quota** section.

- [ ] **Step 1: Write failing tests in `src/components/layout/__tests__/BalanceCard.test.tsx`**

Test cases:
1. `renders DeepSeek Official balance with top-up/grant breakdown and OpenCode Go quota bars in expanded sidebar`: mock `balanceStore` with DeepSeek (`¥100.00`, `Top-up ¥98.00 · Grant ¥2.00`) + OpenCode Go (`5h 24%`, `Weekly 18%`), render `<Sidebar />`, assert both values render directly above `Updates & Plugins`.
2. `renders exhausted DeepSeek balance clearly without generic expired label`: status `"exhausted"`, `totalBalance: "0.00"`, assert `¥0.00` and `Exhausted` render.
3. `opens floating balance popover from collapsed sidebar rail wallet icon`: set `sidebarCollapsed: true`, render `<Sidebar />`, click `API Balance` icon button, assert popover displays `DeepSeek` and `¥100.00`.
4. `enforces 60s debounce on refreshIfStale while manual refresh bypasses debounce`: call `refresh(true)`, immediately call `refreshIfStale(60_000)` → assert `ipc.balanceQueryAll` NOT called a second time; advance clock > 60s → `refreshIfStale(60_000)` calls `ipc.balanceQueryAll`.
5. `saves and clears optional OpenCode API key in SettingsModal showing only masked hint`: render `<SettingsModal />`, enter `oc_sk_test_123456`, click Save → assert `ipc.balanceSetOpencodeKey("oc_sk_test_123456")` called, input cleared, masked hint rendered.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test src/components/layout/__tests__/BalanceCard.test.tsx`
Expected: FAIL (`balanceStore` and `BalanceCard` do not exist yet).

- [ ] **Step 3: Implement `balanceStore.ts`, `BalanceCard.tsx`, Sidebar integration, SettingsModal section, and refresh triggers**

- `src/types/quickpi.ts`: add `BalanceConfig`, `BalanceCurrencyInfo`, `QuotaWindowInfo`, `ProviderBalanceSnapshot`, `BalanceOverview`, `BalanceKeyStatus`; add `balanceConfig: BalanceConfig` to `AppConfig` and `DEFAULT_APP_CONFIG` (`{ enabled: true, autoRefreshAfterTurn: true }`).
- `src/lib/ipc.ts`: add `balanceQueryAll(force)`, `balanceSetOpencodeKey(apiKey)`, `balanceGetKeyStatus()`.
- `src/stores/settingsStore.ts`: add `setBalanceConfig(patch: Partial<BalanceConfig>)` and `settingsFocusSection: string | null` (optional scroll/focus helper when clicking `⚙` on `BalanceCard`).
- `src/stores/balanceStore.ts`:
  - State: `overview`, `loading`, `error`, `lastFetchedAtMs`, `keyStatus`.
  - `refresh(force)`: respects `balanceConfig.enabled` (unless `force`), calls `ipc.balanceQueryAll(force)` + updates `lastFetchedAtMs`, deduplicates concurrent in-flight calls.
  - `refreshIfStale(minIntervalMs = 60_000)`: no-op if `!balanceConfig.enabled || !balanceConfig.autoRefreshAfterTurn || Date.now() - lastFetchedAtMs < minIntervalMs`.
  - `loadKeyStatus()` & `setOpencodeKey(key)` (refreshes overview after saving/clearing key).
- `src/components/layout/BalanceCard.tsx`:
  - Compact CC Switch-inspired card (zero `backdrop-blur`, crisp dark surface `#0B101E`/95 + `border-white/10`):
    - Header: `Wallet` icon + `API Balance` + `RefreshCw` (`↻`) button + `Settings` (`⚙`) button.
    - DeepSeek row: displayName (`DeepSeek`), currency symbol (`¥` for CNY, `$` for USD) + balance colored by status (`emerald` ok, `amber` low, `rose` exhausted/error), sub-row `Top-up ¥98.00 · Grant ¥2.00` or `Exhausted`.
    - OpenCode Go row: displayName (`OpenCode Go`), primary `5h XX%` badge, miniature progress bar + `Wk XX% · Mo XX%` summary.
    - Clicking a row toggles inline expanded details (source label like `models.json · cc-switch-deep-seek`, masked key hint, all currencies or reset countdowns, and `"Open Dashboard ↗"` button calling `openUrl(p.dashboardUrl)`).
    - Empty state when no supported provider detected: compact single-line `Configure DeepSeek / OpenCode ⚙`.
  - Export `<CollapsedBalanceButton />` for the collapsed Sidebar rail (`w-12`) with status dot + anchored floating popover (`fixed left-14 bottom-12 w-64 bg-[#0A0F1B] border border-sky-400/30 shadow-2xl z-40`).
- `src/components/layout/Sidebar.tsx`: mount `<BalanceCard />` directly above `Updates & Plugins` in the expanded footer, and `<CollapsedBalanceButton />` directly above the `Zap` icon in the collapsed rail (hidden when `!config.balanceConfig.enabled`).
- `src/components/modals/SettingsModal.tsx`: add **API Balance & Quota** section with checkboxes (`Show API Balance card in sidebar`, `Auto-refresh balance after turns (60s debounce)`) and masked optional OpenCode Go API key input + Save / Clear buttons.
- `src/App.tsx` & `src/stores/threadStore.ts`:
  - In `App.tsx` startup `useEffect` (after `hydrate()`): `void useBalanceStore.getState().refresh(false)` and `void useBalanceStore.getState().loadKeyStatus()`.
  - In `App.tsx` `quickpi://sessions-changed` listener (`kind === "settings"`): debounced (2s) `void useBalanceStore.getState().refresh(false)`.
  - In `threadStore.ts` `handleRpcEvent` (`event.type === "agent_settled"`): `void useBalanceStore.getState().refreshIfStale(60_000)`.

- [ ] **Step 4: Run Vitest suite and build**

Run: `pnpm test && pnpm build`
Expected: All tests PASS and build succeeds.

- [ ] **Step 5: Commit**

```bash
git add src/
git commit -m "feat(balance): add CC Switch-style Sidebar balance card and OpenCode key settings"
```

---

### Task 7: DSH-Style Single-Line Thread Telemetry Bar Below Composer

**Files:**
- Create: `src/lib/threadMetrics.ts`
- Create: `src/components/composer/ThreadMetricsBar.tsx`
- Modify: `src/types/pi.ts:95-115`
- Modify: `src/lib/streamReconstructor.ts:45-195,295-335`
- Modify: `src/components/composer/Composer.tsx:1-35,415-429`
- Modify: `src/components/stream/Timeline.tsx:355-365` (remove duplicate `CTX %` text so Context % lives cleanly in `ContextPill` + `ThreadMetricsBar`)
- Create Test: `src/lib/__tests__/threadMetrics.test.ts`

**Interfaces:**
- Consumes: `ThreadRecord`, `AssistantMessage.durationMs`, `SessionStats`, `PiModel`, `settingsStore.initialPiMetadata`.
- Produces:
  - `ThreadMetrics` & `deriveThreadMetrics(thread: ThreadRecord, fallbackModels?: PiModel[]): ThreadMetrics` & `formatCompactTokens(n: number): string` & `formatTokensPerSec(tps: number | null): string`.
  - `<ThreadMetricsBar metrics={metrics} />` rendered directly beneath the rounded Composer card.

- [ ] **Step 1: Write failing tests in `src/lib/__tests__/threadMetrics.test.ts`**

Test cases:
1. `computes total tokens, cache hit %, avg tok/s, and fallback context % for cold 0-RAM historical sessions`: builds 2 real-shaped DeepSeek `AssistantMessage` entries (`input: 232, cacheRead: 27904, output: 328, totalTokens: 28464, durationMs: 1561` and `input: 786, cacheRead: 28416, output: 138, totalTokens: 29340, durationMs: 816`) with `stats: null` and `fallbackModels` having `contextWindow: 1_000_000`; asserts `totalTokens === 57804`, `cacheHitPercent === 98`, `avgTokensPerSec === 196`, `contextPercent === 3`, `formatCompactTokens(62_300_000) === "62.3M"`.
2. `uses Math.max(summed, stats.tokens.total) for compacted sessions and prefers stats.contextUsage.percent`: asserts cumulative token count survives compaction and `stats.contextUsage.percent` takes priority.
3. `never returns NaN or Infinity on empty, zero-duration, or zero-output error messages`: asserts `totalTokens === 0`, `cacheHitPercent === null`, `avgTokensPerSec === null`, `contextPercent === null`.
4. `stamps fallback durationMs on message_end in streamReconstructor when provider omits durationMs`: feeds `message_start` (t=1000) + `message_end` (t=3000, no `durationMs`), asserts committed `AssistantMessage.durationMs === 2000`; when provider includes `durationMs: 1561`, preserves `1561`.
5. `renders single-line DSH telemetry bar directly under Composer`: renders `<Composer />` with populated metrics, asserts `196 tok/s`, `57.8K tok`, `Cache 98%`, and `3%` are visible in `[data-testid="thread-metrics-bar"]`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test src/lib/__tests__/threadMetrics.test.ts`
Expected: FAIL (`threadMetrics` module does not exist yet).

- [ ] **Step 3: Implement `durationMs` fallback, `threadMetrics.ts`, `ThreadMetricsBar.tsx`, and `Composer.tsx` integration**

- `src/types/pi.ts`: add `durationMs?: number;` to `AssistantMessage`.
- `src/lib/streamReconstructor.ts`: add `activeTurnStartMs: number | null` (initialized `null`) to `ThreadStreamState`. On assistant `message_start`, record `activeTurnStartMs: Date.now()`. On assistant `message_end`, if `typeof msg.durationMs !== "number"` and `state.activeTurnStartMs != null`, attach `durationMs: Math.max(1, Date.now() - state.activeTurnStartMs)` to the stored message and reset `activeTurnStartMs: null`. Reset `activeTurnStartMs: null` on `agent_settled`.
- `src/lib/threadMetrics.ts`: implement `formatCompactTokens`, `formatTokensPerSec`, and `deriveThreadMetrics(thread, fallbackModels)` strictly following Spec §5.4.A formulas.
- `src/components/composer/ThreadMetricsBar.tsx`: single horizontal centered row (`data-testid="thread-metrics-bar"`) with `Gauge` icon + `tok/s`, `Database` icon + `tok · Cache %`, and miniature `12×12` SVG circular progress ring + `contextPercent` (`sky-400` `<75%`, `amber-400` `75–89%`, `rose-400` `>=90%`), plus descriptive hover `title` tooltips showing turns/steps, input/output/cache breakdown, and `contextUsed / contextWindow`.
- `src/components/composer/Composer.tsx`: memoize `metrics = useMemo(() => deriveThreadMetrics(thread, initialModels), [thread.stream.messages, thread.stream.streamingMessage, thread.stats, thread.model, thread.availableModels, initialModels])` and render `<ThreadMetricsBar metrics={metrics} />` directly below the rounded Composer card (above `belowWidgets`).
- `src/components/stream/Timeline.tsx`: remove the duplicate `CTX XX%` span from the top telemetry strip (leaving `ContextPill` + `ThreadMetricsBar` as the clean single source of truth).

- [ ] **Step 4: Run full verification (Vitest + TypeScript/Vite build + Cargo test)**

Run: `pnpm test && pnpm build && cargo test --manifest-path src-tauri/Cargo.toml`
Expected: Every frontend test, production bundle build, and Rust test passes with zero errors or warnings.

- [ ] **Step 5: Commit**

```bash
git add src/
git commit -m "feat(telemetry): add DSH-style single-line token, cache, context, and speed bar under Composer"
```
