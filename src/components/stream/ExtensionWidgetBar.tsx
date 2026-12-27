import type { ExtensionWidgetEntry } from "../../lib/streamReconstructor";

interface ExtensionWidgetBarProps {
  widgets: ExtensionWidgetEntry[];
}

export function ExtensionWidgetBar({ widgets }: ExtensionWidgetBarProps) {
  if (widgets.length === 0) return null;
  return (
    <div className="space-y-1.5">
      {widgets.map((w) => (
        <div
          key={w.key}
          className="rounded-lg border border-sky-400/20 bg-[#0A1020]/75 px-3 py-1.5 font-mono-code text-[11px] text-slate-300"
        >
          <div className="text-[10px] uppercase tracking-wider text-sky-300/70 mb-0.5">
            {w.key}
          </div>
          {w.lines.map((line, i) => (
            <div key={i} className="truncate">
              {line}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
