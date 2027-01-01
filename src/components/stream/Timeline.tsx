import { AlertTriangle, ArrowDown, GitFork, RefreshCw } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { warmCodeHighlighter } from "../../lib/codeHighlighter";
import {
  deriveAgentVisualState,
  type ToolRunRecord,
} from "../../lib/streamReconstructor";
import { useThreadStore, type ThreadRecord } from "../../stores/threadStore";
import {
  isKnownMessageRole,
  type AgentMessage,
  type AssistantMessage,
  type BashExecutionMessage,
  type BranchSummaryMessage,
  type CompactionSummaryMessage,
  type CustomMessage,
  type ExtensionUiResponse,
  type TextContent,
  type ThinkingContent,
  type ToolCall,
  type UserMessage,
} from "../../types/pi";
import { BashMessageCard } from "./BashMessageCard";
import { ExtensionUiCard } from "./ExtensionUiCard";
import { MarkdownBlock } from "./MarkdownBlock";
import { ThinkingBlock } from "./ThinkingBlock";
import { ToolChainGroup } from "./ToolChainGroup";

interface TimelineProps {
  thread: ThreadRecord;
  onRespondExtUi: (response: ExtensionUiResponse) => void;
  onForkToParent: () => void;
  onReconnect: () => void;
}

function renderUserText(msg: UserMessage): string {
  if (typeof msg.content === "string") return msg.content;
  return msg.content
    .filter((b): b is TextContent => b.type === "text")
    .map((b) => b.text)
    .join("\n");
}

function messagePlainText(msg: AgentMessage): string {
  if (msg.role === "user") return renderUserText(msg as UserMessage);
  if (msg.role === "assistant") {
    const blocks = Array.isArray((msg as AssistantMessage).content)
      ? (msg as AssistantMessage).content
      : [];
    return blocks
      .filter((b): b is TextContent => b.type === "text")
      .map((b) => b.text)
      .join("\n");
  }
  return "";
}

function renderAssistantContent(
  msg: AssistantMessage,
  toolRuns: Record<string, ToolRunRecord>,
  streaming: boolean,
) {
  const blocks = Array.isArray(msg.content) ? msg.content : [];
  const elements: React.ReactNode[] = [];
  let pendingTools: ToolRunRecord[] = [];

  const flushTools = (keySuffix: number) => {
    if (pendingTools.length > 0) {
      elements.push(
        <ToolChainGroup key={`tools-${keySuffix}`} runs={pendingTools} />,
      );
      pendingTools = [];
    }
  };

  blocks.forEach((b, idx) => {
    if (b.type === "toolCall") {
      const tc = b as ToolCall;
      const existing = toolRuns[tc.id];
      const run: ToolRunRecord = existing
        ? { ...existing, args: existing.args ?? tc.arguments }
        : {
            toolCallId: tc.id,
            toolName: tc.name,
            args: tc.arguments,
            status: streaming ? ("running" as const) : ("done" as const),
          };
      pendingTools.push(run);
    } else if (b.type === "thinking") {
      flushTools(idx);
      const th = b as ThinkingContent;
      elements.push(
        <ThinkingBlock
          key={`think-${idx}`}
          thinking={th.thinking}
          thinkingLevel={msg.thinkingLevel}
          streaming={streaming}
        />,
      );
    } else if (b.type === "text") {
      flushTools(idx);
      const tx = b as TextContent;
      if (tx.text.trim().length > 0) {
        elements.push(
          <MarkdownBlock
            key={`text-${idx}`}
            text={tx.text}
            streaming={streaming && idx === blocks.length - 1}
          />,
        );
      }
    }
  });
  flushTools(blocks.length);
  return elements;
}

// Roam performance rule: committed message rows are memoized so streaming tokens never re-render past rows
const CommittedTimelineRow = memo(function CommittedTimelineRow({
  msg,
  toolRuns,
  highlighted,
}: {
  msg: AgentMessage;
  toolRuns: Record<string, ToolRunRecord>;
  highlighted: boolean;
}) {
  const highlightCls = highlighted
    ? "ring-2 ring-sky-400/75 rounded-2xl transition-all"
    : "";

  if (msg.role === "user") {
    return (
      <div
        data-search-hit={highlighted ? "true" : undefined}
        className={`max-w-2xl ml-auto rounded-2xl px-4 py-2.5 text-[13px] leading-relaxed border border-sky-400/25 bg-sky-500/12 text-slate-100 whitespace-pre-wrap select-text ${highlightCls}`}
      >
        {renderUserText(msg as UserMessage)}
      </div>
    );
  }
  if (msg.role === "assistant") {
    const am = msg as AssistantMessage;
    return (
      <div
        data-search-hit={highlighted ? "true" : undefined}
        className={`space-y-2.5 ${highlighted ? "p-2 bg-sky-500/6 " + highlightCls : ""}`}
      >
        {renderAssistantContent(am, toolRuns, false)}
        {am.stopReason === "error" && am.errorMessage && (
          <div className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {am.errorMessage}
          </div>
        )}
      </div>
    );
  }
  if (msg.role === "bashExecution") {
    return <BashMessageCard message={msg as BashExecutionMessage} />;
  }
  if (msg.role === "compactionSummary") {
    const cm = msg as CompactionSummaryMessage;
    return (
      <div className="rounded-xl border border-indigo-400/25 bg-indigo-500/8 px-3.5 py-2 text-xs text-indigo-200">
        <div className="font-mono-code text-[10px] uppercase tracking-wider opacity-75 mb-1">
          Context Compacted (from {cm.tokensBefore} tokens)
        </div>
        <p className="whitespace-pre-wrap">{cm.summary}</p>
      </div>
    );
  }
  if (msg.role === "branchSummary") {
    const bm = msg as BranchSummaryMessage;
    return (
      <div className="rounded-xl border border-sky-400/25 bg-sky-500/8 px-3.5 py-2 text-xs text-sky-200">
        <div className="font-mono-code text-[10px] uppercase tracking-wider opacity-75 mb-1">
          Branch Summary
        </div>
        <p className="whitespace-pre-wrap">{bm.summary}</p>
      </div>
    );
  }
  if (msg.role === "custom") {
    const c = msg as CustomMessage;
    if (!c.display) return null;
    return (
      <div className="rounded-xl border border-white/10 bg-white/4 px-3.5 py-2 text-xs text-slate-300">
        <div className="font-mono-code text-[10px] text-slate-400 mb-1">
          {c.customType}
        </div>
        <pre className="whitespace-pre-wrap m-0 font-mono-code text-[11px]">
          {typeof c.content === "string"
            ? c.content
            : JSON.stringify(c.content, null, 2)}
        </pre>
      </div>
    );
  }
  if (!isKnownMessageRole(msg.role)) {
    return (
      <details className="rounded-xl border border-white/10 bg-white/4 px-3 py-2 text-xs font-mono-code text-slate-300">
        <summary className="cursor-pointer text-slate-400">
          Custom extension message ({msg.role})
        </summary>
        <pre className="mt-2 text-[11px] overflow-x-auto m-0">
          {JSON.stringify(msg, null, 2)}
        </pre>
      </details>
    );
  }
  return null;
});

export function Timeline({
  thread,
  onRespondExtUi,
  onForkToParent,
  onReconnect,
}: TimelineProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const pinnedToBottomRef = useRef(true);
  const [showJumpLatest, setShowJumpLatest] = useState(false);

  const searchHighlightQuery = useThreadStore((s) => s.searchHighlightQuery);
  const setSearchHighlightQuery = useThreadStore(
    (s) => s.setSearchHighlightQuery,
  );

  const { stream } = thread;
  const visualState = deriveAgentVisualState(stream);

  // Warm Shiki highlighter once on idle (Roam useWarmCodeColors pattern)
  useEffect(() => {
    warmCodeHighlighter();
  }, []);

  const visibleMessages: AgentMessage[] = useMemo(
    () =>
      stream.messages.filter(
        (m) => m.role !== "system" && m.role !== "toolResult",
      ),
    [stream.messages],
  );

  // Compute streaming text length so auto-scroll tracks growing turns smoothly
  const streamingTextLen = useMemo(() => {
    const blocks = stream.streamingMessage?.content ?? [];
    return blocks.reduce((acc, b) => {
      if (b.type === "text") return acc + (b as TextContent).text.length;
      if (b.type === "thinking") return acc + (b as ThinkingContent).thinking.length;
      return acc;
    }, 0);
  }, [stream.streamingMessage]);

  // Reset scroll pin on thread switch
  useEffect(() => {
    pinnedToBottomRef.current = true;
    setShowJumpLatest(false);
  }, [thread.id]);

  // Scroll to highlighted search match when jumping from CommandPalette search
  useEffect(() => {
    if (!searchHighlightQuery) return;
    const el = scrollRef.current?.querySelector('[data-search-hit="true"]');
    if (el && typeof (el as HTMLElement).scrollIntoView === "function") {
      pinnedToBottomRef.current = false;
      (el as HTMLElement).scrollIntoView({ behavior: "smooth", block: "center" });
    }
    const timer = setTimeout(() => setSearchHighlightQuery(null), 5000);
    return () => clearTimeout(timer);
  }, [searchHighlightQuery, visibleMessages.length, setSearchHighlightQuery]);

  // Smart auto-scroll: follow new tokens only when user hasn't scrolled up to read history
  useEffect(() => {
    if (!pinnedToBottomRef.current || searchHighlightQuery) return;
    bottomRef.current?.scrollIntoView?.({
      behavior: stream.isStreaming ? "auto" : "smooth",
    });
  }, [
    stream.messages.length,
    streamingTextLen,
    stream.pendingDialogs.length,
    stream.isStreaming,
    searchHighlightQuery,
  ]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 96;
    pinnedToBottomRef.current = nearBottom;
    setShowJumpLatest(!nearBottom);
  };

  const jumpToLatest = () => {
    pinnedToBottomRef.current = true;
    setShowJumpLatest(false);
    bottomRef.current?.scrollIntoView?.({ behavior: "smooth" });
  };

  const statusEntries = Object.entries(stream.statusEntries);
  const qLower = searchHighlightQuery?.trim().toLowerCase() ?? "";
  const firstMatchIdx = useMemo(() => {
    if (!qLower) return -1;
    return visibleMessages.findIndex((m) =>
      messagePlainText(m).toLowerCase().includes(qLower),
    );
  }, [qLower, visibleMessages]);

  const stateBadge =
    visualState === "tool_running"
      ? { label: "TOOL RUNNING", cls: "bg-sky-500/18 text-sky-300" }
      : visualState === "thinking"
        ? { label: "THINKING", cls: "bg-indigo-500/18 text-indigo-300" }
        : visualState === "error"
          ? { label: "ATTENTION", cls: "bg-amber-500/18 text-amber-300" }
          : { label: "IDLE", cls: "bg-white/6 text-slate-400" };

  return (
    <div className="flex-1 flex flex-col min-h-0 relative">
      {/* Telemetry Strip */}
      <div className="px-4 py-1.5 border-b border-white/8 bg-[#080C16]/94 flex items-center justify-between gap-3 text-xs font-mono-code shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] ${stateBadge.cls}`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full bg-current ${visualState !== "idle" ? "qp-pulse-glow" : ""}`}
            />
            {stateBadge.label}
          </span>
          {stream.retryNotice && (
            <span className="text-[11px] text-amber-300 truncate">
              {stream.retryNotice}
            </span>
          )}
          {statusEntries.map(([k, v]) => (
            <span
              key={k}
              className="text-[11px] text-slate-300 px-2 py-0.5 rounded bg-white/5 truncate max-w-[200px]"
              title={`${k}: ${v}`}
            >
              {k}: {v}
            </span>
          ))}
        </div>

        <div className="flex items-center gap-3 text-[11px] text-slate-400 shrink-0">
          {thread.needsRestartAfterUpdate && (
            <button
              type="button"
              onClick={onReconnect}
              className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-200 hover:bg-amber-500/30 cursor-pointer"
            >
              Restart worker to apply update
            </button>
          )}
          {thread.stats?.contextUsage?.percent != null && (
            <span>CTX {Math.round(thread.stats.contextUsage.percent)}%</span>
          )}
          {thread.stats != null && (
            <span>${thread.stats.cost.toFixed(3)}</span>
          )}
        </div>
      </div>

      {/* Banners: Deleted Worktree / Missing Folder / Worker Exit */}
      <div className="px-5 pt-3 space-y-2 shrink-0">
        {thread.worktreeMissing && (
          <div className="max-w-3xl mx-auto rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {thread.parentRepoPath
                  ? "This session's worktree was removed. Viewing transcript read-only."
                  : "This session's working folder no longer exists on disk. Viewing transcript read-only."}
              </span>
            </div>
            {thread.parentRepoPath && (
              <button
                type="button"
                onClick={onForkToParent}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-400 text-slate-950 font-medium hover:bg-sky-300 cursor-pointer shrink-0"
              >
                <GitFork className="w-3.5 h-3.5" />
                Fork into Parent Repo
              </button>
            )}
          </div>
        )}

        {thread.workerExited && (
          <div className="max-w-3xl mx-auto rounded-xl border border-rose-400/35 bg-rose-500/10 px-3.5 py-2.5 space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-rose-200 font-medium">
                Pi process exited unexpectedly (code{" "}
                {thread.workerExited.exitCode ?? "unknown"}).
              </span>
              <button
                type="button"
                onClick={onReconnect}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-slate-100 cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reconnect Session
              </button>
            </div>
            {thread.workerExited.stderrTail.length > 0 && (
              <pre className="text-[11px] font-mono-code text-rose-200/80 bg-black/40 rounded p-2 max-h-28 overflow-y-auto qp-scroll m-0">
                {thread.workerExited.stderrTail.join("\n")}
              </pre>
            )}
          </div>
        )}
      </div>

      {/* Main Message Timeline */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto qp-scroll px-5 py-4 space-y-4"
      >
        <div className="max-w-3xl mx-auto space-y-4">
          {visibleMessages.length === 0 && !stream.streamingMessage && (
            <div className="py-16 text-center space-y-2">
              <p className="font-mono-code text-xs uppercase tracking-widest text-sky-300/75">
                quickPI · Ready
              </p>
              <p className="text-sm text-slate-300">
                Direct your Pi agent below. Use{" "}
                <span className="font-mono-code text-sky-300">@file</span>,{" "}
                <span className="font-mono-code text-sky-300">/skill</span>, or{" "}
                <span className="font-mono-code text-sky-300">!shell</span>.
              </p>
            </div>
          )}

          {visibleMessages.map((msg, i) => (
            <CommittedTimelineRow
              key={i}
              msg={msg}
              toolRuns={stream.toolRuns}
              highlighted={i === firstMatchIdx}
            />
          ))}

          {/* Live Streaming Assistant Turn */}
          {stream.streamingMessage && (
            <div className="space-y-2.5">
              {renderAssistantContent(
                stream.streamingMessage,
                stream.toolRuns,
                true,
              )}
            </div>
          )}

          {/* Live Direct Bash Output */}
          {stream.liveBashOutput && (
            <pre className="rounded-xl border border-emerald-400/25 bg-black/50 p-3 font-mono-code text-xs text-emerald-200 overflow-x-auto max-h-48 qp-scroll">
              {stream.liveBashOutput}
            </pre>
          )}

          {/* Inline Blocking Extension UI Dialogs */}
          {stream.pendingDialogs.map((req) => (
            <ExtensionUiCard
              key={req.id}
              request={req}
              onRespond={onRespondExtUi}
            />
          ))}

          {/* Non-blocking Toasts */}
          {stream.toasts.length > 0 && (
            <div className="space-y-1">
              {stream.toasts.slice(-3).map((t) => (
                <div
                  key={t.id}
                  className={`rounded-lg px-3 py-1.5 text-xs font-mono-code border ${
                    t.notifyType === "error"
                      ? "border-rose-400/35 bg-rose-500/12 text-rose-200"
                      : t.notifyType === "warning"
                        ? "border-amber-400/35 bg-amber-500/12 text-amber-200"
                        : "border-sky-400/25 bg-sky-500/10 text-sky-200"
                  }`}
                >
                  {t.message}
                </div>
              ))}
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Floating Jump-to-Latest Button when scrolled up */}
      {showJumpLatest && (
        <button
          type="button"
          onClick={jumpToLatest}
          className="absolute bottom-3 right-5 px-2.5 py-1 rounded-full border border-sky-400/35 bg-[#0A0F1B]/95 text-sky-200 text-[11px] font-mono-code shadow-xl hover:bg-sky-500/20 inline-flex items-center gap-1 cursor-pointer transition"
        >
          <ArrowDown className="w-3 h-3" />
          <span>Latest</span>
        </button>
      )}
    </div>
  );
}
