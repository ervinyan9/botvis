import { describe, expect, it } from "vite-plus/test";
import {
  DEFAULT_CODEX_OAUTH_CLIENT_ID,
  decodeJwtPayloadSafe,
  parseCodexAccountImportSources,
  parseCodexAccountJsonText,
  safeCodexSlug,
} from "./codexAccountImport.ts";

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.signature`;
}

const NOW_MS = Date.UTC(2026, 11, 14, 0, 0, 0);
const FUTURE_EXP_SEC = Math.floor((NOW_MS + 3_600_000) / 1000);
const PAST_EXP_SEC = Math.floor((NOW_MS - 3_600_000) / 1000);

describe("codexAccountImport", () => {
  it("parses GetToken export format with multiple accounts", () => {
    const idTokenA = makeJwt({
      email: "alice@example.com",
      "https://api.openai.com/auth": {
        chatgpt_account_id: "acct-alice",
        chatgpt_plan_type: "team",
      },
    });
    const accessTokenA = makeJwt({
      exp: FUTURE_EXP_SEC,
      client_id: DEFAULT_CODEX_OAUTH_CLIENT_ID,
    });
    const accessTokenB = makeJwt({
      exp: FUTURE_EXP_SEC,
      "https://api.openai.com/auth": {
        chatgpt_account_id: "acct-bob",
        chatgpt_plan_type: "plus",
      },
      "https://api.openai.com/profile": {
        email: "bob@example.com",
      },
    });

    const payload = JSON.stringify({
      exported_at: "2026-12-14T00:52:01Z",
      proxies: [],
      accounts: [
        {
          name: "alice@example.com",
          platform: "openai",
          type: "oauth",
          credentials: {
            access_token: accessTokenA,
            refresh_token: "rt-alice",
            id_token: idTokenA,
            chatgpt_account_id: "acct-alice",
            client_id: DEFAULT_CODEX_OAUTH_CLIENT_ID,
            email: "alice@example.com",
            plan_type: "team",
          },
        },
        {
          platform: "openai",
          credentials: {
            access_token: accessTokenB,
            refresh_token: "rt-bob",
          },
        },
      ],
    });

    const items = parseCodexAccountJsonText(payload, {
      sourceName: "gettoken-batch.json",
      nowMs: NOW_MS,
    });

    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      ok: true,
      account: {
        sourceName: "gettoken-batch.json",
        email: "alice@example.com",
        accountId: "acct-alice",
        planType: "team",
        accessToken: accessTokenA,
        refreshToken: "rt-alice",
        idToken: idTokenA,
        clientId: DEFAULT_CODEX_OAUTH_CLIENT_ID,
        lastRefresh: "2026-12-14T00:52:01Z",
        expiresAtMs: FUTURE_EXP_SEC * 1000,
        accessTokenExpired: false,
      },
    });
    expect(items[1]).toEqual({
      ok: true,
      account: {
        sourceName: "gettoken-batch.json",
        email: "bob@example.com",
        accountId: "acct-bob",
        planType: "plus",
        accessToken: accessTokenB,
        refreshToken: "rt-bob",
        lastRefresh: "2026-12-14T00:52:01Z",
        expiresAtMs: FUTURE_EXP_SEC * 1000,
        accessTokenExpired: false,
      },
    });
  });

  it("parses standard Codex CLI auth.json and fills email/account_id from JWT", () => {
    const idToken = makeJwt({
      email: "cli-user@example.com",
      iss: "https://auth.openai.com",
      "https://api.openai.com/auth": {
        chatgpt_account_id: "acct-cli-1",
        chatgpt_plan_type: "pro",
      },
    });
    const accessToken = makeJwt({ exp: FUTURE_EXP_SEC });

    const authJson = JSON.stringify({
      auth_mode: "chatgpt",
      OPENAI_API_KEY: null,
      tokens: {
        id_token: idToken,
        access_token: accessToken,
        refresh_token: "rt-cli",
        oauth_provenance: {
          issuer: "https://auth.openai.com",
          client_id: "app_custom_client",
        },
      },
      last_refresh: "2026-12-13T02:57:03.374059Z",
    });

    const items = parseCodexAccountJsonText(authJson, {
      sourceName: "auth.json",
      nowMs: NOW_MS,
    });

    expect(items).toEqual([
      {
        ok: true,
        account: {
          sourceName: "auth.json",
          email: "cli-user@example.com",
          accountId: "acct-cli-1",
          planType: "pro",
          accessToken,
          refreshToken: "rt-cli",
          idToken,
          clientId: "app_custom_client",
          issuer: "https://auth.openai.com",
          lastRefresh: "2026-12-13T02:57:03.374059Z",
          expiresAtMs: FUTURE_EXP_SEC * 1000,
          accessTokenExpired: false,
        },
      },
    ]);
  });

  it("handles top-level arrays and isolates invalid/expired entries across multiple files", () => {
    const validToken = makeJwt({
      exp: FUTURE_EXP_SEC,
      "https://api.openai.com/profile": { email: "good@example.com" },
    });
    const expiredToken = makeJwt({
      exp: PAST_EXP_SEC,
      "https://api.openai.com/profile": { email: "expired@example.com" },
    });
    const expiredRefreshableToken = makeJwt({
      exp: PAST_EXP_SEC,
      "https://api.openai.com/profile": { email: "refreshable@example.com" },
    });

    const items = parseCodexAccountImportSources(
      [
        {
          name: "mixed-array.json",
          content: JSON.stringify([
            { tokens: { access_token: validToken } },
            { tokens: { access_token: expiredToken } },
            { tokens: { access_token: expiredRefreshableToken, refresh_token: "rt-ok" } },
            { credentials: { email: "missing-token@example.com" } },
            { platform: "anthropic", credentials: { access_token: validToken } },
          ]),
        },
        {
          name: "broken.json",
          content: "{not valid json",
        },
      ],
      { nowMs: NOW_MS },
    );

    expect(items).toHaveLength(6);
    expect(items[0]?.ok).toBe(true);
    expect(items[1]).toMatchObject({
      ok: false,
      code: "expired_without_refresh_token",
      email: "expired@example.com",
      sourceName: "mixed-array.json",
    });
    expect(items[2]).toMatchObject({
      ok: true,
      account: {
        email: "refreshable@example.com",
        refreshToken: "rt-ok",
        accessTokenExpired: true,
      },
    });
    expect(items[3]).toMatchObject({
      ok: false,
      code: "missing_access_token",
      email: "missing-token@example.com",
    });
    expect(items[4]).toMatchObject({
      ok: false,
      code: "unsupported_platform",
    });
    expect(items[5]).toMatchObject({
      ok: false,
      code: "invalid_json",
      sourceName: "broken.json",
    });
  });

  it("safely ignores malformed JWT strings and derives safe slugs", () => {
    expect(decodeJwtPayloadSafe("not-a-jwt")).toBeUndefined();
    expect(decodeJwtPayloadSafe("a.!!!.c")).toBeUndefined();
    expect(safeCodexSlug({ email: "buff.fencers-8y+split@icloud.com" })).toBe(
      "buff-fencers-8y-split-icloud",
    );
    expect(safeCodexSlug({ accountId: "5c489fcc-253e-47e1-80f0-e5c4c29cd2c5" })).toBe(
      "5c489fcc-253e-47",
    );
    expect(safeCodexSlug({})).toBe("account");
  });
});
