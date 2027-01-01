import {
  isBlockingExtensionUiMethod,
  type AgentMessage,
  type AssistantMessage,
  type ExtensionUiRequest,
  type NestedToolCalls,
  type RpcSessionEvent,
  type SessionEntry,
  type TextContent,
  type ThinkingContent,
  type ThinkingLevel,
  type ToolCall,
  type Usage,
} from "../types/pi";
import type { AgentVisualState } from "../types/quickpi";

export interface ToolRunRecord {
  toolCallId: string;
  toolName: string;
  args?: Record<string, unknown>;
  status: "running" | "done" | "error";
  partialText?: string;
  resultText?: string;
  durationMs?: number;
  nestedCalls?: NestedToolCalls;
}

export interface ExtensionWidgetEntry {
  key: string;
  lines: string[];
  placement: "aboveEditor" | "belowEditor";
}

export interface ExtensionToast {
  id: string;
  message: string;
  notifyType: "info" | "warning" | "error";
  timestamp: number;
}

export interface BashStreamRecord {
  id: string;
  output: string;
}

export interface ThreadStreamState {
  messages: AgentMessage[];
  streamingMessage: AssistantMessage | null;
  isStreaming: boolean;
  isCompacting: boolean;
  retryNotice: string | null;
  lastError: string | null;
  steeringQueue: string[];
  followUpQueue: string[];
  toolRuns: Record<string, ToolRunRecord>;
  pendingDialogs: ExtensionUiRequest[];
  statusEntries: Record<string, string>;
  widgets: Record<string, ExtensionWidgetEntry>;
  toasts: ExtensionToast[];
  editorPrefill: { seq: number; text: string } | null;
  titleOverride: string | null;
  thinkingLevelOverride: ThinkingLevel | null;
  liveBashOutput: string;
  latestUsage: Usage | null;
  activeTurnStartMs?: number | null;
}

function extractTextFromResult(
  content?: Array<{ type: string; text?: string }>,
): string | undefined {
  if (!content || content.length === 0) return undefined;
  const parts = content
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text as string);
  return parts.length > 0 ? parts.join("\n") : undefined;
}

export function createInitialStreamState(
  entries: SessionEntry[] = [],
): ThreadStreamState {
  const messages: AgentMessage[] = [];
  const toolRuns: Record<string, ToolRunRecord> = {};

  for (const entry of entries) {
    if (entry.type === "message" && entry.message) {
      messages.push(entry.message);
      if (entry.message.role === "toolResult") {
        const tr = entry.message as {
          toolCallId?: string;
          toolName?: string;
          isError?: boolean;
          content?: Array<{ type: string; text?: string }>;
          nestedCalls?: NestedToolCalls;
        };
        if (tr.toolCallId) {
          toolRuns[tr.toolCallId] = {
            toolCallId: tr.toolCallId,
            toolName: tr.toolName ?? "tool",
            status: tr.isError ? "error" : "done",
            resultText: extractTextFromResult(tr.content),
            nestedCalls: tr.nestedCalls,
          };
        }
      }
    }
  }

  return {
    messages,
    streamingMessage: null,
    isStreaming: false,
    isCompacting: false,
    retryNotice: null,
    lastError: null,
    steeringQueue: [],
    followUpQueue: [],
    toolRuns,
    pendingDialogs: [],
    statusEntries: {},
    widgets: {},
    toasts: [],
    editorPrefill: null,
    titleOverride: null,
    thinkingLevelOverride: null,
    liveBashOutput: "",
    latestUsage: null,
    activeTurnStartMs: null,
  };
}

function ensureContentSlot(
  content: (TextContent | ThinkingContent | ToolCall)[],
  idx: number,
  fallback: TextContent | ThinkingContent | ToolCall,
): (TextContent | ThinkingContent | ToolCall)[] {
  const next = content.slice();
  while (next.length <= idx) {
    next.push({ type: "text", text: "" });
  }
  if (!next[idx] || next[idx].type !== fallback.type) {
    next[idx] = fallback;
  }
  return next;
}

export function applyRpcEvent(
  state: ThreadStreamState,
  event: RpcSessionEvent,
): ThreadStreamState {
  switch (event.type) {
    case "agent_start":
      return {
        ...state,
        isStreaming: true,
        lastError: null,
        retryNotice: null,
      };

    case "agent_end":
      // agent_end closes one low-level run; retries/compaction/queued work may follow until agent_settled.
      return {
        ...state,
        streamingMessage: null,
      };

    case "agent_settled":
      return {
        ...state,
        isStreaming: false,
        isCompacting: false,
        streamingMessage: null,
        retryNotice: null,
        pendingDialogs: [],
        activeTurnStartMs: null,
        latestUsage: null,
      };

    case "message_start": {
      const msg = event.message as AgentMessage;
      if (msg && msg.role === "assistant") {
        return {
          ...state,
          activeTurnStartMs: Date.now(),
          latestUsage: null,
          streamingMessage: {
            ...(msg as AssistantMessage),
            content: Array.isArray((msg as AssistantMessage).content)
              ? [...(msg as AssistantMessage).content]
              : [],
          },
        };
      }
      return state;
    }

    case "message_update": {
      const base: AssistantMessage = state.streamingMessage ?? {
        role: "assistant",
        content: [],
        stopReason: "pending",
        timestamp: Date.now(),
      };
      const ev = event.assistantMessageEvent as
        | {
            type: string;
            contentIndex?: number;
            delta?: string;
            content?: string;
            id?: string;
            toolName?: string;
            toolCall?: ToolCall;
            error?: string;
          }
        | undefined;
      if (!ev) return state;

      let content = base.content.slice();
      let lastError = state.lastError;

      if (ev.type === "text_start" && typeof ev.contentIndex === "number") {
        content = ensureContentSlot(content, ev.contentIndex, {
          type: "text",
          text: "",
        });
      } else if (
        ev.type === "text_delta" &&
        typeof ev.contentIndex === "number"
      ) {
        content = ensureContentSlot(content, ev.contentIndex, {
          type: "text",
          text: "",
        });
        const cur = content[ev.contentIndex] as TextContent;
        content[ev.contentIndex] = {
          ...cur,
          text: cur.text + (ev.delta ?? ""),
        };
      } else if (
        ev.type === "text_end" &&
        typeof ev.contentIndex === "number"
      ) {
        content = ensureContentSlot(content, ev.contentIndex, {
          type: "text",
          text: "",
        });
        content[ev.contentIndex] = { type: "text", text: ev.content ?? "" };
      } else if (
        ev.type === "thinking_start" &&
        typeof ev.contentIndex === "number"
      ) {
        content = ensureContentSlot(content, ev.contentIndex, {
          type: "thinking",
          thinking: "",
        });
      } else if (
        ev.type === "thinking_delta" &&
        typeof ev.contentIndex === "number"
      ) {
        content = ensureContentSlot(content, ev.contentIndex, {
          type: "thinking",
          thinking: "",
        });
        const cur = content[ev.contentIndex] as ThinkingContent;
        content[ev.contentIndex] = {
          ...cur,
          thinking: cur.thinking + (ev.delta ?? ""),
        };
      } else if (
        ev.type === "thinking_end" &&
        typeof ev.contentIndex === "number"
      ) {
        content = ensureContentSlot(content, ev.contentIndex, {
          type: "thinking",
          thinking: "",
        });
        content[ev.contentIndex] = {
          type: "thinking",
          thinking: ev.content ?? "",
        };
      } else if (
        ev.type === "toolcall_start" &&
        typeof ev.contentIndex === "number"
      ) {
        content = ensureContentSlot(content, ev.contentIndex, {
          type: "toolCall",
          id: ev.id ?? `tc-${ev.contentIndex}`,
          name: ev.toolName ?? "tool",
          arguments: {},
        });
      } else if (
        ev.type === "toolcall_end" &&
        typeof ev.contentIndex === "number" &&
        ev.toolCall
      ) {
        content = ensureContentSlot(content, ev.contentIndex, ev.toolCall);
        content[ev.contentIndex] = ev.toolCall;
      } else if (ev.type === "error" && ev.error) {
        lastError = ev.error;
      }

      const usage = (event.usage as Usage | undefined) ?? state.latestUsage;
      return {
        ...state,
        streamingMessage: {
          ...base,
          content,
          usage: usage ?? base.usage,
        },
        latestUsage: usage,
        lastError,
      };
    }

    case "message_end": {
      const msg = event.message as AgentMessage | undefined;
      if (!msg) return state;
      const isAssistant = msg.role === "assistant";
      const nextToolRuns = { ...state.toolRuns };
      if (msg.role === "toolResult") {
        const tr = msg as {
          toolCallId?: string;
          toolName?: string;
          isError?: boolean;
          content?: Array<{ type: string; text?: string }>;
          nestedCalls?: NestedToolCalls;
        };
        if (tr.toolCallId) {
          const prev = nextToolRuns[tr.toolCallId];
          nextToolRuns[tr.toolCallId] = {
            toolCallId: tr.toolCallId,
            toolName: tr.toolName ?? prev?.toolName ?? "tool",
            args: prev?.args,
            status: tr.isError ? "error" : "done",
            resultText: extractTextFromResult(tr.content) ?? prev?.resultText,
            durationMs: prev?.durationMs,
            nestedCalls: tr.nestedCalls ?? prev?.nestedCalls,
          };
        }
      }
      const nextError =
        isAssistant && (msg as AssistantMessage).stopReason === "error"
          ? (msg as AssistantMessage).errorMessage ?? "Assistant request failed"
          : state.lastError;
      const committedMsg: AgentMessage =
        isAssistant &&
        typeof (msg as AssistantMessage).durationMs !== "number" &&
        state.activeTurnStartMs != null
          ? {
              ...(msg as AssistantMessage),
              durationMs: Math.max(1, Date.now() - state.activeTurnStartMs),
            }
          : msg;
      return {
        ...state,
        messages: [...state.messages, committedMsg],
        streamingMessage: isAssistant ? null : state.streamingMessage,
        activeTurnStartMs: isAssistant ? null : state.activeTurnStartMs,
        latestUsage: isAssistant ? null : state.latestUsage,
        toolRuns: nextToolRuns,
        lastError: nextError,
        liveBashOutput: msg.role === "bashExecution" ? "" : state.liveBashOutput,
      };
    }

    case "tool_execution_start": {
      const id = String(event.toolCallId ?? "");
      if (!id) return state;
      return {
        ...state,
        toolRuns: {
          ...state.toolRuns,
          [id]: {
            toolCallId: id,
            toolName: String(event.toolName ?? "tool"),
            args: event.args as Record<string, unknown> | undefined,
            status: "running",
          },
        },
      };
    }

    case "tool_execution_update": {
      const id = String(event.toolCallId ?? "");
      if (!id) return state;
      const prev = state.toolRuns[id];
      const partial = event.partialResult as
        | { content?: Array<{ type: string; text?: string }> }
        | undefined;
      return {
        ...state,
        toolRuns: {
          ...state.toolRuns,
          [id]: {
            toolCallId: id,
            toolName: String(event.toolName ?? prev?.toolName ?? "tool"),
            args: (event.args as Record<string, unknown> | undefined) ?? prev?.args,
            status: "running",
            partialText: extractTextFromResult(partial?.content) ?? prev?.partialText,
          },
        },
      };
    }

    case "tool_execution_end": {
      const id = String(event.toolCallId ?? "");
      if (!id) return state;
      const prev = state.toolRuns[id];
      const res = event.result as
        | {
            content?: Array<{ type: string; text?: string }>;
            nestedCalls?: NestedToolCalls;
          }
        | undefined;
      return {
        ...state,
        toolRuns: {
          ...state.toolRuns,
          [id]: {
            toolCallId: id,
            toolName: String(event.toolName ?? prev?.toolName ?? "tool"),
            args: prev?.args,
            status: event.isError ? "error" : "done",
            resultText: extractTextFromResult(res?.content) ?? prev?.partialText,
            durationMs:
              typeof event.durationMs === "number" ? event.durationMs : prev?.durationMs,
            nestedCalls: res?.nestedCalls ?? prev?.nestedCalls,
          },
        },
      };
    }

    case "queue_update":
      return {
        ...state,
        steeringQueue: Array.isArray(event.steering)
          ? (event.steering as string[])
          : state.steeringQueue,
        followUpQueue: Array.isArray(event.followUp)
          ? (event.followUp as string[])
          : state.followUpQueue,
      };

    case "compaction_start":
      return { ...state, isCompacting: true };

    case "compaction_end":
      return {
        ...state,
        isCompacting: false,
        lastError: event.errorMessage ? String(event.errorMessage) : state.lastError,
      };

    case "auto_retry_start":
      return {
        ...state,
        retryNotice: `Retry ${String(event.attempt ?? 1)}/${String(event.maxAttempts ?? 3)}: ${String(event.errorMessage ?? "transient error")}`,
      };

    case "auto_retry_end":
      return {
        ...state,
        retryNotice: null,
        lastError:
          event.success === false && event.finalError
            ? String(event.finalError)
            : state.lastError,
      };

    case "session_info_changed":
      return {
        ...state,
        titleOverride:
          typeof event.name === "string" && event.name.trim()
            ? event.name.trim()
            : null,
      };

    case "thinking_level_changed":
      return {
        ...state,
        thinkingLevelOverride: (event.level as ThinkingLevel) ?? state.thinkingLevelOverride,
      };

    case "bash_execution_update":
      return {
        ...state,
        liveBashOutput: state.liveBashOutput + String(event.delta ?? ""),
      };

    case "extension_error":
      return {
        ...state,
        toasts: [
          ...state.toasts.slice(-4),
          {
            id: `ext-err-${Date.now()}`,
            message: `Extension error (${String(event.event ?? "")}): ${String(event.error ?? "")}`,
            notifyType: "error",
            timestamp: Date.now(),
          },
        ],
      };

    default:
      return state;
  }
}

export function applyExtensionUiRequest(
  state: ThreadStreamState,
  req: ExtensionUiRequest,
): ThreadStreamState {
  if (isBlockingExtensionUiMethod(req.method)) {
    const filtered = state.pendingDialogs.filter((d) => d.id !== req.id);
    return { ...state, pendingDialogs: [...filtered, req] };
  }

  switch (req.method) {
    case "notify":
      return {
        ...state,
        toasts: [
          ...state.toasts.slice(-4),
          {
            id: req.id || `notify-${Date.now()}`,
            message: req.message ?? "",
            notifyType: req.notifyType ?? "info",
            timestamp: Date.now(),
          },
        ],
      };

    case "setStatus": {
      if (!req.statusKey) return state;
      const next = { ...state.statusEntries };
      if (!req.statusText) {
        delete next[req.statusKey];
      } else {
        next[req.statusKey] = req.statusText;
      }
      return { ...state, statusEntries: next };
    }

    case "setWidget": {
      if (!req.widgetKey) return state;
      const next = { ...state.widgets };
      if (!req.widgetLines || req.widgetLines.length === 0) {
        delete next[req.widgetKey];
      } else {
        next[req.widgetKey] = {
          key: req.widgetKey,
          lines: req.widgetLines,
          placement: req.widgetPlacement ?? "aboveEditor",
        };
      }
      return { ...state, widgets: next };
    }

    case "setTitle":
      return {
        ...state,
        titleOverride: req.title ?? state.titleOverride,
      };

    case "set_editor_text":
      return {
        ...state,
        editorPrefill: {
          seq: (state.editorPrefill?.seq ?? 0) + 1,
          text: req.text ?? "",
        },
      };

    default:
      return state;
  }
}

export function resolveExtensionUiDialog(
  state: ThreadStreamState,
  dialogId: string,
): ThreadStreamState {
  return {
    ...state,
    pendingDialogs: state.pendingDialogs.filter((d) => d.id !== dialogId),
  };
}

export function deriveAgentVisualState(
  state: ThreadStreamState,
): AgentVisualState {
  if (state.pendingDialogs.length > 0 || state.lastError) {
    return "error";
  }
  const hasRunningTool = Object.values(state.toolRuns).some(
    (t) => t.status === "running",
  );
  if (hasRunningTool) {
    return "tool_running";
  }
  if (state.isStreaming || state.isCompacting) {
    return "thinking";
  }
  return "idle";
}
