// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it, vi } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts";
import {
  BOTVIS_OFFICIAL_CLAUDE_INSTANCE_ID,
  BOTVIS_OFFICIAL_CLAUDE_ISOLATED_HOME,
  OfficialClaudeInstaller,
  buildBotvisOfficialClaudeInstanceConfig,
  orchestrateOfficialClaudeSetup,
  resolveClaudeReleasePlatformKey,
  resolveOfficialClaudeLlmUrl,
} from "./officialClaudeSetup.ts";

describe("officialClaudeSetup", () => {
  it("normalizes gateway URL and builds isolated claudeAgent_botvis_official config", () => {
    expect(resolveOfficialClaudeLlmUrl("https://tokenapi.youidian.com")).toBe(
      "https://tokenapi.youidian.com",
    );
    expect(resolveOfficialClaudeLlmUrl("https://gateway.botvis.dev")).toBe(
      "https://tokenapi.youidian.com",
    );
    expect(resolveOfficialClaudeLlmUrl("https://gateway.botvis.dev/v1/llm/")).toBe(
      "https://tokenapi.youidian.com",
    );
    expect(resolveOfficialClaudeLlmUrl("https://custom.relay.example.com/v1")).toBe(
      "https://custom.relay.example.com",
    );

    const cfg = buildBotvisOfficialClaudeInstanceConfig({
      gatewayLlmUrl: "https://gateway.botvis.dev",
      bearerToken: "sk-botvis-claude-123",
      binaryPath: "/Users/test/.local/bin/claude",
    });

    expect(cfg.driver).toBe("claudeAgent");
    expect(cfg.enabled).toBe(true);
    expect(cfg.config).toEqual({
      enabled: true,
      homePath: BOTVIS_OFFICIAL_CLAUDE_ISOLATED_HOME,
      apiBaseUrl: "https://tokenapi.youidian.com",
      customEndpointModelFilter: "all",
      relayProvider: "botvis",
      binaryPath: "/Users/test/.local/bin/claude",
    });
    expect(cfg.environment).toEqual([
      {
        name: "ANTHROPIC_AUTH_TOKEN",
        value: "sk-botvis-claude-123",
        sensitive: true,
      },
      {
        name: "ANTHROPIC_MODEL",
        value: "MiniMax-M4",
        sensitive: false,
      },
      {
        name: "ANTHROPIC_DEFAULT_SONNET_MODEL",
        value: "MiniMax-M4",
        sensitive: false,
      },
      {
        name: "ANTHROPIC_DEFAULT_OPUS_MODEL",
        value: "MiniMax-M4",
        sensitive: false,
      },
      {
        name: "ANTHROPIC_DEFAULT_HAIKU_MODEL",
        value: "MiniMax-M4",
        sensitive: false,
      },
      {
        name: "ANTHROPIC_SMALL_FAST_MODEL",
        value: "MiniMax-M4",
        sensitive: false,
      },
    ]);
  });

  it("returns auth_required when no gateway token is available", async () => {
    const startClaudeInstall = vi.fn();
    const persistOfficialInstance = vi.fn();
    const result = await orchestrateOfficialClaudeSetup({
      resolveClaude: async () => null,
      getInstallState: async () => null,
      startClaudeInstall,
      getProviderInstances: async () => undefined,
      persistOfficialInstance,
      resolveBearerToken: async () => null,
      gatewayUrl: "https://gateway.botvis.dev",
    });

    expect(result.ok).toBe(false);
    expect(result.action).toBe("auth_required");
    expect(startClaudeInstall).not.toHaveBeenCalled();
    expect(persistOfficialInstance).not.toHaveBeenCalled();
  });

  it("triggers mirror auto-install when Claude CLI is missing, then registers claudeAgent_botvis_official", async () => {
    const startClaudeInstall = vi.fn().mockResolvedValue({
      operationId: "op-claude-1",
      phase: "downloading",
      downloadedBytes: 5_000_000,
      totalBytes: 300_000_000,
      version: "2.1.347",
      installedVersion: null,
      executablePath: null,
      source: null,
      message: "Downloading Claude Code...",
    });
    const persistOfficialInstance = vi.fn().mockResolvedValue(true);
    const markDone = vi.fn();

    const phase1 = await orchestrateOfficialClaudeSetup({
      resolveClaude: async () => null,
      getInstallState: async () => null,
      startClaudeInstall,
      getProviderInstances: async () => ({}),
      persistOfficialInstance,
      resolveBearerToken: async () => "sk-botvis-test",
      gatewayUrl: "https://gateway.botvis.dev",
      cliMirrorBaseUrl: "https://downloads.botvis.dev/cli",
      markClaudeAutoSetupDone: markDone,
    });

    expect(phase1.ok).toBe(true);
    expect(phase1.action).toBe("installing");
    expect(startClaudeInstall).toHaveBeenCalledTimes(1);
    expect(persistOfficialInstance).not.toHaveBeenCalled();
    expect(phase1.status.installPhase).toBe("downloading");
    expect(phase1.status.cliMirrorBaseUrl).toBe("https://downloads.botvis.dev/cli");

    const phase2 = await orchestrateOfficialClaudeSetup({
      resolveClaude: async () => ({
        executablePath: "/Users/test/.local/bin/claude",
        source: "managed",
        version: "2.1.347",
      }),
      getInstallState: async () => ({
        operationId: "op-claude-1",
        phase: "succeeded",
        downloadedBytes: 300_000_000,
        totalBytes: 300_000_000,
        version: "2.1.347",
        installedVersion: "2.1.347",
        executablePath: "/Users/test/.local/bin/claude",
        source: "managed",
        message: null,
      }),
      startClaudeInstall,
      getProviderInstances: async () => ({}),
      persistOfficialInstance,
      resolveBearerToken: async () => "sk-botvis-test",
      gatewayUrl: "https://gateway.botvis.dev",
      markClaudeAutoSetupDone: markDone,
    });

    expect(phase2.ok).toBe(true);
    expect(phase2.action).toBe("configured");
    expect(phase2.persistedToServerSettings).toBe(true);
    expect(phase2.status.claudeCliInstalled).toBe(true);
    expect(phase2.status.officialInstanceConfigured).toBe(true);
    expect(phase2.status.officialInstanceId).toBe(BOTVIS_OFFICIAL_CLAUDE_INSTANCE_ID);
    expect(markDone).toHaveBeenCalledTimes(1);
    expect(persistOfficialInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        exists: false,
        instanceId: ProviderInstanceId.make("claudeAgent_botvis_official"),
      }),
    );
  });

  it("downloads, verifies SHA-256, installs native binary & symlink on darwin-arm64 and win32-arm64", async () => {
    const fakePayload = Buffer.from("#!/bin/sh\necho '2.1.347 (Claude Code)'\n", "utf8");
    const checksum = NodeCrypto.createHash("sha256").update(fakePayload).digest("hex");
    const manifest = JSON.stringify({
      version: "2.1.347",
      platforms: {
        "darwin-arm64": {
          binary: "claude",
          checksum,
          size: fakePayload.byteLength,
        },
        "win32-arm64": {
          binary: "claude.exe",
          checksum,
          size: fakePayload.byteLength,
        },
      },
    });

    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/latest")) {
        return new Response("2.1.347\n", { status: 200 });
      }
      if (url.endsWith("/2.1.347/manifest.json")) {
        return new Response(manifest, { status: 200 });
      }
      if (url.endsWith("/claude") || url.endsWith("/claude.exe")) {
        return new Response(fakePayload, {
          status: 200,
          headers: { "content-length": String(fakePayload.byteLength) },
        });
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    // 1. Test macOS (darwin-arm64)
    const macHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "botvis-claude-mac-"));
    try {
      const macInstaller = new OfficialClaudeInstaller({
        fetchImpl: mockFetch,
        platform: "darwin",
        arch: "arm64",
        homeDir: macHome,
        env: { PATH: "" },
        probeVersionImpl: async (p) =>
          p.startsWith(macHome) && NodeFS.existsSync(p) ? "2.1.347" : null,
      });
      expect(await macInstaller.resolveClaude()).toBeNull();
      macInstaller.startInstall();
      const macDone = await macInstaller.waitForInFlight();

      expect(macDone.phase).toBe("succeeded");
      expect(macDone.installedVersion).toBe("2.1.347");
      const expectedMacBin = NodePath.join(macHome, ".local", "bin", "claude");
      expect(macDone.executablePath).toBe(expectedMacBin);
      expect(NodeFS.lstatSync(expectedMacBin).isSymbolicLink()).toBe(true);
      expect(
        NodeFS.readFileSync(
          NodePath.join(macHome, ".local", "share", "claude", "versions", "2.1.347"),
        ),
      ).toEqual(fakePayload);
      const resolved = await macInstaller.resolveClaude();
      expect(resolved?.version).toBe("2.1.347");
      expect(resolved?.source).toBe("managed");
    } finally {
      NodeFS.rmSync(macHome, { recursive: true, force: true });
    }

    // 2. Test Windows (win32-arm64)
    const winHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "botvis-claude-win-"));
    try {
      const winInstaller = new OfficialClaudeInstaller({
        fetchImpl: mockFetch,
        platform: "win32",
        arch: "arm64",
        homeDir: winHome,
        env: { PATH: "", PROCESSOR_ARCHITECTURE: "ARM64" },
        probeVersionImpl: async (p) =>
          p.startsWith(winHome) && NodeFS.existsSync(p) ? "2.1.347" : null,
      });
      winInstaller.startInstall();
      const winDone = await winInstaller.waitForInFlight();

      expect(winDone.phase).toBe("succeeded");
      const expectedWinBin = NodePath.join(winHome, ".local", "bin", "claude.exe");
      expect(winDone.executablePath).toBe(expectedWinBin);
      expect(NodeFS.readFileSync(expectedWinBin)).toEqual(fakePayload);
    } finally {
      NodeFS.rmSync(winHome, { recursive: true, force: true });
    }
  });

  it("fails cleanly on SHA-256 mismatch and removes temp file", async () => {
    const tmpHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "botvis-claude-bad-"));
    try {
      const mockFetch = vi.fn(async (input: string | URL | Request) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith("/latest")) return new Response("2.1.347", { status: 200 });
        if (url.endsWith("/manifest.json")) {
          return new Response(
            JSON.stringify({
              version: "2.1.347",
              platforms: {
                "darwin-arm64": {
                  binary: "claude",
                  checksum: "0".repeat(64),
                  size: 10,
                },
              },
            }),
            { status: 200 },
          );
        }
        return new Response("corrupted-bytes", { status: 200 });
      }) as unknown as typeof fetch;

      const installer = new OfficialClaudeInstaller({
        fetchImpl: mockFetch,
        platform: "darwin",
        arch: "arm64",
        homeDir: tmpHome,
        env: { PATH: "" },
        probeVersionImpl: async () => "2.1.347",
      });
      installer.startInstall();
      const done = await installer.waitForInFlight();
      expect(done.phase).toBe("failed");
      expect(done.message).toContain("SHA-256 mismatch");
      expect(NodeFS.existsSync(NodePath.join(tmpHome, ".local", "bin", "claude"))).toBe(false);
    } finally {
      NodeFS.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it("detects release platform keys across macOS and Windows architectures", () => {
    expect(resolveClaudeReleasePlatformKey("darwin", "arm64", {})).toBe("darwin-arm64");
    expect(resolveClaudeReleasePlatformKey("darwin", "x64", {})).toBe("darwin-x64");
    expect(
      resolveClaudeReleasePlatformKey("win32", "x64", { PROCESSOR_ARCHITECTURE: "ARM64" }),
    ).toBe("win32-arm64");
    expect(
      resolveClaudeReleasePlatformKey("win32", "x64", { PROCESSOR_ARCHITECTURE: "AMD64" }),
    ).toBe("win32-x64");
  });
});
