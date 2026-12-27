import { create } from "zustand";
import { ipc } from "../lib/ipc";
import type { ProjectSummary } from "../types/quickpi";

interface WorkspaceStore {
  projects: ProjectSummary[];
  selectedProjectCwd: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
  selectProject: (cwd: string) => void;
}

export const useWorkspaceStore = create<WorkspaceStore>((set, get) => ({
  projects: [],
  selectedProjectCwd: null,
  loading: false,

  refresh: async () => {
    set({ loading: true });
    try {
      const projects = await ipc.listProjectsAndSessions();
      const cur = get().selectedProjectCwd;
      const nextSelected =
        cur && projects.some((p) => p.cwd === cur)
          ? cur
          : projects[0]?.cwd ?? null;
      set({ projects, selectedProjectCwd: nextSelected, loading: false });
    } catch {
      set({ loading: false });
    }
  },

  selectProject: (cwd) => set({ selectedProjectCwd: cwd }),
}));
