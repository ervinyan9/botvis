// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off extendsNativeError:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  BOTVIS_CAPABILITY_CODES,
  BOT_TOOL_NAMES,
  type BotAssetKind,
  type BotAssetRecord,
  type BotProfile,
  type BotStarterPrompt,
  type BotvisAccountState,
  type BotvisAccountUser,
  type BotvisByokAuthType,
  type BotvisByokSlotConfig,
  type BotvisCapabilityCatalog,
  type BotvisCapabilityCatalogItem,
  type BotvisCapabilityChannelMode,
  type BotvisCapabilityCode,
  type BotvisCapabilityConfigMap,
  type BotvisCapabilityInvokeRequest,
  type BotvisCapabilityInvokeResponse,
  type BotvisCapabilitySlotConfig,
  type BotvisCliCredentialsModelOption,
  type BotvisCliCredentialsResult,
  type BotvisOAuthStartResponse,
  type BotvisWalletSnapshot,
  type CloudBotStoreListResult,
  type CloudBotStoreListing,
  type CloudBotStorePublishInput,
  type CloudBotStorePullResult,
  type CloudBotStoreUpdateInput,
  type CloudBotStoreVersion,
  type LocalBotStoreLink,
  type PermissionMode,
} from "@botvis/contracts";
import type { BotvisControlPlane } from "./runtime.ts";

export const DEFAULT_BOTVIS_WEB_URL = "https://botvis.dev";
export const DEFAULT_BOTVIS_GATEWAY_URL = "https://gateway.botvis.dev";

const META_SESSION_KEY = "botvis.gateway.session.v1";
const META_CAPABILITIES_KEY = "botvis.gateway.capabilities.v1";
const META_BOT_STORE_LINKS_KEY = "botvis.bot_store.links.v1";

export const VAULT_GATEWAY_ACCESS_TOKEN_KEY = "botvis/gateway/access_token";
export const VAULT_GATEWAY_REFRESH_TOKEN_KEY = "botvis/gateway/refresh_token";
export const VAULT_GATEWAY_API_KEY = "botvis/gateway/api_key";
export const VAULT_GATEWAY_CLI_KEY = "botvis/gateway/cli_api_key";

export function byokVaultSecretKey(capability: BotvisCapabilityCode): string {
  return `botvis/byok/${capability}/api_key`;
}

export class BotvisGatewayError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown> | undefined;

  constructor(
    code: string,
    message: string,
    status = 400,
    details?: Record<string, unknown> | undefined,
  ) {
    super(message);
    this.name = "BotvisGatewayError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

interface StoredGatewaySession {
  connected: boolean;
  authType: "desktop_oauth" | "personal_api_key" | null;
  sessionId: string | null;
  expiresAt: string | null;
  user: BotvisAccountUser | null;
  wallet: BotvisWalletSnapshot | null;
  lastSyncedAt: string | null;
  lastError: string | null;
}

interface PendingPkceSession {
  readonly state: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
  readonly server?: NodeHttp.Server | undefined;
  readonly timeoutHandle?: ReturnType<typeof setTimeout> | undefined;
}

export interface BotvisGatewayServiceOptions {
  readonly webUrl?: string | undefined;
  readonly gatewayUrl?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly now?: (() => Date) | undefined;
}

function normalizeOrigin(raw: string | undefined, fallback: string): string {
  const trimmed = raw?.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return fallback;
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return fallback;
  }
}

function toBase64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function createPkcePair(): {
  readonly codeVerifier: string;
  readonly codeChallenge: string;
} {
  const codeVerifier = toBase64Url(NodeCrypto.randomBytes(48));
  const codeChallenge = toBase64Url(
    NodeCrypto.createHash("sha256").update(codeVerifier, "utf8").digest(),
  );
  return { codeVerifier, codeChallenge };
}

function defaultSlotConfig(
  capability: BotvisCapabilityCode,
  nowIso: string,
): BotvisCapabilitySlotConfig {
  return {
    capability,
    mode: "gateway",
    gatewayModel: null,
    gatewayResolution: null,
    gatewayDuration: null,
    byok: {
      baseUrl: "",
      model: "",
      endpointPath: null,
      authType: "bearer",
      authHeaderName: null,
      hasApiKey: false,
      apiKeySecretRef: null,
      defaultResolution: null,
      defaultDuration: null,
      extraHeaders: {},
      defaultParams: {},
    },
    updatedAt: nowIso,
  };
}

function isCapabilityCode(value: string): value is BotvisCapabilityCode {
  return (BOTVIS_CAPABILITY_CODES as readonly string[]).includes(value);
}

function parseJsonObject(text: string): Record<string, unknown> {
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return { rawText: text };
  }
}

function buildFriendlyGatewayErrorMessage(input: {
  status: number;
  code: string;
  rawMessage: string;
  webUrl: string;
  details?: Record<string, unknown> | undefined;
}): string {
  const rechargeUrl = `${input.webUrl}/credits`;
  if (input.status === 402 || input.code === "INSUFFICIENT_CREDITS") {
    const required = input.details?.requiredCredits;
    const available = input.details?.availableCredits;
    const suffix =
      typeof required === "number" && typeof available === "number"
        ? `（本次需 ${required} 积分，当前可用 ${available} 积分）`
        : "";
    return `Botvis 官方积分余额不足${suffix}。请前往 ${rechargeUrl} 充值积分，或在「设置 → 账号与连接器」将该能力切换为自定义 API Key（BYOK）。`;
  }
  if (input.status === 401 || input.code === "AUTH_EXPIRED" || input.code === "UNAUTHORIZED") {
    return `Botvis 账号授权已失效或已在官网吊销，请前往「设置 → 账号与连接器」重新登录，或切换该能力为 BYOK 模式。`;
  }
  if (input.status === 429 || input.code === "DAILY_LIMIT_EXCEEDED") {
    return `已达到今日积分消费上限或频率限制（${input.rawMessage || input.code}）。可在 ${input.webUrl}/account 调整每日限额或稍后重试。`;
  }
  if (input.status === 502 && typeof input.details?.refundedCredits === "number") {
    return `上游能力通道执行失败，系统已自动全额退回 ${input.details.refundedCredits} 积分（剩余 ${input.details.remainingCredits ?? "-"} 积分）。原始原因：${input.rawMessage}`;
  }
  return input.rawMessage || `Gateway request failed (${input.status})`;
}

function defaultByokEndpointPath(capability: BotvisCapabilityCode): string {
  switch (capability) {
    case "image.generate":
      return "/v1/images/generations";
    case "video.generate":
      return "/v1/videos/generations";
    case "video.parse":
      return "/v1/video/parse";
    case "audio.vocal_separate":
      return "/v1/audio/vocal-separate";
    case "model.standard":
      return "/v1/chat/completions";
  }
}

function joinUrlPath(baseUrl: string, pathSuffix: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const cleanSuffix = pathSuffix.startsWith("/") ? pathSuffix : `/${pathSuffix}`;
  if (cleanBase.endsWith("/v1") && cleanSuffix.startsWith("/v1/")) {
    return `${cleanBase}${cleanSuffix.slice(3)}`;
  }
  return `${cleanBase}${cleanSuffix}`;
}

interface ExtractedMediaOutput {
  readonly kind: BotAssetKind;
  readonly title: string;
  readonly mimeType: string;
  readonly sourceUrl?: string | undefined;
  readonly base64Data?: string | undefined;
  readonly contentText?: string | undefined;
  readonly metadata?: Record<string, unknown> | undefined;
}

function extractMediaOutputsFromPayload(
  capability: BotvisCapabilityCode,
  model: string,
  params: Record<string, unknown>,
  data: Record<string, unknown>,
): ExtractedMediaOutput[] {
  const results: ExtractedMediaOutput[] = [];
  const promptPreview =
    typeof params.prompt === "string" && params.prompt.trim()
      ? params.prompt.trim().slice(0, 48)
      : null;

  const pushUrlOrBase64 = (
    item: Record<string, unknown>,
    kind: BotAssetKind,
    defaultMime: string,
    labelSuffix: string,
  ) => {
    const url =
      typeof item.url === "string" && item.url.trim()
        ? item.url.trim()
        : typeof item.image_url === "string" && item.image_url.trim()
          ? item.image_url.trim()
          : typeof item.video_url === "string" && item.video_url.trim()
            ? item.video_url.trim()
            : typeof item.audio_url === "string" && item.audio_url.trim()
              ? item.audio_url.trim()
              : undefined;
    const b64 =
      typeof item.b64_json === "string" && item.b64_json.trim()
        ? item.b64_json.trim()
        : typeof item.base64 === "string" && item.base64.trim()
          ? item.base64.trim()
          : undefined;
    if (!url && !b64) return;
    results.push({
      kind,
      title: promptPreview ? `${promptPreview}${labelSuffix}` : `${model}${labelSuffix}`,
      mimeType: typeof item.mimeType === "string" ? item.mimeType : defaultMime,
      sourceUrl: url,
      base64Data: b64,
      metadata: { capability, model, ...item, b64_json: undefined, base64: undefined },
    });
  };

  if (capability === "image.generate") {
    const list = Array.isArray(data.data)
      ? data.data
      : Array.isArray(data.images)
        ? data.images
        : null;
    if (list && list.length > 0) {
      list.forEach((raw, idx) => {
        if (typeof raw === "string" && raw.trim()) {
          pushUrlOrBase64(
            { url: raw.trim() },
            "image",
            "image/png",
            list.length > 1 ? ` #${idx + 1}` : "",
          );
        } else if (raw && typeof raw === "object") {
          pushUrlOrBase64(
            raw as Record<string, unknown>,
            "image",
            "image/png",
            list.length > 1 ? ` #${idx + 1}` : "",
          );
        }
      });
    } else {
      pushUrlOrBase64(data, "image", "image/png", "");
    }
    return results;
  }

  if (capability === "video.generate") {
    const list = Array.isArray(data.videos)
      ? data.videos
      : Array.isArray(data.data)
        ? data.data
        : null;
    if (list && list.length > 0) {
      list.forEach((raw, idx) => {
        if (typeof raw === "string" && raw.trim()) {
          pushUrlOrBase64(
            { url: raw.trim() },
            "video",
            "video/mp4",
            list.length > 1 ? ` #${idx + 1}` : "",
          );
        } else if (raw && typeof raw === "object") {
          pushUrlOrBase64(
            raw as Record<string, unknown>,
            "video",
            "video/mp4",
            list.length > 1 ? ` #${idx + 1}` : "",
          );
        }
      });
    } else {
      pushUrlOrBase64(data, "video", "video/mp4", "");
    }
    return results;
  }

  if (capability === "audio.vocal_separate") {
    const stems =
      data.stems && typeof data.stems === "object" && !Array.isArray(data.stems)
        ? (data.stems as Record<string, unknown>)
        : null;
    if (stems) {
      for (const [stemName, stemVal] of Object.entries(stems)) {
        if (typeof stemVal === "string" && stemVal.trim()) {
          pushUrlOrBase64({ url: stemVal.trim() }, "audio", "audio/mpeg", ` (${stemName})`);
        } else if (stemVal && typeof stemVal === "object") {
          pushUrlOrBase64(
            stemVal as Record<string, unknown>,
            "audio",
            "audio/mpeg",
            ` (${stemName})`,
          );
        }
      }
    }
    if (typeof data.vocalsUrl === "string" && data.vocalsUrl.trim()) {
      pushUrlOrBase64({ url: data.vocalsUrl.trim() }, "audio", "audio/mpeg", " (人声)");
    }
    if (typeof data.accompanimentUrl === "string" && data.accompanimentUrl.trim()) {
      pushUrlOrBase64({ url: data.accompanimentUrl.trim() }, "audio", "audio/mpeg", " (伴奏)");
    }
    if (results.length === 0) {
      pushUrlOrBase64(data, "audio", "audio/mpeg", "");
    }
    return results;
  }

  if (capability === "video.parse") {
    const sourceVideoUrl =
      typeof data.videoUrl === "string"
        ? data.videoUrl
        : typeof data.downloadUrl === "string"
          ? data.downloadUrl
          : typeof data.url === "string"
            ? data.url
            : undefined;
    const title =
      typeof data.title === "string" && data.title.trim()
        ? data.title.trim().slice(0, 80)
        : `视频解析结果 (${typeof params.url === "string" ? params.url.slice(0, 40) : model})`;
    const transcript =
      typeof data.transcript === "string"
        ? data.transcript
        : typeof data.text === "string"
          ? data.text
          : typeof data.summary === "string"
            ? data.summary
            : null;
    const markdownParts = [`# ${title}`];
    if (typeof params.url === "string") markdownParts.push(`- 原始链接：${params.url}`);
    if (typeof data.author === "string") markdownParts.push(`- 作者：${data.author}`);
    if (sourceVideoUrl) markdownParts.push(`- 解析视频地址：${sourceVideoUrl}`);
    if (transcript) {
      markdownParts.push("", "## 解析文案 / 字幕", "", transcript);
    } else {
      markdownParts.push("", "```json", JSON.stringify(data, null, 2), "```");
    }
    results.push({
      kind: "markdown",
      title,
      mimeType: "text/markdown; charset=utf-8",
      sourceUrl: sourceVideoUrl,
      contentText: markdownParts.join("\n"),
      metadata: { capability, model, parsedUrl: params.url ?? null },
    });
    return results;
  }

  return results;
}

export class BotvisGatewayService {
  private readonly cp: BotvisControlPlane;
  private readonly webUrlOverride?: string | undefined;
  private readonly gatewayUrlOverride?: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly pendingOAuth = new Map<string, PendingPkceSession>();
  private cachedCatalog: BotvisCapabilityCatalog | null = null;

  constructor(cp: BotvisControlPlane, options: BotvisGatewayServiceOptions = {}) {
    this.cp = cp;
    this.webUrlOverride = options.webUrl;
    this.gatewayUrlOverride = options.gatewayUrl;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => new Date());
  }

  getWebUrl(): string {
    return normalizeOrigin(
      this.webUrlOverride ?? process.env.BOTVIS_WEB_URL ?? process.env.BOTVIS_BACKEND_URL,
      DEFAULT_BOTVIS_WEB_URL,
    );
  }

  getGatewayUrl(): string {
    return normalizeOrigin(
      this.gatewayUrlOverride ?? process.env.BOTVIS_GATEWAY_URL,
      DEFAULT_BOTVIS_GATEWAY_URL,
    );
  }

  getFetchImpl(): typeof fetch {
    return this.fetchImpl;
  }

  async getOptionalBearerToken(): Promise<string | null> {
    const stored = this.readStoredSession();
    if (!stored.connected || !stored.authType) return null;
    try {
      return await this.resolveGatewayBearerToken(false);
    } catch {
      return null;
    }
  }

  dispose(): void {
    for (const pending of this.pendingOAuth.values()) {
      if (pending.timeoutHandle) clearTimeout(pending.timeoutHandle);
      pending.server?.close();
    }
    this.pendingOAuth.clear();
  }

  private readStoredSession(): StoredGatewaySession {
    const raw = this.cp.store.getMeta(META_SESSION_KEY);
    if (!raw) {
      return {
        connected: false,
        authType: null,
        sessionId: null,
        expiresAt: null,
        user: null,
        wallet: null,
        lastSyncedAt: null,
        lastError: null,
      };
    }
    try {
      const parsed = JSON.parse(raw) as Partial<StoredGatewaySession>;
      return {
        connected: Boolean(parsed.connected),
        authType:
          parsed.authType === "desktop_oauth" || parsed.authType === "personal_api_key"
            ? parsed.authType
            : null,
        sessionId: typeof parsed.sessionId === "string" ? parsed.sessionId : null,
        expiresAt: typeof parsed.expiresAt === "string" ? parsed.expiresAt : null,
        user: parsed.user ?? null,
        wallet: parsed.wallet ?? null,
        lastSyncedAt: typeof parsed.lastSyncedAt === "string" ? parsed.lastSyncedAt : null,
        lastError: typeof parsed.lastError === "string" ? parsed.lastError : null,
      };
    } catch {
      return {
        connected: false,
        authType: null,
        sessionId: null,
        expiresAt: null,
        user: null,
        wallet: null,
        lastSyncedAt: null,
        lastError: null,
      };
    }
  }

  private writeStoredSession(session: StoredGatewaySession): void {
    this.cp.store.setMeta(META_SESSION_KEY, JSON.stringify(session));
  }

  private upsertInternalVaultSecret(key: string, label: string, value: string): void {
    this.cp.vault.upsertSecret({
      key,
      label,
      value,
      kind: "token",
      scope: "global",
      requireApproval: false,
      actor: "botvis.gateway",
    });
  }

  private resolveInternalVaultSecret(key: string): string | null {
    const meta = this.cp.vault.getSecretMetadata(key);
    if (!meta) return null;
    try {
      const resolved = this.cp.vault.resolveSecretForRuntime({
        secretRef: `secret://${key}`,
        actor: "botvis.gateway",
        approved: true,
      });
      return resolved.value;
    } catch {
      return null;
    }
  }

  private deleteInternalVaultSecret(key: string): void {
    const meta = this.cp.vault.getSecretMetadata(key);
    if (meta) {
      this.cp.vault.deleteSecret(meta.id);
    }
  }

  getAccountState(): BotvisAccountState {
    const stored = this.readStoredSession();
    const webUrl = this.getWebUrl();
    const gatewayUrl = this.getGatewayUrl();
    const hasCredential =
      stored.authType === "personal_api_key"
        ? Boolean(this.cp.vault.getSecretMetadata(VAULT_GATEWAY_API_KEY))
        : stored.authType === "desktop_oauth"
          ? Boolean(
              this.cp.vault.getSecretMetadata(VAULT_GATEWAY_ACCESS_TOKEN_KEY) ||
              this.cp.vault.getSecretMetadata(VAULT_GATEWAY_REFRESH_TOKEN_KEY),
            )
          : false;

    return {
      connected: stored.connected && hasCredential,
      authType: hasCredential ? stored.authType : null,
      webUrl,
      gatewayUrl,
      sessionId: hasCredential ? stored.sessionId : null,
      expiresAt: hasCredential ? stored.expiresAt : null,
      user: hasCredential ? stored.user : null,
      wallet: hasCredential ? stored.wallet : null,
      lastSyncedAt: stored.lastSyncedAt,
      lastError: stored.lastError,
      rechargeUrl: `${webUrl}/credits`,
      sessionsManageUrl: `${webUrl}/account`,
    };
  }

  async startDesktopOAuth(options?: {
    readonly redirectUri?: string | undefined;
    readonly useLoopbackServer?: boolean | undefined;
  }): Promise<BotvisOAuthStartResponse> {
    const { codeVerifier, codeChallenge } = createPkcePair();
    const state = NodeCrypto.randomBytes(24).toString("hex");
    const createdAtMs = this.now().getTime();
    const ttlMs = 10 * 60 * 1000;
    const expiresAtMs = createdAtMs + ttlMs;

    let redirectUri = options?.redirectUri?.trim() || "";
    let server: NodeHttp.Server | undefined;

    if (!redirectUri && options?.useLoopbackServer !== false) {
      server = NodeHttp.createServer((req, res) => {
        const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
        if (reqUrl.pathname !== "/callback") {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Not found");
          return;
        }
        const cbCode = reqUrl.searchParams.get("code")?.trim() || "";
        const cbState = reqUrl.searchParams.get("state")?.trim() || "";
        const cbError = reqUrl.searchParams.get("error")?.trim() || "";
        if (cbError || !cbCode || cbState !== state) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end(
            `<!doctype html><meta charset="utf-8"><title>Botvis 登录失败</title><body style="font-family:system-ui;padding:32px;background:#09090b;color:#faf9f7"><h2>授权失败</h2><p>${cbError || "无效的授权回调参数或状态不匹配"}</p></body>`,
          );
          return;
        }
        void this.completeDesktopOAuth({ code: cbCode, state: cbState })
          .then((account) => {
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            res.end(
              `<!doctype html><meta charset="utf-8"><title>Botvis 登录成功</title><body style="font-family:system-ui;padding:32px;background:#09090b;color:#faf9f7"><h2>✅ 已成功登录 Botvis 账号</h2><p>欢迎回来，${account.user?.name ?? "用户"}。当前可用积分：<b>${account.wallet?.balanceCredits ?? 0}</b>。你可以关闭此页面并返回 Botvis。</p></body>`,
            );
          })
          .catch((err) => {
            const message = err instanceof Error ? err.message : String(err);
            res.writeHead(500, { "Content-Type": "text/html; charset=utf-8" });
            res.end(
              `<!doctype html><meta charset="utf-8"><title>Botvis 登录失败</title><body style="font-family:system-ui;padding:32px;background:#09090b;color:#faf9f7"><h2>授权换取 Token 失败</h2><p>${message}</p></body>`,
            );
          });
      });

      await new Promise<void>((resolve, reject) => {
        server!.once("error", reject);
        server!.listen(0, "127.0.0.1", () => resolve());
      });
      const address = server.address() as NodeNet.AddressInfo;
      redirectUri = `http://127.0.0.1:${address.port}/callback`;
    } else if (!redirectUri) {
      redirectUri = "botvis://auth/callback";
    }

    const timeoutHandle = setTimeout(() => {
      const entry = this.pendingOAuth.get(state);
      if (entry) {
        entry.server?.close();
        this.pendingOAuth.delete(state);
      }
    }, ttlMs);
    if (typeof timeoutHandle.unref === "function") {
      timeoutHandle.unref();
    }

    this.pendingOAuth.set(state, {
      state,
      codeVerifier,
      redirectUri,
      createdAtMs,
      expiresAtMs,
      server,
      timeoutHandle,
    });

    const webUrl = this.getWebUrl();
    const authorizeUrl = new URL("/auth/desktop", `${webUrl}/`);
    authorizeUrl.searchParams.set("client_id", "botvis-desktop");
    authorizeUrl.searchParams.set("redirect_uri", redirectUri);
    authorizeUrl.searchParams.set("state", state);
    authorizeUrl.searchParams.set("code_challenge", codeChallenge);
    authorizeUrl.searchParams.set("code_challenge_method", "S256");

    return {
      authorizeUrl: authorizeUrl.toString(),
      state,
      redirectUri,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  async completeDesktopOAuth(input: {
    readonly code?: string | undefined;
    readonly state?: string | undefined;
    readonly callbackUrl?: string | undefined;
    readonly deviceName?: string | undefined;
  }): Promise<BotvisAccountState> {
    let code = input.code?.trim() || "";
    let state = input.state?.trim() || "";

    if (input.callbackUrl?.trim()) {
      let parsed: URL;
      try {
        parsed = new URL(input.callbackUrl.trim());
      } catch {
        throw new BotvisGatewayError("INVALID_CALLBACK", "回调链接格式不正确", 400);
      }
      code = code || parsed.searchParams.get("code")?.trim() || "";
      state = state || parsed.searchParams.get("state")?.trim() || "";
    }

    if (!code || !state) {
      throw new BotvisGatewayError("MISSING_OAUTH_PARAMS", "缺少 code 或 state 参数", 400);
    }

    const pending = this.pendingOAuth.get(state);
    if (!pending) {
      throw new BotvisGatewayError(
        "OAUTH_STATE_INVALID",
        "授权会话不存在或已过期，请重新发起登录",
        400,
      );
    }
    this.pendingOAuth.delete(state);
    if (pending.timeoutHandle) clearTimeout(pending.timeoutHandle);
    pending.server?.close();

    if (this.now().getTime() > pending.expiresAtMs) {
      throw new BotvisGatewayError("OAUTH_EXPIRED", "登录授权已超时，请重新发起登录", 400);
    }

    const webUrl = this.getWebUrl();
    const deviceName = input.deviceName?.trim() || `Botvis (${NodeOS.hostname()})`;
    const deviceFingerprint = NodeCrypto.createHash("sha256")
      .update(`${NodeOS.hostname()}:${NodeOS.type()}:${NodeOS.userInfo().username}`)
      .digest("hex")
      .slice(0, 32);

    const exchangeRes = await this.fetchImpl(`${webUrl}/api/v1/auth/desktop/exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        code,
        codeVerifier: pending.codeVerifier,
        redirectUri: pending.redirectUri,
        deviceName,
        deviceFingerprint,
      }),
    });
    const exchangePayload = parseJsonObject(await exchangeRes.text());
    if (!exchangeRes.ok) {
      throw new BotvisGatewayError(
        String(exchangePayload.code ?? "EXCHANGE_FAILED"),
        String(exchangePayload.error ?? "换取登录令牌失败"),
        exchangeRes.status,
      );
    }

    const accessToken =
      typeof exchangePayload.access_token === "string" ? exchangePayload.access_token.trim() : "";
    const refreshToken =
      typeof exchangePayload.refresh_token === "string" ? exchangePayload.refresh_token.trim() : "";
    const expiresInSec =
      typeof exchangePayload.expires_in === "number" && Number.isFinite(exchangePayload.expires_in)
        ? exchangePayload.expires_in
        : 1800;
    const sessionId =
      typeof exchangePayload.session_id === "string" ? exchangePayload.session_id : null;
    const rawUser =
      exchangePayload.user && typeof exchangePayload.user === "object"
        ? (exchangePayload.user as Record<string, unknown>)
        : null;

    if (!accessToken || !refreshToken) {
      throw new BotvisGatewayError("EXCHANGE_INCOMPLETE", "登录接口未返回完整令牌", 502);
    }

    const exchangeApiKey =
      typeof exchangePayload.api_key === "string" ? exchangePayload.api_key.trim() : "";

    this.deleteInternalVaultSecret(VAULT_GATEWAY_API_KEY);
    if (exchangeApiKey) {
      this.upsertInternalVaultSecret(
        VAULT_GATEWAY_CLI_KEY,
        "Botvis Gateway CLI API Key (Isolated)",
        exchangeApiKey,
      );
    } else {
      this.deleteInternalVaultSecret(VAULT_GATEWAY_CLI_KEY);
    }
    this.upsertInternalVaultSecret(
      VAULT_GATEWAY_ACCESS_TOKEN_KEY,
      "Botvis Account Access Token (Isolated)",
      accessToken,
    );
    this.upsertInternalVaultSecret(
      VAULT_GATEWAY_REFRESH_TOKEN_KEY,
      "Botvis Account Refresh Token (Isolated)",
      refreshToken,
    );

    const nowMs = this.now().getTime();
    const user: BotvisAccountUser | null = rawUser
      ? {
          id: String(rawUser.id ?? ""),
          name: String(rawUser.name ?? rawUser.email ?? "Botvis User"),
          email: typeof rawUser.email === "string" ? rawUser.email : null,
          avatarUrl: typeof rawUser.avatarUrl === "string" ? rawUser.avatarUrl : null,
        }
      : null;

    this.writeStoredSession({
      connected: true,
      authType: "desktop_oauth",
      sessionId,
      expiresAt: new Date(nowMs + expiresInSec * 1000).toISOString(),
      user,
      wallet: null,
      lastSyncedAt: new Date(nowMs).toISOString(),
      lastError: null,
    });

    try {
      return await this.refreshWallet();
    } catch {
      return this.getAccountState();
    }
  }

  async connectPersonalApiKey(apiKey: string): Promise<BotvisAccountState> {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      throw new BotvisGatewayError("INVALID_API_KEY", "请输入有效的 Botvis API Key", 400);
    }
    this.deleteInternalVaultSecret(VAULT_GATEWAY_ACCESS_TOKEN_KEY);
    this.deleteInternalVaultSecret(VAULT_GATEWAY_REFRESH_TOKEN_KEY);
    this.upsertInternalVaultSecret(
      VAULT_GATEWAY_API_KEY,
      "Botvis Gateway Personal API Key (Isolated)",
      trimmed,
    );
    this.writeStoredSession({
      connected: true,
      authType: "personal_api_key",
      sessionId: null,
      expiresAt: null,
      user: null,
      wallet: null,
      lastSyncedAt: null,
      lastError: null,
    });

    try {
      return await this.refreshWallet();
    } catch (err) {
      this.logout();
      throw err;
    }
  }

  logout(): BotvisAccountState {
    this.deleteInternalVaultSecret(VAULT_GATEWAY_ACCESS_TOKEN_KEY);
    this.deleteInternalVaultSecret(VAULT_GATEWAY_REFRESH_TOKEN_KEY);
    this.deleteInternalVaultSecret(VAULT_GATEWAY_API_KEY);
    this.deleteInternalVaultSecret(VAULT_GATEWAY_CLI_KEY);
    this.writeStoredSession({
      connected: false,
      authType: null,
      sessionId: null,
      expiresAt: null,
      user: null,
      wallet: null,
      lastSyncedAt: this.now().toISOString(),
      lastError: null,
    });
    return this.getAccountState();
  }

  async refreshDesktopTokens(): Promise<string> {
    const refreshToken = this.resolveInternalVaultSecret(VAULT_GATEWAY_REFRESH_TOKEN_KEY);
    if (!refreshToken) {
      throw new BotvisGatewayError("AUTH_EXPIRED", "未找到刷新令牌，请重新登录 Botvis 账号。", 401);
    }
    const webUrl = this.getWebUrl();
    const res = await this.fetchImpl(`${webUrl}/api/v1/auth/desktop/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ refreshToken }),
    });
    const payload = parseJsonObject(await res.text());
    if (!res.ok) {
      const stored = this.readStoredSession();
      this.writeStoredSession({
        ...stored,
        lastError: String(payload.error ?? "Token refresh failed"),
      });
      throw new BotvisGatewayError(
        "AUTH_EXPIRED",
        buildFriendlyGatewayErrorMessage({
          status: 401,
          code: String(payload.code ?? "AUTH_EXPIRED"),
          rawMessage: String(payload.error ?? "Token refresh failed"),
          webUrl,
        }),
        401,
      );
    }

    const nextAccess = typeof payload.access_token === "string" ? payload.access_token.trim() : "";
    const nextRefresh =
      typeof payload.refresh_token === "string" ? payload.refresh_token.trim() : refreshToken;
    const expiresInSec =
      typeof payload.expires_in === "number" && Number.isFinite(payload.expires_in)
        ? payload.expires_in
        : 1800;

    if (!nextAccess) {
      throw new BotvisGatewayError("REFRESH_INVALID", "刷新令牌响应缺少 access_token", 502);
    }

    this.upsertInternalVaultSecret(
      VAULT_GATEWAY_ACCESS_TOKEN_KEY,
      "Botvis Account Access Token (Isolated)",
      nextAccess,
    );
    this.upsertInternalVaultSecret(
      VAULT_GATEWAY_REFRESH_TOKEN_KEY,
      "Botvis Account Refresh Token (Isolated)",
      nextRefresh,
    );

    const stored = this.readStoredSession();
    const nowMs = this.now().getTime();
    this.writeStoredSession({
      ...stored,
      connected: true,
      sessionId: typeof payload.session_id === "string" ? payload.session_id : stored.sessionId,
      expiresAt: new Date(nowMs + expiresInSec * 1000).toISOString(),
      lastError: null,
    });
    return nextAccess;
  }

  private async resolveGatewayBearerToken(forceRefresh = false): Promise<string> {
    const stored = this.readStoredSession();
    if (!stored.connected || !stored.authType) {
      throw new BotvisGatewayError(
        "NOT_AUTHENTICATED",
        `尚未登录 Botvis 账号。请前往「设置 → 账号与连接器」登录，或将该能力切换为自定义 API Key（BYOK）。`,
        401,
      );
    }

    if (stored.authType === "personal_api_key") {
      const apiKey = this.resolveInternalVaultSecret(VAULT_GATEWAY_API_KEY);
      if (!apiKey) {
        throw new BotvisGatewayError("NOT_AUTHENTICATED", "未找到已保存的 Botvis API Key", 401);
      }
      return apiKey;
    }

    const accessToken = this.resolveInternalVaultSecret(VAULT_GATEWAY_ACCESS_TOKEN_KEY);
    const expiresMs = stored.expiresAt ? Date.parse(stored.expiresAt) : Number.NaN;
    const isNearExpiry = !Number.isFinite(expiresMs) || expiresMs - this.now().getTime() <= 120_000;

    if (forceRefresh || !accessToken || isNearExpiry) {
      return await this.refreshDesktopTokens();
    }
    return accessToken;
  }

  private async fetchGatewayAuthenticated(
    path: string,
    init: RequestInit,
  ): Promise<{ readonly response: Response; readonly payload: Record<string, unknown> }> {
    const gatewayUrl = this.getGatewayUrl();
    const stored = this.readStoredSession();
    let token = await this.resolveGatewayBearerToken(false);

    const run = async (bearer: string) => {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${bearer}`);
      if (!headers.has("Accept")) headers.set("Accept", "application/json");
      const response = await this.fetchImpl(`${gatewayUrl}${path}`, { ...init, headers });
      const payload = parseJsonObject(await response.text());
      return { response, payload };
    };

    let attempt = await run(token);
    if (attempt.response.status === 401 && stored.authType === "desktop_oauth") {
      token = await this.resolveGatewayBearerToken(true);
      attempt = await run(token);
    }
    return attempt;
  }

  async provisionCliCredentials(options?: {
    readonly forceRotate?: boolean | undefined;
    readonly deviceName?: string | undefined;
  }): Promise<BotvisCliCredentialsResult> {
    const stored = this.readStoredSession();
    if (!stored.connected || !stored.authType) {
      throw new BotvisGatewayError(
        "NOT_AUTHENTICATED",
        "尚未登录 Botvis 账号，请先完成登录。",
        401,
      );
    }

    const gatewayUrl = this.getGatewayUrl();
    const defaultCodexBaseUrl = `${gatewayUrl}/v1/llm/v1`;
    const defaultClaudeBaseUrl = `${gatewayUrl}/v1/llm`;
    const deviceName = options?.deviceName?.trim() || `Botvis (${NodeOS.hostname()})`;

    const parseModels = (raw: unknown): BotvisCliCredentialsModelOption[] => {
      if (!Array.isArray(raw)) return [];
      const items: BotvisCliCredentialsModelOption[] = [];
      for (const entry of raw) {
        if (!entry || typeof entry !== "object") continue;
        const rec = entry as Record<string, unknown>;
        const code = typeof rec.code === "string" ? rec.code.trim() : "";
        if (!code) continue;
        items.push({
          code,
          displayName:
            typeof rec.displayName === "string" && rec.displayName.trim()
              ? rec.displayName.trim()
              : code,
          isDefault: Boolean(rec.isDefault),
        });
      }
      return items;
    };

    // Reuse cached long-lived CLI key when available unless rotation was requested.
    if (stored.authType === "desktop_oauth" && !options?.forceRotate) {
      const cachedCliKey = this.resolveInternalVaultSecret(VAULT_GATEWAY_CLI_KEY);
      if (cachedCliKey) {
        let balanceCredits = stored.wallet?.balanceCredits ?? null;
        try {
          const refreshed = await this.refreshWallet();
          balanceCredits = refreshed.wallet?.balanceCredits ?? balanceCredits;
        } catch {
          // Best-effort balance refresh; keep cached key usable.
        }
        return {
          apiKey: cachedCliKey,
          apiKeySource: "cached_cli_key",
          keySessionId: stored.sessionId,
          expiresAt: stored.expiresAt,
          codexBaseUrl: defaultCodexBaseUrl,
          claudeBaseUrl: defaultClaudeBaseUrl,
          openaiBaseUrl: defaultCodexBaseUrl,
          balanceCredits,
          models: [],
        };
      }
    }

    const { response, payload } = await this.fetchGatewayAuthenticated("/v1/me/cli-credentials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceName }),
    });

    if (!response.ok) {
      // Backwards-compatible fallback when user connected with a personal API key against
      // an older gateway build that does not yet expose /v1/me/cli-credentials.
      if (stored.authType === "personal_api_key" && response.status === 404) {
        const personalKey = this.resolveInternalVaultSecret(VAULT_GATEWAY_API_KEY);
        if (personalKey) {
          return {
            apiKey: personalKey,
            apiKeySource: "existing_personal_key",
            keySessionId: stored.sessionId,
            expiresAt: stored.expiresAt,
            codexBaseUrl: defaultCodexBaseUrl,
            claudeBaseUrl: defaultClaudeBaseUrl,
            openaiBaseUrl: defaultCodexBaseUrl,
            balanceCredits: stored.wallet?.balanceCredits ?? null,
            models: [],
          };
        }
      }
      throw new BotvisGatewayError(
        String(payload.code ?? "CLI_CREDENTIALS_FAILED"),
        buildFriendlyGatewayErrorMessage({
          status: response.status,
          code: String(payload.code ?? ""),
          rawMessage: String(payload.error ?? "获取 Botvis CLI 凭据失败"),
          webUrl: this.getWebUrl(),
        }),
        response.status,
      );
    }

    const codexBaseUrl =
      typeof payload.codexBaseUrl === "string" && payload.codexBaseUrl.trim()
        ? payload.codexBaseUrl.trim().replace(/\/+$/, "")
        : defaultCodexBaseUrl;
    const claudeBaseUrl =
      typeof payload.claudeBaseUrl === "string" && payload.claudeBaseUrl.trim()
        ? payload.claudeBaseUrl.trim().replace(/\/+$/, "")
        : defaultClaudeBaseUrl;
    const openaiBaseUrl =
      typeof payload.openaiBaseUrl === "string" && payload.openaiBaseUrl.trim()
        ? payload.openaiBaseUrl.trim().replace(/\/+$/, "")
        : codexBaseUrl;
    const balanceCredits =
      typeof payload.balanceCredits === "number" && Number.isFinite(payload.balanceCredits)
        ? payload.balanceCredits
        : (stored.wallet?.balanceCredits ?? null);
    const keySessionId = typeof payload.keySessionId === "string" ? payload.keySessionId : null;
    const expiresAt = typeof payload.expiresAt === "string" ? payload.expiresAt : null;
    const models = parseModels(payload.models);

    if (stored.authType === "personal_api_key") {
      const personalKey = this.resolveInternalVaultSecret(VAULT_GATEWAY_API_KEY);
      if (!personalKey) {
        throw new BotvisGatewayError("NOT_AUTHENTICATED", "未找到已保存的 Botvis API Key", 401);
      }
      return {
        apiKey: personalKey,
        apiKeySource: "existing_personal_key",
        keySessionId,
        expiresAt,
        codexBaseUrl,
        claudeBaseUrl,
        openaiBaseUrl,
        balanceCredits,
        models,
      };
    }

    const mintedKey = typeof payload.apiKey === "string" ? payload.apiKey.trim() : "";
    if (!mintedKey) {
      throw new BotvisGatewayError(
        "CLI_KEY_MISSING",
        "Botvis 网关未返回长期 CLI API Key，请升级网关或使用个人 API Key 连接。",
        502,
      );
    }

    this.upsertInternalVaultSecret(
      VAULT_GATEWAY_CLI_KEY,
      "Botvis Gateway CLI API Key (Isolated)",
      mintedKey,
    );

    return {
      apiKey: mintedKey,
      apiKeySource: "minted_cli_key",
      keySessionId,
      expiresAt,
      codexBaseUrl,
      claudeBaseUrl,
      openaiBaseUrl,
      balanceCredits,
      models,
    };
  }

  async refreshWallet(): Promise<BotvisAccountState> {
    const webUrl = this.getWebUrl();
    const { response, payload } = await this.fetchGatewayAuthenticated("/v1/me/wallet", {
      method: "GET",
    });

    if (!response.ok) {
      const code = String(payload.code ?? "WALLET_FETCH_FAILED");
      const message = buildFriendlyGatewayErrorMessage({
        status: response.status,
        code,
        rawMessage: String(payload.error ?? "Failed to fetch wallet"),
        webUrl,
        details: payload,
      });
      const stored = this.readStoredSession();
      this.writeStoredSession({ ...stored, lastError: message });
      throw new BotvisGatewayError(code, message, response.status, payload);
    }

    const stored = this.readStoredSession();
    const nowIso = this.now().toISOString();
    const wallet: BotvisWalletSnapshot = {
      balanceCredits: Number(payload.balanceCredits ?? 0),
      frozenCredits: Number(payload.frozenCredits ?? 0),
      lifetimeRecharged: Number(payload.lifetimeRecharged ?? 0),
      lifetimeSpent: Number(payload.lifetimeSpent ?? 0),
      dailyLimitCredits: Number(payload.dailyLimitCredits ?? 0),
      sessionDailyCreditLimit:
        typeof payload.sessionDailyCreditLimit === "number"
          ? payload.sessionDailyCreditLimit
          : null,
      spentTodayCredits: Number(payload.spentTodayCredits ?? 0),
      sessionSpentTodayCredits: Number(payload.sessionSpentTodayCredits ?? 0),
      updatedAt: typeof payload.updatedAt === "string" ? payload.updatedAt : nowIso,
    };

    const user: BotvisAccountUser = {
      id: typeof payload.userId === "string" ? payload.userId : (stored.user?.id ?? ""),
      name:
        typeof payload.userName === "string" && payload.userName.trim()
          ? payload.userName
          : (stored.user?.name ?? "Botvis User"),
      email: stored.user?.email ?? null,
      avatarUrl: stored.user?.avatarUrl ?? null,
    };

    this.writeStoredSession({
      ...stored,
      connected: true,
      sessionId: typeof payload.sessionId === "string" ? payload.sessionId : stored.sessionId,
      user,
      wallet,
      lastSyncedAt: nowIso,
      lastError: null,
    });
    return this.getAccountState();
  }

  async fetchCapabilitiesCatalog(): Promise<BotvisCapabilityCatalog> {
    const gatewayUrl = this.getGatewayUrl();
    const nowIso = this.now().toISOString();
    try {
      const res = await this.fetchImpl(`${gatewayUrl}/v1/capabilities`, {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      const payload = parseJsonObject(await res.text());
      if (!res.ok) {
        const message = String(payload.error ?? `HTTP ${res.status}`);
        return {
          gatewayUrl,
          baseCreditsPerCny: this.cachedCatalog?.baseCreditsPerCny ?? 100,
          capabilities: this.cachedCatalog?.capabilities ?? [],
          fetchedAt: nowIso,
          error: message,
        };
      }

      const rawCaps = Array.isArray(payload.capabilities) ? payload.capabilities : [];
      const capabilities: BotvisCapabilityCatalogItem[] = rawCaps
        .filter((item): item is Record<string, unknown> =>
          Boolean(item && typeof item === "object"),
        )
        .map((item) => ({
          code: String(item.code ?? ""),
          name: String(item.name ?? item.code ?? ""),
          category: String(item.category ?? "media_tool"),
          defaultModelCode:
            typeof item.defaultModelCode === "string" ? item.defaultModelCode : null,
          models: Array.isArray(item.models)
            ? item.models
                .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === "object"))
                .map((m) => ({
                  code: String(m.code ?? ""),
                  displayName: String(m.displayName ?? m.code ?? ""),
                  isDefault: Boolean(m.isDefault),
                  supportedResolutions: Array.isArray(m.supportedResolutions)
                    ? m.supportedResolutions.map(String)
                    : [],
                  defaultResolution:
                    typeof m.defaultResolution === "string" ? m.defaultResolution : null,
                  supportedDurations: Array.isArray(m.supportedDurations)
                    ? m.supportedDurations.map(Number).filter(Number.isFinite)
                    : [],
                  defaultDuration:
                    typeof m.defaultDuration === "number" && Number.isFinite(m.defaultDuration)
                      ? m.defaultDuration
                      : null,
                  estimatedCredits: Number(m.estimatedCredits ?? 0),
                  availableChannels: Number(m.availableChannels ?? 0),
                }))
            : [],
        }));

      const catalog: BotvisCapabilityCatalog = {
        gatewayUrl,
        baseCreditsPerCny: Number(payload.baseCreditsPerCny ?? 100),
        capabilities,
        fetchedAt: nowIso,
        error: null,
      };
      this.cachedCatalog = catalog;
      return catalog;
    } catch (err) {
      return {
        gatewayUrl,
        baseCreditsPerCny: this.cachedCatalog?.baseCreditsPerCny ?? 100,
        capabilities: this.cachedCatalog?.capabilities ?? [],
        fetchedAt: nowIso,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  getCapabilitiesConfig(): BotvisCapabilityConfigMap {
    const nowIso = this.now().toISOString();
    const raw = this.cp.store.getMeta(META_CAPABILITIES_KEY);
    let storedSlots: Partial<Record<BotvisCapabilityCode, Partial<BotvisCapabilitySlotConfig>>> =
      {};
    if (raw) {
      try {
        storedSlots = JSON.parse(raw) as typeof storedSlots;
      } catch {
        storedSlots = {};
      }
    }

    const slots = {} as Record<BotvisCapabilityCode, BotvisCapabilitySlotConfig>;
    for (const capability of BOTVIS_CAPABILITY_CODES) {
      const base = defaultSlotConfig(capability, nowIso);
      const saved = storedSlots[capability];
      const secretKey = byokVaultSecretKey(capability);
      const hasApiKey = Boolean(this.cp.vault.getSecretMetadata(secretKey));
      slots[capability] = {
        capability,
        mode: saved?.mode === "byok" ? "byok" : "gateway",
        gatewayModel: typeof saved?.gatewayModel === "string" ? saved.gatewayModel : null,
        gatewayResolution:
          typeof saved?.gatewayResolution === "string" ? saved.gatewayResolution : null,
        gatewayDuration:
          typeof saved?.gatewayDuration === "number" && Number.isFinite(saved.gatewayDuration)
            ? saved.gatewayDuration
            : null,
        byok: {
          baseUrl: typeof saved?.byok?.baseUrl === "string" ? saved.byok.baseUrl : "",
          model: typeof saved?.byok?.model === "string" ? saved.byok.model : "",
          endpointPath:
            typeof saved?.byok?.endpointPath === "string" && saved.byok.endpointPath.trim()
              ? saved.byok.endpointPath.trim()
              : null,
          authType:
            saved?.byok?.authType === "header" ||
            saved?.byok?.authType === "query" ||
            saved?.byok?.authType === "none"
              ? saved.byok.authType
              : "bearer",
          authHeaderName:
            typeof saved?.byok?.authHeaderName === "string" && saved.byok.authHeaderName.trim()
              ? saved.byok.authHeaderName.trim()
              : null,
          hasApiKey,
          apiKeySecretRef: hasApiKey ? `secret://${secretKey}` : null,
          defaultResolution:
            typeof saved?.byok?.defaultResolution === "string"
              ? saved.byok.defaultResolution
              : null,
          defaultDuration:
            typeof saved?.byok?.defaultDuration === "number" &&
            Number.isFinite(saved.byok.defaultDuration)
              ? saved.byok.defaultDuration
              : null,
          extraHeaders:
            saved?.byok?.extraHeaders && typeof saved.byok.extraHeaders === "object"
              ? saved.byok.extraHeaders
              : {},
          defaultParams:
            saved?.byok?.defaultParams && typeof saved.byok.defaultParams === "object"
              ? saved.byok.defaultParams
              : {},
        },
        updatedAt: typeof saved?.updatedAt === "string" ? saved.updatedAt : base.updatedAt,
      };
    }

    return {
      slots,
      gatewayUrl: this.getGatewayUrl(),
      webUrl: this.getWebUrl(),
    };
  }

  updateCapabilitySlotConfig(input: {
    readonly capability: BotvisCapabilityCode;
    readonly mode?: BotvisCapabilityChannelMode | undefined;
    readonly gatewayModel?: string | null | undefined;
    readonly gatewayResolution?: string | null | undefined;
    readonly gatewayDuration?: number | null | undefined;
    readonly byok?:
      | (Partial<BotvisByokSlotConfig> & {
          readonly apiKey?: string | undefined;
          readonly clearApiKey?: boolean | undefined;
        })
      | undefined;
  }): BotvisCapabilityConfigMap {
    if (!isCapabilityCode(input.capability)) {
      throw new BotvisGatewayError(
        "INVALID_CAPABILITY",
        `不支持的能力槽位：${input.capability}`,
        400,
      );
    }

    const current = this.getCapabilitiesConfig();
    const existing = current.slots[input.capability];
    const nowIso = this.now().toISOString();
    const secretKey = byokVaultSecretKey(input.capability);

    if (input.byok?.clearApiKey) {
      this.deleteInternalVaultSecret(secretKey);
    } else if (typeof input.byok?.apiKey === "string" && input.byok.apiKey.trim()) {
      this.upsertInternalVaultSecret(
        secretKey,
        `Botvis BYOK API Key (${input.capability})`,
        input.byok.apiKey.trim(),
      );
    }

    const nextByokBaseUrl =
      input.byok?.baseUrl !== undefined ? input.byok.baseUrl.trim() : existing.byok.baseUrl;
    if (nextByokBaseUrl) {
      try {
        const parsed = new URL(nextByokBaseUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          throw new Error("invalid protocol");
        }
      } catch {
        throw new BotvisGatewayError(
          "INVALID_BYOK_URL",
          "BYOK Base URL 必须是合法的 http(s) 地址",
          400,
        );
      }
    }

    const nextSlot: BotvisCapabilitySlotConfig = {
      capability: input.capability,
      mode: input.mode ?? existing.mode,
      gatewayModel:
        input.gatewayModel !== undefined ? input.gatewayModel || null : existing.gatewayModel,
      gatewayResolution:
        input.gatewayResolution !== undefined
          ? input.gatewayResolution || null
          : existing.gatewayResolution,
      gatewayDuration:
        input.gatewayDuration !== undefined ? input.gatewayDuration : existing.gatewayDuration,
      byok: {
        baseUrl: nextByokBaseUrl,
        model: input.byok?.model !== undefined ? input.byok.model.trim() : existing.byok.model,
        endpointPath:
          input.byok?.endpointPath !== undefined
            ? input.byok.endpointPath?.trim() || null
            : existing.byok.endpointPath,
        authType: (input.byok?.authType ?? existing.byok.authType) as BotvisByokAuthType,
        authHeaderName:
          input.byok?.authHeaderName !== undefined
            ? input.byok.authHeaderName?.trim() || null
            : existing.byok.authHeaderName,
        hasApiKey: Boolean(this.cp.vault.getSecretMetadata(secretKey)),
        apiKeySecretRef: this.cp.vault.getSecretMetadata(secretKey)
          ? `secret://${secretKey}`
          : null,
        defaultResolution:
          input.byok?.defaultResolution !== undefined
            ? input.byok.defaultResolution || null
            : existing.byok.defaultResolution,
        defaultDuration:
          input.byok?.defaultDuration !== undefined
            ? input.byok.defaultDuration
            : existing.byok.defaultDuration,
        extraHeaders: input.byok?.extraHeaders ?? existing.byok.extraHeaders ?? {},
        defaultParams: input.byok?.defaultParams ?? existing.byok.defaultParams ?? {},
      },
      updatedAt: nowIso,
    };

    const nextMap: Record<BotvisCapabilityCode, BotvisCapabilitySlotConfig> = {
      ...current.slots,
      [input.capability]: nextSlot,
    };
    this.cp.store.setMeta(META_CAPABILITIES_KEY, JSON.stringify(nextMap));
    return this.getCapabilitiesConfig();
  }

  private async registerGeneratedAssets(
    request: BotvisCapabilityInvokeRequest,
    model: string,
    data: Record<string, unknown>,
  ): Promise<BotAssetRecord[]> {
    if (request.autoRegisterAsset === false) return [];
    const outputs = extractMediaOutputsFromPayload(
      request.capability,
      model,
      request.params ?? {},
      data,
    );
    const created: BotAssetRecord[] = [];
    const assetsDir = this.cp.dataDirLayout.assetsDir;

    for (const out of outputs) {
      const assetId = `asset_${NodeCrypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
      let localPath: string | null = null;
      let relativePath: string | null = null;
      let byteSize = 0;
      let sha256: string | null = null;

      if (out.base64Data) {
        const cleaned = out.base64Data.replace(/^data:[^;]+;base64,/, "");
        const buf = Buffer.from(cleaned, "base64");
        const saved = this.cp.store.assets.saveManagedFile(assetsDir, {
          assetId,
          kind: out.kind,
          mimeType: out.mimeType,
          data: buf,
        });
        localPath = saved.localPath;
        relativePath = saved.relativePath;
        byteSize = saved.byteSize;
        sha256 = saved.sha256;
      } else if (out.contentText) {
        const buf = Buffer.from(out.contentText, "utf8");
        const saved = this.cp.store.assets.saveManagedFile(assetsDir, {
          assetId,
          kind: out.kind,
          mimeType: out.mimeType,
          data: buf,
        });
        localPath = saved.localPath;
        relativePath = saved.relativePath;
        byteSize = saved.byteSize;
        sha256 = saved.sha256;
      } else if (out.sourceUrl && /^https?:\/\//i.test(out.sourceUrl)) {
        // Best-effort download into local managed Asset Hub storage so offline preview & ZIP bundle work seamlessly.
        try {
          const mediaRes = await this.fetchImpl(out.sourceUrl);
          if (mediaRes.ok) {
            const arr = await mediaRes.arrayBuffer();
            if (arr.byteLength > 0 && arr.byteLength <= 50 * 1024 * 1024) {
              const saved = this.cp.store.assets.saveManagedFile(assetsDir, {
                assetId,
                kind: out.kind,
                mimeType: mediaRes.headers.get("content-type") || out.mimeType,
                data: Buffer.from(arr),
              });
              localPath = saved.localPath;
              relativePath = saved.relativePath;
              byteSize = saved.byteSize;
              sha256 = saved.sha256;
            }
          }
        } catch {
          // Keep sourceUrl even if remote media fetch isn't reachable during tests/offline runs.
        }
      }

      const record = this.cp.store.assets.createAsset({
        id: assetId,
        title: out.title,
        kind: out.kind,
        status: "draft",
        mimeType: out.mimeType,
        botId: request.botId ?? null,
        conversationId: request.conversationId ?? null,
        messageId: request.messageId ?? null,
        runId: request.runId ?? null,
        parentAssetId: request.parentAssetId ?? null,
        capabilityCode: request.capability,
        modelCode: model,
        sourceUrl: out.sourceUrl ?? null,
        localPath,
        relativePath,
        byteSize,
        sha256,
        contentText: out.contentText ?? null,
        tags: [request.capability, model].filter(Boolean),
        metadata: {
          ...out.metadata,
          prompt: typeof request.params?.prompt === "string" ? request.params.prompt : undefined,
        },
      });
      created.push(record);
      this.cp.publishDomainEvent("asset", record.id, "asset.created", { asset: record });
    }
    return created;
  }

  private async invokeByok(
    request: BotvisCapabilityInvokeRequest,
    slot: BotvisCapabilitySlotConfig,
  ): Promise<BotvisCapabilityInvokeResponse> {
    const byok = slot.byok;
    if (!byok.baseUrl.trim()) {
      throw new BotvisGatewayError(
        "BYOK_NOT_CONFIGURED",
        `能力「${request.capability}」当前处于 BYOK 模式，但尚未填写 Base URL。请前往「设置 → 账号与连接器」完善配置。`,
        400,
      );
    }

    const apiKey = this.resolveInternalVaultSecret(byokVaultSecretKey(request.capability));
    if (byok.authType !== "none" && !apiKey) {
      throw new BotvisGatewayError(
        "BYOK_KEY_MISSING",
        `能力「${request.capability}」当前处于 BYOK 模式，但尚未在本地密钥库保存 API Key。`,
        400,
      );
    }

    const model = request.model?.trim() || byok.model.trim() || "default";
    const resolution = request.resolution ?? byok.defaultResolution ?? null;
    const duration = request.duration ?? byok.defaultDuration ?? null;
    const endpointPath = byok.endpointPath?.trim() || defaultByokEndpointPath(request.capability);
    let targetUrl = joinUrlPath(byok.baseUrl, endpointPath);

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...byok.extraHeaders,
    };

    if (apiKey) {
      if (byok.authType === "bearer") {
        headers.Authorization = `Bearer ${apiKey}`;
      } else if (byok.authType === "header") {
        headers[byok.authHeaderName || "X-API-Key"] = apiKey;
      } else if (byok.authType === "query") {
        const parsed = new URL(targetUrl);
        parsed.searchParams.set(byok.authHeaderName || "api_key", apiKey);
        targetUrl = parsed.toString();
      }
    }

    const mergedParams: Record<string, unknown> = {
      ...byok.defaultParams,
      ...request.params,
    };

    let bodyObj: Record<string, unknown>;
    if (request.capability === "image.generate") {
      bodyObj = {
        model,
        prompt: mergedParams.prompt,
        ...(resolution ? { size: resolution } : {}),
        ...mergedParams,
      };
    } else if (request.capability === "model.standard") {
      bodyObj = {
        model,
        ...mergedParams,
      };
    } else {
      bodyObj = {
        model,
        ...(resolution ? { resolution } : {}),
        ...(duration !== null ? { duration } : {}),
        ...mergedParams,
      };
    }

    const res = await this.fetchImpl(targetUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(bodyObj),
    });
    const payload = parseJsonObject(await res.text());
    if (!res.ok) {
      throw new BotvisGatewayError(
        String(payload.code ?? "BYOK_UPSTREAM_ERROR"),
        `自定义 BYOK 通道调用失败（HTTP ${res.status}）：${String(payload.error ?? payload.message ?? "请检查 Base URL、模型名与 API Key")}`,
        res.status,
        payload,
      );
    }

    const requestId = `byok_${NodeCrypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const registeredAssets = await this.registerGeneratedAssets(request, model, payload);

    return {
      ok: true,
      mode: "byok",
      requestId,
      capability: request.capability,
      model,
      resolution,
      duration,
      channelCode: "byok",
      chargedCredits: 0,
      remainingCredits: null,
      data: payload,
      registeredAssets,
    };
  }

  async invokeCapability(
    request: BotvisCapabilityInvokeRequest,
  ): Promise<BotvisCapabilityInvokeResponse> {
    if (!isCapabilityCode(request.capability)) {
      throw new BotvisGatewayError(
        "INVALID_CAPABILITY",
        `不支持的能力：${request.capability}`,
        400,
      );
    }

    const config = this.getCapabilitiesConfig();
    const slot = config.slots[request.capability];
    const activeMode: BotvisCapabilityChannelMode = request.modeOverride ?? slot.mode;

    if (activeMode === "byok") {
      return await this.invokeByok(request, slot);
    }

    const model = request.model?.trim() || slot.gatewayModel || undefined;
    const resolution = request.resolution?.trim() || slot.gatewayResolution || undefined;
    const duration = request.duration ?? slot.gatewayDuration ?? undefined;
    const idempotencyKey = request.idempotencyKey?.trim() || `botvis-${NodeCrypto.randomUUID()}`;

    const webUrl = this.getWebUrl();
    const { response, payload } = await this.fetchGatewayAuthenticated("/v1/invoke", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        capability: request.capability,
        ...(model ? { model } : {}),
        ...(resolution ? { resolution } : {}),
        ...(duration !== undefined ? { duration } : {}),
        params: request.params ?? {},
      }),
    });

    if (!response.ok) {
      const code = String(payload.code ?? "GATEWAY_INVOKE_FAILED");
      const message = buildFriendlyGatewayErrorMessage({
        status: response.status,
        code,
        rawMessage: String(payload.error ?? "Gateway capability call failed"),
        webUrl,
        details: payload,
      });
      if (typeof payload.remainingCredits === "number") {
        const stored = this.readStoredSession();
        if (stored.wallet) {
          this.writeStoredSession({
            ...stored,
            wallet: {
              ...stored.wallet,
              balanceCredits: payload.remainingCredits,
              updatedAt: this.now().toISOString(),
            },
          });
        }
      }
      throw new BotvisGatewayError(code, message, response.status, payload);
    }

    const resolvedModel = String(payload.model ?? model ?? "default");
    const resolvedResolution =
      typeof payload.resolution === "string" ? payload.resolution : (resolution ?? null);
    const resolvedDuration =
      typeof payload.duration === "number" ? payload.duration : (duration ?? null);
    const chargedCredits = Number(payload.chargedCredits ?? 0);
    const remainingCredits =
      typeof payload.remainingCredits === "number" ? payload.remainingCredits : null;

    if (remainingCredits !== null) {
      const stored = this.readStoredSession();
      if (stored.wallet) {
        this.writeStoredSession({
          ...stored,
          wallet: {
            ...stored.wallet,
            balanceCredits: remainingCredits,
            lifetimeSpent: stored.wallet.lifetimeSpent + chargedCredits,
            spentTodayCredits: stored.wallet.spentTodayCredits + chargedCredits,
            updatedAt: this.now().toISOString(),
          },
          lastSyncedAt: this.now().toISOString(),
        });
      }
    }

    const dataObj =
      payload.data && typeof payload.data === "object" && !Array.isArray(payload.data)
        ? (payload.data as Record<string, unknown>)
        : {};
    const registeredAssets = await this.registerGeneratedAssets(request, resolvedModel, dataObj);

    return {
      ok: true,
      mode: "gateway",
      requestId: String(payload.requestId ?? idempotencyKey),
      capability: request.capability,
      model: resolvedModel,
      resolution: resolvedResolution,
      duration: resolvedDuration,
      channelCode: typeof payload.channelCode === "string" ? payload.channelCode : null,
      chargedCredits,
      remainingCredits,
      data: dataObj,
      registeredAssets,
    };
  }

  getLocalBotStoreLinks(): LocalBotStoreLink[] {
    const raw = this.cp.store.getMeta(META_BOT_STORE_LINKS_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((item): item is LocalBotStoreLink =>
        Boolean(
          item &&
          typeof item === "object" &&
          typeof (item as LocalBotStoreLink).botId === "string" &&
          typeof (item as LocalBotStoreLink).slug === "string",
        ),
      );
    } catch {
      return [];
    }
  }

  private upsertLocalBotStoreLink(link: LocalBotStoreLink): void {
    const existing = this.getLocalBotStoreLinks().filter(
      (item) => !(item.botId === link.botId && item.slug === link.slug && item.role === link.role),
    );
    existing.push(link);
    this.cp.store.setMeta(META_BOT_STORE_LINKS_KEY, JSON.stringify(existing));
  }

  private removeLocalBotStoreLinksBySlugOrId(slugOrId: string): void {
    const next = this.getLocalBotStoreLinks().filter(
      (item) => item.slug !== slugOrId && item.listingId !== slugOrId,
    );
    this.cp.store.setMeta(META_BOT_STORE_LINKS_KEY, JSON.stringify(next));
  }

  private buildTemplatePayloadFromBot(
    bot: BotProfile,
    overrides?: {
      readonly highlights?: string[] | undefined;
      readonly linkedCapabilities?: BotvisCapabilityCode[] | undefined;
    },
  ): Record<string, unknown> {
    return {
      instructions: bot.instructions ?? "",
      chatIntro: bot.chatIntro ?? null,
      starterPrompts: bot.starterPrompts ?? [],
      highlights: overrides?.highlights ?? [],
      linkedCapabilities: overrides?.linkedCapabilities ?? [],
      defaultProvider: bot.defaultProvider ?? "codex",
      defaultModel: bot.defaultModel ?? "",
      permissionMode: bot.permissionMode ?? "workspace_write",
      memoryPolicy: bot.memoryPolicy ?? {
        autoRecordRoutineFacts: true,
        confirmOnConflictUpdate: true,
        confirmOnForget: true,
        confirmOnCrossProjectPromote: true,
      },
      toolWhitelist:
        Array.isArray(bot.toolWhitelist) && bot.toolWhitelist.length > 0
          ? bot.toolWhitelist
          : [...BOT_TOOL_NAMES],
      suggestedTags: bot.tags ?? [],
    };
  }

  async listCloudBotStoreListings(opts?: {
    readonly query?: string | undefined;
    readonly category?: string | undefined;
    readonly limit?: number | undefined;
  }): Promise<CloudBotStoreListResult> {
    const localLinks = this.getLocalBotStoreLinks();
    const gatewayUrl = this.getGatewayUrl();
    const params = new URLSearchParams();
    if (opts?.query?.trim()) params.set("query", opts.query.trim());
    if (opts?.category?.trim() && opts.category !== "all") {
      params.set("category", opts.category.trim());
    }
    if (opts?.limit) params.set("limit", String(opts.limit));
    const qs = params.toString();
    const path = `/v1/bot-store/bots${qs ? `?${qs}` : ""}`;

    try {
      const headers = new Headers({ Accept: "application/json" });
      if (this.getAccountState().connected) {
        try {
          const token = await this.resolveGatewayBearerToken(false);
          headers.set("Authorization", `Bearer ${token}`);
        } catch {
          // Proceed anonymously if token refresh fails; public store browsing still works.
        }
      }
      const response = await this.fetchImpl(`${gatewayUrl}${path}`, {
        method: "GET",
        headers,
      });
      const payload = parseJsonObject(await response.text());
      if (!response.ok) {
        return {
          items: [],
          total: 0,
          localLinks,
          remoteError: String(payload.error ?? `HTTP ${response.status}`),
        };
      }
      const items = Array.isArray(payload.items) ? (payload.items as CloudBotStoreListing[]) : [];
      return {
        items,
        total: Number(payload.total ?? items.length),
        localLinks,
        remoteError: null,
      };
    } catch (error) {
      return {
        items: [],
        total: 0,
        localLinks,
        remoteError: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async getCloudBotStoreListing(slugOrId: string): Promise<{
    readonly listing: CloudBotStoreListing;
    readonly versions: CloudBotStoreVersion[];
  }> {
    const gatewayUrl = this.getGatewayUrl();
    const headers = new Headers({ Accept: "application/json" });
    if (this.getAccountState().connected) {
      try {
        const token = await this.resolveGatewayBearerToken(false);
        headers.set("Authorization", `Bearer ${token}`);
      } catch {
        // Fallback to public fetch
      }
    }
    const response = await this.fetchImpl(
      `${gatewayUrl}/v1/bot-store/bots/${encodeURIComponent(slugOrId)}`,
      { method: "GET", headers },
    );
    const payload = parseJsonObject(await response.text());
    if (!response.ok || !payload.listing) {
      throw new BotvisGatewayError(
        String(payload.code ?? "BOT_STORE_FETCH_FAILED"),
        String(payload.error ?? `Failed to load Bot Store listing (${response.status})`),
        response.status,
        payload,
      );
    }
    return {
      listing: payload.listing as CloudBotStoreListing,
      versions: Array.isArray(payload.versions) ? (payload.versions as CloudBotStoreVersion[]) : [],
    };
  }

  async publishBotToCloudStore(input: CloudBotStorePublishInput): Promise<{
    readonly listing: CloudBotStoreListing;
    readonly version: CloudBotStoreVersion;
  }> {
    const bot = this.cp.store.getBot(input.botId);
    if (!bot) {
      throw new BotvisGatewayError("BOT_NOT_FOUND", `Local Bot "${input.botId}" not found`, 404);
    }
    const templatePayload = this.buildTemplatePayloadFromBot(bot, {
      highlights: input.highlights,
      linkedCapabilities: input.linkedCapabilities,
    });
    const body = {
      ...(input.slug?.trim() ? { slug: input.slug.trim().toLowerCase() } : {}),
      name: (input.name?.trim() || bot.name).trim(),
      customRoleLabel: (input.customRoleLabel?.trim() || bot.customRoleLabel || "Bot").trim(),
      avatar: bot.avatar ?? "sparkles",
      category: input.category?.trim() || "general",
      kind: "single" as const,
      description: (
        input.description?.trim() ||
        bot.description ||
        `${bot.name} shared via Botvis Bot Store`
      ).trim(),
      overview: (input.overview?.trim() || bot.description || "").trim(),
      version: input.version?.trim() || "1.0.0",
      changelog: input.changelog?.trim() || "Initial release",
      templatePayload,
    };

    const { response, payload } = await this.fetchGatewayAuthenticated("/v1/bot-store/bots", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok || !payload.listing) {
      throw new BotvisGatewayError(
        String(payload.code ?? "BOT_STORE_PUBLISH_FAILED"),
        String(payload.error ?? `Failed to publish Bot (HTTP ${response.status})`),
        response.status,
        payload,
      );
    }
    const listing = payload.listing as CloudBotStoreListing;
    const version = payload.version as CloudBotStoreVersion;
    this.upsertLocalBotStoreLink({
      botId: bot.id,
      role: "published",
      listingId: listing.id,
      slug: listing.slug,
      version: listing.latestVersion,
      syncedAt: this.now().toISOString(),
    });
    return { listing, version };
  }

  async updateCloudBotStoreListing(
    slugOrId: string,
    input: CloudBotStoreUpdateInput,
  ): Promise<{
    readonly listing: CloudBotStoreListing;
    readonly version: CloudBotStoreVersion;
  }> {
    const bot = input.botId ? this.cp.store.getBot(input.botId) : null;
    const templatePayload = bot
      ? this.buildTemplatePayloadFromBot(bot, {
          highlights: input.highlights,
          linkedCapabilities: input.linkedCapabilities,
        })
      : undefined;

    const body: Record<string, unknown> = {};
    if (input.name?.trim()) body.name = input.name.trim();
    else if (bot?.name) body.name = bot.name;
    if (input.customRoleLabel !== undefined) body.customRoleLabel = input.customRoleLabel.trim();
    if (bot?.avatar) body.avatar = bot.avatar;
    if (input.category?.trim()) body.category = input.category.trim();
    if (input.description?.trim()) body.description = input.description.trim();
    else if (bot?.description) body.description = bot.description;
    if (input.overview !== undefined) body.overview = input.overview.trim();
    if (input.version?.trim()) body.version = input.version.trim();
    if (input.changelog?.trim()) body.changelog = input.changelog.trim();
    if (templatePayload) body.templatePayload = templatePayload;

    const { response, payload } = await this.fetchGatewayAuthenticated(
      `/v1/bot-store/bots/${encodeURIComponent(slugOrId)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    if (!response.ok || !payload.listing) {
      throw new BotvisGatewayError(
        String(payload.code ?? "BOT_STORE_UPDATE_FAILED"),
        String(payload.error ?? `Failed to update Bot Store listing (HTTP ${response.status})`),
        response.status,
        payload,
      );
    }
    const listing = payload.listing as CloudBotStoreListing;
    const version = payload.version as CloudBotStoreVersion;
    if (bot) {
      this.upsertLocalBotStoreLink({
        botId: bot.id,
        role: "published",
        listingId: listing.id,
        slug: listing.slug,
        version: listing.latestVersion,
        syncedAt: this.now().toISOString(),
      });
    }
    return { listing, version };
  }

  async deleteCloudBotStoreListing(slugOrId: string): Promise<{ ok: true }> {
    const { response, payload } = await this.fetchGatewayAuthenticated(
      `/v1/bot-store/bots/${encodeURIComponent(slugOrId)}`,
      { method: "DELETE" },
    );
    if (!response.ok) {
      throw new BotvisGatewayError(
        String(payload.code ?? "BOT_STORE_DELETE_FAILED"),
        String(payload.error ?? `Failed to delete Bot Store listing (HTTP ${response.status})`),
        response.status,
        payload,
      );
    }
    this.removeLocalBotStoreLinksBySlugOrId(slugOrId);
    return { ok: true };
  }

  async pullCloudBotStoreListing(
    slugOrId: string,
    opts?: { readonly updateExistingBotId?: string | undefined },
  ): Promise<CloudBotStorePullResult> {
    const gatewayUrl = this.getGatewayUrl();
    const response = await this.fetchImpl(
      `${gatewayUrl}/v1/bot-store/bots/${encodeURIComponent(slugOrId)}/pull`,
      {
        method: "POST",
        headers: { Accept: "application/json" },
      },
    );
    const payload = parseJsonObject(await response.text());
    if (!response.ok || !payload.listing) {
      throw new BotvisGatewayError(
        String(payload.code ?? "BOT_STORE_PULL_FAILED"),
        String(payload.error ?? `Failed to pull Bot from store (HTTP ${response.status})`),
        response.status,
        payload,
      );
    }

    const listing = payload.listing as CloudBotStoreListing;
    const tpl =
      payload.templatePayload &&
      typeof payload.templatePayload === "object" &&
      !Array.isArray(payload.templatePayload)
        ? (payload.templatePayload as Record<string, unknown>)
        : listing.templatePayload;

    const instructions =
      typeof tpl.instructions === "string" && tpl.instructions.trim()
        ? tpl.instructions
        : listing.description;
    const chatIntro = typeof tpl.chatIntro === "string" ? tpl.chatIntro : null;
    const starterPrompts = Array.isArray(tpl.starterPrompts)
      ? (tpl.starterPrompts as BotStarterPrompt[])
      : undefined;
    const suggestedTags = Array.isArray(tpl.suggestedTags)
      ? tpl.suggestedTags.filter((item): item is string => typeof item === "string")
      : [];
    const toolWhitelist = Array.isArray(tpl.toolWhitelist)
      ? tpl.toolWhitelist.filter((item): item is string => typeof item === "string")
      : [...BOT_TOOL_NAMES];
    const permissionMode = (
      typeof tpl.permissionMode === "string" ? tpl.permissionMode : "workspace_write"
    ) as PermissionMode;

    // If caller wants to update an already-installed Bot (or an existing link matches this slug)
    const existingLink = this.getLocalBotStoreLinks().find(
      (l) =>
        l.role === "installed" &&
        (l.slug === listing.slug || l.listingId === listing.id) &&
        (!opts?.updateExistingBotId || l.botId === opts.updateExistingBotId),
    );
    const targetBotId = opts?.updateExistingBotId ?? existingLink?.botId;
    const existingBot = targetBotId ? this.cp.store.getBot(targetBotId) : null;

    let bot: BotProfile;
    let action: "installed" | "updated";
    if (existingBot) {
      bot = this.cp.updateBot(existingBot.id, {
        name: listing.name,
        customRoleLabel: listing.customRoleLabel || existingBot.customRoleLabel,
        avatar: listing.avatar || existingBot.avatar,
        description: listing.description,
        instructions,
        chatIntro,
        starterPrompts,
        permissionMode,
        toolWhitelist,
        tags: [...new Set([...suggestedTags, `store:${listing.slug}`])],
      });
      action = "updated";
    } else {
      bot = this.cp.createBot({
        name: listing.name,
        customRoleLabel: listing.customRoleLabel || "Bot",
        avatar: listing.avatar || "sparkles",
        description: listing.description,
        instructions,
        chatIntro,
        starterPrompts,
        projectScope: { mode: "all" },
        defaultProvider: typeof tpl.defaultProvider === "string" ? tpl.defaultProvider : undefined,
        defaultModel:
          typeof tpl.defaultModel === "string" && tpl.defaultModel ? tpl.defaultModel : undefined,
        permissionMode,
        toolWhitelist,
        tags: [...new Set([...suggestedTags, `store:${listing.slug}`])],
        enabled: true,
      });
      action = "installed";
    }

    this.upsertLocalBotStoreLink({
      botId: bot.id,
      role: "installed",
      listingId: listing.id,
      slug: listing.slug,
      version: listing.latestVersion,
      syncedAt: this.now().toISOString(),
    });

    return {
      listing,
      bot,
      action,
      installedVersion: listing.latestVersion,
    };
  }
}

export function resolveLocalFileIfExists(filePath: string): {
  readonly path: string;
  readonly bytes: Buffer;
} | null {
  const trimmed = filePath.trim();
  if (!trimmed) return null;
  const resolved = NodePath.resolve(trimmed);
  if (!NodeFS.existsSync(resolved)) return null;
  const stat = NodeFS.statSync(resolved);
  if (!stat.isFile()) return null;
  return { path: resolved, bytes: NodeFS.readFileSync(resolved) };
}
