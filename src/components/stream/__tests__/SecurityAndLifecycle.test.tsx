import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ipc } from "../../../lib/ipc";
import { createInitialStreamState } from "../../../lib/streamReconstructor";
import { useSettingsStore } from "../../../stores/settingsStore";
import { useThreadStore } from "../../../stores/threadStore";
import { useUpdateStore } from "../../../stores/updateStore";
import { UpdateCenterPopover } from "../../updates/UpdateCenterPopover";
import { MarkdownBlock } from "../MarkdownBlock";

describe("Final Review Regression Tests (Security & Lifecycle)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useThreadStore.setState({
      threads: {},
      activeThreadId: null,
      pendingTrust: null,
    });
  });

  it("Critical #1: strips script tags, inline event handlers, foreignObject, and SMIL XSS from Markdown and SVG", () => {
    const payload = [
      `Hello <img src="x" onerror="window.__TAURI_INTERNALS__.invoke('pty_spawn')" />`,
      `<script>alert('xss')</script>`,
      "```svg\n<svg xmlns='http://www.w3.org/2000/svg'><foreignObject><body onload='alert(1)'></body></foreignObject><set attributeName='onmouseover' to='alert(2)'/><circle r='5'/></svg>\n```",
    ].join("\n\n");

    const { container } = render(<MarkdownBlock text={payload} />);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("foreignObject")).toBeNull();
    expect(container.querySelector("set")).toBeNull();
    expect(container.innerHTML.toLowerCase()).not.toContain("onerror");
    expect(container.innerHTML.toLowerCase()).not.toContain("onload");
    expect(container.innerHTML.toLowerCase()).not.toContain("onmouseover");
    expect(container.innerHTML).not.toContain("__TAURI_INTERNALS__");
  });

  it("Critical #2: deduplicates newly created thread by sessionFile so sidebar/handoff never opens a dual writer", async () => {
    const sessionFile = "C:\\Users\\me\\.pi\\agent\\sessions\\--repo--\\s-uuid-1.jsonl";
    useThreadStore.setState({
      threads: {
        "thread-synthetic-1": {
          id: "thread-synthetic-1",
          cwd: "E:\\Project\\repo",
          parentRepoPath: null,
          worktreeBranch: null,
          worktreeMissing: false,
          sessionFile,
          lastMtimeMs: 100,
          title: "Live Thread",
          attached: true,
          needsRestartAfterUpdate: false,
          workerExited: null,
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
        },
      },
      activeThreadId: "thread-synthetic-1",
    });

    const readSpy = vi.spyOn(ipc, "readSessionEntries");
    await useThreadStore.getState().openHistoricalSession({
      id: "s-uuid-1",
      sessionFile,
      cwd: "E:\\Project\\repo",
      projectKey: "e:\\project\\repo",
      title: "Live Thread",
      timestamp: "2026-12-27T12:00:00Z",
      mtimeMs: 100,
      messageCount: 2,
      worktreeBranch: null,
      worktreePath: null,
      worktreeMissing: false,
      parentRepoPath: null,
    });

    expect(readSpy).not.toHaveBeenCalled();
    expect(Object.keys(useThreadStore.getState().threads)).toEqual(["thread-synthetic-1"]);
    expect(useThreadStore.getState().activeThreadId).toBe("thread-synthetic-1");
  });

  it("Important #16: clears stale pendingDialogs when worker exits unexpectedly", () => {
    useThreadStore.setState({
      threads: {
        t1: {
          id: "t1",
          cwd: "E:\\Project\\repo",
          parentRepoPath: null,
          worktreeBranch: null,
          worktreeMissing: false,
          sessionFile: null,
          lastMtimeMs: 0,
          title: "T1",
          attached: true,
          needsRestartAfterUpdate: false,
          workerExited: null,
          model: null,
          availableModels: [],
          thinkingLevel: "medium",
          availableThinkingLevels: ["medium"],
          commands: [],
          stats: null,
          tree: null,
          changes: null,
          draft: "",
          stream: {
            ...createInitialStreamState(),
            pendingDialogs: [
              {
                type: "extension_ui_request",
                id: "dlg-dead",
                method: "confirm",
                title: "Still open?",
              },
            ],
          },
        },
      },
      activeThreadId: "t1",
    });

    useThreadStore.getState().handleWorkerExit("t1", 1, ["boom"]);
    expect(useThreadStore.getState().threads.t1.stream.pendingDialogs).toEqual([]);
  });

  it("Important #7 & #19: createNewThread(forkFrom) spawns Pi once with forkFrom & ensureAttached deduplicates concurrent calls", async () => {
    vi.spyOn(ipc, "checkProjectTrust").mockResolvedValue({
      status: "no_protected_resources",
      canonicalPath: "e:\\project\\repo",
      source: null,
      resources: [],
    });
    const startSpy = vi.spyOn(ipc, "threadStart").mockResolvedValue();
    vi.spyOn(ipc, "threadSendRpc").mockResolvedValue({
      type: "response",
      command: "ok",
      success: true,
      data: {},
    });
    vi.spyOn(ipc, "gitGetChanges").mockResolvedValue({
      isGitRepo: false,
      branch: null,
      isWorktree: false,
      baseRef: null,
      baseSha: null,
      files: [],
      totalAdditions: 0,
      totalDeletions: 0,
      dirtyWorkingTree: false,
    });

    const tid = await useThreadStore
      .getState()
      .createNewThread("E:\\Project\\repo", { forkFrom: "C:\\s.jsonl" });
    expect(tid).toBeTruthy();
    expect(startSpy).toHaveBeenCalledTimes(1);
    expect(startSpy.mock.calls[0][0].forkFrom).toBe("C:\\s.jsonl");

    // Verify concurrent ensureAttached on an unattached thread only spawns once
    startSpy.mockClear();
    useThreadStore.setState((s) => ({
      threads: {
        ...s.threads,
        [tid!]: { ...s.threads[tid!], attached: false },
      },
    }));
    await Promise.all([
      useThreadStore.getState().ensureAttached(tid!),
      useThreadStore.getState().ensureAttached(tid!),
    ]);
    expect(startSpy).toHaveBeenCalledTimes(1);
  });

  it("Important #8: forkFromEntry replaces timeline messages with forked branch and refreshes tree", async () => {
    useThreadStore.setState({
      threads: {
        t1: {
          id: "t1",
          cwd: "E:\\Project\\repo",
          parentRepoPath: null,
          worktreeBranch: null,
          worktreeMissing: false,
          sessionFile: "s.jsonl",
          lastMtimeMs: 0,
          title: "T1",
          attached: true,
          needsRestartAfterUpdate: false,
          workerExited: null,
          model: null,
          availableModels: [],
          thinkingLevel: "medium",
          availableThinkingLevels: ["medium"],
          commands: [],
          stats: null,
          tree: null,
          changes: null,
          draft: "",
          stream: {
            ...createInitialStreamState(),
            messages: [
              { role: "user", content: "old msg 1", timestamp: 1 },
              { role: "user", content: "old msg 2", timestamp: 2 },
            ],
          },
        },
      },
      activeThreadId: "t1",
    });

    const rpcSpy = vi.spyOn(ipc, "threadSendRpc").mockImplementation(async (_tid, cmd) => {
      const t = (cmd as { type: string }).type;
      if (t === "fork") {
        return { type: "response", command: "fork", success: true, data: { text: "old msg 1", cancelled: false } };
      }
      if (t === "get_messages") {
        return {
          type: "response",
          command: "get_messages",
          success: true,
          data: { messages: [{ role: "user", content: "forked only", timestamp: 1 }] },
        };
      }
      if (t === "get_tree") {
        return {
          type: "response",
          command: "get_tree",
          success: true,
          data: { tree: [{ entry: { type: "message", id: "e1" }, children: [] }], leafId: "e1" },
        };
      }
      return { type: "response", command: t, success: true, data: {} };
    });

    await useThreadStore.getState().forkFromEntry("t1", "e1");
    expect(useThreadStore.getState().threads.t1.stream.messages).toHaveLength(1);
    expect(useThreadStore.getState().threads.t1.tree?.leafId).toBe("e1");
    expect(rpcSpy).toHaveBeenCalled();
  });

  it("Important #17: UpdateCenterPopover displays failed error banner with Copy Error button", () => {
    useSettingsStore.setState({ updatePopoverOpen: true });
    useUpdateStore.setState({
      lastResult: {
        status: "failed",
        exitCode: 1,
        streamingThreadIds: [],
        restartedIdleThreads: [],
        busyThreadsNeedingRestart: [],
        error: "npm ERR! network timeout",
      },
      blockedWarning: null,
      logs: [],
      running: false,
    });

    render(<UpdateCenterPopover />);
    expect(screen.getByText(/npm ERR! network timeout/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Copy Error/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Copy Error/i }));
  });
});
