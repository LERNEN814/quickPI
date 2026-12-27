import { open } from "@tauri-apps/plugin-dialog";
import {
  ChevronDown,
  ChevronRight,
  FolderPlus,
  GitBranch,
  Plus,
  RefreshCw,
  Zap,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useSettingsStore } from "../../stores/settingsStore";
import { normalizeSessionKey, useThreadStore } from "../../stores/threadStore";
import { useUpdateStore } from "../../stores/updateStore";
import { useWorkspaceStore } from "../../stores/workspaceStore";
import { PARTICLE_PRESETS } from "../particles/presets";

export function Sidebar() {
  const { config, pinProject, setUpdatePopoverOpen } = useSettingsStore();
  const { projects, selectedProjectCwd, selectProject, refresh } =
    useWorkspaceStore();
  const {
    threads,
    activeThreadId,
    openHistoricalSession,
    createNewThread,
    selectThread,
  } = useThreadStore();
  const { packages, outdated } = useUpdateStore();

  const [useWorktree, setUseWorktree] = useState(config.defaultWorktreeEnabled);
  useEffect(() => {
    setUseWorktree(config.defaultWorktreeEnabled);
  }, [config.defaultWorktreeEnabled]);
  const [collapsedProjects, setCollapsedProjects] = useState<
    Record<string, boolean>
  >({});

  const preset = PARTICLE_PRESETS[config.particlePreset];
  const liveThreadList = Object.values(threads);
  const outdatedCount = outdated?.totalOutdatedCount ?? 0;

  const handleAddProject = async () => {
    try {
      const selected = await open({ directory: true, multiple: false });
      if (typeof selected === "string" && selected) {
        await pinProject(selected);
        await refresh();
        selectProject(selected);
      }
    } catch {
      // Cancelled
    }
  };

  const handleNewThread = async () => {
    const cwd = selectedProjectCwd ?? projects[0]?.cwd;
    if (!cwd) {
      await handleAddProject();
      return;
    }
    await createNewThread(cwd, { useWorktree });
    void refresh();
  };

  const toggleProject = (cwd: string) =>
    setCollapsedProjects((s) => ({ ...s, [cwd]: !s[cwd] }));

  return (
    <aside
      className="w-60 shrink-0 border-r flex flex-col justify-between p-2.5 backdrop-blur-md z-10 select-none"
      style={{
        backgroundColor: preset.panelBg,
        borderColor: preset.border,
      }}
    >
      {/* Top: New Thread + Worktree opt-in + Add Project */}
      <div className="space-y-2 pb-2 border-b border-white/8">
        <button
          type="button"
          onClick={handleNewThread}
          className="w-full py-1.5 px-2.5 rounded-lg text-xs font-medium flex items-center justify-between border transition cursor-pointer hover:brightness-110"
          style={{
            backgroundColor: "rgba(56,189,248,0.13)",
            borderColor: preset.border,
            color: "#E0F2FE",
          }}
        >
          <span className="inline-flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5" />
            New Agent Thread
          </span>
          <span className="font-mono-code text-[10px] opacity-60">Ctrl+N</span>
        </button>

        <div className="flex items-center justify-between px-1 text-[11px] text-slate-400">
          <label className="inline-flex items-center gap-1.5 cursor-pointer hover:text-slate-200">
            <input
              type="checkbox"
              checked={useWorktree}
              onChange={(e) => setUseWorktree(e.target.checked)}
              className="accent-sky-400 rounded cursor-pointer"
            />
            <GitBranch className="w-3 h-3 text-emerald-400/80" />
            <span>Isolate in Worktree</span>
          </label>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleAddProject}
              className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer"
              title="Add Project Folder"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void refresh()}
              className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer"
              title="Refresh Sessions"
            >
              <RefreshCw className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Middle: Projects & Parallel Threads / History */}
      <div className="flex-1 overflow-y-auto qp-scroll py-2 space-y-3 min-h-0">
        {/* Unsaved / brand-new live threads */}
        {liveThreadList.filter((t) => !t.sessionFile).length > 0 && (
          <div>
            <div className="px-1.5 mb-1 text-[10px] font-mono-code uppercase tracking-wider text-sky-300/75">
              Active Drafts
            </div>
            <div className="space-y-1">
              {liveThreadList
                .filter((t) => !t.sessionFile)
                .map((t) => {
                  const active = t.id === activeThreadId;
                  const needsApproval = t.stream.pendingDialogs.length > 0;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => selectThread(t.id)}
                      className={`w-full text-left px-2 py-1.5 rounded-lg border transition cursor-pointer ${
                        active
                          ? "bg-sky-500/15 border-sky-400/35 text-slate-100"
                          : "border-transparent hover:bg-white/5 text-slate-300"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-xs font-medium truncate">
                          {t.title}
                        </span>
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            needsApproval
                              ? "bg-amber-400 qp-pulse-glow"
                              : t.stream.isStreaming
                                ? "bg-sky-400 qp-pulse-glow"
                                : "bg-emerald-400"
                          }`}
                        />
                      </div>
                      <div className="flex items-center justify-between font-mono-code text-[10px] text-slate-400 mt-0.5">
                        <span className="truncate">
                          {t.worktreeBranch ? `wt · ${t.worktreeBranch}` : "live"}
                        </span>
                        {needsApproval && (
                          <span className="text-amber-300">approval</span>
                        )}
                      </div>
                    </button>
                  );
                })}
            </div>
          </div>
        )}

        {projects.length === 0 ? (
          <div className="px-2 py-6 text-center space-y-2">
            <p className="text-xs text-slate-400">
              No Pi sessions discovered yet.
            </p>
            <button
              type="button"
              onClick={handleAddProject}
              className="text-xs font-mono-code px-2.5 py-1 rounded-md border border-sky-400/30 bg-sky-500/10 text-sky-200 cursor-pointer hover:bg-sky-500/20"
            >
              + Open Project Folder
            </button>
          </div>
        ) : (
          projects.map((proj) => {
            const collapsed = !!collapsedProjects[proj.cwd];
            const isSelectedProj = proj.cwd === selectedProjectCwd;
            return (
              <div key={proj.cwd}>
                <button
                  type="button"
                  onClick={() => {
                    selectProject(proj.cwd);
                    toggleProject(proj.cwd);
                  }}
                  className={`w-full flex items-center justify-between px-1.5 py-1 rounded text-[11px] font-mono-code uppercase tracking-wider cursor-pointer transition ${
                    isSelectedProj
                      ? "text-sky-300"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <span className="inline-flex items-center gap-1 truncate">
                    {collapsed ? (
                      <ChevronRight className="w-3 h-3 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3 h-3 shrink-0" />
                    )}
                    <span className="truncate">{proj.name}</span>
                  </span>
                  <span className="text-[10px] opacity-60 shrink-0">
                    {proj.sessions.length}
                  </span>
                </button>

                {!collapsed && (
                  <div className="mt-0.5 space-y-0.5">
                    {proj.sessions.slice(0, 20).map((sess) => {
                      const sessFileKey = normalizeSessionKey(sess.sessionFile);
                      const live =
                        threads[sess.id] ??
                        liveThreadList.find(
                          (t) =>
                            normalizeSessionKey(t.sessionFile) === sessFileKey,
                        );
                      const active =
                        sess.id === activeThreadId ||
                        (live != null && live.id === activeThreadId);
                      const streaming = live?.stream.isStreaming ?? false;
                      const approval =
                        (live?.stream.pendingDialogs.length ?? 0) > 0;
                      return (
                        <button
                          key={sess.id}
                          type="button"
                          onClick={() => void openHistoricalSession(sess)}
                          className={`w-full text-left px-2 py-1.5 rounded-lg border transition cursor-pointer ${
                            active
                              ? "bg-sky-500/12 border-sky-400/30 text-slate-100"
                              : "border-transparent hover:bg-white/5 text-slate-300"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-xs truncate">
                              {live?.title ?? sess.title}
                            </span>
                            {approval ? (
                              <span
                                className="w-2 h-2 rounded-full bg-amber-400 qp-pulse-glow shrink-0"
                                title="Approval needed"
                              />
                            ) : streaming ? (
                              <span
                                className="w-2 h-2 rounded-full bg-sky-400 qp-pulse-glow shrink-0"
                                title="Streaming"
                              />
                            ) : live?.attached ? (
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                                title="Attached RPC worker"
                              />
                            ) : null}
                          </div>
                          <div className="flex items-center justify-between font-mono-code text-[10px] text-slate-500 mt-0.5">
                            <span className="truncate">
                              {sess.worktreeMissing
                                ? "wt removed · read-only"
                                : sess.worktreeBranch
                                  ? `wt · ${sess.worktreeBranch}`
                                  : live?.attached
                                    ? "live"
                                    : "history · 0 RAM"}
                            </span>
                            <span>{sess.messageCount}m</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Footer: Installed Extension Capsules + One-Click Update Entry */}
      <div className="pt-2.5 mt-1 border-t border-white/8 space-y-2">
        {packages.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {packages.slice(0, 3).map((p) => (
              <span
                key={`${p.scope}-${p.source}`}
                className="font-mono-code text-[10px] px-1.5 py-0.5 rounded bg-white/6 text-slate-300 truncate max-w-[100px]"
                title={`${p.source} (${p.installedVersion ?? "installed"})`}
              >
                {p.name.replace(/^@[^/]+\//, "").replace(/^pi-/, "")}
              </span>
            ))}
            {packages.length > 3 && (
              <span className="font-mono-code text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-slate-400">
                +{packages.length - 3} pkgs
              </span>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={() => setUpdatePopoverOpen(true)}
          className="w-full py-1.5 px-2.5 rounded-lg text-xs font-mono-code flex items-center justify-between border border-white/10 bg-white/5 hover:bg-white/10 text-slate-200 transition cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-sky-400" />
            <span>Updates &amp; Plugins</span>
          </span>
          {outdatedCount > 0 ? (
            <span className="px-1.5 rounded-full bg-amber-500/25 text-amber-300 text-[10px] font-semibold">
              {outdatedCount}
            </span>
          ) : (
            <span className="text-[10px] text-emerald-400">✓</span>
          )}
        </button>
      </div>
    </aside>
  );
}
