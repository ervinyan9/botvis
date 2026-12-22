import * as NodeOS from "node:os";
import {
  GetTokenConnectError,
  NonNegativeInt,
  ProviderDriverKind,
  ProviderInstanceId,
  type GetTokenApiKeyOption,
  type GetTokenConnectAccountSummary,
  type GetTokenConnectCancelInput,
  type GetTokenConnectCancelResult,
  type GetTokenConnectImportInput,
  type GetTokenConnectImportResult,
  type GetTokenConnectPollInput,
  type GetTokenConnectPollResult,
  type GetTokenConnectStartInput,
  type GetTokenConnectStartResult,
  type GetTokenModelPreviewItem,
  type ProviderInstanceConfig,
  type ServerSettingsError,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { HttpClient, HttpClientRequest } from "effect/http";
import type * as ServerSettingsService from "../serverSettings.ts";
import {
  formatRelayBaseModelName,
  isClaudeModelSlug,
  parseGetTokenModelChannelsPayload,
  splitGetTokenModelsForProviders,
} from "./GetTokenModelCatalog.ts";

const DEFAULT_GETTOKEN_BASE_URL = "https://gettoken.dev";
const DEFAULT_POLL_INTERVAL_MS = 2_000;
const FLOW_TTL_MS = 15 * 60_000;
const REQUEST_TIMEOUT_MS = 15_000;
const INSTANCE_ID_MAX_CHARS = 64;

const CODEX_DRIVER = ProviderDriverKind.make("codex");
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");

interface RemoteBootstrapState {
  readonly userName?: string | undefined;
  readonly userEmail?: string | undefined;
  readonly gatewayBaseUrl: string;
  readonly apiKeys: ReadonlyArray<GetTokenApiKeyOption>;
  readonly recommendedApiKeyId: number;
}

interface CachedModelSplit {
  readonly codexModels: ReadonlyArray<GetTokenModelPreviewItem>;
  readonly claudeModels: ReadonlyArray<GetTokenModelPreviewItem>;
}

interface ActiveGetTokenConnectFlow {
  readonly flowId: string;
  readonly baseUrl: string;
  readonly remoteSessionId: string;
  readonly pollToken: string;
  readonly expiresAtMs: number;
  accessToken?: string;
  bootstrap?: RemoteBootstrapState;
  readonly modelsByApiKeyId: Map<number, CachedModelSplit>;
}

export interface GetTokenConnectFlowStore {
  readonly flows: Map<string, ActiveGetTokenConnectFlow>;
}

export interface ImportGetTokenProvidersDeps {
  readonly serverSettings: Pick<
    ServerSettingsService.ServerSettingsService["Service"],
    "getSettings" | "updateProviderInstance"
  >;
  readonly store?: GetTokenConnectFlowStore;
}

export function createGetTokenConnectFlowStore(): GetTokenConnectFlowStore {
  return { flows: new Map() };
}

const defaultFlowStore = createGetTokenConnectFlowStore();

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function positiveInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function formatEpochIso(ms: number): string {
  return DateTime.formatIso(DateTime.makeUnsafe(ms));
}

function resolveGetTokenBaseUrl(
  override?: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Effect.Effect<string, GetTokenConnectError> {
  const raw =
    nonEmptyString(override) ?? nonEmptyString(env.GETTOKEN_BASE_URL) ?? DEFAULT_GETTOKEN_BASE_URL;
  const parsed = URL.parse(raw);
  if (!parsed || !/^https?:$/.test(parsed.protocol)) {
    return Effect.fail(
      new GetTokenConnectError({
        code: "INVALID_BASE_URL",
        detail: `Invalid GetToken base URL: ${raw}`,
      }),
    );
  }
  const isLoopback = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !isLoopback) {
    return Effect.fail(
      new GetTokenConnectError({
        code: "INVALID_BASE_URL",
        detail: "GetToken base URL must use HTTPS unless targeting localhost.",
      }),
    );
  }
  return Effect.succeed(parsed.toString().replace(/\/+$/, ""));
}

function extractApiErrorMessage(payload: unknown): string | undefined {
  if (!isRecord(payload)) return undefined;
  if (isRecord(payload.error)) {
    return nonEmptyString(payload.error.message);
  }
  return nonEmptyString(payload.message);
}

function unwrapApiData(payload: unknown): Record<string, unknown> | undefined {
  if (!isRecord(payload)) return undefined;
  if (isRecord(payload.data)) return payload.data;
  return payload;
}

const executeJsonRequest = Effect.fn("GetTokenConnect.executeJsonRequest")(function* (
  request: HttpClientRequest.HttpClientRequest,
  errorPrefix: string,
): Effect.fn.Return<
  { readonly status: number; readonly payload: unknown },
  GetTokenConnectError,
  HttpClient.HttpClient
> {
  const http = yield* HttpClient.HttpClient;
  const response = yield* http.execute(request).pipe(
    Effect.timeoutOption(Duration.millis(REQUEST_TIMEOUT_MS)),
    Effect.mapError(
      (cause) =>
        new GetTokenConnectError({
          code: "UPSTREAM_UNAVAILABLE",
          detail: `${errorPrefix}: ${cause instanceof Error ? cause.message : String(cause)}`,
        }),
    ),
    Effect.flatMap(
      Option.match({
        onSome: (res) => Effect.succeed(res),
        onNone: () =>
          Effect.fail(
            new GetTokenConnectError({
              code: "UPSTREAM_UNAVAILABLE",
              detail: `${errorPrefix}: request timed out.`,
            }),
          ),
      }),
    ),
  );

  const payload = yield* response.json.pipe(Effect.orElseSucceed(() => undefined));
  return { status: response.status, payload };
});

function pruneExpiredFlows(store: GetTokenConnectFlowStore, nowMs: number) {
  for (const [id, flow] of store.flows) {
    if (flow.expiresAtMs <= nowMs) {
      store.flows.delete(id);
    }
  }
}

function allocateRelayInstanceId(
  driver: ProviderDriverKind,
  seed: string,
  usedIds: Set<string>,
  fallbackToken: string,
): ProviderInstanceId {
  const slug = seed
    .replace(/[^a-zA-Z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  const base = `${driver}_${slug || "gettoken"}`.slice(0, INSTANCE_ID_MAX_CHARS);
  if (!usedIds.has(base)) {
    usedIds.add(base);
    return ProviderInstanceId.make(base);
  }
  for (let suffix = 2; suffix < 10_000; suffix++) {
    const suffixText = `_${suffix}`;
    const candidate = `${base.slice(0, INSTANCE_ID_MAX_CHARS - suffixText.length)}${suffixText}`;
    if (!usedIds.has(candidate)) {
      usedIds.add(candidate);
      return ProviderInstanceId.make(candidate);
    }
  }
  const randomSuffix = fallbackToken.replaceAll("-", "").slice(0, 6);
  const fallback = `${driver}_gettoken_${randomSuffix}`.slice(0, INSTANCE_ID_MAX_CHARS);
  usedIds.add(fallback);
  return ProviderInstanceId.make(fallback);
}

function parseBootstrapPayload(payload: unknown): RemoteBootstrapState | undefined {
  const data = unwrapApiData(payload);
  if (!data) return undefined;
  const user = isRecord(data.user) ? data.user : undefined;
  const gateway = isRecord(data.gateway) ? data.gateway : undefined;
  const gatewayBaseUrl = nonEmptyString(gateway?.baseUrl)?.replace(/\/+$/, "");
  if (!gatewayBaseUrl) return undefined;

  const rawKeys = Array.isArray(data.apiKeys) ? data.apiKeys : [];
  const apiKeys: GetTokenApiKeyOption[] = [];
  for (const rawKey of rawKeys) {
    if (!isRecord(rawKey)) continue;
    const id = positiveInt(rawKey.id);
    if (id === undefined) continue;
    apiKeys.push({
      id: NonNegativeInt.make(id),
      name: nonEmptyString(rawKey.name) ?? `API Key #${id}`,
      masked: nonEmptyString(rawKey.masked) ?? "••••••••",
      isDefault: rawKey.isDefault === true,
    });
  }
  const recommendedApiKeyId =
    positiveInt(data.recommendedApiKeyId) ??
    apiKeys.find((item) => item.isDefault)?.id ??
    apiKeys[0]?.id;
  if (recommendedApiKeyId === undefined) return undefined;

  return {
    ...(nonEmptyString(user?.name) ? { userName: nonEmptyString(user?.name) } : {}),
    ...(nonEmptyString(user?.email) ? { userEmail: nonEmptyString(user?.email) } : {}),
    gatewayBaseUrl,
    apiKeys,
    recommendedApiKeyId,
  };
}

function parseFallbackOpenAiModels(payload: unknown): CachedModelSplit {
  if (!isRecord(payload)) return { codexModels: [], claudeModels: [] };
  const rawItems = Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(payload.models)
      ? payload.models
      : [];
  const codexModels: GetTokenModelPreviewItem[] = [];
  const claudeModels: GetTokenModelPreviewItem[] = [];
  const seen = new Set<string>();

  for (const item of rawItems) {
    if (!isRecord(item)) continue;
    const slug = nonEmptyString(item.id) ?? nonEmptyString(item.slug);
    if (!slug) continue;
    const key = slug.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const platform = nonEmptyString(item.platform)?.toLowerCase() ?? "";
    const preview: GetTokenModelPreviewItem = {
      slug,
      name:
        nonEmptyString(item.display_name) ??
        nonEmptyString(item.name) ??
        formatRelayBaseModelName(slug),
      isDefaultChannel: !slug.includes("/"),
      platform,
    };
    if (isClaudeModelSlug(slug, platform)) {
      claudeModels.push(preview);
    } else {
      codexModels.push(preview);
    }
  }

  return { codexModels, claudeModels };
}

const fetchDesktopBootstrap = Effect.fn("GetTokenConnect.fetchDesktopBootstrap")(function* (
  baseUrl: string,
  accessToken: string,
): Effect.fn.Return<RemoteBootstrapState, GetTokenConnectError, HttpClient.HttpClient> {
  const request = HttpClientRequest.get(`${baseUrl}/api/desktop/bootstrap`).pipe(
    HttpClientRequest.setHeader("accept", "application/json"),
    HttpClientRequest.setHeader("authorization", `Bearer ${accessToken}`),
  );
  const { status, payload } = yield* executeJsonRequest(
    request,
    "Failed to load GetToken account info",
  );
  if (status < 200 || status >= 300) {
    return yield* new GetTokenConnectError({
      code: "UPSTREAM_UNAVAILABLE",
      detail: extractApiErrorMessage(payload) ?? `GetToken bootstrap failed (HTTP ${status}).`,
    });
  }
  const parsed = parseBootstrapPayload(payload);
  if (!parsed) {
    return yield* new GetTokenConnectError({
      code: "NO_API_KEY",
      detail: "GetToken account returned no usable API key or gateway endpoint.",
    });
  }
  return parsed;
});

const fetchDesktopCredential = Effect.fn("GetTokenConnect.fetchDesktopCredential")(function* (
  baseUrl: string,
  accessToken: string,
  apiKeyId: number,
): Effect.fn.Return<
  { readonly apiKey: string; readonly gatewayBaseUrl: string },
  GetTokenConnectError,
  HttpClient.HttpClient
> {
  const request = HttpClientRequest.post(`${baseUrl}/api/desktop/bootstrap/credential`).pipe(
    HttpClientRequest.setHeader("accept", "application/json"),
    HttpClientRequest.setHeader("authorization", `Bearer ${accessToken}`),
    HttpClientRequest.bodyJsonUnsafe({ apiKeyId }),
  );
  const { status, payload } = yield* executeJsonRequest(
    request,
    "Failed to fetch GetToken API key",
  );
  if (status < 200 || status >= 300) {
    return yield* new GetTokenConnectError({
      code: "UPSTREAM_UNAVAILABLE",
      detail:
        extractApiErrorMessage(payload) ?? `GetToken credential request failed (HTTP ${status}).`,
    });
  }
  const data = unwrapApiData(payload);
  const credential = isRecord(data?.credential) ? data.credential : undefined;
  const apiKey = nonEmptyString(credential?.apiKey);
  const gatewayBaseUrl = nonEmptyString(credential?.baseUrl)?.replace(/\/+$/, "");
  if (!apiKey || !gatewayBaseUrl) {
    return yield* new GetTokenConnectError({
      code: "NO_API_KEY",
      detail: "GetToken did not return a valid API key credential.",
    });
  }
  return { apiKey, gatewayBaseUrl };
});

const fetchModelsForApiKey = Effect.fn("GetTokenConnect.fetchModelsForApiKey")(function* (
  flow: ActiveGetTokenConnectFlow,
  apiKeyId: number,
): Effect.fn.Return<CachedModelSplit, GetTokenConnectError, HttpClient.HttpClient> {
  const cached = flow.modelsByApiKeyId.get(apiKeyId);
  if (cached) return cached;

  const accessToken = flow.accessToken;
  if (!accessToken) {
    return { codexModels: [], claudeModels: [] };
  }

  const request = HttpClientRequest.get(
    `${flow.baseUrl}/api/desktop/model-channels?apiKeyId=${encodeURIComponent(String(apiKeyId))}`,
  ).pipe(
    HttpClientRequest.setHeader("accept", "application/json"),
    HttpClientRequest.setHeader("authorization", `Bearer ${accessToken}`),
  );
  const { status, payload } = yield* executeJsonRequest(
    request,
    "Failed to load GetToken model catalog",
  ).pipe(Effect.orElseSucceed(() => ({ status: 0, payload: undefined })));

  if (status >= 200 && status < 300) {
    const parsedChannels = parseGetTokenModelChannelsPayload(payload);
    if (parsedChannels && parsedChannels.length > 0) {
      const split = splitGetTokenModelsForProviders(parsedChannels);
      flow.modelsByApiKeyId.set(apiKeyId, split);
      return split;
    }
  }

  // Graceful fallback to gateway /v1/models when model-channels is unavailable.
  const credential = yield* fetchDesktopCredential(flow.baseUrl, accessToken, apiKeyId).pipe(
    Effect.option,
  );
  if (Option.isSome(credential)) {
    const gatewayModelsUrl = `${credential.value.gatewayBaseUrl.replace(/\/v1$/i, "")}/v1/models`;
    const gatewayRequest = HttpClientRequest.get(gatewayModelsUrl).pipe(
      HttpClientRequest.setHeader("accept", "application/json"),
      HttpClientRequest.setHeader("authorization", `Bearer ${credential.value.apiKey}`),
    );
    const fallbackResult = yield* executeJsonRequest(
      gatewayRequest,
      "Failed to load GetToken gateway models",
    ).pipe(Effect.orElseSucceed(() => ({ status: 0, payload: undefined })));
    if (fallbackResult.status >= 200 && fallbackResult.status < 300) {
      const split = parseFallbackOpenAiModels(fallbackResult.payload);
      flow.modelsByApiKeyId.set(apiKeyId, split);
      return split;
    }
  }

  const empty: CachedModelSplit = { codexModels: [], claudeModels: [] };
  flow.modelsByApiKeyId.set(apiKeyId, empty);
  return empty;
});

export const startGetTokenConnect = Effect.fn("GetTokenConnect.start")(function* (
  input: GetTokenConnectStartInput,
  options?: {
    readonly store?: GetTokenConnectFlowStore;
    readonly env?: NodeJS.ProcessEnv;
  },
): Effect.fn.Return<
  GetTokenConnectStartResult,
  GetTokenConnectError,
  HttpClient.HttpClient | SecureRandom.SecureRandom
> {
  const store = options?.store ?? defaultFlowStore;
  const nowMs = yield* Clock.currentTimeMillis;
  pruneExpiredFlows(store, nowMs);

  const baseUrl = yield* resolveGetTokenBaseUrl(input.baseUrl, options?.env);
  const deviceName =
    nonEmptyString(input.deviceName) ?? (NodeOS.hostname().trim() || "Botvis Desktop");

  const request = HttpClientRequest.post(`${baseUrl}/api/desktop/connect/sessions`).pipe(
    HttpClientRequest.setHeader("accept", "application/json"),
    HttpClientRequest.bodyJsonUnsafe({
      clientName: "Botvis",
      deviceName,
    }),
  );

  const { status, payload } = yield* executeJsonRequest(
    request,
    "Could not start GetToken login session",
  );
  if (status < 200 || status >= 300) {
    return yield* new GetTokenConnectError({
      code: "UPSTREAM_UNAVAILABLE",
      detail:
        extractApiErrorMessage(payload) ??
        `GetToken login endpoint returned HTTP ${status}. Ensure GetToken has deployed external client connect support.`,
    });
  }

  const data = unwrapApiData(payload);
  const remoteSessionId = nonEmptyString(data?.sessionId);
  const pollToken = nonEmptyString(data?.pollToken);
  const authorizeUrl = nonEmptyString(data?.authorizeUrl);
  const expiresAt = nonEmptyString(data?.expiresAt) ?? formatEpochIso(nowMs + FLOW_TTL_MS);
  const pollIntervalMs = positiveInt(data?.pollIntervalMs) ?? DEFAULT_POLL_INTERVAL_MS;

  if (!remoteSessionId || !pollToken || !authorizeUrl) {
    return yield* new GetTokenConnectError({
      code: "UPSTREAM_UNAVAILABLE",
      detail: "GetToken returned an incomplete login session response.",
    });
  }

  const parsedExpiresAtMs = Date.parse(expiresAt);
  const expiresAtMs = Number.isFinite(parsedExpiresAtMs)
    ? Math.max(parsedExpiresAtMs, nowMs + 60_000)
    : nowMs + FLOW_TTL_MS;

  const random = yield* SecureRandom.SecureRandom;
  const flowId = yield* random.uuidV4();
  store.flows.set(flowId, {
    flowId,
    baseUrl,
    remoteSessionId,
    pollToken,
    expiresAtMs,
    modelsByApiKeyId: new Map(),
  });

  return {
    flowId,
    authorizeUrl,
    expiresAt,
    pollIntervalMs: NonNegativeInt.make(pollIntervalMs),
  };
});

export const pollGetTokenConnect = Effect.fn("GetTokenConnect.poll")(function* (
  input: GetTokenConnectPollInput,
  options?: { readonly store?: GetTokenConnectFlowStore },
): Effect.fn.Return<GetTokenConnectPollResult, GetTokenConnectError, HttpClient.HttpClient> {
  const store = options?.store ?? defaultFlowStore;
  const nowMs = yield* Clock.currentTimeMillis;
  pruneExpiredFlows(store, nowMs);

  const flow = store.flows.get(input.flowId);
  if (!flow) {
    return { status: "expired" as const };
  }

  if (!flow.accessToken) {
    const request = HttpClientRequest.get(
      `${flow.baseUrl}/api/desktop/connect/sessions/${encodeURIComponent(flow.remoteSessionId)}`,
    ).pipe(
      HttpClientRequest.setHeader("accept", "application/json"),
      HttpClientRequest.setHeader("x-connect-poll-token", flow.pollToken),
    );
    const { status, payload } = yield* executeJsonRequest(
      request,
      "Failed to check GetToken login status",
    );
    if (status === 404 || status === 410) {
      store.flows.delete(flow.flowId);
      return { status: "expired" as const };
    }
    if (status < 200 || status >= 300) {
      return yield* new GetTokenConnectError({
        code: "UPSTREAM_UNAVAILABLE",
        detail: extractApiErrorMessage(payload) ?? `GetToken poll request failed (HTTP ${status}).`,
      });
    }

    const data = unwrapApiData(payload);
    const remoteStatus = nonEmptyString(data?.status);
    if (remoteStatus === "pending") {
      return {
        status: "pending" as const,
        expiresAt: nonEmptyString(data?.expiresAt) ?? formatEpochIso(flow.expiresAtMs),
      };
    }
    if (remoteStatus === "denied") {
      store.flows.delete(flow.flowId);
      return { status: "denied" as const };
    }
    if (remoteStatus === "expired") {
      store.flows.delete(flow.flowId);
      return { status: "expired" as const };
    }
    if (remoteStatus === "approved") {
      const accessToken = nonEmptyString(data?.accessToken);
      if (!accessToken) {
        return yield* new GetTokenConnectError({
          code: "UPSTREAM_UNAVAILABLE",
          detail: "GetToken approved the login but did not return an access token.",
        });
      }
      flow.accessToken = accessToken;
    } else {
      return yield* new GetTokenConnectError({
        code: "UPSTREAM_UNAVAILABLE",
        detail: `Unexpected GetToken login status: ${remoteStatus ?? "unknown"}.`,
      });
    }
  }

  const bootstrap =
    flow.bootstrap ?? (yield* fetchDesktopBootstrap(flow.baseUrl, flow.accessToken));
  flow.bootstrap = bootstrap;

  const requestedApiKeyId =
    input.apiKeyId !== undefined && bootstrap.apiKeys.some((item) => item.id === input.apiKeyId)
      ? input.apiKeyId
      : bootstrap.recommendedApiKeyId;

  const models = yield* fetchModelsForApiKey(flow, requestedApiKeyId);

  const account: GetTokenConnectAccountSummary = {
    ...(bootstrap.userName ? { userName: bootstrap.userName } : {}),
    ...(bootstrap.userEmail ? { userEmail: bootstrap.userEmail } : {}),
    gatewayBaseUrl: bootstrap.gatewayBaseUrl,
    apiKeys: bootstrap.apiKeys,
    selectedApiKeyId: NonNegativeInt.make(requestedApiKeyId),
    codexModels: models.codexModels,
    claudeModels: models.claudeModels,
  };

  return {
    status: "approved" as const,
    account,
  };
});

export const importGetTokenProviders = Effect.fn("GetTokenConnect.importProviders")(function* (
  input: GetTokenConnectImportInput,
  deps: ImportGetTokenProvidersDeps,
): Effect.fn.Return<
  GetTokenConnectImportResult,
  GetTokenConnectError | ServerSettingsError,
  HttpClient.HttpClient | SecureRandom.SecureRandom
> {
  const store = deps.store ?? defaultFlowStore;
  const nowMs = yield* Clock.currentTimeMillis;
  pruneExpiredFlows(store, nowMs);

  if (!input.importCodex && !input.importClaude) {
    return yield* new GetTokenConnectError({
      code: "NOTHING_SELECTED",
      detail: "Select at least one provider (Codex or Claude Code) to import.",
    });
  }

  const flow = store.flows.get(input.flowId);
  if (!flow) {
    return yield* new GetTokenConnectError({
      code: "FLOW_EXPIRED",
      detail: "GetToken login session expired. Please sign in again.",
    });
  }
  if (!flow.accessToken) {
    return yield* new GetTokenConnectError({
      code: "FLOW_NOT_APPROVED",
      detail: "GetToken login has not been approved yet.",
    });
  }

  const bootstrap =
    flow.bootstrap ?? (yield* fetchDesktopBootstrap(flow.baseUrl, flow.accessToken));
  flow.bootstrap = bootstrap;

  const selectedApiKeyId =
    input.apiKeyId !== undefined && bootstrap.apiKeys.some((item) => item.id === input.apiKeyId)
      ? input.apiKeyId
      : bootstrap.recommendedApiKeyId;

  const [credential, models, currentSettings] = yield* Effect.all([
    fetchDesktopCredential(flow.baseUrl, flow.accessToken, selectedApiKeyId),
    fetchModelsForApiKey(flow, selectedApiKeyId),
    deps.serverSettings.getSettings,
  ]);

  const usedIds = new Set<string>([
    "codex",
    "claudeAgent",
    ...Object.keys(currentSettings.providerInstances ?? {}),
  ]);

  const random = yield* SecureRandom.SecureRandom;
  let codexInstanceId: ProviderInstanceId | undefined;
  let claudeInstanceId: ProviderInstanceId | undefined;

  if (input.importCodex) {
    const displayName = input.codexDisplayName?.trim() || "GetToken";
    const instanceId = allocateRelayInstanceId(
      CODEX_DRIVER,
      "gettoken",
      usedIds,
      yield* random.uuidV4(),
    );
    const instance: ProviderInstanceConfig = {
      driver: CODEX_DRIVER,
      enabled: true,
      displayName,
      config: {
        setupMode: "existing",
        apiBaseUrl: credential.gatewayBaseUrl,
        customEndpointModelFilter: "non-claude",
        relayProvider: "gettoken",
      },
      environment: [
        {
          name: "OPENAI_API_KEY",
          value: credential.apiKey,
          sensitive: true,
        },
      ],
    };
    yield* deps.serverSettings.updateProviderInstance({
      operation: "create",
      instanceId,
      instance,
    });
    codexInstanceId = instanceId;
  }

  if (input.importClaude) {
    const displayName = input.claudeDisplayName?.trim() || "GetToken";
    const instanceId = allocateRelayInstanceId(
      CLAUDE_DRIVER,
      "gettoken",
      usedIds,
      yield* random.uuidV4(),
    );
    const instance: ProviderInstanceConfig = {
      driver: CLAUDE_DRIVER,
      enabled: true,
      displayName,
      config: {
        apiBaseUrl: credential.gatewayBaseUrl,
        customEndpointModelFilter: "claude-only",
        relayProvider: "gettoken",
      },
      environment: [
        {
          name: "ANTHROPIC_AUTH_TOKEN",
          value: credential.apiKey,
          sensitive: true,
        },
      ],
    };
    yield* deps.serverSettings.updateProviderInstance({
      operation: "create",
      instanceId,
      instance,
    });
    claudeInstanceId = instanceId;
  }

  // Drop tokens from memory immediately after importing.
  store.flows.delete(flow.flowId);

  return {
    ...(codexInstanceId ? { codexInstanceId } : {}),
    ...(claudeInstanceId ? { claudeInstanceId } : {}),
    codexModelCount: NonNegativeInt.make(input.importCodex ? models.codexModels.length : 0),
    claudeModelCount: NonNegativeInt.make(input.importClaude ? models.claudeModels.length : 0),
  };
});

export function cancelGetTokenConnect(
  input: GetTokenConnectCancelInput,
  options?: { readonly store?: GetTokenConnectFlowStore },
): Effect.Effect<GetTokenConnectCancelResult> {
  return Effect.sync(() => {
    const store = options?.store ?? defaultFlowStore;
    const cancelled = store.flows.delete(input.flowId);
    return { cancelled };
  });
}
