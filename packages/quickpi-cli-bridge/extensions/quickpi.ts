import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

export interface HandoffContext {
  isIdle: () => boolean;
  hasPendingMessages: () => boolean;
  sessionManager: {
    getCwd: () => string;
    getSessionFile: () => string | undefined | null;
  };
  ui: {
    notify: (message: string, type?: "info" | "warning" | "error") => void;
  };
  shutdown: () => void;
}

export interface HandoffDeps {
  isProtocolRegistered: () => boolean;
  openUri: (uri: string) => Promise<boolean>;
  fileExists: (path: string) => boolean;
}

function defaultIsProtocolRegistered(): boolean {
  if (process.platform === "win32") {
    const res = spawnSync(
      "reg",
      ["query", "HKCU\\Software\\Classes\\quickpi\\shell\\open\\command"],
      { stdio: "ignore", windowsHide: true },
    );
    return res.status === 0;
  }
  return true;
}

async function defaultOpenUri(uri: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      if (process.platform === "win32") {
        // Use rundll32 url.dll,FileProtocolHandler so '&' in query params is never interpreted by cmd.exe
        const child = spawn("rundll32", ["url.dll,FileProtocolHandler", uri], {
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        });
        child.on("error", () => resolve(false));
        child.unref();
        resolve(true);
      } else if (process.platform === "darwin") {
        const child = spawn("open", [uri], { detached: true, stdio: "ignore" });
        child.on("error", () => resolve(false));
        child.unref();
        resolve(true);
      } else {
        const child = spawn("xdg-open", [uri], {
          detached: true,
          stdio: "ignore",
        });
        child.on("error", () => resolve(false));
        child.unref();
        resolve(true);
      }
    } catch {
      resolve(false);
    }
  });
}

export async function handleQuickPiHandoff(
  ctx: HandoffContext,
  deps: HandoffDeps = {
    isProtocolRegistered: defaultIsProtocolRegistered,
    openUri: defaultOpenUri,
    fileExists: existsSync,
  },
): Promise<void> {
  if (!ctx.isIdle() || ctx.hasPendingMessages()) {
    ctx.ui.notify(
      "Wait until Pi is idle with no queued messages before handing off to quickPI.",
      "warning",
    );
    return;
  }

  if (!deps.isProtocolRegistered()) {
    ctx.ui.notify(
      "quickPI desktop is not registered on this machine. Launch quickPI once to register quickpi:// handoff.",
      "warning",
    );
    return;
  }

  const cwd = ctx.sessionManager.getCwd();
  const sessionFile = ctx.sessionManager.getSessionFile();
  const hasPersistedSession =
    typeof sessionFile === "string" &&
    sessionFile.length > 0 &&
    deps.fileExists(sessionFile);

  const uri = hasPersistedSession
    ? `quickpi://open?session=${encodeURIComponent(sessionFile)}&cwd=${encodeURIComponent(cwd)}`
    : `quickpi://open?cwd=${encodeURIComponent(cwd)}&newSession=1`;

  const launched = await deps.openUri(uri);
  if (!launched) {
    ctx.ui.notify("Failed to launch quickPI desktop.", "error");
    return;
  }

  ctx.ui.notify("Handing off session to quickPI desktop...", "info");
  // Exit terminal Pi cleanly to transfer exclusive .jsonl write ownership to quickPI
  ctx.shutdown();
}

interface PiExtensionApi {
  registerCommand: (
    name: string,
    spec: {
      description: string;
      handler: (args: string, ctx: HandoffContext) => Promise<void>;
    },
  ) => void;
}

export default function quickpiCliBridge(pi: PiExtensionApi): void {
  pi.registerCommand("quickpi", {
    description: "Hand off this Pi session to quickPI desktop",
    handler: async (_args, ctx) => {
      await handleQuickPiHandoff(ctx);
    },
  });
}
