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
import { resolveRuntimeBotBlueprint } from "./botPackProtection.ts";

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
      expect(pulled1.bot.protectionMode).toBe("store_protected");
      expect(pulled1.bot.instructions).toBe("");
      expect(
        resolveRuntimeBotBlueprint(cpNewUser, cpNewUser.store.getBot(pulled1.bot.id)!).instructions,
      ).toContain("v1");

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
      expect(pulled2.bot.instructions).toBe("");
      expect(
        resolveRuntimeBotBlueprint(cpNewUser, cpNewUser.store.getBot(pulled2.bot.id)!).instructions,
      ).toContain("v1.1");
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

describe("Botvis Non-Blocking Onboarding, In-App Billing Proxy & FEFO Wallet Sync", () => {
  it("tracks onboarding state, passes locale/method hints to Zero-SDK OAuth, and syncs /api/v1/account/wallet lots + nextExpiring", async () => {
    const nowMs = Date.parse("2026-12-23T08:00:00.000Z");
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);

      if (url === "https://botvis.dev/api/v1/auth/desktop/exchange") {
        return new Response(
          JSON.stringify({
            access_token: "bva_onboarding_token",
            refresh_token: "bvr_onboarding_refresh",
            expires_in: 1800,
            session_id: "sess_onboarding_1",
            user: { id: "usr_new", name: "新用户小杨", email: "new@botvis.dev", avatarUrl: null },
          }),
          { status: 200 },
        );
      }

      if (url === "https://botvis.dev/api/v1/account/wallet") {
        expect(headers.get("authorization")).toBe("Bearer bva_onboarding_token");
        return new Response(
          JSON.stringify({
            balanceCredits: 500,
            frozenCredits: 0,
            nextExpiring: {
              credits: 500,
              expiresAt: "2027-01-22T08:00:00.000Z",
            },
            lots: [
              {
                id: "lot_trial_1",
                sourceType: "free_trial",
                remainingCredits: 500,
                expiresAt: "2027-01-22T08:00:00.000Z",
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response("Not Found", { status: 404 });
    });

    const cp = createTempControlPlane({ gatewayFetch: mockFetch, now: () => new Date(nowMs) });
    try {
      // 1. Fresh user starts in "unseen" onboarding state
      expect(cp.gateway.getOnboardingState().status).toBe("unseen");

      // 2. Skipping persists "skipped" cleanly without blocking local usage
      const skipped = cp.gateway.updateOnboardingState({ status: "skipped" });
      expect(skipped.status).toBe("skipped");
      expect(skipped.skippedAt).toBeTruthy();

      // 3. User later clicks "登录领 500 积分" -> locale & Zero-SDK method encoded in authorizeUrl
      const started = await cp.gateway.startDesktopOAuth({
        useLoopbackServer: false,
        locale: "zh-CN",
        preferredMethod: "wechat",
      });
      const authUrl = new URL(started.authorizeUrl);
      expect(authUrl.searchParams.get("lang")).toBe("zh-CN");
      expect(authUrl.searchParams.get("method")).toBe("wechat");

      // 4. Completing OAuth marks onboarding completed and syncs wallet lots & nextExpiring
      const acct = await cp.gateway.completeDesktopOAuth({
        callbackUrl: `botvis://auth/callback?code=new_user_code&state=${started.state}`,
      });
      expect(acct.connected).toBe(true);
      expect(acct.wallet?.balanceCredits).toBe(500);
      expect(acct.wallet?.nextExpiring?.credits).toBe(500);
      expect(acct.wallet?.lots).toHaveLength(1);
      expect(acct.wallet?.lots?.[0]?.sourceType).toBe("free_trial");
      expect(cp.gateway.getOnboardingState().status).toBe("completed");
      expect(cp.gateway.getOnboardingState().trialBonusClaimed).toBe(true);
    } finally {
      cp.close();
    }
  });

  it("proxies billing catalog, checkout, and order polling (pending -> paid) with automatic wallet balance refresh", async () => {
    let orderPolls = 0;
    let walletBalance = 500;
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);

      if (url === "https://botvis.dev/api/v1/account/wallet") {
        expect(headers.get("authorization")).toBe("Bearer bvk_billing_user");
        return new Response(
          JSON.stringify({
            balanceCredits: walletBalance,
            frozenCredits: 20,
            nextExpiring: { credits: 500, expiresAt: "2027-01-22T00:00:00.000Z" },
            lots:
              walletBalance > 500
                ? [
                    {
                      id: "lot_paid_1",
                      sourceType: "paid",
                      remainingCredits: 52500,
                      expiresAt: "2027-12-23T00:00:00.000Z",
                    },
                    {
                      id: "lot_trial_1",
                      sourceType: "free_trial",
                      remainingCredits: 500,
                      expiresAt: "2027-01-22T00:00:00.000Z",
                    },
                  ]
                : [
                    {
                      id: "lot_trial_1",
                      sourceType: "free_trial",
                      remainingCredits: 500,
                      expiresAt: "2027-01-22T00:00:00.000Z",
                    },
                  ],
          }),
          { status: 200 },
        );
      }

      if (url === "https://botvis.dev/api/v1/billing/catalog") {
        return new Response(
          JSON.stringify({
            fixedCreditsPerCny: 100,
            freeTrial: { credits: 500, validityDays: 30, valueCny: 5 },
            packages: [
              {
                productCode: "botvis_credits_10",
                credits: 1000,
                bonusPercent: 0,
                priceCny: 10,
                priceUsd: 1.5,
                validityDays: 365,
              },
              {
                productCode: "botvis_credits_500",
                credits: 52500,
                bonusPercent: 5,
                priceCny: 500,
                priceUsd: 70,
                validityDays: 365,
                popular: true,
              },
            ],
          }),
          { status: 200 },
        );
      }

      if (url === "https://botvis.dev/api/v1/billing/checkout") {
        expect(headers.get("authorization")).toBe("Bearer bvk_billing_user");
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          productCode: string;
          currency: string;
          locale: string;
        };
        expect(body).toEqual({
          productCode: "botvis_credits_500",
          currency: "CNY",
          locale: "zh-CN",
        });
        return new Response(
          JSON.stringify({
            orderId: "ord_botvis_500_01",
            checkoutUrl: "https://botvis.dev/checkout/ord_botvis_500_01",
            creditsGranted: 52500,
            amountMinor: 50000,
            currency: "CNY",
          }),
          { status: 200 },
        );
      }

      if (url === "https://botvis.dev/api/v1/billing/orders/ord_botvis_500_01") {
        expect(headers.get("authorization")).toBe("Bearer bvk_billing_user");
        orderPolls += 1;
        if (orderPolls === 1) {
          return new Response(
            JSON.stringify({
              orderId: "ord_botvis_500_01",
              status: "pending",
              creditsGranted: 52500,
            }),
            { status: 200 },
          );
        }
        walletBalance = 53000;
        return new Response(
          JSON.stringify({
            orderId: "ord_botvis_500_01",
            status: "paid",
            creditsGranted: 52500,
            balanceCredits: 53000,
            paidAt: "2026-12-23T08:05:00.000Z",
          }),
          { status: 200 },
        );
      }

      return new Response("Not Found", { status: 404 });
    });

    const cp = createTempControlPlane({ gatewayFetch: mockFetch });
    try {
      await cp.gateway.connectPersonalApiKey("bvk_billing_user");

      const catalog = await cp.gateway.fetchBillingCatalog();
      expect(catalog.source).toBe("remote");
      expect(catalog.fixedCreditsPerCny).toBe(100);
      expect(catalog.freeTrial).toEqual({ credits: 500, validityDays: 30, valueCny: 5 });
      expect(catalog.packages.map((p) => p.productCode)).toContain("botvis_credits_500");

      const checkout = await cp.gateway.createBillingCheckout({
        productCode: "botvis_credits_500",
        currency: "CNY",
        locale: "zh-CN",
      });
      expect(checkout.orderId).toBe("ord_botvis_500_01");
      expect(checkout.creditsGranted).toBe(52500);
      expect(checkout.amountMinor).toBe(50000);

      // First poll: pending
      const poll1 = await cp.gateway.getBillingOrderStatus("ord_botvis_500_01");
      expect(poll1.status).toBe("pending");
      expect(cp.gateway.getAccountState().wallet?.balanceCredits).toBe(500);

      // Second poll: paid -> triggers automatic wallet refresh & FEFO sorting!
      const poll2 = await cp.gateway.getBillingOrderStatus("ord_botvis_500_01");
      expect(poll2.status).toBe("paid");
      expect(poll2.balanceCredits).toBe(53000);

      const refreshedAccount = cp.gateway.getAccountState();
      expect(refreshedAccount.wallet?.balanceCredits).toBe(53000);
      // FEFO: free_trial (expiring 2027-01-22) must be sorted before paid (2027-12-23)
      expect(refreshedAccount.wallet?.lots?.[0]?.id).toBe("lot_trial_1");
      expect(refreshedAccount.wallet?.lots?.[1]?.id).toBe("lot_paid_1");
    } finally {
      cp.close();
    }
  });

  it("falls back to canonical 5-tier billing catalog when remote botvis.dev is unreachable", async () => {
    const failingFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error("network offline"));
    const cp = createTempControlPlane({ gatewayFetch: failingFetch });
    try {
      const catalog = await cp.gateway.fetchBillingCatalog();
      expect(catalog.source).toBe("fallback");
      expect(catalog.fixedCreditsPerCny).toBe(100);
      expect(catalog.freeTrial).toEqual({ credits: 500, validityDays: 30, valueCny: 5 });
      expect(catalog.packages).toHaveLength(5);
      expect(catalog.packages.map((p) => p.productCode)).toEqual([
        "botvis_credits_10",
        "botvis_credits_100",
        "botvis_credits_200",
        "botvis_credits_500",
        "botvis_credits_1000",
      ]);
      expect(catalog.packages[4]?.credits).toBe(110000);
      expect(catalog.packages[4]?.bonusPercent).toBe(10);
    } finally {
      cp.close();
    }
  });

  it("supports inline WeChat QR start and poll -> auto desktop OAuth login with 500 trial credits", async () => {
    let pollStep = 0;
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);

      if (url === "https://botvis.dev/api/v1/auth/config") {
        return new Response(
          JSON.stringify({
            enabled: true,
            appId: "app_botvis_prod",
            loginUrl: "https://login.youidian.com",
          }),
          { status: 200 },
        );
      }

      if (url === "https://login.youidian.com/api/v1/login/attempts") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          appId: string;
          channel: string;
        };
        expect(body.appId).toBe("app_botvis_prod");
        expect(body.channel).toBe("WECHAT_OPEN_SCAN");
        return new Response(
          JSON.stringify({
            data: {
              attemptId: "att_wx_qr_001",
              widgetOptions: {
                appid: "wx_open_12345",
                scope: "snsapi_login",
                redirectUri: "https://login.youidian.com/api/v1/login/wechat/callback",
                state: "wx_state_xyz",
                stylelite: 1,
                fastLogin: 1,
              },
            },
          }),
          { status: 200 },
        );
      }

      if (url === "https://login.youidian.com/api/v1/login/attempts/att_wx_qr_001") {
        pollStep += 1;
        if (pollStep === 1) {
          return new Response(JSON.stringify({ data: { status: "PENDING" } }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            data: {
              status: "SUCCESS",
              result: { loginToken: "yd_login_token_wx_ok" },
            },
          }),
          { status: 200 },
        );
      }

      if (url === "https://botvis.dev/api/v1/auth/login") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { loginToken: string };
        expect(body.loginToken).toBe("yd_login_token_wx_ok");
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Set-Cookie": "botvis_session=sess_cookie_abc; Path=/; HttpOnly" },
        });
      }

      if (url === "https://botvis.dev/api/v1/auth/desktop/authorize") {
        expect(headers.get("cookie")).toContain("botvis_session=sess_cookie_abc");
        const body = JSON.parse(String(init?.body ?? "{}")) as { state: string };
        return new Response(
          JSON.stringify({
            ok: true,
            redirectUrl: `botvis://auth/callback?code=wx_desktop_code_99&state=${body.state}`,
          }),
          { status: 200 },
        );
      }

      if (url === "https://botvis.dev/api/v1/auth/desktop/exchange") {
        return new Response(
          JSON.stringify({
            access_token: "bva_wx_token",
            refresh_token: "bvr_wx_refresh",
            expires_in: 1800,
            session_id: "sess_wx_1",
            user: { id: "usr_wx_1", name: "微信商家小李", email: null, avatarUrl: null },
          }),
          { status: 200 },
        );
      }

      if (url === "https://botvis.dev/api/v1/account/wallet") {
        return new Response(
          JSON.stringify({
            balanceCredits: 500,
            frozenCredits: 0,
            nextExpiring: { credits: 500, expiresAt: "2027-01-22T00:00:00.000Z" },
            lots: [
              {
                id: "lot_wx_trial",
                sourceType: "free_trial",
                remainingCredits: 500,
                expiresAt: "2027-01-22T00:00:00.000Z",
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response("Not Found", { status: 404 });
    });

    const cp = createTempControlPlane({ gatewayFetch: mockFetch });
    try {
      const started = await cp.gateway.startWechatQrLogin({
        locale: "zh-CN",
        colorScheme: "light",
      });
      expect(started.attemptId).toBe("att_wx_qr_001");
      const qrUrl = new URL(started.qrIframeUrl);
      expect(qrUrl.origin).toBe("https://open.weixin.qq.com");
      expect(qrUrl.pathname).toBe("/connect/qrconnect");
      expect(qrUrl.searchParams.get("appid")).toBe("wx_open_12345");
      expect(qrUrl.searchParams.get("stylelite")).toBe("1");

      const poll1 = await cp.gateway.pollWechatQrLogin("att_wx_qr_001");
      expect(poll1.status).toBe("pending");

      const poll2 = await cp.gateway.pollWechatQrLogin("att_wx_qr_001");
      expect(poll2.status).toBe("success");
      expect(poll2.account?.connected).toBe(true);
      expect(poll2.account?.user?.name).toBe("微信商家小李");
      expect(poll2.account?.wallet?.balanceCredits).toBe(500);
      expect(cp.gateway.getOnboardingState().status).toBe("completed");

      // Late duplicate poll still observes settled success instead of falsely reporting expired
      const poll3 = await cp.gateway.pollWechatQrLogin("att_wx_qr_001");
      expect(poll3.status).toBe("success");
      expect(poll3.account?.connected).toBe(true);
    } finally {
      cp.close();
    }
  });

  it("deduplicates concurrent WeChat QR poll/complete requests so slow exchanges never falsely report expired", async () => {
    let loginCalls = 0;
    let releaseLogin!: () => void;
    const loginStarted = new Promise<void>((resolve) => {
      // resolved when first /api/v1/auth/login starts
      releaseLogin = resolve;
    });
    let resumeLogin!: () => void;
    const loginGate = new Promise<void>((resolve) => {
      resumeLogin = resolve;
    });

    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input);

      if (url === "https://botvis.dev/api/v1/auth/config") {
        return new Response(
          JSON.stringify({
            enabled: true,
            appId: "app_botvis_prod",
            loginUrl: "https://pay.imgto.link",
          }),
          { status: 200 },
        );
      }

      if (url === "https://pay.imgto.link/api/v1/login/attempts") {
        return new Response(
          JSON.stringify({
            data: {
              attemptId: "att_wx_race_001",
              authUrl:
                "https://open.weixin.qq.com/connect/qrconnect?appid=wx_open_99&redirect_uri=https%3A%2F%2Fpassport.yinziai.com%2Fcallback&scope=snsapi_login&state=st_race",
            },
          }),
          { status: 200 },
        );
      }

      if (url === "https://pay.imgto.link/api/v1/login/attempts/att_wx_race_001") {
        return new Response(
          JSON.stringify({
            data: { status: "SUCCESS", result: { loginToken: "yd_tok_race" } },
          }),
          { status: 200 },
        );
      }

      if (url === "https://botvis.dev/api/v1/auth/login") {
        loginCalls += 1;
        releaseLogin();
        await loginGate;
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Set-Cookie": "botvis_admin_session=sess_race; Path=/; HttpOnly" },
        });
      }

      if (url === "https://botvis.dev/api/v1/auth/desktop/authorize") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { state: string };
        return new Response(
          JSON.stringify({
            ok: true,
            redirectUrl: `botvis://auth/callback?code=race_code_1&state=${body.state}`,
          }),
          { status: 200 },
        );
      }

      if (url === "https://botvis.dev/api/v1/auth/desktop/exchange") {
        return new Response(
          JSON.stringify({
            access_token: "bva_race_tok",
            refresh_token: "bvr_race_ref",
            expires_in: 1800,
            session_id: "sess_race_1",
            user: { id: "usr_race_1", name: "扫码测试用户", email: null, avatarUrl: null },
          }),
          { status: 200 },
        );
      }

      if (url === "https://botvis.dev/api/v1/account/wallet") {
        return new Response(JSON.stringify({ balanceCredits: 500, frozenCredits: 0 }), {
          status: 200,
        });
      }

      return new Response("Not Found", { status: 404 });
    });

    const cp = createTempControlPlane({ gatewayFetch: mockFetch });
    try {
      const started = await cp.gateway.startWechatQrLogin({
        locale: "zh-CN",
        colorScheme: "light",
      });
      expect(started.allowedOrigins).toEqual(
        expect.arrayContaining(["https://pay.imgto.link", "https://passport.yinziai.com"]),
      );

      // Start first poll (enters /api/v1/auth/login and pauses at loginGate)
      const firstPoll = cp.gateway.pollWechatQrLogin("att_wx_race_001");
      await loginStarted;

      // Fire overlapping poll AND direct postMessage complete while first exchange is still in flight
      const overlappingPoll = cp.gateway.pollWechatQrLogin("att_wx_race_001");
      const overlappingComplete = cp.gateway.completeWechatQrLogin({
        attemptId: "att_wx_race_001",
        loginToken: "yd_tok_race",
      });

      resumeLogin();
      const [res1, res2, res3] = await Promise.all([
        firstPoll,
        overlappingPoll,
        overlappingComplete,
      ]);

      expect(loginCalls).toBe(1);
      expect(res1.status).toBe("success");
      expect(res2.status).toBe("success");
      expect(res3.status).toBe("success");
      expect(res1.account?.connected).toBe(true);
      expect(res2.account?.user?.name).toBe("扫码测试用户");
      expect(res3.account?.user?.name).toBe("扫码测试用户");
    } finally {
      cp.close();
    }
  });

  it("enforces 5-account per-device cap with opaque busy error and sends desktop attestation headers", async () => {
    const seenHeaders: Array<{ url: string; headers: Headers }> = [];
    let currentUserId = "usr_1";

    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      seenHeaders.push({ url, headers });

      if (url === "https://botvis.dev/api/v1/auth/desktop/exchange") {
        if (currentUserId === "usr_backend_rate_limited") {
          return new Response(
            JSON.stringify({
              code: "DEVICE_TRIAL_LIMIT_EXCEEDED",
              error: "Device exceeded 5 distinct accounts",
            }),
            { status: 429 },
          );
        }
        return new Response(
          JSON.stringify({
            access_token: `bva_${currentUserId}`,
            refresh_token: `bvr_${currentUserId}`,
            expires_in: 1800,
            session_id: `sess_${currentUserId}`,
            user: { id: currentUserId, name: `User ${currentUserId}`, email: null },
          }),
          { status: 200 },
        );
      }

      if (url === "https://botvis.dev/api/v1/account/wallet") {
        // Real botvis.dev nested `{ wallet: {...}, nextExpiring, lots }` payload shape
        return new Response(
          JSON.stringify({
            wallet: {
              balanceCredits: 500,
              frozenCredits: 10,
              spentTodayCredits: 20,
              updatedAt: "2026-12-23T09:00:00.000Z",
            },
            nextExpiring: { credits: 500, expiresAt: "2027-01-22T00:00:00.000Z" },
            lots: [
              {
                id: `lot_${currentUserId}`,
                sourceType: "free_trial",
                remainingCredits: 500,
                expiresAt: "2027-01-22T00:00:00.000Z",
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response("Not Found", { status: 404 });
    });

    const cp = createTempControlPlane({ gatewayFetch: mockFetch });
    try {
      const loginAs = async (uid: string) => {
        currentUserId = uid;
        const started = await cp.gateway.startDesktopOAuth({
          redirectUri: "botvis://auth/callback",
          useLoopbackServer: false,
        });
        return cp.gateway.completeDesktopOAuth({
          callbackUrl: `botvis://auth/callback?code=code_${uid}&state=${started.state}`,
        });
      };

      // Accounts 1..5 on same device all succeed and parse nested wallet shape properly
      for (let i = 1; i <= 5; i += 1) {
        const acct = await loginAs(`usr_${i}`);
        expect(acct.connected).toBe(true);
        expect(acct.wallet?.balanceCredits).toBe(500);
        expect(acct.wallet?.frozenCredits).toBe(10);
        cp.gateway.logout();
      }

      // Re-login of an already-seen account (#1) is still allowed
      const relogin = await loginAs("usr_1");
      expect(relogin.connected).toBe(true);
      cp.gateway.logout();

      // 6th distinct account on same device MUST be blocked with opaque "系统繁忙，请稍后再试"
      await expect(loginAs("usr_6")).rejects.toMatchObject({
        code: "SYSTEM_BUSY",
        message: "系统繁忙，请稍后再试",
        status: 503,
      });
      // Tokens must NOT be saved when blocked
      expect(cp.gateway.getAccountState().connected).toBe(false);

      // Backend 429 / DEVICE_TRIAL_LIMIT_EXCEEDED MUST also be masked as opaque "系统繁忙，请稍后再试"
      await expect(loginAs("usr_backend_rate_limited")).rejects.toMatchObject({
        code: "SYSTEM_BUSY",
        message: "系统繁忙，请稍后再试",
        status: 503,
      });

      // Verify attestation headers were attached to /api/v1/auth/desktop/exchange
      const exchangeCalls = seenHeaders.filter(
        (entry) => entry.url === "https://botvis.dev/api/v1/auth/desktop/exchange",
      );
      expect(exchangeCalls.length).toBeGreaterThanOrEqual(6);
      const firstHeaders = exchangeCalls[0]!.headers;
      expect(firstHeaders.get("x-botvis-client")).toBe("botvis-desktop");
      expect(firstHeaders.get("x-botvis-device-id")).toMatch(/^[a-f0-9]{32}$/);
      expect(firstHeaders.get("x-botvis-timestamp")).toMatch(/^\d+$/);
      expect(firstHeaders.get("x-botvis-nonce")).toMatch(/^[a-f0-9]{32}$/);
      expect(firstHeaders.get("x-botvis-signature")).toMatch(/^[a-f0-9]{64}$/);
    } finally {
      cp.close();
    }
  });

  it("supports long-lived Sub2API sk-* OAuth tokens, unified non-expiring balance, domestic gateway URL, and web-first Bot Store routing", async () => {
    const seenUrls: string[] = [];
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      seenUrls.push(url);

      if (url === "https://botvis.dev/api/v1/auth/desktop/exchange") {
        return new Response(
          JSON.stringify({
            token_type: "Bearer",
            access_token: "sk-botvis-sub2api-longlived-001",
            api_key: "sk-botvis-sub2api-longlived-001",
            refresh_token: "bvr_sub2api_refresh_001",
            expires_in: 365 * 24 * 60 * 60,
            session_id: "sess_sub2api_001",
            user: { id: "usr_sub2api", name: "Sub2API User", email: "sub2api@botvis.dev" },
          }),
          { status: 200 },
        );
      }

      if (url === "https://botvis.dev/api/v1/account/wallet") {
        return new Response(
          JSON.stringify({
            unifiedBalance: true,
            wallet: {
              balanceCredits: 53000,
              frozenCredits: 0,
              spentTodayCredits: 120,
              updatedAt: "2026-12-23T11:00:00.000Z",
            },
            nextExpiring: null,
            lots: [],
          }),
          { status: 200 },
        );
      }

      if (url === "https://botvis.dev/v1/bot-store/bots") {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "bs_web_1",
                slug: "web-hosted-bot",
                name: "Web Hosted Bot",
                category: "general",
                kind: "single",
                description: "Served from botvis.dev",
                latestVersion: "1.0.0",
                status: "published",
              },
            ],
            total: 1,
          }),
          { status: 200 },
        );
      }

      return new Response("Not Found", { status: 404 });
    });

    const cp = createTempControlPlane({
      gatewayFetch: mockFetch,
      gatewayUrl: "https://cn-gateway.botvis.dev",
    });
    try {
      const started = await cp.gateway.startDesktopOAuth({
        redirectUri: "botvis://auth/callback",
        useLoopbackServer: false,
      });
      const acct = await cp.gateway.completeDesktopOAuth({
        callbackUrl: `botvis://auth/callback?code=code_sub2api&state=${started.state}`,
      });

      expect(acct.connected).toBe(true);
      expect(acct.gatewayUrl).toBe("https://cn-gateway.botvis.dev");
      expect(acct.wallet?.balanceCredits).toBe(53000);
      expect(acct.wallet?.lots).toEqual([]);
      expect(acct.wallet?.nextExpiring).toBeNull();

      // Long-lived sk-* key is returned directly to official Codex setup without triggering refresh
      const llmToken = await cp.gateway.resolveOfficialLlmToken();
      expect(llmToken).toBe("sk-botvis-sub2api-longlived-001");
      expect(seenUrls.some((u) => u.includes("/api/v1/auth/desktop/refresh"))).toBe(false);

      // Bot Store list hits botvis.dev (webUrl) directly instead of the Sub2API gateway
      const storeList = await cp.gateway.listCloudBotStoreListings();
      expect(storeList.remoteError).toBeNull();
      expect(storeList.items.map((i) => i.slug)).toEqual(["web-hosted-bot"]);
      expect(seenUrls).toContain("https://botvis.dev/v1/bot-store/bots");
      expect(seenUrls.some((u) => u.startsWith("https://cn-gateway.botvis.dev/v1/bot-store"))).toBe(
        false,
      );
    } finally {
      cp.close();
    }
  });
});
