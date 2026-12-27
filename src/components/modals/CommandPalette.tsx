import { Search } from "lucide-react";
import { useState } from "react";
import { useSettingsStore } from "../../stores/settingsStore";
import { useThreadStore } from "../../stores/threadStore";
import { useWorkspaceStore } from "../../stores/workspaceStore";
import type { ParticlePreset } from "../../types/quickpi";
import { PARTICLE_PRESETS } from "../particles/presets";

export function CommandPalette() {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    toggleRightDrawer,
    toggleTerminal,
    setUpdatePopoverOpen,
    setSettingsOpen,
    setParticlePreset,
  } = useSettingsStore();
  const { projects, selectedProjectCwd } = useWorkspaceStore();
  const { createNewThread } = useThreadStore();
  const [query, setQuery] = useState("");

  if (!commandPaletteOpen) return null;

  const cwd = selectedProjectCwd ?? projects[0]?.cwd;

  const actions: Array<{ id: string; label: string; hint?: string; run: () => void }> = [
    {
      id: "new-thread",
      label: "New Agent Thread",
      hint: "Ctrl+N",
      run: () => {
        if (cwd) void createNewThread(cwd);
      },
    },
    {
      id: "new-wt",
      label: "New Isolated Git Worktree Thread",
      run: () => {
        if (cwd) void createNewThread(cwd, { useWorktree: true });
      },
    },
    {
      id: "updates",
      label: "Open Pi & Plugin Update Center",
      run: () => setUpdatePopoverOpen(true),
    },
    {
      id: "changes",
      label: "Toggle Changes Review Drawer",
      hint: "Ctrl+Shift+D",
      run: () => toggleRightDrawer("review"),
    },
    {
      id: "tree",
      label: "Toggle Session Branch Tree",
      hint: "Ctrl+Shift+T",
      run: () => toggleRightDrawer("tree"),
    },
    {
      id: "terminal",
      label: "Toggle ConPTY Terminal Escape Hatch",
      hint: "Ctrl+`",
      run: () => toggleTerminal(),
    },
    {
      id: "settings",
      label: "Open quickPI Settings",
      run: () => setSettingsOpen(true),
    },
    ...(Object.keys(PARTICLE_PRESETS) as ParticlePreset[]).map((p) => ({
      id: `preset-${p}`,
      label: `Particle Theme: ${PARTICLE_PRESETS[p].name}`,
      run: () => void setParticlePreset(p),
    })),
  ];

  const q = query.trim().toLowerCase();
  const filtered = actions.filter((a) => a.label.toLowerCase().includes(q));

  return (
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-start justify-center pt-20 p-4"
      onClick={() => setCommandPaletteOpen(false)}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-sky-400/35 bg-[#0A0F1B]/95 backdrop-blur-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-3.5 py-2.5 border-b border-white/10 flex items-center gap-2">
          <Search className="w-4 h-4 text-sky-400" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setCommandPaletteOpen(false);
              if (e.key === "Enter" && filtered[0]) {
                filtered[0].run();
                setCommandPaletteOpen(false);
                setQuery("");
              }
            }}
            placeholder="Type a command or switch particle theme..."
            className="flex-1 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
        </div>
        <div className="max-h-72 overflow-y-auto qp-scroll p-1.5 space-y-0.5">
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                item.run();
                setCommandPaletteOpen(false);
                setQuery("");
              }}
              className="w-full px-3 py-2 rounded-lg text-left flex items-center justify-between text-xs text-slate-200 hover:bg-sky-500/15 cursor-pointer transition"
            >
              <span>{item.label}</span>
              {item.hint && (
                <span className="font-mono-code text-[10px] text-slate-500">
                  {item.hint}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
