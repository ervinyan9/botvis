// @effect-diagnostics nodeBuiltinImport:off
import type {
  BotvisOfficialCodexInstallPhase,
  BotvisOfficialCodexSetupResult,
  BotvisOfficialCodexStatus,
} from "@botvis/contracts";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelSelection,
  type ProviderInstallState,
  type ProviderInstanceConfig,
  type ProviderInstanceConfigMap,
} from "@t3tools/contracts";
import { DEFAULT_BOTVIS_OFFICIAL_LLM_URL } from "./gatewayAccount.ts";

export const DEFAULT_BOTVIS_CLI_MIRROR_BASE_URL = "https://downloads.botvis.dev/cli";
const CLI_MIRROR_DISABLED_VALUES = new Set(["0", "false", "off", "none", "disabled"]);

function resolveCliMirrorBaseUrl(
  env: Readonly<Record<string, string | undefined>> = {},
): string | null {
  const raw = env.BOTVIS_CLI_MIRROR_URL?.trim();
  if (!raw) return DEFAULT_BOTVIS_CLI_MIRROR_BASE_URL;
  if (CLI_MIRROR_DISABLED_VALUES.has(raw.toLowerCase())) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return DEFAULT_BOTVIS_CLI_MIRROR_BASE_URL;
    }
    return parsed.toString().replace(/\/+$/u, "");
  } catch {
    return DEFAULT_BOTVIS_CLI_MIRROR_BASE_URL;
  }
}

export const BOTVIS_OFFICIAL_CODEX_INSTANCE_ID = ProviderInstanceId.make("codex_botvis_official");
export const BOTVIS_OFFICIAL_CODEX_ISOLATED_HOME = "~/.codex-botvis";
export const DEFAULT_BOTVIS_SUB2API_GATEWAY_URL = "https://tokenapi.youidian.com";
export const DEFAULT_BOTVIS_SUB2API_CODEX_MODEL = "MiniMax-M4";
export const DEFAULT_BOTVIS_OFFICIAL_CODEX_MODEL = DEFAULT_BOTVIS_SUB2API_CODEX_MODEL;

const CODEX_DRIVER = ProviderDriverKind.make("codex");

export function resolveOfficialCodexLlmUrl(
  gatewayUrl?: string | null,
  _bearerToken?: string | null,
): string {
  const sub2apiOrigin = (
    process.env.BOTVIS_SUB2API_GATEWAY_URL?.trim() ||
    DEFAULT_BOTVIS_OFFICIAL_LLM_URL ||
    DEFAULT_BOTVIS_SUB2API_GATEWAY_URL
  )
    .replace(/\/+$/, "")
    .replace(/\/v1$/i, "");
  const trimmed = gatewayUrl?.trim();
  if (!trimmed || trimmed.includes("gateway.botvis.dev")) {
    return `${sub2apiOrigin}/v1`;
  }
  const clean = trimmed.replace(/\/+$/, "").replace(/\/v1\/llm(\/v1)?$/i, "");
  if (clean.endsWith("/v1")) return clean;
  return `${clean}/v1`;
}

/**
 * Builds an isolated Codex instance for Botvis's official LLM gateway (`setupMode: "existing"`,
 * `OPENAI_API_KEY` stored with `sensitive: true`). Never writes `~/.codex/auth.json` or `config.toml`.
 */
export function buildBotvisOfficialCodexInstanceConfig(input: {
  readonly gatewayLlmUrl: string;
  readonly bearerToken: string;
  readonly displayName?: string | undefined;
}): ProviderInstanceConfig {
  const cleanToken = input.bearerToken.trim();
  const cleanUrl = resolveOfficialCodexLlmUrl(input.gatewayLlmUrl, cleanToken);
  return {
    driver: CODEX_DRIVER,
    displayName: input.displayName?.trim() || "Codex - Botvis 官方默认",
    enabled: true,
    config: {
      enabled: true,
      setupMode: "existing",
      homePath: BOTVIS_OFFICIAL_CODEX_ISOLATED_HOME,
      apiBaseUrl: cleanUrl,
      customEndpointModelFilter: "all",
      relayProvider: "botvis",
    },
    environment: [
      {
        name: "OPENAI_API_KEY",
        value: cleanToken,
        sensitive: true,
      },
    ],
  };
}

export interface CodexExecutableProbe {
  readonly executablePath: string;
  readonly source: "local" | "managed";
  readonly version: string;
}

function normalizeInstallPhase(
  phase: ProviderInstallState["phase"] | null | undefined,
): BotvisOfficialCodexInstallPhase {
  switch (phase) {
    case "downloading":
    case "extracting":
    case "verifying":
    case "succeeded":
    case "failed":
    case "cancelled":
      return phase;
    default:
      return "idle";
  }
}

export function inspectOfficialCodexStatus(input: {
  readonly codexResolved: CodexExecutableProbe | null;
  readonly installState: ProviderInstallState | null;
  readonly providerInstances: ProviderInstanceConfigMap | undefined;
  readonly defaultModelSelection: ModelSelection | null | undefined;
  readonly gatewayUrl?: string | null | undefined;
  readonly cliMirrorBaseUrl?: string | null | undefined;
}): BotvisOfficialCodexStatus {
  const officialGatewayUrl = resolveOfficialCodexLlmUrl(input.gatewayUrl);
  const existingOfficial = input.providerInstances?.[BOTVIS_OFFICIAL_CODEX_INSTANCE_ID];
  const officialInstanceConfigured = Boolean(
    existingOfficial && existingOfficial.driver === "codex" && existingOfficial.enabled !== false,
  );
  const officialInstanceIsDefault =
    input.defaultModelSelection?.instanceId === BOTVIS_OFFICIAL_CODEX_INSTANCE_ID;

  const codexCliInstalled =
    input.codexResolved !== null ||
    Boolean(input.installState?.installedVersion && input.installState?.executablePath);
  const codexCliSource =
    input.codexResolved?.source ??
    (input.installState?.source === "local" || input.installState?.source === "managed"
      ? input.installState.source
      : null);
  const codexCliVersion =
    input.codexResolved?.version ?? input.installState?.installedVersion ?? null;
  const codexCliPath =
    input.codexResolved?.executablePath ?? input.installState?.executablePath ?? null;

  const installPhase = normalizeInstallPhase(input.installState?.phase);
  const cliMirrorBaseUrl =
    input.cliMirrorBaseUrl !== undefined
      ? input.cliMirrorBaseUrl
      : resolveCliMirrorBaseUrl(process.env);

  return {
    codexCliInstalled,
    codexCliSource,
    codexCliVersion,
    codexCliPath,
    installPhase,
    installDownloadedBytes: input.installState?.downloadedBytes ?? 0,
    installTotalBytes: input.installState?.totalBytes ?? null,
    installMessage: input.installState?.message ?? null,
    installOperationId: input.installState?.operationId ?? null,
    cliMirrorBaseUrl,
    officialInstanceId: BOTVIS_OFFICIAL_CODEX_INSTANCE_ID,
    officialInstanceConfigured,
    officialInstanceIsDefault,
    officialGatewayUrl,
    localCodexProtected: true,
  };
}

export interface OfficialCodexSetupDeps {
  readonly resolveCodex: () => Promise<CodexExecutableProbe | null>;
  readonly getInstallState: () => Promise<ProviderInstallState | null>;
  readonly startCodexInstall: () => Promise<ProviderInstallState>;
  readonly getProviderInstances: () => Promise<ProviderInstanceConfigMap | undefined>;
  readonly getDefaultModelSelection: () => Promise<ModelSelection | null | undefined>;
  readonly persistOfficialInstance: (input: {
    readonly exists: boolean;
    readonly instanceId: ProviderInstanceId;
    readonly instance: ProviderInstanceConfig;
    readonly setAsDefault: boolean;
    readonly defaultModel: string;
  }) => Promise<boolean>;
  readonly resolveBearerToken: () => Promise<string | null>;
  readonly gatewayUrl: string;
  readonly cliMirrorBaseUrl?: string | null | undefined;
  readonly markCodexAutoSetupDone?: (() => void) | undefined;
}

export async function orchestrateOfficialCodexSetup(
  deps: OfficialCodexSetupDeps,
  options?: {
    readonly autoInstall?: boolean | undefined;
    readonly setAsDefault?: boolean | undefined;
    readonly displayName?: string | undefined;
    readonly defaultModel?: string | undefined;
  },
): Promise<BotvisOfficialCodexSetupResult> {
  const autoInstall = options?.autoInstall !== false;
  const requestedSetAsDefault = options?.setAsDefault !== false;
  const explicitModel = options?.defaultModel?.trim();

  const [codexResolved, installState, providerInstances, defaultModelSelection, bearerToken] =
    await Promise.all([
      deps.resolveCodex().catch(() => null),
      deps.getInstallState().catch(() => null),
      deps.getProviderInstances().catch(() => undefined),
      deps.getDefaultModelSelection().catch(() => null),
      deps.resolveBearerToken().catch(() => null),
    ]);

  const defaultModel =
    explicitModel ||
    (bearerToken?.trim().startsWith("sk-")
      ? DEFAULT_BOTVIS_SUB2API_CODEX_MODEL
      : DEFAULT_BOTVIS_OFFICIAL_CODEX_MODEL);

  if (!bearerToken) {
    const status = inspectOfficialCodexStatus({
      codexResolved,
      installState,
      providerInstances,
      defaultModelSelection,
      gatewayUrl: deps.gatewayUrl,
      cliMirrorBaseUrl: deps.cliMirrorBaseUrl,
    });
    return {
      ok: false,
      action: "auth_required",
      status,
      persistedToServerSettings: false,
      message: "请先登录 Botvis 账号，即可自动开启官方默认智能引擎。",
    };
  }

  // Case 1: Local or managed Codex CLI is missing -> trigger managed install via CLI mirror.
  if (!codexResolved) {
    const isAlreadyInstalling =
      installState !== null &&
      ["downloading", "extracting", "verifying"].includes(installState.phase);
    let nextInstallState = installState;
    if (autoInstall && !isAlreadyInstalling) {
      nextInstallState = await deps.startCodexInstall();
    }
    const status = inspectOfficialCodexStatus({
      codexResolved: null,
      installState: nextInstallState,
      providerInstances,
      defaultModelSelection,
      gatewayUrl: deps.gatewayUrl,
      cliMirrorBaseUrl: deps.cliMirrorBaseUrl,
    });
    return {
      ok: true,
      action: "installing",
      status,
      persistedToServerSettings: false,
      message:
        status.cliMirrorBaseUrl !== null
          ? "正在通过国内高速通道自动下载智能引擎组件，安装完成后将为您自动配置就绪..."
          : "正在自动下载智能引擎组件，安装完成后将为您自动配置就绪...",
    };
  }

  // Case 2: Codex CLI is available -> register isolated `codex_botvis_official` pointing to the official LLM gateway.
  // Never overwrites ~/.codex/auth.json or ~/.codex/config.toml!
  const gatewayLlmUrl = resolveOfficialCodexLlmUrl(deps.gatewayUrl, bearerToken);
  const existingInstance = providerInstances?.[BOTVIS_OFFICIAL_CODEX_INSTANCE_ID];
  const exists = Boolean(existingInstance);
  const hasExistingDefault = Boolean(
    defaultModelSelection?.instanceId?.trim() && defaultModelSelection?.model?.trim(),
  );
  // Only adopt `codex_botvis_official` as the global default on first-time setup when the user
  // does not already have a default agent configured. Never overwrite an existing default or
  // hijack the default during a re-sync.
  const shouldSetAsDefault = requestedSetAsDefault && !exists && !hasExistingDefault;
  const instance = buildBotvisOfficialCodexInstanceConfig({
    gatewayLlmUrl,
    bearerToken,
    displayName: options?.displayName,
  });

  const persisted = await deps.persistOfficialInstance({
    exists,
    instanceId: BOTVIS_OFFICIAL_CODEX_INSTANCE_ID,
    instance,
    setAsDefault: shouldSetAsDefault,
    defaultModel,
  });

  deps.markCodexAutoSetupDone?.();

  const updatedInstances: ProviderInstanceConfigMap = {
    ...providerInstances,
    [BOTVIS_OFFICIAL_CODEX_INSTANCE_ID]: instance,
  };
  const updatedDefaultSelection: ModelSelection | null | undefined = shouldSetAsDefault
    ? {
        instanceId: BOTVIS_OFFICIAL_CODEX_INSTANCE_ID,
        model: defaultModel,
      }
    : defaultModelSelection;

  const status = inspectOfficialCodexStatus({
    codexResolved,
    installState,
    providerInstances: updatedInstances,
    defaultModelSelection: updatedDefaultSelection,
    gatewayUrl: gatewayLlmUrl,
    cliMirrorBaseUrl: deps.cliMirrorBaseUrl,
  });

  return {
    ok: true,
    action: exists ? "already_configured" : "configured",
    status,
    persistedToServerSettings: persisted,
    message:
      codexResolved.source === "local"
        ? "官方智能引擎已为您自动配置完成，且与本机原有软件设置完全隔离，现在即可直接开始对话。"
        : "官方智能引擎已安装并配置完成，现在即可直接开始对话。",
  };
}
