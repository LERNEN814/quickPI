import { ShieldAlert } from "lucide-react";
import { useState } from "react";
import type { ExtensionUiRequest, ExtensionUiResponse } from "../../types/pi";

interface ExtensionUiCardProps {
  request: ExtensionUiRequest;
  onRespond: (response: ExtensionUiResponse) => void;
}

export function ExtensionUiCard({ request, onRespond }: ExtensionUiCardProps) {
  const [textVal, setTextVal] = useState(request.prefill ?? "");

  const cancel = () =>
    onRespond({
      type: "extension_ui_response",
      id: request.id,
      cancelled: true,
    });

  return (
    <div className="rounded-xl border border-amber-400/35 bg-amber-500/8 backdrop-blur-md p-3.5 space-y-2.5 shadow-lg">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-amber-200">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{request.title || "Extension Request"}</span>
        </span>
        <span className="font-mono-code text-[10px] uppercase px-1.5 py-0.5 rounded bg-amber-400/15 text-amber-300">
          {request.method}
        </span>
      </div>

      {request.message && (
        <p className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed select-text">
          {request.message}
        </p>
      )}

      {request.method === "confirm" && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              onRespond({
                type: "extension_ui_response",
                id: request.id,
                confirmed: true,
              })
            }
            className="px-3 py-1 rounded-lg text-xs font-medium bg-emerald-500/25 border border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/35 cursor-pointer transition"
          >
            Allow
          </button>
          <button
            type="button"
            onClick={() =>
              onRespond({
                type: "extension_ui_response",
                id: request.id,
                confirmed: false,
              })
            }
            className="px-3 py-1 rounded-lg text-xs border border-white/15 bg-white/6 text-slate-200 hover:bg-white/12 cursor-pointer transition"
          >
            Deny
          </button>
        </div>
      )}

      {request.method === "select" && (
        <div className="flex flex-wrap items-center gap-1.5">
          {(request.options ?? []).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() =>
                onRespond({
                  type: "extension_ui_response",
                  id: request.id,
                  value: opt,
                })
              }
              className="px-3 py-1 rounded-lg text-xs border border-sky-400/30 bg-sky-500/15 text-sky-100 hover:bg-sky-500/25 cursor-pointer transition"
            >
              {opt}
            </button>
          ))}
          <button
            type="button"
            onClick={cancel}
            className="px-2.5 py-1 rounded-lg text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            Cancel
          </button>
        </div>
      )}

      {(request.method === "input" || request.method === "editor") && (
        <div className="space-y-2">
          {request.method === "editor" ? (
            <textarea
              rows={4}
              value={textVal}
              onChange={(e) => setTextVal(e.target.value)}
              placeholder={request.placeholder || "Enter text..."}
              className="w-full rounded-lg border border-white/15 bg-black/45 p-2 text-xs font-mono-code text-slate-100 focus:outline-none focus:border-sky-400/50"
            />
          ) : (
            <input
              type="text"
              value={textVal}
              onChange={(e) => setTextVal(e.target.value)}
              placeholder={request.placeholder || "Type a value..."}
              className="w-full rounded-lg border border-white/15 bg-black/45 px-2.5 py-1.5 text-xs font-mono-code text-slate-100 focus:outline-none focus:border-sky-400/50"
            />
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                onRespond({
                  type: "extension_ui_response",
                  id: request.id,
                  value: textVal,
                })
              }
              className="px-3 py-1 rounded-lg text-xs font-medium bg-sky-400 text-slate-950 hover:bg-sky-300 cursor-pointer"
            >
              Submit
            </button>
            <button
              type="button"
              onClick={cancel}
              className="px-2.5 py-1 rounded-lg text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
