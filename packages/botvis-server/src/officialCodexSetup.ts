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
export const DEFAULT_BOTVIS_OFFICIAL_CODEX_MODEL = "gpt-5.4";

const CODEX_DRIVER = ProviderDriverKind.make("codex");

export function resolveOfficialCodexLlmUrl(gatewayUrl?: string | null): string {
  const trimmed = gatewayUrl?.trim();
  if (!trimmed) return DEFAULT_BOTVIS_OFFICIAL_LLM_URL;
  const clean = trimmed.replace(/\/+$/, "");
  if (clean.endsWith("/v1/llm")) return clean;
  if (clean.endsWith("/v1")) return `${clean}/llm`;
  return `${clean}/v1/llm`;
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
  const cleanUrl = resolveOfficialCodexLlmUrl(input.gatewayLlmUrl);
  const cleanToken = input.bearerToken.trim();
  return {
    driver: CODEX_DRIVER,
    displayName: input.displayName?.trim() || "Codex - Botvis 官方默认",
    enabled: true,
    config: {
      enabled: true,
      setupMode: "existing",
      apiBaseUrl: cleanUrl,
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
  const setAsDefault = options?.setAsDefault !== false;
  const defaultModel = options?.defaultModel?.trim() || DEFAULT_BOTVIS_OFFICIAL_CODEX_MODEL;

  const [codexResolved, installState, providerInstances, defaultModelSelection, bearerToken] =
    await Promise.all([
      deps.resolveCodex().catch(() => null),
      deps.getInstallState().catch(() => null),
      deps.getProviderInstances().catch(() => undefined),
      deps.getDefaultModelSelection().catch(() => null),
      deps.resolveBearerToken().catch(() => null),
    ]);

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
      message: "请先登录 Botvis 官方账号后再装配官方 Codex 通道。",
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
          ? `未检测到本机 Codex CLI，正在通过国内加速镜像（${status.cliMirrorBaseUrl}）自动安装...`
          : "未检测到本机 Codex CLI，正在自动下载并安装托管版 Codex CLI...",
    };
  }

  // Case 2: Codex CLI is available -> register isolated `codex_botvis_official` pointing to gateway.botvis.dev/v1/llm.
  // Never overwrites ~/.codex/auth.json or ~/.codex/config.toml!
  const gatewayLlmUrl = resolveOfficialCodexLlmUrl(deps.gatewayUrl);
  const existingInstance = providerInstances?.[BOTVIS_OFFICIAL_CODEX_INSTANCE_ID];
  const exists = Boolean(existingInstance);
  const instance = buildBotvisOfficialCodexInstanceConfig({
    gatewayLlmUrl,
    bearerToken,
    displayName: options?.displayName,
  });

  const persisted = await deps.persistOfficialInstance({
    exists,
    instanceId: BOTVIS_OFFICIAL_CODEX_INSTANCE_ID,
    instance,
    setAsDefault,
    defaultModel,
  });

  deps.markCodexAutoSetupDone?.();

  const updatedInstances: ProviderInstanceConfigMap = {
    ...providerInstances,
    [BOTVIS_OFFICIAL_CODEX_INSTANCE_ID]: instance,
  };
  const updatedDefaultSelection: ModelSelection | null | undefined = setAsDefault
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
    gatewayUrl: deps.gatewayUrl,
    cliMirrorBaseUrl: deps.cliMirrorBaseUrl,
  });

  return {
    ok: true,
    action: exists ? "already_configured" : "configured",
    status,
    persistedToServerSettings: persisted,
    message:
      codexResolved.source === "local"
        ? `已检测到本地 Codex CLI (v${codexResolved.version})，已为您隔离装配官方默认通道 codex_botvis_official（绝不覆写 ~/.codex/auth.json 与 config.toml）。`
        : `托管版 Codex CLI (v${codexResolved.version}) 已就绪，官方默认通道 codex_botvis_official 已装配完成。`,
  };
}
