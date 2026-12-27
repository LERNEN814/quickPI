import { open } from "@tauri-apps/plugin-dialog";
import { FolderSearch, RefreshCw, Terminal } from "lucide-react";
import { useSettingsStore } from "../../stores/settingsStore";

export function OnboardingView() {
  const { piStatus, setPiExecutablePath, refreshPiStatus } = useSettingsStore();

  const handlePickBinary = async () => {
    try {
      const picked = await open({ multiple: false, directory: false });
      if (typeof picked === "string" && picked) {
        await setPiExecutablePath(picked);
      }
    } catch {
      // Cancelled
    }
  };

  return (
    <div className="flex-1 flex items-center justify-center p-8 z-10">
      <div className="max-w-lg w-full rounded-2xl border border-sky-400/25 bg-[#0A0F1B]/90 backdrop-blur-xl p-6 space-y-4 shadow-2xl">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-300">
            <Terminal className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-sm font-semibold text-slate-100">
              Pi Coding Agent CLI Not Found
            </h1>
            <p className="text-xs text-slate-400">
              quickPI is a non-invasive desktop shell that drives your local Pi
              CLI over RPC without bundling its own copy.
            </p>
          </div>
        </div>

        <div className="rounded-xl bg-black/45 border border-white/10 p-3 font-mono-code text-xs text-sky-200 space-y-1">
          <div className="text-slate-400 text-[11px]">
            # Install Pi Coding Agent globally, then click Recheck:
          </div>
          <div>npm install -g @earendil-works/pi-coding-agent</div>
        </div>

        {piStatus?.error && (
          <p className="text-xs font-mono-code text-amber-300/90">
            {piStatus.error}
          </p>
        )}

        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => void refreshPiStatus()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-400 text-slate-950 hover:bg-sky-300 cursor-pointer transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Recheck Pi CLI
          </button>
          <button
            type="button"
            onClick={handlePickBinary}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-white/15 bg-white/5 text-slate-200 hover:bg-white/10 cursor-pointer transition"
          >
            <FolderSearch className="w-3.5 h-3.5" />
            Locate Pi Binary Manually
          </button>
        </div>
      </div>
    </div>
  );
}
