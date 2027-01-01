import { CornerDownLeft, ImagePlus, Square, Terminal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ipc } from "../../lib/ipc";
import { deriveAgentVisualState } from "../../lib/streamReconstructor";
import { deriveThreadMetrics } from "../../lib/threadMetrics";
import { useSettingsStore } from "../../stores/settingsStore";
import type { ThreadRecord } from "../../stores/threadStore";
import type { ImageContent, ThinkingLevel } from "../../types/pi";
import { ExtensionWidgetBar } from "../stream/ExtensionWidgetBar";
import { CodeMirrorInput } from "./CodeMirrorInput";
import { ContextPill } from "./ContextPill";
import { ModelPicker } from "./ModelPicker";
import { ThreadMetricsBar } from "./ThreadMetricsBar";

interface ComposerProps {
  thread: ThreadRecord;
  onDraftChange: (draft: string) => void;
  onSendPrompt: (
    message: string,
    images: ImageContent[],
    streamingBehavior?: "steer" | "followUp",
  ) => Promise<boolean> | boolean | void;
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
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(0);
  const [excludeBashFromCtx, setExcludeBashFromCtx] = useState(false);

  const latestDraftRef = useRef(thread.draft);
  latestDraftRef.current = thread.draft;

  // Isolate pending image attachments per thread
  useEffect(() => {
    setImages([]);
    setSuggestions([]);
    setActiveSuggestionIdx(0);
  }, [thread.id]);

  const { stream, draft } = thread;
  const visualState = deriveAgentVisualState(stream);
  const initialModels = useSettingsStore(
    (s) => s.initialPiMetadata?.availableModels,
  );
  const metrics = useMemo(
    () => deriveThreadMetrics(thread, initialModels ?? []),
    [
      thread.stream.messages,
      thread.stream.streamingMessage,
      thread.stats,
      thread.model,
      thread.availableModels,
      initialModels,
    ],
  );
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
      setActiveSuggestionIdx(0);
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
            setActiveSuggestionIdx(0);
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
    setActiveSuggestionIdx(0);
  }, [draft, thread.commands, thread.cwd, thread.worktreeMissing]);

  const acceptSuggestion = (idx: number) => {
    const picked = suggestions[idx];
    if (!picked) return;
    onDraftChange(picked.insert);
    setSuggestions([]);
    setActiveSuggestionIdx(0);
  };

  const submit = (behavior?: "steer" | "followUp") => {
    const text = draft.trim();
    if (!text && images.length === 0) return;
    if (text.startsWith("!") && !stream.isStreaming) {
      onRunBash(text.slice(1).trim(), excludeBashFromCtx);
      onDraftChange("");
      return;
    }
    const sentText = text;
    const sentImages = [...images];
    latestDraftRef.current = "";
    onDraftChange("");
    setImages([]);
    setSuggestions([]);

    const result = onSendPrompt(sentText, sentImages, behavior);
    if (result && typeof (result as Promise<boolean>).then === "function") {
      void (result as Promise<boolean>).then((accepted) => {
        if (accepted === false) {
          // Refused-send draft recovery (Roam pattern): restore text & images without clobbering new typing
          const current = latestDraftRef.current;
          onDraftChange(current ? `${sentText}\n${current}` : sentText);
          if (sentImages.length > 0) {
            setImages((prev) => [...sentImages, ...prev]);
          }
        }
      });
    }
  };

  const handleEditorKeyDown = (e: KeyboardEvent): boolean => {
    if (suggestions.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveSuggestionIdx((i) => (i + 1) % suggestions.length);
        return true;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveSuggestionIdx(
          (i) => (i - 1 + suggestions.length) % suggestions.length,
        );
        return true;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !e.altKey)) {
        e.preventDefault();
        acceptSuggestion(activeSuggestionIdx);
        return true;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSuggestions([]);
        return true;
      }
    }

    if (e.key === "Escape") {
      if (stream.isStreaming) {
        e.preventDefault();
        onClearQueueAndAbort();
        return true;
      }
      return false;
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (stream.isStreaming) {
        submit(e.altKey ? "followUp" : "steer");
      } else {
        submit(undefined);
      }
      return true;
    }

    return false;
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

        {/* Keyboard-navigable Autocomplete Dropdown */}
        {suggestions.length > 0 && (
          <div className="rounded-xl border border-sky-400/25 bg-[#0A0F1B] p-1 shadow-2xl max-h-48 overflow-y-auto qp-scroll">
            {suggestions.map((s, idx) => (
              <button
                key={s.label}
                type="button"
                onMouseEnter={() => setActiveSuggestionIdx(idx)}
                onClick={() => acceptSuggestion(idx)}
                className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between text-xs cursor-pointer transition ${
                  idx === activeSuggestionIdx
                    ? "bg-sky-500/20 text-sky-100"
                    : "hover:bg-white/8 text-slate-200"
                }`}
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
          className={`rounded-2xl border bg-[#0B101E]/95 p-2.5 transition-colors duration-200 ${borderGlow}`}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleFiles(e.dataTransfer.files);
          }}
        >
          {images.length > 0 && (
            <div className="flex flex-wrap gap-2 pb-2">
              {images.map((img, idx) => (
                <div
                  key={idx}
                  className="relative group rounded-lg border border-white/12 bg-black/40 p-1 flex items-center gap-1.5"
                >
                  <img
                    src={`data:${img.mimeType};base64,${img.data}`}
                    alt={`Attachment ${idx + 1}`}
                    className="w-8 h-8 rounded object-cover"
                  />
                  <span className="text-[10px] font-mono-code text-slate-300 pr-1">
                    img #{idx + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setImages((prev) => prev.filter((__, i) => i !== idx))
                    }
                    className="p-0.5 rounded text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
                    aria-label={`Remove image ${idx + 1}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <CodeMirrorInput
            value={draft}
            disabled={thread.worktreeMissing}
            placeholder={
              thread.worktreeMissing
                ? "Worktree removed — fork into parent repo to continue"
                : stream.isStreaming
                  ? "Type to steer (Enter) or queue follow-up (Alt+Enter) · Esc to cancel"
                  : "Message Pi... (@file · /skill · !shell · Shift+Enter newline)"
            }
            onChange={onDraftChange}
            onKeyDown={handleEditorKeyDown}
            onPasteFiles={handleFiles}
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
                attaching={Boolean(thread.attaching && !thread.attached)}
                onSelectModel={onSelectModel}
                onSelectThinking={onSelectThinking}
              />

              <button
                type="button"
                onClick={onToggleTerminal}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] font-mono-code text-slate-300 cursor-pointer transition"
                title="Toggle ConPTY Terminal Pane (Ctrl+`)"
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

        <ThreadMetricsBar metrics={metrics} />

        <ExtensionWidgetBar widgets={belowWidgets} />
      </div>
    </div>
  );
}
