import { describe, expect, it } from "vitest";
import { isBlockingExtensionUiMethod, isKnownMessageRole } from "../pi";
import { DEFAULT_APP_CONFIG } from "../quickpi";

describe("core protocol and app types", () => {
  it("classifies blocking vs fire-and-forget extension UI methods per Pi v1.12.0", () => {
    expect(isBlockingExtensionUiMethod("select")).toBe(true);
    expect(isBlockingExtensionUiMethod("confirm")).toBe(true);
    expect(isBlockingExtensionUiMethod("input")).toBe(true);
    expect(isBlockingExtensionUiMethod("editor")).toBe(true);
    expect(isBlockingExtensionUiMethod("notify")).toBe(false);
    expect(isBlockingExtensionUiMethod("setStatus")).toBe(false);
    expect(isBlockingExtensionUiMethod("setWidget")).toBe(false);
    expect(isBlockingExtensionUiMethod("setTitle")).toBe(false);
    expect(isBlockingExtensionUiMethod("set_editor_text")).toBe(false);
  });

  it("recognizes all 8 Pi AgentMessage roles and rejects unknown custom roles", () => {
    for (const r of [
      "system",
      "user",
      "assistant",
      "toolResult",
      "bashExecution",
      "custom",
      "branchSummary",
      "compactionSummary",
    ]) {
      expect(isKnownMessageRole(r)).toBe(true);
    }
    expect(isKnownMessageRole("myCustomExtRole")).toBe(false);
  });

  it("defaults particle preset to constellation and worktree isolation to false", () => {
    expect(DEFAULT_APP_CONFIG.particlePreset).toBe("constellation");
    expect(DEFAULT_APP_CONFIG.defaultWorktreeEnabled).toBe(false);
  });
});
