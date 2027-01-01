import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ModelPicker } from "../../components/composer/ModelPicker";
import { ipc } from "../../lib/ipc";
import { useSettingsStore } from "../settingsStore";
import { useThreadStore } from "../threadStore";

describe("0ms metadata hydration and optimistic model/thinking selection", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useThreadStore.setState({
      threads: {},
      activeThreadId: null,
      pendingTrust: null,
    });
    useSettingsStore.setState({
      initialPiMetadata: {
        source: "cache",
        model: {
          id: "deepseek-v4-pro",
          name: "DeepSeek V4 Pro",
          provider: "cc-switch-deep-seek",
          reasoning: true,
          contextWindow: 1000000,
        },
        availableModels: [
          {
            id: "deepseek-v4-pro",
            name: "DeepSeek V4 Pro",
            provider: "cc-switch-deep-seek",
            reasoning: true,
            contextWindow: 1000000,
          },
          {
            id: "deepseek-flash",
            name: "DeepSeek Flash",
            provider: "cc-switch-deep-seek",
            reasoning: true,
            contextWindow: 1000000,
          },
        ],
        thinkingLevel: "high",
        availableThinkingLevels: ["off", "high", "max"],
        commands: [{ name: "plan", description: "Plan", source: "skill" }],
      },
    });
  });

  it("seeds blank thread immediately with initialPiMetadata models and thinking levels before RPC responds", async () => {
    let releaseStart!: () => void;
    vi.spyOn(ipc, "checkProjectTrust").mockResolvedValue({
      status: "no_protected_resources",
      canonicalPath: "e:\\project\\quickpi\\workspace",
      source: null,
      resources: [],
    });
    vi.spyOn(ipc, "threadStart").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          releaseStart = resolve;
        }),
    );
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

    // Kick off createNewThread without awaiting RPC attach
    const createPromise = useThreadStore
      .getState()
      .createNewThread("E:\\Project\\quickPI\\workspace");

    // Immediately (0ms, before threadStart resolves!), active thread has real models & levels
    const tid = useThreadStore.getState().activeThreadId!;
    expect(tid).toBeTruthy();
    const t = useThreadStore.getState().threads[tid];
    expect(t.model?.id).toBe("deepseek-v4-pro");
    expect(t.availableModels).toHaveLength(2);
    expect(t.thinkingLevel).toBe("high");
    expect(t.availableThinkingLevels).toEqual(["off", "high", "max"]);

    // Clean up pending promise
    vi.spyOn(ipc, "threadSendRpc").mockResolvedValue({
      type: "response",
      command: "ok",
      success: true,
      data: {},
    });
    vi.spyOn(ipc, "saveCachedPiMetadata").mockResolvedValue(undefined);
    await waitFor(() => expect(releaseStart).toBeTypeOf("function"));
    releaseStart();
    await createPromise;
  });

  it("preserves optimistic model & thinking selection made while attaching and syncs via RPC after get_state", async () => {
    let releaseStart!: () => void;
    vi.spyOn(ipc, "checkProjectTrust").mockResolvedValue({
      status: "no_protected_resources",
      canonicalPath: "e:\\project\\quickpi\\workspace",
      source: null,
      resources: [],
    });
    vi.spyOn(ipc, "threadStart").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          releaseStart = resolve;
        }),
    );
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
    vi.spyOn(ipc, "saveCachedPiMetadata").mockResolvedValue(undefined);

    const rpcCalls: Array<Record<string, unknown>> = [];
    vi.spyOn(ipc, "threadSendRpc").mockImplementation(async (_tid, cmd) => {
      const c = cmd as Record<string, unknown>;
      rpcCalls.push(c);
      if (c.type === "get_state") {
        // Stale server default before user's optimistic switch
        return {
          type: "response",
          command: "get_state",
          success: true,
          data: {
            model: {
              id: "deepseek-v4-pro",
              name: "DeepSeek V4 Pro",
              provider: "cc-switch-deep-seek",
              reasoning: true,
            },
            thinkingLevel: "high",
          },
        };
      }
      if (c.type === "get_available_models") {
        return {
          type: "response",
          command: "get_available_models",
          success: true,
          data: {
            models:
              useSettingsStore.getState().initialPiMetadata?.availableModels ??
              [],
          },
        };
      }
      if (c.type === "get_available_thinking_levels") {
        return {
          type: "response",
          command: "get_available_thinking_levels",
          success: true,
          data: { levels: ["off", "high", "max"] },
        };
      }
      if (c.type === "set_model") {
        return {
          type: "response",
          command: "set_model",
          success: true,
          data: {
            id: c.modelId,
            name: "DeepSeek Flash",
            provider: c.provider,
            reasoning: true,
          },
        };
      }
      return {
        type: "response",
        command: String(c.type),
        success: true,
        data: {},
      };
    });

    const createPromise = useThreadStore
      .getState()
      .createNewThread("E:\\Project\\quickPI\\workspace");
    const tid = useThreadStore.getState().activeThreadId!;

    // User switches model & thinking level BEFORE threadStart finishes
    const setModelPromise = useThreadStore
      .getState()
      .setModel(tid, "cc-switch-deep-seek", "deepseek-flash");
    const setThinkPromise = useThreadStore
      .getState()
      .setThinkingLevel(tid, "max");

    // Optimistic UI already shows user's choice immediately
    expect(useThreadStore.getState().threads[tid].model?.id).toBe(
      "deepseek-flash",
    );
    expect(useThreadStore.getState().threads[tid].thinkingLevel).toBe("max");

    await waitFor(() => expect(releaseStart).toBeTypeOf("function"));
    releaseStart();
    await Promise.all([createPromise, setModelPromise, setThinkPromise]);

    // Stale get_state must NOT have reverted user's picks, and RPC synced both
    await waitFor(() => {
      expect(useThreadStore.getState().threads[tid].model?.id).toBe(
        "deepseek-flash",
      );
      expect(useThreadStore.getState().threads[tid].thinkingLevel).toBe("max");
      expect(
        rpcCalls.some(
          (c) => c.type === "set_model" && c.modelId === "deepseek-flash",
        ),
      ).toBe(true);
      expect(
        rpcCalls.some(
          (c) => c.type === "set_thinking_level" && c.level === "max",
        ),
      ).toBe(true);
    });
  });

  it("focuses existing untouched blank draft thread for the same cwd instead of spawning a duplicate worker", async () => {
    vi.spyOn(ipc, "checkProjectTrust").mockResolvedValue({
      status: "no_protected_resources",
      canonicalPath: "e:\\project\\quickpi\\workspace",
      source: null,
      resources: [],
    });
    const startSpy = vi.spyOn(ipc, "threadStart").mockResolvedValue(undefined);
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
    vi.spyOn(ipc, "saveCachedPiMetadata").mockResolvedValue(undefined);

    const id1 = await useThreadStore
      .getState()
      .createNewThread("E:\\Project\\quickPI\\workspace");
    const id2 = await useThreadStore
      .getState()
      .createNewThread("e:/project/quickpi/workspace/");

    expect(id2).toBe(id1);
    expect(startSpy).toHaveBeenCalledTimes(1);
  });

  it("renders subtle connecting indicator in ModelPicker while attaching without disabling selects", () => {
    render(
      <ModelPicker
        model={{
          id: "deepseek-v4-pro",
          name: "DeepSeek V4 Pro",
          provider: "cc-switch-deep-seek",
        }}
        availableModels={[
          {
            id: "deepseek-v4-pro",
            name: "DeepSeek V4 Pro",
            provider: "cc-switch-deep-seek",
          },
        ]}
        thinkingLevel="high"
        availableThinkingLevels={["off", "high", "max"]}
        attaching
        onSelectModel={vi.fn()}
        onSelectThinking={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Connecting Pi worker")).toBeInTheDocument();
    expect(screen.getByLabelText("Model")).not.toBeDisabled();
    expect(screen.getByLabelText("Thinking level")).not.toBeDisabled();
  });

  it("resolves ensureAttached after Fast Tier without blocking on slow get_commands and never clobbers live messages", async () => {
    vi.spyOn(ipc, "checkProjectTrust").mockResolvedValue({
      status: "no_protected_resources",
      canonicalPath: "e:\\project\\quickpi\\workspace",
      source: null,
      resources: [],
    });
    vi.spyOn(ipc, "threadStart").mockResolvedValue(undefined);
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
    vi.spyOn(ipc, "saveCachedPiMetadata").mockResolvedValue(undefined);

    let releaseCommands!: () => void;
    let getMessagesCalled = false;
    vi.spyOn(ipc, "threadSendRpc").mockImplementation(async (_tid, cmd) => {
      const c = cmd as Record<string, unknown>;
      if (c.type === "get_commands") {
        await new Promise<void>((r) => {
          releaseCommands = r;
        });
        return {
          type: "response",
          command: "get_commands",
          success: true,
          data: { commands: [{ name: "plan", source: "skill" }] },
        };
      }
      if (c.type === "get_messages") {
        getMessagesCalled = true;
        return {
          type: "response",
          command: "get_messages",
          success: true,
          data: { messages: [] },
        };
      }
      if (c.type === "get_available_models") {
        return {
          type: "response",
          command: "get_available_models",
          success: true,
          data: {
            models:
              useSettingsStore.getState().initialPiMetadata?.availableModels ??
              [],
          },
        };
      }
      if (c.type === "get_available_thinking_levels") {
        return {
          type: "response",
          command: "get_available_thinking_levels",
          success: true,
          data: { levels: ["off", "high", "max"] },
        };
      }
      return {
        type: "response",
        command: String(c.type),
        success: true,
        data: {},
      };
    });

    // Must resolve even while get_commands has NOT resolved yet
    const tid = await useThreadStore
      .getState()
      .createNewThread("E:\\Project\\quickPI\\workspace");
    expect(tid).toBeTruthy();
    expect(useThreadStore.getState().threads[tid!].attaching).toBe(false);
    expect(getMessagesCalled).toBe(false);

    releaseCommands?.();
  });

  it("clamps thinkingLevel when switching to non-reasoning model and clears pending overrides on failed RPC", async () => {
    vi.spyOn(ipc, "checkProjectTrust").mockResolvedValue({
      status: "no_protected_resources",
      canonicalPath: "e:\\project\\quickpi\\workspace",
      source: null,
      resources: [],
    });
    vi.spyOn(ipc, "threadStart").mockResolvedValue(undefined);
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
    vi.spyOn(ipc, "saveCachedPiMetadata").mockResolvedValue(undefined);

    const nonReasoningModel = {
      id: "deepseek-chat",
      name: "DeepSeek Chat",
      provider: "cc-switch-deep-seek",
      reasoning: false,
    };

    vi.spyOn(ipc, "threadSendRpc").mockImplementation(async (_tid, cmd) => {
      const c = cmd as Record<string, unknown>;
      if (c.type === "get_available_models") {
        return {
          type: "response",
          command: "get_available_models",
          success: true,
          data: {
            models: [
              ...(useSettingsStore.getState().initialPiMetadata
                ?.availableModels ?? []),
              nonReasoningModel,
            ],
          },
        };
      }
      if (c.type === "set_model") {
        return {
          type: "response",
          command: "set_model",
          success: true,
          data: nonReasoningModel,
        };
      }
      if (c.type === "get_available_thinking_levels") {
        return {
          type: "response",
          command: "get_available_thinking_levels",
          success: true,
          data: { levels: ["off"] },
        };
      }
      if (c.type === "set_thinking_level") {
        return {
          type: "response",
          command: "set_thinking_level",
          success: false,
          error: "unsupported thinking level",
        };
      }
      return {
        type: "response",
        command: String(c.type),
        success: true,
        data: {},
      };
    });

    const tid = (await useThreadStore
      .getState()
      .createNewThread("E:\\Project\\quickPI\\workspace"))!;

    // Switch to non-reasoning model -> thinkingLevel must clamp from "high" to "off"
    await useThreadStore
      .getState()
      .setModel(tid, "cc-switch-deep-seek", "deepseek-chat");
    expect(useThreadStore.getState().threads[tid].availableThinkingLevels).toEqual([
      "off",
    ]);
    expect(useThreadStore.getState().threads[tid].thinkingLevel).toBe("off");

    // Failed set_thinking_level must clear pendingThinkingOverride and revert thinkingLevel
    await useThreadStore.getState().setThinkingLevel(tid, "max");
    expect(
      useThreadStore.getState().threads[tid].pendingThinkingOverride,
    ).toBeNull();
    expect(useThreadStore.getState().threads[tid].thinkingLevel).toBe("off");
  });
});
