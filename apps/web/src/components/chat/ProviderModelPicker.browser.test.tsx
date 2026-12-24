import {
  AuthOrchestrationReadScope,
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelSelection,
} from "@t3tools/contracts";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import {
  __resetBotvisAccountBalanceStoreForTests,
  BOTVIS_ACCOUNT_STATE_PATH,
  BOTVIS_ACCOUNT_WALLET_REFRESH_PATH,
} from "../../state/botvisAccountBalance";
import { __setClientSettingsForTests } from "../../hooks/useSettings";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "./ProviderModelPicker";

vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: (id, scope) => id !== null && scope === AuthOrchestrationReadScope,
}));

it("keeps each registry image when adding a model from another ACP agent", async () => {
  const icons = [
    "https://cdn.agentclientprotocol.com/registry/icons/picker-explicit.svg",
    "https://cdn.agentclientprotocol.com/registry/v1/latest/picker-by-id.svg",
  ];
  const cache = await caches.open("t3-acp-registry-icons-v1");
  await using _cachedIcons = {
    async [Symbol.asyncDispose]() {
      await Promise.all(icons.map((url) => cache.delete(url)));
    },
  };
  for (const [index, url] of icons.entries()) {
    await cache.put(
      url,
      new Response(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${11 + index * 6}" height="10"><path d="M0 0h10v10H0z"/></svg>`,
        { headers: { "content-type": "image/svg+xml" } },
      ),
    );
  }
  const entries = deriveProviderInstanceEntries(
    ["First", "Second"].map((name) => ({
      instanceId: ProviderInstanceId.make(name.toLowerCase()),
      driver: ProviderDriverKind.make("acpRegistry"),
      displayName: `${name} agent`,
      enabled: true,
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [
        { slug: name.toLowerCase(), name: `${name} model`, isCustom: false, capabilities: {} },
      ],
      slashCommands: [],
      skills: [],
    })),
  ).map((entry, index) => ({
    ...entry,
    ...(index === 0 ? { acpRegistryIconUrl: icons[0] } : { acpRegistryAgentId: "picker-by-id" }),
  }));
  const first = { instanceId: entries[0]!.instanceId, model: "first" };
  const options = new Map(entries.map((entry) => [entry.instanceId, entry.models]));

  function Picker() {
    const [selection, setSelection] = useState<ReadonlyArray<ModelSelection>>([first]);
    return (
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={first.instanceId}
        model={first.model}
        {...(selection.length > 1 ? { selectedModels: selection } : {})}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={options}
        onToggleModel={(instanceId, model) => setSelection([...selection, { instanceId, model }])}
        onInstanceModelChange={(instanceId, model) => setSelection([{ instanceId, model }])}
      />
    );
  }

  await using screen = await render(<Picker />);
  const imageWidths = () =>
    Array.from(
      screen.container.querySelectorAll<HTMLImageElement>("[data-chat-provider-model-picker] img"),
      (image) => image.naturalWidth,
    );
  await vi.waitFor(() => expect(imageWidths()).toEqual([11]));
  await screen.getByRole("button", { name: "First model", exact: true }).click();
  await page.getByRole("button", { name: "Second agent", exact: true }).click();
  await userEvent.keyboard("{Shift>}");
  try {
    await page.getByRole("option", { name: /Second model/ }).click();
  } finally {
    await userEvent.keyboard("{/Shift}");
  }
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(imageWidths()).toEqual([11, 17]));
});

it("keeps a docked picker open after a pick and hands focus to that model's effort", async () => {
  const instanceId = ProviderInstanceId.make("codex");
  const entries = deriveProviderInstanceEntries([
    {
      instanceId,
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ]);
  const options = new Map([
    [
      instanceId,
      [
        { slug: "original", name: "Original model" },
        { slug: "second", name: "Second model" },
        { slug: "plain", name: "Plain model" },
      ],
    ],
  ]);
  // The last level is the selected one; "plain" has no effort to pick.
  const levels: Record<string, ReadonlyArray<string>> = {
    original: ["Low", "High"],
    second: ["Medium"],
    plain: [],
  };

  function Picker() {
    const [model, setModel] = useState("original");
    return (
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={instanceId}
        model={model}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={options}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={(_, selected) => setModel(selected)}
        effortColumn={(levels[model] ?? []).map((level, index, all) => (
          <button
            key={level}
            type="button"
            role="radio"
            aria-checked={index === all.length - 1}
            data-effort-row
            data-effort-level
          >
            {level}
          </button>
        ))}
      />
    );
  }

  await using screen = await render(<Picker />);
  await screen.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByRole("radio", { name: "High" })).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(search).toHaveFocus();

  await page.getByRole("option", { name: /Second model/ }).click();
  await expect.element(page.getByRole("radio", { name: "Medium" })).toHaveFocus();

  await page.getByRole("option", { name: /Plain model/ }).click();
  await page.getByRole("option", { name: /Second model/ }).click();
  await expect.element(page.getByRole("radio", { name: "Medium" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toBeInTheDocument();
});

it("lists a model reported twice by one provider once, with contiguous jump shortcuts", async () => {
  const instanceId = ProviderInstanceId.make("claude");
  const entries = deriveProviderInstanceEntries([
    {
      instanceId,
      driver: ProviderDriverKind.make("claudeAgent"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ]);
  const options = new Map([
    [
      instanceId,
      ["a", "b", "c", "c", "d", "d"].map((slug) => ({
        slug,
        name: `Model ${slug.toUpperCase()}`,
      })),
    ],
  ]);
  const keybindings = compileResolvedKeybindingsConfig(
    ([1, 2, 3, 4, 5, 6] as const).map((index) => ({
      key: `mod+${index}`,
      command: `modelPicker.jump.${index}` as const,
      when: "modelPickerOpen",
    })),
  );

  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={instanceId}
      model="a"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={options}
      keybindings={keybindings}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={() => {}}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  await expect.element(page.getByRole("option", { name: /Model A/ })).toBeVisible();
  await vi.waitFor(() =>
    expect(
      page
        .getByRole("option")
        .elements()
        .map((row) => [
          row.textContent?.match(/Model [A-Z]/)?.[0],
          row.querySelector("kbd")?.textContent?.slice(-1),
        ]),
    ).toEqual([
      ["Model A", "1"],
      ["Model B", "2"],
      ["Model C", "3"],
      ["Model D", "4"],
    ]),
  );
});

it("opens on the active provider when every favorite belongs to a disabled provider", async () => {
  const entries = deriveProviderInstanceEntries(
    ["Codex", "Claude"].map((name) => ({
      instanceId: ProviderInstanceId.make(name.toLowerCase()),
      driver: ProviderDriverKind.make(name.toLowerCase()),
      enabled: name === "Codex",
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [
        { slug: name.toLowerCase(), name: `${name} model`, isCustom: false, capabilities: {} },
      ],
      slashCommands: [],
      skills: [],
    })),
  );
  const [codex, claude] = entries;
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    favorites: [{ provider: claude!.instanceId, model: "claude" }],
  });
  using _settings = {
    [Symbol.dispose]: () => __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS),
  };

  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={codex!.instanceId}
      model="codex"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={() => {}}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  await expect.element(page.getByRole("option", { name: /Codex model/ })).toBeVisible();
});

it("keeps the touch keyboard down while choosing a provider", async () => {
  const entries = deriveProviderInstanceEntries(
    ["Codex", "Claude"].map((name) => ({
      instanceId: ProviderInstanceId.make(name.toLowerCase()),
      driver: ProviderDriverKind.make(name.toLowerCase()),
      enabled: true,
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [
        { slug: name.toLowerCase(), name: `${name} model`, isCustom: false, capabilities: {} },
      ],
      slashCommands: [],
      skills: [],
    })),
  );
  const [codex] = entries;
  const matchMedia = window.matchMedia.bind(window);
  using _touch = vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    query === "(pointer: coarse)"
      ? ({
          matches: true,
          media: query,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        } as MediaQueryList)
      : matchMedia(query),
  );

  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={codex!.instanceId}
      model="codex"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={() => {}}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  const popup = search.element().closest('[data-slot="popover-popup"]');
  await vi.waitFor(() => expect(document.activeElement).toBe(popup));

  await page.getByRole("button", { name: /^Claude/ }).click();
  await expect.element(page.getByRole("option", { name: /Claude model/ })).toBeVisible();
  await expect.element(search).not.toHaveFocus();
});

it("groups multiple accounts of one provider under one sidebar icon and switches accounts in place", async () => {
  const codexPrimary = ProviderInstanceId.make("codex");
  const codexBackup = ProviderInstanceId.make("codex_backup");
  const claude = ProviderInstanceId.make("claudeAgent");
  const entries = deriveProviderInstanceEntries([
    {
      instanceId: codexPrimary,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex - alpha@example.com",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated", email: "alpha@example.com" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [{ slug: "gpt-5.4", name: "GPT-5.4", isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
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
    },
    {
      instanceId: claude,
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: "Claude",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated", email: "claude@example.com" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [{ slug: "claude-opus", name: "Claude Opus", isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
    },
  ]);
  const options = new Map(entries.map((entry) => [entry.instanceId, entry.models]));

  function DockedPicker() {
    const [active, setActive] = useState<{ instanceId: ProviderInstanceId; model: string }>({
      instanceId: codexPrimary,
      model: "gpt-5.4",
    });
    return (
      <>
        <output aria-label="Active instance">{active.instanceId}</output>
        <ProviderModelPicker
          environmentId={EnvironmentId.make("env:test")}
          activeInstanceId={active.instanceId}
          model={active.model}
          lockedProvider={null}
          instanceEntries={entries}
          modelOptionsByInstance={options}
          triggerAriaLabel="Choose model"
          effortColumn={<div />}
          onInstanceModelChange={(instanceId, model) => setActive({ instanceId, model })}
        />
      </>
    );
  }

  await using screen = await render(<DockedPicker />);
  await screen.getByRole("button", { name: "Choose model" }).click();

  // Two Codex accounts collapse into a single Codex icon alongside Favorites and Claude.
  const providerButtons = document.querySelectorAll(
    "[data-model-picker-sidebar] [data-model-picker-provider] button",
  );
  expect(providerButtons.length).toBe(3);
  await expect
    .element(page.getByRole("button", { name: "Model setup", exact: true }))
    .toBeVisible();

  const accountTrigger = page.getByRole("button", { name: "Switch account for Codex" });
  await expect.element(accountTrigger.getByText("alpha@example.com")).toBeVisible();
  await accountTrigger.click();

  await page.getByRole("option", { name: /beta@example\.com/ }).click();
  await expect.element(accountTrigger.getByText("beta@example.com")).toBeVisible();
  await expect
    .element(screen.getByRole("status", { name: "Active instance" }))
    .toHaveTextContent("codex_backup");

  // A single account keeps its status row even before the first quota snapshot arrives.
  await page.getByRole("button", { name: "Claude", exact: true }).click();
  await expect.element(page.getByRole("option", { name: /Claude Opus/ })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Refresh quota" })).toBeEnabled();
  await expect.element(page.getByText("claude@example.com")).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: /Switch account/ }))
    .not.toBeInTheDocument();

  await page.getByRole("button", { name: "Model setup", exact: true }).click();
  await vi.waitFor(() => {
    expect(document.querySelector("[data-model-picker-content]")).toBeNull();
  });
});

it("explicitly distinguishes auto-switch account from a pinned account on the picker trigger", async () => {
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
      auth: { status: "authenticated", email: "alpha@example.com" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [{ slug: "gpt-6.3-astra", name: "6.3 Astra", isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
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
      models: [{ slug: "gpt-6.3-astra", name: "6.3 Astra", isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
    },
  ]);
  const options = new Map(entries.map((entry) => [entry.instanceId, entry.models]));

  function ControlledAccountPicker() {
    const [selection, setSelection] = useState<{
      instanceId: ProviderInstanceId;
      model: string;
      accountMode: "auto" | "manual";
    }>({
      instanceId: codexPrimary,
      model: "gpt-6.3-astra",
      accountMode: "auto",
    });

    return (
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={selection.instanceId}
        model={selection.model}
        accountSelectionMode={selection.accountMode}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={options}
        effortColumn={<div />}
        onAccountSelectionModeChange={(mode, instanceId, model) =>
          setSelection({ instanceId, model, accountMode: mode })
        }
        onInstanceModelChange={(instanceId, model, mode) =>
          setSelection({
            instanceId,
            model,
            accountMode: mode ?? selection.accountMode,
          })
        }
      />
    );
  }

  await using screen = await render(<ControlledAccountPicker />);
  const trigger = screen.container.querySelector<HTMLButtonElement>(
    "[data-chat-provider-model-picker]",
  )!;
  await expect
    .element(
      screen.container.querySelector<HTMLElement>('[data-model-picker-account-badge="auto"]')!,
    )
    .toHaveTextContent("Auto-switch account");

  await userEvent.click(trigger);
  await page.getByRole("button", { name: "Switch account for Codex" }).click();
  await page.getByRole("option", { name: /beta@example\.com/ }).click();

  await vi.waitFor(() => {
    const manualBadge = screen.container.querySelector(
      '[data-model-picker-account-badge="manual"]',
    );
    expect(manualBadge?.textContent).toBe("beta@example.com");
  });

  await page.getByRole("button", { name: "Switch account for Codex" }).click();
  await page.getByRole("option", { name: /Auto-switch account/ }).click();

  await vi.waitFor(() => {
    const autoBadge = screen.container.querySelector('[data-model-picker-account-badge="auto"]');
    expect(autoBadge?.textContent).toBe("Auto-switch account");
  });
});

it("auto-switches Antigravity account by the selected model pool when picking Claude from a Claude-exhausted account", async () => {
  const geminiHealthyId = ProviderInstanceId.make("antigravity_gemini");
  const claudeHealthyId = ProviderInstanceId.make("antigravity_claude");
  const models = [
    {
      slug: "gemini-4-neon",
      name: "Gemini 4 Neon",
      isDefault: true,
      isCustom: false,
      capabilities: {},
    },
    { slug: "claude-opus-5-5", name: "Claude Opus 5.5", isCustom: false, capabilities: {} },
  ];
  const entries = deriveProviderInstanceEntries([
    {
      instanceId: geminiHealthyId,
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity - gemini@example.com",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated", email: "gemini@example.com" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models,
      slashCommands: [],
      skills: [],
      usageLimits: {
        checkedAt: "2026-01-01T00:00:00.000Z",
        windows: [
          { id: "gemini-weekly", kind: "weekly", label: "Gemini · Weekly", usedPercent: 10 },
          { id: "3p-5h", kind: "session", label: "Claude & GPT · 5-hour", usedPercent: 100 },
        ],
      },
    },
    {
      instanceId: claudeHealthyId,
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity - claude@example.com",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated", email: "claude@example.com" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models,
      slashCommands: [],
      skills: [],
      usageLimits: {
        checkedAt: "2026-01-01T00:00:00.000Z",
        windows: [
          { id: "gemini-weekly", kind: "weekly", label: "Gemini · Weekly", usedPercent: 100 },
          { id: "3p-5h", kind: "session", label: "Claude & GPT · 5-hour", usedPercent: 0 },
        ],
      },
    },
  ]);
  const options = new Map(entries.map((entry) => [entry.instanceId, entry.models]));
  const onInstanceModelChange = vi.fn();

  function AutoAntigravityPicker() {
    const [selection, setSelection] = useState({
      instanceId: geminiHealthyId,
      model: "gemini-4-neon",
    });
    return (
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={selection.instanceId}
        model={selection.model}
        accountSelectionMode="auto"
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={options}
        effortColumn={<div />}
        onAccountSelectionModeChange={(_mode, instanceId, model) =>
          setSelection({ instanceId, model })
        }
        onInstanceModelChange={(instanceId, model, mode) => {
          onInstanceModelChange(instanceId, model, mode);
          setSelection({ instanceId, model });
        }}
      />
    );
  }

  await using screen = await render(<AutoAntigravityPicker />);
  await userEvent.click(
    screen.container.querySelector<HTMLButtonElement>("[data-chat-provider-model-picker]")!,
  );
  const accountButton = page.getByRole("button", { name: "Switch account for Antigravity" });
  await expect.element(accountButton.getByText("gemini@example.com")).toBeVisible();

  await page.getByRole("option", { name: /Claude Opus 5\.5/ }).click();
  expect(onInstanceModelChange).toHaveBeenCalledWith(claudeHealthyId, "claude-opus-5-5", "auto");
  await expect.element(accountButton.getByText("claude@example.com")).toBeVisible();
});

it("displays and refreshes user credits on the Botvis default agent header", async () => {
  __resetBotvisAccountBalanceStoreForTests();
  const envId = EnvironmentId.make("env-botvis-credits");
  let refreshCalls = 0;
  using _fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith(BOTVIS_ACCOUNT_STATE_PATH)) {
      return new Response(
        JSON.stringify({
          account: {
            connected: true,
            authType: "desktop_oauth",
            user: { id: "usr_1", name: "YangKui", email: "yk@botvis.dev", avatarUrl: null },
            wallet: { balanceCredits: 1200, frozenCredits: 0, spentTodayCredits: 35 },
            rechargeUrl: "https://botvis.dev/credits",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.endsWith(BOTVIS_ACCOUNT_WALLET_REFRESH_PATH)) {
      refreshCalls += 1;
      return new Response(
        JSON.stringify({
          account: {
            connected: true,
            authType: "desktop_oauth",
            user: { id: "usr_1", name: "YangKui", email: "yk@botvis.dev", avatarUrl: null },
            wallet: {
              balanceCredits: refreshCalls === 1 ? 1185 : 1140,
              frozenCredits: 0,
              spentTodayCredits: 50,
            },
            rechargeUrl: "https://botvis.dev/credits",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  });

  const botvisCodexId = ProviderInstanceId.make("codex_botvis_official");
  const entries = deriveProviderInstanceEntries([
    {
      instanceId: botvisCodexId,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex - Botvis 官方默认",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [{ slug: "gpt-5.4", name: "GPT-5.4", isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
    },
  ]);
  const options = new Map(entries.map((entry) => [entry.instanceId, entry.models]));

  await using screen = await render(
    <ProviderModelPicker
      environmentId={envId}
      activeInstanceId={botvisCodexId}
      model="gpt-5.4"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={options}
      onInstanceModelChange={vi.fn()}
    />,
  );

  await userEvent.click(
    screen.container.querySelector<HTMLButtonElement>("[data-chat-provider-model-picker]")!,
  );

  await vi.waitFor(() => {
    expect(document.querySelector('[data-model-picker-relay-header="botvis"]')).not.toBeNull();
  });
  await expect.element(page.getByText("Available credits")).toBeVisible();
  await expect.element(page.getByText("1,185")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Refresh credits" }));
  await expect.element(page.getByText("1,140")).toBeVisible();
});
