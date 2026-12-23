import { RegistryContext } from "@effect/atom-react";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerConfig,
  type ServerProvider,
} from "@t3tools/contracts";
import { DEFAULT_BOT_THREAD_ID } from "@t3tools/tasks-contracts/v1";
import { TASKS_WEB_FEATURE } from "@t3tools/tasks-web/feature";
import { AsyncResult, type Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../test/render";
import { appAtomRegistry } from "../rpc/atomRegistry";
import "../state/entities";
import "../state/environments";
import "../state/terminalSessions";

const state = vi.hoisted(() => ({
  providersByEnv: null as unknown as Atom.Writable<
    Map<EnvironmentId, ReadonlyArray<ServerProvider>>
  >,
  serverConfigs: null as unknown as Atom.Writable<
    Map<EnvironmentId, Omit<ServerConfig, "providers">>
  >,
  runningTerminalIds: null as unknown as Atom.Writable<ReadonlyArray<string>>,
  openTerminal: vi.fn(),
  writeTerminal: vi.fn(),
  closeTerminal: vi.fn(),
  refreshProviders: vi.fn(),
  discoverLocalAccounts: vi.fn(),
  startProviderInstall: vi.fn(),
  persistProviderInstance: vi.fn(),
  envFetch: vi.fn(),
}));

vi.mock("../../../../packages/tasks-web/src/bots/botData.tsx", () => ({
  BotAvatar: () => <div data-testid="mock-bot-avatar" />,
  ensureDefaultBot: vi.fn().mockResolvedValue(undefined),
  useBots: () => ({ bots: [], loaded: false }),
  useBotStatus: () => ({ state: "idle" as const }),
}));

vi.mock(import("../state/environments"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { useAtomValue } = await import("@effect/atom-react");
  const providersByEnv = Atom.make(new Map<EnvironmentId, ReadonlyArray<ServerProvider>>()).pipe(
    Atom.keepAlive,
  );
  state.providersByEnv = providersByEnv;
  return {
    ...actual,
    useEnvironmentProviders: () => useAtomValue(providersByEnv),
  };
});

vi.mock(import("../state/entities"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { useAtomValue } = await import("@effect/atom-react");
  const serverConfigs = Atom.make(new Map<EnvironmentId, Omit<ServerConfig, "providers">>()).pipe(
    Atom.keepAlive,
  );
  state.serverConfigs = serverConfigs;
  return {
    ...actual,
    useProjects: () => [],
    useServerConfigs: () => useAtomValue(serverConfigs),
  };
});

vi.mock(import("../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      providerInstallState: (() => "providerInstallState") as never,
      startProviderInstall: {
        ...actual.serverEnvironment.startProviderInstall,
        label: "startProviderInstall",
      },
      refreshProviders: { ...actual.serverEnvironment.refreshProviders, label: "refreshProviders" },
      discoverLocalProviderAccounts: {
        ...actual.serverEnvironment.discoverLocalProviderAccounts,
        label: "discoverLocalAccounts",
      },
    } as never,
  };
});

vi.mock(import("../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({
    data: null,
    error: null,
    isPending: false,
    refresh: vi.fn(),
  })) as never,
}));

vi.mock(import("../state/terminal"), async (original) => {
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

vi.mock(import("../state/terminalSessions"), async (original) => {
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

vi.mock(import("../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: { label?: string }) =>
    ({
      openTerminal: state.openTerminal,
      writeTerminal: state.writeTerminal,
      closeTerminal: state.closeTerminal,
      refreshProviders: state.refreshProviders,
      discoverLocalAccounts: state.discoverLocalAccounts,
      startProviderInstall: state.startProviderInstall,
    })[command.label ?? ""] ?? vi.fn()) as never,
}));

vi.mock(import("../state/session"), async (original) => {
  const allow = () => true;
  return {
    ...(await original()),
    useEnvironmentScope: allow as never,
    readEnvironmentScope: allow as never,
  };
});

vi.mock(import("../hooks/useSettings"), async (original) => ({
  ...(await original()),
  usePersistEnvironmentProviderInstanceMutation: () => state.persistProviderInstance,
}));

vi.mock(import("../state/environmentFetch"), () => ({
  createEnvironmentFetch: () => state.envFetch,
}));

vi.mock(import("../components/ThreadTerminalDrawer"), () => ({
  TerminalViewport: () => (
    <div data-testid="mock-terminal-viewport">Downloading Claude Code via Botvis R2 mirror...</div>
  ),
}));

const ENV_ID = EnvironmentId.make("env-local");
const CLAUDE_ID = ProviderInstanceId.make("claudeAgent");

function makeClaudeProvider(overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    driver: ProviderDriverKind.make("claudeAgent"),
    instanceId: CLAUDE_ID,
    enabled: true,
    installed: false,
    version: null,
    status: "error",
    auth: { status: "unknown" },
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
  state.refreshProviders.mockReset().mockResolvedValue(AsyncResult.success({ providers: [] }));
  state.discoverLocalAccounts.mockReset().mockResolvedValue(AsyncResult.success({ accounts: [] }));
  state.startProviderInstall.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.persistProviderInstance.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.envFetch.mockReset().mockResolvedValue(new Response(null, { status: 404 }));

  appAtomRegistry.set(
    state.serverConfigs,
    new Map([
      [
        ENV_ID,
        {
          cwd: "/Users/dev/project",
          environment: {
            environmentId: ENV_ID,
            label: "Local",
            platform: { os: "darwin", arch: "arm64" },
            serverVersion: "0.0.0-test",
            capabilities: { terminal: true },
          },
          keybindings: [],
          issues: [],
          settings: DEFAULT_SERVER_SETTINGS,
        } as unknown as Omit<ServerConfig, "providers">,
      ],
    ]),
  );
  appAtomRegistry.set(state.providersByEnv, new Map([[ENV_ID, [makeClaudeProvider()]]]));
  appAtomRegistry.set(state.runningTerminalIds, []);
}

const ChatEmptyState = TASKS_WEB_FEATURE.chatEmptyState;

describe("DefaultBotWelcome inline setup terminal", () => {
  it("auto-runs install and sign-in commands without manual Enter and unlocks Sign in after install", async () => {
    setup();
    expect(ChatEmptyState).toBeDefined();
    const Slot = ChatEmptyState!;

    await using screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <Slot
          environmentId={ENV_ID}
          threadId={DEFAULT_BOT_THREAD_ID}
          onSendPrompt={vi.fn()}
          onInsertPrompt={vi.fn()}
        />
      </RegistryContext.Provider>,
    );

    const installButton = screen.getByRole("button", { name: "Install" });
    await expect.element(installButton).toBeVisible();
    await userEvent.click(installButton);

    await vi.waitFor(() => expect(state.writeTerminal).toHaveBeenCalledOnce());
    const installTerminalId = state.openTerminal.mock.calls[0]![0].input.terminalId as string;
    expect(state.writeTerminal).toHaveBeenCalledWith({
      environmentId: ENV_ID,
      input: {
        threadId: "onboarding-agent-setup",
        terminalId: installTerminalId,
        data: "curl -fsSL https://downloads.botvis.dev/cli/claude/install.sh | bash\r",
      },
    });
    await expect
      .element(screen.getByText("Started installing Claude. Follow any prompts below."))
      .toBeVisible();

    // Command runs, then exits and transitions Claude to installed + unauthenticated.
    await act(async () => appAtomRegistry.set(state.runningTerminalIds, [installTerminalId]));
    await expect.element(screen.getByText("Installing Claude CLI, please wait…")).toBeVisible();

    const installedClaude = makeClaudeProvider({
      installed: true,
      version: "2.1.347",
      status: "warning",
      auth: { status: "unauthenticated" },
    });
    state.refreshProviders.mockResolvedValueOnce(
      AsyncResult.success({ providers: [installedClaude] }),
    );
    await act(async () => {
      appAtomRegistry.set(state.runningTerminalIds, []);
      appAtomRegistry.set(state.providersByEnv, new Map([[ENV_ID, [installedClaude]]]));
    });

    // After install finishes, Sign in is immediately enabled even while the install terminal stays visible.
    const signInButton = screen.getByRole("button", { name: "Sign in" });
    await expect.element(signInButton).toBeEnabled();
    await userEvent.click(signInButton);

    await vi.waitFor(() => expect(state.writeTerminal).toHaveBeenCalledTimes(2));
    const signInTerminalId = state.openTerminal.mock.calls[1]![0].input.terminalId as string;
    expect(state.writeTerminal).toHaveBeenLastCalledWith({
      environmentId: ENV_ID,
      input: {
        threadId: "onboarding-agent-setup",
        terminalId: signInTerminalId,
        data: "claude auth login\r",
      },
    });
    await expect
      .element(screen.getByText("Started signing in to Claude. Follow any prompts below."))
      .toBeVisible();
  });

  it("provisions isolated codex_botvis and claudeAgent_botvis from Botvis account and skips Codex install when already present", async () => {
    setup();
    appAtomRegistry.set(
      state.providersByEnv,
      new Map([
        [
          ENV_ID,
          [
            makeClaudeProvider({ installed: false }),
            {
              ...makeClaudeProvider({
                driver: ProviderDriverKind.make("codex"),
                instanceId: ProviderInstanceId.make("codex"),
                installed: true,
                status: "warning",
                auth: { status: "unauthenticated" },
              }),
            },
          ],
        ],
      ]),
    );
    state.envFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/extensions/botvis.core/account/state")) {
        return new Response(
          JSON.stringify({
            account: {
              connected: true,
              authType: "desktop_oauth",
              webUrl: "https://botvis.dev",
              gatewayUrl: "https://gateway.botvis.dev",
              user: { id: "u1", name: "YangKui", email: "yk@botvis.dev", avatarUrl: null },
              wallet: { balanceCredits: 500 },
              rechargeUrl: "https://botvis.dev/credits",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/extensions/botvis.core/account/cli-credentials")) {
        return new Response(
          JSON.stringify({
            credentials: {
              apiKey: "bvk_live_test_isolated_key",
              codexBaseUrl: "https://gateway.botvis.dev/v1/llm/v1",
              claudeBaseUrl: "https://gateway.botvis.dev/v1/llm",
              balanceCredits: 500,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(null, { status: 404 });
    });

    const Slot = ChatEmptyState!;
    await using screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <Slot
          environmentId={ENV_ID}
          threadId={DEFAULT_BOT_THREAD_ID}
          onSendPrompt={vi.fn()}
          onInsertPrompt={vi.fn()}
        />
      </RegistryContext.Provider>,
    );

    const enableButton = screen.getByRole("button", {
      name: "Enable Codex & Claude with credits",
    });
    await expect.element(enableButton).toBeVisible();
    await userEvent.click(enableButton);

    await vi.waitFor(() => expect(state.persistProviderInstance).toHaveBeenCalledTimes(2));
    expect(state.persistProviderInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "upsert",
        instanceId: ProviderInstanceId.make("codex_botvis"),
        instance: expect.objectContaining({
          driver: ProviderDriverKind.make("codex"),
          config: expect.objectContaining({
            homePath: "~/.codex-botvis",
            apiBaseUrl: "https://gateway.botvis.dev/v1/llm/v1",
            relayProvider: "botvis",
          }),
        }),
      }),
    );
    expect(state.persistProviderInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "upsert",
        instanceId: ProviderInstanceId.make("claudeAgent_botvis"),
        instance: expect.objectContaining({
          driver: ProviderDriverKind.make("claudeAgent"),
          config: expect.objectContaining({
            homePath: "~/.claude-botvis",
            apiBaseUrl: "https://gateway.botvis.dev/v1/llm",
            relayProvider: "botvis",
          }),
        }),
      }),
    );
    // Codex CLI is already installed on the host, so managed install is NOT triggered redundantly.
    expect(state.startProviderInstall).not.toHaveBeenCalled();
  });
});
