import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { ExternalLink, Plus, Terminal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ipc, onHostEvent } from "../../lib/ipc";

interface TerminalTab {
  id: string;
  label: string;
  cwd: string;
}

interface SingleTerminalPaneProps {
  ptyId: string;
  cwd: string;
  active: boolean;
  drawerVisible: boolean;
}

function SingleTerminalPane({
  ptyId,
  cwd,
  active,
  drawerVisible,
}: SingleTerminalPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const termRef = useRef<XTerm | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new XTerm({
      fontSize: 12,
      fontFamily:
        'ui-monospace, "Cascadia Code", "JetBrains Mono", Consolas, monospace',
      theme: {
        background: "#05070D",
        foreground: "#E2E8F0",
        cursor: "#38BDF8",
      },
      cursorBlink: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    termRef.current = term;
    fitRef.current = fit;

    try {
      fit.fit();
    } catch {
      // Hidden container on initial mount
    }

    const cols = Math.max(40, term.cols || 80);
    const rows = Math.max(10, term.rows || 24);
    void ipc.ptySpawn(ptyId, cwd, cols, rows).catch((err) => {
      term.writeln(`\r\n[ConPTY error] ${String(err)}`);
    });

    const dataDisp = term.onData((data) => {
      void ipc.ptyWrite(ptyId, data);
    });

    const unlistenPromise = onHostEvent("quickpi://pty-data", (payload) => {
      if (payload.ptyId === ptyId) {
        term.write(payload.data);
      }
    });

    const doResize = () => {
      if (el.clientWidth === 0 || el.clientHeight === 0) return;
      try {
        fit.fit();
        void ipc.ptyResize(ptyId, term.cols, term.rows).catch(() => {});
      } catch {
        // Ignore transient layout states
      }
    };

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => doResize());
      ro.observe(el);
    }
    window.addEventListener("resize", doResize);

    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", doResize);
      dataDisp.dispose();
      void unlistenPromise.then((fn) => fn());
      void ipc.ptyKill(ptyId).catch(() => {});
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [ptyId, cwd]);

  // Refit & focus whenever drawer becomes visible or tab is selected
  useEffect(() => {
    if (!active || !drawerVisible) return;
    const raf = requestAnimationFrame(() => {
      try {
        fitRef.current?.fit();
        const term = termRef.current;
        if (term) {
          void ipc.ptyResize(ptyId, term.cols, term.rows).catch(() => {});
          term.focus();
        }
      } catch {
        // Ignore
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [active, drawerVisible, ptyId]);

  return (
    <div
      ref={containerRef}
      className={`flex-1 min-h-0 p-1.5 overflow-hidden ${active ? "block" : "hidden"}`}
    />
  );
}

interface TerminalDrawerProps {
  ptyId: string;
  cwd: string;
  visible: boolean;
  height: number;
  onOpenExternal: () => void;
  onClose: () => void;
}

export function TerminalDrawer({
  ptyId,
  cwd,
  visible,
  height,
  onOpenExternal,
  onClose,
}: TerminalDrawerProps) {
  const nextCounter = useRef(2);
  const [tabs, setTabs] = useState<TerminalTab[]>(() => [
    { id: `${ptyId}-t1`, label: "Shell 1", cwd },
  ]);
  const [activeTabId, setActiveTabId] = useState<string>(`${ptyId}-t1`);

  // Ensure there is always at least one tab when opened
  useEffect(() => {
    if (visible && tabs.length === 0) {
      const id = `${ptyId}-t${nextCounter.current++}`;
      setTabs([{ id, label: "Shell 1", cwd }]);
      setActiveTabId(id);
    }
  }, [visible, tabs.length, ptyId, cwd]);

  const addTab = () => {
    const num = nextCounter.current++;
    const id = `${ptyId}-t${num}`;
    setTabs((prev) => [...prev, { id, label: `Shell ${num}`, cwd }]);
    setActiveTabId(id);
  };

  const closeTab = (id: string) => {
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (activeTabId === id) {
        setActiveTabId(next[next.length - 1]?.id ?? "");
      }
      if (next.length === 0) {
        onClose();
      }
      return next;
    });
  };

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];

  return (
    <div
      style={{ height: visible ? `${height}px` : 0 }}
      className={`${
        visible ? "flex" : "hidden"
      } shrink-0 border-t border-white/10 bg-[#05070D]/95 backdrop-blur-xl flex-col z-10`}
    >
      <div className="px-2.5 py-1 border-b border-white/8 flex items-center justify-between gap-2 text-xs font-mono-code shrink-0">
        <div className="flex items-center gap-1 min-w-0 overflow-x-auto qp-scroll">
          <Terminal className="w-3.5 h-3.5 text-emerald-400 shrink-0 mr-1" />
          {tabs.map((tab) => {
            const isActive = tab.id === activeTab?.id;
            return (
              <div
                key={tab.id}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] shrink-0 transition ${
                  isActive
                    ? "border-sky-400/40 bg-sky-500/15 text-sky-100"
                    : "border-transparent bg-white/4 text-slate-400 hover:text-slate-200 hover:bg-white/8"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveTabId(tab.id)}
                  className="cursor-pointer"
                >
                  {tab.label}
                </button>
                <button
                  type="button"
                  onClick={() => closeTab(tab.id)}
                  className="text-slate-500 hover:text-rose-300 cursor-pointer"
                  aria-label={`Close ${tab.label}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={addTab}
            className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-sky-200 cursor-pointer shrink-0"
            title="New Terminal Tab"
            aria-label="New Terminal Tab"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <span className="text-[10px] text-slate-500 truncate ml-1 hidden sm:inline">
            {activeTab?.cwd ?? cwd}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenExternal}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/8 hover:bg-white/15 text-[11px] text-sky-200 cursor-pointer transition"
            title="Detach RPC and resume this session in external terminal"
          >
            <ExternalLink className="w-3 h-3" />
            <span>External</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer"
            title="Hide Terminal Pane (keeps running shells alive)"
            aria-label="Close Terminal Drawer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Keep-mounted terminal tabs: shells keep running while hidden or switching tabs */}
      <div className="flex-1 min-h-0 flex flex-col">
        {tabs.map((tab) => (
          <SingleTerminalPane
            key={tab.id}
            ptyId={tab.id}
            cwd={tab.cwd}
            active={tab.id === activeTab?.id}
            drawerVisible={visible}
          />
        ))}
      </div>
    </div>
  );
}
