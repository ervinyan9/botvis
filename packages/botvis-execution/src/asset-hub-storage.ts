// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type {
  AssetHubStorageSource,
  LocalAssetHubDiskCandidate,
  LocalAssetHubSettings,
} from "@botvis/contracts";

export const DEFAULT_ASSET_HUB_PORT = 14321;
export const DEFAULT_STAGING_RETENTION_DAYS = 14;
export const MIN_STAGING_RETENTION_DAYS = 1;
export const MAX_STAGING_RETENTION_DAYS = 365;
const ASSET_HUB_SETTINGS_FILENAME = "asset-hub-settings.json";
const GIB = 1024 * 1024 * 1024;
const WINDOWS_DATA_DRIVE_MIN_FREE_BYTES = 10 * GIB;
const MACOS_HOME_COMFORTABLE_FREE_BYTES = 20 * GIB;

export interface DiskSpaceInfo {
  readonly freeBytes: number;
  readonly totalBytes: number;
}

export interface StorageProbeAdapter {
  readonly platform: NodeJS.Platform;
  readonly homeDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly statfs: (targetPath: string) => DiskSpaceInfo | null;
  readonly getDeviceId: (targetPath: string) => number | bigint | null;
  readonly exists: (targetPath: string) => boolean;
  readonly readdirNames: (targetPath: string) => ReadonlyArray<string>;
  readonly isWritable: (targetPath: string) => boolean;
  /**
   * Returns Windows fixed local drive letters (e.g. ["C:", "D:"]).
   * Avoids blindly probing disconnected network/WebDAV/optical drive letters
   * whose synchronous fs.existsSync/statfsSync calls can block the event loop.
   */
  readonly listWindowsFixedDrives?: (() => ReadonlyArray<string>) | undefined;
}

const WINDOWS_FIXED_DRIVES_CACHE_TTL_MS = 60_000;
let cachedWindowsFixedDrives: {
  readonly expiresAt: number;
  readonly drives: ReadonlyArray<string>;
} | null = null;

function defaultListWindowsFixedDrives(systemDrive: string): ReadonlyArray<string> {
  const normalizedSystem = systemDrive.replace(/\\+$/, "").toUpperCase() || "C:";
  const now = Date.now();
  if (cachedWindowsFixedDrives && cachedWindowsFixedDrives.expiresAt > now) {
    return cachedWindowsFixedDrives.drives;
  }
  const found = new Set<string>([normalizedSystem]);
  try {
    // Query only DriveType=3 (local fixed disks) so disconnected SMB/WebDAV/optical
    // drives never stall startup or status polling on Windows.
    const stdout = NodeChildProcess.execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3').DeviceID",
      ],
      {
        encoding: "utf8",
        timeout: 3000,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    for (const rawLine of stdout.split(/\r?\n/)) {
      const cleaned = rawLine.trim().toUpperCase();
      if (/^[A-Z]:$/.test(cleaned)) {
        found.add(cleaned);
      }
    }
  } catch {
    // Fall back safely to the system drive only rather than scanning A-Z blindly.
  }
  const drives = [...found].sort();
  cachedWindowsFixedDrives = {
    expiresAt: now + WINDOWS_FIXED_DRIVES_CACHE_TTL_MS,
    drives,
  };
  return drives;
}

function defaultStatfs(targetPath: string): DiskSpaceInfo | null {
  try {
    const stat = NodeFS.statfsSync(targetPath);
    const blockSize = Number(stat.bsize || 0);
    const freeBlocks = Number(stat.bavail ?? stat.bfree ?? 0);
    const totalBlocks = Number(stat.blocks || 0);
    if (!Number.isFinite(blockSize) || blockSize <= 0 || totalBlocks <= 0) {
      return null;
    }
    return {
      freeBytes: Math.max(0, Math.floor(freeBlocks * blockSize)),
      totalBytes: Math.max(0, Math.floor(totalBlocks * blockSize)),
    };
  } catch {
    return null;
  }
}

function defaultGetDeviceId(targetPath: string): number | bigint | null {
  try {
    return NodeFS.statSync(targetPath).dev;
  } catch {
    return null;
  }
}

function defaultIsWritable(targetPath: string): boolean {
  try {
    // Walk up until an existing directory is found, then check W_OK
    let current = targetPath;
    for (let depth = 0; depth < 8; depth += 1) {
      if (NodeFS.existsSync(current)) {
        const st = NodeFS.statSync(current);
        if (!st.isDirectory()) return false;
        NodeFS.accessSync(current, NodeFS.constants.W_OK | NodeFS.constants.R_OK);
        return true;
      }
      const parent = NodePath.dirname(current);
      if (parent === current) break;
      current = parent;
    }
    return false;
  } catch {
    return false;
  }
}

export function createDefaultStorageProbeAdapter(
  overrides: Partial<StorageProbeAdapter> = {},
): StorageProbeAdapter {
  // oxlint-disable-next-line t3code/no-global-process-runtime -- plain Node helper outside Effect runtime
  const platform = overrides.platform ?? NodeOS.platform();
  const env = overrides.env ?? process.env;
  const systemDrive = (env.SystemDrive?.trim() || "C:").replace(/\\+$/, "").toUpperCase();
  return {
    platform,
    homeDir: overrides.homeDir ?? NodeOS.homedir(),
    env,
    statfs: overrides.statfs ?? defaultStatfs,
    getDeviceId: overrides.getDeviceId ?? defaultGetDeviceId,
    exists: overrides.exists ?? ((p) => NodeFS.existsSync(p)),
    readdirNames:
      overrides.readdirNames ??
      ((p) => {
        try {
          return NodeFS.readdirSync(p);
        } catch {
          return [];
        }
      }),
    isWritable: overrides.isWritable ?? defaultIsWritable,
    listWindowsFixedDrives:
      overrides.listWindowsFixedDrives ??
      (overrides.exists
        ? undefined
        : () =>
            platform === "win32" ? defaultListWindowsFixedDrives(systemDrive) : [systemDrive]),
  };
}

export function statDiskSpaceForPath(targetPath: string): DiskSpaceInfo {
  let current = NodePath.resolve(targetPath);
  for (let depth = 0; depth < 12; depth += 1) {
    if (NodeFS.existsSync(current)) {
      const info = defaultStatfs(current);
      if (info) return info;
    }
    const parent = NodePath.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return { freeBytes: 0, totalBytes: 0 };
}

export function expandHomePath(rawPath: string, homeDir = NodeOS.homedir()): string {
  const trimmed = rawPath.trim();
  if (trimmed === "~") return homeDir;
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return NodePath.join(homeDir, trimmed.slice(2));
  }
  return trimmed;
}

export function formatBytesShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value >= 100 || unitIndex === 0 ? Math.round(value) : value.toFixed(1)} ${units[unitIndex]}`;
}

export interface ResolvedAssetHubStorage {
  readonly effectiveStorageDir: string;
  readonly storageSource: AssetHubStorageSource;
  readonly diskCandidates: ReadonlyArray<LocalAssetHubDiskCandidate>;
}

const MACOS_SKIP_VOLUME_NAMES = new Set([
  "Macintosh HD",
  "Macintosh HD - Data",
  "Preboot",
  "Recovery",
  "VM",
  "Update",
  "com.apple.TimeMachine.localsnapshots",
]);

function joinPlatformPath(platform: NodeJS.Platform, ...parts: string[]): string {
  return platform === "win32" ? NodePath.win32.join(...parts) : NodePath.posix.join(...parts);
}

/**
 * Inspects available disks/volumes on the current OS and selects the best default
 * storage directory for large media assets (images, videos, content packages).
 */
export function detectAssetHubDiskCandidates(adapterInput?: Partial<StorageProbeAdapter>): {
  readonly recommendedPath: string;
  readonly recommendedSource: Exclude<AssetHubStorageSource, "custom">;
  readonly candidates: ReadonlyArray<LocalAssetHubDiskCandidate>;
} {
  const probe = createDefaultStorageProbeAdapter(adapterInput);

  if (probe.platform === "win32") {
    const systemDrive = (probe.env.SystemDrive?.trim() || "C:").toUpperCase();
    const localAppData =
      probe.env.LOCALAPPDATA?.trim() ||
      joinPlatformPath("win32", probe.homeDir, "AppData", "Local");
    const systemDefaultPath = joinPlatformPath("win32", localAppData, "Botvis", "asset-hub");

    const normalizedSystemDrive = systemDrive.replace(/\\+$/, "");
    const candidateDriveLetters = probe.listWindowsFixedDrives
      ? [
          ...new Set(
            [normalizedSystemDrive, ...probe.listWindowsFixedDrives()]
              .map((d) => d.trim().replace(/\\+$/, "").toUpperCase())
              .filter((d) => /^[A-Z]:$/.test(d)),
          ),
        ].sort()
      : Array.from({ length: 24 }, (_, idx) => `${String.fromCharCode(67 + idx)}:`);

    const rawCandidates: Array<Omit<LocalAssetHubDiskCandidate, "recommended" | "reason">> = [];
    for (const driveId of candidateDriveLetters) {
      const letter = driveId[0]!;
      const driveRoot = `${letter}:\\`;
      const isSystemDrive = driveId === normalizedSystemDrive;
      if (!isSystemDrive && !probe.exists(driveRoot)) continue;
      const space = probe.statfs(driveRoot);
      if (!space || space.totalBytes <= 0) continue;
      const targetPath = isSystemDrive
        ? systemDefaultPath
        : joinPlatformPath("win32", driveRoot, "BotvisAssetHub");
      const writable = probe.isWritable(isSystemDrive ? localAppData : driveRoot);
      rawCandidates.push({
        path: targetPath,
        label: isSystemDrive ? `${letter}: 系统盘 (默认)` : `${letter}: 数据盘`,
        mountPoint: driveRoot,
        freeBytes: space.freeBytes,
        totalBytes: space.totalBytes,
        isSystemDrive,
        writable,
      });
    }

    const writableNonSystem = rawCandidates
      .filter((c) => !c.isSystemDrive && c.writable)
      .sort((a, b) => b.freeBytes - a.freeBytes);
    const writableSystem = rawCandidates.find((c) => c.isSystemDrive && c.writable) ?? null;

    let best = writableNonSystem[0] ?? writableSystem ?? rawCandidates[0] ?? null;
    let source: Exclude<AssetHubStorageSource, "custom"> = "default_fallback";

    if (
      writableNonSystem[0] &&
      (writableNonSystem[0].freeBytes >= WINDOWS_DATA_DRIVE_MIN_FREE_BYTES ||
        !writableSystem ||
        writableNonSystem[0].freeBytes > writableSystem.freeBytes)
    ) {
      best = writableNonSystem[0];
      source = "auto_windows_drive";
    } else if (writableSystem) {
      best = writableSystem;
      source = "default_fallback";
    }

    const recommendedPath = best?.path ?? systemDefaultPath;
    const candidates: LocalAssetHubDiskCandidate[] = rawCandidates
      .sort((a, b) => {
        if (a.path === recommendedPath) return -1;
        if (b.path === recommendedPath) return 1;
        return b.freeBytes - a.freeBytes;
      })
      .map((c) => ({
        ...c,
        recommended: c.path === recommendedPath,
        reason:
          c.path === recommendedPath
            ? !c.isSystemDrive
              ? `Windows 非系统数据盘中可用空间最大（剩余 ${formatBytesShort(c.freeBytes)}）`
              : `Windows 默认用户目录（剩余 ${formatBytesShort(c.freeBytes)}）`
            : c.writable
              ? `可用空间 ${formatBytesShort(c.freeBytes)}`
              : "当前目录不可写",
      }));

    return { recommendedPath, recommendedSource: source, candidates };
  }

  if (probe.platform === "darwin") {
    const homeAssetDir = joinPlatformPath("darwin", probe.homeDir, "BotvisAssetHub");
    const homeSpace = probe.statfs(probe.homeDir) ?? { freeBytes: 0, totalBytes: 0 };
    const homeDev = probe.getDeviceId(probe.homeDir);
    const homeWritable = probe.isWritable(probe.homeDir);

    const rawCandidates: Array<Omit<LocalAssetHubDiskCandidate, "recommended" | "reason">> = [
      {
        path: homeAssetDir,
        label: "本机主盘 (~/BotvisAssetHub)",
        mountPoint: probe.homeDir,
        freeBytes: homeSpace.freeBytes,
        totalBytes: homeSpace.totalBytes,
        isSystemDrive: true,
        writable: homeWritable,
      },
    ];

    const seenDevs = new Set<string>(homeDev !== null ? [String(homeDev)] : []);
    if (probe.exists("/Volumes")) {
      for (const name of probe.readdirNames("/Volumes")) {
        if (!name || name.startsWith(".") || MACOS_SKIP_VOLUME_NAMES.has(name)) continue;
        const volMount = joinPlatformPath("darwin", "/Volumes", name);
        const dev = probe.getDeviceId(volMount);
        if (dev !== null && seenDevs.has(String(dev))) continue;
        const space = probe.statfs(volMount);
        if (!space || space.totalBytes <= 0) continue;
        const writable = probe.isWritable(volMount);
        if (!writable) continue;
        if (dev !== null) seenDevs.add(String(dev));
        rawCandidates.push({
          path: joinPlatformPath("darwin", volMount, "BotvisAssetHub"),
          label: `外置/数据卷 (${name})`,
          mountPoint: volMount,
          freeBytes: space.freeBytes,
          totalBytes: space.totalBytes,
          isSystemDrive: false,
          writable,
        });
      }
    }

    const extraVolumes = rawCandidates
      .filter((c) => !c.isSystemDrive && c.writable)
      .sort((a, b) => b.freeBytes - a.freeBytes);

    let recommendedPath = homeAssetDir;
    let source: Exclude<AssetHubStorageSource, "custom"> = "auto_macos_home";
    if (
      extraVolumes[0] &&
      (!homeWritable ||
        (homeSpace.freeBytes < MACOS_HOME_COMFORTABLE_FREE_BYTES &&
          extraVolumes[0].freeBytes > homeSpace.freeBytes * 1.5))
    ) {
      recommendedPath = extraVolumes[0].path;
      source = "auto_macos_volume";
    }

    const candidates: LocalAssetHubDiskCandidate[] = rawCandidates
      .sort((a, b) => {
        if (a.path === recommendedPath) return -1;
        if (b.path === recommendedPath) return 1;
        return b.freeBytes - a.freeBytes;
      })
      .map((c) => ({
        ...c,
        recommended: c.path === recommendedPath,
        reason:
          c.path === recommendedPath
            ? c.isSystemDrive
              ? `macOS APFS 主卷常驻高速可用（剩余 ${formatBytesShort(c.freeBytes)}）`
              : `主盘空间较紧张，自动推荐大容量可写卷（剩余 ${formatBytesShort(c.freeBytes)}）`
            : `外置/扩展卷可用空间 ${formatBytesShort(c.freeBytes)}`,
      }));

    return { recommendedPath, recommendedSource: source, candidates };
  }

  // Linux & other POSIX systems
  const homeAssetDir = joinPlatformPath("linux", probe.homeDir, "BotvisAssetHub");
  const homeSpace = probe.statfs(probe.homeDir) ?? { freeBytes: 0, totalBytes: 0 };
  const homeDev = probe.getDeviceId(probe.homeDir);
  const homeWritable = probe.isWritable(probe.homeDir);

  const rawCandidates: Array<Omit<LocalAssetHubDiskCandidate, "recommended" | "reason">> = [
    {
      path: homeAssetDir,
      label: "用户目录 (~/BotvisAssetHub)",
      mountPoint: probe.homeDir,
      freeBytes: homeSpace.freeBytes,
      totalBytes: homeSpace.totalBytes,
      isSystemDrive: true,
      writable: homeWritable,
    },
  ];
  const seenDevs = new Set<string>(homeDev !== null ? [String(homeDev)] : []);

  const linuxMountBases = ["/data", "/mnt", "/media"];
  for (const base of linuxMountBases) {
    if (!probe.exists(base)) continue;
    const dirsToCheck =
      base === "/data"
        ? [base]
        : probe
            .readdirNames(base)
            .filter((n) => n && !n.startsWith("."))
            .map((n) => joinPlatformPath("linux", base, n));

    for (const mountDir of dirsToCheck) {
      const dev = probe.getDeviceId(mountDir);
      if (dev !== null && seenDevs.has(String(dev))) continue;
      const space = probe.statfs(mountDir);
      if (!space || space.totalBytes <= 0) continue;
      if (!probe.isWritable(mountDir)) continue;
      if (dev !== null) seenDevs.add(String(dev));
      rawCandidates.push({
        path: joinPlatformPath("linux", mountDir, "BotvisAssetHub"),
        label: `数据挂载点 (${mountDir})`,
        mountPoint: mountDir,
        freeBytes: space.freeBytes,
        totalBytes: space.totalBytes,
        isSystemDrive: false,
        writable: true,
      });
    }
  }

  const bestExtra = rawCandidates
    .filter((c) => !c.isSystemDrive && c.writable)
    .sort((a, b) => b.freeBytes - a.freeBytes)[0];

  let recommendedPath = homeAssetDir;
  let source: Exclude<AssetHubStorageSource, "custom"> = "default_fallback";
  if (bestExtra && (!homeWritable || bestExtra.freeBytes > homeSpace.freeBytes * 1.15)) {
    recommendedPath = bestExtra.path;
    source = "auto_linux_mount";
  }

  const candidates: LocalAssetHubDiskCandidate[] = rawCandidates
    .sort((a, b) => {
      if (a.path === recommendedPath) return -1;
      if (b.path === recommendedPath) return 1;
      return b.freeBytes - a.freeBytes;
    })
    .map((c) => ({
      ...c,
      recommended: c.path === recommendedPath,
      reason:
        c.path === recommendedPath
          ? `当前可用空间最大（剩余 ${formatBytesShort(c.freeBytes)}）`
          : `可用空间 ${formatBytesShort(c.freeBytes)}`,
    }));

  return { recommendedPath, recommendedSource: source, candidates };
}

export function resolveAssetHubStorage(
  customStorageDir: string | null | undefined,
  adapterInput?: Partial<StorageProbeAdapter>,
): ResolvedAssetHubStorage {
  const probe = createDefaultStorageProbeAdapter(adapterInput);
  const detected = detectAssetHubDiskCandidates(probe);
  const trimmedCustom = customStorageDir?.trim();
  if (trimmedCustom) {
    const expanded = expandHomePath(trimmedCustom, probe.homeDir);
    const resolved =
      probe.platform === "win32" ? NodePath.win32.resolve(expanded) : NodePath.resolve(expanded);
    return {
      effectiveStorageDir: resolved,
      storageSource: "custom",
      diskCandidates: detected.candidates,
    };
  }
  return {
    effectiveStorageDir: detected.recommendedPath,
    storageSource: detected.recommendedSource,
    diskCandidates: detected.candidates,
  };
}

export function generateAssetHubApiToken(): string {
  return `bvah_${NodeCrypto.randomBytes(24).toString("hex")}`;
}

export function normalizeStagingRetentionDays(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return DEFAULT_STAGING_RETENTION_DAYS;
  }
  return Math.min(
    MAX_STAGING_RETENTION_DAYS,
    Math.max(MIN_STAGING_RETENTION_DAYS, Math.trunc(raw)),
  );
}

export function createDefaultLocalAssetHubSettings(): LocalAssetHubSettings {
  return {
    enabled: true,
    customStorageDir: null,
    stagingRetentionDays: DEFAULT_STAGING_RETENTION_DAYS,
    apiPort: DEFAULT_ASSET_HUB_PORT,
    allowRemoteAccess: false,
    allowLocalNoAuth: true,
    apiToken: generateAssetHubApiToken(),
  };
}

export function getAssetHubSettingsFilePath(botvisDataDir: string): string {
  return NodePath.join(botvisDataDir, ASSET_HUB_SETTINGS_FILENAME);
}

export function loadLocalAssetHubSettings(botvisDataDir: string): LocalAssetHubSettings {
  const filePath = getAssetHubSettingsFilePath(botvisDataDir);
  if (!NodeFS.existsSync(filePath)) {
    const defaults = createDefaultLocalAssetHubSettings();
    saveLocalAssetHubSettings(botvisDataDir, defaults);
    return defaults;
  }
  try {
    const raw = JSON.parse(NodeFS.readFileSync(filePath, "utf8")) as Partial<LocalAssetHubSettings>;
    const apiPort =
      typeof raw.apiPort === "number" &&
      Number.isInteger(raw.apiPort) &&
      raw.apiPort >= 1024 &&
      raw.apiPort <= 65535
        ? raw.apiPort
        : DEFAULT_ASSET_HUB_PORT;
    const apiToken =
      typeof raw.apiToken === "string" && raw.apiToken.trim().length >= 16
        ? raw.apiToken.trim()
        : generateAssetHubApiToken();
    const settings: LocalAssetHubSettings = {
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
      customStorageDir:
        typeof raw.customStorageDir === "string" && raw.customStorageDir.trim().length > 0
          ? raw.customStorageDir.trim()
          : null,
      stagingRetentionDays: normalizeStagingRetentionDays(raw.stagingRetentionDays),
      apiPort,
      allowRemoteAccess: Boolean(raw.allowRemoteAccess),
      allowLocalNoAuth: typeof raw.allowLocalNoAuth === "boolean" ? raw.allowLocalNoAuth : true,
      apiToken,
    };
    if (!raw.apiToken) {
      saveLocalAssetHubSettings(botvisDataDir, settings);
    }
    return settings;
  } catch {
    const defaults = createDefaultLocalAssetHubSettings();
    saveLocalAssetHubSettings(botvisDataDir, defaults);
    return defaults;
  }
}

export function saveLocalAssetHubSettings(
  botvisDataDir: string,
  settings: LocalAssetHubSettings,
): LocalAssetHubSettings {
  NodeFS.mkdirSync(botvisDataDir, { recursive: true });
  const filePath = getAssetHubSettingsFilePath(botvisDataDir);
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  NodeFS.writeFileSync(tmpPath, JSON.stringify(settings, null, 2) + "\n", {
    encoding: "utf8",
    mode: 0o600,
  });
  NodeFS.renameSync(tmpPath, filePath);
  return settings;
}

export function listLanIpv4Addresses(): ReadonlyArray<string> {
  const interfaces = NodeOS.networkInterfaces();
  const addresses: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === "IPv4" && !entry.internal && entry.address) {
        if (!addresses.includes(entry.address)) {
          addresses.push(entry.address);
        }
      }
    }
  }
  return addresses;
}
