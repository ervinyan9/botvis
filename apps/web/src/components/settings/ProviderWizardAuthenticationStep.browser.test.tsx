import { RegistryContext } from "@effect/atom-react";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerConfig,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { AsyncResult, type Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { ProviderWizardAuthenticationStep } from "./ProviderWizardAuthenticationStep";

const state = vi.hoisted(() => ({
  providers: null as unknown as Atom.Writable<ReadonlyArray<ServerProvider>>,
  config: null as unknown as Atom.Writable<Omit<ServerConfig, "providers"> | null>,
  runningTerminalIds: null as unknown as Atom.Writable<ReadonlyArray<string>>,
  settings: null as unknown as ServerSettings,
  openTerminal: vi.fn(),
  writeTerminal: vi.fn(),
  closeTerminal: vi.fn(),
  refreshProviders: vi.fn(),
}));

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const providers = Atom.make<ReadonlyArray<ServerProvider>>([]).pipe(Atom.keepAlive);
  const config = Atom.make<Omit<ServerConfig, "providers"> | null>(null).pipe(Atom.keepAlive);
  state.providers = providers;
  state.config = config;
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      configValueAtom: (() => config) as never,
      providersValueAtom: (() => providers) as never,
      providerAuthState: (() => "providerAuthState") as never,
      providerInstallState: (() => "providerInstallState") as never,
      refreshProviders: { ...actual.serverEnvironment.refreshProviders, label: "refreshProviders" },
    } as never,
  };
});

vi.mock(import("../../state/terminal"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    terminalEnvironment: {
      ...actual.terminalEnvironment,
      open: { ...actual.terminalEnvironment.open, label: "openTerminal" },
      write: { ...actual.terminalEnvironment.write, label: "writeTerminal" },
      close: { ...actual.terminalEnvironment.close, label: "closeTerminal" },
    } as never,
  };
});

vi.mock(import("../../state/terminalSessions"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { useAtomValue } = await import("@effect/atom-react");
  const runningTerminalIds = Atom.make<ReadonlyArray<string>>([]).pipe(Atom.keepAlive);
  state.runningTerminalIds = runningTerminalIds;
  return {
    ...actual,
    useThreadRunningTerminalIds: () => useAtomValue(runningTerminalIds),
  };
});

vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: { label?: string }) =>
    ({
      openTerminal: state.openTerminal,
      writeTerminal: state.writeTerminal,
      closeTerminal: state.closeTerminal,
      refreshProviders: state.refreshProviders,
    })[command.label ?? ""] ?? vi.fn()) as never,
}));

vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({
    data: null,
    error: null,
    isPending: false,
    refresh: vi.fn(),
  })) as never,
}));

vi.mock(import("../../hooks/useSettings"), async (original) => ({
  ...(await original()),
  useEnvironmentSettings: (() => state.settings) as never,
}));

vi.mock(import("../../state/session"), async (original) => {
  const allow = () => true;
  return {
    ...(await original()),
    useEnvironmentScope: allow as never,
    readEnvironmentScope: allow as never,
  };
});

vi.mock(import("../ThreadTerminalDrawer"), () => ({
  TerminalViewport: () => <div data-testid="mock-terminal-viewport">Successfully logged in</div>,
}));

const ENV_ID = EnvironmentId.make("env-local");
const CODEX_INSTANCE_ID = ProviderInstanceId.make("codex_5");
const CODEX_DRIVER = ProviderDriverKind.make("codex");

function makeCodexProvider(overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    driver: CODEX_DRIVER,
    instanceId: CODEX_INSTANCE_ID,
    enabled: true,
    installed: true,
    version: "0.179.0",
    status: "warning",
    auth: { status: "unauthenticated" },
    checkedAt: "2026-12-23T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

function setup() {
  state.openTerminal.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.writeTerminal.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.closeTerminal.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.refreshProviders.mockReset();
  state.settings = {
    ...DEFAULT_SERVER_SETTINGS,
    providerInstances: {
      [CODEX_INSTANCE_ID]: {
        driver: CODEX_DRIVER,
        enabled: true,
        displayName: "Codex",
        config: { homePath: "~/.codex-5" },
      },
    },
  };
  appAtomRegistry.set(state.config, {
    cwd: "/Users/dev/project",
    environment: {
      environmentId: ENV_ID,
      label: "MacBook Pro (3)",
      platform: { os: "darwin", arch: "arm64" },
      serverVersion: "0.0.0-test",
      capabilities: { terminal: true },
    },
    keybindings: [],
    issues: [],
    settings: state.settings,
  } as unknown as Omit<ServerConfig, "providers">);
  appAtomRegistry.set(state.providers, [makeCodexProvider()]);
  appAtomRegistry.set(state.runningTerminalIds, []);
}

describe("ProviderWizardAuthenticationStep CLI sign-in feedback", () => {
  it("shows signing-in and syncing status prompts across terminal execution and post-login refresh", async () => {
    setup();
    let resolveRefresh!: (value: unknown) => void;
    state.refreshProviders.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve;
        }),
    );

    await using screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <ProviderWizardAuthenticationStep
          environmentId={ENV_ID}
          environmentLabel="MacBook Pro (3)"
          instanceId={CODEX_INSTANCE_ID}
          onFinish={vi.fn()}
        />
      </RegistryContext.Provider>,
      // Router is not used inside ProviderWizardAuthenticationStep.
      { router: false },
    );

    await vi.waitFor(() => expect(state.writeTerminal).toHaveBeenCalledOnce());
    const terminalId = state.openTerminal.mock.calls[0]![0].input.terminalId as string;
    expect(state.writeTerminal).toHaveBeenCalledWith({
      environmentId: ENV_ID,
      input: {
        threadId: "settings-provider-cli-setup",
        terminalId,
        data: "codex login\r",
      },
    });

    await expect
      .element(screen.getByText("Started signing in to Codex. Follow any prompts below."))
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Skip for now" })).toBeVisible();

    // 1. User runs `codex login` in the embedded terminal.
    await act(async () => appAtomRegistry.set(state.runningTerminalIds, [terminalId]));

    await expect
      .element(
        screen.getByText(
          "Signing in to Codex, please wait a moment… Status will update automatically once finished.",
        ),
      )
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Skip for now" }))
      .not.toBeInTheDocument();
    const signingInButtons = screen.getByRole("button", { name: "Signing in…" });
    await expect.element(signingInButtons.nth(0)).toBeDisabled();
    await expect.element(signingInButtons.nth(1)).toBeDisabled();
    await expect
      .element(screen.getByText("Signing in to Codex, please wait a moment…"))
      .toBeVisible();

    // 2. CLI exits after "Successfully logged in"; refreshProviders is still pending.
    await act(async () => appAtomRegistry.set(state.runningTerminalIds, []));

    await vi.waitFor(() =>
      expect(state.refreshProviders).toHaveBeenCalledWith({
        environmentId: ENV_ID,
        input: { instanceId: CODEX_INSTANCE_ID, fresh: true },
      }),
    );
    await expect
      .element(
        screen.getByText("Signing in to Codex and syncing account status, please wait a moment…"),
      )
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Checking sign-in…" })).toBeDisabled();
    await expect.element(screen.getByRole("button", { name: "Checking…" })).toBeDisabled();

    // 3. Refresh resolves with authenticated status -> connected banner & Done button.
    const authenticated = makeCodexProvider({
      status: "ready",
      auth: { status: "authenticated", email: "user@example.com" },
    });
    await act(async () => {
      appAtomRegistry.set(state.providers, [authenticated]);
      resolveRefresh(AsyncResult.success({ providers: [authenticated] }));
    });

    await expect
      .element(screen.getByText("Codex is connected (user@example.com) and ready to use."))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Done" })).toBeEnabled();
    await expect.element(screen.getByTestId("mock-terminal-viewport")).not.toBeInTheDocument();
  });
});
