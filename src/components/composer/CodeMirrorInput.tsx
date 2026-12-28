import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  MatchDecorator,
  placeholder as cmPlaceholder,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { useEffect, useRef } from "react";

interface CodeMirrorInputProps {
  value: string;
  placeholder: string;
  disabled?: boolean;
  onChange: (next: string) => void;
  onKeyDown: (e: KeyboardEvent) => boolean;
  onPasteFiles?: (files: FileList | null) => void;
}

const mentionDecorator = new MatchDecorator({
  regexp: /(?:^|\s)(@[^\s]+)/g,
  decorate: (add, from, _to, match) => {
    const full = match[0];
    const token = match[1];
    const offset = full.indexOf(token);
    const start = from + Math.max(0, offset);
    add(start, start + token.length, Decoration.mark({ class: "qp-cm-mention" }));
  },
});

const slashBashDecorator = new MatchDecorator({
  regexp: /^(\/[^\s]+|!)/gm,
  decorate: (add, from, to, match) => {
    const token = match[1] ?? "";
    const cls = token.startsWith("!") ? "qp-cm-bash" : "qp-cm-command";
    add(from, to, Decoration.mark({ class: cls }));
  },
});

const mentionPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = mentionDecorator.createDeco(view);
    }
    update(update: ViewUpdate) {
      this.decorations = mentionDecorator.updateDeco(update, this.decorations);
    }
  },
  { decorations: (v) => v.decorations },
);

const slashBashPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = slashBashDecorator.createDeco(view);
    }
    update(update: ViewUpdate) {
      this.decorations = slashBashDecorator.updateDeco(update, this.decorations);
    }
  },
  { decorations: (v) => v.decorations },
);

const quickPiTheme = EditorView.theme(
  {
    "&": {
      backgroundColor: "transparent",
      color: "var(--qp-text, #e6edf7)",
      fontSize: "13px",
      lineHeight: "1.55",
      maxHeight: "180px",
    },
    ".cm-scroller": {
      fontFamily: "inherit",
      overflowY: "auto",
      maxHeight: "180px",
    },
    ".cm-content": {
      minHeight: "42px",
      padding: "2px 4px 8px 4px",
      caretColor: "var(--qp-accent, #38bdf8)",
    },
    ".cm-line": {
      padding: "0",
    },
    "&.cm-focused": {
      outline: "none",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "var(--qp-accent, #38bdf8)",
      borderLeftWidth: "1.5px",
    },
    ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": {
      backgroundColor: "rgba(56, 189, 248, 0.24) !important",
    },
    ".cm-placeholder": {
      color: "#64748b",
    },
  },
  { dark: true },
);

export function CodeMirrorInput({
  value,
  placeholder,
  disabled = false,
  onChange,
  onKeyDown,
  onPasteFiles,
}: CodeMirrorInputProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const editableCompartment = useRef(new Compartment());
  const placeholderCompartment = useRef(new Compartment());

  const callbacksRef = useRef({ onChange, onKeyDown, onPasteFiles });
  callbacksRef.current = { onChange, onKeyDown, onPasteFiles };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        history(),
        markdown(),
        EditorView.lineWrapping,
        quickPiTheme,
        mentionPlugin,
        slashBashPlugin,
        editableCompartment.current.of([
          EditorView.editable.of(!disabled),
          EditorState.readOnly.of(disabled),
        ]),
        placeholderCompartment.current.of(cmPlaceholder(placeholder)),
        EditorView.contentAttributes.of({
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": "Message Pi",
        }),
        Prec.high(
          EditorView.domEventHandlers({
            keydown: (event) => {
              // Guard IME composition (CJK Pinyin/Kana): never submit while composing
              if (event.isComposing || event.keyCode === 229) return false;
              return callbacksRef.current.onKeyDown(event);
            },
            paste: (event) => {
              const files = event.clipboardData?.files;
              if (files && files.length > 0) {
                const hasImage = Array.from(files).some((f) =>
                  f.type.startsWith("image/"),
                );
                if (hasImage) {
                  event.preventDefault();
                  callbacksRef.current.onPasteFiles?.(files);
                  return true;
                }
              }
              return false;
            },
          }),
        ),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            callbacksRef.current.onChange(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Mount once; value/disabled/placeholder sync via effects below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync external draft updates (thread switch, autocomplete accept, refused-send restore)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
        selection: { anchor: value.length },
      });
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: editableCompartment.current.reconfigure([
        EditorView.editable.of(!disabled),
        EditorState.readOnly.of(disabled),
      ]),
    });
  }, [disabled]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: placeholderCompartment.current.reconfigure(
        cmPlaceholder(placeholder),
      ),
    });
  }, [placeholder]);

  return (
    <div
      ref={hostRef}
      className={`w-full qp-cm-host ${disabled ? "opacity-50 pointer-events-none" : ""}`}
    />
  );
}
