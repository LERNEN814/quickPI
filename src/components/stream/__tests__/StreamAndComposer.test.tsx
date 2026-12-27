import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ToolRunRecord } from "../../../lib/streamReconstructor";
import { createInitialStreamState } from "../../../lib/streamReconstructor";
import type { ThreadRecord } from "../../../stores/threadStore";
import { Composer } from "../../composer/Composer";
import { ExtensionUiCard } from "../ExtensionUiCard";
import { Timeline } from "../Timeline";
import { ToolChainGroup } from "../ToolChainGroup";

describe("Task 9: Timeline, ToolChainGroup, ExtensionUiCard, and Composer", () => {
  it("collapses 3 consecutive tool calls and expands to show nested subagent calls", () => {
    const calls: ToolRunRecord[] = [
      { toolCallId: "1", toolName: "read", status: "done", durationMs: 12 },
      { toolCallId: "2", toolName: "edit", status: "done", durationMs: 19 },
      {
        toolCallId: "3",
        toolName: "subagent",
        status: "done",
        durationMs: 310,
        nestedCalls: {
          complete: true,
          calls: [{ id: "n1", name: "bash", status: "ok", durationMs: 44 }],
        },
      },
    ];

    render(<ToolChainGroup runs={calls} />);
    const toggle = screen.getByRole("button");
    expect(toggle.textContent).toContain("3 tool calls");
    expect(toggle.textContent).toContain("read, edit, subagent");

    fireEvent.click(toggle);
    expect(screen.getByText(/bash/)).toBeInTheDocument();
  });

  it("renders inline confirm and select extension UI dialogs and returns correlated responses", () => {
    const onRespond = vi.fn();
    render(
      <div>
        <ExtensionUiCard
          request={{
            type: "extension_ui_request",
            id: "dlg-1",
            method: "confirm",
            title: "Allow dangerous command?",
            message: "rm -rf tmp",
          }}
          onRespond={onRespond}
        />
        <ExtensionUiCard
          request={{
            type: "extension_ui_request",
            id: "dlg-2",
            method: "select",
            title: "Choose mode",
            options: ["Fast", "Thorough"],
          }}
          onRespond={onRespond}
        />
      </div>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(onRespond).toHaveBeenCalledWith({
      type: "extension_ui_response",
      id: "dlg-1",
      confirmed: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "Thorough" }));
    expect(onRespond).toHaveBeenCalledWith({
      type: "extension_ui_response",
      id: "dlg-2",
      value: "Thorough",
    });
  });

  it("sends steer on Enter and followUp on Alt+Enter while streaming, and triggers clearQueueAndAbort on Esc", () => {
    const onSend = vi.fn();
    const onEsc = vi.fn();
    const thread: ThreadRecord = {
      id: "t1",
      cwd: "E:\\Project\\quickPI",
      parentRepoPath: null,
      worktreeBranch: null,
      worktreeMissing: false,
      sessionFile: null,
      lastMtimeMs: 0,
      title: "Test",
      attached: true,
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
      draft: "steer this",
      stream: { ...createInitialStreamState(), isStreaming: true },
    };

    render(
      <Composer
        thread={thread}
        onDraftChange={vi.fn()}
        onSendPrompt={onSend}
        onRunBash={vi.fn()}
        onClearQueueAndAbort={onEsc}
        onSelectModel={vi.fn()}
        onSelectThinking={vi.fn()}
        onCompact={vi.fn()}
        onToggleTerminal={vi.fn()}
      />,
    );

    const textarea = screen.getByRole("textbox");
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("steer this", [], "steer");

    fireEvent.keyDown(textarea, { key: "Enter", altKey: true });
    expect(onSend).toHaveBeenCalledWith("steer this", [], "followUp");

    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(onEsc).toHaveBeenCalledTimes(1);
  });

  it("renders Fork into Parent Repo banner when worktree is deleted and Reconnect banner on worker exit", () => {
    const onFork = vi.fn();
    const onReconnect = vi.fn();
    const base: ThreadRecord = {
      id: "t2",
      cwd: "E:\\Project\\repo\\.worktrees\\gone",
      parentRepoPath: "E:\\Project\\repo",
      worktreeBranch: "quickpi/gone",
      worktreeMissing: true,
      sessionFile: "s.jsonl",
      lastMtimeMs: 0,
      title: "Gone WT",
      attached: false,
      needsRestartAfterUpdate: false,
      workerExited: { exitCode: 1, stderrTail: ["fatal error"] },
      model: null,
      availableModels: [],
      thinkingLevel: "medium",
      availableThinkingLevels: ["medium"],
      commands: [],
      stats: null,
      tree: null,
      changes: null,
      draft: "",
      stream: createInitialStreamState(),
    };

    render(
      <Timeline
        thread={base}
        onRespondExtUi={vi.fn()}
        onForkToParent={onFork}
        onReconnect={onReconnect}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Fork into Parent Repo/i }));
    expect(onFork).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Reconnect Session/i }));
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });
});
