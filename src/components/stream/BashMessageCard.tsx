import { Terminal } from "lucide-react";
import type { BashExecutionMessage } from "../../types/pi";

interface BashMessageCardProps {
  message: BashExecutionMessage;
}

export function BashMessageCard({ message }: BashMessageCardProps) {
  const ok = !message.cancelled && (message.exitCode ?? 0) === 0;
  return (
    <div className="rounded-xl border border-white/10 bg-[#050810]/85 overflow-hidden font-mono-code text-xs">
      <div className="px-3 py-1.5 border-b border-white/8 flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-slate-200 truncate">
          <Terminal className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="truncate">$ {message.command}</span>
        </span>
        <span
          className={`text-[11px] shrink-0 ${
            ok ? "text-emerald-400" : "text-rose-400"
          }`}
        >
          {message.cancelled ? "cancelled" : `exit ${message.exitCode ?? 0}`}
        </span>
      </div>
      {message.output && (
        <pre className="p-3 text-[11px] text-slate-300 overflow-x-auto max-h-52 qp-scroll m-0 select-text">
          {message.output}
        </pre>
      )}
    </div>
  );
}
