import { create } from "zustand";
import { ipc } from "../lib/ipc";
import {
  applyExtensionUiRequest,
  applyRpcEvent,
  createInitialStreamState,
  resolveExtensionUiDialog,
  type ThreadStreamState,
} from "../lib/streamReconstructor";
import type {
  DiscoverableCommand,
  ExtensionUiRequest,
  ExtensionUiResponse,
  ImageContent,
  PiModel,
  RpcSessionEvent,
  SessionStats,
  SessionTreeNode,
  ThinkingLevel,
} from "../types/pi";
import type {
  GitChangesSummary,
  SessionSummary,
  TrustCheckResult,
} from "../types/quickpi";

export interface ThreadRecord {
  id: string;
  cwd: string;
  parentRepoPath: string | null;
  worktreeBranch: string | null;
  worktreeMissing: boolean;
  sessionFile: string | null;
  lastMtimeMs: number;
  title: string;
  attached: boolean;
  needsRestartAfterUpdate: boolean;
  workerExited: { exitCode: number | null; stderrTail: string[] } | null;
  model: PiModel | null;
  availableModels: PiModel[];
  thinkingLevel: ThinkingLevel;
  availableThinkingLevels: ThinkingLevel[];
  commands: DiscoverableCommand[];
  stats: SessionStats | null;
  tree: { nodes: SessionTreeNode[]; leafId: string | null } | null;
  changes: GitChangesSummary | null;
  draft: string;
  stream: ThreadStreamState;
}

export interface PendingTrustPrompt {
  cwd: string;
  check: TrustCheckResult;
  resolve: (choice: { approved: boolean; remember: boolean } | null) => void;
}

interface ThreadStore {
  threads: Record<string, ThreadRecord>;
  activeThreadId: string | null;
  pendingTrust: PendingTrustPrompt | null;
  searchHighlightQuery: string | null;

  setSearchHighlightQuery: (query: string | null) => void;
  openHistoricalSession: (summary: SessionSummary) => Promise<void>;
  createNewThread: (
    cwd: string,
    opts?: { useWorktree?: boolean; slug?: string; forkFrom?: string },
  ) => Promise<string | null>;
  selectThread: (threadId: string) => void;
  ensureAttached: (
    threadId: string,
    extraOpts?: { forkFrom?: string },
  ) => Promise<boolean>;
  detachThread: (threadId: string) => void;
  markWorktreeRemoved: (threadId: string) => void;
  sendPrompt: (
    threadId: string,
    message: string,
    images?: ImageContent[],
    streamingBehavior?: "steer" | "followUp",
  ) => Promise<boolean>;
  runDirectBash: (
    threadId: string,
    command: string,
    excludeFromContext?: boolean,
  ) => Promise<void>;
  clearQueueAndAbort: (threadId: string) => Promise<string>;
  respondExtensionUi: (
    threadId: string,
    response: ExtensionUiResponse,
  ) => Promise<void>;
  setModel: (threadId: string, provider: string, modelId: string) => Promise<void>;
  setThinkingLevel: (threadId: string, level: ThinkingLevel) => Promise<void>;
  compactSession: (threadId: string, customInstructions?: string) => Promise<void>;
  refreshTree: (threadId: string) => Promise<void>;
  refreshChanges: (threadId: string) => Promise<void>;
  forkFromEntry: (threadId: string, entryId: string) => Promise<void>;
  cloneActiveBranch: (threadId: string) => Promise<void>;
  forkMissingWorktreeToParent: (threadId: string) => Promise<void>;
  reconnectExitedWorker: (threadId: string) => Promise<void>;
  setDraft: (threadId: string, draft: string) => void;
  resolveTrustPrompt: (choice: { approved: boolean; remember: boolean } | null) => void;
  markWorkersAfterUpdate: (restartedIdle: string[], busyNeedingRestart: string[]) => void;

  handleRpcEvent: (threadId: string, event: RpcSessionEvent) => void;
  handleExtUiRequest: (threadId: string, req: ExtensionUiRequest) => void;
  handleWorkerExit: (
    threadId: string,
    exitCode: number | null,
    stderrTail: string[],
  ) => void;
}

function makeBlankThread(
  id: string,
  cwd: string,
  title: string,
  overrides: Partial<ThreadRecord> = {},
): ThreadRecord {
  return {
    id,
    cwd,
    parentRepoPath: null,
    worktreeBranch: null,
    worktreeMissing: false,
    sessionFile: null,
    lastMtimeMs: 0,
    title,
    attached: false,
    needsRestartAfterUpdate: false,
    workerExited: null,
    model: null,
    availableModels: [],
    thinkingLevel: "medium",
    availableThinkingLevels: ["off", "low", "medium", "high"],
    commands: [],
    stats: null,
    tree: null,
    changes: null,
    draft: "",
    stream: createInitialStreamState(),
    ...overrides,
  };
}

export function normalizeSessionKey(path: string | null | undefined): string {
  if (!path) return "";
  return path.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
}

const inFlightAttach = new Map<string, Promise<boolean>>();

export const useThreadStore = create<ThreadStore>((set, get) => ({
  threads: {},
  activeThreadId: null,
  pendingTrust: null,
  searchHighlightQuery: null,

  setSearchHighlightQuery: (searchHighlightQuery) => set({ searchHighlightQuery }),

  selectThread: (threadId) => {
    set({ activeThreadId: threadId });
    void get().refreshChanges(threadId);
  },

  detachThread: (threadId) =>
    set((s) => {
      const t = s.threads[threadId];
      if (!t) return s;
      return {
        threads: {
          ...s.threads,
          [threadId]: {
            ...t,
            attached: false,
            stream: { ...t.stream, isStreaming: false, streamingMessage: null },
          },
        },
      };
    }),

  markWorktreeRemoved: (threadId) =>
    set((s) => {
      const t = s.threads[threadId];
      if (!t) return s;
      return {
        threads: {
          ...s.threads,
          [threadId]: {
            ...t,
            attached: false,
            worktreeMissing: true,
            changes: null,
            stream: {
              ...t.stream,
              isStreaming: false,
              streamingMessage: null,
              pendingDialogs: [],
            },
          },
        },
      };
    }),

  openHistoricalSession: async (summary) => {
    const byId = get().threads[summary.id];
    const targetFileKey = normalizeSessionKey(summary.sessionFile);
    const byFile = targetFileKey
      ? Object.values(get().threads).find(
          (t) => normalizeSessionKey(t.sessionFile) === targetFileKey,
        )
      : undefined;
    const existing = byId ?? byFile;
    if (existing) {
      set({ activeThreadId: existing.id });
      void get().refreshChanges(existing.id);
      return;
    }

    const snap = await ipc.readSessionEntries(summary.sessionFile);
    const thread = makeBlankThread(summary.id, snap.cwd, summary.title, {
      sessionFile: snap.sessionFile,
      lastMtimeMs: snap.mtimeMs,
      worktreeBranch: summary.worktreeBranch,
      worktreeMissing: snap.worktreeMissing,
      parentRepoPath: snap.parentRepoPath,
      stream: createInitialStreamState(snap.entries),
    });

    set((s) => ({
      threads: { ...s.threads, [thread.id]: thread },
      activeThreadId: thread.id,
    }));
    void get().refreshChanges(thread.id);
  },

  createNewThread: async (cwd, opts) => {
    let targetCwd = cwd;
    let worktreeBranch: string | null = null;
    let parentRepoPath: string | null = null;

    if (opts?.useWorktree) {
      const meta = await ipc.gitCreateWorktree(cwd, opts.slug || "task");
      targetCwd = meta.worktreePath;
      worktreeBranch = meta.branch;
      parentRepoPath = meta.parentRepoPath;
    }

    const id = `thread-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const thread = makeBlankThread(
      id,
      targetCwd,
      opts?.forkFrom ? "Forked Thread" : "New Thread",
      {
        worktreeBranch,
        parentRepoPath,
      },
    );
    set((s) => ({
      threads: { ...s.threads, [id]: thread },
      activeThreadId: id,
    }));

    // Spawn once directly with forkFrom so trustOverride is never dropped and Pi never double-spawns
    const attached = await get().ensureAttached(id, { forkFrom: opts?.forkFrom });
    if (!attached) return null;

    void get().refreshChanges(id);
    return id;
  },

  ensureAttached: async (threadId, extraOpts) => {
    const existingFlight = inFlightAttach.get(threadId);
    if (existingFlight) return existingFlight;

    const task = (async (): Promise<boolean> => {
      const thread = get().threads[threadId];
      if (!thread || thread.worktreeMissing) return false;
      if (thread.attached && !thread.workerExited) return true;

      // External writer guard: reload entries if file changed externally while idle
      if (thread.sessionFile) {
        try {
          const snap = await ipc.readSessionEntries(thread.sessionFile);
          if (snap.mtimeMs > thread.lastMtimeMs) {
            set((s) => ({
              threads: {
                ...s.threads,
                [threadId]: {
                  ...s.threads[threadId],
                  lastMtimeMs: snap.mtimeMs,
                  stream: createInitialStreamState(snap.entries),
                },
              },
            }));
          }
        } catch {
          // Ignore if session file not yet created
        }
      }

      // QuickPI-owned Project Trust gate (strictly zero writes to ~/.pi/agent/trust.json)
      let trustOverride: boolean | null = null;
      const trustCheck = await ipc.checkProjectTrust(thread.cwd);
      if (trustCheck.status === "needs_prompt") {
        const choice = await new Promise<{ approved: boolean; remember: boolean } | null>(
          (resolve) => {
            set({ pendingTrust: { cwd: thread.cwd, check: trustCheck, resolve } });
          },
        );
        if (!choice) return false;
        trustOverride = choice.approved;
        if (choice.remember) {
          await ipc.saveProjectTrust(thread.cwd, choice.approved);
        }
      }

      await ipc.threadStart({
        threadId,
        cwd: thread.cwd,
        sessionFile: extraOpts?.forkFrom ? null : thread.sessionFile,
        forkFrom: extraOpts?.forkFrom ?? null,
        trustOverride,
      });

      set((s) => ({
        threads: {
          ...s.threads,
          [threadId]: {
            ...s.threads[threadId],
            attached: true,
            workerExited: null,
            needsRestartAfterUpdate: false,
          },
        },
      }));

      await hydrateLiveMetadata(threadId, set, get, Boolean(extraOpts?.forkFrom));
      return true;
    })().finally(() => {
      inFlightAttach.delete(threadId);
    });

    inFlightAttach.set(threadId, task);
    return task;
  },

  sendPrompt: async (threadId, message, images, streamingBehavior) => {
    const ok = await get().ensureAttached(threadId);
    if (!ok) return false;
    const thread = get().threads[threadId];
    const behavior =
      streamingBehavior ?? (thread?.stream.isStreaming ? "steer" : undefined);

    try {
      const res = await ipc.threadSendRpc(threadId, {
        type: "prompt",
        message,
        ...(images && images.length > 0 ? { images } : {}),
        ...(behavior ? { streamingBehavior: behavior } : {}),
      });

      if (!res.success) {
        set((s) => ({
          threads: {
            ...s.threads,
            [threadId]: {
              ...s.threads[threadId],
              stream: {
                ...s.threads[threadId].stream,
                lastError: res.error ?? "Failed to send prompt",
              },
            },
          },
        }));
        return false;
      }
      return true;
    } catch (err) {
      set((s) => ({
        threads: {
          ...s.threads,
          [threadId]: {
            ...s.threads[threadId],
            stream: {
              ...s.threads[threadId].stream,
              lastError: String(err),
            },
          },
        },
      }));
      return false;
    }
  },

  runDirectBash: async (threadId, command, excludeFromContext = false) => {
    const ok = await get().ensureAttached(threadId);
    if (!ok) return;
    await ipc.threadSendRpc(threadId, {
      type: "bash",
      command,
      excludeFromContext,
    });
    void get().refreshChanges(threadId);
  },

  clearQueueAndAbort: async (threadId) => {
    const thread = get().threads[threadId];
    if (!thread?.attached) return "";
    let restored = "";
    try {
      const q = await ipc.threadSendRpc<{ steering?: string[]; followUp?: string[] }>(
        threadId,
        { type: "clear_queue" },
      );
      const parts = [...(q.data?.steering ?? []), ...(q.data?.followUp ?? [])];
      restored = parts.join("\n");
    } catch {
      // Proceed to abort even if clear_queue fails
    }
    await ipc.threadSendRpc(threadId, { type: "abort" });
    if (restored) {
      set((s) => ({
        threads: {
          ...s.threads,
          [threadId]: {
            ...s.threads[threadId],
            draft: s.threads[threadId].draft
              ? `${restored}\n${s.threads[threadId].draft}`
              : restored,
          },
        },
      }));
    }
    return restored;
  },

  respondExtensionUi: async (threadId, response) => {
    await ipc.threadRespondExtUi(threadId, response);
    set((s) => {
      const t = s.threads[threadId];
      if (!t) return s;
      return {
        threads: {
          ...s.threads,
          [threadId]: {
            ...t,
            stream: resolveExtensionUiDialog(t.stream, response.id),
          },
        },
      };
    });
  },

  setModel: async (threadId, provider, modelId) => {
    const ok = await get().ensureAttached(threadId);
    if (!ok) return;
    const res = await ipc.threadSendRpc<PiModel>(threadId, {
      type: "set_model",
      provider,
      modelId,
    });
    if (res.success && res.data) {
      const lvls = await ipc.threadSendRpc<{ levels: ThinkingLevel[] }>(threadId, {
        type: "get_available_thinking_levels",
      });
      set((s) => ({
        threads: {
          ...s.threads,
          [threadId]: {
            ...s.threads[threadId],
            model: res.data ?? s.threads[threadId].model,
            availableThinkingLevels:
              lvls.data?.levels ?? s.threads[threadId].availableThinkingLevels,
          },
        },
      }));
    }
  },

  setThinkingLevel: async (threadId, level) => {
    const ok = await get().ensureAttached(threadId);
    if (!ok) return;
    const res = await ipc.threadSendRpc(threadId, {
      type: "set_thinking_level",
      level,
    });
    if (res.success) {
      set((s) => ({
        threads: {
          ...s.threads,
          [threadId]: { ...s.threads[threadId], thinkingLevel: level },
        },
      }));
    }
  },

  compactSession: async (threadId, customInstructions) => {
    const ok = await get().ensureAttached(threadId);
    if (!ok) return;
    await ipc.threadSendRpc(threadId, {
      type: "compact",
      ...(customInstructions ? { customInstructions } : {}),
    });
    await hydrateStats(threadId, set);
  },

  refreshTree: async (threadId) => {
    const ok = await get().ensureAttached(threadId);
    if (!ok) return;
    const res = await ipc.threadSendRpc<{
      tree: SessionTreeNode[];
      leafId: string | null;
    }>(threadId, { type: "get_tree" });
    if (res.success && res.data) {
      set((s) => ({
        threads: {
          ...s.threads,
          [threadId]: {
            ...s.threads[threadId],
            tree: { nodes: res.data!.tree, leafId: res.data!.leafId },
          },
        },
      }));
    }
  },

  refreshChanges: async (threadId) => {
    const t = get().threads[threadId];
    if (!t || t.worktreeMissing) return;
    try {
      const changes = await ipc.gitGetChanges(t.cwd);
      set((s) => {
        if (!s.threads[threadId]) return s;
        return {
          threads: {
            ...s.threads,
            [threadId]: { ...s.threads[threadId], changes },
          },
        };
      });
    } catch {
      // Ignore non-git or inaccessible dirs
    }
  },

  forkFromEntry: async (threadId, entryId) => {
    const ok = await get().ensureAttached(threadId);
    if (!ok) return;
    const res = await ipc.threadSendRpc<{ text?: string; cancelled?: boolean }>(
      threadId,
      { type: "fork", entryId },
    );
    if (res.success && !res.data?.cancelled) {
      await hydrateLiveMetadata(threadId, set, get, true);
      await get().refreshTree(threadId);
      if (res.data?.text) {
        get().setDraft(threadId, res.data.text);
      }
    }
  },

  cloneActiveBranch: async (threadId) => {
    const ok = await get().ensureAttached(threadId);
    if (!ok) return;
    const res = await ipc.threadSendRpc<{ cancelled?: boolean }>(threadId, {
      type: "clone",
    });
    if (res.success && !res.data?.cancelled) {
      await hydrateLiveMetadata(threadId, set, get, true);
      await get().refreshTree(threadId);
    }
  },

  forkMissingWorktreeToParent: async (threadId) => {
    const t = get().threads[threadId];
    if (!t?.parentRepoPath || !t.sessionFile) return;
    await get().createNewThread(t.parentRepoPath, { forkFrom: t.sessionFile });
  },

  reconnectExitedWorker: async (threadId) => {
    await ipc.threadClose(threadId).catch(() => {});
    set((s) => {
      const t = s.threads[threadId];
      if (!t) return s;
      return {
        threads: {
          ...s.threads,
          [threadId]: { ...t, attached: false, workerExited: null },
        },
      };
    });
    await get().ensureAttached(threadId);
  },

  setDraft: (threadId, draft) =>
    set((s) => {
      const t = s.threads[threadId];
      if (!t) return s;
      return {
        threads: { ...s.threads, [threadId]: { ...t, draft } },
      };
    }),

  resolveTrustPrompt: (choice) => {
    const p = get().pendingTrust;
    if (p) {
      p.resolve(choice);
      set({ pendingTrust: null });
    }
  },

  markWorkersAfterUpdate: (restartedIdle, busyNeedingRestart) =>
    set((s) => {
      const next = { ...s.threads };
      for (const id of restartedIdle) {
        if (next[id]) {
          next[id] = { ...next[id], attached: false, needsRestartAfterUpdate: false };
        }
      }
      for (const id of busyNeedingRestart) {
        if (next[id]) {
          next[id] = { ...next[id], needsRestartAfterUpdate: true };
        }
      }
      return { threads: next };
    }),

  handleRpcEvent: (threadId, event) => {
    set((s) => {
      const t = s.threads[threadId];
      if (!t) return s;
      const nextStream = applyRpcEvent(t.stream, event);
      return {
        threads: {
          ...s.threads,
          [threadId]: {
            ...t,
            title: nextStream.titleOverride ?? t.title,
            thinkingLevel: nextStream.thinkingLevelOverride ?? t.thinkingLevel,
            stream: nextStream,
          },
        },
      };
    });

    if (event.type === "agent_settled") {
      void hydrateStats(threadId, set);
      void get().refreshChanges(threadId);
    }
  },

  handleExtUiRequest: (threadId, req) => {
    set((s) => {
      const t = s.threads[threadId];
      if (!t) return s;
      const nextStream = applyExtensionUiRequest(t.stream, req);
      return {
        threads: {
          ...s.threads,
          [threadId]: {
            ...t,
            title: nextStream.titleOverride ?? t.title,
            draft:
              nextStream.editorPrefill &&
              nextStream.editorPrefill.seq !== t.stream.editorPrefill?.seq
                ? nextStream.editorPrefill.text
                : t.draft,
            stream: nextStream,
          },
        },
      };
    });
  },

  handleWorkerExit: (threadId, exitCode, stderrTail) => {
    set((s) => {
      const t = s.threads[threadId];
      if (!t) return s;
      return {
        threads: {
          ...s.threads,
          [threadId]: {
            ...t,
            attached: false,
            workerExited: { exitCode, stderrTail },
            stream: {
              ...t.stream,
              isStreaming: false,
              streamingMessage: null,
              pendingDialogs: [],
            },
          },
        },
      };
    });
  },
}));

async function hydrateStats(
  threadId: string,
  set: (fn: (s: ThreadStore) => Partial<ThreadStore>) => void,
) {
  try {
    const res = await ipc.threadSendRpc<SessionStats>(threadId, {
      type: "get_session_stats",
    });
    if (res.success && res.data) {
      set((s) => {
        const t = s.threads[threadId];
        if (!t) return s;
        return {
          threads: {
            ...s.threads,
            [threadId]: {
              ...t,
              stats: res.data!,
              sessionFile: res.data!.sessionFile ?? t.sessionFile,
            },
          },
        };
      });
    }
  } catch {
    // Ignore transient stats errors
  }
}

async function hydrateLiveMetadata(
  threadId: string,
  set: (fn: (s: ThreadStore) => Partial<ThreadStore>) => void,
  get: () => ThreadStore,
  forceReloadMessages = false,
) {
  const [stateRes, modelsRes, levelsRes, cmdsRes, statsRes] = await Promise.all([
    ipc.threadSendRpc<{
      model?: PiModel;
      thinkingLevel?: ThinkingLevel;
      sessionFile?: string;
      sessionName?: string;
    }>(threadId, { type: "get_state" }).catch(() => null),
    ipc
      .threadSendRpc<{ models: PiModel[] }>(threadId, {
        type: "get_available_models",
      })
      .catch(() => null),
    ipc
      .threadSendRpc<{ levels: ThinkingLevel[] }>(threadId, {
        type: "get_available_thinking_levels",
      })
      .catch(() => null),
    ipc
      .threadSendRpc<{ commands: DiscoverableCommand[] }>(threadId, {
        type: "get_commands",
      })
      .catch(() => null),
    ipc
      .threadSendRpc<SessionStats>(threadId, { type: "get_session_stats" })
      .catch(() => null),
  ]);

  set((s) => {
    const t = s.threads[threadId];
    if (!t) return s;
    return {
      threads: {
        ...s.threads,
        [threadId]: {
          ...t,
          model: stateRes?.data?.model ?? t.model,
          thinkingLevel: stateRes?.data?.thinkingLevel ?? t.thinkingLevel,
          sessionFile: stateRes?.data?.sessionFile ?? t.sessionFile,
          title: stateRes?.data?.sessionName || t.title,
          availableModels: modelsRes?.data?.models ?? t.availableModels,
          availableThinkingLevels:
            levelsRes?.data?.levels ?? t.availableThinkingLevels,
          commands: cmdsRes?.data?.commands ?? t.commands,
          stats: statsRes?.data ?? t.stats,
        },
      },
    };
  });

  // Ensure historical or forked/cloned messages stay synced
  const t = get().threads[threadId];
  if (t && (forceReloadMessages || t.stream.messages.length === 0)) {
    const msgs = await ipc
      .threadSendRpc<{ messages: unknown[] }>(threadId, { type: "get_messages" })
      .catch(() => null);
    if (msgs?.success && Array.isArray(msgs.data?.messages)) {
      set((s) => ({
        threads: {
          ...s.threads,
          [threadId]: {
            ...s.threads[threadId],
            stream: {
              ...s.threads[threadId].stream,
              messages: msgs.data!.messages as ThreadRecord["stream"]["messages"],
            },
          },
        },
      }));
    }
  }
}
