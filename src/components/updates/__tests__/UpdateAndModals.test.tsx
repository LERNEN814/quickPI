import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSettingsStore } from "../../../stores/settingsStore";
import { useUpdateStore } from "../../../stores/updateStore";
import { ProjectTrustModal } from "../../modals/ProjectTrustModal";
import { ChangesDrawer } from "../../review/ChangesDrawer";
import { UpdateCenterPopover } from "../UpdateCenterPopover";

describe("Task 10: UpdateCenterPopover, ProjectTrustModal, and ChangesDrawer", () => {
  beforeEach(() => {
    useSettingsStore.setState({ updatePopoverOpen: true });
    useUpdateStore.setState({
      outdated: {
        checkedAtMs: Date.now(),
        offline: false,
        piInstalledVersion: "1.12.0",
        piLatestVersion: "1.12.1",
        piOutdated: true,
        packages: [
          {
            name: "pi-subagents",
            source: "npm:pi-subagents",
            installedVersion: "0.91.0",
            latestVersion: "0.92.0",
            outdated: true,
          },
        ],
        totalOutdatedCount: 2,
      },
      packages: [
        {
          source: "npm:pi-subagents",
          name: "pi-subagents",
          scope: "user",
          installedVersion: "0.91.0",
          filtered: false,
        },
      ],
      running: false,
      checking: false,
      logs: [],
      blockedWarning: null,
      lastResult: null,
    });
  });

  it("exposes all 4 one-click update actions and shows active-run warning when blocked", () => {
    const runSpy = vi.fn().mockResolvedValue({ status: "completed" });
    useUpdateStore.setState({
      runUpdate: runSpy,
      blockedWarning: {
        target: { kind: "all" },
        streamingThreadIds: ["t-busy"],
      },
    });

    render(<UpdateCenterPopover />);

    fireEvent.click(screen.getByRole("button", { name: /Update Pi Core/i }));
    expect(runSpy).toHaveBeenCalledWith({ kind: "self_core" }, false);

    fireEvent.click(screen.getByRole("button", { name: /Update All Plugins/i }));
    expect(runSpy).toHaveBeenCalledWith({ kind: "extensions" }, false);

    fireEvent.click(screen.getByRole("button", { name: /Update All \(Pi \+ Plugins\)/i }));
    expect(runSpy).toHaveBeenCalledWith({ kind: "all" }, false);

    fireEvent.click(screen.getByRole("button", { name: /Refresh Models/i }));
    expect(runSpy).toHaveBeenCalledWith({ kind: "models" }, false);

    expect(screen.getByText(/1 active thread is still streaming/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Update Now/i }));
    expect(runSpy).toHaveBeenCalledWith({ kind: "all" }, true);
  });

  it("renders detected protected resources in ProjectTrustModal and dispatches approve/deny with remember", () => {
    const onResolve = vi.fn();
    render(
      <ProjectTrustModal
        cwd="E:\Project\demo"
        resources={[".pi/mcp.json", ".agents/skills"]}
        onResolve={onResolve}
      />,
    );

    expect(screen.getByText(".pi/mcp.json")).toBeInTheDocument();
    expect(screen.getByText(".agents/skills")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Trust Project/i }));
    expect(onResolve).toHaveBeenCalledWith({ approved: true, remember: true });
  });

  it("keeps ChangesDrawer strictly read-only diff with Ask AI to Commit/Merge and no manual git commit buttons", () => {
    const onAskAi = vi.fn();
    const onOpenTerminal = vi.fn();
    const onRemoveWorktree = vi.fn();

    render(
      <ChangesDrawer
        cwd="E:\Project\repo\.worktrees\wt1"
        changes={{
          isGitRepo: true,
          branch: "quickpi/wt1",
          isWorktree: true,
          baseRef: "main",
          baseSha: "abc123",
          files: [
            {
              path: "src/app.ts",
              status: "modified",
              additions: 12,
              deletions: 3,
            },
          ],
          totalAdditions: 12,
          totalDeletions: 3,
          dirtyWorkingTree: true,
        }}
        onClose={vi.fn()}
        onRefresh={vi.fn()}
        onAskAiCommitMerge={onAskAi}
        onOpenTerminal={onOpenTerminal}
        onRemoveWorktree={onRemoveWorktree}
      />,
    );

    expect(screen.getByText("src/app.ts")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Commit$/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Ask AI to Commit \/ Merge/i }));
    expect(onAskAi).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Open in Terminal/i }));
    expect(onOpenTerminal).toHaveBeenCalledTimes(1);
  });
});
