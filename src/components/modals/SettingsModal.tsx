import { open } from "@tauri-apps/plugin-dialog";
import { FolderSearch, Sparkles, Terminal, Wallet, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useBalanceStore } from "../../stores/balanceStore";
import { useSettingsStore } from "../../stores/settingsStore";
import type { ParticlePreset } from "../../types/quickpi";
import { PARTICLE_PRESETS } from "../particles/presets";

export function SettingsModal() {
  const {
    settingsOpen,
    settingsFocusSection,
    setSettingsOpen,
    config,
    piStatus,
    setParticlePreset,
    setPiExecutablePath,
    setDefaultWorkspace,
    setDefaultWorktreeEnabled,
    setBalanceConfig,
    setReducedMotionOverride,
    installBridge,
    uninstallBridge,
  } = useSettingsStore();
  const { keyStatus, loadKeyStatus, setOpencodeKey } = useBalanceStore();

  const [bridgeBusy, setBridgeBusy] = useState(false);
  const [bridgeMsg, setBridgeMsg] = useState<string | null>(null);
  const [opencodeKeyDraft, setOpencodeKeyDraft] = useState("");
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyMsg, setKeyMsg] = useState<string | null>(null);
  const balanceSectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!settingsOpen) return;
    void loadKeyStatus();
    if (settingsFocusSection === "balance") {
      balanceSectionRef.current?.scrollIntoView?.({
        behavior: "smooth",
        block: "center",
      });
    }
  }, [settingsOpen, settingsFocusSection, loadKeyStatus]);

  if (!settingsOpen) return null;

  const handleSaveOpencodeKey = async () => {
    const trimmed = opencodeKeyDraft.trim();
    if (!trimmed) return;
    setKeyBusy(true);
    setKeyMsg(null);
    try {
      await setOpencodeKey(trimmed);
      setOpencodeKeyDraft("");
      setKeyMsg("Saved OpenCode Go API key in quickPI balance_secrets.json.");
    } catch (err) {
      setKeyMsg(String(err));
    } finally {
      setKeyBusy(false);
    }
  };

  const handleRemoveOpencodeKey = async () => {
    setKeyBusy(true);
    setKeyMsg(null);
    try {
      await setOpencodeKey(null);
      setKeyMsg("Removed OpenCode Go API key override.");
    } catch (err) {
      setKeyMsg(String(err));
    } finally {
      setKeyBusy(false);
    }
  };

  const handleBrowsePi = async () => {
    try {
      const picked = await open({ multiple: false, directory: false });
      if (typeof picked === "string" && picked) {
        await setPiExecutablePath(picked);
      }
    } catch {
      // Cancelled
    }
  };

  const handleBrowseWorkspace = async () => {
    try {
      const picked = await open({ multiple: false, directory: true });
      if (typeof picked === "string" && picked) {
        await setDefaultWorkspace(picked);
      }
    } catch {
      // Cancelled
    }
  };

  const handleBridgeToggle = async () => {
    setBridgeBusy(true);
    setBridgeMsg(null);
    try {
      if (piStatus?.bridgeInstalled) {
        await uninstallBridge();
        setBridgeMsg("Removed /quickpi companion from Pi settings.");
      } else {
        await installBridge();
        setBridgeMsg("Installed /quickpi command in uninstall-safe local directory.");
      }
    } catch (err) {
      setBridgeMsg(String(err));
    } finally {
      setBridgeBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4"
      onClick={() => setSettingsOpen(false)}
    >
      <div
        className="w-full max-w-xl max-h-[85vh] rounded-2xl border border-sky-400/30 bg-[#0A0F1B] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              quickPI Settings
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer"
            aria-label="Close Settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto qp-scroll p-5 space-y-5 text-xs">
          {/* Particle Theme Presets */}
          <section className="space-y-2">
            <div className="font-mono-code text-[11px] uppercase tracking-wider text-slate-400">
              Particle Motion Aesthetic
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(PARTICLE_PRESETS) as ParticlePreset[]).map((key) => {
                const p = PARTICLE_PRESETS[key];
                const selected = config.particlePreset === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => void setParticlePreset(key)}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                      selected
                        ? "border-sky-400 bg-sky-500/12"
                        : "border-white/10 bg-white/4 hover:bg-white/8"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-100">
                        {p.name}
                      </span>
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{
                          backgroundColor: p.accent,
                          boxShadow: `0 0 8px ${p.accent}`,
                        }}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">{p.tagline}</p>
                  </button>
                );
              })}
            </div>
            <label className="flex items-center gap-2 text-slate-300 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={config.reducedMotionOverride === false}
                onChange={(e) =>
                  void setReducedMotionOverride(e.target.checked ? false : null)
                }
                className="accent-sky-400"
              />
              <span>Force particles even when OS reduced-motion is enabled</span>
            </label>
          </section>

          {/* Default Startup Workspace */}
          <section className="space-y-2">
            <div className="font-mono-code text-[11px] uppercase tracking-wider text-slate-400">
              Default Startup Workspace
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                aria-label="Default Startup Workspace"
                value={
                  config.defaultWorkspace ||
                  "None (show welcome screen on launch)"
                }
                className="flex-1 rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 font-mono-code text-[11px] text-slate-300"
              />
              <button
                type="button"
                onClick={handleBrowseWorkspace}
                className="px-2.5 py-1.5 rounded-lg border border-white/12 bg-white/6 hover:bg-white/12 text-slate-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <FolderSearch className="w-3.5 h-3.5" />
                <span>Choose</span>
              </button>
              {config.defaultWorkspace && (
                <button
                  type="button"
                  onClick={() => void setDefaultWorkspace(null)}
                  className="px-2.5 py-1.5 rounded-lg text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              When set, quickPI automatically starts a ready Pi agent thread in this folder on launch.
            </p>
          </section>

          {/* Pi Executable Override */}
          <section className="space-y-2">
            <div className="font-mono-code text-[11px] uppercase tracking-wider text-slate-400">
              External Pi CLI Runtime
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={
                  config.piExecutablePath ||
                  `Auto-resolved (${piStatus?.source ?? "unknown"}: ${piStatus?.programPath ?? "not found"})`
                }
                className="flex-1 rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 font-mono-code text-[11px] text-slate-300"
              />
              <button
                type="button"
                onClick={handleBrowsePi}
                className="px-2.5 py-1.5 rounded-lg border border-white/12 bg-white/6 hover:bg-white/12 text-slate-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <FolderSearch className="w-3.5 h-3.5" />
                <span>Override</span>
              </button>
              {config.piExecutablePath && (
                <button
                  type="button"
                  onClick={() => void setPiExecutablePath(null)}
                  className="px-2 py-1.5 rounded-lg text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
          </section>

          {/* API Balance & Quota (DeepSeek Official + OpenCode Go) */}
          <section
            ref={balanceSectionRef}
            className="space-y-2.5 rounded-xl border border-white/10 bg-white/3 p-3.5"
          >
            <div className="flex items-center gap-2">
              <Wallet className="w-4 h-4 text-sky-400" />
              <div className="font-mono-code text-[11px] uppercase tracking-wider text-slate-300">
                API Balance &amp; Quota
              </div>
            </div>
            <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.balanceConfig?.enabled !== false}
                onChange={(e) =>
                  void setBalanceConfig({ enabled: e.target.checked })
                }
                className="accent-sky-400"
              />
              <span>Show API Balance card in sidebar footer</span>
            </label>
            <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.balanceConfig?.autoRefreshAfterTurn !== false}
                onChange={(e) =>
                  void setBalanceConfig({
                    autoRefreshAfterTurn: e.target.checked,
                  })
                }
                className="accent-sky-400"
              />
              <span>Auto-refresh balance after turns (60s debounce)</span>
            </label>
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <label htmlFor="qp-opencode-key">
                  OpenCode Go API Key (optional override)
                </label>
                {keyStatus.configured && keyStatus.maskedHint && (
                  <span className="font-mono-code text-emerald-300">
                    Configured: {keyStatus.maskedHint}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="qp-opencode-key"
                  aria-label="OpenCode Go API Key"
                  type="password"
                  value={opencodeKeyDraft}
                  onChange={(e) => setOpencodeKeyDraft(e.target.value)}
                  placeholder="Auto-reads Pi models.json / auth.json when blank"
                  className="flex-1 rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 font-mono-code text-[11px] text-slate-200 focus:outline-none focus:border-sky-400/50"
                />
                <button
                  type="button"
                  disabled={keyBusy || !opencodeKeyDraft.trim()}
                  onClick={() => void handleSaveOpencodeKey()}
                  className="px-2.5 py-1.5 rounded-lg bg-sky-400 text-slate-950 font-medium hover:bg-sky-300 cursor-pointer disabled:opacity-40"
                >
                  Save Key
                </button>
                {keyStatus.configured && (
                  <button
                    type="button"
                    disabled={keyBusy}
                    onClick={() => void handleRemoveOpencodeKey()}
                    className="px-2.5 py-1.5 rounded-lg border border-rose-400/35 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25 cursor-pointer disabled:opacity-40"
                  >
                    Remove Key
                  </button>
                )}
              </div>
              <p className="text-[10px] text-slate-500">
                DeepSeek Official is detected automatically from ~/.pi/agent/models.json (read-only). Stored keys never leave Rust.
              </p>
              {keyMsg && (
                <div className="font-mono-code text-[11px] text-sky-300">
                  {keyMsg}
                </div>
              )}
            </div>
          </section>

          {/* Optional Decoupled /quickpi CLI Bridge */}
          <section className="space-y-2 rounded-xl border border-white/10 bg-white/3 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-emerald-400" />
                <div>
                  <div className="font-semibold text-slate-100">
                    Optional `/quickpi` CLI Companion Command
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Run `/quickpi` inside terminal Pi to hand off the active
                    session into quickPI. Installed in an uninstall-safe folder.
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={bridgeBusy}
                onClick={() => void handleBridgeToggle()}
                className={`px-3 py-1.5 rounded-lg font-medium shrink-0 cursor-pointer disabled:opacity-40 transition ${
                  piStatus?.bridgeInstalled
                    ? "border border-rose-400/35 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
                    : "bg-sky-400 text-slate-950 hover:bg-sky-300"
                }`}
              >
                {bridgeBusy
                  ? "Working..."
                  : piStatus?.bridgeInstalled
                    ? "Uninstall /quickpi"
                    : "Install /quickpi"}
              </button>
            </div>
            {bridgeMsg && (
              <div className="font-mono-code text-[11px] text-sky-300">
                {bridgeMsg}
              </div>
            )}
          </section>

          {/* Defaults & Shortcuts */}
          <section className="space-y-2">
            <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.defaultWorktreeEnabled}
                onChange={(e) =>
                  void setDefaultWorktreeEnabled(e.target.checked)
                }
                className="accent-sky-400"
              />
              <span>Enable Git Worktree isolation by default for new threads</span>
            </label>

            <div className="pt-2 grid grid-cols-2 gap-1.5 font-mono-code text-[11px] text-slate-400">
              <div>Ctrl+K · Search &amp; Commands</div>
              <div>Ctrl+N · New Thread</div>
              <div>Ctrl+B · Collapse Sidebar</div>
              <div>Ctrl+Shift+F · Workspace Files</div>
              <div>Ctrl+Shift+D · Changes Review</div>
              <div>Ctrl+Shift+T · Session Tree</div>
              <div>Ctrl+` · ConPTY Terminal</div>
              <div>Esc · Clear Queue &amp; Abort</div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
