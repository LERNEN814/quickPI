import { Copy, GitFork, RefreshCw, X } from "lucide-react";
import type { SessionTreeNode } from "../../types/pi";

interface SessionTreeDrawerProps {
  tree: { nodes: SessionTreeNode[]; leafId: string | null } | null;
  embedded?: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onFork: (entryId: string) => void;
  onClone: () => void;
}

function summarizeNode(node: SessionTreeNode): string {
  const e = node.entry;
  if (node.label) return node.label;
  if (e.type === "message" && e.message) {
    const msg = e.message as Record<string, unknown>;
    const role = String(msg.role ?? "message");
    const content = msg.content;
    const raw =
      typeof content === "string"
        ? content
        : Array.isArray(content)
          ? (
              content.find(
                (b): b is { type?: string; text?: string } =>
                  typeof b === "object" && b !== null && (b as { type?: string }).type === "text",
              )?.text ?? ""
            )
          : typeof msg.command === "string"
            ? `$ ${msg.command}`
            : typeof msg.summary === "string"
              ? msg.summary
              : "";
    return `${role}: ${raw.slice(0, 40) || "(content)"}`;
  }
  return e.type;
}

function TreeBranch({
  node,
  leafId,
  depth,
  onFork,
}: {
  node: SessionTreeNode;
  leafId: string | null;
  depth: number;
  onFork: (entryId: string) => void;
}) {
  const id = node.entry.id;
  const isLeaf = !!id && id === leafId;
  const isUserMsg = node.entry.type === "message" && node.entry.message?.role === "user";

  return (
    <div style={{ paddingLeft: depth > 0 ? 12 : 0 }} className="space-y-1">
      <div
        className={`flex items-center justify-between gap-1.5 px-2 py-1 rounded-md font-mono-code text-[11px] ${
          isLeaf
            ? "bg-sky-500/15 border border-sky-400/35 text-sky-200"
            : "hover:bg-white/5 text-slate-300"
        }`}
      >
        <span className="truncate">
          {isLeaf ? "★ " : "• "}
          {summarizeNode(node)}
        </span>
        {isUserMsg && id && (
          <button
            type="button"
            onClick={() => onFork(id)}
            className="shrink-0 p-1 rounded hover:bg-sky-500/20 text-sky-300 cursor-pointer"
            title="Fork from this message"
          >
            <GitFork className="w-3 h-3" />
          </button>
        )}
      </div>
      {node.children.map((ch, idx) => (
        <TreeBranch
          key={ch.entry.id ?? idx}
          node={ch}
          leafId={leafId}
          depth={depth + 1}
          onFork={onFork}
        />
      ))}
    </div>
  );
}

export function SessionTreeDrawer({
  tree,
  embedded = false,
  onClose,
  onRefresh,
  onFork,
  onClone,
}: SessionTreeDrawerProps) {
  return (
    <aside
      className={
        embedded
          ? "flex-1 flex flex-col min-h-0"
          : "w-80 shrink-0 border-l border-white/10 bg-[#080C16]/88 backdrop-blur-xl flex flex-col min-h-0 z-10"
      }
    >
      <div className="px-3 py-2.5 border-b border-white/8 flex items-center justify-between">
        <span className="text-xs font-semibold font-mono-code text-slate-100">
          Session Tree
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onClone}
            className="px-2 py-0.5 rounded text-[11px] font-mono-code border border-white/10 bg-white/5 hover:bg-white/10 text-slate-200 inline-flex items-center gap-1 cursor-pointer"
            title="Clone active branch into new session"
          >
            <Copy className="w-3 h-3" />
            <span>Clone</span>
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer"
            title="Refresh Tree"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer"
            aria-label="Close Tree Drawer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto qp-scroll p-2.5 space-y-1.5 min-h-0">
        {!tree || tree.nodes.length === 0 ? (
          <div className="text-xs text-slate-400 font-mono-code p-2">
            No tree entries yet. Send a prompt or click Refresh.
          </div>
        ) : (
          tree.nodes.map((n, idx) => (
            <TreeBranch
              key={n.entry.id ?? idx}
              node={n}
              leafId={tree.leafId}
              depth={0}
              onFork={onFork}
            />
          ))
        )}
      </div>
    </aside>
  );
}
