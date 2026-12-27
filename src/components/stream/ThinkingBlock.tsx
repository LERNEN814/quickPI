import { ChevronDown, ChevronRight, Sparkles } from "lucide-react";
import { useState } from "react";

interface ThinkingBlockProps {
  thinking: string;
  thinkingLevel?: string;
  streaming?: boolean;
}

export function ThinkingBlock({
  thinking,
  thinkingLevel,
  streaming = false,
}: ThinkingBlockProps) {
  const [expanded, setExpanded] = useState(streaming);

  return (
    <div className="rounded-xl border border-white/10 bg-[#0C1220]/70 backdrop-blur-md overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="w-full px-3 py-1.5 flex items-center justify-between text-xs font-mono-code text-slate-300 hover:bg-white/5 cursor-pointer transition"
      >
        <span className="inline-flex items-center gap-1.5">
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
          )}
          <Sparkles
            className={`w-3.5 h-3.5 text-sky-400 ${streaming ? "qp-pulse-glow" : ""}`}
          />
          <span>{streaming ? "Thinking..." : "Thinking trace"}</span>
        </span>
        {thinkingLevel && (
          <span className="text-[10px] uppercase tracking-wider text-sky-300/75">
            {thinkingLevel}
          </span>
        )}
      </button>

      {expanded && (
        <div className="px-3.5 pb-2.5 pt-1 border-t border-white/6 text-xs text-slate-400 whitespace-pre-wrap leading-relaxed select-text max-h-64 overflow-y-auto qp-scroll">
          {thinking || "(redacted reasoning block)"}
        </div>
      )}
    </div>
  );
}
