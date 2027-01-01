import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Composer } from "../../components/composer/Composer";
import { useSettingsStore } from "../../stores/settingsStore";
import type { ThreadRecord } from "../../stores/threadStore";
import type { AssistantMessage, PiModel } from "../../types/pi";
import { applyRpcEvent, createInitialStreamState } from "../streamReconstructor";
import {
  deriveThreadMetrics,
  formatCompactTokens,
  formatTokensPerSec,
} from "../threadMetrics";

function makeThread(overrides: Partial<ThreadRecord> = {}): ThreadRecord {
  return {
    id: "t-metrics",
    cwd: "E:\\Project\\quickPI",
    parentRepoPath: null,
    worktreeBranch: null,
    worktreeMissing: false,
    sessionFile: null,
    lastMtimeMs: 0,
    title: "Metrics Thread",
    attached: false,
    needsRestartAfterUpdate: false,
    workerExited: null,
    model: null,
    availableModels: [],
    thinkingLevel: "high",
    availableThinkingLevels: ["off", "high"],
    commands: [],
    stats: null,
    tree: null,
    changes: null,
    draft: "",
    stream: createInitialStreamState(),
    ...overrides,
  };
}

describe("DSH-style threadMetrics derivation and Composer telemetry bar", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useSettingsStore.setState({ initialPiMetadata: null });
  });

  it("computes total tokens, cache hit %, avg tok/s, and fallback context % for cold 0-RAM historical sessions", () => {
    const m1: AssistantMessage = {
      role: "assistant",
      content: [{ type: "text", text: "first" }],
      provider: "cc-switch-deep-seek",
      model: "deepseek-v4-pro",
      durationMs: 1561,
      usage: {
        input: 232,
        output: 328,
        cacheRead: 27904,
        cacheWrite: 0,
        reasoning: 202,
        totalTokens: 28464,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      timestamp: 1000,
    };
    const m2: AssistantMessage = {
      role: "assistant",
      content: [{ type: "text", text: "second" }],
      provider: "cc-switch-deep-seek",
      model: "deepseek-v4-pro",
      durationMs: 816,
      usage: {
        input: 786,
        output: 138,
        cacheRead: 28416,
        cacheWrite: 0,
        reasoning: 15,
        totalTokens: 29340,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      timestamp: 2000,
    };

    const fallbackModels: PiModel[] = [
      {
        id: "deepseek-v4-pro",
        name: "DeepSeek V4 Pro",
        provider: "cc-switch-deep-seek",
        contextWindow: 1_000_000,
      },
    ];

    const thread = makeThread({
      stats: null,
      stream: {
        ...createInitialStreamState(),
        messages: [
          { role: "user", content: "hi", timestamp: 500 },
          m1,
          m2,
        ],
      },
    });

    const metrics = deriveThreadMetrics(thread, fallbackModels);
    expect(metrics.totalTokens).toBe(57804);
    expect(metrics.cacheHitPercent).toBe(98);
    expect(metrics.avgTokensPerSec).toBe(196);
    expect(metrics.contextPercent).toBe(3);
    expect(metrics.userTurns).toBe(1);
    expect(metrics.assistantSteps).toBe(2);
    expect(formatCompactTokens(62_300_000)).toBe("62.3M");
    expect(formatCompactTokens(57_804)).toBe("57.8K");
    expect(formatCompactTokens(842)).toBe("842");
    expect(formatTokensPerSec(196)).toBe("196 tok/s");
    expect(formatTokensPerSec(8.44)).toBe("8.4 tok/s");
  });

  it("uses Math.max(summed, stats.tokens.total) for compacted sessions and prefers stats.contextUsage.percent", () => {
    const thread = makeThread({
      stats: {
        userMessages: 5,
        assistantMessages: 20,
        toolCalls: 15,
        toolResults: 15,
        totalMessages: 40,
        tokens: {
          input: 100_000,
          output: 20_000,
          cacheRead: 4_900_000,
          cacheWrite: 0,
          total: 5_020_000,
        },
        cost: 0,
        contextUsage: {
          tokens: 120_000,
          contextWindow: 1_000_000,
          percent: 12,
        },
      },
      stream: {
        ...createInitialStreamState(),
        messages: [
          {
            role: "assistant",
            content: [{ type: "text", text: "post-compact" }],
            durationMs: 1000,
            usage: {
              input: 500,
              output: 200,
              cacheRead: 500,
              cacheWrite: 0,
              totalTokens: 1200,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            timestamp: 3000,
          },
        ],
      },
    });

    const metrics = deriveThreadMetrics(thread);
    expect(metrics.totalTokens).toBe(5_020_000);
    expect(metrics.cacheHitPercent).toBe(98);
    expect(metrics.contextPercent).toBe(12);
    expect(metrics.avgTokensPerSec).toBe(200);
  });

  it("never returns NaN or Infinity on empty, zero-duration, or zero-output error messages", () => {
    const thread = makeThread({
      stream: {
        ...createInitialStreamState(),
        messages: [
          {
            role: "assistant",
            content: [],
            stopReason: "error",
            durationMs: 0,
            usage: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            timestamp: 1000,
          },
        ],
      },
    });

    const metrics = deriveThreadMetrics(thread);
    expect(metrics.totalTokens).toBe(0);
    expect(metrics.cacheHitPercent).toBeNull();
    expect(metrics.avgTokensPerSec).toBeNull();
    expect(metrics.contextPercent).toBeNull();
  });

  it("stamps fallback durationMs on message_end in streamReconstructor when provider omits it and preserves authoritative durationMs when present", () => {
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValueOnce(1000);
    let st = createInitialStreamState();
    st = applyRpcEvent(st, {
      type: "message_start",
      message: { role: "assistant", content: [], timestamp: 1000 },
    });

    nowSpy.mockReturnValueOnce(3000);
    st = applyRpcEvent(st, {
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "done" }],
        timestamp: 3000,
      },
    });
    expect((st.messages[0] as AssistantMessage).durationMs).toBe(2000);

    // Authoritative durationMs from provider must be preserved untouched
    nowSpy.mockReturnValueOnce(5000);
    st = applyRpcEvent(st, {
      type: "message_start",
      message: { role: "assistant", content: [], timestamp: 5000 },
    });
    nowSpy.mockReturnValueOnce(9000);
    st = applyRpcEvent(st, {
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "done2" }],
        durationMs: 1561,
        timestamp: 9000,
      },
    });
    expect((st.messages[1] as AssistantMessage).durationMs).toBe(1561);
  });

  it("renders single-line DSH telemetry bar directly under Composer", () => {
    const thread = makeThread({
      model: {
        id: "deepseek-v4-pro",
        name: "DeepSeek V4 Pro",
        provider: "cc-switch-deep-seek",
        contextWindow: 1_000_000,
      },
      stream: {
        ...createInitialStreamState(),
        messages: [
          {
            role: "assistant",
            content: [{ type: "text", text: "answer" }],
            durationMs: 2000,
            usage: {
              input: 600,
              output: 400,
              cacheRead: 29400,
              cacheWrite: 0,
              totalTokens: 30400,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            timestamp: 2000,
          },
        ],
      },
    });

    render(
      <Composer
        thread={thread}
        onDraftChange={vi.fn()}
        onSendPrompt={vi.fn()}
        onRunBash={vi.fn()}
        onClearQueueAndAbort={vi.fn()}
        onSelectModel={vi.fn()}
        onSelectThinking={vi.fn()}
        onCompact={vi.fn()}
        onToggleTerminal={vi.fn()}
      />,
    );

    const bar = screen.getByTestId("thread-metrics-bar");
    expect(bar.textContent).toContain("200 tok/s");
    expect(bar.textContent).toContain("30.4K tok");
    expect(bar.textContent).toContain("Cache 98%");
    expect(bar.textContent).toContain("3%");
  });

  it("does not double-count previous turn usage during turn 2 streaming before turn 2 usage arrives", () => {
    let st = createInitialStreamState();
    const turn1Usage = {
      input: 200,
      output: 100,
      cacheRead: 700,
      cacheWrite: 0,
      totalTokens: 1000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };

    // Turn 1 streams and finishes with usage
    st = applyRpcEvent(st, {
      type: "message_start",
      message: { role: "assistant", content: [], timestamp: 1000 },
    });
    st = applyRpcEvent(st, {
      type: "message_update",
      usage: turn1Usage,
      assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "hi" },
    });
    st = applyRpcEvent(st, {
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "hi" }],
        usage: turn1Usage,
        durationMs: 500,
        timestamp: 1500,
      },
    });

    // Turn 2 starts streaming text before its own usage arrives
    st = applyRpcEvent(st, {
      type: "message_start",
      message: { role: "assistant", content: [], timestamp: 2000 },
    });
    st = applyRpcEvent(st, {
      type: "message_update",
      assistantMessageEvent: {
        type: "text_delta",
        contentIndex: 0,
        delta: "thinking...",
      },
    });

    const metrics = deriveThreadMetrics(makeThread({ stream: st }));
    expect(metrics.totalTokens).toBe(1000);
  });
});
