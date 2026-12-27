# quickPI — Design Specification

- **Date**: 2026-12-27
- **Status**: Approved (Builder-Check Completed)
- **Target Repo**: `e:\Project\quickPI`
- **Target Runtime**: External local `@earendil-works/pi-coding-agent` (verified on v1.12.0, managed install at `~/.pi/agent/`)
- **Primary Platform**: Windows 11 (cross-platform-clean Rust/Web architecture)
- **UI Language**: English-only

---

## 1. Intent & Why

`pi` (`@earendil-works/pi-coding-agent`) is a powerful, extensible AI coding agent that currently lives primarily in the terminal CLI. The user wants a dedicated desktop frontend named **quickPI** whose **primary purpose is making the daily development interface dramatically more beautiful, fluid, and enjoyable to use**, while preserving everything that makes `pi` great.

Crucially, **quickPI is NOT a traditional IDE and NOT a fork/clone of `pi`**:
1. **ADE Paradigm (Agentic Development Environment)**: Modeled after Codex App, Antigravity, and DSH — AI agents do almost all code generation and execution. Human code review, file inspection, and terminal access remain compact, on-demand secondary entry points rather than permanent IDE panes competing for attention.
2. **Non-Invasive Plugin-Like Role**: quickPI acts as an external visual shell around the user's existing local `pi` installation. It never mutates `pi`'s core runtime or `~/.pi/agent/` configuration files, and never interferes with installing, updating, or uninstalling `pi` or any other `pi` extensions/packages. At the same time, it provides convenient **one-click update controls** to update `pi` itself and all installed plugins cleanly.
3. **Geek Particle Visual Identity**: Built on a clean **Codex App layout**, elevated with a **reactive particle motion geek aesthetic** — anchored by the **Neural Constellation** default theme, where subtle GPU-light 2D particles respond organically to agent states (`idle`, `thinking`, `tool_running`, `error`) without ever hurting readability or CPU/GPU efficiency.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals (v1 Must-Haves)
1. **Zero-Invasion External Pi Host**: Drive the user's locally installed `pi` via `pi --mode rpc`, reading/sharing `~/.pi/agent/` (sessions, models, auth, settings, extensions, skills, prompts, themes) as the single source of truth without mutating `~/.pi/agent/` files directly.
2. **One-Click Pi & Plugin Update Center**: Provide clear, one-click actions in the UI to update `pi` itself (`pi update --self`), update all installed packages/plugins (`pi update --extensions`), update both together (`pi update --all`), refresh models (`pi update --models`), or manage individual packages (`pi list`/`install`/`remove`/`update <source>`), with real-time streamed output and safe hot-reload of idle RPC sessions.
3. **Codex-Layout ADE with Geek Particle Craft**:
   - Frameless native desktop window with crisp English UI chrome, dark OLED surface hierarchy, and smooth spring micro-interactions.
   - Default **Neural Constellation** reactive particle canvas, plus built-in **Cyber Telemetry**, **Quantum Pulse**, and **Static / Off** modes.
   - Multi-project workspace sidebar, parallel agent threads, optional **Git Worktree isolation** per thread, and session tree branching/forking (`get_tree`, `fork`, `clone`).
4. **Background Tray Lifecycle & Notifications**: Clicking window close (`×`) minimizes quickPI to the Windows System Tray so parallel AI tasks continue running seamlessly in the background, with native Windows toast notifications on completion, errors, and extension approval requests.
5. **Full First-Class Extension & Plugin Compatibility**:
   - Render all RPC Extension UI interactions natively: blocking dialogs (`select`, `confirm`, `input`, `editor`) and fire-and-forget signals (`notify`, `setStatus`, `setWidget`, `setTitle`, `set_editor_text`).
   - Gracefully display nested tool/subagent calls (e.g., `pi-subagents`, `pi-goal-x`, `pi-lens`, `safety-guard.ts`).
   - Provide a collapsible **ConPTY Terminal Escape Hatch** and one-click **"Open in Terminal"** so TUI-only extensions (`ctx.ui.custom()`, `pi config`, `pi-btw`) remain 100% accessible.
6. **Ultra-Light Human Review Entry**: A compact `Changes (+N / -M)` badge in the titlebar that slides open a read-only Diff & changed-files drawer on demand (with quick "Ask AI to Commit/Merge" and "Open in Terminal" actions), never occupying permanent editor space.
7. **Optional Decoupled CLI Companion (`/quickpi`)**: A thin, independently installable Pi extension package (`packages/quickpi-cli-bridge`) adding `/quickpi` in terminal `pi` to cleanly hand off the active CLI session into quickPI. Uninstalling either quickPI or the bridge package leaves the other completely intact.

### Non-Goals (Out of Scope for v1)
- Building a full traditional code editor (LSP, IntelliSense, multi-tab IDE split editing, debugger).
- Graphical Git write/merge UI (staging hunks, commit editor, visual merge conflict resolver, branch squash UI).
- Replacing `pi`'s provider auth flow or building a custom LLM runtime / agent loop.
- Inventing a proprietary plugin format or marketplace competing with `pi` packages (`pi.dev/packages`).
- Multi-language i18n / localization (v1 is English-only UI).
- QuickPI desktop self-updater (e.g., GitHub Releases auto-update) — v1 builds local Windows NSIS installers; self-update can be added in v2 once a public release channel exists.
- Remote mobile/LAN web hosting, cloud sync, or multi-user collaboration.
- Scheduled cron/background agent tasks (defer to `pi-background-tasks` or v2).
- Supporting non-Pi agent runtimes (Claude Code / Codex CLI / ACP).

### Anti-Goals (Failure Modes Even If Technically Working)
- **Version Drift**: Bundling `@earendil-works/pi-coding-agent` inside quickPI so the desktop lags behind `pi update`.
- **Config Pollution**: Writing quickPI-only keys or direct file edits into `~/.pi/agent/settings.json` or `~/.pi/agent/trust.json`.
- **Uninstall Breakage**: Installing `/quickpi` pointing inside quickPI's program install directory so uninstalling quickPI causes `pi` to error on launch.
- **Dual-Writer Session Corruption**: Letting both quickPI and terminal `pi` hold live write handles to the same `.jsonl` session file simultaneously.
- **Orphan Process Leaks**: Leaving zombie `node.exe` / `pi` child processes running on Windows after closing tabs or quitting quickPI.
- **Visual Noise Over Clarity**: Heavy WebGL shaders, distracting particle clutter behind code blocks, or high idle CPU/GPU usage that hurts battery/thermals or reading legibility.

---

## 3. Hard Constraints

1. **Strict Host Boundary**:
   - quickPI stores all of its own state (particle preset, window geometry, pinned projects, worktree metadata, quickPI-managed project trust approvals, optional custom `pi` executable override) strictly in its own OS app-data directory (`%APPDATA%\quickPI\config.json` on Windows), NEVER writing to `~/.pi/agent/settings.json` or `~/.pi/agent/trust.json`.
   - Any mutation to Pi packages (`install`, `remove`, `update`) is delegated exclusively to the native `pi` CLI binary.
   - quickPI NEVER copies or forks session `.jsonl` files into a private database; `~/.pi/agent/sessions/` is the sole canonical store.
2. **Protocol Fidelity (`@earendil-works/pi-coding-agent` v1.12.0)**:
   - RPC uses strict **LF (`\n`) delimited JSONL** over stdin/stdout. The Rust reader MUST split strictly on byte `0x0A` (stripping optional trailing `0x0D`), never splitting on Unicode `U+2028`/`U+2029`.
   - `stdout` is strictly protocol JSONL; `stderr` is diagnostic logs only and MUST be drained continuously into a bounded ring buffer without blocking.
   - Streaming messages reconstruct from `message_update` deltas (`text_delta`, `thinking_delta`, `toolcall_delta`), commit per-block on `text_end`/`thinking_end`/`toolcall_end`, and replace with the authoritative object on `message_end`.
   - True run completion is signaled by **`agent_settled`**, NOT `agent_end` (because retries, compaction recovery, steering, or follow-up work may still run after `agent_end`).
   - Interactive cancel (`Esc`) sends `clear_queue` BEFORE `abort`, restoring returned queued prompts to the composer draft.
3. **Project Trust in RPC Mode (Zero Mutation to `~/.pi/agent/trust.json`)**:
   - Because `pi --mode rpc` cannot display the interactive `/trust` TUI prompt, quickPI implements **quickPI-owned project trust**:
     1. Before spawning an RPC session or `--local` package command for a `cwd`, quickPI inspects the project for protected local Pi resources (`.pi/settings.json`, `.pi/mcp.json`, `.pi/extensions/`, `.pi/skills/`, `.pi/prompts/`, `.pi/themes/`, `.agents/skills/`).
     2. If none exist, spawn normally without trust flags.
     3. If protected resources exist, quickPI first checks `~/.pi/agent/trust.json` (**strictly read-only**) and `%APPDATA%\quickPI\config.json` (`projectTrust[canonicalPath]`).
     4. If already trusted in either store, pass `--approve`; if explicitly denied in quickPI's store, pass `--no-approve`.
     5. If undecided, show a sleek in-app Trust Approval modal listing the detected project files with **"Trust Project"** (`--approve`), **"Run Without Project Extensions"** (`--no-approve`), and **"Remember decision"** (saved only in `%APPDATA%\quickPI\config.json`).
4. **Windows Process & Path Hygiene**:
   - Local `pi` uses managed install (`~/.pi/agent/bin/pi.cmd` → `node pi-launcher.js` → `spawnSync(node, [releases/<ver>/.../cli.js])`).
   - Spawning via `cmd /c pi` creates fragile quoting and a multi-hop process chain. Instead, the Rust host resolves `pi` dynamically at spawn time (respecting user override → `PI_EXECUTABLE` → managed-install `current-version` direct `node <cli.js>` with `PI_MANAGED_INSTALL_ROOT` → fallback to `pi` on `PATH`), AND assigns every spawned process tree to a **Windows Job Object (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`)** so termination is guaranteed leak-free.
   - Resolving `current-version` fresh on every spawn ensures `pi update` takes effect immediately with zero restart of quickPI.
5. **Zero-Cost History Browsing**:
   - Listing projects and reading past session transcripts MUST read `~/.pi/agent/sessions/--<encoded-path>--/*.jsonl` directly in Rust without spawning any `pi` Node process.
   - A `pi --mode rpc` subprocess is spawned lazily ONLY when a thread becomes active/interactive.

---

## 4. Architectural Approaches Considered

### Dropped Approaches
- **Bundled Pi SDK (`import @earendil-works/pi-coding-agent`)**: Used by `pi-gui` / `percho` / `abcwyc/pi-agent-desktop`. Dropped because it couples desktop releases to a frozen Pi version, breaking the core "non-invasive plugin shell + independent `pi update`" requirement.
- **Native Rust + GPUI (`bytesbay/pi-gpui`)**: Ultra-fast, but GPUI on Windows is still beta and lacks standard HTML5 Canvas/CSS animation, Shiki, Mermaid, KaTeX, and rapid visual iteration needed for the geek particle aesthetic.

### Evaluated Viable Approaches (All External `pi --mode rpc`)

| Approach | Stack | Trade-offs | Verdict |
|---|---|---|---|
| **A. Tauri 2 Native Shell + Web Frontend** | Tauri 2 (Rust) + React 19 + Vite + Tailwind v4 + HTML5 Canvas | Tiny footprint (~10–15 MB), <0.5s cold start via Windows WebView2, rock-solid Windows Job Object & ConPTY process control, full Web-tier particle/CSS craft. Dual-language (Rust + TS). | **Selected (User Choice)** |
| **B. Electron Desktop App** | Electron + Vite + React 19 + `node-pty` | Single-language TS, deterministic Chromium. Heavy footprint (~150–250 MB, 250–400 MB base RAM), slower cold start, Windows `node-pty` ABI rebuild friction. | Rejected |
| **C. Local Web Daemon + Browser App Window** | Node/Bun daemon as pure Pi package + Edge/Chrome `--app` | Literally installable via `pi install`, built-in LAN access. Lacks native frameless window chrome, system tray lifecycle, and dedicated desktop feel. | Rejected |

**Why Approach A Won**: Directly delivers both halves of **quickPI** — genuinely *quick* & lightweight like a native plugin (Tauri 2 + Rust host + Job Objects), while unleashing full visual craft for the Codex ADE layout and reactive particle motion (React 19 + Canvas + WebView2). Local build prerequisites (`rustc 1.101`, `cargo`, `VS Build Tools 2026`, `WebView2`, `Node 26`, `pnpm`) are already verified present.

---

## 5. Product & UX Specification

### 5.1 Workspace Layout (Codex-Style ADE Skeleton, English-Only UI)

```text
┌───────────────────────────────────────────────────────────────────────────────────┐
│ ● quickPI [ADE]  /  E:\Project\quickPI  [⎇ wt/particle-engine]                    │
│                      [● pi 1.12.0 ↑2]  [⑂ Tree]  [Changes +42 -11]    ─   □   ×  │
├─────────────────┬──────────────────────────────────────────────┬──────────────────┤
│ [+ New Thread]  │ ● THINKING · pi-goal-x: Step 2/4   CTX 34%  │ (On-demand Right │
│                 ├──────────────────────────────────────────────┤  Slide-Out ONLY  │
│ PROJECTS        │                                              │  when toggled!)  │
│ ▾ quickPI (2)   │   [User Prompt Bubble]                       │                  │
│   ● RPC Framing │                                              │ • Changes Review │
│     live · wt   │   ▸ Thinking · 1.8s (high)                   │   read-only diff │
│   ○ JobObject   │   ✓ 3 tool calls · read, edit, bash ▾        │   + Ask AI /     │
│     done · 4m   │     └ nested subagent calls (when present)   │   Open Terminal  │
│   ○ Theme Spec  │                                              │                  │
│     history     │   ⚡ Extension Request · safety-guard.ts     │   — OR —         │
│                 │      [Allow]  [Deny]  (inline RPC dialog)    │                  │
│ ▾ other-repo    │                                              │ • Session Tree   │
│   ○ S3 solver   │   Assistant Markdown + Shiki + Mermaid       │   branch/fork    │
│                 │                                              │   visualizer     │
│                 │  ┌────────────────────────────────────────┐  │                  │
│ ─────────────── │  │ @file  /skill  !shell  (Enter=steer)   │  │                  │
│ [lens✓][subag]  │  │ [model▾] [thinking▾] [▸_Term]  [Send↵] │  │                  │
│ [⚡ Updates (2)] │  └────────────────────────────────────────┘  │                  │
│                 ├──────────────────────────────────────────────┤                  │
│                 │ (On-demand Bottom ConPTY Terminal Escape Hatch)                 │
└─────────────────┴──────────────────────────────────────────────┴──────────────────┘
  Background Layer (z-0): Full-window DPR-aware Reactive 2D Particle Canvas
```

### 5.2 Geek Particle Visual System (Default: Style A — Neural Constellation)

- **Default Theme — Style A: Neural Constellation**:
  - Surface palette: Deep obsidian-navy canvas (`#070A11`), translucent glass panels (`rgba(9, 13, 22, 0.72)` with subtle `backdrop-filter: blur(12px)`), hairline borders (`rgba(56, 189, 248, 0.16–0.28)`), primary accent ice-cyan (`#38BDF8`), secondary indigo (`#818CF8`), emerald success (`#34D399`), amber warning (`#F59E0B`), crimson error (`#F43F5E`).
  - Particle behavior: ~50–65 sparse luminous nodes with soft proximity constellation lines (`dist < 105px`), capped at low opacity so foreground text always maintains >= 7:1 contrast.
- **Built-in Switchable Presets (Settings & Command Palette)**:
  - **B. Cyber Telemetry**: Pure OLED black (`#040508`), subtle cyan coordinate grid, upward-drifting cyan/violet telemetry particles, sharper neon borders.
  - **C. Quantum Pulse**: Soft charcoal Codex dark (`#0B0D12`), orbital stardust halo concentrated softly around the execution focal zone.
  - **D. Static / Off**: Zero canvas animation for pure distraction-free or battery-saving mode.
- **Reactive Agent-State Physics**:
  - `idle`: Slow ambient drift, low alpha, minimal line opacity (~0.10).
  - `thinking`: Gentle centripetal pull toward the active execution focal zone, medium velocity, subtle composer aura pulse.
  - `tool_running` / `streaming`: Elevated velocity (~2x) and crisp accent glow on active thread dot and telemetry strip.
  - `error` / `awaiting_approval`: Brief amber/crimson radial accent cue until resolved.
- **Performance & Accessibility Guardrails**:
  - Pure 2D HTML5 Canvas (zero WebGL dependency), DPR capped at `2.0`, particle count scaled gently by viewport area.
  - Automatically pauses `requestAnimationFrame` when the window is hidden to tray, minimized, occluded (`document.visibilityState === 'hidden'`), or when OS `prefers-reduced-motion: reduce` is enabled (user-overridable in Settings).

### 5.3 Core ADE Workflows

#### A. Multi-Project, Parallel Agent Threads & Optional Git Worktrees
- **Project Discovery**: Automatically groups existing `~/.pi/agent/sessions/` by decoded project `cwd`, plus lets users add/pin local project folders via native folder picker.
- **Parallel Threads**: Multiple threads (across projects or within the same repo) can run concurrently; each live thread owns its own isolated `pi --mode rpc` subprocess with independent streaming state, model, thinking level, and extension UI queue.
- **Optional Git Worktree Isolation**:
  - When creating a new thread in a Git repository, a compact toggle (`Isolate in Git Worktree`, **default OFF**) creates a worktree under `<repo>/.worktrees/quickpi-<timestamp>-<shortid>` on branch `quickpi/<slug>` and records `.worktrees/` in `<repo>/.git/info/exclude` (zero mutation to tracked `.gitignore`).
  - quickPI persists lightweight worktree metadata (`worktreePath`, `parentRepoPath`, `branch`, `baseSha`, `baseRef`) in `%APPDATA%\quickPI\config.json` keyed by session ID / worktree path.
  - Titlebar shows a crisp branch/worktree pill (`⎇ wt/<slug>`).
  - **Worktree Cleanup**: Removing a worktree runs `git worktree remove` (with explicit confirmation if dirty), leaving unmerged `quickpi/<slug>` branches intact by default (with an opt-in checkbox to also delete the branch).
  - **Deleted-Worktree Session Resumption**: If a user later reopens a historical `.jsonl` session whose original worktree directory no longer exists, quickPI renders the full transcript **read-only** with a clear banner and a one-click **"Fork into Parent Repo"** button (starts a new session via `pi --fork <sessionFile>` inside the parent repo `cwd`).

#### B. Agent Execution Stream & Floating Composer
- **Structured Timeline**:
  - User prompts, Markdown assistant answers (Shiki syntax-highlighted code blocks with 1-click copy, inline SVG & Mermaid preview, KaTeX math).
  - Collapsible **Thinking** blocks showing elapsed duration and thinking level (`minimal`..`max`).
  - **Grouped Consecutive Tool Calls**: Consecutive `read`/`edit`/`write`/`bash` calls collapse into a compact summary pill (`✓ 3 tool calls · read, edit, bash`) expandable on click to inspect arguments, streamed `tool_execution_update`, `durationMs`, and `ToolResultMessage.nestedCalls` (cleanly visualizing nested subagent runs such as `pi-subagents`).
  - **Direct Bash Execution** (`!command` in composer): Calls RPC `bash` with streamed `bash_execution_update`, optional toggle for `excludeFromContext`.
- **Smart Composer**:
  - `@` fuzzy file mention (fast Rust project walk respecting `.gitignore`), `/` slash command & `/skill:` autocomplete dynamically populated from RPC `get_commands`, `!` inline shell execution, image paste/drag-drop (`ImageContent` base64).
  - **Mid-Run Steering & Queuing**: While streaming, `Enter` queues a **steer** message (`streamingBehavior: "steer"`), `Alt+Enter` queues a **follow-up** (`streamingBehavior: "followUp"`). Pending queue items render as compact chips synced with `queue_update`. `Esc` invokes `clear_queue` + `abort` and restores cancelled queue drafts into the editor.
  - **Model & Thinking Pickers**: Driven live from `get_available_models` and `get_available_thinking_levels`.
  - **Context Usage Pill**: Compact `CTX 34%` + `$cost` telemetry pill from `get_session_stats`; clicking opens quick compaction (`compact` with optional custom instructions).

#### C. Extension UI Bridge & TUI Escape Hatch
- **Blocking Extension Requests** (`select`, `confirm`, `input`, `editor`): Rendered inline in the active thread stream, flagged with an amber badge on the sidebar thread item, and surfaced via Windows toast notification if quickPI is unfocused/in tray. Responds with exact `extension_ui_response` (`value`, `confirmed`, or `cancelled: true`). Respects Pi's agent-side timeout cleanly (clears card if superseded or settled).
- **Non-Blocking Extension Signals**:
  - `notify` → floating toast (info / warning / error).
  - `setStatus` → keyed capsules in the thread telemetry strip / sidebar footer.
  - `setWidget` → compact expandable widget cards placed `aboveEditor` or `belowEditor`.
  - `setTitle` → updates thread display title.
  - `set_editor_text` → populates composer input text.
- **TUI Escape Hatch**:
  - Collapsible bottom **ConPTY Terminal** (`xterm.js` + Rust `portable-pty`) opened in the active thread's `cwd` for running `pi config`, `pi auth`, git commands, or TUI-only extensions.
  - One-click **"Open in Terminal"** action: detaches/shuts down quickPI's active RPC worker for that session (asking confirmation if mid-stream) and launches Windows Terminal / PowerShell running `pi --session <sessionFile>` in `cwd`, guaranteeing exclusive write ownership of the `.jsonl` file.

#### D. Ultra-Light Human Review Drawer & Session Branch Tree
- **Compact Right Slide-Out Drawer** (collapsed by default; toggled via titlebar `Changes +N -M` or `⑂ Tree`):
  - **Changes View (Strictly Read-Only Diff in v1)**:
    - In a normal repo: shows uncommitted changes (`git status --porcelain` + unified `git diff`).
    - In a worktree thread: shows combined changes relative to the worktree's recorded `baseSha` (including both committed agent turns and uncommitted working-tree edits) so AI commits remain reviewable in one glance.
    - Clicking a file shows a crisp syntax-highlighted unified diff.
    - Footer offers lightweight ADE actions only: **"Ask AI to Commit / Merge"** (prefills a concise prompt into the composer), **"Open in Terminal"**, **"Reveal in Explorer"**, and (for worktrees) **"Remove Worktree"**. No heavy manual commit/staging/merge UI.
  - **Session Tree View**: Renders `get_tree` hierarchically showing branches, labels, and `leafId`, supporting one-click **Fork from message** (`fork`) or **Clone active branch** (`clone`) into a new thread.

#### E. One-Click Update Center & Plugin Manager
- **Always-Reachable Trigger**: Titlebar `pi <ver>` pill + Sidebar footer `⚡ Updates` button.
- **Non-Invasive Update Detection**:
  - Reads installed `pi` version (`current-version` or `pi --version`) and installed packages (`pi list` / read-only `~/.pi/agent/settings.json` and trusted `.pi/settings.json`).
  - Checks npm registry metadata on manual click + lightweight cached check at startup (max once per 6 hours, offline-safe) to display an amber `↑N` badge.
- **One-Click Actions (100% Native CLI Delegation)**:
  1. **Update Pi Core** → `pi update --self`
  2. **Update All Plugins** → `pi update --extensions`
  3. **Update All (Pi + Plugins)** → `pi update --all`
  4. **Refresh Models** → `pi update --models`
  5. **Per-Package Controls** → Update single (`pi update <source>`), Install (`pi install <source>`), Remove (`pi remove <source>`).
- **Safe Update Lifecycle**:
  - Before running an update, checks whether any RPC worker has `isStreaming === true`. If so, shows a non-blocking banner offering **"Wait for Active Runs"** or **"Update Now (Apply on Next Restart)"**.
  - Streams live stdout/stderr inside the Update Center drawer.
  - On success: gracefully shuts down all **idle** RPC workers (stdin EOF) so their next prompt spawns the fresh `pi` / extension version automatically, refreshes version badges, and marks any still-busy threads with a `"Restart worker to apply update"` chip.

#### F. System Tray & Window Close Lifecycle
- **Close (`×`) = Minimize to System Tray**:
  - Intercepts `CloseRequested` on the main window to hide it to the Windows System Tray instead of terminating processes.
  - Active parallel agent threads continue executing uninterrupted in the background.
  - Tray tooltip dynamically summarizes live state (e.g., `quickPI — 2 threads running`, `quickPI — Approval needed`, `quickPI — Idle`).
  - Clicking the tray icon (or triggering single-instance `quickpi://` launch) restores and focuses the window immediately.
  - Windows toast notifications fire when unfocused/hidden on:
    1. Blocking Extension UI approval needed (`confirm`/`select`/`input`/`editor`) — clicking toast focuses that exact thread.
    2. Thread run settled (`agent_settled`).
    3. Unexpected worker crash / error.
  - Explicit **Tray → Quit quickPI** (or `Ctrl+Q`): if any thread is streaming, prompts for confirmation before gracefully closing stdin on all RPC workers (5s grace period) and releasing Job Objects cleanly.

#### G. Optional Decoupled CLI Companion Plugin (`packages/quickpi-cli-bridge`)
- A tiny, standalone Pi package (`keywords: ["pi-package"]`) registering `/quickpi` inside terminal `pi`.
- **Exclusive Ownership Handoff (Terminal → Desktop)**:
  - If terminal `pi` is currently streaming, `/quickpi` notifies the user to wait until idle.
  - If idle, `/quickpi` checks `ctx.sessionManager.getSessionFile()`:
    - If a persisted `.jsonl` session file exists on disk: opens `quickpi://open?session=<encoded>&cwd=<encoded>` and calls `ctx.shutdown()` so terminal `pi` exits cleanly and transfers exclusive write ownership to quickPI.
    - If brand-new / unflushed (no file on disk yet): opens `quickpi://open?cwd=<encoded>&newSession=1` and calls `ctx.shutdown()`.
  - If quickPI is not installed or the URI handler fails to launch, `/quickpi` prints a friendly notice and does **not** shut down terminal `pi`.
- **Uninstall-Safe Installation**:
  - quickPI registers `quickpi://` in user-scope `HKCU\Software\Classes\quickpi` (no admin UAC required, updated on launch/NSIS install).
  - Clicking **"Install `/quickpi` CLI Command"** in quickPI Settings copies the self-contained ~5 KB bridge package into an **uninstall-safe user directory** (`%LOCALAPPDATA%\quickPI-bridge\`) and invokes `pi install <bridge-dir>`.
  - Because `%LOCALAPPDATA%\quickPI-bridge\` lives outside quickPI's installer folder, uninstalling quickPI never leaves `pi` with a broken local package path; conversely, running `pi remove` never affects quickPI.

---

## 6. Technical Architecture (Tauri 2 + Rust + React 19)

### 6.1 Repository Structure

```text
e:\Project\quickPI\
├── docs/superpowers/specs/          # Design specifications
├── src/                             # React 19 + TypeScript + Tailwind v4 frontend
│   ├── components/
│   │   ├── particles/               # ParticleCanvas + 3 presets + state physics
│   │   ├── layout/                  # Titlebar, Sidebar, RightDrawer, TerminalDrawer, Onboarding
│   │   ├── stream/                  # Timeline, Thinking, ToolGroup, NestedCalls, Markdown, ExtensionCards
│   │   ├── composer/                # Floating input, @/!/ autocomplete, Steer/Queue, ModelPicker, ContextPill
│   │   ├── updates/                 # One-Click Update Center popover + package list + live log
│   │   ├── review/                  # Compact read-only Changes/Diff viewer + Session Tree visualizer
│   │   └── modals/                  # Command Palette (Ctrl+K), Project Trust Modal, Settings Modal
│   ├── stores/                      # Zustand slices (workspace, threads, stream, extUi, updates, settings)
│   ├── lib/                         # Typed Tauri IPC wrappers, RPC delta reconstructor, shortcuts
│   └── types/                       # Mirror of Pi v1.12.0 RPC / Message / Session JSON schemas
├── src-tauri/                       # Tauri 2 Rust Host
│   ├── src/
│   │   ├── main.rs / lib.rs         # App builder, single-instance, tray, deep-link, close-to-tray
│   │   ├── pi_resolver.rs           # Dynamic pi executable & managed-install current-version resolver
│   │   ├── job_object.rs            # Windows Job Object lifetime guardian (+ Unix cfg)
│   │   ├── trust_service.rs         # Protected project resource detector + read-only CLI trust.json reader
│   │   ├── rpc_manager.rs           # Multi-thread pi --mode rpc pool, strict LF JSONL framing, IPC events
│   │   ├── session_store.rs         # Zero-process ~/.pi/agent/sessions JSONL scanner + fs watcher
│   │   ├── updater.rs               # Native pi update/list/install/remove runner + outdated checker
│   │   ├── git_service.rs           # git status/diff (worktree baseSha-aware) + worktree create/remove
│   │   ├── pty_service.rs           # portable-pty ConPTY manager + external terminal handoff
│   │   ├── handoff.rs               # HKCU quickpi:// protocol registration + URI parser + bridge copier
│   │   └── config_store.rs          # quickPI-private settings & trust/worktree metadata in %APPDATA%\quickPI
│   └── Cargo.toml
├── packages/
│   └── quickpi-cli-bridge/          # Optional decoupled Pi extension (/quickpi handoff command)
├── package.json
└── vite.config.ts
```

### 6.2 Key Rust Host Contracts

1. **Dynamic Pi Resolution (`pi_resolver.rs`)**:
   - Priority order on every spawn:
     1. Explicit user override in `%APPDATA%\quickPI\config.json` (`piExecutablePath`).
     2. `PI_EXECUTABLE` environment variable.
     3. Managed install detection: inspect `~/.pi/agent/install/managed-install.json` + `current-version` → read `releases/<ver>/node_modules/@earendil-works/pi-coding-agent/package.json` `bin.pi` → spawn `node` directly with `[cli.js, ...args]` and env `PI_MANAGED_INSTALL_ROOT=~/.pi/agent/install` (eliminating `cmd.exe` + `pi-launcher.js` double-Node wrapping).
     4. Fallback: resolve `pi` on `PATH`.
   - Missing `pi` returns structured `PiNotFound` so frontend renders a clean onboarding screen with install instructions and manual binary picker.

2. **Strict JSONL RPC Engine (`rpc_manager.rs`)**:
   - Each live thread maps to `ThreadWorker { child, job_handle, stdin_tx, pending_requests, is_streaming, session_file, cwd, stderr_ring }`.
   - Reader task reads raw bytes via `tokio::io::AsyncBufReadExt::read_until(b'\n', &mut buf)`, strips `\n` and optional `\r`, parses UTF-8 JSON, and routes:
     - `type == "response"` with `id` → resolves awaiting oneshot channel.
     - `type == "extension_ui_request"` → emits `quickpi://ext-ui` (with `threadId`) and triggers OS toast when unfocused/hidden.
     - All other records → emits `quickpi://rpc-event` (with `threadId`), updates `is_streaming` (`agent_start` → true, `agent_settled` → false), and triggers OS toast on `agent_settled` when unfocused/hidden.
   - Orderly shutdown: drop `stdin_tx` (stdin EOF), wait up to 5 seconds, then terminate via Job Object.

3. **Session Scanner & External Sync (`session_store.rs`)**:
   - Scans `~/.pi/agent/sessions/--<encoded-cwd>--/*.jsonl` (reading header line + lightweight tail/summary scan for instant startup).
   - Debounced `notify` file watcher monitors `~/.pi/agent/sessions/`, `~/.pi/agent/auth.json`, and `~/.pi/agent/settings.json` so CLI sessions or auth/package changes sync automatically.
   - Before prompting a session opened from history, verifies mtime/size against last read; reloads if modified externally while idle.

4. **Tauri Command & Event Surface**:
   - **Commands**: `resolve_pi_status`, `list_projects_and_sessions`, `read_session_entries`, `check_project_trust`, `save_project_trust`, `thread_start`, `thread_send_rpc`, `thread_respond_ext_ui`, `thread_close`, `git_get_changes`, `git_get_diff`, `git_create_worktree`, `git_remove_worktree`, `update_check_outdated`, `update_run_command`, `pkg_list`, `pkg_install`, `pkg_remove`, `pty_spawn`, `pty_write`, `pty_resize`, `pty_kill`, `open_in_external_terminal`, `get_app_config`, `save_app_config`, `install_cli_bridge`, `uninstall_cli_bridge`, `quit_app`.
   - **Events (Rust → Frontend)**: `quickpi://rpc-event`, `quickpi://ext-ui`, `quickpi://worker-exit`, `quickpi://update-log`, `quickpi://update-done`, `quickpi://pty-data`, `quickpi://sessions-changed`, `quickpi://handoff-open`, `quickpi://quit-requested`.

### 6.3 Error Handling & Resilience

- **RPC Subprocess Unexpected Exit**: Emit `quickpi://worker-exit` with exit code + last 30 lines of `stderr_ring`. Preserve visible transcript, fire OS notification if hidden, and render an inline recovery bar: **"Pi process exited · View logs / Reconnect session"** (`pi --mode rpc --session <sessionFile>`).
- **Unknown Custom Message Roles**: Render gracefully as collapsible structured JSON cards instead of crashing the timeline.
- **Update Failures / Offline**: Non-zero exit codes preserve full output in Update Center with copy-error button; never wedge the update lock.
- **Worktree Cleanup Safety**: Never force-remove a dirty worktree without explicit user confirmation.

---

## 7. Decision Summary (User-Decided vs. Agent Calls)

### User-Decided
- **Name & Role**: `quickPI` — Codex/Antigravity/DSH-style ADE where AI drives development and human code review is a small secondary entry.
- **Architecture**: Approach A — Tauri 2 (Rust Host) + React 19 / Vite + HTML5 Canvas Particle Engine; strictly external `pi --mode rpc` with zero bundled Pi SDK and zero mutation of `pi` or other plugins.
- **Visual Direction**: Codex layout + Geek Particle aesthetic, defaulting to **Style A (Neural Constellation)** with **B (Cyber Telemetry)**, **C (Quantum Pulse)**, and **Static/Off** as switchable presets.
- **UI Language**: **English-only**.
- **Project Trust**: **quickPI-owned** (`%APPDATA%\quickPI\config.json` + `--approve`/`--no-approve`, never writing `~/.pi/agent/trust.json`).
- **Close (`×`) Behavior**: **Minimize to System Tray** with background execution + Windows toast notifications; explicit Tray → Quit exits.
- **Changes Drawer Scope**: **Ultra-light read-only Diff** + worktree create/remove + quick "Ask AI to Commit/Merge" / "Open in Terminal" (no graphical Git commit/merge UI in v1).
- **v1 Core Capabilities**: One-click `pi` & plugin updates (`--self`/`--extensions`/`--all`), parallel threads + optional Git Worktree isolation, full RPC Extension UI bridge + ConPTY terminal escape hatch, and optional decoupled `/quickpi` CLI companion.

### Agent Calls (Settled Engineering Defaults — Reviewable)
1. **Read-Only CLI Trust Honor**: Before prompting for project trust, quickPI checks `~/.pi/agent/trust.json` *read-only* so projects already trusted in terminal `pi` work immediately without double-prompting, while keeping writes strictly inside `%APPDATA%\quickPI\config.json`.
2. **Worktree Diff Scope & Cleanup**: Worktree `Changes` compares against the worktree's recorded `baseSha` (covering both committed AI turns and uncommitted edits); removing a worktree keeps unmerged `quickpi/<slug>` branches unless explicitly opted in; reopening a session whose worktree was deleted opens it read-only with a one-click **"Fork into Parent Repo"** button.
3. **`/quickpi` Exclusive Ownership Handoff**: Running `/quickpi` in terminal `pi` calls `ctx.shutdown()` once quickPI launches (refusing if mid-stream, handling unflushed new sessions via `newSession=1`) so both sides never write to the same `.jsonl` file concurrently.
4. **Uninstall-Safe CLI Bridge**: Installing `/quickpi` copies the ~5 KB standalone package to `%LOCALAPPDATA%\quickPI-bridge\` before calling `pi install`, preventing missing-path errors in `pi` if quickPI is later uninstalled.
5. **Windows v1 Packaging & URI Registration**: Tauri NSIS `.exe` installer (no GitHub self-updater in v1); `quickpi://` protocol registered in user-scope `HKCU\Software\Classes\quickpi` (no admin rights needed).
6. **Worktree Default & `.git/info/exclude`**: Worktree isolation defaults **OFF** per new thread (1-click opt-in) and ignores `.worktrees/` via `.git/info/exclude` instead of modifying tracked `.gitignore`.
7. **Shortcuts & Outdated Check Cadence**: `Ctrl+K` Command Palette, `Ctrl+N` New Thread, `Ctrl+Shift+D` Changes, `Ctrl+Shift+T` Branch Tree, `Ctrl+\`` Terminal, `Esc` Clear Queue & Abort; npm outdated check runs on demand + cached once per 6h on startup (offline-safe).

---

## 8. Left to the Builder (Implementation Planning Scope)

Intentionally delegated to implementation planning (`writing-plans`) without further product sign-off:
- Exact Rust crate versions (`tauri`, `portable-pty`, `windows-sys`/`windows`, `notify`, `tokio`, `serde_json`, `reqwest`, `urlencoding`) and exact npm package versions (React 19, Vite, Tailwind v4, Zustand, Shiki, Mermaid, KaTeX, `xterm.js`, Lucide icons).
- Internal Rust error types, IPC struct serialization details, and frontend Zustand store normalization.
- Exact particle physics constants (damping, alpha curves, viewport density scaling) meeting Style A/B/C intent and <3% idle CPU.
- Automated verification suite (Rust unit tests for LF JSONL framing incl. `U+2028`/`U+2029`, managed-install `pi_resolver`, `session_store` v3 JSONL parsing, Job Object cleanup, `trust_service` detection; frontend tests for RPC delta message reconstruction and Extension UI correlation; live smoke verification against local `pi v1.12.0`).
