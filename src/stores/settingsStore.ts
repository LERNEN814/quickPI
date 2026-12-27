import { create } from "zustand";
import { ipc } from "../lib/ipc";
import {
  DEFAULT_APP_CONFIG,
  type AppConfig,
  type ParticlePreset,
  type PiStatus,
} from "../types/quickpi";

interface SettingsStore {
  config: AppConfig;
  piStatus: PiStatus | null;
  loaded: boolean;
  rightDrawerMode: "review" | "tree" | null;
  terminalOpen: boolean;
  updatePopoverOpen: boolean;
  settingsOpen: boolean;
  commandPaletteOpen: boolean;
  quitConfirmThreads: string[] | null;

  hydrate: () => Promise<void>;
  refreshPiStatus: () => Promise<void>;
  setParticlePreset: (preset: ParticlePreset) => Promise<void>;
  setPiExecutablePath: (path: string | null) => Promise<void>;
  setDefaultWorktreeEnabled: (enabled: boolean) => Promise<void>;
  setReducedMotionOverride: (override: boolean | null) => Promise<void>;
  pinProject: (cwd: string) => Promise<void>;
  toggleRightDrawer: (mode: "review" | "tree") => void;
  closeRightDrawer: () => void;
  toggleTerminal: () => void;
  setUpdatePopoverOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setQuitConfirmThreads: (threads: string[] | null) => void;
  installBridge: () => Promise<void>;
  uninstallBridge: () => Promise<void>;
}

export const useSettingsStore = create<SettingsStore>((set, get) => ({
  config: DEFAULT_APP_CONFIG,
  piStatus: null,
  loaded: false,
  rightDrawerMode: null,
  terminalOpen: false,
  updatePopoverOpen: false,
  settingsOpen: false,
  commandPaletteOpen: false,
  quitConfirmThreads: null,

  hydrate: async () => {
    const [config, piStatus] = await Promise.all([
      ipc.getAppConfig().catch(() => DEFAULT_APP_CONFIG),
      ipc.resolvePiStatus().catch(() => null),
    ]);
    set({ config, piStatus, loaded: true });
  },

  refreshPiStatus: async () => {
    const piStatus = await ipc.resolvePiStatus().catch(() => null);
    set({ piStatus });
  },

  setParticlePreset: async (particlePreset) => {
    const next = { ...get().config, particlePreset };
    set({ config: next });
    await ipc.saveAppConfig(next);
  },

  setPiExecutablePath: async (piExecutablePath) => {
    const next = { ...get().config, piExecutablePath };
    set({ config: next });
    await ipc.saveAppConfig(next);
    await get().refreshPiStatus();
  },

  setDefaultWorktreeEnabled: async (defaultWorktreeEnabled) => {
    const next = { ...get().config, defaultWorktreeEnabled };
    set({ config: next });
    await ipc.saveAppConfig(next);
  },

  setReducedMotionOverride: async (reducedMotionOverride) => {
    const next = { ...get().config, reducedMotionOverride };
    set({ config: next });
    await ipc.saveAppConfig(next);
  },

  pinProject: async (cwd) => {
    const cur = get().config.pinnedProjects;
    if (cur.some((p) => p.toLowerCase() === cwd.toLowerCase())) return;
    const next = { ...get().config, pinnedProjects: [cwd, ...cur] };
    set({ config: next });
    await ipc.saveAppConfig(next);
  },

  toggleRightDrawer: (mode) =>
    set((s) => ({ rightDrawerMode: s.rightDrawerMode === mode ? null : mode })),
  closeRightDrawer: () => set({ rightDrawerMode: null }),
  toggleTerminal: () => set((s) => ({ terminalOpen: !s.terminalOpen })),
  setUpdatePopoverOpen: (updatePopoverOpen) => set({ updatePopoverOpen }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setQuitConfirmThreads: (quitConfirmThreads) => set({ quitConfirmThreads }),

  installBridge: async () => {
    await ipc.installCliBridge();
    await get().refreshPiStatus();
  },

  uninstallBridge: async () => {
    await ipc.uninstallCliBridge();
    await get().refreshPiStatus();
  },
}));
