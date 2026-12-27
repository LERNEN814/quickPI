import { describe, expect, it, vi } from "vitest";
import {
  handleQuickPiHandoff,
  type HandoffContext,
  type HandoffDeps,
} from "../extensions/quickpi";

function makeCtx(overrides: Partial<HandoffContext> = {}): HandoffContext {
  return {
    isIdle: () => true,
    hasPendingMessages: () => false,
    sessionManager: {
      getCwd: () => "E:\\Project\\quickPI",
      getSessionFile: () => "C:\\Users\\me\\.pi\\agent\\sessions\\s1.jsonl",
    },
    ui: {
      notify: vi.fn(),
    },
    shutdown: vi.fn(),
    ...overrides,
  };
}

describe("quickpi-cli-bridge /quickpi handoff", () => {
  it("refuses handoff while Pi is busy or has queued messages", async () => {
    const ctx = makeCtx({ isIdle: () => false });
    const deps: HandoffDeps = {
      isProtocolRegistered: vi.fn().mockReturnValue(true),
      openUri: vi.fn().mockResolvedValue(true),
      fileExists: vi.fn().mockReturnValue(true),
    };

    await handleQuickPiHandoff(ctx, deps);
    expect(deps.openUri).not.toHaveBeenCalled();
    expect(ctx.shutdown).not.toHaveBeenCalled();
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringMatching(/idle/i),
      "warning",
    );
  });

  it("hands off persisted session via quickpi:// URI and shuts down CLI for exclusive ownership", async () => {
    const ctx = makeCtx();
    const deps: HandoffDeps = {
      isProtocolRegistered: vi.fn().mockReturnValue(true),
      openUri: vi.fn().mockResolvedValue(true),
      fileExists: vi.fn().mockReturnValue(true),
    };

    await handleQuickPiHandoff(ctx, deps);
    expect(deps.openUri).toHaveBeenCalledWith(
      "quickpi://open?session=C%3A%5CUsers%5Cme%5C.pi%5Cagent%5Csessions%5Cs1.jsonl&cwd=E%3A%5CProject%5CquickPI",
    );
    expect(ctx.shutdown).toHaveBeenCalledTimes(1);
  });

  it("passes newSession=1 when session file is not yet flushed to disk", async () => {
    const ctx = makeCtx();
    const deps: HandoffDeps = {
      isProtocolRegistered: vi.fn().mockReturnValue(true),
      openUri: vi.fn().mockResolvedValue(true),
      fileExists: vi.fn().mockReturnValue(false),
    };

    await handleQuickPiHandoff(ctx, deps);
    expect(deps.openUri).toHaveBeenCalledWith(
      "quickpi://open?cwd=E%3A%5CProject%5CquickPI&newSession=1",
    );
    expect(ctx.shutdown).toHaveBeenCalledTimes(1);
  });

  it("notifies gracefully and does NOT shut down CLI if quickPI protocol is unregistered", async () => {
    const ctx = makeCtx();
    const deps: HandoffDeps = {
      isProtocolRegistered: vi.fn().mockReturnValue(false),
      openUri: vi.fn(),
      fileExists: vi.fn().mockReturnValue(true),
    };

    await handleQuickPiHandoff(ctx, deps);
    expect(deps.openUri).not.toHaveBeenCalled();
    expect(ctx.shutdown).not.toHaveBeenCalled();
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringMatching(/quickPI desktop is not registered/i),
      "warning",
    );
  });

  it("does NOT shut down CLI if openUri reports spawn failure", async () => {
    const ctx = makeCtx();
    const deps: HandoffDeps = {
      isProtocolRegistered: vi.fn().mockReturnValue(true),
      openUri: vi.fn().mockResolvedValue(false),
      fileExists: vi.fn().mockReturnValue(true),
    };

    await handleQuickPiHandoff(ctx, deps);
    expect(ctx.shutdown).not.toHaveBeenCalled();
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringMatching(/failed to launch/i),
      "error",
    );
  });
});
