import { create } from "zustand";
import { ipc } from "../lib/ipc";
import type { BalanceKeyStatus, BalanceOverview } from "../types/quickpi";
import { useSettingsStore } from "./settingsStore";

interface BalanceStore {
  overview: BalanceOverview | null;
  loading: boolean;
  error: string | null;
  lastFetchedAtMs: number;
  keyStatus: BalanceKeyStatus;

  refresh: (force?: boolean) => Promise<void>;
  refreshIfStale: (minIntervalMs?: number) => Promise<void>;
  loadKeyStatus: () => Promise<void>;
  setOpencodeKey: (apiKey: string | null) => Promise<BalanceKeyStatus>;
}

let inFlightRefresh: Promise<void> | null = null;

export const useBalanceStore = create<BalanceStore>((set, get) => ({
  overview: null,
  loading: false,
  error: null,
  lastFetchedAtMs: 0,
  keyStatus: { configured: false, maskedHint: null },

  refresh: async (force = false) => {
    const cfg = useSettingsStore.getState().config.balanceConfig;
    if (!force && !cfg.enabled) return;
    if (inFlightRefresh) return inFlightRefresh;

    const run = (async () => {
      set({ loading: true, error: null });
      try {
        const overview = await ipc.balanceQueryAll(force);
        set({
          overview,
          loading: false,
          error: null,
          lastFetchedAtMs: Date.now(),
        });
      } catch (err) {
        set({
          loading: false,
          error: String(err),
          lastFetchedAtMs: Date.now(),
        });
      }
    })().finally(() => {
      inFlightRefresh = null;
    });

    inFlightRefresh = run;
    return run;
  },

  refreshIfStale: async (minIntervalMs = 60_000) => {
    const cfg = useSettingsStore.getState().config.balanceConfig;
    if (!cfg.enabled || !cfg.autoRefreshAfterTurn) return;
    const elapsed = Date.now() - get().lastFetchedAtMs;
    if (elapsed < minIntervalMs) return;
    await get().refresh(false);
  },

  loadKeyStatus: async () => {
    try {
      const keyStatus = await ipc.balanceGetKeyStatus();
      set({ keyStatus });
    } catch {
      // Non-fatal in test/browser environments without Tauri host
    }
  },

  setOpencodeKey: async (apiKey) => {
    const keyStatus = await ipc.balanceSetOpencodeKey(apiKey);
    set({ keyStatus });
    await get().refresh(true);
    return keyStatus;
  },
}));
