import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { useSettingsStore } from "../../stores/settingsStore";
import { useThreadStore } from "../../stores/threadStore";
import { useUpdateStore } from "../../stores/updateStore";

export function UpdateCenterPopover() {
  const { updatePopoverOpen, setUpdatePopoverOpen, piStatus } =
    useSettingsStore();
  const activeThreadId = useThreadStore((s) => s.activeThreadId);
  const activeCwd = useThreadStore((s) =>
    activeThreadId ? s.threads[activeThreadId]?.cwd ?? null : null,
  );
  const {
    outdated,
    packages,
    checking,
    running,
    logs,
    blockedWarning,
    lastResult,
    checkOutdated,
    runUpdate,
    installPackage,
    removePackage,
    clearBlockedWarning,
  } = useUpdateStore();

  const [newPkgSource, setNewPkgSource] = useState("");

  if (!updatePopoverOpen) return null;

  const handleInstall = async () => {
    const src = newPkgSource.trim();
    if (!src) return;
    setNewPkgSource("");
    await installPackage(src, false, activeCwd);
  };

  const outdatedMap = new Map(
    (outdated?.packages ?? []).map((p) => [p.source, p]),
  );

  return (
    <div className="fixed top-12 right-3 w-[400px] max-h-[82vh] rounded-2xl border border-sky-400/35 bg-[#0A0F1B]/95 backdrop-blur-2xl shadow-2xl z-40 flex flex-col overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
        <div>
          <div className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-sky-400" />
            <span>Pi &amp; Plugin Update Center</span>
          </div>
          <div className="text-[11px] font-mono-code text-slate-400 mt-0.5">
            Delegates directly to native `pi update` — zero config mutation
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={checking}
            onClick={() => void checkOutdated(true)}
            className="p-1.5 rounded-md hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer disabled:opacity-40"
            title="Check for updates now"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => setUpdatePopoverOpen(false)}
            className="p-1.5 rounded-md hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer"
            aria-label="Close Update Center"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto qp-scroll p-3.5 space-y-3">
        {/* Pi Core Version Row */}
        <div className="rounded-xl border border-white/8 bg-white/4 p-2.5 flex items-center justify-between font-mono-code text-xs">
          <span className="text-slate-200">Pi Core CLI</span>
          {outdated?.piOutdated ? (
            <span className="text-amber-300">
              {outdated.piInstalledVersion} → {outdated.piLatestVersion}
            </span>
          ) : (
            <span className="text-emerald-400 inline-flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {piStatus?.version ?? "installed"}
            </span>
          )}
        </div>

        {/* One-Click Update Action Grid */}
        <div className="grid grid-cols-2 gap-1.5 text-xs">
          <button
            type="button"
            disabled={running}
            onClick={() => void runUpdate({ kind: "self_core" }, false)}
            className="py-1.5 px-2.5 rounded-lg border border-white/12 bg-white/5 hover:bg-white/10 text-slate-200 cursor-pointer disabled:opacity-40 transition"
          >
            Update Pi Core
          </button>
          <button
            type="button"
            disabled={running}
            onClick={() => void runUpdate({ kind: "extensions" }, false)}
            className="py-1.5 px-2.5 rounded-lg border border-white/12 bg-white/5 hover:bg-white/10 text-slate-200 cursor-pointer disabled:opacity-40 transition"
          >
            Update All Plugins
          </button>
          <button
            type="button"
            disabled={running}
            onClick={() => void runUpdate({ kind: "all" }, false)}
            className="col-span-2 py-2 px-3 rounded-lg font-medium bg-sky-400 text-slate-950 hover:bg-sky-300 cursor-pointer disabled:opacity-40 inline-flex items-center justify-center gap-1.5 transition"
          >
            {running ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Zap className="w-3.5 h-3.5" />
            )}
            <span>Update All (Pi + Plugins)</span>
          </button>
          <button
            type="button"
            disabled={running}
            onClick={() => void runUpdate({ kind: "models" }, false)}
            className="col-span-2 py-1 px-2 rounded-lg text-[11px] font-mono-code border border-white/10 text-slate-400 hover:text-slate-100 hover:bg-white/6 cursor-pointer disabled:opacity-40 transition"
          >
            Refresh Models Catalog (--models)
          </button>
        </div>

        {/* Active Streaming Safety Warning */}
        {blockedWarning && (
          <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 space-y-2 text-xs">
            <div className="flex items-start gap-2 text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {blockedWarning.streamingThreadIds.length}{" "}
                {blockedWarning.streamingThreadIds.length === 1
                  ? "active thread is"
                  : "active threads are"}{" "}
                still streaming. Running an update now will recycle idle workers
                immediately and apply to busy threads on restart.
              </span>
            </div>
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={clearBlockedWarning}
                className="px-2.5 py-1 rounded-md text-slate-300 hover:bg-white/10 cursor-pointer"
              >
                Wait for Active Runs
              </button>
              <button
                type="button"
                onClick={() => void runUpdate(blockedWarning.target, true)}
                className="px-2.5 py-1 rounded-md bg-amber-400 text-slate-950 font-medium hover:bg-amber-300 cursor-pointer"
              >
                Update Now
              </button>
            </div>
          </div>
        )}

        {/* Installed Packages List */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-mono-code uppercase tracking-wider text-slate-400">
            Installed Packages ({packages.length})
          </div>
          <div className="space-y-1 max-h-44 overflow-y-auto qp-scroll">
            {packages.map((pkg) => {
              const info = outdatedMap.get(pkg.source);
              return (
                <div
                  key={`${pkg.scope}-${pkg.source}`}
                  className="px-2.5 py-1.5 rounded-lg bg-white/4 border border-white/6 flex items-center justify-between gap-2 font-mono-code text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="text-slate-200 truncate">{pkg.name}</div>
                    <div className="text-[10px] text-slate-500">
                      {info?.outdated ? (
                        <span className="text-amber-300">
                          {info.installedVersion} → {info.latestVersion}
                        </span>
                      ) : (
                        <span>{pkg.installedVersion ?? pkg.scope}</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={running}
                      onClick={() =>
                        void runUpdate(
                          { kind: "single_package", source: pkg.source },
                          false,
                          pkg.scope === "project" ? activeCwd : null,
                        )
                      }
                      className="px-1.5 py-0.5 rounded bg-white/6 hover:bg-white/14 text-sky-300 cursor-pointer disabled:opacity-40"
                      title={`Update ${pkg.source}`}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={running}
                      onClick={() =>
                        void removePackage(
                          pkg.source,
                          pkg.scope === "project",
                          activeCwd,
                        )
                      }
                      className="p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer disabled:opacity-40"
                      title={`Remove ${pkg.source}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Quick Install Input */}
          <div className="flex items-center gap-1.5 pt-1">
            <input
              type="text"
              value={newPkgSource}
              onChange={(e) => setNewPkgSource(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleInstall();
              }}
              placeholder="npm:pi-... or git:github.com/..."
              className="flex-1 rounded-lg border border-white/12 bg-black/40 px-2.5 py-1 text-xs font-mono-code text-slate-100 focus:outline-none focus:border-sky-400/50"
            />
            <button
              type="button"
              disabled={running || !newPkgSource.trim()}
              onClick={() => void handleInstall()}
              className="px-2.5 py-1 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/18 text-slate-100 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Install</span>
            </button>
          </div>
        </div>

        {/* Failure Error Banner + Copy Error (Spec 6.3) */}
        {lastResult?.status === "failed" && lastResult.error && (
          <div className="rounded-xl border border-rose-400/40 bg-rose-500/10 p-3 space-y-2 text-xs">
            <div className="text-rose-200 font-mono-code break-words">
              {lastResult.error}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() =>
                  void navigator.clipboard?.writeText(
                    [lastResult.error, ...logs.map((l) => l.line)].join("\n"),
                  )
                }
                className="px-2.5 py-1 rounded-md border border-rose-400/35 bg-rose-500/15 hover:bg-rose-500/25 text-rose-100 cursor-pointer"
              >
                Copy Error
              </button>
            </div>
          </div>
        )}

        {/* Live Streamed Output Console */}
        {logs.length > 0 && (
          <div className="rounded-xl border border-white/10 bg-black/55 p-2.5 font-mono-code text-[11px] max-h-36 overflow-y-auto qp-scroll space-y-0.5 select-text">
            {logs.map((l, idx) => (
              <div
                key={idx}
                className={
                  l.stream === "stderr"
                    ? "text-amber-300"
                    : l.stream === "system"
                      ? "text-sky-300"
                      : "text-slate-300"
                }
              >
                {l.line}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
