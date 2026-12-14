// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import type {
  KeychainDiscoverResult,
  KeychainImportInput,
  KeychainSecretCandidate,
  SecretScope,
  VaultImportResult,
} from "./types.ts";
import {
  inferSecretKind,
  normalizeSecretKey,
  type SecretImportEntryInput,
  type SecretVaultService,
} from "./secret-vault.ts";

export interface ParsedKeychainGenericItem {
  readonly service: string;
  readonly account: string;
  readonly label: string;
  readonly description: string | null;
}

export interface MacOsKeychainRunner {
  readonly platform?: string | undefined;
  readonly dumpKeychain?: (() => string) | undefined;
  readonly readGenericPassword?: ((service: string, account: string) => string) | undefined;
}

const SYSTEM_SERVICE_PREFIXES = [
  "com.apple.",
  "apple ",
  "appleid",
  "icloud",
  "airport",
  "wi-fi",
  "wifi",
  "cloudkit",
  "homekit",
  "findmy",
  "handoff",
  "continuity",
  "apsd",
  "ids:",
  "safari",
  "facetime",
  "imessage",
  "siri",
  "time machine",
  "timemachine",
  "kerberos",
  "login.keychain",
  "com.microsoft.oneauth",
  "com.microsoft.adal",
  "com.microsoft.identity",
  "com.google.chrome",
  "chrome safe storage",
  "chromium safe storage",
  "brave safe storage",
  "edge safe storage",
  "electron safe storage",
  "slack safe storage",
  "code safe storage",
  "cursor safe storage",
  "discord safe storage",
  "figma safe storage",
  "notion safe storage",
  "antigravity safe storage",
  "botvis-vault",
  "t3code",
];

const SYSTEM_SERVICE_EXACT = new Set([
  "AirPort",
  "iCloud",
  "Apple ID",
  "Apple Persistent State Encryption",
  "IDS",
  "Messages",
  "Mail",
  "Calendar",
  "Contacts",
  "Keychain",
  "Local Items",
]);

function decodeKeychainBlobValue(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "<NULL>") return null;

  // Format: 0xHEXBYTES  "..." (macOS security dump-keychain emits hex for UTF-8 / special chars)
  const hexMatch = /^0x([0-9A-Fa-f]+)(?:\s|$)/.exec(trimmed);
  if (hexMatch && hexMatch[1]) {
    try {
      const buf = Buffer.from(hexMatch[1], "hex");
      const decoded = buf.toString("utf8").replace(/\0+$/g, "");
      if (decoded.trim()) return decoded;
    } catch {
      // Fall through to quoted string parsing.
    }
  }

  // Format: "quoted string"
  const quotedMatch = /^"((?:\\.|[^"\\])*)"/.exec(trimmed);
  if (quotedMatch && quotedMatch[1] !== undefined) {
    return quotedMatch[1]
      .replace(/\\([0-7]{3})/g, (_m, oct: string) => String.fromCharCode(parseInt(oct, 8)))
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }

  return null;
}

/**
 * Parses `security dump-keychain` stdout (without `-d`, so no password decryption or OS prompts occur)
 * and extracts unique generic password (`class: "genp"`) metadata entries.
 */
export function parseMacOsKeychainDump(dumpText: string): ParsedKeychainGenericItem[] {
  const blocks = dumpText.split(/^keychain:\s+/m).slice(1);
  const items: ParsedKeychainGenericItem[] = [];
  const seen = new Set<string>();

  for (const block of blocks) {
    const classMatch = /^\s*class:\s*"([^"]+)"/m.exec(block);
    if (!classMatch || classMatch[1] !== "genp") continue;

    let service = "";
    let account = "";
    let label = "";
    let description: string | null = null;

    for (const rawLine of block.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line.startsWith('"svce"<blob>=')) {
        service = decodeKeychainBlobValue(line.slice('"svce"<blob>='.length)) ?? "";
      } else if (line.startsWith('"acct"<blob>=')) {
        account = decodeKeychainBlobValue(line.slice('"acct"<blob>='.length)) ?? "";
      } else if (line.startsWith("0x00000007 <blob>=")) {
        label = decodeKeychainBlobValue(line.slice("0x00000007 <blob>=".length)) ?? "";
      } else if (line.startsWith('"desc"<blob>=')) {
        description = decodeKeychainBlobValue(line.slice('"desc"<blob>='.length));
      }
    }

    const trimmedService = service.trim();
    const trimmedAccount = account.trim();
    if (!trimmedService) continue;

    const dedupeKey = `${trimmedService}\u0000${trimmedAccount}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    items.push({
      service: trimmedService,
      account: trimmedAccount,
      label: label.trim() || trimmedService,
      description: description?.trim() || null,
    });
  }

  return items;
}

export function isSystemKeychainItem(item: {
  readonly service: string;
  readonly account: string;
  readonly label?: string | undefined;
}): boolean {
  const service = item.service.trim();
  if (!service) return true;
  if (SYSTEM_SERVICE_EXACT.has(service)) return true;

  const lower = service.toLowerCase();
  if (SYSTEM_SERVICE_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return true;
  }
  if (lower.endsWith(" safe storage") || lower.includes("safe storage")) {
    return true;
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(service)) {
    return true;
  }
  return false;
}

function normalizeSegment(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9/_-]+/g, "_")
    .replace(/^[_/]+|[_/]+$/g, "")
    .replace(/\/{2,}/g, "/");
}

export function suggestVaultKeyFromKeychain(service: string, account: string): string {
  const svcNorm = normalizeSegment(service);
  const acctNorm = normalizeSegment(account);
  const currentUser = (() => {
    try {
      return NodeOS.userInfo().username.toLowerCase();
    } catch {
      return "";
    }
  })();

  if (
    !acctNorm ||
    acctNorm === svcNorm ||
    acctNorm === "default" ||
    (currentUser && acctNorm === normalizeSegment(currentUser))
  ) {
    return normalizeSecretKey(svcNorm || "keychain_secret");
  }
  return normalizeSecretKey(`${svcNorm}/${acctNorm}`);
}

function defaultDumpKeychain(): string {
  return NodeChildProcess.execFileSync("security", ["dump-keychain"], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 15_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function defaultReadGenericPassword(service: string, account: string): string {
  const args = ["find-generic-password", "-s", service];
  if (account) {
    args.push("-a", account);
  }
  args.push("-w");
  const out = NodeChildProcess.execFileSync("security", args, {
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
    timeout: 20_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return out.replace(/\r?\n$/, "");
}

function detectHostPlatform(): string {
  // oxlint-disable-next-line t3code/no-global-process-runtime -- plain Node helper outside Effect runtime
  return NodeOS.platform();
}

/**
 * Discovers macOS Keychain generic-password metadata candidates without reading secret values.
 */
export function discoverMacOsKeychainSecrets(
  vault: SecretVaultService,
  options?: {
    readonly includeSystem?: boolean | undefined;
    readonly query?: string | undefined;
    readonly runner?: MacOsKeychainRunner | undefined;
  },
): KeychainDiscoverResult {
  const platform = options?.runner?.platform ?? detectHostPlatform();
  if (platform !== "darwin") {
    return {
      supported: false,
      platform,
      candidates: [],
      totalScanned: 0,
      filteredSystemCount: 0,
      warnings: ["macOS Keychain discovery is only available on macOS."],
    };
  }

  const warnings: string[] = [];
  let dumpText = "";
  try {
    const dumpFn = options?.runner?.dumpKeychain ?? defaultDumpKeychain;
    dumpText = dumpFn();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      supported: true,
      platform,
      candidates: [],
      totalScanned: 0,
      filteredSystemCount: 0,
      warnings: [`Failed to inspect macOS Keychain metadata: ${msg}`],
    };
  }

  const parsed = parseMacOsKeychainDump(dumpText);
  const existingByKey = new Map(vault.listSecrets().map((s) => [s.key, s]));
  const includeSystem = Boolean(options?.includeSystem);
  const query = options?.query?.trim().toLowerCase() ?? "";

  let filteredSystemCount = 0;
  const candidates: KeychainSecretCandidate[] = [];

  for (const item of parsed) {
    const isSystem = isSystemKeychainItem(item);
    if (isSystem) {
      filteredSystemCount += 1;
      if (!includeSystem) continue;
    }

    const suggestedKey = suggestVaultKeyFromKeychain(item.service, item.account);
    const existing = existingByKey.get(suggestedKey) ?? null;
    const candidate: KeychainSecretCandidate = {
      id: `${item.service}::${item.account}`,
      service: item.service,
      account: item.account,
      label: item.account ? `${item.service} (${item.account})` : item.label,
      description: item.description,
      suggestedKey,
      suggestedKind: inferSecretKind(`${item.service} ${item.account}`, item.label),
      alreadyExists: Boolean(existing),
      existingSecretId: existing?.id ?? null,
      isSystemItem: isSystem,
    };

    if (query) {
      const haystack = [
        candidate.service,
        candidate.account,
        candidate.label,
        candidate.description ?? "",
        candidate.suggestedKey,
        candidate.suggestedKind,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(query)) continue;
    }

    candidates.push(candidate);
  }

  candidates.sort((a, b) => {
    if (a.isSystemItem !== b.isSystemItem) return a.isSystemItem ? 1 : -1;
    if (a.alreadyExists !== b.alreadyExists) return a.alreadyExists ? 1 : -1;
    const svcCmp = a.service.localeCompare(b.service);
    return svcCmp !== 0 ? svcCmp : a.account.localeCompare(b.account);
  });

  return {
    supported: true,
    platform,
    candidates,
    totalScanned: parsed.length,
    filteredSystemCount,
    warnings,
  };
}

/**
 * Reads only the user-selected macOS Keychain items and encrypts them into Botvis Secret Vault.
 * Never returns plaintext secret values.
 */
export function importMacOsKeychainSecrets(
  vault: SecretVaultService,
  input: KeychainImportInput,
  options?: {
    readonly actor?: string | undefined;
    readonly runner?: MacOsKeychainRunner | undefined;
  },
): VaultImportResult {
  const platform = options?.runner?.platform ?? detectHostPlatform();
  if (platform !== "darwin") {
    throw new Error("macOS Keychain import is only available on macOS");
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error("At least one Keychain item must be selected for import");
  }

  const readFn = options?.runner?.readGenericPassword ?? defaultReadGenericPassword;
  const warnings: string[] = [];
  const entries: SecretImportEntryInput[] = [];
  const defaultScope: SecretScope =
    input.defaultScope === "bot" || input.defaultScope === "project"
      ? input.defaultScope
      : "global";

  for (const item of input.items) {
    const service = item.service?.trim();
    const account = item.account?.trim() ?? "";
    if (!service) continue;
    try {
      const value = readFn(service, account);
      if (!value) {
        warnings.push(`Skipped "${service}${account ? ` / ${account}` : ""}": empty secret value.`);
        continue;
      }
      const key = item.key?.trim()
        ? normalizeSecretKey(item.key)
        : suggestVaultKeyFromKeychain(service, account);
      const label = item.label?.trim() || (account ? `${service} (${account})` : service);
      const scope: SecretScope = item.scope ?? defaultScope;
      entries.push({
        key,
        label,
        value,
        kind: item.kind ?? inferSecretKind(`${service} ${account}`, label),
        scope,
        botId: scope === "bot" ? (item.botId ?? input.defaultBotId ?? null) : null,
        projectId: scope === "project" ? (item.projectId ?? input.defaultProjectId ?? null) : null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnings.push(
        `Failed to read Keychain item "${service}${account ? ` / ${account}` : ""}": ${msg}`,
      );
    }
  }

  return vault.importEntries({
    format: "keychain",
    entries,
    strategy: input.strategy,
    warnings,
    actor: options?.actor ?? "local-user",
  });
}
