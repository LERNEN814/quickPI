import { ShieldAlert } from "lucide-react";
import { useState } from "react";

interface ProjectTrustModalProps {
  cwd: string;
  resources: string[];
  onResolve: (choice: { approved: boolean; remember: boolean } | null) => void;
}

export function ProjectTrustModal({
  cwd,
  resources,
  onResolve,
}: ProjectTrustModalProps) {
  const [remember, setRemember] = useState(true);

  return (
    <div className="fixed inset-0 bg-black/65 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="max-w-md w-full rounded-2xl border border-amber-400/35 bg-[#0A0F1B] p-5 space-y-4 shadow-2xl">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300 shrink-0">
            <ShieldAlert className="w-4 h-4" />
          </div>
          <div className="space-y-1 min-w-0">
            <h2 className="text-sm font-semibold text-slate-100">
              Project Trust Confirmation
            </h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              This project defines local Pi configuration or extensions that execute
              when loaded. Your decision is stored only in quickPI&apos;s app config
              (never modifying <span className="font-mono-code">~/.pi/agent/</span>).
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-white/10 bg-black/40 p-3 space-y-1.5 font-mono-code text-xs">
          <div className="text-slate-400 truncate" title={cwd}>
            {cwd}
          </div>
          <ul className="space-y-1 text-amber-200 list-disc pl-4">
            {resources.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="accent-sky-400"
          />
          <span>Remember decision in quickPI for this directory</span>
        </label>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => onResolve(null)}
            className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onResolve({ approved: false, remember })}
            className="px-3 py-1.5 rounded-lg text-xs border border-white/15 bg-white/5 hover:bg-white/10 text-slate-200 cursor-pointer"
          >
            Run Without Project Extensions
          </button>
          <button
            type="button"
            onClick={() => onResolve({ approved: true, remember })}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-400 text-slate-950 hover:bg-sky-300 cursor-pointer"
          >
            Trust Project
          </button>
        </div>
      </div>
    </div>
  );
}
