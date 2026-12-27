import { Minimize2 } from "lucide-react";
import { useState } from "react";
import type { SessionStats } from "../../types/pi";

interface ContextPillProps {
  stats: SessionStats | null;
  isCompacting: boolean;
  onCompact: (customInstructions?: string) => void;
}

export function ContextPill({
  stats,
  isCompacting,
  onCompact,
}: ContextPillProps) {
  const [open, setOpen] = useState(false);
  const [instructions, setInstructions] = useState("");
  const pct = stats?.contextUsage?.percent;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={isCompacting}
        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] font-mono-code text-slate-300 cursor-pointer transition disabled:opacity-50"
        title="Context usage — click to compact"
      >
        <Minimize2 className="w-3 h-3 text-indigo-300" />
        <span>
          {isCompacting
            ? "Compacting..."
            : pct != null
              ? `CTX ${Math.round(pct)}%`
              : "Compact"}
        </span>
      </button>

      {open && (
        <div className="absolute bottom-9 right-0 w-72 rounded-xl border border-sky-400/30 bg-[#0A0F1B]/95 backdrop-blur-xl p-3 shadow-2xl space-y-2 z-30">
          <div className="text-xs font-medium text-slate-100">
            Compact Conversation Context
          </div>
          <input
            type="text"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="Optional focus instructions..."
            className="w-full rounded-lg border border-white/15 bg-black/45 px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-sky-400/50"
          />
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="px-2 py-1 rounded text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onCompact(instructions.trim() || undefined);
                setInstructions("");
                setOpen(false);
              }}
              className="px-2.5 py-1 rounded-md text-xs font-medium bg-sky-400 text-slate-950 hover:bg-sky-300 cursor-pointer"
            >
              Compact Now
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
