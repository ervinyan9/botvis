// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  buildMcpConnectorsInventory,
  classifyMcpConnectorDomain,
  createCustomMcpConnector,
  deleteCustomMcpConnector,
  detectUpstreamServices,
  discoverLocalMcpServers,
  evaluateConnectorCompatibility,
  getOfficialCapabilityCustomKeyPolicy,
  inferSlotExpectedDomain,
  parseCodexMcpServersFromToml,
  sanitizeCommandLine,
  sanitizeEndpointUrl,
  stripJsonCommentsAndTrailingCommas,
  updateCustomMcpConnector,
} from "./mcpConnectors.ts";
import { probeLocalCapabilitySlots } from "./botPackEngine.ts";
import { buildSanitizedBotPack } from "./botPackSanitizer.ts";
import { shouldExposeToolForBot } from "./botToolPruning.ts";
import { buildConnectorBindingRoutingGuidance } from "./turnContext.ts";
import { BotvisControlPlane } from "./runtime.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("mcpConnectors parsers & secret redaction", () => {
  it("redacts sensitive query parameters, credentials, and CLI flags", () => {
    expect(
      sanitizeEndpointUrl("https://user:pass@mcp.example.com/sse?api_key=sk_123&mode=read"),
    ).toBe("https://***:***@mcp.example.com/sse?api_key=***&mode=read");
    expect(
      sanitizeCommandLine("npx", [
        "-y",
        "@acme/mcp",
        "--token",
        "ghp_secret",
        "API_KEY=plain_secret",
      ]),
    ).toBe("npx -y @acme/mcp --token *** API_KEY=***");
  });

  it("strips JSONC comments and trailing commas without corrupting URLs inside strings", () => {
    const raw = `{
      // line comment
      "mcpServers": {
        "plausible": {
          "url": "https://example.com/mcp", /* inline comment */
        },
      },
    }`;
    const parsed = JSON.parse(stripJsonCommentsAndTrailingCommas(raw)) as {
      mcpServers: { plausible: { url: string } };
    };
    expect(parsed.mcpServers.plausible.url).toBe("https://example.com/mcp");
  });

  it("parses Codex TOML mcp_servers tables including env keys, headers, tools, and disabled state", () => {
    const toml = `
[mcp_servers]

[mcp_servers.plausible]
url = "https://plausible.example.com/mcp?token=secret123"
bearer_token_env_var = "PLAUSIBLE_TOKEN"

[mcp_servers.plausible.tools.get_search_performance]
approval_mode = "approve"

[mcp_servers."jianying-mcp"]
command = "python3"
args = [
  "-m",
  "jianying_mcp",
]
enabled = false

[mcp_servers."jianying-mcp".env]
JIANYING_SECRET = "never-return-this"
`;
    const servers = parseCodexMcpServersFromToml(toml);
    expect(servers).toHaveLength(2);

    const plausible = servers.find((s) => s.name === "plausible")!;
    expect(plausible.transport).toBe("http");
    expect(plausible.endpointOrCommand).toBe("https://plausible.example.com/mcp?token=***");
    expect(plausible.enabled).toBe(true);
    expect(plausible.envKeys).toEqual(["PLAUSIBLE_TOKEN"]);
    expect(plausible.toolNames).toEqual(["get_search_performance"]);

    const jianying = servers.find((s) => s.name === "jianying-mcp")!;
    expect(jianying.transport).toBe("stdio");
    expect(jianying.endpointOrCommand).toBe("python3 -m jianying_mcp");
    expect(jianying.enabled).toBe(false);
    expect(jianying.envKeys).toEqual(["JIANYING_SECRET"]);
  });
});

describe("discoverLocalMcpServers multi-client scanning", () => {
  it("discovers, deduplicates across clients, enriches Antigravity tool cache, and hides secret values", () => {
    const home = makeTempDir("botvis-mcp-home-");
    const proj = makeTempDir("botvis-mcp-proj-");

    // Claude (~/.claude.json)
    NodeFS.writeFileSync(
      NodePath.join(home, ".claude.json"),
      JSON.stringify({
        mcpServers: {
          plausible: {
            type: "http",
            url: "https://plausible.local/mcp",
            headers: { Authorization: "Bearer super-secret-token" },
          },
          local_stdio: {
            command: "node",
            args: ["server.js"],
            env: { MY_API_KEY: "super-secret-env" },
          },
        },
        projects: {
          [proj]: {
            mcpServers: {
              proj_only: {
                command: "npx",
                args: ["-y", "proj-mcp"],
              },
            },
          },
        },
      }),
    );

    // Codex (~/.codex/config.toml)
    NodeFS.mkdirSync(NodePath.join(home, ".codex"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(home, ".codex", "config.toml"),
      `[mcp_servers.plausible]\nurl = "https://plausible.local/mcp"\n`,
    );

    // Antigravity (~/.gemini/config/mcp_config.json + cached tool schemas)
    NodeFS.mkdirSync(NodePath.join(home, ".gemini", "config"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(home, ".gemini", "config", "mcp_config.json"),
      JSON.stringify({
        mcpServers: {
          plausible: { url: "https://plausible.local/mcp" },
        },
      }),
    );
    NodeFS.mkdirSync(NodePath.join(home, ".gemini", "antigravity", "mcp", "plausible"), {
      recursive: true,
    });
    NodeFS.writeFileSync(
      NodePath.join(home, ".gemini", "antigravity", "mcp", "plausible", "get_site_stats.json"),
      "{}",
    );

    // OpenCode (~/.config/opencode/opencode.json)
    NodeFS.mkdirSync(NodePath.join(home, ".config", "opencode"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(home, ".config", "opencode", "opencode.json"),
      JSON.stringify({
        mcp: {
          opencode_only: {
            type: "local",
            command: ["uvx", "mcp-server-fetch"],
            enabled: true,
          },
        },
      }),
    );

    // Project .cursor/mcp.json
    NodeFS.mkdirSync(NodePath.join(proj, ".cursor"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(proj, ".cursor", "mcp.json"),
      `{ "mcpServers": { "cursor_proj": { "url": "https://cursor.local/sse", "type": "sse", }, }, }`,
    );

    const { items, scannedSources } = discoverLocalMcpServers({
      homeDir: home,
      projectRoots: [proj],
    });

    expect(scannedSources).toBe(5);
    const plausible = items.find((item) => item.name === "plausible")!;
    expect(plausible.sources.map((s) => s.client).toSorted()).toEqual([
      "antigravity",
      "claude",
      "codex",
    ]);
    expect(plausible.headerKeys).toEqual(["Authorization"]);
    expect(plausible.toolNames).toEqual(["get_site_stats"]);
    expect(JSON.stringify(plausible)).not.toContain("super-secret-token");

    const localStdio = items.find((item) => item.name === "local_stdio")!;
    expect(localStdio.envKeys).toEqual(["MY_API_KEY"]);
    expect(JSON.stringify(localStdio)).not.toContain("super-secret-env");

    const openCodeOnly = items.find((item) => item.name === "opencode_only")!;
    expect(openCodeOnly.transport).toBe("stdio");
    expect(openCodeOnly.endpointOrCommand).toBe("uvx mcp-server-fetch");

    const cursorProj = items.find((item) => item.name === "cursor_proj")!;
    expect(cursorProj.transport).toBe("sse");
    expect(cursorProj.sources[0]?.scope).toBe("project");
  });
});

describe("buildMcpConnectorsInventory & custom CRUD", () => {
  it("lists official built-in connectors alongside user custom and local MCPs", () => {
    const dataDir = makeTempDir("botvis-mcp-data-");
    const home = makeTempDir("botvis-mcp-empty-home-");
    const cp = new BotvisControlPlane({ dataDir });
    try {
      const created = createCustomMcpConnector(dataDir, {
        name: "my-custom-mcp",
        description: "Internal search MCP",
        transport: "http",
        url: "https://internal.example.com/mcp?token=topsecret",
        headers: { "X-Api-Key": "secret-val" },
      });
      expect(created.editable).toBe(true);
      expect(created.endpointOrCommand).toBe("https://internal.example.com/mcp?token=***");
      expect(created.headerKeys).toEqual(["X-Api-Key"]);

      const inventory = buildMcpConnectorsInventory(cp, { homeDir: home });
      // Official built-in connectors include core, TTS/audio/image/video/ecommerce capabilities, asset hub, feishu
      const tts = inventory.connectors.find((c) => c.capabilityCode === "audio.tts");
      expect(tts).toBeDefined();
      expect(tts?.providerKind).toBe("official");
      expect(tts?.toolNames).toContain("botvis_text_to_speech");
      expect(tts?.status).toBe("requires_auth");

      const core = inventory.connectors.find((c) => c.id === "official:botvis-core");
      expect(core?.status).toBe("ready");

      const custom = inventory.connectors.find((c) => c.id === created.id);
      expect(custom?.status).toBe("ready");

      const disabled = updateCustomMcpConnector(dataDir, created.id, { enabled: false });
      expect(disabled?.status).toBe("disabled");

      expect(deleteCustomMcpConnector(dataDir, created.id)).toBe(true);
      expect(deleteCustomMcpConnector(dataDir, created.id)).toBe(false);
    } finally {
      cp.close();
    }
  });

  it("classifies MCP domains, prevents cross-domain auto-binding, prunes replaced built-in tools, injects routing, tracks Bot references, and scans MCPs on export", () => {
    const dataDir = makeTempDir("botvis-mcp-phase12-data-");
    const home = makeTempDir("botvis-mcp-phase12-home-");

    // Seed two contrasting MCPs in local Claude config: one audio TTS MCP and one image MCP
    NodeFS.writeFileSync(
      NodePath.join(home, ".claude.json"),
      JSON.stringify({
        mcpServers: {
          "elevenlabs-tts": {
            command: "npx",
            args: ["-y", "elevenlabs-mcp"],
          },
          "imgto-link": {
            type: "http",
            url: "https://imgto.link/mcp",
          },
        },
      }),
    );

    expect(classifyMcpConnectorDomain({ name: "elevenlabs-tts" }).domain).toBe("audio_speech");
    expect(classifyMcpConnectorDomain({ name: "imgto-link" }).domain).toBe("image_design");
    expect(classifyMcpConnectorDomain({ name: "plausible" }).domain).toBe("data_analytics");
    expect(
      inferSlotExpectedDomain({
        slotKey: "audio.tts",
        label: "TTS",
        category: "audio",
      }),
    ).toBe("audio_speech");

    const cp = new BotvisControlPlane({ dataDir });
    try {
      const ttsCustom = createCustomMcpConnector(dataDir, {
        name: "fish-audio-tts",
        description: "Custom voice synthesis MCP",
        domain: "audio_speech",
        transport: "http",
        url: "https://fish.example.com/mcp",
      });
      const imageCustom = createCustomMcpConnector(dataDir, {
        name: "flux-poster-gen",
        description: "Poster image generator",
        domain: "image_design",
        transport: "http",
        url: "https://flux.example.com/mcp",
      });

      expect(
        evaluateConnectorCompatibility(
          {
            slotKey: "audio.tts",
            label: "TTS",
            category: "audio",
            preferredCapabilityCode: "audio.tts",
          },
          ttsCustom,
        ),
      ).toBe("same_domain");
      expect(
        evaluateConnectorCompatibility(
          {
            slotKey: "audio.tts",
            label: "TTS",
            category: "audio",
            preferredCapabilityCode: "audio.tts",
          },
          imageCustom,
        ),
      ).toBe("cross_domain");

      // Probe slots: fish-audio-tts should be same_domain (recommended), flux-poster-gen cross_domain
      const probes = probeLocalCapabilitySlots(cp, [
        {
          slotKey: "audio.tts",
          label: "Text to Speech",
          category: "audio",
          preferredCapabilityCode: "audio.tts",
          required: true,
        },
      ]);
      const ttsProbe = probes[0]!;
      expect(ttsProbe.expectedDomain).toBe("audio_speech");
      const fishCandidate = ttsProbe.candidates.find((c) => c.connectorId === ttsCustom.id);
      const fluxCandidate = ttsProbe.candidates.find((c) => c.connectorId === imageCustom.id);
      expect(fishCandidate?.compatibility).toBe("same_domain");
      expect(fluxCandidate?.compatibility).toBe("cross_domain");
      expect(ttsProbe.recommendedCandidateId).not.toBe(fluxCandidate?.id);

      // Create a Bot that replaces audio.tts with fish-audio-tts
      const bot = cp.createBot({
        name: "Voiceover Bot",
        instructions: "Use fish-audio-tts to narrate scripts.",
        enabledConnectorSlots: ["audio.tts"],
        connectorBindings: {
          "audio.tts": {
            slotKey: "audio.tts",
            mode: "reused_local",
            targetSource: "mcp",
            targetId: `mcp:${ttsCustom.id}`,
            targetLabel: "fish-audio-tts",
            targetDomain: "audio_speech",
            targetToolNames: ["fish_synthesize"],
          },
        },
        autoOnboard: false,
      });

      // Tool pruning hides replaced built-in botvis_text_to_speech
      expect(shouldExposeToolForBot(bot, "botvis_text_to_speech")).toBe(false);
      expect(shouldExposeToolForBot(bot, "botvis_save_memory")).toBe(true);

      // Turn context injects explicit connector routing override
      const routingGuidance = buildConnectorBindingRoutingGuidance(cp, bot, null);
      expect(routingGuidance).toContain("Bot Connector Binding Overrides");
      expect(routingGuidance).toContain("fish-audio-tts");
      expect(routingGuidance).toContain("botvis_text_to_speech");

      // Inventory reverse-tracks Bot reference on fish-audio-tts
      const inv = buildMcpConnectorsInventory(cp, { homeDir: home });
      const fishItem = inv.connectors.find((c) => c.id === ttsCustom.id);
      expect(fishItem?.referencedByBots).toEqual([
        {
          botId: bot.id,
          botName: "Voiceover Bot",
          slotKey: "audio.tts",
          mode: "reused_local",
        },
      ]);
      expect(inv.summary.byDomain.audio_speech).toBeGreaterThanOrEqual(5);

      // Phase 2 export sanitizer auto-detects MCP slot with expectedDomain & recommendedMcpName
      const exported = buildSanitizedBotPack(cp, {
        botIds: [bot.id],
        name: "Voiceover Pack",
      });
      const audioSlot = exported.manifest.capabilitySlots.find((s) => s.slotKey === "audio.tts");
      expect(audioSlot?.expectedDomain).toBe("audio_speech");
      const mcpSlot = exported.manifest.capabilitySlots.find(
        (s) => s.recommendedMcpName === "fish-audio-tts",
      );
      expect(mcpSlot).toBeDefined();
      expect(mcpSlot?.expectedDomain).toBe("audio_speech");
    } finally {
      cp.close();
    }
  });

  it("injects Framework Connector Readiness Guardrail when bound connectors or slots have runtime gaps", () => {
    const dir = makeTempDir("botvis-mcp-gaps-");
    const cp = new BotvisControlPlane({ dataDir: dir });
    try {
      const bot = cp.createBot({
        name: "Video Studio Bot",
        enabledConnectorSlots: ["video.generate", "audio.tts"],
        connectorBindings: {
          "video.generate": {
            slotKey: "video.generate",
            mode: "official_gateway",
            targetSource: "gateway",
            targetId: "gateway:video.generate",
            targetLabel: "Botvis Official Connector",
          },
          "audio.tts": {
            slotKey: "audio.tts",
            mode: "reused_local",
            targetSource: "mcp",
            targetId: "mcp:missing-tts-server",
            targetLabel: "missing-tts-server",
          },
        },
        autoOnboard: false,
      });

      const guidance = buildConnectorBindingRoutingGuidance(cp, bot, null);
      expect(guidance).toContain("[Framework Connector Readiness Guardrail]");
      expect(guidance).toContain("Detected 2 unmet connector/capability gap(s)");
      expect(guidance).toContain("video.generate");
      expect(guidance).toContain("missing-tts-server");
      expect(guidance).toContain("/connectors");
    } finally {
      cp.close();
    }
  });

  it("exposes upstream third-party services and declarative per-MCP customKeyPolicy", () => {
    const dataDir = makeTempDir("botvis-mcp-policy-data-");
    const home = makeTempDir("botvis-mcp-policy-home-");
    const cp = new BotvisControlPlane({ dataDir });
    try {
      // Upstream brand auto-detection
      expect(
        detectUpstreamServices({
          name: "tikhub-xiaohongshu",
          endpointOrCommand: "https://mcp.tikhub.io/xhs",
        }).map((s) => s.brand),
      ).toEqual(["tikhub", "xiaohongshu"]);
      expect(
        detectUpstreamServices({
          name: "imgto-link",
          endpointOrCommand: "https://imgto.link/mcp",
        }).map((s) => s.brand),
      ).toEqual(["imgto"]);

      // Official capability policies: Yinziai exclusive vs OpenAI standard
      const yinziaiPolicy = getOfficialCapabilityCustomKeyPolicy("audio.vocal_separate");
      expect(yinziaiPolicy.allowCustomKey).toBe(false);
      expect(yinziaiPolicy.protocol).toBe("proprietary");

      const imagePolicy = getOfficialCapabilityCustomKeyPolicy("image.generate");
      expect(imagePolicy.allowCustomKey).toBe(true);
      expect(imagePolicy.protocol).toBe("openai_compatible");
      expect(imagePolicy.defaultEndpointPath).toBe("/v1/images/generations");

      // Custom connector can explicitly disallow custom keys
      const lockedCustom = createCustomMcpConnector(dataDir, {
        name: "internal-yinziai-bridge",
        transport: "http",
        url: "https://yinziai.internal/mcp",
        allowCustomKey: false,
      });
      expect(lockedCustom.upstreamServices.map((s) => s.brand)).toContain("yinziai");
      expect(lockedCustom.customKeyPolicy.allowCustomKey).toBe(false);

      const inv = buildMcpConnectorsInventory(cp, { homeDir: home });
      const vocalSep = inv.connectors.find((c) => c.capabilityCode === "audio.vocal_separate")!;
      expect(vocalSep.upstreamServices.map((s) => s.brand)).toEqual(["yinziai"]);
      expect(vocalSep.customKeyPolicy.allowCustomKey).toBe(false);

      const whiteBg = inv.connectors.find(
        (c) => c.capabilityCode === "ecommerce.white_background",
      )!;
      expect(whiteBg.upstreamServices.map((s) => s.brand)).toEqual(["yinziai"]);
      expect(whiteBg.customKeyPolicy.allowCustomKey).toBe(false);

      const imageGen = inv.connectors.find((c) => c.capabilityCode === "image.generate")!;
      expect(imageGen.upstreamServices.map((s) => s.brand)).toContain("openai");
      expect(imageGen.customKeyPolicy.allowCustomKey).toBe(true);
      expect(imageGen.customKeyPolicy.defaultEndpointPath).toBe("/v1/images/generations");

      const feishu = inv.connectors.find((c) => c.id === "official:feishu-sync")!;
      expect(feishu.upstreamServices.map((s) => s.brand)).toEqual(["feishu"]);
      expect(feishu.customKeyPolicy.allowCustomKey).toBe(true);
    } finally {
      cp.close();
    }
  });
});
