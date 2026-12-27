import { useEffect } from "react";
import { Composer } from "./components/composer/Composer";
import { OnboardingView } from "./components/layout/OnboardingView";
import { Sidebar } from "./components/layout/Sidebar";
import { TerminalDrawer } from "./components/layout/TerminalDrawer";
import { Titlebar } from "./components/layout/Titlebar";
import { CommandPalette } from "./components/modals/CommandPalette";
import { ProjectTrustModal } from "./components/modals/ProjectTrustModal";
import { QuitConfirmModal } from "./components/modals/QuitConfirmModal";
import { SettingsModal } from "./components/modals/SettingsModal";
import { ParticleCanvas } from "./components/particles/ParticleCanvas";
import { PARTICLE_PRESETS } from "./components/particles/presets";
import { ChangesDrawer } from "./components/review/ChangesDrawer";
import { SessionTreeDrawer } from "./components/review/SessionTreeDrawer";
import { Timeline } from "./components/stream/Timeline";
import { UpdateCenterPopover } from "./components/updates/UpdateCenterPopover";
import { ipc, onHostEvent } from "./lib/ipc";
import { attachGlobalShortcuts } from "./lib/shortcuts";
import { deriveAgentVisualState } from "./lib/streamReconstructor";
import { useSettingsStore } from "./stores/settingsStore";
import { useThreadStore } from "./stores/threadStore";
import { useUpdateStore } from "./stores/updateStore";
import { useWorkspaceStore } from "./stores/workspaceStore";

export default function App() {
  const {
    config,
    piStatus,
    loaded,
    rightDrawerMode,
    terminalOpen,
    hydrate,
    toggleRightDrawer,
    closeRightDrawer,
    toggleTerminal,
    setCommandPaletteOpen,
    setQuitConfirmThreads,
  } = useSettingsStore();
  const { projects, selectedProjectCwd, refresh: refreshWorkspace } =
    useWorkspaceStore();
  const {
    threads,
    activeThreadId,
    pendingTrust,
    createNewThread,
    openHistoricalSession,
    setDraft,
    sendPrompt,
    runDirectBash,
    clearQueueAndAbort,
    respondExtensionUi,
    setModel,
    setThinkingLevel,
    compactSession,
    refreshTree,
    refreshChanges,
    forkFromEntry,
    cloneActiveBranch,
    forkMissingWorktreeToParent,
    reconnectExitedWorker,
    detachThread,
    markWorktreeRemoved,
    resolveTrustPrompt,
  } = useThreadStore();
  const { checkOutdated, refreshPackages } = useUpdateStore();

  const activeThread = activeThreadId ? threads[activeThreadId] : null;

  useEffect(() => {
    void (async () => {
      await hydrate();
      await refreshWorkspace();
      void refreshPackages();
      void checkOutdated(false);
    })();
  }, [hydrate, refreshWorkspace, refreshPackages, checkOutdated]);

  // Global keyboard shortcuts
  useEffect(() => {
    return attachGlobalShortcuts({
      onCommandPalette: () =>
        setCommandPaletteOpen(!useSettingsStore.getState().commandPaletteOpen),
      onNewThread: () => {
        const cwd =
          useWorkspaceStore.getState().selectedProjectCwd ??
          useWorkspaceStore.getState().projects[0]?.cwd;
        if (cwd) void useThreadStore.getState().createNewThread(cwd);
      },
      onToggleChanges: () => toggleRightDrawer("review"),
      onToggleTree: () => {
        toggleRightDrawer("tree");
        const tid = useThreadStore.getState().activeThreadId;
        if (tid) void useThreadStore.getState().refreshTree(tid);
      },
      onToggleTerminal: () => toggleTerminal(),
      onQuit: () => {
        void ipc.quitApp(false).then((streaming) => {
          if (streaming.length > 0) setQuitConfirmThreads(streaming);
        });
      },
    });
  }, [
    setCommandPaletteOpen,
    toggleRightDrawer,
    toggleTerminal,
    setQuitConfirmThreads,
  ]);

  // Refresh tree when opening tree drawer
  useEffect(() => {
    if (rightDrawerMode === "tree" && activeThreadId) {
      void refreshTree(activeThreadId);
    } else if (rightDrawerMode === "review" && activeThreadId) {
      void refreshChanges(activeThreadId);
    }
  }, [rightDrawerMode, activeThreadId, refreshTree, refreshChanges]);

  // Host event listeners
  useEffect(() => {
    const unsubs: Array<Promise<() => void>> = [
      onHostEvent("quickpi://rpc-event", ({ threadId, event }) => {
        useThreadStore.getState().handleRpcEvent(threadId, event);
      }),
      onHostEvent("quickpi://ext-ui", ({ threadId, request }) => {
        useThreadStore.getState().handleExtUiRequest(threadId, request);
      }),
      onHostEvent(
        "quickpi://worker-exit",
        ({ threadId, exitCode, stderrTail }) => {
          useThreadStore
            .getState()
            .handleWorkerExit(threadId, exitCode, stderrTail);
        },
      ),
      onHostEvent("quickpi://update-log", (ev) => {
        useUpdateStore.getState().appendLog(ev);
      }),
      onHostEvent("quickpi://sessions-changed", () => {
        void useWorkspaceStore.getState().refresh();
      }),
      onHostEvent("quickpi://tray-new-thread", () => {
        const cwd =
          useWorkspaceStore.getState().selectedProjectCwd ??
          useWorkspaceStore.getState().projects[0]?.cwd;
        if (cwd) void useThreadStore.getState().createNewThread(cwd);
      }),
      onHostEvent("quickpi://quit-requested", ({ streamingThreadIds }) => {
        useSettingsStore.getState().setQuitConfirmThreads(streamingThreadIds);
      }),
      onHostEvent("quickpi://handoff-open", (payload) => {
        void handleHandoffPayload(payload);
      }),
    ];

    // Pull any startup quickpi:// URI buffered before React mounted (zero 600ms sleep race)
    void ipc.takePendingHandoff().then((payload) => {
      if (payload) void handleHandoffPayload(payload);
    });

    async function handleHandoffPayload(payload: {
      cwd: string;
      sessionFile: string | null;
      newSession: boolean;
    }) {
      if (payload.sessionFile) {
        await openHistoricalSession({
          id: `handoff-${Date.now()}`,
          sessionFile: payload.sessionFile,
          cwd: payload.cwd,
          projectKey: payload.cwd.toLowerCase(),
          title: "Terminal Handoff",
          timestamp: new Date().toISOString(),
          mtimeMs: Date.now(),
          messageCount: 0,
          worktreeBranch: null,
          worktreePath: null,
          worktreeMissing: false,
          parentRepoPath: null,
        });
      } else {
        await createNewThread(payload.cwd);
      }
      void refreshWorkspace();
    }

    return () => {
      for (const p of unsubs) {
        void p.then((fn) => fn());
      }
    };
  }, [createNewThread, openHistoricalSession, refreshWorkspace]);

  const preset = PARTICLE_PRESETS[config.particlePreset];
  const visualState = activeThread
    ? deriveAgentVisualState(activeThread.stream)
    : "idle";

  const handleOpenExternalTerminal = async () => {
    if (!activeThread) return;
    if (
      activeThread.stream.isStreaming &&
      !window.confirm(
        "This thread is actively streaming. Detach Pi RPC worker and open the session in an external terminal?",
      )
    ) {
      return;
    }
    await ipc.openInExternalTerminal(
      activeThread.attached ? activeThread.id : null,
      activeThread.cwd,
      activeThread.sessionFile,
    );
    detachThread(activeThread.id);
  };

  return (
    <div
      className="relative h-screen w-screen flex flex-col overflow-hidden"
      style={{ backgroundColor: preset.bg }}
    >
      <ParticleCanvas
        preset={config.particlePreset}
        visualState={visualState}
        reducedMotionOverride={config.reducedMotionOverride}
      />

      <div className="relative z-10 flex flex-col h-full min-h-0">
        <Titlebar />
        {loaded && piStatus && !piStatus.found ? (
          <OnboardingView />
        ) : (
          <div className="flex flex-1 min-h-0 relative">
            <Sidebar />

            <main className="flex-1 flex flex-col min-w-0 min-h-0">
              {activeThread ? (
                <>
                  <Timeline
                    thread={activeThread}
                    onRespondExtUi={(resp) =>
                      void respondExtensionUi(activeThread.id, resp)
                    }
                    onForkToParent={() =>
                      void forkMissingWorktreeToParent(activeThread.id)
                    }
                    onReconnect={() => void reconnectExitedWorker(activeThread.id)}
                  />
                  <Composer
                    thread={activeThread}
                    onDraftChange={(d) => setDraft(activeThread.id, d)}
                    onSendPrompt={(msg, imgs, beh) =>
                      void sendPrompt(activeThread.id, msg, imgs, beh)
                    }
                    onRunBash={(cmd, exc) =>
                      void runDirectBash(activeThread.id, cmd, exc)
                    }
                    onClearQueueAndAbort={() =>
                      void clearQueueAndAbort(activeThread.id)
                    }
                    onSelectModel={(prov, mid) =>
                      void setModel(activeThread.id, prov, mid)
                    }
                    onSelectThinking={(lvl) =>
                      void setThinkingLevel(activeThread.id, lvl)
                    }
                    onCompact={(inst) =>
                      void compactSession(activeThread.id, inst)
                    }
                    onToggleTerminal={toggleTerminal}
                  />
                </>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
                  <div className="font-mono-code text-xs uppercase tracking-[0.2em] text-sky-300/80">
                    quickPI · Agentic Development Environment
                  </div>
                  <p className="text-sm text-slate-300 max-w-md">
                    Pick a Pi session from the sidebar or start a new agent
                    thread (
                    <span className="font-mono-code text-sky-300">Ctrl+N</span>
                    ). Press{" "}
                    <span className="font-mono-code text-sky-300">Ctrl+K</span>{" "}
                    for commands &amp; particle themes.
                  </p>
                </div>
              )}

              {terminalOpen && (activeThread || selectedProjectCwd || projects[0]) && (
                <TerminalDrawer
                  ptyId={activeThread?.id ?? "global-term"}
                  cwd={
                    activeThread?.cwd ??
                    selectedProjectCwd ??
                    projects[0]?.cwd ??
                    "."
                  }
                  onOpenExternal={() => void handleOpenExternalTerminal()}
                  onClose={toggleTerminal}
                />
              )}
            </main>

            {activeThread && rightDrawerMode === "review" && (
              <ChangesDrawer
                cwd={activeThread.cwd}
                changes={activeThread.changes}
                onClose={closeRightDrawer}
                onRefresh={() => void refreshChanges(activeThread.id)}
                onAskAiCommitMerge={() => {
                  const prompt = activeThread.worktreeBranch
                    ? `Review our changes on ${activeThread.worktreeBranch}, commit them cleanly, and merge back into ${activeThread.changes?.baseRef ?? "main"}.`
                    : "Review all current changes and commit them with a clear commit message.";
                  setDraft(activeThread.id, prompt);
                }}
                onOpenTerminal={() => void handleOpenExternalTerminal()}
                onRemoveWorktree={async (force, delBranch) => {
                  // Close active RPC worker and any embedded PTY in this worktree first so Windows releases CWD locks
                  if (activeThread.attached) {
                    await ipc.threadClose(activeThread.id);
                  }
                  await ipc.ptyKill(activeThread.id).catch(() => {});
                  await ipc.gitRemoveWorktree(activeThread.cwd, force, delBranch);
                  markWorktreeRemoved(activeThread.id);
                  await refreshWorkspace();
                }}
              />
            )}

            {activeThread && rightDrawerMode === "tree" && (
              <SessionTreeDrawer
                tree={activeThread.tree}
                onClose={closeRightDrawer}
                onRefresh={() => void refreshTree(activeThread.id)}
                onFork={(entryId) => void forkFromEntry(activeThread.id, entryId)}
                onClone={() => void cloneActiveBranch(activeThread.id)}
              />
            )}
          </div>
        )}
      </div>

      {/* Overlays & Modals */}
      <UpdateCenterPopover />
      <CommandPalette />
      <SettingsModal />
      <QuitConfirmModal />
      {pendingTrust && (
        <ProjectTrustModal
          cwd={pendingTrust.cwd}
          resources={pendingTrust.check.resources}
          onResolve={resolveTrustPrompt}
        />
      )}
    </div>
  );
}
