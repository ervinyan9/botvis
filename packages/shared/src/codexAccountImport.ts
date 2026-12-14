export type CodexAccountImportParseErrorCode =
  | "invalid_json"
  | "unsupported_format"
  | "unsupported_platform"
  | "missing_access_token"
  | "expired_without_refresh_token";

export interface ParsedCodexAccountCredentials {
  readonly sourceName?: string;
  readonly email?: string;
  readonly accountId?: string;
  readonly planType?: string;
  readonly accessToken: string;
  readonly refreshToken?: string;
  readonly idToken?: string;
  readonly clientId?: string;
  readonly issuer?: string;
  readonly lastRefresh?: string;
  readonly expiresAtMs?: number;
  readonly accessTokenExpired: boolean;
}

export type ParsedCodexAccountItem =
  | {
      readonly ok: true;
      readonly account: ParsedCodexAccountCredentials;
    }
  | {
      readonly ok: false;
      readonly code: CodexAccountImportParseErrorCode;
      readonly message: string;
      readonly sourceName?: string;
      readonly email?: string;
      readonly accountId?: string;
    };

export interface CodexAccountImportRawSource {
  readonly name?: string;
  readonly content: string;
}

export const DEFAULT_CODEX_OAUTH_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
export const DEFAULT_CODEX_OAUTH_ISSUER = "https://auth.openai.com";

const OPENAI_AUTH_CLAIM = "https://api.openai.com/auth";
const OPENAI_PROFILE_CLAIM = "https://api.openai.com/profile";
const ALLOWED_CODEX_PLATFORMS = new Set(["openai", "codex", "chatgpt"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeEmail(value: unknown): string | undefined {
  const text = nonEmptyString(value);
  if (!text || !text.includes("@")) return undefined;
  return text;
}

function parseTimestampMs(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    // Distinguish Unix seconds (~1e9..1e11) from Unix milliseconds (>= 1e12).
    return value < 1_000_000_000_000 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric) && numeric > 0) {
        return numeric < 1_000_000_000_000 ? Math.round(numeric * 1000) : Math.round(numeric);
      }
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function decodeBase64UrlToUtf8(segment: string): string | undefined {
  const normalized = segment.replaceAll("-", "+").replaceAll("_", "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLen);
  try {
    if (typeof atob === "function") {
      const binary = atob(padded);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function decodeJwtPayloadSafe(
  token: string | undefined,
): Record<string, unknown> | undefined {
  const value = nonEmptyString(token);
  if (!value) return undefined;
  const parts = value.split(".");
  if (parts.length < 2 || !parts[1]) return undefined;
  const decoded = decodeBase64UrlToUtf8(parts[1]);
  if (!decoded) return undefined;
  try {
    const parsed: unknown = JSON.parse(decoded);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

interface ExtractedJwtMetadata {
  readonly email?: string;
  readonly accountId?: string;
  readonly planType?: string;
  readonly clientId?: string;
  readonly issuer?: string;
  readonly expiresAtMs?: number;
}

function extractMetadataFromJwt(token: string | undefined): ExtractedJwtMetadata {
  const payload = decodeJwtPayloadSafe(token);
  if (!payload) return {};

  const authClaims = isRecord(payload[OPENAI_AUTH_CLAIM]) ? payload[OPENAI_AUTH_CLAIM] : undefined;
  const profileClaims = isRecord(payload[OPENAI_PROFILE_CLAIM])
    ? payload[OPENAI_PROFILE_CLAIM]
    : undefined;

  const email = normalizeEmail(payload.email) ?? normalizeEmail(profileClaims?.email);
  const accountId =
    nonEmptyString(authClaims?.chatgpt_account_id) ??
    nonEmptyString(payload.chatgpt_account_id) ??
    nonEmptyString(payload.account_id);
  const planType =
    nonEmptyString(authClaims?.chatgpt_plan_type) ??
    nonEmptyString(payload.chatgpt_plan_type) ??
    nonEmptyString(payload.plan_type);
  const clientId = nonEmptyString(payload.client_id);
  const issuer = nonEmptyString(payload.iss);
  const expiresAtMs = parseTimestampMs(payload.exp);

  return {
    ...(email ? { email } : {}),
    ...(accountId ? { accountId } : {}),
    ...(planType ? { planType } : {}),
    ...(clientId ? { clientId } : {}),
    ...(issuer ? { issuer } : {}),
    ...(expiresAtMs !== undefined ? { expiresAtMs } : {}),
  };
}

export interface NormalizeCodexCredentialInput {
  readonly sourceName?: string;
  readonly platform?: string;
  readonly name?: string;
  readonly email?: string;
  readonly accountId?: string;
  readonly planType?: string;
  readonly accessToken?: string;
  readonly refreshToken?: string;
  readonly idToken?: string;
  readonly clientId?: string;
  readonly issuer?: string;
  readonly lastRefresh?: string;
  readonly expiresAt?: number | string;
}

export function validateAndNormalizeCodexAccount(
  raw: NormalizeCodexCredentialInput,
  nowMs: number,
): ParsedCodexAccountItem {
  const sourceName = nonEmptyString(raw.sourceName);
  const platform = nonEmptyString(raw.platform)?.toLowerCase();

  const idToken = nonEmptyString(raw.idToken);
  const accessToken = nonEmptyString(raw.accessToken);
  const refreshToken = nonEmptyString(raw.refreshToken);

  const idJwt = extractMetadataFromJwt(idToken);
  const accessJwt = extractMetadataFromJwt(accessToken);

  const email =
    normalizeEmail(raw.email) ?? idJwt.email ?? accessJwt.email ?? normalizeEmail(raw.name);
  const accountId = nonEmptyString(raw.accountId) ?? idJwt.accountId ?? accessJwt.accountId;
  const planType = nonEmptyString(raw.planType) ?? idJwt.planType ?? accessJwt.planType;
  const clientId = nonEmptyString(raw.clientId) ?? accessJwt.clientId ?? idJwt.clientId;
  const issuer = nonEmptyString(raw.issuer) ?? idJwt.issuer ?? accessJwt.issuer;
  const lastRefresh = nonEmptyString(raw.lastRefresh);
  const expiresAtMs = parseTimestampMs(raw.expiresAt) ?? accessJwt.expiresAtMs;

  if (platform && !ALLOWED_CODEX_PLATFORMS.has(platform)) {
    return {
      ok: false,
      code: "unsupported_platform",
      message: `Unsupported platform "${platform}" (expected OpenAI / Codex).`,
      ...(sourceName ? { sourceName } : {}),
      ...(email ? { email } : {}),
      ...(accountId ? { accountId } : {}),
    };
  }

  if (!accessToken) {
    return {
      ok: false,
      code: "missing_access_token",
      message: "Missing access_token.",
      ...(sourceName ? { sourceName } : {}),
      ...(email ? { email } : {}),
      ...(accountId ? { accountId } : {}),
    };
  }

  const accessTokenExpired = expiresAtMs !== undefined && expiresAtMs <= nowMs;
  if (accessTokenExpired && !refreshToken) {
    return {
      ok: false,
      code: "expired_without_refresh_token",
      message: "Access token is expired and no refresh_token is provided.",
      ...(sourceName ? { sourceName } : {}),
      ...(email ? { email } : {}),
      ...(accountId ? { accountId } : {}),
    };
  }

  return {
    ok: true,
    account: {
      ...(sourceName ? { sourceName } : {}),
      ...(email ? { email } : {}),
      ...(accountId ? { accountId } : {}),
      ...(planType ? { planType } : {}),
      accessToken,
      ...(refreshToken ? { refreshToken } : {}),
      ...(idToken ? { idToken } : {}),
      ...(clientId ? { clientId } : {}),
      ...(issuer ? { issuer } : {}),
      ...(lastRefresh ? { lastRefresh } : {}),
      ...(expiresAtMs !== undefined ? { expiresAtMs } : {}),
      accessTokenExpired,
    },
  };
}

function parseCodexAccountObject(
  value: Record<string, unknown>,
  options: {
    readonly sourceName?: string;
    readonly exportedAt?: string;
    readonly nowMs: number;
  },
): ReadonlyArray<ParsedCodexAccountItem> {
  const sourceName = options.sourceName;

  // 1. GetToken export envelope: { exported_at?, accounts: [...] }
  if (Array.isArray(value.accounts)) {
    const envelopeExportedAt = nonEmptyString(value.exported_at) ?? options.exportedAt;
    if (value.accounts.length === 0) {
      return [
        {
          ok: false,
          code: "unsupported_format",
          message: "The accounts array is empty.",
          ...(sourceName ? { sourceName } : {}),
        },
      ];
    }
    const items: ParsedCodexAccountItem[] = [];
    for (const entry of value.accounts) {
      items.push(
        ...parseCodexAccountJsonValue(entry, {
          ...(sourceName ? { sourceName } : {}),
          ...(envelopeExportedAt ? { exportedAt: envelopeExportedAt } : {}),
          nowMs: options.nowMs,
        }),
      );
    }
    return items;
  }

  // 2. GetToken account entry: { name?, platform?, type?, credentials: { ... }, extra?: { email? } }
  if (isRecord(value.credentials)) {
    const creds = value.credentials;
    const extra = isRecord(value.extra) ? value.extra : undefined;
    const provenance = isRecord(creds.oauth_provenance) ? creds.oauth_provenance : undefined;
    const platform = nonEmptyString(value.platform);
    const name = nonEmptyString(value.name);
    const email = nonEmptyString(creds.email) ?? nonEmptyString(extra?.email);
    const accountId = nonEmptyString(creds.chatgpt_account_id) ?? nonEmptyString(creds.account_id);
    const planType = nonEmptyString(creds.plan_type) ?? nonEmptyString(creds.chatgpt_plan_type);
    const accessToken = nonEmptyString(creds.access_token);
    const refreshToken = nonEmptyString(creds.refresh_token);
    const idToken = nonEmptyString(creds.id_token);
    const clientId = nonEmptyString(creds.client_id) ?? nonEmptyString(provenance?.client_id);
    const issuer = nonEmptyString(creds.issuer) ?? nonEmptyString(provenance?.issuer);
    const lastRefresh =
      nonEmptyString(creds.last_refresh) ??
      nonEmptyString(value.last_refresh) ??
      options.exportedAt;
    const expiresAt =
      typeof creds.expires_at === "number" || typeof creds.expires_at === "string"
        ? creds.expires_at
        : undefined;

    return [
      validateAndNormalizeCodexAccount(
        {
          ...(sourceName ? { sourceName } : {}),
          ...(platform ? { platform } : {}),
          ...(name ? { name } : {}),
          ...(email ? { email } : {}),
          ...(accountId ? { accountId } : {}),
          ...(planType ? { planType } : {}),
          ...(accessToken ? { accessToken } : {}),
          ...(refreshToken ? { refreshToken } : {}),
          ...(idToken ? { idToken } : {}),
          ...(clientId ? { clientId } : {}),
          ...(issuer ? { issuer } : {}),
          ...(lastRefresh ? { lastRefresh } : {}),
          ...(expiresAt !== undefined ? { expiresAt } : {}),
        },
        options.nowMs,
      ),
    ];
  }

  // 3. Standard Codex CLI auth.json: { auth_mode?, tokens: { access_token, ... }, last_refresh? }
  if (isRecord(value.tokens)) {
    const tokens = value.tokens;
    const provenance = isRecord(tokens.oauth_provenance) ? tokens.oauth_provenance : undefined;
    const email = nonEmptyString(tokens.email) ?? nonEmptyString(value.email);
    const accountId =
      nonEmptyString(tokens.account_id) ?? nonEmptyString(tokens.chatgpt_account_id);
    const planType = nonEmptyString(tokens.plan_type) ?? nonEmptyString(tokens.chatgpt_plan_type);
    const accessToken = nonEmptyString(tokens.access_token);
    const refreshToken = nonEmptyString(tokens.refresh_token);
    const idToken = nonEmptyString(tokens.id_token);
    const clientId = nonEmptyString(provenance?.client_id) ?? nonEmptyString(tokens.client_id);
    const issuer = nonEmptyString(provenance?.issuer) ?? nonEmptyString(tokens.issuer);
    const lastRefresh = nonEmptyString(value.last_refresh) ?? options.exportedAt;
    const expiresAt =
      typeof tokens.expires_at === "number" || typeof tokens.expires_at === "string"
        ? tokens.expires_at
        : undefined;

    return [
      validateAndNormalizeCodexAccount(
        {
          ...(sourceName ? { sourceName } : {}),
          ...(email ? { email } : {}),
          ...(accountId ? { accountId } : {}),
          ...(planType ? { planType } : {}),
          ...(accessToken ? { accessToken } : {}),
          ...(refreshToken ? { refreshToken } : {}),
          ...(idToken ? { idToken } : {}),
          ...(clientId ? { clientId } : {}),
          ...(issuer ? { issuer } : {}),
          ...(lastRefresh ? { lastRefresh } : {}),
          ...(expiresAt !== undefined ? { expiresAt } : {}),
        },
        options.nowMs,
      ),
    ];
  }

  // 4. Flat credentials object (e.g. direct credentials payload containing token fields)
  if (
    "access_token" in value ||
    "refresh_token" in value ||
    "id_token" in value ||
    "chatgpt_account_id" in value
  ) {
    const provenance = isRecord(value.oauth_provenance) ? value.oauth_provenance : undefined;
    const platform = nonEmptyString(value.platform);
    const name = nonEmptyString(value.name);
    const email = nonEmptyString(value.email);
    const accountId = nonEmptyString(value.chatgpt_account_id) ?? nonEmptyString(value.account_id);
    const planType = nonEmptyString(value.plan_type) ?? nonEmptyString(value.chatgpt_plan_type);
    const accessToken = nonEmptyString(value.access_token);
    const refreshToken = nonEmptyString(value.refresh_token);
    const idToken = nonEmptyString(value.id_token);
    const clientId = nonEmptyString(value.client_id) ?? nonEmptyString(provenance?.client_id);
    const issuer = nonEmptyString(value.issuer) ?? nonEmptyString(provenance?.issuer);
    const lastRefresh = nonEmptyString(value.last_refresh) ?? options.exportedAt;
    const expiresAt =
      typeof value.expires_at === "number" || typeof value.expires_at === "string"
        ? value.expires_at
        : undefined;

    return [
      validateAndNormalizeCodexAccount(
        {
          ...(sourceName ? { sourceName } : {}),
          ...(platform ? { platform } : {}),
          ...(name ? { name } : {}),
          ...(email ? { email } : {}),
          ...(accountId ? { accountId } : {}),
          ...(planType ? { planType } : {}),
          ...(accessToken ? { accessToken } : {}),
          ...(refreshToken ? { refreshToken } : {}),
          ...(idToken ? { idToken } : {}),
          ...(clientId ? { clientId } : {}),
          ...(issuer ? { issuer } : {}),
          ...(lastRefresh ? { lastRefresh } : {}),
          ...(expiresAt !== undefined ? { expiresAt } : {}),
        },
        options.nowMs,
      ),
    ];
  }

  return [
    {
      ok: false,
      code: "unsupported_format",
      message:
        "Unrecognized Codex credential JSON format (expected GetToken accounts or Codex auth.json tokens).",
      ...(sourceName ? { sourceName } : {}),
    },
  ];
}

function parseCodexAccountJsonValue(
  value: unknown,
  options: {
    readonly sourceName?: string;
    readonly exportedAt?: string;
    readonly nowMs: number;
  },
): ReadonlyArray<ParsedCodexAccountItem> {
  const sourceName = nonEmptyString(options.sourceName);
  const nowMs = options.nowMs;

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return [
        {
          ok: false,
          code: "unsupported_format",
          message: "JSON array is empty.",
          ...(sourceName ? { sourceName } : {}),
        },
      ];
    }
    const items: ParsedCodexAccountItem[] = [];
    for (const element of value) {
      items.push(
        ...parseCodexAccountJsonValue(element, {
          ...(sourceName ? { sourceName } : {}),
          ...(options?.exportedAt ? { exportedAt: options.exportedAt } : {}),
          nowMs,
        }),
      );
    }
    return items;
  }

  if (isRecord(value)) {
    return parseCodexAccountObject(value, {
      ...(sourceName ? { sourceName } : {}),
      ...(options?.exportedAt ? { exportedAt: options.exportedAt } : {}),
      nowMs,
    });
  }

  return [
    {
      ok: false,
      code: "unsupported_format",
      message: "Expected a JSON object or array of Codex account credentials.",
      ...(sourceName ? { sourceName } : {}),
    },
  ];
}

export function parseCodexAccountJsonText(
  content: string,
  options: {
    readonly sourceName?: string;
    readonly nowMs: number;
  },
): ReadonlyArray<ParsedCodexAccountItem> {
  const sourceName = nonEmptyString(options.sourceName);
  const trimmed = content.trim();
  if (!trimmed) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [
      {
        ok: false,
        code: "invalid_json",
        message: "Invalid JSON syntax.",
        ...(sourceName ? { sourceName } : {}),
      },
    ];
  }
  return parseCodexAccountJsonValue(parsed, {
    ...(sourceName ? { sourceName } : {}),
    nowMs: options.nowMs,
  });
}

export function parseCodexAccountImportSources(
  sources: ReadonlyArray<CodexAccountImportRawSource>,
  options: { readonly nowMs: number },
): ReadonlyArray<ParsedCodexAccountItem> {
  const results: ParsedCodexAccountItem[] = [];
  for (const source of sources) {
    const sourceName = nonEmptyString(source.name);
    const items = parseCodexAccountJsonText(source.content, {
      ...(sourceName ? { sourceName } : {}),
      nowMs: options.nowMs,
    });
    if (items.length === 0 && source.content.trim().length === 0) {
      results.push({
        ok: false,
        code: "invalid_json",
        message: "Empty JSON input.",
        ...(sourceName ? { sourceName } : {}),
      });
      continue;
    }
    results.push(...items);
  }
  return results;
}

export function safeCodexSlug(input: {
  readonly email?: string;
  readonly accountId?: string;
  readonly fallback?: string;
}): string {
  const email = nonEmptyString(input.email)?.toLowerCase();
  const accountId = nonEmptyString(input.accountId)?.toLowerCase();
  const fallback = nonEmptyString(input.fallback)?.toLowerCase();

  let raw = "";
  if (email) {
    const [localPart = "", domainPart = ""] = email.split("@");
    const domainLabel = domainPart.split(".")[0] ?? "";
    raw = domainLabel ? `${localPart}-${domainLabel}` : localPart;
  } else if (accountId) {
    raw = accountId.slice(0, 16);
  } else if (fallback) {
    raw = fallback;
  }

  const slug = raw
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 40)
    .replace(/[-_]+$/g, "");

  return slug || "account";
}
