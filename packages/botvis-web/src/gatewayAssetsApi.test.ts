import { describe, expect, it, vi } from "vite-plus/test";
import { BOTVIS_HTTP_ROUTES } from "@botvis/contracts";
import { createBotvisApiClient } from "./api.ts";

describe("BotvisApiClient gateway, GetToken, and Asset Hub methods", () => {
  it("calls gateway account, BYOK config, GetToken configure, and Asset Hub endpoints cleanly", async () => {
    const calls: Array<{ url: string; method: string; body?: string | undefined }> = [];
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : undefined;
      calls.push({ url, method, body });

      if (url.endsWith(BOTVIS_HTTP_ROUTES.accountState)) {
        return new Response(
          JSON.stringify({
            account: {
              connected: true,
              authType: "desktop_oauth",
              webUrl: "https://botvis.dev",
              gatewayUrl: "https://gateway.botvis.dev",
              sessionId: "sess_1",
              expiresAt: null,
              user: { id: "u1", name: "YangKui", email: null, avatarUrl: null },
              wallet: {
                balanceCredits: 1500,
                frozenCredits: 0,
                lifetimeRecharged: 1500,
                lifetimeSpent: 0,
                dailyLimitCredits: 5000,
                sessionDailyCreditLimit: null,
                spentTodayCredits: 0,
                sessionSpentTodayCredits: 0,
                updatedAt: "2026-12-22T00:00:00Z",
              },
              lastSyncedAt: "2026-12-22T00:00:00Z",
              lastError: null,
              rechargeUrl: "https://botvis.dev/credits",
              sessionsManageUrl: "https://botvis.dev/account",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith(BOTVIS_HTTP_ROUTES.capabilitiesConfig) && method === "PUT") {
        return new Response(
          JSON.stringify({
            config: {
              gatewayUrl: "https://gateway.botvis.dev",
              webUrl: "https://botvis.dev",
              slots: {},
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith(BOTVIS_HTTP_ROUTES.getTokenTest)) {
        return new Response(
          JSON.stringify({
            result: {
              ok: true,
              baseUrl: "https://api.clawto.link",
              latencyMs: 42,
              codexReachable: true,
              claudeReachable: true,
              modelsCount: 5,
              sampleModels: ["gpt-5.6-sol"],
              error: null,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes(BOTVIS_HTTP_ROUTES.assets) && method === "GET") {
        return new Response(
          JSON.stringify({
            assets: [
              {
                id: "asset_1",
                title: "商品主图",
                kind: "image",
                status: "starred",
                mimeType: "image/png",
                botId: "bot-default",
                conversationId: "conv-default",
                messageId: "msg-1",
                runId: null,
                parentAssetId: null,
                capabilityCode: "image.generate",
                modelCode: "nano-banana-pro",
                sourceUrl: "https://cdn.botvis.dev/a.png",
                localPath: null,
                relativePath: null,
                byteSize: 0,
                sha256: null,
                previewText: null,
                contentText: null,
                tags: ["ecommerce"],
                metadata: {},
                feishuSync: { status: "idle" },
                createdAt: "2026-12-22T00:00:00Z",
                updatedAt: "2026-12-22T00:00:00Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith("/relay") && method === "POST") {
        return new Response(
          JSON.stringify({
            asset: { id: "asset_1" },
            targetBotId: "bot-video",
            conversation: { id: "conv-relay-1", botId: "bot-video", title: "接力资产" },
            message: { id: "msg-relay-1" },
            threadId: "botvis:conv:conv-relay-1",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const api = createBotvisApiClient({ baseUrl: "http://127.0.0.1:3773", fetchImpl: mockFetch });

    const account = await api.getAccountState();
    expect(account.connected).toBe(true);
    expect(account.wallet?.balanceCredits).toBe(1500);

    await api.updateCapabilitySlotConfig({
      capability: "image.generate",
      mode: "byok",
      byok: { baseUrl: "https://byok.example.com", model: "flux-pro", apiKey: "sk-test" },
    });

    const gtTest = await api.testGetTokenConnectivity({ apiKey: "sk-gt", routePreset: "cn" });
    expect(gtTest.ok).toBe(true);
    expect(gtTest.codexReachable).toBe(true);

    const assets = await api.listAssets({ botId: "bot-default", kind: "image", status: "starred" });
    expect(assets).toHaveLength(1);
    expect(assets[0]!.id).toBe("asset_1");
    expect(api.assetContentUrl("asset_1", true)).toBe(
      `http://127.0.0.1:3773${BOTVIS_HTTP_ROUTES.assets}/asset_1/content?download=1`,
    );

    const relay = await api.relayAssetToBot("asset_1", {
      targetBotId: "bot-video",
      prompt: "制作 5 秒带货视频",
    });
    expect(relay.targetBotId).toBe("bot-video");
    expect(relay.threadId).toBe("botvis:conv:conv-relay-1");

    expect(calls.length).toBeGreaterThanOrEqual(5);
  });
});
