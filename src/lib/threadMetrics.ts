import type { ThreadRecord } from "../stores/threadStore";
import type { AssistantMessage, PiModel, Usage } from "../types/pi";

export interface ThreadMetrics {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheHitPercent: number | null;
  avgTokensPerSec: number | null;
  contextPercent: number | null;
  contextUsedTokens: number | null;
  contextWindow: number | null;
  userTurns: number;
  assistantSteps: number;
}

export function formatCompactTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${m >= 100 ? Math.round(m) : m.toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (n >= 1_000) {
    const k = n / 1_000;
    return `${k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, "")}K`;
  }
  return String(Math.round(n));
}

export function formatTokensPerSec(tps: number | null): string {
  if (tps == null || !Number.isFinite(tps) || tps <= 0) return "— tok/s";
  if (tps < 10) return `${tps.toFixed(1)} tok/s`;
  return `${Math.round(tps)} tok/s`;
}

function usageTotal(u: Usage): number {
  if (typeof u.totalTokens === "number" && u.totalTokens > 0) {
    return u.totalTokens;
  }
  return (
    (u.input || 0) +
    (u.output || 0) +
    (u.cacheRead || 0) +
    (u.cacheWrite || 0)
  );
}

function resolveContextWindow(
  thread: ThreadRecord,
  lastAssistant: AssistantMessage | null,
  fallbackModels: PiModel[],
): number | null {
  if (
    typeof thread.stats?.contextUsage?.contextWindow === "number" &&
    thread.stats.contextUsage.contextWindow > 0
  ) {
    return thread.stats.contextUsage.contextWindow;
  }

  const allModels: PiModel[] = [
    ...(thread.model ? [thread.model] : []),
    ...thread.availableModels,
    ...fallbackModels,
  ];

  if (lastAssistant?.model) {
    const exact = allModels.find(
      (m) =>
        m.id === lastAssistant.model &&
        (!lastAssistant.provider || m.provider === lastAssistant.provider) &&
        typeof m.contextWindow === "number" &&
        m.contextWindow > 0,
    );
    if (exact?.contextWindow) return exact.contextWindow;

    const byId = allModels.find(
      (m) =>
        m.id === lastAssistant.model &&
        typeof m.contextWindow === "number" &&
        m.contextWindow > 0,
    );
    if (byId?.contextWindow) return byId.contextWindow;
  }

  if (
    typeof thread.model?.contextWindow === "number" &&
    thread.model.contextWindow > 0
  ) {
    return thread.model.contextWindow;
  }
  return null;
}

export function deriveThreadMetrics(
  thread: ThreadRecord,
  fallbackModels: PiModel[] = [],
): ThreadMetrics {
  let sumInput = 0;
  let sumOutput = 0;
  let sumCacheRead = 0;
  let sumCacheWrite = 0;
  let sumTotal = 0;
  let sumTimedOutput = 0;
  let sumDurationMs = 0;
  let userTurns = 0;
  let assistantSteps = 0;
  let lastAssistantWithUsage: AssistantMessage | null = null;

  for (const msg of thread.stream.messages) {
    if (msg.role === "user") {
      userTurns += 1;
    } else if (msg.role === "assistant") {
      assistantSteps += 1;
      const am = msg as AssistantMessage;
      const u = am.usage;
      if (u) {
        const inp = Number.isFinite(u.input) ? Math.max(0, u.input) : 0;
        const out = Number.isFinite(u.output) ? Math.max(0, u.output) : 0;
        const cr = Number.isFinite(u.cacheRead) ? Math.max(0, u.cacheRead) : 0;
        const cw = Number.isFinite(u.cacheWrite)
          ? Math.max(0, u.cacheWrite)
          : 0;
        const tot = Math.max(0, usageTotal(u));
        sumInput += inp;
        sumOutput += out;
        sumCacheRead += cr;
        sumCacheWrite += cw;
        sumTotal += tot;
        if (tot > 0) {
          lastAssistantWithUsage = am;
        }
        if (
          out > 0 &&
          typeof am.durationMs === "number" &&
          Number.isFinite(am.durationMs) &&
          am.durationMs > 0
        ) {
          sumTimedOutput += out;
          sumDurationMs += am.durationMs;
        }
      }
    }
  }

  // Include in-flight streaming message usage if available
  const liveMsg = thread.stream.streamingMessage;
  if (liveMsg?.usage) {
    const u = liveMsg.usage;
    const inp = Number.isFinite(u.input) ? Math.max(0, u.input) : 0;
    const out = Number.isFinite(u.output) ? Math.max(0, u.output) : 0;
    const cr = Number.isFinite(u.cacheRead) ? Math.max(0, u.cacheRead) : 0;
    const cw = Number.isFinite(u.cacheWrite) ? Math.max(0, u.cacheWrite) : 0;
    const tot = Math.max(0, usageTotal(u));
    sumInput += inp;
    sumOutput += out;
    sumCacheRead += cr;
    sumCacheWrite += cw;
    sumTotal += tot;
    if (tot > 0) {
      lastAssistantWithUsage = liveMsg;
    }
  }

  const statsTokens = thread.stats?.tokens;
  const statsTotal =
    statsTokens && Number.isFinite(statsTokens.total)
      ? Math.max(0, statsTokens.total)
      : 0;
  const useStatsTokens = statsTokens != null && statsTotal >= sumTotal && statsTotal > 0;

  const totalTokens = Math.max(sumTotal, statsTotal);
  const inputTokens = useStatsTokens ? Math.max(0, statsTokens.input || 0) : sumInput;
  const outputTokens = useStatsTokens ? Math.max(0, statsTokens.output || 0) : sumOutput;
  const cacheReadTokens = useStatsTokens
    ? Math.max(0, statsTokens.cacheRead || 0)
    : sumCacheRead;
  const cacheWriteTokens = useStatsTokens
    ? Math.max(0, statsTokens.cacheWrite || 0)
    : sumCacheWrite;

  const promptDenom = inputTokens + cacheReadTokens + cacheWriteTokens;
  const cacheHitPercent =
    promptDenom > 0
      ? Math.min(100, Math.round((cacheReadTokens / promptDenom) * 100))
      : null;

  const rawTps =
    sumDurationMs > 0 && sumTimedOutput > 0
      ? sumTimedOutput / (sumDurationMs / 1000)
      : null;
  const avgTokensPerSec =
    rawTps != null && Number.isFinite(rawTps) && rawTps > 0
      ? rawTps >= 10
        ? Math.round(rawTps)
        : Math.round(rawTps * 10) / 10
      : null;

  const contextWindow = resolveContextWindow(
    thread,
    lastAssistantWithUsage,
    fallbackModels,
  );
  let contextUsedTokens: number | null =
    thread.stats?.contextUsage?.tokens != null &&
    Number.isFinite(thread.stats.contextUsage.tokens)
      ? Math.max(0, thread.stats.contextUsage.tokens)
      : null;
  let contextPercent: number | null =
    thread.stats?.contextUsage?.percent != null &&
    Number.isFinite(thread.stats.contextUsage.percent)
      ? Math.min(100, Math.max(0, Math.round(thread.stats.contextUsage.percent)))
      : null;

  if (contextPercent == null && lastAssistantWithUsage?.usage && contextWindow) {
    const u = lastAssistantWithUsage.usage;
    const latestCtx =
      Math.max(0, u.input || 0) +
      Math.max(0, u.cacheRead || 0) +
      Math.max(0, u.cacheWrite || 0) +
      Math.max(0, u.output || 0);
    if (latestCtx > 0) {
      contextUsedTokens = latestCtx;
      contextPercent = Math.min(
        100,
        Math.max(0, Math.round((latestCtx / contextWindow) * 100)),
      );
    }
  }

  return {
    totalTokens,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    cacheHitPercent,
    avgTokensPerSec,
    contextPercent,
    contextUsedTokens,
    contextWindow,
    userTurns,
    assistantSteps,
  };
}
