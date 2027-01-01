import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  ExtensionUiRequest,
  ExtensionUiResponse,
  RpcCommand,
  RpcResponse,
  RpcSessionEvent,
} from "../types/pi";
import type {
  AppConfig,
  BalanceKeyStatus,
  BalanceOverview,
  GitChangesSummary,
  HandoffPayload,
  InitialPiMetadata,
  InstalledPackage,
  OutdatedStatus,
  PiStatus,
  ProjectSummary,
  SessionSearchHit,
  SessionSnapshot,
  TrustCheckResult,
  UpdateLogEvent,
  UpdateRunResult,
  UpdateTarget,
  WorkspaceFilePreview,
  WorktreeMeta,
} from "../types/quickpi";

export interface StartThreadInput {
  threadId: string;
  cwd: string;
  sessionFile?: string | null;
  forkFrom?: string | null;
  initialName?: string | null;
  trustOverride?: boolean | null;
}

export const ipc = {
  resolvePiStatus: () => invoke<PiStatus>("resolve_pi_status"),
  getAppConfig: () => invoke<AppConfig>("get_app_config"),
  saveAppConfig: (config: AppConfig) => invoke<void>("save_app_config", { config }),
  getInitialPiMetadata: () =>
    invoke<InitialPiMetadata>("get_initial_pi_metadata"),
  saveCachedPiMetadata: (metadata: Omit<InitialPiMetadata, "source">) =>
    invoke<void>("save_cached_pi_metadata", { metadata }),
  balanceQueryAll: (force: boolean) =>
    invoke<BalanceOverview>("balance_query_all", { force }),
  balanceSetOpencodeKey: (apiKey: string | null) =>
    invoke<BalanceKeyStatus>("balance_set_opencode_key", { apiKey }),
  balanceGetKeyStatus: () =>
    invoke<BalanceKeyStatus>("balance_get_key_status"),
  listProjectsAndSessions: () => invoke<ProjectSummary[]>("list_projects_and_sessions"),
  searchSessions: (query: string, limit = 30) =>
    invoke<SessionSearchHit[]>("search_sessions", { query, limit }),
  readWorkspaceFile: (cwd: string, filePath: string) =>
    invoke<WorkspaceFilePreview>("read_workspace_file", { cwd, filePath }),
  readSessionEntries: (sessionFile: string) =>
    invoke<SessionSnapshot>("read_session_entries_cmd", { sessionFile }),
  checkProjectTrust: (cwd: string) =>
    invoke<TrustCheckResult>("check_project_trust", { cwd }),
  saveProjectTrust: (cwd: string, approved: boolean) =>
    invoke<void>("save_project_trust", { cwd, approved }),

  threadStart: (input: StartThreadInput) => invoke<void>("thread_start", { input }),
  threadSendRpc: <T = unknown>(threadId: string, command: RpcCommand | Record<string, unknown>) =>
    invoke<RpcResponse<T>>("thread_send_rpc", { threadId, command }),
  threadRespondExtUi: (threadId: string, response: ExtensionUiResponse) =>
    invoke<void>("thread_respond_ext_ui", { threadId, response }),
  threadClose: (threadId: string) => invoke<void>("thread_close", { threadId }),

  gitGetChanges: (cwd: string) => invoke<GitChangesSummary>("git_get_changes", { cwd }),
  gitGetDiff: (cwd: string, filePath: string) =>
    invoke<string>("git_get_diff", { cwd, filePath }),
  gitCreateWorktree: (repoRoot: string, slug: string) =>
    invoke<WorktreeMeta>("git_create_worktree", { repoRoot, slug }),
  gitRemoveWorktree: (worktreePath: string, force: boolean, deleteBranch: boolean) =>
    invoke<void>("git_remove_worktree", { worktreePath, force, deleteBranch }),
  listWorkspaceFiles: (cwd: string, query?: string, limit?: number) =>
    invoke<string[]>("list_workspace_files", { cwd, query: query ?? null, limit: limit ?? 40 }),

  updateCheckOutdated: (force: boolean) =>
    invoke<OutdatedStatus>("update_check_outdated", { force }),
  updateRunCommand: (
    target: UpdateTarget,
    forceWhileStreaming: boolean,
    cwd?: string | null,
  ) =>
    invoke<UpdateRunResult>("update_run_command", {
      target,
      forceWhileStreaming,
      cwd: cwd ?? null,
    }),
  pkgList: (projectCwd?: string | null) =>
    invoke<InstalledPackage[]>("pkg_list", { projectCwd: projectCwd ?? null }),
  pkgInstall: (source: string, local: boolean, cwd?: string | null) =>
    invoke<number | null>("pkg_install", { source, local, cwd: cwd ?? null }),
  pkgRemove: (source: string, local: boolean, cwd?: string | null) =>
    invoke<number | null>("pkg_remove", { source, local, cwd: cwd ?? null }),

  ptySpawn: (ptyId: string, cwd: string, cols: number, rows: number) =>
    invoke<void>("pty_spawn", { ptyId, cwd, cols, rows }),
  ptyWrite: (ptyId: string, data: string) => invoke<void>("pty_write", { ptyId, data }),
  ptyResize: (ptyId: string, cols: number, rows: number) =>
    invoke<void>("pty_resize", { ptyId, cols, rows }),
  ptyKill: (ptyId: string) => invoke<void>("pty_kill", { ptyId }),
  openInExternalTerminal: (
    threadId: string | null,
    cwd: string,
    sessionFile: string | null,
  ) => invoke<void>("open_in_external_terminal", { threadId, cwd, sessionFile }),

  installCliBridge: () => invoke<void>("install_cli_bridge"),
  uninstallCliBridge: () => invoke<void>("uninstall_cli_bridge"),
  takePendingHandoff: () => invoke<HandoffPayload | null>("take_pending_handoff"),
  quitApp: (force: boolean) => invoke<string[]>("quit_app", { force }),
};

export interface HostEventMap {
  "quickpi://rpc-event": { threadId: string; event: RpcSessionEvent };
  "quickpi://ext-ui": { threadId: string; request: ExtensionUiRequest };
  "quickpi://worker-exit": {
    threadId: string;
    exitCode: number | null;
    stderrTail: string[];
  };
  "quickpi://update-log": UpdateLogEvent;
  "quickpi://update-done": UpdateRunResult;
  "quickpi://pty-data": { ptyId: string; data: string };
  "quickpi://sessions-changed": { kind: "sessions" | "settings" };
  "quickpi://handoff-open": HandoffPayload;
  "quickpi://tray-new-thread": Record<string, never>;
  "quickpi://quit-requested": { streamingThreadIds: string[] };
}

export function onHostEvent<K extends keyof HostEventMap>(
  eventName: K,
  handler: (payload: HostEventMap[K]) => void,
): Promise<UnlistenFn> {
  return listen<HostEventMap[K]>(eventName, (ev) => handler(ev.payload));
}
