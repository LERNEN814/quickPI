import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { ExternalLink, Terminal, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { ipc, onHostEvent } from "../../lib/ipc";

interface TerminalDrawerProps {
  ptyId: string;
  cwd: string;
  onOpenExternal: () => void;
  onClose: () => void;
}

export function TerminalDrawer({
  ptyId,
  cwd,
  onOpenExternal,
  onClose,
}: TerminalDrawerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new XTerm({
      fontSize: 12,
      fontFamily: 'ui-monospace, "Cascadia Code", "JetBrains Mono", Consolas, monospace',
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
    fit.fit();

    void ipc.ptySpawn(ptyId, cwd, term.cols, term.rows).catch((err) => {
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

    const onResize = () => {
      fit.fit();
      void ipc.ptyResize(ptyId, term.cols, term.rows).catch(() => {});
    };
    window.addEventListener("resize", onResize);

    return () => {
      window.removeEventListener("resize", onResize);
      dataDisp.dispose();
      void unlistenPromise.then((fn) => fn());
      void ipc.ptyKill(ptyId).catch(() => {});
      term.dispose();
    };
  }, [ptyId, cwd]);

  return (
    <div className="h-52 shrink-0 border-t border-white/10 bg-[#05070D]/95 backdrop-blur-xl flex flex-col z-10">
      <div className="px-3 py-1.5 border-b border-white/8 flex items-center justify-between text-xs font-mono-code">
        <span className="inline-flex items-center gap-1.5 text-slate-300 truncate">
          <Terminal className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>ConPTY Escape Hatch</span>
          <span className="text-slate-500 truncate">· {cwd}</span>
        </span>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenExternal}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/8 hover:bg-white/15 text-[11px] text-sky-200 cursor-pointer transition"
            title="Detach RPC and resume this session in external terminal (for pi config or TUI-only plugins)"
          >
            <ExternalLink className="w-3 h-3" />
            <span>Open Session in External Terminal</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer"
            aria-label="Close Terminal Drawer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <div ref={containerRef} className="flex-1 min-h-0 p-1.5 overflow-hidden" />
    </div>
  );
}
