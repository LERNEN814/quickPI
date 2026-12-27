import { describe, expect, it } from "vitest";
import {
  applyExtensionUiRequest,
  applyRpcEvent,
  createInitialStreamState,
  deriveAgentVisualState,
  resolveExtensionUiDialog,
} from "../streamReconstructor";

describe("streamReconstructor", () => {
  it("reconstructs assistant deltas (thinking, toolcall, text) and replaces with authoritative message_end", () => {
    let st = createInitialStreamState();
    st = applyRpcEvent(st, { type: "agent_start" });
    st = applyRpcEvent(st, {
      type: "message_start",
      message: { role: "assistant", content: [], stopReason: "pending", timestamp: 10 },
    });
    st = applyRpcEvent(st, {
      type: "message_update",
      assistantMessageEvent: { type: "thinking_start", contentIndex: 0 },
    });
    st = applyRpcEvent(st, {
      type: "message_update",
      assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: "plan " },
    });
    st = applyRpcEvent(st, {
      type: "message_update",
      assistantMessageEvent: { type: "thinking_end", contentIndex: 0, content: "plan final" },
    });
    st = applyRpcEvent(st, {
      type: "message_update",
      assistantMessageEvent: { type: "text_start", contentIndex: 1 },
    });
    st = applyRpcEvent(st, {
      type: "message_update",
      assistantMessageEvent: { type: "text_delta", contentIndex: 1, delta: "Hel" },
    });
    st = applyRpcEvent(st, {
      type: "message_update",
      assistantMessageEvent: { type: "text_delta", contentIndex: 1, delta: "lo" },
    });

    expect(st.streamingMessage?.content[0]).toEqual({ type: "thinking", thinking: "plan final" });
    expect(st.streamingMessage?.content[1]).toEqual({ type: "text", text: "Hello" });
    expect(deriveAgentVisualState(st)).toBe("thinking");

    st = applyRpcEvent(st, {
      type: "message_end",
      message: {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "plan final" },
          { type: "text", text: "Hello world!" },
        ],
        stopReason: "stop",
        timestamp: 10,
      },
    });
    expect(st.streamingMessage).toBeNull();
    expect(st.messages).toHaveLength(1);
    expect((st.messages[0] as { content: unknown[] }).content[1]).toEqual({
      type: "text",
      text: "Hello world!",
    });
  });

  it("keeps isStreaming true across agent_end with willRetry and only clears on agent_settled", () => {
    let st = createInitialStreamState();
    st = applyRpcEvent(st, { type: "agent_start" });
    st = applyRpcEvent(st, { type: "agent_end", willRetry: true });
    expect(st.isStreaming).toBe(true);

    st = applyExtensionUiRequest(st, {
      type: "extension_ui_request",
      id: "dlg-timeout",
      method: "confirm",
      title: "Allow?",
      timeout: 5000,
    });
    expect(st.pendingDialogs).toHaveLength(1);
    expect(deriveAgentVisualState(st)).toBe("error");

    st = applyRpcEvent(st, { type: "agent_settled", aborted: false });
    expect(st.isStreaming).toBe(false);
    expect(st.pendingDialogs).toHaveLength(0);
    expect(deriveAgentVisualState(st)).toBe("idle");
  });

  it("tracks tool execution lifecycle including nested subagent calls and unknown custom message roles", () => {
    let st = createInitialStreamState();
    st = applyRpcEvent(st, { type: "agent_start" });
    st = applyRpcEvent(st, {
      type: "tool_execution_start",
      toolCallId: "tc-1",
      toolName: "subagent",
      args: { task: "audit" },
    });
    expect(deriveAgentVisualState(st)).toBe("tool_running");

    st = applyRpcEvent(st, {
      type: "tool_execution_end",
      toolCallId: "tc-1",
      toolName: "subagent",
      isError: false,
      durationMs: 320,
      result: {
        content: [{ type: "text", text: "done" }],
        nestedCalls: {
          complete: true,
          calls: [{ id: "n1", name: "read", status: "ok", durationMs: 12 }],
        },
      },
    });
    expect(st.toolRuns["tc-1"].status).toBe("done");
    expect(st.toolRuns["tc-1"].durationMs).toBe(320);
    expect(st.toolRuns["tc-1"].nestedCalls?.calls[0].name).toBe("read");

    st = applyRpcEvent(st, {
      type: "message_end",
      message: { role: "pluginCustomRole", payload: { k: 1 }, timestamp: 99 },
    });
    expect(st.messages[0].role).toBe("pluginCustomRole");
  });

  it("handles setStatus, setWidget, and explicit dialog resolution", () => {
    let st = createInitialStreamState();
    st = applyExtensionUiRequest(st, {
      type: "extension_ui_request",
      id: "s1",
      method: "setStatus",
      statusKey: "lens",
      statusText: "0 errors",
    });
    st = applyExtensionUiRequest(st, {
      type: "extension_ui_request",
      id: "w1",
      method: "setWidget",
      widgetKey: "goal",
      widgetLines: ["Step 1", "Step 2"],
      widgetPlacement: "aboveEditor",
    });
    st = applyExtensionUiRequest(st, {
      type: "extension_ui_request",
      id: "d1",
      method: "select",
      title: "Pick",
      options: ["A", "B"],
    });
    expect(st.statusEntries["lens"]).toBe("0 errors");
    expect(st.widgets["goal"].lines).toEqual(["Step 1", "Step 2"]);
    st = resolveExtensionUiDialog(st, "d1");
    expect(st.pendingDialogs).toHaveLength(0);
  });
});
