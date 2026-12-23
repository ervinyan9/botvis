// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type {
  BotvisOfficialClaudeInstallPhase,
  BotvisOfficialClaudeSetupResult,
  BotvisOfficialClaudeStatus,
} from "@botvis/contracts";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceConfig,
  type ProviderInstanceConfigMap,
} from "@t3tools/contracts";
import { DEFAULT_BOTVIS_OFFICIAL_LLM_URL } from "./gatewayAccount.ts";
import {
  DEFAULT_BOTVIS_CLI_MIRROR_BASE_URL,
  DEFAULT_BOTVIS_SUB2API_GATEWAY_URL,
} from "./officialCodexSetup.ts";

const CLI_MIRROR_DISABLED_VALUES = new Set(["0", "false", "off", "none", "disabled"]);
const UPSTREAM_CLAUDE_RELEASES_URL = "https://downloads.claude.ai/claude-code-releases";
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");

export const BOTVIS_OFFICIAL_CLAUDE_INSTANCE_ID = ProviderInstanceId.make(
  "claudeAgent_botvis_official",
);
export const BOTVIS_OFFICIAL_CLAUDE_ISOLATED_HOME = "~/.claude-botvis";
export const DEFAULT_BOTVIS_SUB2API_CLAUDE_MODEL = "MiniMax-M4";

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

export function resolveOfficialClaudeLlmUrl(
  gatewayUrl?: string | null,
  _bearerToken?: string | null,
): string {
  const sub2apiOrigin = (
    process.env.BOTVIS_SUB2API_GATEWAY_URL?.trim() ||
    DEFAULT_BOTVIS_OFFICIAL_LLM_URL ||
    DEFAULT_BOTVIS_SUB2API_GATEWAY_URL
  )
    .replace(/\/+$/, "")
    .replace(/\/v1(\/llm)?$/i, "");
  const trimmed = gatewayUrl?.trim();
  if (!trimmed || trimmed.includes("gateway.botvis.dev")) {
    return sub2apiOrigin;
  }
  return trimmed
    .replace(/\/+$/, "")
    .replace(/\/v1\/llm(\/v1)?$/i, "")
    .replace(/\/v1$/i, "");
}

/**
 * Builds an isolated Claude Code instance backed by Botvis's official Sub2API gateway.
 * Uses `homePath: "~/.claude-botvis"` (`CLAUDE_CONFIG_DIR`) and `ANTHROPIC_AUTH_TOKEN`
 * (`sensitive: true`) so existing `~/.claude` settings and logins remain untouched.
 */
export function buildBotvisOfficialClaudeInstanceConfig(input: {
  readonly gatewayLlmUrl: string;
  readonly bearerToken: string;
  readonly displayName?: string | undefined;
  readonly binaryPath?: string | undefined;
}): ProviderInstanceConfig {
  const cleanToken = input.bearerToken.trim();
  const cleanUrl = resolveOfficialClaudeLlmUrl(input.gatewayLlmUrl, cleanToken);
  const cleanBinaryPath = input.binaryPath?.trim();
  const environment: NonNullable<ProviderInstanceConfig["environment"]> = [
    {
      name: "ANTHROPIC_AUTH_TOKEN",
      value: cleanToken,
      sensitive: true,
    },
    {
      name: "ANTHROPIC_MODEL",
      value: DEFAULT_BOTVIS_SUB2API_CLAUDE_MODEL,
      sensitive: false,
    },
    {
      name: "ANTHROPIC_DEFAULT_SONNET_MODEL",
      value: DEFAULT_BOTVIS_SUB2API_CLAUDE_MODEL,
      sensitive: false,
    },
    {
      name: "ANTHROPIC_DEFAULT_OPUS_MODEL",
      value: DEFAULT_BOTVIS_SUB2API_CLAUDE_MODEL,
      sensitive: false,
    },
    {
      name: "ANTHROPIC_DEFAULT_HAIKU_MODEL",
      value: DEFAULT_BOTVIS_SUB2API_CLAUDE_MODEL,
      sensitive: false,
    },
    {
      name: "ANTHROPIC_SMALL_FAST_MODEL",
      value: DEFAULT_BOTVIS_SUB2API_CLAUDE_MODEL,
      sensitive: false,
    },
  ];
  return {
    driver: CLAUDE_DRIVER,
    displayName: input.displayName?.trim() || "Claude Code - Botvis 官方默认",
    enabled: true,
    config: {
      enabled: true,
      homePath: BOTVIS_OFFICIAL_CLAUDE_ISOLATED_HOME,
      apiBaseUrl: cleanUrl,
      customEndpointModelFilter: "all",
      relayProvider: "botvis",
      ...(cleanBinaryPath ? { binaryPath: cleanBinaryPath } : {}),
    },
    environment,
  };
}

export interface ClaudeExecutableProbe {
  readonly executablePath: string;
  readonly source: "local" | "managed";
  readonly version: string;
}

export interface OfficialClaudeInstallState {
  readonly operationId: string | null;
  readonly phase: BotvisOfficialClaudeInstallPhase;
  readonly downloadedBytes: number;
  readonly totalBytes: number | null;
  readonly version: string | null;
  readonly installedVersion: string | null;
  readonly executablePath: string | null;
  readonly source: "local" | "managed" | null;
  readonly message: string | null;
}

function normalizeInstallPhase(
  phase: BotvisOfficialClaudeInstallPhase | null | undefined,
): BotvisOfficialClaudeInstallPhase {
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

export function inspectOfficialClaudeStatus(input: {
  readonly claudeResolved: ClaudeExecutableProbe | null;
  readonly installState: OfficialClaudeInstallState | null;
  readonly providerInstances: ProviderInstanceConfigMap | undefined;
  readonly gatewayUrl?: string | null | undefined;
  readonly cliMirrorBaseUrl?: string | null | undefined;
}): BotvisOfficialClaudeStatus {
  const officialGatewayUrl = resolveOfficialClaudeLlmUrl(input.gatewayUrl);
  const existingOfficial = input.providerInstances?.[BOTVIS_OFFICIAL_CLAUDE_INSTANCE_ID];
  const officialInstanceConfigured = Boolean(
    existingOfficial &&
    existingOfficial.driver === "claudeAgent" &&
    existingOfficial.enabled !== false,
  );

  const claudeCliInstalled =
    input.claudeResolved !== null ||
    Boolean(input.installState?.installedVersion && input.installState?.executablePath);
  const claudeCliSource =
    input.claudeResolved?.source ??
    (input.installState?.source === "local" || input.installState?.source === "managed"
      ? input.installState.source
      : null);
  const claudeCliVersion =
    input.claudeResolved?.version ?? input.installState?.installedVersion ?? null;
  const claudeCliPath =
    input.claudeResolved?.executablePath ?? input.installState?.executablePath ?? null;

  const installPhase = normalizeInstallPhase(input.installState?.phase);
  const cliMirrorBaseUrl =
    input.cliMirrorBaseUrl !== undefined
      ? input.cliMirrorBaseUrl
      : resolveCliMirrorBaseUrl(process.env);

  return {
    claudeCliInstalled,
    claudeCliSource,
    claudeCliVersion,
    claudeCliPath,
    installPhase,
    installDownloadedBytes: input.installState?.downloadedBytes ?? 0,
    installTotalBytes: input.installState?.totalBytes ?? null,
    installMessage: input.installState?.message ?? null,
    installOperationId: input.installState?.operationId ?? null,
    cliMirrorBaseUrl,
    officialInstanceId: BOTVIS_OFFICIAL_CLAUDE_INSTANCE_ID,
    officialInstanceConfigured,
    officialGatewayUrl,
    localClaudeProtected: true,
  };
}

export interface OfficialClaudeSetupDeps {
  readonly resolveClaude: () => Promise<ClaudeExecutableProbe | null>;
  readonly getInstallState: () => Promise<OfficialClaudeInstallState | null>;
  readonly startClaudeInstall: () => Promise<OfficialClaudeInstallState>;
  readonly getProviderInstances: () => Promise<ProviderInstanceConfigMap | undefined>;
  readonly persistOfficialInstance: (input: {
    readonly exists: boolean;
    readonly instanceId: ProviderInstanceId;
    readonly instance: ProviderInstanceConfig;
  }) => Promise<boolean>;
  readonly resolveBearerToken: () => Promise<string | null>;
  readonly gatewayUrl: string;
  readonly cliMirrorBaseUrl?: string | null | undefined;
  readonly markClaudeAutoSetupDone?: (() => void) | undefined;
}

export async function orchestrateOfficialClaudeSetup(
  deps: OfficialClaudeSetupDeps,
  options?: {
    readonly autoInstall?: boolean | undefined;
    readonly displayName?: string | undefined;
  },
): Promise<BotvisOfficialClaudeSetupResult> {
  const autoInstall = options?.autoInstall !== false;

  const [claudeResolved, installState, providerInstances, bearerToken] = await Promise.all([
    deps.resolveClaude().catch(() => null),
    deps.getInstallState().catch(() => null),
    deps.getProviderInstances().catch(() => undefined),
    deps.resolveBearerToken().catch(() => null),
  ]);

  if (!bearerToken) {
    const status = inspectOfficialClaudeStatus({
      claudeResolved,
      installState,
      providerInstances,
      gatewayUrl: deps.gatewayUrl,
      cliMirrorBaseUrl: deps.cliMirrorBaseUrl,
    });
    return {
      ok: false,
      action: "auth_required",
      status,
      persistedToServerSettings: false,
      message: "请先登录 Botvis 账号，即可自动配置官方 Claude Code 引擎。",
    };
  }

  // Case 1: Claude Code CLI is missing -> trigger native download & install via Botvis R2 mirror.
  if (!claudeResolved) {
    const isAlreadyInstalling =
      installState !== null &&
      ["downloading", "extracting", "verifying"].includes(installState.phase);
    let nextInstallState = installState;
    if (autoInstall && !isAlreadyInstalling) {
      nextInstallState = await deps.startClaudeInstall();
    }
    const status = inspectOfficialClaudeStatus({
      claudeResolved: null,
      installState: nextInstallState,
      providerInstances,
      gatewayUrl: deps.gatewayUrl,
      cliMirrorBaseUrl: deps.cliMirrorBaseUrl,
    });
    return {
      ok: nextInstallState?.phase !== "failed",
      action: "installing",
      status,
      persistedToServerSettings: false,
      message:
        nextInstallState?.phase === "failed"
          ? nextInstallState.message || "Claude Code 自动安装失败，请点击重试。"
          : status.cliMirrorBaseUrl !== null
            ? "正在通过国内高速通道自动下载安装 Claude Code，完成后将自动配置就绪..."
            : "正在自动下载安装 Claude Code，完成后将自动配置就绪...",
    };
  }

  // Case 2: Claude Code CLI is available -> register isolated `claudeAgent_botvis_official`.
  const gatewayLlmUrl = resolveOfficialClaudeLlmUrl(deps.gatewayUrl, bearerToken);
  const existingInstance = providerInstances?.[BOTVIS_OFFICIAL_CLAUDE_INSTANCE_ID];
  const exists = Boolean(existingInstance);
  const instance = buildBotvisOfficialClaudeInstanceConfig({
    gatewayLlmUrl,
    bearerToken,
    displayName: options?.displayName,
    binaryPath: claudeResolved.executablePath,
  });

  const persisted = await deps.persistOfficialInstance({
    exists,
    instanceId: BOTVIS_OFFICIAL_CLAUDE_INSTANCE_ID,
    instance,
  });

  deps.markClaudeAutoSetupDone?.();

  const updatedInstances: ProviderInstanceConfigMap = {
    ...providerInstances,
    [BOTVIS_OFFICIAL_CLAUDE_INSTANCE_ID]: instance,
  };

  const status = inspectOfficialClaudeStatus({
    claudeResolved,
    installState,
    providerInstances: updatedInstances,
    gatewayUrl: gatewayLlmUrl,
    cliMirrorBaseUrl: deps.cliMirrorBaseUrl,
  });

  return {
    ok: true,
    action: exists ? "already_configured" : "configured",
    status,
    persistedToServerSettings: persisted,
    message:
      claudeResolved.source === "local"
        ? "Claude Code 官方通道已为您自动配置完成，且与本机原有 ~/.claude 设置完全隔离。"
        : "Claude Code 已自动安装并配置完成，现在即可在对话中自由切换使用。",
  };
}

export function resolveClaudeReleasePlatformKey(
  // oxlint-disable-next-line t3code/no-global-process-runtime -- plain Node helper outside Effect runtime
  platform: NodeJS.Platform = NodeOS.platform(),
  // oxlint-disable-next-line t3code/no-global-process-runtime -- plain Node helper outside Effect runtime
  arch: string = NodeOS.arch(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  if (platform === "darwin") {
    if (arch === "arm64") return "darwin-arm64";
    if (arch === "x64") return "darwin-x64";
    return null;
  }
  if (platform === "win32") {
    const winArch = (env.PROCESSOR_ARCHITECTURE ?? "").toUpperCase();
    const wow64Arch = (env.PROCESSOR_ARCHITEW6432 ?? "").toUpperCase();
    if (arch === "arm64" || winArch === "ARM64" || wow64Arch === "ARM64") {
      return "win32-arm64";
    }
    if (arch === "x64" || winArch === "AMD64" || wow64Arch === "AMD64") {
      return "win32-x64";
    }
    return null;
  }
  if (platform === "linux") {
    const isMusl =
      NodeFS.existsSync("/lib/libc.musl-x86_64.so.1") ||
      NodeFS.existsSync("/lib/libc.musl-aarch64.so.1");
    if (arch === "arm64") return isMusl ? "linux-arm64-musl" : "linux-arm64";
    if (arch === "x64") return isMusl ? "linux-x64-musl" : "linux-x64";
    return null;
  }
  return null;
}

function parseSemverFromOutput(raw: string): string | null {
  const match = raw.match(/\b(\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?)\b/);
  return match?.[1] ?? null;
}

function probeExecutableVersion(executablePath: string): Promise<string | null> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      executablePath,
      ["--version"],
      {
        timeout: 10_000,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) {
          resolve(null);
          return;
        }
        const combined = `${stdout ?? ""}\n${stderr ?? ""}`;
        resolve(parseSemverFromOutput(combined) ?? "0.0.0");
      },
    );
  });
}

function isRegularFileOrSymlinkTargetFile(filePath: string): boolean {
  try {
    return NodeFS.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function listCandidateClaudePaths(
  platform: NodeJS.Platform,
  homeDir: string,
  env: Readonly<Record<string, string | undefined>>,
): string[] {
  const candidates: string[] = [];
  const exeName = platform === "win32" ? "claude.exe" : "claude";

  // 1. Standard native installer locations first
  if (platform === "win32") {
    candidates.push(NodePath.join(homeDir, ".local", "bin", "claude.exe"));
    if (env.LOCALAPPDATA) {
      candidates.push(NodePath.join(env.LOCALAPPDATA, "Programs", "claude", "claude.exe"));
    }
  } else {
    candidates.push(NodePath.join(homeDir, ".local", "bin", "claude"));
    if (platform === "darwin") {
      candidates.push("/opt/homebrew/bin/claude", "/usr/local/bin/claude");
    } else {
      candidates.push("/usr/local/bin/claude", "/usr/bin/claude");
    }
  }

  // 2. Scan PATH entries
  const pathVar =
    platform === "win32"
      ? (Object.entries(env).find(([k]) => k.toUpperCase() === "PATH")?.[1] ?? "")
      : (env.PATH ?? "");
  const sep = platform === "win32" ? ";" : ":";
  for (const dir of pathVar.split(sep)) {
    const trimmed = dir.trim();
    if (!trimmed) continue;
    candidates.push(NodePath.join(trimmed, exeName));
  }

  // Deduplicate while preserving order
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const candidate of candidates) {
    const key = platform === "win32" ? candidate.toLowerCase() : candidate;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(candidate);
  }
  return unique;
}

function ensureDirOnProcessPath(binDir: string, platform: NodeJS.Platform): void {
  const sep = platform === "win32" ? ";" : ":";
  const pathKey =
    platform === "win32"
      ? (Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH")
      : "PATH";
  const current = process.env[pathKey] ?? "";
  const entries = current.split(sep).filter(Boolean);
  const exists = entries.some((entry) =>
    platform === "win32" ? entry.toLowerCase() === binDir.toLowerCase() : entry === binDir,
  );
  if (!exists) {
    process.env[pathKey] = current ? `${binDir}${sep}${current}` : binDir;
  }
}

export interface OfficialClaudeInstallerOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly platform?: NodeJS.Platform | undefined;
  readonly arch?: string | undefined;
  readonly homeDir?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly probeVersionImpl?: ((executablePath: string) => Promise<string | null>) | undefined;
}

interface ClaudeReleaseManifestPlatform {
  readonly binary?: string;
  readonly checksum?: string;
  readonly size?: number;
}

interface ClaudeReleaseManifest {
  readonly version?: string;
  readonly platforms?: Record<string, ClaudeReleaseManifestPlatform>;
}

/** Self-contained native installer for Claude Code CLI via R2 mirror with upstream fallback. */
export class OfficialClaudeInstaller {
  private readonly fetchImpl: typeof fetch;
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly homeDir: string;
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly probeVersionImpl: (executablePath: string) => Promise<string | null>;

  private state: OfficialClaudeInstallState = {
    operationId: null,
    phase: "idle",
    downloadedBytes: 0,
    totalBytes: null,
    version: null,
    installedVersion: null,
    executablePath: null,
    source: null,
    message: null,
  };
  private inFlight: Promise<void> | null = null;

  constructor(options?: OfficialClaudeInstallerOptions) {
    this.fetchImpl = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
    // oxlint-disable-next-line t3code/no-global-process-runtime -- plain Node helper outside Effect runtime
    this.platform = options?.platform ?? NodeOS.platform();
    // oxlint-disable-next-line t3code/no-global-process-runtime -- plain Node helper outside Effect runtime
    this.arch = options?.arch ?? NodeOS.arch();
    this.homeDir = options?.homeDir ?? NodeOS.homedir();
    this.env = options?.env ?? process.env;
    this.probeVersionImpl = options?.probeVersionImpl ?? probeExecutableVersion;
  }

  getInstallState(): OfficialClaudeInstallState {
    return { ...this.state };
  }

  async resolveClaude(): Promise<ClaudeExecutableProbe | null> {
    const candidates = listCandidateClaudePaths(this.platform, this.homeDir, this.env);
    for (const candidate of candidates) {
      if (!isRegularFileOrSymlinkTargetFile(candidate)) continue;
      const version = await this.probeVersionImpl(candidate);
      if (!version) continue;
      const isManagedLocation =
        this.state.executablePath !== null &&
        (this.platform === "win32"
          ? candidate.toLowerCase() === this.state.executablePath.toLowerCase()
          : candidate === this.state.executablePath);
      return {
        executablePath: candidate,
        source: isManagedLocation ? "managed" : "local",
        version,
      };
    }
    return null;
  }

  startInstall(): OfficialClaudeInstallState {
    if (
      this.inFlight !== null &&
      ["downloading", "extracting", "verifying"].includes(this.state.phase)
    ) {
      return this.getInstallState();
    }

    const operationId = `claude-install-${NodeCrypto.randomUUID()}`;
    this.state = {
      operationId,
      phase: "downloading",
      downloadedBytes: 0,
      totalBytes: null,
      version: null,
      installedVersion: null,
      executablePath: null,
      source: null,
      message: "正在获取 Claude Code 最新版本信息...",
    };

    const runPromise = this.runInstall(operationId).finally(() => {
      if (this.inFlight === runPromise) {
        this.inFlight = null;
      }
    });
    this.inFlight = runPromise;
    return this.getInstallState();
  }

  /** Exposed for deterministic unit tests to await completion of the background install. */
  async waitForInFlight(): Promise<OfficialClaudeInstallState> {
    if (this.inFlight) {
      await this.inFlight;
    }
    return this.getInstallState();
  }

  private getCandidateBaseUrls(): string[] {
    const mirrorBase = resolveCliMirrorBaseUrl(this.env);
    const urls: string[] = [];
    if (mirrorBase) {
      urls.push(`${mirrorBase}/claude/claude-code-releases`);
    }
    if (!urls.includes(UPSTREAM_CLAUDE_RELEASES_URL)) {
      urls.push(UPSTREAM_CLAUDE_RELEASES_URL);
    }
    return urls;
  }

  private async fetchTextWithFallback(relPath: string): Promise<{ text: string; baseUrl: string }> {
    const bases = this.getCandidateBaseUrls();
    let lastError: Error | null = null;
    for (const baseUrl of bases) {
      try {
        const res = await this.fetchImpl(`${baseUrl}/${relPath}`, {
          redirect: "follow",
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} fetching ${baseUrl}/${relPath}`);
        }
        return { text: await res.text(), baseUrl };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }
    throw lastError ?? new Error(`Failed to fetch ${relPath}`);
  }

  private async downloadBinaryWithFallback(input: {
    readonly relPath: string;
    readonly destPath: string;
    readonly expectedSize: number | null;
    readonly preferredBaseUrl: string;
  }): Promise<{ readonly sha256: string; readonly bytes: number }> {
    const allBases = this.getCandidateBaseUrls();
    const orderedBases = [
      input.preferredBaseUrl,
      ...allBases.filter((b) => b !== input.preferredBaseUrl),
    ];

    let lastError: Error | null = null;
    for (const baseUrl of orderedBases) {
      let writer: NodeFS.WriteStream | null = null;
      try {
        const res = await this.fetchImpl(`${baseUrl}/${input.relPath}`, {
          redirect: "follow",
        });
        if (!res.ok || !res.body) {
          throw new Error(`HTTP ${res.status} downloading ${baseUrl}/${input.relPath}`);
        }
        const headerLength = Number.parseInt(res.headers.get("content-length") ?? "", 10);
        const totalBytes =
          Number.isFinite(headerLength) && headerLength > 0 ? headerLength : input.expectedSize;
        this.state = {
          ...this.state,
          phase: "downloading",
          downloadedBytes: 0,
          totalBytes,
          message: baseUrl.includes("downloads.botvis.dev")
            ? "正在通过国内高速通道下载 Claude Code..."
            : "正在下载 Claude Code...",
        };

        const hash = NodeCrypto.createHash("sha256");
        writer = NodeFS.createWriteStream(input.destPath, { mode: 0o755 });
        const reader = res.body.getReader();
        let downloadedBytes = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          hash.update(value);
          downloadedBytes += value.byteLength;
          this.state = {
            ...this.state,
            downloadedBytes,
            totalBytes,
          };
          if (!writer.write(value)) {
            await new Promise<void>((resolve, reject) => {
              writer!.once("drain", resolve);
              writer!.once("error", reject);
            });
          }
        }

        await new Promise<void>((resolve, reject) => {
          writer!.end((err?: Error | null) => {
            if (err) reject(err);
            else resolve();
          });
        });
        writer = null;
        return { sha256: hash.digest("hex"), bytes: downloadedBytes };
      } catch (err) {
        if (writer) {
          try {
            writer.destroy();
          } catch {}
        }
        try {
          NodeFS.rmSync(input.destPath, { force: true });
        } catch {}
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }
    throw lastError ?? new Error(`Failed to download ${input.relPath}`);
  }

  private async runInstall(operationId: string): Promise<void> {
    let tempFilePath: string | null = null;
    try {
      const platformKey = resolveClaudeReleasePlatformKey(this.platform, this.arch, this.env);
      if (!platformKey) {
        throw new Error(`Unsupported platform/arch for Claude Code: ${this.platform}/${this.arch}`);
      }

      const latestRes = await this.fetchTextWithFallback("latest");
      const version = latestRes.text.trim();
      if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version)) {
        throw new Error(`Invalid Claude Code release version: "${version}"`);
      }

      this.state = {
        ...this.state,
        version,
        message: `正在获取 Claude Code v${version} 清单...`,
      };

      const manifestRes = await this.fetchTextWithFallback(`${version}/manifest.json`);
      const manifest = JSON.parse(manifestRes.text) as ClaudeReleaseManifest;
      const platformEntry = manifest.platforms?.[platformKey];
      const expectedChecksum = platformEntry?.checksum?.trim().toLowerCase() ?? "";
      const binaryName =
        platformEntry?.binary?.trim() || (this.platform === "win32" ? "claude.exe" : "claude");
      const expectedSize =
        typeof platformEntry?.size === "number" && Number.isFinite(platformEntry.size)
          ? platformEntry.size
          : null;

      if (!/^[a-f0-9]{64}$/.test(expectedChecksum)) {
        throw new Error(
          `Platform "${platformKey}" missing checksum in Claude v${version} manifest`,
        );
      }

      const binDir = NodePath.join(this.homeDir, ".local", "bin");
      NodeFS.mkdirSync(binDir, { recursive: true });

      let finalInstallDir: string;
      if (this.platform === "win32") {
        finalInstallDir = binDir;
      } else {
        const xdgDataHome =
          this.env.XDG_DATA_HOME?.trim() || NodePath.join(this.homeDir, ".local", "share");
        finalInstallDir = NodePath.join(xdgDataHome, "claude", "versions");
        NodeFS.mkdirSync(finalInstallDir, { recursive: true });
      }

      tempFilePath = NodePath.join(finalInstallDir, `.claude-${version}-${operationId}.tmp`);
      const downloaded = await this.downloadBinaryWithFallback({
        relPath: `${version}/${platformKey}/${binaryName}`,
        destPath: tempFilePath,
        expectedSize,
        preferredBaseUrl: manifestRes.baseUrl,
      });

      this.state = {
        ...this.state,
        phase: "verifying",
        downloadedBytes: downloaded.bytes,
        totalBytes: expectedSize ?? downloaded.bytes,
        message: `正在校验 Claude Code v${version} 完整性...`,
      };

      if (downloaded.sha256.toLowerCase() !== expectedChecksum) {
        throw new Error(
          `Claude Code v${version} SHA-256 mismatch (expected ${expectedChecksum.slice(0, 12)}..., got ${downloaded.sha256.slice(0, 12)}...)`,
        );
      }

      this.state = {
        ...this.state,
        phase: "extracting",
        message: `正在安装 Claude Code v${version}...`,
      };

      let executablePath: string;
      if (this.platform === "win32") {
        executablePath = NodePath.join(binDir, "claude.exe");
        try {
          NodeFS.rmSync(executablePath, { force: true });
        } catch {}
        NodeFS.renameSync(tempFilePath, executablePath);
        tempFilePath = null;
      } else {
        const versionBinaryPath = NodePath.join(finalInstallDir, version);
        NodeFS.chmodSync(tempFilePath, 0o755);
        NodeFS.renameSync(tempFilePath, versionBinaryPath);
        tempFilePath = null;
        NodeFS.chmodSync(versionBinaryPath, 0o755);

        executablePath = NodePath.join(binDir, "claude");
        const tempLink = NodePath.join(binDir, `.claude-link-${operationId}`);
        try {
          NodeFS.rmSync(tempLink, { force: true });
        } catch {}
        NodeFS.symlinkSync(versionBinaryPath, tempLink);
        NodeFS.renameSync(tempLink, executablePath);
      }

      ensureDirOnProcessPath(binDir, this.platform);

      this.state = {
        ...this.state,
        phase: "verifying",
        message: `正在验证 Claude Code v${version} 运行状态...`,
      };

      const probedVersion = await this.probeVersionImpl(executablePath);
      if (!probedVersion) {
        throw new Error(`Installed Claude Code at ${executablePath} failed --version verification`);
      }

      this.state = {
        operationId,
        phase: "succeeded",
        downloadedBytes: downloaded.bytes,
        totalBytes: expectedSize ?? downloaded.bytes,
        version,
        installedVersion: probedVersion === "0.0.0" ? version : probedVersion,
        executablePath,
        source: "managed",
        message: `Claude Code v${version} 已安装就绪`,
      };
    } catch (err) {
      if (tempFilePath) {
        try {
          NodeFS.rmSync(tempFilePath, { force: true });
        } catch {}
      }
      const message = err instanceof Error ? err.message : String(err);
      this.state = {
        ...this.state,
        operationId,
        phase: "failed",
        message,
      };
    }
  }
}

let sharedInstaller: OfficialClaudeInstaller | null = null;

export function getSharedOfficialClaudeInstaller(): OfficialClaudeInstaller {
  if (!sharedInstaller) {
    sharedInstaller = new OfficialClaudeInstaller();
  }
  return sharedInstaller;
}
