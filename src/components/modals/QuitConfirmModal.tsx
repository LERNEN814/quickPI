import { AlertTriangle } from "lucide-react";
import { ipc } from "../../lib/ipc";
import { useSettingsStore } from "../../stores/settingsStore";

export function QuitConfirmModal() {
  const { quitConfirmThreads, setQuitConfirmThreads } = useSettingsStore();

  if (!quitConfirmThreads) return null;

  return (
    <div className="fixed inset-0 bg-black/65 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="max-w-sm w-full rounded-2xl border border-amber-400/35 bg-[#0A0F1B] p-5 space-y-4 shadow-2xl">
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-100">
              Active Agent Threads Running
            </h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              {quitConfirmThreads.length}{" "}
              {quitConfirmThreads.length === 1 ? "thread is" : "threads are"}{" "}
              still streaming. Quitting will gracefully shut down all active Pi
              RPC workers.
            </p>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setQuitConfirmThreads(null)}
            className="px-3 py-1.5 rounded-lg text-xs border border-white/15 bg-white/5 hover:bg-white/10 text-slate-200 cursor-pointer"
          >
            Keep Running
          </button>
          <button
            type="button"
            onClick={() => void ipc.quitApp(true)}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-500 text-white hover:bg-rose-400 cursor-pointer"
          >
            Quit quickPI
          </button>
        </div>
      </div>
    </div>
  );
}
