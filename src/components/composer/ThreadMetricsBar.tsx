import { Database, Gauge } from "lucide-react";
import {
  formatCompactTokens,
  formatTokensPerSec,
  type ThreadMetrics,
} from "../../lib/threadMetrics";

interface ThreadMetricsBarProps {
  metrics: ThreadMetrics;
}

const RING_RADIUS = 5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function ThreadMetricsBar({ metrics }: ThreadMetricsBarProps) {
  const pct = metrics.contextPercent;
  const clampedPct = pct == null ? 0 : Math.min(100, Math.max(0, pct));
  const dashOffset = RING_CIRCUMFERENCE * (1 - clampedPct / 100);

  const ringStrokeClass =
    pct == null
      ? "stroke-slate-600"
      : pct >= 90
        ? "stroke-rose-400"
        : pct >= 75
          ? "stroke-amber-400"
          : "stroke-sky-400";

  const speedTitle =
    metrics.assistantSteps > 0
      ? `Average output speed across ${metrics.userTurns} turn${metrics.userTurns === 1 ? "" : "s"} · ${metrics.assistantSteps} step${metrics.assistantSteps === 1 ? "" : "s"}`
      : "Average output generation speed";

  const tokenTitle = [
    `Total: ${metrics.totalTokens.toLocaleString()} tok`,
    `Input: ${metrics.inputTokens.toLocaleString()}`,
    `Output: ${metrics.outputTokens.toLocaleString()}`,
    `Cache read: ${metrics.cacheReadTokens.toLocaleString()}`,
    metrics.cacheWriteTokens > 0
      ? `Cache write: ${metrics.cacheWriteTokens.toLocaleString()}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const ctxTitle =
    metrics.contextUsedTokens != null && metrics.contextWindow != null
      ? `Context window: ${formatCompactTokens(metrics.contextUsedTokens)} / ${formatCompactTokens(metrics.contextWindow)} tok (${pct ?? 0}%)`
      : pct != null
        ? `Context window usage: ${pct}%`
        : "Context window usage unavailable";

  return (
    <div
      data-testid="thread-metrics-bar"
      className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 pt-0.5 text-[11px] font-mono-code text-slate-400 select-none"
    >
      <span
        className="inline-flex items-center gap-1.5"
        title={speedTitle}
      >
        <Gauge className="w-3 h-3 text-slate-500 shrink-0" />
        <span>{formatTokensPerSec(metrics.avgTokensPerSec)}</span>
      </span>

      <span
        className="inline-flex items-center gap-1.5"
        title={tokenTitle}
      >
        <Database className="w-3 h-3 text-slate-500 shrink-0" />
        <span>{formatCompactTokens(metrics.totalTokens)} tok</span>
        <span className="text-slate-600">·</span>
        <span>
          Cache {metrics.cacheHitPercent != null ? `${metrics.cacheHitPercent}%` : "—"}
        </span>
      </span>

      <span
        className="inline-flex items-center gap-1.5"
        title={ctxTitle}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 14 14"
          aria-hidden="true"
          className="-rotate-90 shrink-0"
        >
          <circle
            cx="7"
            cy="7"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="1.75"
            className="stroke-white/15"
          />
          {pct != null && (
            <circle
              cx="7"
              cy="7"
              r={RING_RADIUS}
              fill="none"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={dashOffset}
              className={ringStrokeClass}
            />
          )}
        </svg>
        <span
          className={
            pct != null && pct >= 90
              ? "text-rose-300"
              : pct != null && pct >= 75
                ? "text-amber-300"
                : undefined
          }
        >
          {pct != null ? `${pct}%` : "—"}
        </span>
      </span>
    </div>
  );
}
