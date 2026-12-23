import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  BOTVIS_CLAUDE_INSTANCE_ID,
  BOTVIS_CLAUDE_ISOLATED_HOME,
  BOTVIS_CODEX_INSTANCE_ID,
  BOTVIS_CODEX_ISOLATED_HOME,
  buildBotvisClaudeInstanceConfig,
  buildBotvisCodexInstanceConfig,
  resolveBotvisAccountCliReadiness,
} from "./botvisAccountProviders.logic";

function makeProvider(
  driver: string,
  instanceId: string,
  overrides: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    driver: ProviderDriverKind.make(driver),
    instanceId: ProviderInstanceId.make(instanceId),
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

describe("botvisAccountProviders.logic", () => {
  it("builds isolated Codex and Claude instance configs without touching default ~/.codex or ~/.claude", () => {
    const codex = buildBotvisCodexInstanceConfig({
      codexBaseUrl: "https://gateway.botvis.dev/v1/llm/v1/",
      apiKey: "bvk_live_test_key",
    });
    expect(codex).toMatchObject({
      driver: "codex",
      displayName: "Codex · Botvis",
      enabled: true,
      config: {
        enabled: true,
        setupMode: "existing",
        homePath: BOTVIS_CODEX_ISOLATED_HOME,
        apiBaseUrl: "https://gateway.botvis.dev/v1/llm/v1",
        customEndpointModelFilter: "all",
        relayProvider: "botvis",
      },
      environment: [{ name: "OPENAI_API_KEY", value: "bvk_live_test_key", sensitive: true }],
    });

    const claude = buildBotvisClaudeInstanceConfig({
      claudeBaseUrl: "https://gateway.botvis.dev/v1/llm/",
      apiKey: "bvk_live_test_key",
    });
    expect(claude).toMatchObject({
      driver: "claudeAgent",
      displayName: "Claude Code · Botvis",
      enabled: true,
      config: {
        enabled: true,
        homePath: BOTVIS_CLAUDE_ISOLATED_HOME,
        apiBaseUrl: "https://gateway.botvis.dev/v1/llm",
        customEndpointModelFilter: "all",
        relayProvider: "botvis",
      },
      environment: [{ name: "ANTHROPIC_AUTH_TOKEN", value: "bvk_live_test_key", sensitive: true }],
    });
  });

  it("detects locally installed CLIs on other instances so Botvis reuses them without reinstalling", () => {
    const codexConfig = buildBotvisCodexInstanceConfig({
      codexBaseUrl: "https://gateway.botvis.dev/v1/llm/v1",
      apiKey: "bvk_live_1",
    });
    const readiness = resolveBotvisAccountCliReadiness({
      providers: [
        makeProvider("codex", "codex", { installed: true, version: "0.180.0" }),
        makeProvider("claudeAgent", "claudeAgent", { installed: false }),
        makeProvider("codex", String(BOTVIS_CODEX_INSTANCE_ID), {
          installed: true,
          status: "ready",
          auth: { status: "authenticated" },
        }),
      ],
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: {
          [BOTVIS_CODEX_INSTANCE_ID]: codexConfig,
        },
      },
    });

    expect(readiness.codex.cliInstalledOnHost).toBe(true);
    expect(readiness.codex.botvisConfigured).toBe(true);
    expect(readiness.codex.isolatedHomePath).toBe(BOTVIS_CODEX_ISOLATED_HOME);

    expect(readiness.claude.cliInstalledOnHost).toBe(false);
    expect(readiness.claude.botvisConfigured).toBe(false);
    expect(readiness.claude.isolatedHomePath).toBe(BOTVIS_CLAUDE_ISOLATED_HOME);
    expect(readiness.allConfigured).toBe(false);
    expect(BOTVIS_CLAUDE_INSTANCE_ID).toBe("claudeAgent_botvis");
  });
});
