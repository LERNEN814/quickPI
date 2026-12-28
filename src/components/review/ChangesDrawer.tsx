import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  FolderOpen,
  GitBranch,
  RefreshCw,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { ipc } from "../../lib/ipc";
import type { GitChangesSummary } from "../../types/quickpi";

interface ChangesDrawerProps {
  cwd: string;
  changes: GitChangesSummary | null;
  embedded?: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onAskAiCommitMerge: () => void;
  onOpenTerminal: () => void;
  onRemoveWorktree: (force: boolean, deleteBranch: boolean) => Promise<void> | void;
}

export function ChangesDrawer({
  cwd,
  changes,
  embedded = false,
  onClose,
  onRefresh,
  onAskAiCommitMerge,
  onOpenTerminal,
  onRemoveWorktree,
}: ChangesDrawerProps) {
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [diffText, setDiffText] = useState<string>("");
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [deleteBranch, setDeleteBranch] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedFile) {
      setDiffText("");
      return;
    }
    let cancelled = false;
    setLoadingDiff(true);
    void ipc
      .gitGetDiff(cwd, selectedFile)
      .then((txt) => {
        if (!cancelled) {
          setDiffText(txt);
          setLoadingDiff(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDiffText("(unable to load diff)");
          setLoadingDiff(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [cwd, selectedFile]);

  const files = changes?.files ?? [];

  return (
    <aside
      className={
        embedded
          ? "flex-1 flex flex-col min-h-0"
          : "w-80 shrink-0 border-l border-white/10 bg-[#080C16]/88 backdrop-blur-xl flex flex-col min-h-0 z-10"
      }
    >
      {/* Header */}
      <div className="px-3 py-2.5 border-b border-white/8 flex items-center justify-between">
        <div className="min-w-0">
          <div className="text-xs font-semibold font-mono-code text-slate-100 flex items-center gap-1.5">
            <span>Changes</span>
            <span className="text-slate-400">({files.length})</span>
          </div>
          {changes?.isWorktree && changes.baseRef && (
            <div className="text-[10px] font-mono-code text-emerald-300/80 flex items-center gap-1 mt-0.5 truncate">
              <GitBranch className="w-3 h-3 shrink-0" />
              <span className="truncate">
                vs {changes.baseRef} ({changes.baseSha?.slice(0, 7)})
              </span>
            </div>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onRefresh}
            className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer"
            title="Refresh Changes"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer"
            aria-label="Close Changes Drawer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* File List + Inline Read-Only Unified Diff */}
      <div className="flex-1 overflow-y-auto qp-scroll p-2.5 space-y-2 min-h-0">
        {!changes?.isGitRepo ? (
          <p className="text-xs text-slate-400 px-1 py-4">
            Current directory is not a Git repository.
          </p>
        ) : files.length === 0 ? (
          <p className="text-xs text-slate-400 px-1 py-4 font-mono-code">
            Working tree clean.
          </p>
        ) : (
          files.map((f) => {
            const active = selectedFile === f.path;
            return (
              <div
                key={f.path}
                className={`rounded-lg border overflow-hidden transition ${
                  active
                    ? "border-sky-400/40 bg-sky-500/8"
                    : "border-white/8 bg-white/3"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedFile(active ? null : f.path)}
                  className="w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 font-mono-code text-[11px] hover:bg-white/5 cursor-pointer"
                >
                  <span className="truncate text-slate-200" title={f.path}>
                    {f.path}
                  </span>
                  <span className="shrink-0 flex items-center gap-1.5 text-[10px]">
                    <span className="text-emerald-400">+{f.additions}</span>
                    <span className="text-rose-400">-{f.deletions}</span>
                  </span>
                </button>

                {active && (
                  <div className="border-t border-white/8 bg-black/45 p-2 max-h-60 overflow-auto qp-scroll font-mono-code text-[10px] leading-relaxed select-text">
                    {loadingDiff ? (
                      <div className="text-slate-500">Loading diff...</div>
                    ) : diffText ? (
                      diffText.split("\n").map((line, i) => (
                        <div
                          key={i}
                          className={
                            line.startsWith("+") && !line.startsWith("+++")
                              ? "text-emerald-300 bg-emerald-500/10"
                              : line.startsWith("-") && !line.startsWith("---")
                                ? "text-rose-300 bg-rose-500/10"
                                : line.startsWith("@@")
                                  ? "text-sky-300"
                                  : "text-slate-400"
                          }
                        >
                          {line || " "}
                        </div>
                      ))
                    ) : (
                      <div className="text-slate-500">(binary or empty diff)</div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* ADE-Native Lightweight Footer Actions (No heavy Git write UI!) */}
      <div className="p-2.5 border-t border-white/8 space-y-1.5">
        <button
          type="button"
          onClick={onAskAiCommitMerge}
          className="w-full py-1.5 px-2.5 rounded-lg text-xs font-medium bg-sky-500/18 border border-sky-400/35 text-sky-100 hover:bg-sky-500/28 inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
        >
          <Sparkles className="w-3.5 h-3.5 text-sky-300" />
          <span>Ask AI to Commit / Merge</span>
        </button>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onOpenTerminal}
            className="py-1.5 px-2 rounded-lg text-[11px] font-mono-code border border-white/10 bg-white/5 hover:bg-white/10 text-slate-200 inline-flex items-center justify-center gap-1 cursor-pointer transition"
          >
            <Terminal className="w-3 h-3" />
            <span>Open in Terminal</span>
          </button>
          <button
            type="button"
            onClick={() => void revealItemInDir(cwd).catch(() => {})}
            className="py-1.5 px-2 rounded-lg text-[11px] font-mono-code border border-white/10 bg-white/5 hover:bg-white/10 text-slate-200 inline-flex items-center justify-center gap-1 cursor-pointer transition"
          >
            <FolderOpen className="w-3 h-3" />
            <span>Reveal Folder</span>
          </button>
        </div>

        {changes?.isWorktree && (
          <div className="pt-1 border-t border-white/6">
            {!confirmRemove ? (
              <button
                type="button"
                onClick={() => setConfirmRemove(true)}
                className="w-full py-1 px-2 rounded-lg text-[11px] font-mono-code text-rose-300/85 hover:text-rose-200 hover:bg-rose-500/10 inline-flex items-center justify-center gap-1 cursor-pointer transition"
              >
                <Trash2 className="w-3 h-3" />
                <span>Remove Worktree</span>
              </button>
            ) : (
              <div className="rounded-lg border border-rose-400/30 bg-rose-500/10 p-2 space-y-2 text-[11px]">
                <div className="text-rose-200">
                  {changes.dirtyWorkingTree
                    ? "Worktree has uncommitted changes. Force remove?"
                    : "Remove this isolated worktree directory?"}
                </div>
                <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={deleteBranch}
                    onChange={(e) => setDeleteBranch(e.target.checked)}
                    className="accent-rose-400"
                  />
                  <span>Also delete branch ({changes.branch})</span>
                </label>
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmRemove(false)}
                    className="px-2 py-0.5 rounded text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRemoveError(null);
                      void Promise.resolve(
                        onRemoveWorktree(!!changes.dirtyWorkingTree, deleteBranch),
                      )
                        .then(() => setConfirmRemove(false))
                        .catch((err) => setRemoveError(String(err)));
                    }}
                    className="px-2 py-0.5 rounded bg-rose-500 text-white hover:bg-rose-400 cursor-pointer"
                  >
                    Confirm Remove
                  </button>
                </div>
                {removeError && (
                  <div className="text-[10px] font-mono-code text-rose-300 break-words">
                    {removeError}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
