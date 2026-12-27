import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import type { ToolRunRecord } from "../../lib/streamReconstructor";

interface ToolChainGroupProps {
  runs: ToolRunRecord[];
}

export function ToolChainGroup({ runs }: ToolChainGroupProps) {
  const [expanded, setExpanded] = useState(false);

  if (runs.length === 0) return null;

  const hasRunning = runs.some((r) => r.status === "running");
  const hasError = runs.some((r) => r.status === "error");
  const namesSummary = runs
    .map((r) => r.toolName)
    .slice(0, 5)
    .join(", ");
  const extraCount = runs.length > 5 ? ` +${runs.length - 5}` : "";

  return (
    <div className="rounded-xl border border-white/10 bg-[#0A101D]/75 backdrop-blur-md overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="w-full px-3 py-2 flex items-center justify-between text-xs font-mono-code text-slate-200 hover:bg-white/5 cursor-pointer transition"
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          {hasRunning ? (
            <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
          ) : hasError ? (
            <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          )}
          <span className="truncate">
            {runs.length} {runs.length === 1 ? "tool call" : "tool calls"} ·{" "}
            <span className="text-slate-400">
              {namesSummary}
              {extraCount}
            </span>
          </span>
        </span>
        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 shrink-0">
          {expanded ? "Hide" : "Details"}
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" />
          )}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-white/8 divide-y divide-white/6 bg-black/25">
          {runs.map((run) => (
            <div key={run.toolCallId} className="px-3 py-2 space-y-1.5 text-xs font-mono-code">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sky-200 font-medium">{run.toolName}</span>
                <span className="text-[11px] text-slate-400">
                  {run.status === "running"
                    ? "running..."
                    : run.durationMs != null
                      ? `${run.durationMs}ms`
                      : run.status}
                </span>
              </div>

              {run.args && Object.keys(run.args).length > 0 && (
                <pre className="text-[11px] text-slate-400 bg-black/35 rounded-md p-2 overflow-x-auto max-h-28 qp-scroll m-0 select-text">
                  {JSON.stringify(run.args, null, 2)}
                </pre>
              )}

              {(run.resultText || run.partialText) && (
                <pre
                  className={`text-[11px] rounded-md p-2 overflow-x-auto max-h-40 qp-scroll m-0 select-text ${
                    run.status === "error"
                      ? "bg-rose-950/40 text-rose-200"
                      : "bg-black/30 text-slate-300"
                  }`}
                >
                  {(run.resultText ?? run.partialText ?? "").slice(0, 2000)}
                </pre>
              )}

              {run.nestedCalls && run.nestedCalls.calls.length > 0 && (
                <div className="pl-3 border-l border-indigo-400/35 space-y-1 pt-1">
                  <div className="text-[10px] uppercase tracking-wider text-indigo-300/80">
                    Nested Calls ({run.nestedCalls.calls.length})
                  </div>
                  {run.nestedCalls.calls.map((nc) => (
                    <div
                      key={nc.id}
                      className="flex items-center justify-between text-[11px] text-slate-300"
                    >
                      <span>
                        {nc.status === "error" ? "✗" : "✓"} {nc.name}
                      </span>
                      <span className="text-slate-500">
                        {nc.durationMs != null ? `${nc.durationMs}ms` : nc.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
