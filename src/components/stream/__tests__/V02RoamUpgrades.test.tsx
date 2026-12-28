import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ipc } from "../../../lib/ipc";
import { createInitialStreamState } from "../../../lib/streamReconstructor";
import { useSettingsStore } from "../../../stores/settingsStore";
import { useThreadStore, type ThreadRecord } from "../../../stores/threadStore";
import { useWorkspaceStore } from "../../../stores/workspaceStore";
import { Composer } from "../../composer/Composer";
import { Sidebar } from "../../layout/Sidebar";
import { CommandPalette } from "../../modals/CommandPalette";
import { SettingsModal } from "../../modals/SettingsModal";
import { FilesDrawer } from "../../review/FilesDrawer";
import { MarkdownBlock } from "../MarkdownBlock";

function makeThread(overrides: Partial<ThreadRecord> = {}): ThreadRecord {
  return {
    id: "t-v02",
    cwd: "E:\\Project\\quickPI",
    parentRepoPath: null,
    worktreeBranch: null,
    worktreeMissing: false,
    sessionFile: null,
    lastMtimeMs: 0,
    title: "v0.2 Thread",
    attached: true,
    needsRestartAfterUpdate: false,
    workerExited: null,
    model: null,
    availableModels: [],
    thinkingLevel: "high",
    availableThinkingLevels: ["off", "high"],
    commands: [{ name: "plan", description: "Create plan", source: "skill" }],
    stats: null,
    tree: null,
    changes: null,
    draft: "hello world",
    stream: createInitialStreamState(),
    ...overrides,
  };
}

describe("v0.2.0 Roam-inspired upgrades", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useSettingsStore.setState({
      commandPaletteOpen: false,
      config: {
        ...useSettingsStore.getState().config,
        sidebarCollapsed: false,
        pinnedSessions: [],
      },
    });
    useThreadStore.setState({ searchHighlightQuery: null });
  });

  it("guards CodeMirror Composer against IME composing Enter and restores draft on refused send", async () => {
    const onSend = vi.fn().mockResolvedValue(false);
    const changes: string[] = [];

    function Harness() {
      const [draft, setDraft] = useState("测试粒子效果");
      return (
        <Composer
          thread={makeThread({ draft })}
          onDraftChange={(next) => {
            changes.push(next);
            setDraft(next);
          }}
          onSendPrompt={onSend}
          onRunBash={vi.fn()}
          onClearQueueAndAbort={vi.fn()}
          onSelectModel={vi.fn()}
          onSelectThinking={vi.fn()}
          onCompact={vi.fn()}
          onToggleTerminal={vi.fn()}
        />
      );
    }

    render(<Harness />);
    const textbox = screen.getByRole("textbox");

    // IME composition Enter (isComposing / keyCode 229) must NOT submit
    fireEvent.keyDown(textbox, { key: "Enter", isComposing: true, keyCode: 229 });
    expect(onSend).not.toHaveBeenCalled();

    // Real Enter submits, clears draft, then restores draft when send returns false
    fireEvent.keyDown(textbox, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("测试粒子效果", [], undefined);

    await waitFor(() => {
      expect(changes[changes.length - 1]).toBe("测试粒子效果");
      expect(textbox.textContent).toContain("测试粒子效果");
    });
  });

  it("renders an unclosed streaming code fence cleanly without raw triple backticks", () => {
    const { container } = render(
      <MarkdownBlock
        text={"Generating code:\n```ts\nexport const x = 1;"}
        streaming
      />,
    );
    expect(container.textContent).toContain("export const x = 1;");
    expect(container.textContent).toContain("ts");
    expect(container.textContent).not.toContain("```");
  });

  it("searches full-text messages via CommandPalette and highlights match on click", async () => {
    const openSpy = vi.fn().mockResolvedValue(undefined);
    useThreadStore.setState({ openHistoricalSession: openSpy });
    useWorkspaceStore.setState({ projects: [], selectedProjectCwd: null });
    useSettingsStore.setState({ commandPaletteOpen: true });

    const searchSpy = vi.spyOn(ipc, "searchSessions").mockResolvedValue([
      {
        session: {
          id: "s-hit",
          sessionFile: "C:\\sessions\\s-hit.jsonl",
          cwd: "E:\\Project\\quickPI",
          projectKey: "e:\\project\\quickpi",
          title: "Roam Comparison",
          timestamp: "2026-12-28T10:00:00Z",
          mtimeMs: 1000,
          messageCount: 4,
          worktreeBranch: null,
          worktreePath: null,
          worktreeMissing: false,
          parentRepoPath: null,
        },
        matchKind: "message",
        role: "assistant",
        snippet: "...CodeMirror 6 composer improves flow...",
        entryId: "e2",
        timestamp: "2026-12-28T10:00:05Z",
      },
    ]);

    render(<CommandPalette />);
    const input = screen.getByPlaceholderText(/Search commands, sessions, or full-text messages/i);
    fireEvent.change(input, { target: { value: "CodeMirror" } });

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith("CodeMirror", 24);
      expect(
        screen.getByText(/\.\.\.CodeMirror 6 composer improves flow\.\.\./i),
      ).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByText(/\.\.\.CodeMirror 6 composer improves flow\.\.\./i),
    );

    await waitFor(() => {
      expect(openSpy).toHaveBeenCalled();
      expect(useThreadStore.getState().searchHighlightQuery).toBe("CodeMirror");
    });
  });

  it("previews workspace files in FilesDrawer and inserts @mention into composer", async () => {
    vi.spyOn(ipc, "listWorkspaceFiles").mockResolvedValue(["src/App.tsx"]);
    vi.spyOn(ipc, "readWorkspaceFile").mockResolvedValue({
      path: "src/App.tsx",
      content: "export default function App() { return null; }",
      truncated: false,
      binary: false,
      byteSize: 46,
    });
    const onMention = vi.fn();

    render(
      <FilesDrawer
        cwd="E:\\Project\\quickPI"
        onClose={vi.fn()}
        onMentionFile={onMention}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("src/App.tsx")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText("src/App.tsx"));

    await waitFor(() => {
      expect(
        screen.getByText(/export default function App/i),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Mention/i }));
    expect(onMention).toHaveBeenCalledWith("src/App.tsx");
  });

  it("renders Pinned sessions section and supports collapsed compact sidebar rail", () => {
    const sess = {
      id: "s-pin",
      sessionFile: "C:\\sessions\\pin.jsonl",
      cwd: "E:\\Project\\quickPI",
      projectKey: "e:\\project\\quickpi",
      title: "Pinned Architecture Chat",
      timestamp: "2026-12-28T10:00:00Z",
      mtimeMs: 2000,
      messageCount: 6,
      worktreeBranch: null,
      worktreePath: null,
      worktreeMissing: false,
      parentRepoPath: null,
    };

    useWorkspaceStore.setState({
      projects: [
        {
          cwd: "E:\\Project\\quickPI",
          name: "quickPI",
          pinned: true,
          isGitRepo: true,
          sessions: [sess],
        },
      ],
      selectedProjectCwd: "E:\\Project\\quickPI",
    });
    useSettingsStore.setState({
      config: {
        ...useSettingsStore.getState().config,
        pinnedSessions: [sess.sessionFile],
        sidebarCollapsed: false,
      },
    });

    const { rerender } = render(<Sidebar />);
    expect(screen.getByText("Pinned")).toBeInTheDocument();
    expect(screen.getAllByText("Pinned Architecture Chat").length).toBe(2);

    act(() => {
      useSettingsStore.setState({
        config: {
          ...useSettingsStore.getState().config,
          sidebarCollapsed: true,
        },
      });
    });
    rerender(<Sidebar />);
    expect(screen.getByRole("button", { name: "Expand Sidebar" })).toBeInTheDocument();
  });

  it("displays and clears Default Startup Workspace in SettingsModal", async () => {
    const saveSpy = vi.spyOn(ipc, "saveAppConfig").mockResolvedValue(undefined);
    useSettingsStore.setState({
      settingsOpen: true,
      config: {
        ...useSettingsStore.getState().config,
        defaultWorkspace: "D:\\work\\sandbox",
      },
    });

    render(<SettingsModal />);
    const input = screen.getByLabelText("Default Startup Workspace") as HTMLInputElement;
    expect(input.value).toBe("D:\\work\\sandbox");

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalled();
      expect(useSettingsStore.getState().config.defaultWorkspace).toBeNull();
    });
  });
});
