import { useEffect } from "react";
import { Composer } from "./components/composer/Composer";
import { OnboardingView } from "./components/layout/OnboardingView";
import { Sidebar } from "./components/layout/Sidebar";
import { Titlebar } from "./components/layout/Titlebar";
import { ParticleCanvas } from "./components/particles/ParticleCanvas";
import { PARTICLE_PRESETS } from "./components/particles/presets";
import { Timeline } from "./components/stream/Timeline";
import { onHostEvent } from "./lib/ipc";
import { deriveAgentVisualState } from "./lib/streamReconstructor";
import { useSettingsStore } from "./stores/settingsStore";
import { useThreadStore } from "./stores/threadStore";
import { useUpdateStore } from "./stores/updateStore";
import { useWorkspaceStore } from "./stores/workspaceStore";

export default function App() {
  const { config, piStatus, loaded, hydrate, toggleTerminal } =
    useSettingsStore();
  const refreshWorkspace = useWorkspaceStore((s) => s.refresh);
  const {
    threads,
    activeThreadId,
    setDraft,
    sendPrompt,
    runDirectBash,
    clearQueueAndAbort,
    respondExtensionUi,
    setModel,
    setThinkingLevel,
    compactSession,
    forkMissingWorktreeToParent,
    reconnectExitedWorker,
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
      onHostEvent("quickpi://quit-requested", ({ streamingThreadIds }) => {
        useSettingsStore.getState().setQuitConfirmThreads(streamingThreadIds);
      }),
    ];
    return () => {
      for (const p of unsubs) {
        void p.then((fn) => fn());
      }
    };
  }, []);

  const preset = PARTICLE_PRESETS[config.particlePreset];
  const visualState = activeThread
    ? deriveAgentVisualState(activeThread.stream)
    : "idle";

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
                    Pick a historical Pi session from the sidebar or start a new
                    agent thread (<span className="font-mono-code text-sky-300">Ctrl+N</span>).
                  </p>
                </div>
              )}
            </main>
          </div>
        )}
      </div>
    </div>
  );
}
