import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceConfig,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { groupModelPickerInstances } from "./modelPickerGroups";

const mockState = vi.hoisted(() => ({
  autoSwitch: true,
  canWriteSettings: true,
  canReadOrchestration: true,
  providerInstances: {} as Record<string, Partial<ProviderInstanceConfig>>,
  updateSettings: vi.fn(),
  refreshProviders: vi.fn<
    (input: {
      environmentId: EnvironmentId;
      input: { instanceId: ProviderInstanceId };
    }) => Promise<void>
  >(async () => {}),
}));

vi.mock("~/hooks/useSettings", () => ({
  useEnvironmentAutoSwitchAccounts: () => mockState.autoSwitch,
  useEnvironmentProviderInstances: () => mockState.providerInstances,
  useUpdateEnvironmentSettings: () => mockState.updateSettings,
}));

vi.mock("../../state/session", () => ({
  useEnvironmentScope: (_envId: unknown, scope: string) =>
    scope === "settings:write" ? mockState.canWriteSettings : mockState.canReadOrchestration,
}));

vi.mock("../../state/server", () => ({
  serverEnvironment: {
    refreshProviders: "refreshProviders",
  },
}));

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => mockState.refreshProviders,
}));

import { ModelPickerAccountSwitcher } from "./ModelPickerAccountSwitcher";

const ENV_ID = EnvironmentId.make("env:test");

function makeGroup() {
  const codexPrimary = ProviderInstanceId.make("codex");
  const codexBackup = ProviderInstanceId.make("codex_backup");
  const entries = deriveProviderInstanceEntries([
    {
      instanceId: codexPrimary,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex - alpha@example.com",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: {
        status: "authenticated",
        email: "alpha@example.com",
        label: "ChatGPT Plus Subscription",
      },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [{ slug: "gpt-5.4", name: "GPT-5.4", isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
      usageLimits: {
        checkedAt: "2026-01-01T00:00:00.000Z",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "5h",
            usedPercent: 100,
            windowDurationMins: 300,
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "7d",
            usedPercent: 40,
            windowDurationMins: 10080,
          },
        ],
      },
    },
    {
      instanceId: codexBackup,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex - beta@example.com",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated", email: "beta@example.com" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [{ slug: "gpt-5.4", name: "GPT-5.4", isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
      usageLimits: {
        checkedAt: "2026-01-01T00:00:00.000Z",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "5h",
            usedPercent: 12,
            windowDurationMins: 300,
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "7d",
            usedPercent: 25,
            windowDurationMins: 10080,
          },
        ],
      },
    },
  ]);
  return {
    codexPrimary,
    codexBackup,
    group: groupModelPickerInstances(entries)[0]!,
  };
}

it("shows Auto as a selectable option and distinguishes auto mode from a pinned account", async () => {
  mockState.autoSwitch = true;
  mockState.canWriteSettings = true;
  mockState.providerInstances = {};
  mockState.updateSettings.mockReset();

  const { codexPrimary, codexBackup, group } = makeGroup();
  const onSelectAccount = vi.fn();

  await using screen = await render(
    <ModelPickerAccountSwitcher
      environmentId={ENV_ID}
      group={group}
      selectedInstanceId={codexPrimary}
      onSelectAccount={onSelectAccount}
    />,
  );

  const trigger = screen.getByRole("button", { name: "Switch account for Codex" });
  await expect.element(trigger).toHaveAttribute("data-account-selection-mode", "auto");
  await expect.element(trigger.getByText("Auto")).toBeVisible();
  await expect.element(trigger.getByText("alpha@example.com")).toBeVisible();

  await trigger.click();
  const autoOption = page.getByRole("option", { name: /Auto-switch account/ });
  const alphaOption = page.getByRole("option", { name: /alpha@example\.com/ });
  const betaOption = page.getByRole("option", { name: /beta@example\.com/ });

  await expect.element(autoOption).toHaveAttribute("aria-selected", "true");
  await expect.element(alphaOption).toHaveAttribute("aria-selected", "false");
  await expect.element(alphaOption.getByText("Active")).toBeVisible();
  await expect.element(betaOption).toHaveAttribute("aria-selected", "false");

  // Selecting a specific account switches the current selection without turning global auto-switch off.
  await betaOption.click();
  expect(mockState.updateSettings).not.toHaveBeenCalled();
  expect(onSelectAccount).toHaveBeenCalledWith(codexBackup);

  mockState.autoSwitch = false;
  mockState.updateSettings.mockReset();
  const onSelectAccountAfterPin = vi.fn();

  await screen.rerender(
    <ModelPickerAccountSwitcher
      environmentId={ENV_ID}
      group={group}
      selectedInstanceId={codexPrimary}
      onSelectAccount={onSelectAccountAfterPin}
    />,
  );

  await expect.element(trigger).toHaveAttribute("data-account-selection-mode", "manual");
  await trigger.click();
  await expect
    .element(page.getByRole("option", { name: /Auto-switch account/ }))
    .toHaveAttribute("aria-selected", "false");
  await expect
    .element(page.getByRole("option", { name: /alpha@example\.com/ }))
    .toHaveAttribute("aria-selected", "true");

  // Re-enabling Auto from an exhausted account immediately switches to the healthy sibling.
  await page.getByRole("option", { name: /Auto-switch account/ }).click();
  expect(mockState.updateSettings).toHaveBeenCalledWith({ autoSwitchProviderAccounts: true });
  expect(onSelectAccountAfterPin).toHaveBeenCalledWith(codexBackup);
});

it("shows 5h and 7d remaining quota windows and refreshes all enabled accounts on demand", async () => {
  mockState.autoSwitch = true;
  mockState.canWriteSettings = true;
  mockState.canReadOrchestration = true;
  mockState.providerInstances = {};
  mockState.refreshProviders.mockReset();
  mockState.refreshProviders.mockResolvedValue(undefined);

  const { codexPrimary, codexBackup, group } = makeGroup();

  await using screen = await render(
    <ModelPickerAccountSwitcher
      environmentId={ENV_ID}
      group={group}
      selectedInstanceId={codexPrimary}
      onSelectAccount={vi.fn()}
    />,
  );

  // Header shows remaining percentages for both 5h (0%) and 7d (60%).
  const trigger = screen.getByRole("button", { name: "Switch account for Codex" });
  await expect.element(trigger.getByText("5h 0%")).toBeVisible();
  await expect.element(trigger.getByText("7d 60%")).toBeVisible();

  // Header refresh icon refreshes both accounts in the provider group.
  await screen.getByRole("button", { name: "Refresh quota" }).click();
  await vi.waitFor(() => {
    expect(mockState.refreshProviders).toHaveBeenCalledTimes(2);
  });
  expect(mockState.refreshProviders).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: { instanceId: codexPrimary },
  });
  expect(mockState.refreshProviders).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: { instanceId: codexBackup },
  });

  // Dropdown shows 5h on the right, 7d below the account (without redundant subscription label), and a Refresh quota button that keeps the menu open.
  mockState.refreshProviders.mockClear();
  await trigger.click();
  const alphaOption = page.getByRole("option", { name: /alpha@example\.com/ });
  const betaOption = page.getByRole("option", { name: /beta@example\.com/ });
  await expect.element(alphaOption.getByText("Plus")).toBeVisible();
  await expect.element(alphaOption.getByText("5h 0%")).toBeVisible();
  await expect.element(alphaOption.getByText("7d 60%")).toBeVisible();
  await expect.element(alphaOption.getByText("ChatGPT Plus Subscription")).not.toBeInTheDocument();
  await expect.element(betaOption.getByText("5h 88%")).toBeVisible();
  await expect.element(betaOption.getByText("7d 75%")).toBeVisible();

  const menuRefreshButton = page
    .getByRole("listbox", { name: "Accounts for Codex" })
    .getByRole("button", { name: "Refresh quota" });
  await menuRefreshButton.click();
  await vi.waitFor(() => {
    expect(mockState.refreshProviders).toHaveBeenCalledTimes(2);
  });
  // Menu stays open so users can observe updated quotas live.
  await expect.element(page.getByRole("listbox", { name: "Accounts for Codex" })).toBeVisible();
});

it("shows 5h/7d remaining quota and refresh button for a single-account provider", async () => {
  mockState.canReadOrchestration = true;
  mockState.providerInstances = {};
  mockState.refreshProviders.mockReset();
  mockState.refreshProviders.mockResolvedValue(undefined);

  const agyId = ProviderInstanceId.make("antigravity");
  const entries = deriveProviderInstanceEntries([
    {
      instanceId: agyId,
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated", email: "user@example.com" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [{ slug: "gemini-3", name: "Gemini 3", isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
      usageLimits: {
        checkedAt: "2026-01-01T00:00:00.000Z",
        windows: [
          {
            id: "gemini-5h",
            kind: "session",
            label: "Gemini · 5-hour",
            usedPercent: 4,
            windowDurationMins: 300,
          },
          {
            id: "3p-5h",
            kind: "session",
            label: "Claude & GPT (shared) · 5-hour",
            usedPercent: 90,
          },
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Gemini · Weekly",
            usedPercent: 100,
          },
          {
            id: "3p-weekly",
            kind: "weekly",
            label: "Claude & GPT (shared) · Weekly",
            usedPercent: 30,
            windowDurationMins: 10080,
          },
        ],
      },
    },
  ]);
  const singleGroup = groupModelPickerInstances(entries)[0]!;

  await using screen = await render(
    <ModelPickerAccountSwitcher
      environmentId={ENV_ID}
      group={singleGroup}
      selectedInstanceId={agyId}
      model="claude-opus-5-5"
      onSelectAccount={vi.fn()}
    />,
  );

  await expect.element(screen.getByText("user@example.com")).toBeVisible();
  await expect.element(screen.getByText("5h 96%")).toBeVisible();
  await expect.element(screen.getByText("5h 10%")).toBeVisible();
  await expect.element(screen.getByText("7d 0%")).toBeVisible();
  await expect.element(screen.getByText("Gemini", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Claude / GPT")).toBeVisible();
  expect(
    screen.container.querySelector("[data-account-status]")?.getAttribute("data-account-status"),
  ).toBe("ready");
  await expect.element(screen.getByText("7d 70%")).toBeVisible();
  await screen.getByRole("button", { name: "Refresh quota" }).click();
  await vi.waitFor(() => {
    expect(mockState.refreshProviders).toHaveBeenCalledWith({
      environmentId: ENV_ID,
      input: { instanceId: agyId },
    });
  });
});

it("explains status dots for quota exhaustion, runtime cooldown, and errors, and deep-links Manage accounts", async () => {
  mockState.autoSwitch = true;
  mockState.canWriteSettings = true;
  mockState.canReadOrchestration = true;
  mockState.providerInstances = {};

  const nowIso = "2026-12-15T12:00:00.000Z";
  const futureReset = "2026-12-15T14:00:00.000Z";
  const futureCooldown = "2026-12-15T12:25:00.000Z";
  using _now = vi.spyOn(Date, "now").mockReturnValue(Date.parse(nowIso));

  const exhaustedId = ProviderInstanceId.make("codex_exhausted");
  const cooldownId = ProviderInstanceId.make("codex_cooldown");
  const errorId = ProviderInstanceId.make("codex_error");

  const entries = deriveProviderInstanceEntries([
    {
      instanceId: exhaustedId,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex - exhausted@example.com",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated", email: "exhausted@example.com" },
      checkedAt: nowIso,
      models: [{ slug: "gpt-5.4", name: "GPT-5.4", isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
      usageLimits: {
        checkedAt: nowIso,
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 100,
            windowDurationMins: 300,
            resetsAt: futureReset,
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 69,
            windowDurationMins: 10080,
          },
        ],
      },
    },
    {
      instanceId: cooldownId,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex - cooldown@example.com",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated", email: "cooldown@example.com" },
      checkedAt: nowIso,
      rateLimitedUntil: futureCooldown,
      models: [{ slug: "gpt-5.4", name: "GPT-5.4", isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
      usageLimits: {
        checkedAt: nowIso,
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 1,
            windowDurationMins: 300,
          },
          {
            id: "secondary",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 8,
            windowDurationMins: 10080,
          },
        ],
      },
    },
    {
      instanceId: errorId,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex - broken@example.com",
      enabled: true,
      installed: true,
      version: null,
      status: "error",
      message: "Codex quit while starting.",
      auth: { status: "unknown" },
      checkedAt: nowIso,
      models: [],
      slashCommands: [],
      skills: [],
    },
  ]);
  const group = groupModelPickerInstances(entries)[0]!;

  await using screen = await render(
    <ModelPickerAccountSwitcher
      environmentId={ENV_ID}
      group={group}
      selectedInstanceId={cooldownId}
      onSelectAccount={vi.fn()}
    />,
  );

  const trigger = screen.getByRole("button", { name: "Switch account for Codex" });
  await expect.element(trigger.getByText("Cooldown")).toBeVisible();
  await trigger.click();

  const exhaustedOption = page.getByRole("option", { name: /exhausted@example\.com/ });
  const exhaustedDot = exhaustedOption.element().querySelector("[data-account-status]");
  expect(exhaustedDot?.getAttribute("data-account-status")).toBe("quota_exhausted");
  expect(exhaustedDot?.getAttribute("aria-label")).toContain("5h quota exhausted");

  const cooldownOption = page.getByRole("option", { name: /cooldown@example\.com/ });
  const cooldownDot = cooldownOption.element().querySelector("[data-account-status]");
  expect(cooldownDot?.getAttribute("data-account-status")).toBe("rate_limited");
  expect(cooldownDot?.getAttribute("aria-label")).toContain("Temporarily rate-limited");
  await expect.element(cooldownOption.getByText("Cooldown")).toBeVisible();

  const errorOption = page.getByRole("option", { name: /broken@example\.com/ });
  const errorDot = errorOption.element().querySelector("[data-account-status]");
  expect(errorDot?.getAttribute("data-account-status")).toBe("error");
  expect(errorDot?.getAttribute("aria-label")).toBe("Codex quit while starting.");
});

it("formats subscription expiry badges as compact relative countdowns with full-date titles", async () => {
  mockState.autoSwitch = true;
  mockState.canWriteSettings = true;
  mockState.canReadOrchestration = true;

  const nowMs = new Date(2026, 11, 17, 12, 0, 0).getTime(); // 2026-12-17 local
  using _now = vi.spyOn(Date, "now").mockReturnValue(nowMs);

  const { codexPrimary, codexBackup, group } = makeGroup();
  mockState.providerInstances = {
    [codexPrimary]: {
      subscriptionPlan: "Ultra",
      subscriptionExpiresAt: "2027-01-16",
    },
    [codexBackup]: {
      subscriptionPlan: "Pro",
      subscriptionExpiresAt: "2026-12-16",
    },
  };

  await using screen = await render(
    <ModelPickerAccountSwitcher
      environmentId={ENV_ID}
      group={group}
      selectedInstanceId={codexPrimary}
      onSelectAccount={vi.fn()}
    />,
  );

  await screen.getByRole("button", { name: "Switch account for Codex" }).click();

  const alphaOption = page.getByRole("option", { name: /alpha@example\.com/ });
  const alphaExpiry = alphaOption.getByText("in 30d");
  await expect.element(alphaExpiry).toBeVisible();
  await expect.element(alphaExpiry).toHaveAttribute("aria-label", "Expires 2027-01-16");
  await expect.element(alphaOption.getByText("Expires 2027-01-16")).not.toBeInTheDocument();

  const betaOption = page.getByRole("option", { name: /beta@example\.com/ });
  const betaExpiry = betaOption.getByText("Expired");
  await expect.element(betaExpiry).toBeVisible();
  await expect.element(betaExpiry).toHaveAttribute("aria-label", "Expired 2026-12-16");
});

it("warns on Codex accounts that share the same effective CODEX_HOME", async () => {
  mockState.autoSwitch = false;
  mockState.canWriteSettings = true;
  mockState.canReadOrchestration = true;

  const { codexPrimary, codexBackup, group } = makeGroup();
  mockState.providerInstances = {
    [codexPrimary]: {
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      config: {},
    },
    [codexBackup]: {
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      config: { homePath: "~/.codex/" },
    },
  };

  await using screen = await render(
    <ModelPickerAccountSwitcher
      environmentId={ENV_ID}
      group={group}
      selectedInstanceId={codexPrimary}
      onSelectAccount={vi.fn()}
    />,
  );

  const trigger = screen.getByRole("button", { name: "Switch account for Codex" });
  await expect.element(trigger.getByText("Shared home")).toBeVisible();

  await trigger.click();
  const listbox = page.getByRole("listbox", { name: "Accounts for Codex" });
  const alphaBadge = listbox.getByLabelText(
    "Shares ~/.codex with beta@example.com. Set a separate CODEX_HOME or shadow home path to isolate credentials.",
  );
  const betaBadge = listbox.getByLabelText(
    "Shares ~/.codex with alpha@example.com. Set a separate CODEX_HOME or shadow home path to isolate credentials.",
  );

  await expect.element(alphaBadge).toBeVisible();
  await expect.element(alphaBadge).toHaveTextContent("Shared home");
  await expect.element(betaBadge).toBeVisible();
  await expect.element(betaBadge).toHaveTextContent("Shared home");
});

it("shows estimated reset countdowns when 7d or 5h quota windows are exhausted", async () => {
  mockState.autoSwitch = true;
  mockState.canWriteSettings = true;
  mockState.canReadOrchestration = true;
  mockState.providerInstances = {};

  const nowIso = "2026-12-18T12:00:00.000Z";
  using _now = vi.spyOn(Date, "now").mockReturnValue(Date.parse(nowIso));

  const weeklyExhaustedId = ProviderInstanceId.make("antigravity_weekly");
  const sessionExhaustedId = ProviderInstanceId.make("antigravity_session");
  const bothExhaustedId = ProviderInstanceId.make("antigravity_both");
  const healthyId = ProviderInstanceId.make("antigravity_healthy");

  const entries = deriveProviderInstanceEntries([
    {
      instanceId: weeklyExhaustedId,
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity - weekly@example.com",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated", email: "weekly@example.com" },
      checkedAt: nowIso,
      models: [{ slug: "gemini-3", name: "Gemini 3", isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
      usageLimits: {
        checkedAt: nowIso,
        windows: [
          {
            id: "gemini-5h",
            kind: "session",
            label: "Gemini · 5-hour",
            usedPercent: 0,
            windowDurationMins: 300,
            resetsAt: "2026-12-18T17:00:00.000Z",
          },
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Gemini · Weekly",
            usedPercent: 100,
            windowDurationMins: 10080,
            resetsAt: "2026-12-21T16:00:00.000Z",
          },
        ],
      },
    },
    {
      instanceId: sessionExhaustedId,
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity - session@example.com",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated", email: "session@example.com" },
      checkedAt: nowIso,
      models: [{ slug: "gemini-3", name: "Gemini 3", isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
      usageLimits: {
        checkedAt: nowIso,
        windows: [
          {
            id: "gemini-5h",
            kind: "session",
            label: "Gemini · 5-hour",
            usedPercent: 100,
            windowDurationMins: 300,
            resetsAt: "2026-12-18T14:15:00.000Z",
          },
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Gemini · Weekly",
            usedPercent: 40,
            windowDurationMins: 10080,
            resetsAt: "2026-12-24T12:00:00.000Z",
          },
        ],
      },
    },
    {
      instanceId: bothExhaustedId,
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity - both@example.com",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated", email: "both@example.com" },
      checkedAt: nowIso,
      models: [{ slug: "gemini-3", name: "Gemini 3", isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
      usageLimits: {
        checkedAt: nowIso,
        windows: [
          {
            id: "gemini-5h",
            kind: "session",
            label: "Gemini · 5-hour",
            usedPercent: 100,
            windowDurationMins: 300,
            resetsAt: "2026-12-18T13:30:00.000Z",
          },
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Gemini · Weekly",
            usedPercent: 100,
            windowDurationMins: 10080,
            resetsAt: "2026-12-20T18:00:00.000Z",
          },
        ],
      },
    },
    {
      instanceId: healthyId,
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity - healthy@example.com",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated", email: "healthy@example.com" },
      checkedAt: nowIso,
      models: [{ slug: "gemini-3", name: "Gemini 3", isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
      usageLimits: {
        checkedAt: nowIso,
        windows: [
          {
            id: "gemini-5h",
            kind: "session",
            label: "Gemini · 5-hour",
            usedPercent: 12,
            windowDurationMins: 300,
            resetsAt: "2026-12-18T16:00:00.000Z",
          },
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Gemini · Weekly",
            usedPercent: 72,
            windowDurationMins: 10080,
            resetsAt: "2026-12-23T12:00:00.000Z",
          },
        ],
      },
    },
  ]);
  const group = groupModelPickerInstances(entries)[0]!;

  await using screen = await render(
    <ModelPickerAccountSwitcher
      environmentId={ENV_ID}
      group={group}
      selectedInstanceId={weeklyExhaustedId}
      onSelectAccount={vi.fn()}
    />,
  );

  // Header shows the selected account's exhausted 7d compact reset countdown with full text in tooltip/aria-label.
  const trigger = screen.getByRole("button", { name: "Switch account for Antigravity" });
  const headerReset = trigger.getByText("↻ 3d 4h");
  await expect.element(headerReset).toBeVisible();
  await expect.element(headerReset).toHaveAttribute("aria-label", "7d: resets in 3d 4h");

  await trigger.click();

  // 7d exhausted only: shows compact countdown right beside 7d 0%.
  const weeklyOption = page.getByRole("option", { name: /weekly@example\.com/ });
  await expect.element(weeklyOption.getByText("7d 0%")).toBeVisible();
  const weeklyReset = weeklyOption.getByText("↻ 3d 4h");
  await expect.element(weeklyReset).toBeVisible();
  await expect.element(weeklyReset).toHaveAttribute("aria-label", "resets in 3d 4h");
  await expect.element(weeklyOption.getByText("5h 100%")).toBeVisible();

  // 5h exhausted only: shows compact countdown aligned under 5h 0%.
  const sessionOption = page.getByRole("option", { name: /session@example\.com/ });
  await expect.element(sessionOption.getByText("5h 0%")).toBeVisible();
  const sessionReset = sessionOption.getByText("↻ 2h 15m");
  await expect.element(sessionReset).toBeVisible();
  await expect.element(sessionReset).toHaveAttribute("aria-label", "resets in 2h 15m");
  await expect.element(sessionOption.getByText("7d 60%")).toBeVisible();

  // Both 7d and 5h exhausted: shows both compact countdowns cleanly on the left (7d) and right (5h).
  const bothOption = page.getByRole("option", { name: /both@example\.com/ });
  await expect.element(bothOption.getByText("↻ 2d 6h")).toBeVisible();
  await expect.element(bothOption.getByText("↻ 1h 30m")).toBeVisible();

  // Healthy account: does not clutter the row with reset countdowns.
  const healthyOption = page.getByRole("option", { name: /healthy@example\.com/ });
  expect(healthyOption.element().querySelector("[data-quota-reset-window]")).toBeNull();
});
