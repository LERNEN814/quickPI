import { create } from "zustand";
import { ipc } from "../lib/ipc";
import type {
  InstalledPackage,
  OutdatedStatus,
  UpdateLogEvent,
  UpdateRunResult,
  UpdateTarget,
} from "../types/quickpi";
import { useSettingsStore } from "./settingsStore";
import { useThreadStore } from "./threadStore";

interface UpdateStore {
  outdated: OutdatedStatus | null;
  packages: InstalledPackage[];
  checking: boolean;
  running: boolean;
  logs: UpdateLogEvent[];
  blockedWarning: { target: UpdateTarget; streamingThreadIds: string[] } | null;
  lastResult: UpdateRunResult | null;

  checkOutdated: (force?: boolean) => Promise<void>;
  refreshPackages: (projectCwd?: string | null) => Promise<void>;
  runUpdate: (
    target: UpdateTarget,
    forceWhileStreaming?: boolean,
    cwd?: string | null,
  ) => Promise<UpdateRunResult>;
  installPackage: (source: string, local: boolean, cwd?: string | null) => Promise<void>;
  removePackage: (source: string, local: boolean, cwd?: string | null) => Promise<void>;
  appendLog: (ev: UpdateLogEvent) => void;
  clearBlockedWarning: () => void;
}

export const useUpdateStore = create<UpdateStore>((set, get) => ({
  outdated: null,
  packages: [],
  checking: false,
  running: false,
  logs: [],
  blockedWarning: null,
  lastResult: null,

  checkOutdated: async (force = false) => {
    set({ checking: true });
    try {
      const outdated = await ipc.updateCheckOutdated(force);
      set({ outdated, checking: false });
    } catch {
      set({ checking: false });
    }
  },

  refreshPackages: async (projectCwd = null) => {
    try {
      const packages = await ipc.pkgList(projectCwd);
      set({ packages });
    } catch {
      // Ignore
    }
  },

  runUpdate: async (target, forceWhileStreaming = false, cwd = null) => {
    set({ running: true, blockedWarning: null, logs: [] });
    try {
      const result = await ipc.updateRunCommand(
        target,
        forceWhileStreaming,
        cwd,
      );
      if (result.status === "blocked_by_active_runs") {
        set({
          running: false,
          blockedWarning: {
            target,
            streamingThreadIds: result.streamingThreadIds,
          },
          lastResult: result,
        });
        return result;
      }
      if (result.status === "completed") {
        useThreadStore
          .getState()
          .markWorkersAfterUpdate(
            result.restartedIdleThreads,
            result.busyThreadsNeedingRestart,
          );
        await useSettingsStore.getState().refreshPiStatus();
        void get().checkOutdated(true);
        void get().refreshPackages();
      }
      set({ running: false, lastResult: result });
      return result;
    } catch (err) {
      const failed: UpdateRunResult = {
        status: "failed",
        exitCode: null,
        streamingThreadIds: [],
        restartedIdleThreads: [],
        busyThreadsNeedingRestart: [],
        error: String(err),
      };
      set({ running: false, lastResult: failed });
      return failed;
    }
  },

  installPackage: async (source, local, cwd = null) => {
    set({ running: true, logs: [], lastResult: null });
    try {
      const code = await ipc.pkgInstall(source, local, cwd);
      if (code !== 0) {
        set({
          lastResult: {
            status: "failed",
            exitCode: code,
            streamingThreadIds: [],
            restartedIdleThreads: [],
            busyThreadsNeedingRestart: [],
            error: `pi install ${source} exited with code ${code ?? "unknown"}`,
          },
        });
        return;
      }
      await get().refreshPackages(cwd);
      void get().checkOutdated(true);
    } catch (err) {
      set({
        lastResult: {
          status: "failed",
          exitCode: null,
          streamingThreadIds: [],
          restartedIdleThreads: [],
          busyThreadsNeedingRestart: [],
          error: String(err),
        },
      });
    } finally {
      set({ running: false });
    }
  },

  removePackage: async (source, local, cwd = null) => {
    set({ running: true, logs: [], lastResult: null });
    try {
      const code = await ipc.pkgRemove(source, local, cwd);
      if (code !== 0) {
        set({
          lastResult: {
            status: "failed",
            exitCode: code,
            streamingThreadIds: [],
            restartedIdleThreads: [],
            busyThreadsNeedingRestart: [],
            error: `pi remove ${source} exited with code ${code ?? "unknown"}`,
          },
        });
        return;
      }
      await get().refreshPackages(cwd);
      void get().checkOutdated(true);
    } catch (err) {
      set({
        lastResult: {
          status: "failed",
          exitCode: null,
          streamingThreadIds: [],
          restartedIdleThreads: [],
          busyThreadsNeedingRestart: [],
          error: String(err),
        },
      });
    } finally {
      set({ running: false });
    }
  },

  appendLog: (ev) => set((s) => ({ logs: [...s.logs.slice(-199), ev] })),
  clearBlockedWarning: () => set({ blockedWarning: null }),
}));
