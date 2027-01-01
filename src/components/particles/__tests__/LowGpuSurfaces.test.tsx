import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { createInitialStreamState } from "../../../lib/streamReconstructor";
import { useSettingsStore } from "../../../stores/settingsStore";
import { useThreadStore, type ThreadRecord } from "../../../stores/threadStore";
import { Titlebar } from "../../layout/Titlebar";
import { Timeline } from "../../stream/Timeline";

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "__tests__") out.push(...collectSourceFiles(full));
    } else if (/\.(tsx|ts|css)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function makeThread(overrides: Partial<ThreadRecord> = {}): ThreadRecord {
  return {
    id: "t-gpu",
    cwd: "E:\\Project\\quickPI",
    parentRepoPath: null,
    worktreeBranch: null,
    worktreeMissing: false,
    sessionFile: null,
    lastMtimeMs: 0,
    title: "GPU Test",
    attached: true,
    needsRestartAfterUpdate: false,
    workerExited: null,
    model: null,
    availableModels: [],
    thinkingLevel: "medium",
    availableThinkingLevels: ["off", "medium"],
    commands: [],
    stats: null,
    tree: null,
    changes: null,
    draft: "",
    stream: createInitialStreamState(),
    ...overrides,
  };
}

describe("Low-GPU surfaces and idle-safe animations", () => {
  beforeEach(() => {
    useSettingsStore.setState({ loaded: true });
    useThreadStore.setState({ threads: {}, activeThreadId: null });
  });

  it("contains zero backdrop-blur classes across all non-test src files", () => {
    const srcRoot = join(process.cwd(), "src");
    const offenders = collectSourceFiles(srcRoot).filter((file) =>
      /backdrop-blur|backdrop-filter/.test(readFileSync(file, "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it("disables qp-pulse-glow on Titlebar and Timeline when agent visualState is idle", () => {
    const idleThread = makeThread({ id: "t-idle" });
    useThreadStore.setState({
      threads: { "t-idle": idleThread },
      activeThreadId: "t-idle",
    });

    const { container: titleDom } = render(<Titlebar />);
    expect(titleDom.querySelector(".qp-pulse-glow")).toBeNull();

    const { container: timeDom } = render(
      <Timeline
        thread={idleThread}
        onRespondExtUi={() => {}}
        onForkToParent={() => {}}
        onReconnect={() => {}}
      />,
    );
    expect(timeDom.querySelector(".qp-pulse-glow")).toBeNull();
  });

  it("enables qp-pulse-glow on Titlebar and Timeline while streaming (thinking)", () => {
    const busyThread = makeThread({
      id: "t-busy",
      stream: { ...createInitialStreamState(), isStreaming: true },
    });
    useThreadStore.setState({
      threads: { "t-busy": busyThread },
      activeThreadId: "t-busy",
    });

    const { container: titleDom } = render(<Titlebar />);
    expect(titleDom.querySelector(".qp-pulse-glow")).not.toBeNull();

    const { container: timeDom } = render(
      <Timeline
        thread={busyThread}
        onRespondExtUi={() => {}}
        onForkToParent={() => {}}
        onReconnect={() => {}}
      />,
    );
    expect(timeDom.querySelector(".qp-pulse-glow")).not.toBeNull();
  });
});
