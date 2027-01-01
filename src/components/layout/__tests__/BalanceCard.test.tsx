import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ipc } from "../../../lib/ipc";
import { useBalanceStore } from "../../../stores/balanceStore";
import { useSettingsStore } from "../../../stores/settingsStore";
import { useWorkspaceStore } from "../../../stores/workspaceStore";
import { SettingsModal } from "../../modals/SettingsModal";
import { Sidebar } from "../Sidebar";

describe("CC Switch-style BalanceCard, collapsed popover, and Settings", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useWorkspaceStore.setState({ projects: [], selectedProjectCwd: null });
    useSettingsStore.setState({
      settingsOpen: false,
      config: {
        ...useSettingsStore.getState().config,
        sidebarCollapsed: false,
        balanceConfig: {
          enabled: true,
          autoRefreshAfterTurn: true,
        },
      },
    });
    useBalanceStore.setState({
      overview: {
        fetchedAtMs: Date.now(),
        providers: [
          {
            id: "deepseek:cc-switch-deep-seek",
            kind: "deepseek",
            displayName: "DeepSeek",
            sourceLabel: "models.json · cc-switch-deep-seek",
            keyHint: "sk-...7766",
            status: "ok",
            isAvailable: true,
            primaryCurrency: "CNY",
            primaryBalance: "100.00",
            balances: [
              {
                currency: "CNY",
                totalBalance: "100.00",
                grantedBalance: "2.00",
                toppedUpBalance: "98.00",
              },
            ],
            quotaWindows: [],
            dashboardUrl: "https://platform.deepseek.com/top_up",
            error: null,
            fetchedAtMs: Date.now(),
          },
          {
            id: "opencode:quickpi-key",
            kind: "opencode",
            displayName: "OpenCode Go",
            sourceLabel: "quickPI Settings",
            keyHint: "oc_...efgh",
            status: "ok",
            isAvailable: true,
            primaryCurrency: null,
            primaryBalance: null,
            balances: [],
            quotaWindows: [
              {
                label: "5h",
                usedPercent: 24,
                status: "ok",
                resetsInSeconds: 3600,
              },
              {
                label: "Weekly",
                usedPercent: 18,
                status: "ok",
                resetsInSeconds: 259200,
              },
            ],
            dashboardUrl: "https://opencode.ai/console",
            error: null,
            fetchedAtMs: Date.now(),
          },
        ],
      },
      loading: false,
      error: null,
      lastFetchedAtMs: Date.now(),
      keyStatus: { configured: false, maskedHint: null },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders DeepSeek balance breakdown and OpenCode Go quota in expanded Sidebar", () => {
    render(<Sidebar />);
    expect(screen.getByText("DeepSeek")).toBeInTheDocument();
    expect(screen.getByText("¥100.00")).toBeInTheDocument();
    expect(screen.getByText(/Top-up ¥98\.00/i)).toBeInTheDocument();
    expect(screen.getByText(/Grant ¥2\.00/i)).toBeInTheDocument();
    expect(screen.getByText("OpenCode Go")).toBeInTheDocument();
    expect(screen.getByText(/5h 24%/i)).toBeInTheDocument();
    expect(screen.getByText(/Wk 18%/i)).toBeInTheDocument();
  });

  it("renders exhausted DeepSeek balance clearly without generic expired label", () => {
    useBalanceStore.setState({
      overview: {
        fetchedAtMs: Date.now(),
        providers: [
          {
            id: "deepseek:ds",
            kind: "deepseek",
            displayName: "DeepSeek",
            sourceLabel: "models.json · ds",
            keyHint: "sk-...0000",
            status: "exhausted",
            isAvailable: false,
            primaryCurrency: "CNY",
            primaryBalance: "0.00",
            balances: [
              {
                currency: "CNY",
                totalBalance: "0.00",
                grantedBalance: "0.00",
                toppedUpBalance: "0.00",
              },
            ],
            quotaWindows: [],
            dashboardUrl: "https://platform.deepseek.com/top_up",
            error: null,
            fetchedAtMs: Date.now(),
          },
        ],
      },
    });

    render(<Sidebar />);
    expect(screen.getByText("¥0.00")).toBeInTheDocument();
    expect(screen.getByText(/Exhausted/i)).toBeInTheDocument();
    expect(screen.queryByText(/Plan Expired/i)).not.toBeInTheDocument();
  });

  it("opens floating balance popover from collapsed sidebar rail wallet button", () => {
    useSettingsStore.setState({
      config: {
        ...useSettingsStore.getState().config,
        sidebarCollapsed: true,
      },
    });

    render(<Sidebar />);
    const walletBtn = screen.getByRole("button", { name: /API Balance/i });
    fireEvent.click(walletBtn);
    expect(screen.getByText("DeepSeek")).toBeInTheDocument();
    expect(screen.getByText("¥100.00")).toBeInTheDocument();
  });

  it("enforces 60s debounce on refreshIfStale while manual refresh bypasses debounce", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-01T10:00:00Z"));
    const querySpy = vi.spyOn(ipc, "balanceQueryAll").mockResolvedValue({
      providers: [],
      fetchedAtMs: Date.now(),
    });
    useBalanceStore.setState({ lastFetchedAtMs: 0, loading: false });

    await useBalanceStore.getState().refresh(true);
    expect(querySpy).toHaveBeenCalledTimes(1);

    // Immediately after (< 60s): debounced no-op
    await useBalanceStore.getState().refreshIfStale(60_000);
    expect(querySpy).toHaveBeenCalledTimes(1);

    // Advance 61s: fires automatically
    vi.advanceTimersByTime(61_000);
    await useBalanceStore.getState().refreshIfStale(60_000);
    expect(querySpy).toHaveBeenCalledTimes(2);
  });

  it("saves and clears optional OpenCode API key in SettingsModal showing only masked hint", async () => {
    const setKeySpy = vi
      .spyOn(ipc, "balanceSetOpencodeKey")
      .mockResolvedValue({ configured: true, maskedHint: "oc_...3456" });
    vi.spyOn(ipc, "balanceQueryAll").mockResolvedValue({
      providers: [],
      fetchedAtMs: Date.now(),
    });
    useSettingsStore.setState({ settingsOpen: true });

    render(<SettingsModal />);
    const input = screen.getByLabelText(/OpenCode Go API Key/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "oc_sk_test_123456" } });
    fireEvent.click(screen.getByRole("button", { name: /Save Key/i }));

    await waitFor(() => {
      expect(setKeySpy).toHaveBeenCalledWith("oc_sk_test_123456");
      expect(screen.getByText(/oc_\.\.\.3456/)).toBeInTheDocument();
      expect(input.value).toBe("");
    });

    setKeySpy.mockResolvedValue({ configured: false, maskedHint: null });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Remove Key/i }));
    });
    await waitFor(() => {
      expect(setKeySpy).toHaveBeenCalledWith(null);
    });
  });
});
