import { describe, expect, it, vi } from "vite-plus/test";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstallState,
} from "@t3tools/contracts";
import {
  BOTVIS_OFFICIAL_CODEX_INSTANCE_ID,
  DEFAULT_BOTVIS_CLI_MIRROR_BASE_URL,
  buildBotvisOfficialCodexInstanceConfig,
  orchestrateOfficialCodexSetup,
  resolveOfficialCodexLlmUrl,
} from "./officialCodexSetup.ts";

describe("Official Codex CLI Auto-Detection, Mirror Install & Isolated Registration", () => {
  it("normalizes official Sub2API URL (including migrating legacy gateway.botvis.dev) without touching ~/.codex", () => {
    expect(resolveOfficialCodexLlmUrl("https://tokenapi.youidian.com")).toBe(
      "https://tokenapi.youidian.com/v1",
    );
    expect(resolveOfficialCodexLlmUrl("https://gateway.botvis.dev")).toBe(
      "https://tokenapi.youidian.com/v1",
    );
    expect(resolveOfficialCodexLlmUrl("https://gateway.botvis.dev/v1/llm/")).toBe(
      "https://tokenapi.youidian.com/v1",
    );
    expect(resolveOfficialCodexLlmUrl("https://custom.relay.example.com")).toBe(
      "https://custom.relay.example.com/v1",
    );

    const cfg = buildBotvisOfficialCodexInstanceConfig({
      gatewayLlmUrl: "https://tokenapi.youidian.com",
      bearerToken: "sk-sub2api-test",
    });
    expect(cfg.driver).toBe("codex");
    expect(cfg.enabled).toBe(true);
    expect((cfg.config as Record<string, unknown>).setupMode).toBe("existing");
    expect((cfg.config as Record<string, unknown>).apiBaseUrl).toBe(
      "https://tokenapi.youidian.com/v1",
    );
    expect((cfg.config as Record<string, unknown>).homePath).toBe("~/.codex-botvis");
    expect((cfg.config as Record<string, unknown>).customEndpointModelFilter).toBe("all");
    expect((cfg.config as Record<string, unknown>).relayProvider).toBe("botvis");
    expect(cfg.environment).toEqual([
      {
        name: "OPENAI_API_KEY",
        value: "sk-sub2api-test",
        sensitive: true,
      },
    ]);
  });

  it("returns auth_required when user has not signed in to Botvis", async () => {
    const startCodexInstall = vi.fn();
    const persistOfficialInstance = vi.fn();

    const result = await orchestrateOfficialCodexSetup({
      resolveCodex: async () => null,
      getInstallState: async () => null,
      startCodexInstall,
      getProviderInstances: async () => undefined,
      getDefaultModelSelection: async () => null,
      persistOfficialInstance,
      resolveBearerToken: async () => null,
      gatewayUrl: "https://gateway.botvis.dev",
    });

    expect(result.ok).toBe(false);
    expect(result.action).toBe("auth_required");
    expect(startCodexInstall).not.toHaveBeenCalled();
    expect(persistOfficialInstance).not.toHaveBeenCalled();
  });

  it("registers isolated codex_botvis_official when local Codex CLI already exists without touching ~/.codex", async () => {
    const persistOfficialInstance = vi.fn().mockResolvedValue(true);
    const startCodexInstall = vi.fn();
    const markCodexAutoSetupDone = vi.fn();

    const result = await orchestrateOfficialCodexSetup({
      resolveCodex: async () => ({
        executablePath: "/usr/local/bin/codex",
        source: "local",
        version: "0.166.0",
      }),
      getInstallState: async () => null,
      startCodexInstall,
      getProviderInstances: async () => ({}),
      getDefaultModelSelection: async () => null,
      persistOfficialInstance,
      resolveBearerToken: async () => "bva_desktop_token_xyz",
      gatewayUrl: "https://gateway.botvis.dev",
      markCodexAutoSetupDone,
    });

    expect(result.ok).toBe(true);
    expect(result.action).toBe("configured");
    expect(result.persistedToServerSettings).toBe(true);
    expect(startCodexInstall).not.toHaveBeenCalled();
    expect(markCodexAutoSetupDone).toHaveBeenCalledTimes(1);
    expect(persistOfficialInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        exists: false,
        instanceId: BOTVIS_OFFICIAL_CODEX_INSTANCE_ID,
        setAsDefault: true,
        instance: expect.objectContaining({
          driver: "codex",
          config: expect.objectContaining({
            setupMode: "existing",
            apiBaseUrl: "https://tokenapi.youidian.com/v1",
          }),
          environment: [
            {
              name: "OPENAI_API_KEY",
              value: "bva_desktop_token_xyz",
              sensitive: true,
            },
          ],
        }),
      }),
    );
    expect(result.status.codexCliInstalled).toBe(true);
    expect(result.status.codexCliSource).toBe("local");
    expect(result.status.officialInstanceConfigured).toBe(true);
    expect(result.status.officialInstanceIsDefault).toBe(true);
    expect(result.status.localCodexProtected).toBe(true);
  });

  it("triggers domestic CLI Mirror auto-install when Codex CLI is missing, then registers codex_botvis_official once installed", async () => {
    const downloadingState: ProviderInstallState = {
      driver: ProviderDriverKind.make("codex"),
      operationId: "op_mirror_install_1",
      phase: "downloading",
      downloadedBytes: 42 * 1024 * 1024,
      totalBytes: 165 * 1024 * 1024,
      version: "0.166.0",
      installedVersion: null,
      executablePath: null,
      canRemove: false,
      message: "Downloading Codex.",
    };
    const startCodexInstall = vi.fn().mockResolvedValue(downloadingState);
    const persistOfficialInstance = vi.fn().mockResolvedValue(true);

    // Phase 1: CLI missing -> triggers CodexInstallation.start
    const phase1 = await orchestrateOfficialCodexSetup({
      resolveCodex: async () => null,
      getInstallState: async () => null,
      startCodexInstall,
      getProviderInstances: async () => ({}),
      getDefaultModelSelection: async () => null,
      persistOfficialInstance,
      resolveBearerToken: async () => "bva_desktop_token_mirror",
      gatewayUrl: "https://gateway.botvis.dev",
      cliMirrorBaseUrl: DEFAULT_BOTVIS_CLI_MIRROR_BASE_URL,
    });

    expect(phase1.ok).toBe(true);
    expect(phase1.action).toBe("installing");
    expect(startCodexInstall).toHaveBeenCalledTimes(1);
    expect(persistOfficialInstance).not.toHaveBeenCalled();
    expect(phase1.status.installPhase).toBe("downloading");
    expect(phase1.status.cliMirrorBaseUrl).toBe("https://downloads.botvis.dev/cli");
    expect(phase1.message).toContain("国内高速通道");

    // Phase 2: Managed Codex installed -> auto-assembles codex_botvis_official
    const phase2 = await orchestrateOfficialCodexSetup({
      resolveCodex: async () => ({
        executablePath: "/Users/test/.botvis/tools/codex/0.166.0/bin/codex",
        source: "managed",
        version: "0.166.0",
      }),
      getInstallState: async () => ({
        ...downloadingState,
        phase: "succeeded",
        installedVersion: "0.166.0",
        executablePath: "/Users/test/.botvis/tools/codex/0.166.0/bin/codex",
        source: "managed",
      }),
      startCodexInstall,
      getProviderInstances: async () => ({}),
      getDefaultModelSelection: async () => null,
      persistOfficialInstance,
      resolveBearerToken: async () => "bva_desktop_token_mirror",
      gatewayUrl: "https://gateway.botvis.dev",
    });

    expect(phase2.ok).toBe(true);
    expect(phase2.action).toBe("configured");
    expect(phase2.status.codexCliSource).toBe("managed");
    expect(phase2.status.officialInstanceConfigured).toBe(true);
    expect(phase2.status.officialGatewayUrl).toBe("https://tokenapi.youidian.com/v1");
    expect(persistOfficialInstance).toHaveBeenCalledTimes(1);
  });

  it("preserves an existing defaultModelSelection instead of overwriting it with codex_botvis_official", async () => {
    const persistOfficialInstance = vi.fn().mockResolvedValue(true);
    const existingDefault = {
      instanceId: ProviderInstanceId.make("antigravity"),
      model: "gemini-4-neon",
    };

    const result = await orchestrateOfficialCodexSetup(
      {
        resolveCodex: async () => ({
          executablePath: "/usr/local/bin/codex",
          source: "local",
          version: "0.166.0",
        }),
        getInstallState: async () => null,
        startCodexInstall: vi.fn(),
        getProviderInstances: async () => ({}),
        getDefaultModelSelection: async () => existingDefault,
        persistOfficialInstance,
        resolveBearerToken: async () => "sk-sub2api-test",
        gatewayUrl: "https://tokenapi.youidian.com",
      },
      { setAsDefault: true },
    );

    expect(result.ok).toBe(true);
    expect(result.action).toBe("configured");
    expect(persistOfficialInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        exists: false,
        instanceId: BOTVIS_OFFICIAL_CODEX_INSTANCE_ID,
        setAsDefault: false,
      }),
    );
    expect(result.status.officialInstanceConfigured).toBe(true);
    expect(result.status.officialInstanceIsDefault).toBe(false);
  });

  it("does not hijack defaultModelSelection when re-syncing an already configured codex_botvis_official instance", async () => {
    const persistOfficialInstance = vi.fn().mockResolvedValue(true);
    const existingOfficial = buildBotvisOfficialCodexInstanceConfig({
      gatewayLlmUrl: "https://tokenapi.youidian.com",
      bearerToken: "sk-old-token",
    });

    const result = await orchestrateOfficialCodexSetup(
      {
        resolveCodex: async () => ({
          executablePath: "/usr/local/bin/codex",
          source: "local",
          version: "0.166.0",
        }),
        getInstallState: async () => null,
        startCodexInstall: vi.fn(),
        getProviderInstances: async () => ({
          [BOTVIS_OFFICIAL_CODEX_INSTANCE_ID]: existingOfficial,
        }),
        getDefaultModelSelection: async () => null,
        persistOfficialInstance,
        resolveBearerToken: async () => "sk-new-token",
        gatewayUrl: "https://tokenapi.youidian.com",
      },
      { setAsDefault: true },
    );

    expect(result.ok).toBe(true);
    expect(result.action).toBe("already_configured");
    expect(persistOfficialInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        exists: true,
        instanceId: BOTVIS_OFFICIAL_CODEX_INSTANCE_ID,
        setAsDefault: false,
      }),
    );
    expect(result.status.officialInstanceIsDefault).toBe(false);
  });
});
