import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceConfig,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";

export const BOTVIS_CODEX_INSTANCE_ID = ProviderInstanceId.make("codex_botvis");
export const BOTVIS_CLAUDE_INSTANCE_ID = ProviderInstanceId.make("claudeAgent_botvis");

export const BOTVIS_CODEX_ISOLATED_HOME = "~/.codex-botvis";
export const BOTVIS_CLAUDE_ISOLATED_HOME = "~/.claude-botvis";

const CODEX_DRIVER = ProviderDriverKind.make("codex");
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function mergeEnvVar(
  existing: ProviderInstanceConfig["environment"] | undefined,
  name: string,
  value: string,
): NonNullable<ProviderInstanceConfig["environment"]> {
  const retained = (existing ?? []).filter((entry) => entry.name !== name);
  return [...retained, { name, value, sensitive: true }];
}

/**
 * Builds an isolated Codex provider instance backed by the user's Botvis Gateway account.
 * Reuses any locally installed `codex` binary while isolating sessions & credentials in `~/.codex-botvis`.
 */
export function buildBotvisCodexInstanceConfig(input: {
  readonly codexBaseUrl: string;
  readonly apiKey: string;
  readonly existing?: ProviderInstanceConfig | undefined;
}): ProviderInstanceConfig {
  const existingConfig = asRecord(input.existing?.config);
  const existingHomePath = nonEmptyString(existingConfig.homePath);
  const cleanBaseUrl = input.codexBaseUrl.trim().replace(/\/+$/, "");
  const cleanKey = input.apiKey.trim();

  const nextConfig: Record<string, unknown> = {
    ...existingConfig,
    enabled: true,
    setupMode: "existing",
    homePath: existingHomePath ?? BOTVIS_CODEX_ISOLATED_HOME,
    apiBaseUrl: cleanBaseUrl,
    customEndpointModelFilter: "all",
    relayProvider: "botvis",
  };
  delete nextConfig.shadowHomePath;

  return {
    ...(input.existing ?? { driver: CODEX_DRIVER }),
    driver: CODEX_DRIVER,
    displayName: input.existing?.displayName?.trim() || "Codex · Botvis",
    enabled: true,
    config: nextConfig,
    environment: mergeEnvVar(input.existing?.environment, "OPENAI_API_KEY", cleanKey),
  };
}

/**
 * Builds an isolated Claude Code provider instance backed by the user's Botvis Gateway account.
 * Reuses any locally installed `claude` binary while isolating sessions & credentials via `CLAUDE_CONFIG_DIR` (`~/.claude-botvis`).
 */
export function buildBotvisClaudeInstanceConfig(input: {
  readonly claudeBaseUrl: string;
  readonly apiKey: string;
  readonly existing?: ProviderInstanceConfig | undefined;
}): ProviderInstanceConfig {
  const existingConfig = asRecord(input.existing?.config);
  const existingHomePath = nonEmptyString(existingConfig.homePath);
  const cleanBaseUrl = input.claudeBaseUrl.trim().replace(/\/+$/, "");
  const cleanKey = input.apiKey.trim();

  const nextConfig: Record<string, unknown> = {
    ...existingConfig,
    enabled: true,
    homePath: existingHomePath ?? BOTVIS_CLAUDE_ISOLATED_HOME,
    apiBaseUrl: cleanBaseUrl,
    customEndpointModelFilter: "all",
    relayProvider: "botvis",
  };

  return {
    ...(input.existing ?? { driver: CLAUDE_DRIVER }),
    driver: CLAUDE_DRIVER,
    displayName: input.existing?.displayName?.trim() || "Claude Code · Botvis",
    enabled: true,
    config: nextConfig,
    environment: mergeEnvVar(input.existing?.environment, "ANTHROPIC_AUTH_TOKEN", cleanKey),
  };
}

export interface BotvisCliDriverReadiness {
  readonly instanceId: ProviderInstanceId;
  readonly isolatedHomePath: string;
  /** True when any instance for this driver reports the CLI binary is already installed on this host. */
  readonly cliInstalledOnHost: boolean;
  /** True when the isolated Botvis account instance is configured in server settings. */
  readonly botvisConfigured: boolean;
  /** Live provider snapshot for the isolated Botvis account instance, if loaded. */
  readonly botvisProvider: ServerProvider | undefined;
}

export interface BotvisAccountCliReadiness {
  readonly codex: BotvisCliDriverReadiness;
  readonly claude: BotvisCliDriverReadiness;
  readonly allConfigured: boolean;
}

function isBotvisInstanceConfigured(
  settings: Pick<ServerSettings, "providerInstances"> | null | undefined,
  instanceId: ProviderInstanceId,
): { readonly configured: boolean; readonly homePath: string | undefined } {
  const entry = settings?.providerInstances?.[instanceId];
  if (!entry || entry.enabled === false) {
    return { configured: false, homePath: undefined };
  }
  const config = asRecord(entry.config);
  const relay = nonEmptyString(config.relayProvider)?.toLowerCase();
  const baseUrl = nonEmptyString(config.apiBaseUrl)?.toLowerCase() ?? "";
  const homePath = nonEmptyString(config.homePath);
  const configured =
    relay === "botvis" ||
    baseUrl.includes("tokenapi.youidian.com") ||
    baseUrl.includes("gateway.botvis.dev");
  return { configured, homePath };
}

/**
 * Summarizes whether Codex and Claude CLIs are already available on the host (to avoid duplicate installs)
 * and whether the isolated Botvis account instances (`codex_botvis` / `claudeAgent_botvis`) are configured.
 */
export function resolveBotvisAccountCliReadiness(input: {
  readonly providers: ReadonlyArray<ServerProvider> | null | undefined;
  readonly settings: Pick<ServerSettings, "providerInstances"> | null | undefined;
}): BotvisAccountCliReadiness {
  const list = input.providers ?? [];
  const codexInstalledOnHost = list.some((p) => p.driver === CODEX_DRIVER && p.installed);
  const claudeInstalledOnHost = list.some((p) => p.driver === CLAUDE_DRIVER && p.installed);

  const codexCfg = isBotvisInstanceConfigured(input.settings, BOTVIS_CODEX_INSTANCE_ID);
  const claudeCfg = isBotvisInstanceConfigured(input.settings, BOTVIS_CLAUDE_INSTANCE_ID);

  return {
    codex: {
      instanceId: BOTVIS_CODEX_INSTANCE_ID,
      isolatedHomePath: codexCfg.homePath ?? BOTVIS_CODEX_ISOLATED_HOME,
      cliInstalledOnHost: codexInstalledOnHost,
      botvisConfigured: codexCfg.configured,
      botvisProvider: list.find((p) => p.instanceId === BOTVIS_CODEX_INSTANCE_ID),
    },
    claude: {
      instanceId: BOTVIS_CLAUDE_INSTANCE_ID,
      isolatedHomePath: claudeCfg.homePath ?? BOTVIS_CLAUDE_ISOLATED_HOME,
      cliInstalledOnHost: claudeInstalledOnHost,
      botvisConfigured: claudeCfg.configured,
      botvisProvider: list.find((p) => p.instanceId === BOTVIS_CLAUDE_INSTANCE_ID),
    },
    allConfigured: codexCfg.configured && claudeCfg.configured,
  };
}
