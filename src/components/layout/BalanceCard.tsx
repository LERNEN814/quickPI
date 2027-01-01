import { openUrl } from "@tauri-apps/plugin-opener";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  RefreshCw,
  Settings,
  Wallet,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useBalanceStore } from "../../stores/balanceStore";
import { useSettingsStore } from "../../stores/settingsStore";
import type { ProviderBalanceSnapshot } from "../../types/quickpi";

function currencySymbol(currency: string | null | undefined): string {
  if (!currency) return "";
  const up = currency.toUpperCase();
  if (up === "CNY") return "¥";
  if (up === "USD") return "$";
  return `${up} `;
}

function statusColorClass(status: ProviderBalanceSnapshot["status"]): string {
  if (status === "ok") return "text-emerald-300";
  if (status === "low") return "text-amber-300";
  return "text-rose-300";
}

function formatResetCountdown(seconds: number | null): string | null {
  if (seconds == null || seconds <= 0) return null;
  const days = Math.floor(seconds / 86400);
  if (days >= 1) return `resets in ${days}d`;
  const hours = Math.floor(seconds / 3600);
  if (hours >= 1) return `resets in ${hours}h`;
  const mins = Math.max(1, Math.floor(seconds / 60));
  return `resets in ${mins}m`;
}

function formatRelativeUpdated(tsMs: number): string {
  if (!tsMs) return "Not checked yet";
  const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));
  if (diffSec < 15) return "Updated just now";
  if (diffSec < 60) return `Updated ${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Updated ${mins}m ago`;
  return `Updated ${Math.floor(mins / 60)}h ago`;
}

function shortWindowLabel(label: string): string {
  if (label === "Weekly") return "Wk";
  if (label === "Monthly") return "Mo";
  return label;
}

function ProviderRow({ provider }: { provider: ProviderBalanceSnapshot }) {
  const [expanded, setExpanded] = useState(false);

  const primaryBalanceInfo =
    provider.balances.find(
      (b) =>
        provider.primaryCurrency &&
        b.currency.toUpperCase() === provider.primaryCurrency.toUpperCase(),
    ) ?? provider.balances[0];
  const sym = currencySymbol(provider.primaryCurrency);

  const firstWindow = provider.quotaWindows[0];
  const extraWindows = provider.quotaWindows.slice(1);

  return (
    <div className="rounded-lg border border-white/8 bg-white/4 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-2 py-1.5 text-left hover:bg-white/5 transition cursor-pointer"
      >
        <div className="flex items-center justify-between gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-200 truncate">
            {expanded ? (
              <ChevronDown className="w-3 h-3 text-slate-500 shrink-0" />
            ) : (
              <ChevronRight className="w-3 h-3 text-slate-500 shrink-0" />
            )}
            <span className="truncate">{provider.displayName}</span>
          </span>

          {provider.kind === "deepseek" ? (
            <span
              className={`font-mono-code text-xs font-semibold shrink-0 ${statusColorClass(provider.status)}`}
            >
              {provider.primaryBalance != null
                ? `${sym}${provider.primaryBalance}`
                : provider.status === "auth_error"
                  ? "Auth err"
                  : "Error"}
            </span>
          ) : firstWindow ? (
            <span
              className={`font-mono-code text-[11px] font-semibold shrink-0 ${statusColorClass(provider.status)}`}
            >
              {shortWindowLabel(firstWindow.label)}{" "}
              {Math.round(firstWindow.usedPercent)}%
            </span>
          ) : (
            <span
              className={`font-mono-code text-[11px] shrink-0 ${statusColorClass(provider.status)}`}
            >
              {provider.status === "auth_error" ? "Auth err" : "Error"}
            </span>
          )}
        </div>

        {/* Sub-summary line */}
        {provider.kind === "deepseek" && (
          <div className="mt-0.5 pl-4 font-mono-code text-[10px] text-slate-400 truncate">
            {provider.status === "exhausted" ? (
              <span className="text-rose-300">Exhausted</span>
            ) : provider.error ? (
              <span className="text-rose-300">{provider.error}</span>
            ) : primaryBalanceInfo ? (
              <span>
                Top-up {sym}
                {primaryBalanceInfo.toppedUpBalance ?? "0.00"} · Grant {sym}
                {primaryBalanceInfo.grantedBalance ?? "0.00"}
              </span>
            ) : null}
          </div>
        )}

        {provider.kind === "opencode" && (
          <div className="mt-1 pl-4 space-y-1">
            {firstWindow ? (
              <>
                <div className="h-1 w-full rounded-full bg-white/10 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      firstWindow.usedPercent >= 95
                        ? "bg-rose-400"
                        : firstWindow.usedPercent >= 80
                          ? "bg-amber-400"
                          : "bg-sky-400"
                    }`}
                    style={{
                      width: `${Math.min(100, Math.max(0, firstWindow.usedPercent))}%`,
                    }}
                  />
                </div>
                {extraWindows.length > 0 && (
                  <div className="font-mono-code text-[10px] text-slate-400 flex items-center gap-2">
                    {extraWindows.map((w) => (
                      <span key={w.label}>
                        {shortWindowLabel(w.label)} {Math.round(w.usedPercent)}%
                      </span>
                    ))}
                  </div>
                )}
              </>
            ) : provider.error ? (
              <div className="font-mono-code text-[10px] text-rose-300 truncate">
                {provider.error}
              </div>
            ) : null}
          </div>
        )}
      </button>

      {expanded && (
        <div className="px-2.5 py-2 border-t border-white/8 bg-black/30 space-y-1.5 font-mono-code text-[10px] text-slate-400">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate">{provider.sourceLabel}</span>
            {provider.keyHint && (
              <span className="text-slate-500 shrink-0">{provider.keyHint}</span>
            )}
          </div>

          {provider.balances.length > 1 && (
            <div className="space-y-0.5">
              {provider.balances.map((b) => (
                <div
                  key={b.currency}
                  className="flex items-center justify-between text-slate-300"
                >
                  <span>{b.currency}</span>
                  <span>
                    {currencySymbol(b.currency)}
                    {b.totalBalance}
                  </span>
                </div>
              ))}
            </div>
          )}

          {provider.quotaWindows.length > 0 && (
            <div className="space-y-0.5">
              {provider.quotaWindows.map((w) => {
                const resetTxt = formatResetCountdown(w.resetsInSeconds);
                return (
                  <div
                    key={w.label}
                    className="flex items-center justify-between text-slate-300"
                  >
                    <span>
                      {w.label}: {Math.round(w.usedPercent)}%
                    </span>
                    {resetTxt && (
                      <span className="text-slate-500">{resetTxt}</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {provider.dashboardUrl && (
            <button
              type="button"
              onClick={() => void openUrl(provider.dashboardUrl!).catch(() => {})}
              className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200 cursor-pointer pt-0.5"
            >
              <span>Open Dashboard</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function BalanceCard({ compact = false }: { compact?: boolean }) {
  const { overview, loading, error, lastFetchedAtMs, refresh } =
    useBalanceStore();
  const { setSettingsOpen } = useSettingsStore();

  const providers = overview?.providers ?? [];

  if (!compact && providers.length === 0 && !loading && !error) {
    return (
      <div className="rounded-lg border border-white/8 bg-[#0B101E]/95 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] font-mono-code text-slate-400">
        <span className="inline-flex items-center gap-1.5 truncate">
          <Wallet className="w-3 h-3 text-sky-400 shrink-0" />
          <span className="truncate">API Balance</span>
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => void refresh(true)}
            className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer"
            title="Refresh API Balance"
            aria-label="Refresh API Balance"
          >
            <RefreshCw className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true, "balance")}
            className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer"
            title="Configure API Balance"
            aria-label="Configure API Balance"
          >
            <Settings className="w-3 h-3" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-white/10 bg-[#0B101E]/95 p-2 space-y-1.5">
      <div className="flex items-center justify-between gap-1.5 px-0.5">
        <span className="inline-flex items-center gap-1.5 text-[10px] font-mono-code uppercase tracking-wider text-slate-400">
          <Wallet className="w-3 h-3 text-sky-400" />
          <span>API Balance</span>
        </span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            disabled={loading}
            onClick={() => void refresh(true)}
            className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer disabled:opacity-40"
            title="Refresh API Balance"
            aria-label="Refresh API Balance"
          >
            <RefreshCw
              className={`w-3 h-3 ${loading ? "animate-spin text-sky-300" : ""}`}
            />
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true, "balance")}
            className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer"
            title="Balance Settings"
            aria-label="Balance Settings"
          >
            <Settings className="w-3 h-3" />
          </button>
        </div>
      </div>

      {providers.length > 0 ? (
        <div className="space-y-1">
          {providers.map((p) => (
            <ProviderRow key={p.id} provider={p} />
          ))}
        </div>
      ) : loading ? (
        <div className="px-1 py-1 font-mono-code text-[10px] text-slate-400">
          Checking balances...
        </div>
      ) : (
        <div className="px-1 py-1 font-mono-code text-[10px] text-slate-400">
          {error ?? "No DeepSeek / OpenCode key detected"}
        </div>
      )}

      {lastFetchedAtMs > 0 && (
        <div className="px-0.5 font-mono-code text-[9px] text-slate-500">
          {formatRelativeUpdated(lastFetchedAtMs)}
        </div>
      )}
    </div>
  );
}

export function CollapsedBalanceButton() {
  const [open, setOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const overview = useBalanceStore((s) => s.overview);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onClickOutside = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClickOutside);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClickOutside);
    };
  }, [open]);

  const providers = overview?.providers ?? [];
  const hasDanger = providers.some(
    (p) =>
      p.status === "exhausted" ||
      p.status === "auth_error" ||
      p.status === "error",
  );
  const hasLow = providers.some((p) => p.status === "low");
  const dotColor = hasDanger
    ? "bg-rose-400"
    : hasLow
      ? "bg-amber-400"
      : providers.length > 0
        ? "bg-emerald-400"
        : "bg-slate-500";

  return (
    <div ref={popoverRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="relative p-2 rounded-lg text-sky-300 hover:bg-white/10 cursor-pointer transition"
        title="API Balance"
        aria-label="API Balance"
      >
        <Wallet className="w-4 h-4" />
        <span
          className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${dotColor}`}
        />
      </button>

      {open && (
        <div className="fixed left-14 bottom-12 w-64 rounded-xl border border-sky-400/30 bg-[#0A0F1B] p-1.5 shadow-2xl z-40">
          <BalanceCard compact />
        </div>
      )}
    </div>
  );
}
