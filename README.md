# quickPI

> A lightweight, non-invasive **ADE (Agentic Development Environment)** desktop shell for the [Pi Coding Agent](https://pi.dev) (`@earendil-works/pi-coding-agent`), built with **Tauri 2 (Rust) + React 19 + HTML5 Canvas**.

**quickPI** is designed like a desktop companion plugin for your existing local `pi` CLI — not a heavy traditional IDE and not a fork that bundles a stale copy of the Pi SDK. It shares `~/.pi/agent/` as the single source of truth, never mutates `pi` core files or `~/.pi/agent/settings.json`, and keeps `pi` and all your Pi extensions independently updatable and removable.

---

## Highlights

- **Non-Invasive External `pi --mode rpc` Host**
  - Dynamically resolves your local `pi` installation (`PI_EXECUTABLE`, custom path override, `~/.pi/agent/install/current-version` managed install, or `PATH`) on every launch — updating `pi` takes effect immediately with zero version drift.
  - Strict LF (`0x0A`) JSONL framing (never splitting on Unicode `U+2028`/`U+2029`), Windows Job Objects (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) to prevent orphan `node.exe` leaks, and zero-process `~/.pi/agent/sessions/` history browsing.
- **One-Click Pi & Plugin Update Center**
  - Built-in popover delegating directly to native Pi CLI commands:
    - **Update Pi Core** (`pi update --self`)
    - **Update All Plugins** (`pi update --extensions`)
    - **Update All (Pi + Plugins)** (`pi update --all`)
    - **Refresh Models Catalog** (`pi update --models`)
    - Install, remove, or update individual packages (`pi install` / `remove` / `update <source>`), with active-run safety warnings and automatic idle worker recycling.
- **Codex-Style ADE Layout × Geek Particle Aesthetic**
  - Frameless native Windows desktop window (~6.8 MB NSIS installer, WebView2-powered) with a DPR-capped 2D Canvas reactive particle engine responding to agent states (`idle`, `thinking`, `tool_running`, `error`), automatically paused when hidden/minimized or under `prefers-reduced-motion`.
  - Ships with **4 switchable presets**: **Neural Constellation** (default), **Cyber Telemetry**, **Quantum Pulse**, and **Static / Off**.
- **AI-First Parallel Workflows & Docked Split Panes**
  - **CodeMirror 6 Composer**: inline `@file`, `/skill`, and `!shell` syntax highlighting, keyboard-navigable autocomplete, CJK IME composition safety, image thumbnail attachments, and automatic refused-send draft recovery.
  - **Resizable Docked Split Panes**: drag-resizable Sidebar (with collapsible icon rail & **Pinned Sessions**), tabbed right side pane (**Changes** | **Files** read-only syntax preview with one-click `@mention` | **Tree**), and **multi-tab keep-mounted ConPTY Terminal** (`ResizeObserver`-synced, surviving drawer collapse).
  - **Cross-Session Full-Text & CJK Search (`Ctrl+K`)**: zero-process Rust scanner searching commands, session titles, and committed user/assistant messages across `~/.pi/agent/sessions/` (with cached session summaries and instant message highlight on jump).
  - **Streaming-Optimized Rendering**: memoized committed Timeline rows, deferred highlighting on growing code fences, and lazy-loaded singleton Shiki / KaTeX / Mermaid renderers with graceful plain-text fallback.
  - Parallel agent threads with optional per-thread **Git Worktree isolation** (`.worktrees/quickpi-*`, ignored via `.git/info/exclude` without dirtying `.gitignore`), plus background **System Tray** lifecycle (`×` minimizes to tray with Windows toast notifications).
- **Full Pi Extension UI Bridge + ConPTY Escape Hatch**
  - Inline native cards for `select`, `confirm`, `input`, and `editor` RPC extension dialogs, plus `notify`, `setStatus`, `setWidget`, and nested subagent call grouping (`nestedCalls`).
  - Collapsible embedded **ConPTY Terminal** (`xterm.js` + `portable-pty`) and one-click **"Open Session in External Terminal"** for TUI-only extensions (`pi config`, `ctx.ui.custom()`).
- **Optional Decoupled `/quickpi` CLI Companion (`packages/quickpi-cli-bridge`)**
  - Installable from Settings into an uninstall-safe local directory (`%LOCALAPPDATA%\quickPI-bridge\`). Run `/quickpi` inside terminal `pi` to cleanly hand off exclusive write ownership of the active session to quickPI via `quickpi://`.

---

## Architecture

```text
quickPI (Tauri 2 + React 19)
├── Frontend (React 19, Tailwind v4, Zustand, 2D Canvas Particles, xterm.js)
│     └── Typed Tauri IPC + Pi v1.12.0 RPC Delta Stream Reconstructor (DOMPurify + strict CSP)
└── Rust Host (src-tauri/)
      ├── pi_resolver.rs    → Dynamic external pi / managed-install resolver
      ├── job_object.rs     → Windows Job Object process-tree lifetime guardian
      ├── rpc_manager.rs    → Strict-LF JSONL multi-thread `pi --mode rpc` pool
      ├── trust_service.rs  → quickPI-owned project trust (zero writes to ~/.pi/agent/)
      ├── session_store.rs  → Zero-process ~/.pi/agent/sessions scanner + notify watcher
      ├── updater.rs        → Native `pi update` / `install` / `remove` runner & npm check
      ├── git_service.rs    → Read-only diffs (worktree baseSha-aware) & worktree lifecycle
      ├── pty_service.rs    → Embedded ConPTY + external terminal handoff
      └── handoff.rs        → User-scope HKCU quickpi:// protocol & uninstall-safe bridge
```

---

## Quick Start

### Option 1: Install Prebuilt Windows Release
1. Make sure [Pi Coding Agent](https://pi.dev) is installed (`npm install -g @earendil-works/pi-coding-agent` or the managed installer).
2. Download `quickPI_0.2.0_x64-setup.exe` (or standalone `quickpi.exe`) from [GitHub Releases](../../releases).
3. Launch **quickPI** — your existing Pi sessions, models, auth, and plugins load automatically.

### Option 2: Build From Source (Windows 11)
Prerequisites: Node.js 22+, `pnpm`, Rust toolchain (`rustc` / `cargo`), Visual Studio Build Tools (MSVC), and Edge WebView2 (preinstalled on Windows 11).

```powershell
pnpm install
pnpm test                                   # Frontend & CLI bridge unit tests (Vitest)
cargo test --manifest-path src-tauri/Cargo.toml --lib  # Rust host tests
pnpm tauri dev                              # Launch live dev desktop window
pnpm tauri build --bundles nsis             # Build Windows NSIS installer
```

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+K` | Command Palette & Cross-Session Full-Text Search |
| `Ctrl+N` | New Agent Thread |
| `Ctrl+B` | Collapse / Expand Sidebar |
| `Ctrl+Shift+F` | Toggle Workspace Files Preview Pane |
| `Ctrl+Shift+D` | Toggle Changes Review Pane |
| `Ctrl+Shift+T` | Toggle Session Branch Tree |
| `Ctrl+\`` | Toggle Multi-Tab ConPTY Terminal Pane |
| `Enter` / `Alt+Enter` (while streaming) | Steer / Queue Follow-Up |
| `Esc` (while streaming) | Clear Queue & Abort (restores queued drafts) |
| `Ctrl+Q` | Quit quickPI (closing `×` minimizes to System Tray) |

---

## License

MIT
