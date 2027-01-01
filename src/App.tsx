import { FileCode2, GitCommitHorizontal, GitCompareArrows } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Composer } from "./components/composer/Composer";
import { OnboardingView } from "./components/layout/OnboardingView";
import { ResizeHandle } from "./components/layout/ResizeHandle";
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
import { FilesDrawer } from "./components/review/FilesDrawer";
import { SessionTreeDrawer } from "./components/review/SessionTreeDrawer";
import { Timeline } from "./components/stream/Timeline";
import { UpdateCenterPopover } from "./components/updates/UpdateCenterPopover";
import { ipc, onHostEvent } from "./lib/ipc";
import { attachGlobalShortcuts } from "./lib/shortcuts";
import { deriveAgentVisualState } from "./lib/streamReconstructor";
import { useBalanceStore } from "./stores/balanceStore";
import { useSettingsStore } from "./stores/settingsStore";
import { useThreadStore } from "./stores/threadStore";
import { useUpdateStore } from "./stores/updateStore";
import { useWorkspaceStore } from "./stores/workspaceStore";
import type { RightPaneMode } from "./types/quickpi";

export default function App() {
  const {
    config,
    piStatus,
    loaded,
    rightDrawerMode,
    terminalOpen,
    hydrate,
    toggleRightDrawer,
    openRightDrawer,
    closeRightDrawer,
    toggleSidebarCollapsed,
    setSidebarWidth,
    setRightPaneWidth,
    setTerminalHeight,
    toggleTerminal,
    setCommandPaletteOpen,
    setQuitConfirmThreads,
  } = useSettingsStore();
  const { projects, selectedProjectCwd, selectProject, refresh: refreshWorkspace } =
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

  // Keep ConPTY mounted once opened so collapsing the terminal never kills running shells
  const [terminalMounted, setTerminalMounted] = useState(false);
  useEffect(() => {
    if (terminalOpen) setTerminalMounted(true);
  }, [terminalOpen]);

  const activeThread = activeThreadId ? threads[activeThreadId] : null;

  const startupDoneRef = useRef(false);
  useEffect(() => {
    if (startupDoneRef.current) return;
    startupDoneRef.current = true;
    void (async () => {
      await hydrate();
      // Parallelize workspace scan, packages, balance, and outdated check so they never block default thread startup
      void refreshWorkspace();
      void refreshPackages();
      void checkOutdated(false);
      void useBalanceStore.getState().refresh(false);
      void useBalanceStore.getState().loadKeyStatus();

      // Check any startup quickpi:// URI first; otherwise auto-open Default Startup Workspace
      const pending = await ipc.takePendingHandoff().catch(() => null);
      if (pending) {
        if (pending.sessionFile) {
          await openHistoricalSession({
            id: `handoff-${Date.now()}`,
            sessionFile: pending.sessionFile,
            cwd: pending.cwd,
            projectKey: pending.cwd.toLowerCase(),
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
          await createNewThread(pending.cwd);
        }
        void refreshWorkspace();
        return;
      }

      const { config: hydratedCfg, piStatus: hydratedPi } =
        useSettingsStore.getState();
      const defaultWs = hydratedCfg.defaultWorkspace?.trim();
      if (
        defaultWs &&
        hydratedPi?.found &&
        !useThreadStore.getState().activeThreadId
      ) {
        selectProject(defaultWs);
        await createNewThread(defaultWs);
      }
    })();
  }, [
    hydrate,
    refreshWorkspace,
    refreshPackages,
    checkOutdated,
    selectProject,
    openHistoricalSession,
    createNewThread,
  ]);

  // Global keyboard shortcuts
  useEffect(() => {
    return attachGlobalShortcuts({
      onCommandPalette: () =>
        setCommandPaletteOpen(!useSettingsStore.getState().commandPaletteOpen),
      onNewThread: () => {
        const cwd =
          useWorkspaceStore.getState().selectedProjectCwd ??
          useSettingsStore.getState().config.defaultWorkspace ??
          useWorkspaceStore.getState().projects[0]?.cwd;
        if (cwd) void useThreadStore.getState().createNewThread(cwd);
      },
      onToggleSidebar: () => void toggleSidebarCollapsed(),
      onToggleChanges: () => toggleRightDrawer("review"),
      onToggleFiles: () => toggleRightDrawer("files"),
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
    toggleSidebarCollapsed,
    toggleRightDrawer,
    toggleTerminal,
    setQuitConfirmThreads,
  ]);

  // Refresh tree/changes when switching right pane tab or active thread
  useEffect(() => {
    if (rightDrawerMode === "tree" && activeThreadId) {
      void refreshTree(activeThreadId);
    } else if (rightDrawerMode === "review" && activeThreadId) {
      void refreshChanges(activeThreadId);
    }
  }, [rightDrawerMode, activeThreadId, refreshTree, refreshChanges]);

  // Host event listeners
  useEffect(() => {
    let settingsBalanceTimer: ReturnType<typeof setTimeout> | null = null;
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
      onHostEvent("quickpi://sessions-changed", (payload) => {
        void useWorkspaceStore.getState().refresh();
        if (payload?.kind === "settings") {
          void useSettingsStore.getState().refreshInitialPiMetadata();
          if (settingsBalanceTimer) clearTimeout(settingsBalanceTimer);
          settingsBalanceTimer = setTimeout(() => {
            void useBalanceStore.getState().refresh(false);
          }, 2000);
        }
      }),
      onHostEvent("quickpi://tray-new-thread", () => {
        const cwd =
          useWorkspaceStore.getState().selectedProjectCwd ??
          useSettingsStore.getState().config.defaultWorkspace ??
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
      if (settingsBalanceTimer) clearTimeout(settingsBalanceTimer);
      for (const p of unsubs) {
        void p.then((fn) => fn());
      }
    };
  }, [createNewThread, openHistoricalSession, refreshWorkspace]);

  const preset = PARTICLE_PRESETS[config.particlePreset];
  const visualState = activeThread
    ? deriveAgentVisualState(activeThread.stream)
    : "idle";

  const rootTokenStyle = {
    backgroundColor: preset.bg,
    "--qp-bg": preset.bg,
    "--qp-panel": preset.panelBg,
    "--qp-border": preset.border,
    "--qp-accent": preset.accent,
    "--qp-secondary": preset.secondary,
  } as CSSProperties;

  const rightPaneWidth = config.rightPaneWidth ?? 340;
  const terminalHeight = config.terminalHeight ?? 224;
  const terminalCwd =
    activeThread?.cwd ?? selectedProjectCwd ?? projects[0]?.cwd ?? ".";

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

  const rightTabs: Array<{ id: RightPaneMode; label: string; icon: typeof FileCode2 }> = [
    { id: "review", label: "Changes", icon: GitCompareArrows },
    { id: "files", label: "Files", icon: FileCode2 },
    { id: "tree", label: "Tree", icon: GitCommitHorizontal },
  ];

  return (
    <div
      className="relative h-screen w-screen flex flex-col overflow-hidden"
      style={rootTokenStyle}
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
            {!config.sidebarCollapsed && (
              <ResizeHandle
                direction="horizontal"
                ariaLabel="Resize Sidebar"
                onDelta={(dx) =>
                  setSidebarWidth(
                    (useSettingsStore.getState().config.sidebarWidth ?? 248) + dx,
                  )
                }
                onResizeEnd={() =>
                  setSidebarWidth(
                    useSettingsStore.getState().config.sidebarWidth ?? 248,
                    true,
                  )
                }
              />
            )}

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
                      sendPrompt(activeThread.id, msg, imgs, beh)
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
                    to search across all sessions &amp; messages.
                  </p>
                </div>
              )}

              {terminalMounted && (activeThread || selectedProjectCwd || projects[0]) && (
                <>
                  {terminalOpen && (
                    <ResizeHandle
                      direction="vertical"
                      ariaLabel="Resize Terminal Pane"
                      onDelta={(dy) =>
                        setTerminalHeight(
                          (useSettingsStore.getState().config.terminalHeight ??
                            224) - dy,
                        )
                      }
                      onResizeEnd={() =>
                        setTerminalHeight(
                          useSettingsStore.getState().config.terminalHeight ??
                            224,
                          true,
                        )
                      }
                    />
                  )}
                  <TerminalDrawer
                    ptyId={activeThread?.id ?? "global-term"}
                    cwd={terminalCwd}
                    visible={terminalOpen}
                    height={terminalHeight}
                    onOpenExternal={() => void handleOpenExternalTerminal()}
                    onClose={toggleTerminal}
                  />
                </>
              )}
            </main>

            {/* Docked Resizable Tabbed Right Side Pane (Changes | Files | Tree) */}
            {activeThread && rightDrawerMode && (
              <>
                <ResizeHandle
                  direction="horizontal"
                  ariaLabel="Resize Side Pane"
                  onDelta={(dx) =>
                    setRightPaneWidth(
                      (useSettingsStore.getState().config.rightPaneWidth ??
                        340) - dx,
                    )
                  }
                  onResizeEnd={() =>
                    setRightPaneWidth(
                      useSettingsStore.getState().config.rightPaneWidth ?? 340,
                      true,
                    )
                  }
                />
                <aside
                  style={{ width: `${rightPaneWidth}px` }}
                  className="shrink-0 border-l border-white/10 bg-[#080C16]/95 flex flex-col min-h-0 z-10"
                >
                  <div className="px-2 pt-1.5 border-b border-white/8 flex items-center gap-1 shrink-0">
                    {rightTabs.map((tab) => {
                      const Icon = tab.icon;
                      const isActive = rightDrawerMode === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => openRightDrawer(tab.id)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-t-lg text-[11px] font-mono-code border-b-2 transition cursor-pointer ${
                            isActive
                              ? "border-sky-400 text-sky-100 bg-sky-500/10"
                              : "border-transparent text-slate-400 hover:text-slate-200 hover:bg-white/5"
                          }`}
                        >
                          <Icon className="w-3 h-3" />
                          <span>{tab.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {rightDrawerMode === "review" && (
                    <ChangesDrawer
                      embedded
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
                        if (activeThread.attached) {
                          await ipc.threadClose(activeThread.id);
                        }
                        await ipc.ptyKill(activeThread.id).catch(() => {});
                        await ipc.gitRemoveWorktree(
                          activeThread.cwd,
                          force,
                          delBranch,
                        );
                        markWorktreeRemoved(activeThread.id);
                        await refreshWorkspace();
                      }}
                    />
                  )}

                  {rightDrawerMode === "files" && (
                    <FilesDrawer
                      cwd={activeThread.cwd}
                      onClose={closeRightDrawer}
                      onMentionFile={(filePath) => {
                        const cur =
                          useThreadStore.getState().threads[activeThread.id]
                            ?.draft ?? "";
                        const sep = cur && !cur.endsWith(" ") ? " " : "";
                        setDraft(activeThread.id, `${cur}${sep}@${filePath} `);
                      }}
                    />
                  )}

                  {rightDrawerMode === "tree" && (
                    <SessionTreeDrawer
                      embedded
                      tree={activeThread.tree}
                      onClose={closeRightDrawer}
                      onRefresh={() => void refreshTree(activeThread.id)}
                      onFork={(entryId) =>
                        void forkFromEntry(activeThread.id, entryId)
                      }
                      onClone={() => void cloneActiveBranch(activeThread.id)}
                    />
                  )}
                </aside>
              </>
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
