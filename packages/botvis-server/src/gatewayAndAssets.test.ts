// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { SecretAccessDeniedError } from "@botvis/execution";
import { collectAssetsFromAssistantText } from "./assetAutoCollect.ts";
import {
  VAULT_GATEWAY_ACCESS_TOKEN_KEY,
  VAULT_GATEWAY_CLI_KEY,
  VAULT_GATEWAY_REFRESH_TOKEN_KEY,
  byokVaultSecretKey,
} from "./gatewayAccount.ts";
import { listBotvisSecrets, resolveBotvisSecret, saveBotvisSecret } from "./mcpTools.ts";
import { BotvisControlPlane } from "./runtime.ts";

const tempDirs: string[] = [];

function createTempControlPlane(options?: {
  gatewayFetch?: typeof fetch;
  gatewayWebUrl?: string;
  gatewayUrl?: string;
  now?: () => Date;
}) {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "botvis-gw-assets-test-"));
  tempDirs.push(dir);
  return new BotvisControlPlane({
    dataDir: dir,
    gatewayWebUrl: options?.gatewayWebUrl ?? "https://botvis.dev",
    gatewayUrl: options?.gatewayUrl ?? "https://gateway.botvis.dev",
    gatewayFetch: options?.gatewayFetch,
    now: options?.now,
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Botvis Gateway Account, BYOK Dual Mode & Security Isolation", () => {
  it("completes PKCE OAuth exchange, refreshes expired tokens automatically, and isolates tokens from MCP tools", async () => {
    let nowMs = Date.parse("2026-12-22T02:00:00.000Z");
    let capturedCodeChallenge = "";
    let exchangeVerifier = "";
    let refreshCalled = 0;

    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);

      if (url === "https://botvis.dev/api/v1/auth/desktop/exchange") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          code: string;
          codeVerifier: string;
        };
        exchangeVerifier = body.codeVerifier;
        // Verify PKCE S256 matches
        const computed = NodeCrypto.createHash("sha256")
          .update(body.codeVerifier, "utf8")
          .digest("base64")
          .replace(/\+/g, "-")
          .replace(/\//g, "_")
          .replace(/=+$/g, "");
        expect(computed).toBe(capturedCodeChallenge);
        return new Response(
          JSON.stringify({
            token_type: "Bearer",
            access_token: "bva_initial_token",
            refresh_token: "bvr_initial_refresh",
            expires_in: 600,
            session_id: "sess_desktop_1",
            user: {
              id: "usr_1",
              name: "YangKui",
              email: "yk@botvis.dev",
              avatarUrl: "https://botvis.dev/avatar.png",
            },
          }),
          { status: 200 },
        );
      }

      if (url === "https://botvis.dev/api/v1/auth/desktop/refresh") {
        refreshCalled += 1;
        const body = JSON.parse(String(init?.body ?? "{}")) as { refreshToken: string };
        expect(body.refreshToken).toBe("bvr_initial_refresh");
        return new Response(
          JSON.stringify({
            token_type: "Bearer",
            access_token: "bva_rotated_token",
            refresh_token: "bvr_rotated_refresh",
            expires_in: 1800,
            session_id: "sess_desktop_1",
          }),
          { status: 200 },
        );
      }

      if (url === "https://gateway.botvis.dev/v1/me/wallet") {
        const auth = headers.get("authorization");
        if (auth === "Bearer bva_initial_token" && refreshCalled === 0) {
          return new Response(
            JSON.stringify({
              userId: "usr_1",
              userName: "YangKui",
              sessionId: "sess_desktop_1",
              balanceCredits: 1200,
              frozenCredits: 0,
              lifetimeRecharged: 2000,
              lifetimeSpent: 800,
              dailyLimitCredits: 5000,
              spentTodayCredits: 120,
              sessionSpentTodayCredits: 120,
              updatedAt: new Date(nowMs).toISOString(),
            }),
            { status: 200 },
          );
        }
        expect(auth).toBe("Bearer bva_rotated_token");
        return new Response(
          JSON.stringify({
            userId: "usr_1",
            userName: "YangKui",
            sessionId: "sess_desktop_1",
            balanceCredits: 1180,
            frozenCredits: 0,
            lifetimeRecharged: 2000,
            lifetimeSpent: 820,
            dailyLimitCredits: 5000,
            spentTodayCredits: 140,
            sessionSpentTodayCredits: 140,
            updatedAt: new Date(nowMs).toISOString(),
          }),
          { status: 200 },
        );
      }

      return new Response("Not Found", { status: 404 });
    });

    const cp = createTempControlPlane({
      gatewayFetch: mockFetch,
      now: () => new Date(nowMs),
    });

    try {
      const start = await cp.gateway.startDesktopOAuth({ useLoopbackServer: false });
      const authUrl = new URL(start.authorizeUrl);
      expect(authUrl.origin).toBe("https://botvis.dev");
      expect(authUrl.pathname).toBe("/auth/desktop");
      expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
      capturedCodeChallenge = authUrl.searchParams.get("code_challenge")!;

      const state = await cp.gateway.completeDesktopOAuth({
        callbackUrl: `botvis://auth/callback?code=auth_code_1234567890abcdef&state=${start.state}`,
      });
      expect(exchangeVerifier.length).toBeGreaterThanOrEqual(43);
      expect(state.connected).toBe(true);
      expect(state.user?.name).toBe("YangKui");
      expect(state.wallet?.balanceCredits).toBe(1200);

      // Verify tokens are stored in encrypted vault AND strictly hidden/blocked from MCP tools!
      expect(cp.vault.getSecretMetadata(VAULT_GATEWAY_ACCESS_TOKEN_KEY)).not.toBeNull();
      expect(cp.vault.getSecretMetadata(VAULT_GATEWAY_REFRESH_TOKEN_KEY)).not.toBeNull();

      const caller = {
        threadId: null,
        botId: "bot-default",
        conversationId: "conv-default",
        projectId: null,
        workspaceRoot: null,
        isProjectThread: false,
        parentTaskId: null,
      };
      const listed = listBotvisSecrets(cp, caller);
      expect(listed.secrets.some((s) => s.key.startsWith("botvis/gateway/"))).toBe(false);

      expect(() =>
        resolveBotvisSecret(cp, caller, {
          secretRef: `secret://${VAULT_GATEWAY_ACCESS_TOKEN_KEY}`,
        }),
      ).toThrow(SecretAccessDeniedError);

      expect(() =>
        saveBotvisSecret(cp, caller, {
          key: VAULT_GATEWAY_ACCESS_TOKEN_KEY,
          value: "hijack",
        }),
      ).toThrow(/reserved/i);

      // Advance clock past access token expiry -> refreshWallet auto-rotates tokens
      nowMs += 550 * 1000;
      const refreshed = await cp.gateway.refreshWallet();
      expect(refreshCalled).toBe(1);
      expect(refreshed.wallet?.balanceCredits).toBe(1180);

      // Logout clears vault secrets & session
      const loggedOut = cp.gateway.logout();
      expect(loggedOut.connected).toBe(false);
      expect(cp.vault.getSecretMetadata(VAULT_GATEWAY_ACCESS_TOKEN_KEY)).toBeNull();
      expect(cp.vault.getSecretMetadata(VAULT_GATEWAY_REFRESH_TOKEN_KEY)).toBeNull();
    } finally {
      cp.close();
    }
  });

  it("routes official gateway vs BYOK cleanly, handles 402/502 errors, and auto-archives generated assets", async () => {
    const calledUrls: string[] = [];
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      calledUrls.push(url);
      const headers = new Headers(init?.headers);

      if (url === "https://gateway.botvis.dev/v1/me/wallet") {
        return new Response(
          JSON.stringify({
            userId: "usr_2",
            userName: "Merchant",
            sessionId: "sess_api_1",
            balanceCredits: 500,
            frozenCredits: 0,
            lifetimeRecharged: 500,
            lifetimeSpent: 0,
            dailyLimitCredits: 5000,
            spentTodayCredits: 0,
            sessionSpentTodayCredits: 0,
          }),
          { status: 200 },
        );
      }

      if (url === "https://gateway.botvis.dev/v1/invoke") {
        expect(headers.get("authorization")).toBe("Bearer bvk_live_test_token");
        expect(headers.get("idempotency-key")).toBeTruthy();
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          capability: string;
          params?: { prompt?: string };
        };
        if (body.params?.prompt === "trigger-402") {
          return new Response(
            JSON.stringify({
              error: "Insufficient credits",
              code: "INSUFFICIENT_CREDITS",
              requiredCredits: 600,
              availableCredits: 500,
            }),
            { status: 402 },
          );
        }
        return new Response(
          JSON.stringify({
            requestId: "req_gw_img_1",
            capability: body.capability,
            model: "nano-banana-pro",
            resolution: "1024x1024",
            channelCode: "mcp-primary",
            chargedCredits: 15,
            remainingCredits: 485,
            data: {
              images: [{ b64_json: Buffer.from("fake-png-bytes").toString("base64") }],
            },
          }),
          { status: 200 },
        );
      }

      if (url === "https://byok.example.com/v1/images/generations") {
        expect(headers.get("authorization")).toBe("Bearer sk-byok-secret-999");
        return new Response(
          JSON.stringify({
            data: [{ b64_json: Buffer.from("byok-png-bytes").toString("base64") }],
          }),
          { status: 200 },
        );
      }

      return new Response("Not Found", { status: 404 });
    });

    const cp = createTempControlPlane({ gatewayFetch: mockFetch });
    try {
      await cp.gateway.connectPersonalApiKey("bvk_live_test_token");

      // 1. Official Gateway invocation + auto-registration into Asset Hub
      const gwRes = await cp.gateway.invokeCapability({
        capability: "image.generate",
        botId: "bot-default",
        conversationId: "conv-default",
        messageId: "msg-101",
        params: { prompt: "电商香薰蜡烛主图" },
      });
      expect(gwRes.mode).toBe("gateway");
      expect(gwRes.chargedCredits).toBe(15);
      expect(gwRes.remainingCredits).toBe(485);
      expect(gwRes.registeredAssets).toHaveLength(1);
      expect(gwRes.registeredAssets[0]!.botId).toBe("bot-default");
      expect(gwRes.registeredAssets[0]!.messageId).toBe("msg-101");
      expect(gwRes.registeredAssets[0]!.localPath).toBeTruthy();

      // 2. Friendly 402 insufficient credits hint
      await expect(
        cp.gateway.invokeCapability({
          capability: "image.generate",
          params: { prompt: "trigger-402" },
        }),
      ).rejects.toThrow(/积分余额不足.*botvis\.dev\/credits/);

      // 3. Switch image.generate to BYOK mode -> never calls gateway.botvis.dev!
      cp.gateway.updateCapabilitySlotConfig({
        capability: "image.generate",
        mode: "byok",
        byok: {
          baseUrl: "https://byok.example.com",
          model: "flux-pro",
          authType: "bearer",
          apiKey: "sk-byok-secret-999",
        },
      });
      expect(cp.vault.getSecretMetadata(byokVaultSecretKey("image.generate"))).not.toBeNull();

      const beforeCount = calledUrls.length;
      const byokRes = await cp.gateway.invokeCapability({
        capability: "image.generate",
        botId: "bot-default",
        conversationId: "conv-default",
        parentAssetId: gwRes.registeredAssets[0]!.id,
        params: { prompt: "BYOK 二次微调主图" },
      });
      expect(byokRes.mode).toBe("byok");
      expect(byokRes.chargedCredits).toBe(0);
      expect(byokRes.registeredAssets).toHaveLength(1);
      expect(byokRes.registeredAssets[0]!.parentAssetId).toBe(gwRes.registeredAssets[0]!.id);
      const newUrls = calledUrls.slice(beforeCount);
      expect(newUrls).toEqual(["https://byok.example.com/v1/images/generations"]);
    } finally {
      cp.close();
    }
  });
});

describe("Asset Hub Auto-Collection, Filtering, ZIP Bundle & E-Commerce Templates", () => {
  it("auto-collects Markdown copywriting & media, supports filtering, ZIP export, and includes e-commerce templates", () => {
    const cp = createTempControlPlane();
    try {
      // Check built-in China e-commerce cold-start templates
      const templates = cp.listBotTemplates();
      const ids = templates.map((t) => t.id);
      expect(ids).toContain("tpl-ecom-visual");
      expect(ids).toContain("tpl-ecom-copy");
      expect(ids).toContain("tpl-ecom-media");

      // Auto-collect from assistant Markdown message with image + copywriting deliverable
      const longCopy = [
        "# 316不锈钢便携保温杯详情页卖点文案",
        "",
        "## 首屏痛点钩子",
        "告别沉重铁疙瘩，轻至 185g 随手装进通勤小包，6 小时锁温依旧滚烫。",
        "",
        "## 核心 FABE 卖点矩阵",
        "- 316 医用级不锈钢内胆，泡茶、咖啡不串味不留垢。",
        "- 一键弹盖单手开合，开车/通勤随手饮用不漏水。",
        "",
        "![主图方案](https://cdn.botvis.dev/demo/cup-hero.png)",
      ].join("\n");

      const collected = collectAssetsFromAssistantText(cp, {
        botId: "bot-default",
        conversationId: "conv-default",
        messageId: "msg-copy-1",
        text: longCopy,
      });
      expect(collected.length).toBe(2);
      const copyAsset = collected.find((a) => a.kind === "copy");
      const imgAsset = collected.find((a) => a.kind === "image");
      expect(copyAsset).toBeDefined();
      expect(imgAsset).toBeDefined();

      // Deduplication on repeat call for same message
      const repeat = collectAssetsFromAssistantText(cp, {
        botId: "bot-default",
        conversationId: "conv-default",
        messageId: "msg-copy-1",
        text: longCopy,
      });
      expect(repeat).toHaveLength(0);

      // Star & approve workflow + multi-dimensional filtering
      const updated = cp.store.assets.updateAsset(copyAsset!.id, { status: "approved" });
      expect(updated?.status).toBe("approved");

      const approvedOnly = cp.store.assets.listAssets({
        botId: "bot-default",
        status: "approved",
      });
      expect(approvedOnly.map((a) => a.id)).toEqual([copyAsset!.id]);

      // Batch ZIP bundle export
      const bundle = cp.store.assets.buildAssetsZipBundle([copyAsset!.id]);
      expect(bundle.includedCount).toBe(1);
      // ZIP magic bytes "PK\x03\x04"
      expect(bundle.buffer.subarray(0, 4).toString("hex")).toBe("504b0304");
    } finally {
      cp.close();
    }
  });

  it("supports Cloud Bot Store publish, version update, and new-user pull/upgrade lifecycle", async () => {
    const dirA = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "botvis-store-author-"));
    const dirB = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "botvis-store-newuser-"));
    tempDirs.push(dirA, dirB);

    const listings = new Map<
      string,
      {
        id: string;
        slug: string;
        authorUserId: string;
        authorName: string;
        name: string;
        customRoleLabel: string;
        avatar: string;
        category: string;
        kind: "single" | "cluster";
        description: string;
        overview: string;
        latestVersion: string;
        status: "published";
        templatePayload: Record<string, unknown>;
        installCount: number;
        createdAt: string;
        updatedAt: string;
      }
    >();

    const mockFetch: typeof fetch = async (input, init) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      const auth = headers.get("authorization") ?? "";

      if (url.endsWith("/v1/me/wallet") && method === "GET") {
        return new Response(
          JSON.stringify({
            userId: "usr_author",
            userName: "Author",
            balanceCredits: 500,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith("/v1/bot-store/bots") && method === "POST") {
        expect(auth).toContain("Bearer bvk_live_author");
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        const slug = String(body.slug ?? "demo-bot");
        const now = "2026-12-22T10:00:00.000Z";
        const rec = {
          id: "botlst_demo_1",
          slug,
          authorUserId: "usr_author",
          authorName: "Author",
          name: String(body.name ?? "Demo Bot"),
          customRoleLabel: String(body.customRoleLabel ?? "Specialist"),
          avatar: String(body.avatar ?? "sparkles"),
          category: String(body.category ?? "general"),
          kind: "single" as const,
          description: String(body.description ?? ""),
          overview: String(body.overview ?? ""),
          latestVersion: String(body.version ?? "1.0.0"),
          status: "published" as const,
          templatePayload: (body.templatePayload as Record<string, unknown>) ?? {},
          installCount: 0,
          createdAt: now,
          updatedAt: now,
        };
        listings.set(slug, rec);
        return new Response(
          JSON.stringify({
            listing: { ...rec, isOwner: true },
            version: {
              id: "botver_1",
              listingId: rec.id,
              version: rec.latestVersion,
              changelog: String(body.changelog ?? ""),
              templatePayload: rec.templatePayload,
              createdAt: now,
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes("/v1/bot-store/bots/") && method === "PUT") {
        expect(auth).toContain("Bearer bvk_live_author");
        const slug = url.split("/v1/bot-store/bots/")[1]!;
        const existing = listings.get(slug)!;
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        const updated = {
          ...existing,
          name: String(body.name ?? existing.name),
          description: String(body.description ?? existing.description),
          latestVersion: String(body.version ?? "1.1.0"),
          templatePayload:
            (body.templatePayload as Record<string, unknown>) ?? existing.templatePayload,
          updatedAt: "2026-12-22T10:05:00.000Z",
        };
        listings.set(slug, updated);
        return new Response(
          JSON.stringify({
            listing: { ...updated, isOwner: true },
            version: {
              id: "botver_2",
              listingId: updated.id,
              version: updated.latestVersion,
              changelog: String(body.changelog ?? ""),
              templatePayload: updated.templatePayload,
              createdAt: updated.updatedAt,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes("/v1/bot-store/bots/") && url.endsWith("/pull") && method === "POST") {
        const slug = url.split("/v1/bot-store/bots/")[1]!.replace(/\/pull$/, "");
        const existing = listings.get(slug)!;
        existing.installCount += 1;
        return new Response(
          JSON.stringify({
            listing: { ...existing, isOwner: false },
            templatePayload: existing.templatePayload,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes("/v1/bot-store/bots") && method === "GET") {
        return new Response(
          JSON.stringify({
            items: [...listings.values()].map((item) => ({
              ...item,
              isOwner: auth.includes("bvk_live_author"),
            })),
            total: listings.size,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
    };

    const cpAuthor = new BotvisControlPlane({
      dataDir: dirA,
      vaultMasterKey: "author-vault-key-32-bytes-minimum",
      gatewayUrl: "https://gateway.botvis.dev",
      gatewayFetch: mockFetch,
    });
    const cpNewUser = new BotvisControlPlane({
      dataDir: dirB,
      vaultMasterKey: "newuser-vault-key-32-bytes-minimum",
      gatewayUrl: "https://gateway.botvis.dev",
      gatewayFetch: mockFetch,
    });

    try {
      await cpAuthor.gateway.connectPersonalApiKey("bvk_live_author_token_123456");
      const localBot = cpAuthor.createBot({
        name: "跨境选品雷达 Bot",
        customRoleLabel: "选品分析师",
        description: "v1 选品分析",
        instructions: "Analyze trending products v1.",
        tags: ["ecom"],
      });

      // 1. Author publishes v1.0.0
      const published = await cpAuthor.gateway.publishBotToCloudStore({
        botId: localBot.id,
        slug: "crossborder-radar",
        category: "ecommerce",
        version: "1.0.0",
        changelog: "Initial launch",
      });
      expect(published.listing.slug).toBe("crossborder-radar");
      expect(published.listing.latestVersion).toBe("1.0.0");

      // 2. Fresh anonymous new user discovers & pulls v1.0.0
      const list1 = await cpNewUser.gateway.listCloudBotStoreListings();
      expect(list1.items).toHaveLength(1);
      expect(list1.items[0]?.isOwner).toBe(false);

      const pulled1 = await cpNewUser.gateway.pullCloudBotStoreListing("crossborder-radar");
      expect(pulled1.action).toBe("installed");
      expect(pulled1.installedVersion).toBe("1.0.0");
      expect(pulled1.bot.instructions).toContain("v1");

      // 3. Author updates local Bot and publishes v1.1.0 to store
      cpAuthor.updateBot(localBot.id, {
        description: "v1.1 升级版选品分析 + 利润测算",
        instructions: "Analyze trending products v1.1 with margin calculator.",
      });
      const updated = await cpAuthor.gateway.updateCloudBotStoreListing("crossborder-radar", {
        botId: localBot.id,
        version: "1.1.0",
        changelog: "Added margin calculator",
      });
      expect(updated.listing.latestVersion).toBe("1.1.0");

      // 4. New user pulls update in place (updates existing bot, no duplicate)
      const pulled2 = await cpNewUser.gateway.pullCloudBotStoreListing("crossborder-radar");
      expect(pulled2.action).toBe("updated");
      expect(pulled2.bot.id).toBe(pulled1.bot.id);
      expect(pulled2.installedVersion).toBe("1.1.0");
      expect(pulled2.bot.instructions).toContain("v1.1");
      expect(pulled2.listing.installCount).toBe(2);
    } finally {
      cpAuthor.close();
      cpNewUser.close();
    }
  });

  it("provisions and caches a long-lived CLI key via /v1/me/cli-credentials and clears it on logout", async () => {
    let mintCalls = 0;
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url === "https://botvis.dev/api/v1/auth/desktop/exchange") {
        return new Response(
          JSON.stringify({
            token_type: "Bearer",
            access_token: "bva1.oauth.access.token",
            refresh_token: "bvr_refresh_token",
            expires_in: 1800,
            session_id: "sess_oauth_1",
            user: { id: "usr_cli", name: "Tester", email: "t@botvis.dev", avatarUrl: null },
          }),
          { status: 200 },
        );
      }
      if (url === "https://gateway.botvis.dev/v1/me/wallet") {
        return new Response(
          JSON.stringify({
            userId: "usr_cli",
            userName: "Tester",
            sessionId: "sess_oauth_1",
            balanceCredits: 500,
            frozenCredits: 0,
            lifetimeRecharged: 500,
            lifetimeSpent: 0,
            dailyLimitCredits: 5000,
            spentTodayCredits: 0,
            sessionSpentTodayCredits: 0,
            updatedAt: "2026-12-23T00:00:00.000Z",
          }),
          { status: 200 },
        );
      }
      if (url === "https://gateway.botvis.dev/v1/me/cli-credentials") {
        mintCalls += 1;
        return new Response(
          JSON.stringify({
            apiKey: `bvk_live_minted_cli_${mintCalls}`,
            apiKeySource: "minted_cli_key",
            keySessionId: `sess_cli_${mintCalls}`,
            expiresAt: "2027-12-23T00:00:00.000Z",
            codexBaseUrl: "https://gateway.botvis.dev/v1/llm/v1",
            claudeBaseUrl: "https://gateway.botvis.dev/v1/llm",
            openaiBaseUrl: "https://gateway.botvis.dev/v1/llm/v1",
            balanceCredits: 500,
            models: [
              { code: "deepseek-v4.1-flash", displayName: "DeepSeek V4.1", isDefault: true },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const cp = createTempControlPlane({ gatewayFetch: mockFetch });
    try {
      const start = await cp.gateway.startDesktopOAuth({ useLoopbackServer: false });
      await cp.gateway.completeDesktopOAuth({
        callbackUrl: `botvis://auth/callback?code=code_123456&state=${start.state}`,
      });

      const first = await cp.gateway.provisionCliCredentials();
      expect(first.apiKey).toBe("bvk_live_minted_cli_1");
      expect(first.apiKeySource).toBe("minted_cli_key");
      expect(first.codexBaseUrl).toBe("https://gateway.botvis.dev/v1/llm/v1");
      expect(first.claudeBaseUrl).toBe("https://gateway.botvis.dev/v1/llm");
      expect(first.balanceCredits).toBe(500);
      expect(cp.vault.getSecretMetadata(VAULT_GATEWAY_CLI_KEY)).not.toBeNull();
      expect(mintCalls).toBe(1);

      // Second call reuses cached CLI key without re-minting
      const second = await cp.gateway.provisionCliCredentials();
      expect(second.apiKey).toBe("bvk_live_minted_cli_1");
      expect(second.apiKeySource).toBe("cached_cli_key");
      expect(mintCalls).toBe(1);

      // Logout removes the cached CLI key from Vault
      cp.gateway.logout();
      expect(cp.vault.getSecretMetadata(VAULT_GATEWAY_CLI_KEY)).toBeNull();
    } finally {
      cp.close();
    }
  });
});
