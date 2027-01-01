import { create } from "zustand";
import { ipc } from "../lib/ipc";
import {
  DEFAULT_APP_CONFIG,
  type AppConfig,
  type BalanceConfig,
  type InitialPiMetadata,
  type ParticlePreset,
  type PiStatus,
  type RightPaneMode,
} from "../types/quickpi";

function normKey(p: string): string {
  return p.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
}

interface SettingsStore {
  config: AppConfig;
  piStatus: PiStatus | null;
  initialPiMetadata: InitialPiMetadata | null;
  loaded: boolean;
  rightDrawerMode: RightPaneMode | null;
  terminalOpen: boolean;
  updatePopoverOpen: boolean;
  settingsOpen: boolean;
  settingsFocusSection: string | null;
  commandPaletteOpen: boolean;
  quitConfirmThreads: string[] | null;

  hydrate: () => Promise<void>;
  refreshPiStatus: () => Promise<void>;
  refreshInitialPiMetadata: () => Promise<void>;
  setInitialPiMetadata: (meta: InitialPiMetadata | null) => void;
  setParticlePreset: (preset: ParticlePreset) => Promise<void>;
  setPiExecutablePath: (path: string | null) => Promise<void>;
  setDefaultWorkspace: (path: string | null) => Promise<void>;
  setDefaultWorktreeEnabled: (enabled: boolean) => Promise<void>;
  setBalanceConfig: (patch: Partial<BalanceConfig>) => Promise<void>;
  setReducedMotionOverride: (override: boolean | null) => Promise<void>;
  pinProject: (cwd: string) => Promise<void>;
  togglePinSession: (sessionFile: string) => Promise<void>;
  setSidebarWidth: (width: number, persist?: boolean) => void;
  toggleSidebarCollapsed: () => Promise<void>;
  setRightPaneWidth: (width: number, persist?: boolean) => void;
  setTerminalHeight: (height: number, persist?: boolean) => void;
  toggleRightDrawer: (mode: RightPaneMode) => void;
  openRightDrawer: (mode: RightPaneMode) => void;
  closeRightDrawer: () => void;
  toggleTerminal: () => void;
  setUpdatePopoverOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean, focusSection?: string | null) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setQuitConfirmThreads: (threads: string[] | null) => void;
  installBridge: () => Promise<void>;
  uninstallBridge: () => Promise<void>;
}

export const useSettingsStore = create<SettingsStore>((set, get) => ({
  config: DEFAULT_APP_CONFIG,
  piStatus: null,
  initialPiMetadata: null,
  loaded: false,
  rightDrawerMode: null,
  terminalOpen: false,
  updatePopoverOpen: false,
  settingsOpen: false,
  settingsFocusSection: null,
  commandPaletteOpen: false,
  quitConfirmThreads: null,

  hydrate: async () => {
    const [rawConfig, piStatus, initialPiMetadata] = await Promise.all([
      ipc.getAppConfig().catch(() => DEFAULT_APP_CONFIG),
      ipc.resolvePiStatus().catch(() => null),
      ipc.getInitialPiMetadata().catch(() => null),
    ]);
    const config: AppConfig = {
      ...DEFAULT_APP_CONFIG,
      ...rawConfig,
      balanceConfig: {
        ...DEFAULT_APP_CONFIG.balanceConfig,
        ...(rawConfig.balanceConfig ?? {}),
      },
    };
    set({ config, piStatus, initialPiMetadata, loaded: true });
  },

  refreshPiStatus: async () => {
    const piStatus = await ipc.resolvePiStatus().catch(() => null);
    set({ piStatus });
  },

  refreshInitialPiMetadata: async () => {
    const initialPiMetadata = await ipc.getInitialPiMetadata().catch(() => null);
    if (initialPiMetadata) set({ initialPiMetadata });
  },

  setInitialPiMetadata: (initialPiMetadata) => set({ initialPiMetadata }),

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

  setDefaultWorkspace: async (defaultWorkspace) => {
    const cur = get().config;
    const pinnedProjects =
      defaultWorkspace &&
      !cur.pinnedProjects.some(
        (p) => normKey(p) === normKey(defaultWorkspace),
      )
        ? [defaultWorkspace, ...cur.pinnedProjects]
        : cur.pinnedProjects;
    const next = { ...cur, defaultWorkspace, pinnedProjects };
    set({ config: next });
    await ipc.saveAppConfig(next);
  },

  setDefaultWorktreeEnabled: async (defaultWorktreeEnabled) => {
    const next = { ...get().config, defaultWorktreeEnabled };
    set({ config: next });
    await ipc.saveAppConfig(next);
  },

  setBalanceConfig: async (patch) => {
    const cur = get().config;
    const next: AppConfig = {
      ...cur,
      balanceConfig: {
        ...DEFAULT_APP_CONFIG.balanceConfig,
        ...cur.balanceConfig,
        ...patch,
      },
    };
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

  togglePinSession: async (sessionFile) => {
    const cur = get().config.pinnedSessions ?? [];
    const target = normKey(sessionFile);
    const exists = cur.some((p) => normKey(p) === target);
    const pinnedSessions = exists
      ? cur.filter((p) => normKey(p) !== target)
      : [sessionFile, ...cur];
    const next = { ...get().config, pinnedSessions };
    set({ config: next });
    await ipc.saveAppConfig(next);
  },

  setSidebarWidth: (width, persist = false) => {
    const clamped = Math.max(200, Math.min(420, Math.round(width)));
    const next = { ...get().config, sidebarWidth: clamped };
    set({ config: next });
    if (persist) void ipc.saveAppConfig(next).catch(() => {});
  },

  toggleSidebarCollapsed: async () => {
    const next = {
      ...get().config,
      sidebarCollapsed: !get().config.sidebarCollapsed,
    };
    set({ config: next });
    await ipc.saveAppConfig(next);
  },

  setRightPaneWidth: (width, persist = false) => {
    const clamped = Math.max(260, Math.min(680, Math.round(width)));
    const next = { ...get().config, rightPaneWidth: clamped };
    set({ config: next });
    if (persist) void ipc.saveAppConfig(next).catch(() => {});
  },

  setTerminalHeight: (height, persist = false) => {
    const clamped = Math.max(140, Math.min(520, Math.round(height)));
    const next = { ...get().config, terminalHeight: clamped };
    set({ config: next });
    if (persist) void ipc.saveAppConfig(next).catch(() => {});
  },

  toggleRightDrawer: (mode) =>
    set((s) => ({ rightDrawerMode: s.rightDrawerMode === mode ? null : mode })),
  openRightDrawer: (mode) => set({ rightDrawerMode: mode }),
  closeRightDrawer: () => set({ rightDrawerMode: null }),
  toggleTerminal: () => set((s) => ({ terminalOpen: !s.terminalOpen })),
  setUpdatePopoverOpen: (updatePopoverOpen) => set({ updatePopoverOpen }),
  setSettingsOpen: (settingsOpen, focusSection = null) =>
    set({ settingsOpen, settingsFocusSection: settingsOpen ? focusSection : null }),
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
