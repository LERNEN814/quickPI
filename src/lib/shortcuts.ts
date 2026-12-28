export interface ShortcutHandlers {
  onCommandPalette: () => void;
  onNewThread: () => void;
  onToggleChanges: () => void;
  onToggleFiles?: () => void;
  onToggleTree: () => void;
  onToggleSidebar?: () => void;
  onToggleTerminal: () => void;
  onQuit: () => void;
}

export function attachGlobalShortcuts(handlers: ShortcutHandlers): () => void {
  const onKeyDown = (e: KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    const key = e.key.toLowerCase();

    if (key === "k" && !e.shiftKey) {
      e.preventDefault();
      handlers.onCommandPalette();
    } else if (key === "n" && !e.shiftKey) {
      e.preventDefault();
      handlers.onNewThread();
    } else if (key === "b" && !e.shiftKey) {
      e.preventDefault();
      handlers.onToggleSidebar?.();
    } else if (key === "d" && e.shiftKey) {
      e.preventDefault();
      handlers.onToggleChanges();
    } else if (key === "f" && e.shiftKey) {
      e.preventDefault();
      handlers.onToggleFiles?.();
    } else if (key === "t" && e.shiftKey) {
      e.preventDefault();
      handlers.onToggleTree();
    } else if (e.key === "`" && !e.shiftKey) {
      e.preventDefault();
      handlers.onToggleTerminal();
    } else if (key === "q" && !e.shiftKey) {
      e.preventDefault();
      handlers.onQuit();
    }
  };

  window.addEventListener("keydown", onKeyDown);
  return () => window.removeEventListener("keydown", onKeyDown);
}
