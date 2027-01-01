import type {
  DiscoverableCommand,
  PiModel,
  SessionEntry,
  ThinkingLevel,
} from "./pi";

export interface InitialPiMetadata {
  source: "cache" | "models_json" | "empty";
  model: PiModel | null;
  availableModels: PiModel[];
  thinkingLevel: ThinkingLevel | null;
  availableThinkingLevels: ThinkingLevel[];
  commands: DiscoverableCommand[];
}

export type ParticlePreset = "constellation" | "telemetry" | "pulse" | "off";

export type AgentVisualState = "idle" | "thinking" | "tool_running" | "error";

export interface WorktreeMeta {
  worktreePath: string;
  parentRepoPath: string;
  branch: string;
  baseSha: string;
  baseRef: string;
  createdAt: string;
}

export interface OutdatedPackageInfo {
  name: string;
  source: string;
  installedVersion: string | null;
  latestVersion: string | null;
  outdated: boolean;
}

export interface OutdatedStatus {
  checkedAtMs: number;
  offline: boolean;
  piInstalledVersion: string | null;
  piLatestVersion: string | null;
  piOutdated: boolean;
  packages: OutdatedPackageInfo[];
  totalOutdatedCount: number;
}

export interface BalanceConfig {
  enabled: boolean;
  autoRefreshAfterTurn: boolean;
}

export interface BalanceCurrencyInfo {
  currency: string;
  totalBalance: string;
  grantedBalance: string | null;
  toppedUpBalance: string | null;
}

export interface QuotaWindowInfo {
  label: string;
  usedPercent: number;
  status: string | null;
  resetsInSeconds: number | null;
}

export interface ProviderBalanceSnapshot {
  id: string;
  kind: "deepseek" | "opencode" | string;
  displayName: string;
  sourceLabel: string;
  keyHint: string | null;
  status: "ok" | "low" | "exhausted" | "auth_error" | "error" | string;
  isAvailable: boolean | null;
  primaryCurrency: string | null;
  primaryBalance: string | null;
  balances: BalanceCurrencyInfo[];
  quotaWindows: QuotaWindowInfo[];
  dashboardUrl: string | null;
  error: string | null;
  fetchedAtMs: number;
}

export interface BalanceOverview {
  providers: ProviderBalanceSnapshot[];
  fetchedAtMs: number;
}

export interface BalanceKeyStatus {
  configured: boolean;
  maskedHint: string | null;
}

export type RightPaneMode = "review" | "files" | "tree";

export interface AppConfig {
  particlePreset: ParticlePreset;
  piExecutablePath: string | null;
  defaultWorkspace: string | null;
  pinnedProjects: string[];
  pinnedSessions: string[];
  projectTrust: Record<string, boolean>;
  worktrees: Record<string, WorktreeMeta>;
  defaultWorktreeEnabled: boolean;
  lastOutdatedCheckMs: number | null;
  cachedOutdated: OutdatedStatus | null;
  balanceConfig: BalanceConfig;
  reducedMotionOverride: boolean | null;
  sidebarWidth: number | null;
  sidebarCollapsed: boolean;
  rightPaneWidth: number | null;
  terminalHeight: number | null;
}

export const DEFAULT_APP_CONFIG: AppConfig = {
  particlePreset: "constellation",
  piExecutablePath: null,
  defaultWorkspace: null,
  pinnedProjects: [],
  pinnedSessions: [],
  projectTrust: {},
  worktrees: {},
  defaultWorktreeEnabled: false,
  lastOutdatedCheckMs: null,
  cachedOutdated: null,
  balanceConfig: {
    enabled: true,
    autoRefreshAfterTurn: true,
  },
  reducedMotionOverride: null,
  sidebarWidth: null,
  sidebarCollapsed: false,
  rightPaneWidth: null,
  terminalHeight: null,
};

export interface PiStatus {
  found: boolean;
  version: string | null;
  programPath: string | null;
  source: "override" | "env" | "managed" | "path" | "missing";
  agentDir: string;
  bridgeInstalled: boolean;
  error: string | null;
}

export interface SessionSummary {
  id: string;
  sessionFile: string;
  cwd: string;
  projectKey: string;
  title: string;
  timestamp: string;
  mtimeMs: number;
  messageCount: number;
  worktreeBranch: string | null;
  worktreePath: string | null;
  worktreeMissing: boolean;
  parentRepoPath: string | null;
}

export interface ProjectSummary {
  cwd: string;
  name: string;
  pinned: boolean;
  isGitRepo: boolean;
  sessions: SessionSummary[];
}

export interface SessionSnapshot {
  sessionId: string;
  sessionFile: string;
  cwd: string;
  mtimeMs: number;
  fileSize: number;
  entries: SessionEntry[];
  worktreeMissing: boolean;
  parentRepoPath: string | null;
}

export type TrustEvaluationStatus =
  | "no_protected_resources"
  | "approved"
  | "denied"
  | "needs_prompt";

export interface TrustCheckResult {
  status: TrustEvaluationStatus;
  canonicalPath: string;
  source: string | null;
  resources: string[];
}

export interface GitChangeFile {
  path: string;
  status: "modified" | "added" | "deleted" | "renamed" | "untracked";
  additions: number;
  deletions: number;
}

export interface GitChangesSummary {
  isGitRepo: boolean;
  branch: string | null;
  isWorktree: boolean;
  baseRef: string | null;
  baseSha: string | null;
  files: GitChangeFile[];
  totalAdditions: number;
  totalDeletions: number;
  dirtyWorkingTree: boolean;
}

export interface InstalledPackage {
  source: string;
  name: string;
  scope: "user" | "project";
  installedVersion: string | null;
  filtered: boolean;
}

export type UpdateTarget =
  | { kind: "self_core" }
  | { kind: "extensions" }
  | { kind: "all" }
  | { kind: "models" }
  | { kind: "single_package"; source: string };

export interface UpdateLogEvent {
  runId: string;
  stream: "stdout" | "stderr" | "system";
  line: string;
}

export interface UpdateRunResult {
  status: "completed" | "failed" | "blocked_by_active_runs";
  exitCode: number | null;
  streamingThreadIds: string[];
  restartedIdleThreads: string[];
  busyThreadsNeedingRestart: string[];
  error: string | null;
}

export interface HandoffPayload {
  cwd: string;
  sessionFile: string | null;
  newSession: boolean;
}

export interface SessionSearchHit {
  session: SessionSummary;
  matchKind: "title" | "message";
  role: string | null;
  snippet: string;
  entryId: string | null;
  timestamp: string;
}

export interface WorkspaceFilePreview {
  path: string;
  content: string;
  truncated: boolean;
  binary: boolean;
  byteSize: number;
}
