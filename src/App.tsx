import { useEffect } from "react";
import { OnboardingView } from "./components/layout/OnboardingView";
import { Sidebar } from "./components/layout/Sidebar";
import { Titlebar } from "./components/layout/Titlebar";
import { ParticleCanvas } from "./components/particles/ParticleCanvas";
import { PARTICLE_PRESETS } from "./components/particles/presets";
import { onHostEvent } from "./lib/ipc";
import { deriveAgentVisualState } from "./lib/streamReconstructor";
import { useSettingsStore } from "./stores/settingsStore";
import { useThreadStore } from "./stores/threadStore";
import { useUpdateStore } from "./stores/updateStore";
import { useWorkspaceStore } from "./stores/workspaceStore";

export default function App() {
  const { config, piStatus, loaded, hydrate } = useSettingsStore();
  const refreshWorkspace = useWorkspaceStore((s) => s.refresh);
  const activeThreadId = useThreadStore((s) => s.activeThreadId);
  const activeThread = useThreadStore((s) =>
    activeThreadId ? s.threads[activeThreadId] : null,
  );
  const { checkOutdated, refreshPackages } = useUpdateStore();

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
            <main className="flex-1 flex flex-col min-w-0 items-center justify-center text-xs text-slate-400 font-mono-code">
              {activeThread
                ? `Active thread: ${activeThread.title}`
                : "Select a session or click + New Agent Thread (Ctrl+N)"}
            </main>
          </div>
        )}
      </div>
    </div>
  );
}
