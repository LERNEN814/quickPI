import { CornerDownLeft, ImagePlus, Square, Terminal, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ipc } from "../../lib/ipc";
import { deriveAgentVisualState } from "../../lib/streamReconstructor";
import type { ThreadRecord } from "../../stores/threadStore";
import type { ImageContent, ThinkingLevel } from "../../types/pi";
import { ExtensionWidgetBar } from "../stream/ExtensionWidgetBar";
import { ContextPill } from "./ContextPill";
import { ModelPicker } from "./ModelPicker";

interface ComposerProps {
  thread: ThreadRecord;
  onDraftChange: (draft: string) => void;
  onSendPrompt: (
    message: string,
    images: ImageContent[],
    streamingBehavior?: "steer" | "followUp",
  ) => void;
  onRunBash: (command: string, excludeFromContext?: boolean) => void;
  onClearQueueAndAbort: () => void;
  onSelectModel: (provider: string, modelId: string) => void;
  onSelectThinking: (level: ThinkingLevel) => void;
  onCompact: (customInstructions?: string) => void;
  onToggleTerminal: () => void;
}

export function Composer({
  thread,
  onDraftChange,
  onSendPrompt,
  onRunBash,
  onClearQueueAndAbort,
  onSelectModel,
  onSelectThinking,
  onCompact,
  onToggleTerminal,
}: ComposerProps) {
  const [images, setImages] = useState<ImageContent[]>([]);
  const [suggestions, setSuggestions] = useState<
    Array<{ label: string; desc?: string; insert: string }>
  >([]);
  const [excludeBashFromCtx, setExcludeBashFromCtx] = useState(false);

  // Isolate pending image attachments per thread
  useEffect(() => {
    setImages([]);
    setSuggestions([]);
  }, [thread.id]);

  const { stream, draft } = thread;
  const visualState = deriveAgentVisualState(stream);
  const aboveWidgets = Object.values(stream.widgets).filter(
    (w) => w.placement === "aboveEditor",
  );
  const belowWidgets = Object.values(stream.widgets).filter(
    (w) => w.placement === "belowEditor",
  );

  // @file and /command autocomplete
  useEffect(() => {
    let cancelled = false;
    const atMatch = draft.match(/(?:^|\s)@([^\s]*)$/);
    const slashMatch = draft.match(/^\/([^\s]*)$/);

    if (slashMatch) {
      const q = slashMatch[1].toLowerCase();
      const matched = thread.commands
        .filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            (c.description ?? "").toLowerCase().includes(q),
        )
        .slice(0, 8)
        .map((c) => ({
          label: `/${c.name}`,
          desc: c.description || c.source,
          insert: `/${c.name} `,
        }));
      setSuggestions(matched);
      return;
    }

    if (atMatch && !thread.worktreeMissing) {
      const q = atMatch[1];
      const timer = setTimeout(() => {
        void ipc
          .listWorkspaceFiles(thread.cwd, q, 8)
          .then((files) => {
            if (cancelled) return;
            setSuggestions(
              files.map((f) => ({
                label: `@${f}`,
                desc: "file",
                insert: draft.replace(/(?:^|\s)@([^\s]*)$/, (m) =>
                  m.startsWith(" ") ? ` @${f} ` : `@${f} `,
                ),
              })),
            );
          })
          .catch(() => {
            if (!cancelled) setSuggestions([]);
          });
      }, 150);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }

    setSuggestions([]);
  }, [draft, thread.commands, thread.cwd, thread.worktreeMissing]);

  const submit = (behavior?: "steer" | "followUp") => {
    const text = draft.trim();
    if (!text && images.length === 0) return;
    if (text.startsWith("!") && !stream.isStreaming) {
      onRunBash(text.slice(1).trim(), excludeBashFromCtx);
      onDraftChange("");
      return;
    }
    onSendPrompt(text, images, behavior);
    onDraftChange("");
    setImages([]);
    setSuggestions([]);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") {
      if (suggestions.length > 0) {
        setSuggestions([]);
        return;
      }
      if (stream.isStreaming) {
        e.preventDefault();
        onClearQueueAndAbort();
      }
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (stream.isStreaming) {
        submit(e.altKey ? "followUp" : "steer");
      } else {
        submit(undefined);
      }
    }
  };

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList) return;
    for (const file of Array.from(fileList)) {
      if (!file.type.startsWith("image/")) continue;
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result ?? "");
        const base64 = result.includes(",") ? result.split(",")[1] : result;
        if (base64) {
          setImages((prev) => [
            ...prev,
            { type: "image", data: base64, mimeType: file.type },
          ]);
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const borderGlow =
    visualState === "tool_running"
      ? "border-sky-400/50 shadow-[0_0_26px_rgba(56,189,248,0.18)]"
      : visualState === "thinking"
        ? "border-indigo-400/45 shadow-[0_0_24px_rgba(129,140,248,0.16)]"
        : visualState === "error"
          ? "border-amber-400/45 shadow-[0_0_20px_rgba(245,158,11,0.14)]"
          : "border-white/12 shadow-[0_0_18px_rgba(0,0,0,0.35)]";

  return (
    <div className="px-4 pb-3 pt-1.5 shrink-0">
      <div className="max-w-3xl mx-auto space-y-2 relative">
        <ExtensionWidgetBar widgets={aboveWidgets} />

        {/* Queued steering / follow-up chips */}
        {(stream.steeringQueue.length > 0 || stream.followUpQueue.length > 0) && (
          <div className="flex flex-wrap gap-1.5 text-[11px] font-mono-code">
            {stream.steeringQueue.map((q, i) => (
              <span
                key={`s-${i}`}
                className="px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-200 truncate max-w-[260px]"
              >
                steer: {q}
              </span>
            ))}
            {stream.followUpQueue.map((q, i) => (
              <span
                key={`f-${i}`}
                className="px-2 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-400/30 text-indigo-200 truncate max-w-[260px]"
              >
                queue: {q}
              </span>
            ))}
          </div>
        )}

        {/* Autocomplete dropdown */}
        {suggestions.length > 0 && (
          <div className="rounded-xl border border-sky-400/25 bg-[#0A0F1B]/95 backdrop-blur-xl p-1 shadow-2xl max-h-48 overflow-y-auto qp-scroll">
            {suggestions.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => {
                  onDraftChange(s.insert);
                  setSuggestions([]);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between text-xs hover:bg-white/8 cursor-pointer"
              >
                <span className="font-mono-code text-sky-200 truncate">
                  {s.label}
                </span>
                {s.desc && (
                  <span className="text-[11px] text-slate-500 truncate ml-3">
                    {s.desc}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}

        {/* Floating Composer Card */}
        <div
          className={`rounded-2xl border bg-[#0B101E]/85 backdrop-blur-xl p-2.5 transition-all duration-300 ${borderGlow}`}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleFiles(e.dataTransfer.files);
          }}
        >
          {images.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pb-2">
              {images.map((_, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/8 text-[11px] font-mono-code text-slate-200"
                >
                  image #{idx + 1}
                  <button
                    type="button"
                    onClick={() =>
                      setImages((prev) => prev.filter((__, i) => i !== idx))
                    }
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <textarea
            rows={2}
            disabled={thread.worktreeMissing}
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={(e) => handleFiles(e.clipboardData.files)}
            placeholder={
              thread.worktreeMissing
                ? "Worktree removed — fork into parent repo to continue"
                : stream.isStreaming
                  ? "Type to steer (Enter) or queue follow-up (Alt+Enter) · Esc to cancel"
                  : "Message Pi... (@file · /skill · !shell · Shift+Enter newline)"
            }
            className="w-full resize-none bg-transparent text-[13px] text-slate-100 placeholder:text-slate-500 px-1 pb-2 focus:outline-none disabled:opacity-50"
          />

          {draft.trim().startsWith("!") && (
            <label className="inline-flex items-center gap-1.5 px-1 pb-2 text-[11px] font-mono-code text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={excludeBashFromCtx}
                onChange={(e) => setExcludeBashFromCtx(e.target.checked)}
                className="accent-sky-400"
              />
              Exclude command output from LLM context
            </label>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/8">
            <div className="flex items-center gap-1.5">
              <ModelPicker
                model={thread.model}
                availableModels={thread.availableModels}
                thinkingLevel={thread.thinkingLevel}
                availableThinkingLevels={thread.availableThinkingLevels}
                onSelectModel={onSelectModel}
                onSelectThinking={onSelectThinking}
              />

              <button
                type="button"
                onClick={onToggleTerminal}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] font-mono-code text-slate-300 cursor-pointer transition"
                title="Toggle ConPTY Terminal Escape Hatch (Ctrl+`)"
              >
                <Terminal className="w-3 h-3 text-emerald-400" />
                <span>Terminal</span>
              </button>

              <label
                className="p-1.5 rounded-md border border-white/10 bg-white/5 hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer transition"
                title="Attach Image"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => handleFiles(e.target.files)}
                />
              </label>
            </div>

            <div className="flex items-center gap-1.5">
              <ContextPill
                stats={thread.stats}
                isCompacting={stream.isCompacting}
                onCompact={onCompact}
              />

              {stream.isStreaming && (
                <button
                  type="button"
                  onClick={onClearQueueAndAbort}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-mono-code border border-rose-400/35 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25 cursor-pointer transition"
                  title="Clear queue and abort (Esc)"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>Stop</span>
                </button>
              )}

              <button
                type="button"
                disabled={thread.worktreeMissing}
                onClick={() => submit(stream.isStreaming ? "steer" : undefined)}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-medium bg-sky-400 text-slate-950 hover:bg-sky-300 disabled:opacity-40 cursor-pointer transition"
              >
                <span>{stream.isStreaming ? "Steer" : "Send"}</span>
                <CornerDownLeft className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>

        <ExtensionWidgetBar widgets={belowWidgets} />
      </div>
    </div>
  );
}
