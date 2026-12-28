import { MessageSquareText, Search, Sparkles, Terminal } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ipc } from "../../lib/ipc";
import { useSettingsStore } from "../../stores/settingsStore";
import { useThreadStore } from "../../stores/threadStore";
import { useWorkspaceStore } from "../../stores/workspaceStore";
import type { ParticlePreset, SessionSearchHit } from "../../types/quickpi";
import { PARTICLE_PRESETS } from "../particles/presets";

interface PaletteItem {
  id: string;
  group: "command" | "session" | "message";
  label: string;
  sublabel?: string;
  hint?: string;
  run: () => void;
}

export function CommandPalette() {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    toggleRightDrawer,
    toggleSidebarCollapsed,
    toggleTerminal,
    setUpdatePopoverOpen,
    setSettingsOpen,
    setParticlePreset,
  } = useSettingsStore();
  const { projects, selectedProjectCwd } = useWorkspaceStore();
  const { createNewThread, openHistoricalSession, setSearchHighlightQuery } =
    useThreadStore();
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const [searchHits, setSearchHits] = useState<SessionSearchHit[]>([]);
  const [searching, setSearching] = useState(false);

  const qTrim = query.trim();

  // Reset when closed
  useEffect(() => {
    if (!commandPaletteOpen) {
      setQuery("");
      setActiveIdx(0);
      setSearchHits([]);
      setSearching(false);
    }
  }, [commandPaletteOpen]);

  // Debounced cross-session full-text search (Rust zero-process JSONL scan, English + CJK)
  useEffect(() => {
    if (!commandPaletteOpen || qTrim.length < 2) {
      setSearchHits([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      void ipc
        .searchSessions(qTrim, 24)
        .then((hits) => {
          if (!cancelled) {
            setSearchHits(hits);
            setSearching(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setSearchHits([]);
            setSearching(false);
          }
        });
    }, 160);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [commandPaletteOpen, qTrim]);

  const cwd = selectedProjectCwd ?? projects[0]?.cwd;

  const items: PaletteItem[] = useMemo(() => {
    const qLower = qTrim.toLowerCase();
    const allCommands: PaletteItem[] = [
      {
        id: "new-thread",
        group: "command",
        label: "New Agent Thread",
        hint: "Ctrl+N",
        run: () => {
          if (cwd) void createNewThread(cwd);
        },
      },
      {
        id: "new-wt",
        group: "command",
        label: "New Isolated Git Worktree Thread",
        run: () => {
          if (cwd) void createNewThread(cwd, { useWorktree: true });
        },
      },
      {
        id: "updates",
        group: "command",
        label: "Open Pi & Plugin Update Center",
        run: () => setUpdatePopoverOpen(true),
      },
      {
        id: "files",
        group: "command",
        label: "Toggle Workspace Files Pane",
        hint: "Ctrl+Shift+F",
        run: () => toggleRightDrawer("files"),
      },
      {
        id: "changes",
        group: "command",
        label: "Toggle Changes Review Pane",
        hint: "Ctrl+Shift+D",
        run: () => toggleRightDrawer("review"),
      },
      {
        id: "tree",
        group: "command",
        label: "Toggle Session Branch Tree",
        hint: "Ctrl+Shift+T",
        run: () => toggleRightDrawer("tree"),
      },
      {
        id: "sidebar",
        group: "command",
        label: "Toggle Sidebar Collapse",
        hint: "Ctrl+B",
        run: () => void toggleSidebarCollapsed(),
      },
      {
        id: "terminal",
        group: "command",
        label: "Toggle ConPTY Terminal Pane",
        hint: "Ctrl+`",
        run: () => toggleTerminal(),
      },
      {
        id: "settings",
        group: "command",
        label: "Open quickPI Settings",
        run: () => setSettingsOpen(true),
      },
      ...(Object.keys(PARTICLE_PRESETS) as ParticlePreset[]).map((p) => ({
        id: `preset-${p}`,
        group: "command" as const,
        label: `Particle Theme: ${PARTICLE_PRESETS[p].name}`,
        run: () => void setParticlePreset(p),
      })),
    ];
    const commands = allCommands.filter((a) =>
      a.label.toLowerCase().includes(qLower),
    );

    // Quick local session title matches
    const sessionMatches: PaletteItem[] = [];
    if (qLower.length >= 1) {
      const seen = new Set<string>();
      for (const proj of projects) {
        for (const sess of proj.sessions) {
          if (
            sess.title.toLowerCase().includes(qLower) ||
            proj.name.toLowerCase().includes(qLower)
          ) {
            if (seen.has(sess.sessionFile)) continue;
            seen.add(sess.sessionFile);
            sessionMatches.push({
              id: `sess-${sess.id}`,
              group: "session",
              label: sess.title,
              sublabel: proj.name,
              hint: `${sess.messageCount}m`,
              run: () => {
                setSearchHighlightQuery(null);
                void openHistoricalSession(sess);
              },
            });
            if (sessionMatches.length >= 6) break;
          }
        }
        if (sessionMatches.length >= 6) break;
      }
    }

    // Full-text message matches from Rust search
    const msgMatches: PaletteItem[] = searchHits
      .filter((h) => h.matchKind === "message")
      .slice(0, 12)
      .map((hit, idx) => ({
        id: `msg-${hit.session.id}-${hit.entryId ?? idx}`,
        group: "message",
        label: hit.snippet,
        sublabel: `${hit.session.title} · ${hit.role ?? "msg"}`,
        hint: "jump",
        run: () => {
          void openHistoricalSession(hit.session).then(() => {
            setSearchHighlightQuery(qTrim);
          });
        },
      }));

    return [...commands, ...sessionMatches, ...msgMatches];
  }, [
    qTrim,
    cwd,
    projects,
    searchHits,
    createNewThread,
    setUpdatePopoverOpen,
    toggleRightDrawer,
    toggleSidebarCollapsed,
    toggleTerminal,
    setSettingsOpen,
    setParticlePreset,
    openHistoricalSession,
    setSearchHighlightQuery,
  ]);

  useEffect(() => {
    setActiveIdx(0);
  }, [items.length, qTrim]);

  if (!commandPaletteOpen) return null;

  const runItem = (item: PaletteItem | undefined) => {
    if (!item) return;
    item.run();
    setCommandPaletteOpen(false);
    setQuery("");
  };

  return (
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-start justify-center pt-16 p-4"
      onClick={() => setCommandPaletteOpen(false)}
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-sky-400/35 bg-[#0A0F1B]/95 backdrop-blur-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-3.5 py-2.5 border-b border-white/10 flex items-center gap-2">
          <Search className="w-4 h-4 text-sky-400 shrink-0" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Escape") {
                setCommandPaletteOpen(false);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) =>
                  items.length ? (i + 1) % items.length : 0,
                );
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) =>
                  items.length ? (i - 1 + items.length) % items.length : 0,
                );
              } else if (e.key === "Enter") {
                e.preventDefault();
                runItem(items[activeIdx] ?? items[0]);
              }
            }}
            placeholder="Search commands, sessions, or full-text messages across Pi..."
            className="flex-1 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          {searching && (
            <span className="font-mono-code text-[10px] text-sky-300 animate-pulse">
              searching...
            </span>
          )}
        </div>

        <div className="max-h-96 overflow-y-auto qp-scroll p-1.5 space-y-0.5">
          {items.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-slate-500 font-mono-code">
              No matching commands, sessions, or messages.
            </div>
          ) : (
            items.map((item, idx) => {
              const prevGroup = idx > 0 ? items[idx - 1].group : null;
              const showHeader = item.group !== prevGroup;
              const active = idx === activeIdx;
              return (
                <div key={item.id}>
                  {showHeader && (
                    <div className="px-2.5 pt-2 pb-1 text-[10px] font-mono-code uppercase tracking-wider text-slate-500">
                      {item.group === "command"
                        ? "Commands"
                        : item.group === "session"
                          ? "Sessions"
                          : "Messages (Full-Text)"}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => runItem(item)}
                    className={`w-full px-3 py-2 rounded-lg text-left flex items-center justify-between gap-2 text-xs cursor-pointer transition ${
                      active
                        ? "bg-sky-500/18 text-sky-100"
                        : "text-slate-200 hover:bg-white/6"
                    }`}
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      {item.group === "command" ? (
                        <Sparkles className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                      ) : item.group === "session" ? (
                        <Terminal className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <MessageSquareText className="w-3.5 h-3.5 text-indigo-300 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <div className="truncate">{item.label}</div>
                        {item.sublabel && (
                          <div className="text-[10px] font-mono-code text-slate-400 truncate mt-0.5">
                            {item.sublabel}
                          </div>
                        )}
                      </div>
                    </div>
                    {item.hint && (
                      <span className="font-mono-code text-[10px] text-slate-500 shrink-0">
                        {item.hint}
                      </span>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
