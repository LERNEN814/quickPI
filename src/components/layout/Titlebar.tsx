import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  Minus,
  Settings,
  Square,
  X,
} from "lucide-react";
import { deriveAgentVisualState } from "../../lib/streamReconstructor";
import { useSettingsStore } from "../../stores/settingsStore";
import { useThreadStore } from "../../stores/threadStore";
import { useUpdateStore } from "../../stores/updateStore";
import { PARTICLE_PRESETS } from "../particles/presets";

export function Titlebar() {
  const {
    config,
    piStatus,
    rightDrawerMode,
    toggleRightDrawer,
    updatePopoverOpen,
    setUpdatePopoverOpen,
    setSettingsOpen,
  } = useSettingsStore();
  const activeThreadId = useThreadStore((s) => s.activeThreadId);
  const activeThread = useThreadStore((s) =>
    activeThreadId ? s.threads[activeThreadId] : null,
  );
  const outdated = useUpdateStore((s) => s.outdated);
  const preset = PARTICLE_PRESETS[config.particlePreset];
  const visualState = activeThread
    ? deriveAgentVisualState(activeThread.stream)
    : "idle";

  const handleMinimize = () => {
    void getCurrentWindow().minimize().catch(() => {});
  };
  const handleToggleMaximize = () => {
    void getCurrentWindow().toggleMaximize().catch(() => {});
  };
  const handleCloseToTray = () => {
    // Intercepted by Rust CloseRequested -> hides to Windows System Tray
    void getCurrentWindow().close().catch(() => {});
  };

  const addCount = activeThread?.changes?.totalAdditions ?? 0;
  const delCount = activeThread?.changes?.totalDeletions ?? 0;
  const hasChanges = (activeThread?.changes?.files.length ?? 0) > 0;
  const outdatedCount = outdated?.totalOutdatedCount ?? 0;

  return (
    <header
      data-tauri-drag-region
      className="h-10 px-3 flex items-center justify-between border-b shrink-0 z-20 select-none"
      style={{
        backgroundColor: preset.panelBg,
        borderColor: preset.border,
      }}
    >
      {/* Left: Brand + Active Workspace + Worktree Pill (pointer-events-none keeps drag smooth) */}
      <div
        data-tauri-drag-region
        className="flex items-center gap-2.5 min-w-0 pointer-events-none"
      >
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className={`w-2.5 h-2.5 rounded-full ${visualState !== "idle" ? "qp-pulse-glow" : ""}`}
            style={{
              backgroundColor: preset.accent,
              boxShadow: `0 0 10px ${preset.accent}`,
            }}
          />
          <span className="font-mono-code text-xs font-bold tracking-wider text-slate-100">
            quickPI
          </span>
          <span
            className="font-mono-code text-[10px] px-1.5 py-0.5 rounded uppercase"
            style={{
              backgroundColor: "rgba(56,189,248,0.12)",
              color: preset.accent,
            }}
          >
            ADE
          </span>
        </div>

        {activeThread && (
          <>
            <span className="text-slate-600 text-xs">/</span>
            <span
              className="font-mono-code text-xs text-slate-300 truncate max-w-[260px]"
              title={activeThread.cwd}
            >
              {activeThread.cwd}
            </span>
            {activeThread.worktreeBranch && (
              <span className="inline-flex items-center gap-1 font-mono-code text-[11px] px-1.5 py-0.5 rounded border border-emerald-400/30 bg-emerald-500/10 text-emerald-300 shrink-0">
                <GitBranch className="w-3 h-3" />
                {activeThread.worktreeBranch}
              </span>
            )}
          </>
        )}
      </div>

      {/* Right: Pi Version / One-Click Update Pill, Files, Tree, Changes, Settings, Window Controls */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setUpdatePopoverOpen(!updatePopoverOpen)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-mono-code border transition cursor-pointer hover:brightness-110"
          style={{
            backgroundColor: "rgba(56,189,248,0.1)",
            borderColor: preset.border,
            color: "#BAE6FD",
          }}
          title="Pi & Plugin Update Center"
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              piStatus?.found ? "bg-emerald-400" : "bg-rose-400"
            }`}
          />
          <span>pi {piStatus?.version ?? (piStatus?.found ? "CLI" : "missing")}</span>
          {outdatedCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-500/25 text-amber-300 font-semibold">
              ↑{outdatedCount}
            </span>
          )}
        </button>

        {activeThread && (
          <>
            <button
              type="button"
              onClick={() => toggleRightDrawer("files")}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-mono-code border transition cursor-pointer ${
                rightDrawerMode === "files"
                  ? "border-sky-400/50 bg-sky-500/15 text-sky-200"
                  : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
              }`}
              title="Watch Workspace Files beside Chat (Ctrl+Shift+F)"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>Files</span>
            </button>

            <button
              type="button"
              onClick={() => toggleRightDrawer("tree")}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-mono-code border transition cursor-pointer ${
                rightDrawerMode === "tree"
                  ? "border-sky-400/50 bg-sky-500/15 text-sky-200"
                  : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
              }`}
              title="Session Branch Tree (Ctrl+Shift+T)"
            >
              <GitCommitHorizontal className="w-3.5 h-3.5" />
              <span>Tree</span>
            </button>

            <button
              type="button"
              onClick={() => toggleRightDrawer("review")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono-code border transition cursor-pointer ${
                rightDrawerMode === "review"
                  ? "border-sky-400/50 bg-sky-500/15 text-sky-100"
                  : "border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
              }`}
              title="Lightweight Changes Review (Ctrl+Shift+D)"
            >
              <span>Changes</span>
              {hasChanges ? (
                <>
                  <span className="text-emerald-400">+{addCount}</span>
                  <span className="text-rose-400">-{delCount}</span>
                </>
              ) : (
                <span className="text-slate-500">0</span>
              )}
            </button>
          </>
        )}

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-white/10 transition cursor-pointer"
          title="Settings"
          aria-label="Open Settings"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>

        <div className="ml-1 flex items-center border-l border-white/10 pl-1">
          <button
            type="button"
            onClick={handleMinimize}
            className="p-1.5 rounded text-slate-400 hover:text-slate-100 hover:bg-white/10 transition cursor-pointer"
            aria-label="Minimize"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleToggleMaximize}
            className="p-1.5 rounded text-slate-400 hover:text-slate-100 hover:bg-white/10 transition cursor-pointer"
            aria-label="Maximize"
          >
            <Square className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={handleCloseToTray}
            className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-rose-500/70 transition cursor-pointer"
            title="Minimize to System Tray"
            aria-label="Minimize to System Tray"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}
