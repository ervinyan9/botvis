import {
  NonNegativeInt,
  ProviderDriverKind,
  ProviderInstanceId,
  defaultInstanceIdForDriver,
  isIsolatedProviderLocalConfigDirName,
  type CodexAccountImportItemResult,
  type ProviderImportCodexAccountsInput,
  type ProviderImportCodexAccountsResult,
  type ProviderInstanceConfig,
  type ProviderInstanceConfigMap,
  type ServerProvider,
} from "@t3tools/contracts";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import {
  DEFAULT_CODEX_OAUTH_CLIENT_ID,
  DEFAULT_CODEX_OAUTH_ISSUER,
  decodeJwtPayloadSafe,
  parseCodexAccountImportSources,
  safeCodexSlug,
  validateAndNormalizeCodexAccount,
  type ParsedCodexAccountCredentials,
  type ParsedCodexAccountItem,
} from "@t3tools/shared/codexAccountImport";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as ServerSettingsService from "../serverSettings.ts";

const CODEX_DRIVER = ProviderDriverKind.make("codex");
const DEFAULT_CODEX_INSTANCE_ID = ProviderInstanceId.make("codex");
const INSTANCE_ID_MAX_CHARS = 64;
export const CODEX_IMPORT_MARKER_FILE = ".botvis-imported-codex-home.json";
const CODEX_IMPORT_MARKER_OWNER = "botvis-codex-import";
const IMPORTED_CODEX_DIR_PATTERN = /^\.codex-[a-z0-9_-]+$/i;

const DEFAULT_CODEX_CONFIG_TOML = [
  'sandbox_mode = "danger-full-access"',
  'approval_policy = "never"',
  "",
  "[notice]",
  "hide_rate_limit_model_nudge = true",
  "",
].join("\n");

const JWT_LIKE_PATTERN = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g;
const OPENAI_AUTH_CLAIM = "https://api.openai.com/auth";
const OPENAI_PROFILE_CLAIM = "https://api.openai.com/profile";

const decodeUnknownJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const encodePrettyJson = Schema.encodeUnknownEffect(
  Schema.fromJsonString(Schema.Unknown, { space: 2 }),
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeEmailKey(email: string | undefined): string | undefined {
  const value = nonEmptyString(email);
  return value ? value.toLowerCase() : undefined;
}

function normalizeAccountIdKey(accountId: string | undefined): string | undefined {
  const value = nonEmptyString(accountId);
  return value ? value.toLowerCase() : undefined;
}

function toDisplayPath(path: Path.Path, homeDirectory: string, fullPath: string): string {
  const relative = path.relative(homeDirectory, fullPath);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    return fullPath;
  }
  return `~/${relative.replaceAll("\\", "/")}`;
}

function sanitizeErrorMessage(
  rawMessage: string,
  secrets: ReadonlyArray<string | undefined>,
): string {
  let sanitized = rawMessage;
  for (const secret of secrets) {
    const value = nonEmptyString(secret);
    if (value && value.length >= 6) {
      sanitized = sanitized.replaceAll(value, "[REDACTED]");
    }
  }
  sanitized = sanitized.replace(JWT_LIKE_PATTERN, "[REDACTED_TOKEN]").trim();
  return sanitized || "Failed to import Codex account.";
}

function allocateCodexInstanceId(rawSeed: string, usedIds: Set<string>): ProviderInstanceId {
  const slug = rawSeed
    .replace(/[^a-zA-Z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  const normalizedSlug = slug.startsWith("codex")
    ? slug.slice("codex".length).replace(/^[-_]+|[-_]+$/g, "") || slug
    : slug;
  const base = `codex_${normalizedSlug || "account"}`.slice(0, INSTANCE_ID_MAX_CHARS);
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
  const fallback = `codex_imported_${usedIds.size}`.slice(0, INSTANCE_ID_MAX_CHARS);
  usedIds.add(fallback);
  return ProviderInstanceId.make(fallback);
}

function extractEmailFromDisplayName(displayName: string | undefined): string | undefined {
  const value = nonEmptyString(displayName);
  if (!value) return undefined;
  const match = /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/.exec(value);
  return match?.[1];
}

interface ExistingCodexInstanceRecord {
  readonly instanceId: ProviderInstanceId;
  readonly isImplicitDefault: boolean;
  readonly configEntry: ProviderInstanceConfig | undefined;
  readonly resolvedHomePath: string | undefined;
  readonly accountId?: string;
  readonly email?: string;
}

const readAuthIdentity = Effect.fn("CodexAccountImport.readAuthIdentity")(function* (
  homeDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const content = yield* fs
    .readFileString(path.join(homeDir, "auth.json"))
    .pipe(Effect.orElseSucceed(() => undefined));
  if (!content) return {};
  const parsed = Option.getOrUndefined(decodeUnknownJson(content));
  if (!isRecord(parsed)) return {};
  const tokens = isRecord(parsed.tokens) ? parsed.tokens : undefined;
  const idToken = nonEmptyString(tokens?.id_token);
  const accessToken = nonEmptyString(tokens?.access_token);
  const idPayload = decodeJwtPayloadSafe(idToken);
  const accessPayload = decodeJwtPayloadSafe(accessToken);
  const idAuth = isRecord(idPayload?.[OPENAI_AUTH_CLAIM])
    ? idPayload[OPENAI_AUTH_CLAIM]
    : undefined;
  const accessAuth = isRecord(accessPayload?.[OPENAI_AUTH_CLAIM])
    ? accessPayload[OPENAI_AUTH_CLAIM]
    : undefined;
  const accessProfile = isRecord(accessPayload?.[OPENAI_PROFILE_CLAIM])
    ? accessPayload[OPENAI_PROFILE_CLAIM]
    : undefined;

  const accountId =
    nonEmptyString(tokens?.account_id) ??
    nonEmptyString(idAuth?.chatgpt_account_id) ??
    nonEmptyString(accessAuth?.chatgpt_account_id);
  const email =
    nonEmptyString(idPayload?.email) ??
    nonEmptyString(accessProfile?.email) ??
    nonEmptyString(accessPayload?.email);

  return {
    ...(accountId ? { accountId } : {}),
    ...(email ? { email } : {}),
  };
});

function resolveExplicitCodexHomePath(
  path: Path.Path,
  homeDirectory: string,
  entry: ProviderInstanceConfig,
): string | undefined {
  const config = isRecord(entry.config) ? entry.config : undefined;
  const shadowHomePath = nonEmptyString(config?.shadowHomePath);
  if (shadowHomePath) {
    return path.resolve(expandHomePath(shadowHomePath, homeDirectory));
  }
  const homePath = nonEmptyString(config?.homePath);
  if (homePath) {
    return path.resolve(expandHomePath(homePath, homeDirectory));
  }
  const envCodexHome = entry.environment?.find(
    (variable) => variable.name === "CODEX_HOME" && typeof variable.value === "string",
  );
  if (
    envCodexHome &&
    typeof envCodexHome.value === "string" &&
    nonEmptyString(envCodexHome.value)
  ) {
    return path.resolve(expandHomePath(envCodexHome.value, homeDirectory));
  }
  return undefined;
}

function resolveExistingCodexHomePath(
  path: Path.Path,
  homeDirectory: string,
  instanceId: ProviderInstanceId,
  entry: ProviderInstanceConfig,
): string | undefined {
  const explicit = resolveExplicitCodexHomePath(path, homeDirectory, entry);
  if (explicit) return explicit;
  // Only the default "codex" instance implicitly owns ~/.codex; non-default instances
  // without an explicit home path (for example legacy managed accounts) get an isolated
  // home on import instead of overwriting the user's global ~/.codex/auth.json.
  return instanceId === DEFAULT_CODEX_INSTANCE_ID
    ? path.resolve(path.join(homeDirectory, ".codex"))
    : undefined;
}

const collectExistingCodexInstances = Effect.fn("CodexAccountImport.collectExistingCodexInstances")(
  function* (
    homeDirectory: string,
    providerInstances: ProviderInstanceConfigMap,
    liveProviders: ReadonlyArray<ServerProvider>,
  ) {
    const path = yield* Path.Path;
    const liveById = new Map<string, ServerProvider>();
    for (const provider of liveProviders) {
      if (provider.driver === CODEX_DRIVER) {
        liveById.set(provider.instanceId, provider);
      }
    }

    const records: Array<ExistingCodexInstanceRecord> = [];
    const seenIds = new Set<string>();

    for (const [rawId, entry] of Object.entries(providerInstances)) {
      if (entry.driver !== CODEX_DRIVER) continue;
      const instanceId = ProviderInstanceId.make(rawId);
      seenIds.add(rawId);
      const resolvedHomePath = resolveExistingCodexHomePath(path, homeDirectory, instanceId, entry);
      const authIdentity = resolvedHomePath ? yield* readAuthIdentity(resolvedHomePath) : {};
      const live = liveById.get(rawId);
      const email =
        authIdentity.email ??
        nonEmptyString(live?.auth.email) ??
        extractEmailFromDisplayName(entry.displayName) ??
        extractEmailFromDisplayName(live?.displayName ?? undefined);

      records.push({
        instanceId,
        isImplicitDefault: false,
        configEntry: entry,
        resolvedHomePath,
        ...(authIdentity.accountId ? { accountId: authIdentity.accountId } : {}),
        ...(email ? { email } : {}),
      });
    }

    // Check implicit default "codex" instance (~/.codex) when not explicitly stored in providerInstances.
    if (!seenIds.has(DEFAULT_CODEX_INSTANCE_ID)) {
      const defaultHomePath = path.resolve(path.join(homeDirectory, ".codex"));
      const authIdentity = yield* readAuthIdentity(defaultHomePath);
      const live = liveById.get(DEFAULT_CODEX_INSTANCE_ID);
      const email = authIdentity.email ?? nonEmptyString(live?.auth.email);
      if (authIdentity.accountId || email) {
        records.push({
          instanceId: DEFAULT_CODEX_INSTANCE_ID,
          isImplicitDefault: true,
          configEntry: undefined,
          resolvedHomePath: defaultHomePath,
          ...(authIdentity.accountId ? { accountId: authIdentity.accountId } : {}),
          ...(email ? { email } : {}),
        });
      }
    }

    return records;
  },
);

const allocateUnusedCodexHomeDir = Effect.fn("CodexAccountImport.allocateUnusedCodexHomeDir")(
  function* (homeDirectory: string, slug: string, reservedPaths: Set<string>) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    for (let index = 0; index < 10_000; index++) {
      const dirName = index === 0 ? `.codex-${slug}` : `.codex-${slug}-${index + 1}`;
      const candidate = path.resolve(path.join(homeDirectory, dirName));
      if (reservedPaths.has(candidate)) continue;
      const exists = yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false));
      if (!exists) {
        reservedPaths.add(candidate);
        return candidate;
      }
    }
    const fallback = path.resolve(path.join(homeDirectory, `.codex-${slug}-${reservedPaths.size}`));
    reservedPaths.add(fallback);
    return fallback;
  },
);

function buildCodexAuthJsonPayload(
  account: ParsedCodexAccountCredentials,
  nowIso: string,
): Record<string, unknown> {
  const tokens: Record<string, unknown> = {
    ...(account.idToken ? { id_token: account.idToken } : {}),
    access_token: account.accessToken,
    ...(account.refreshToken ? { refresh_token: account.refreshToken } : {}),
    oauth_provenance: {
      issuer: account.issuer ?? DEFAULT_CODEX_OAUTH_ISSUER,
      client_id: account.clientId ?? DEFAULT_CODEX_OAUTH_CLIENT_ID,
    },
    ...(account.accountId ? { account_id: account.accountId } : {}),
  };

  return {
    auth_mode: "chatgpt",
    OPENAI_API_KEY: null,
    tokens,
    last_refresh: account.lastRefresh ?? nowIso,
  };
}

const writeCodexHomeFiles = Effect.fn("CodexAccountImport.writeCodexHomeFiles")(function* (
  homeDir: string,
  account: ParsedCodexAccountCredentials,
  nowIso: string,
  options?: { readonly markManagedInstanceId?: ProviderInstanceId },
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;

  yield* fs.makeDirectory(homeDir, { recursive: true, mode: 0o700 });
  if (platform !== "win32") {
    yield* fs.chmod(homeDir, 0o700);
  }

  const authPath = path.join(homeDir, "auth.json");
  const authPayload = buildCodexAuthJsonPayload(account, nowIso);
  const authContent = yield* encodePrettyJson(authPayload);
  yield* writeFileStringAtomically({
    filePath: authPath,
    contents: `${authContent}\n`,
  });
  if (platform !== "win32") {
    yield* fs.chmod(authPath, 0o600);
  }

  const configPath = path.join(homeDir, "config.toml");
  const hasConfig = yield* fs.exists(configPath).pipe(Effect.orElseSucceed(() => false));
  if (!hasConfig) {
    yield* writeFileStringAtomically({
      filePath: configPath,
      contents: DEFAULT_CODEX_CONFIG_TOML,
    });
  }

  if (options?.markManagedInstanceId !== undefined) {
    const markerPath = path.join(homeDir, CODEX_IMPORT_MARKER_FILE);
    const markerContent = yield* encodePrettyJson({
      managedBy: CODEX_IMPORT_MARKER_OWNER,
      instanceId: options.markManagedInstanceId,
      createdAt: nowIso,
    });
    yield* writeFileStringAtomically({
      filePath: markerPath,
      contents: `${markerContent}\n`,
    });
    if (platform !== "win32") {
      yield* fs.chmod(markerPath, 0o600);
    }
  }
});

function buildDisplayName(account: ParsedCodexAccountCredentials, slug: string): string {
  if (account.email) return `Codex - ${account.email}`;
  if (account.accountId) return `Codex (${account.accountId.slice(0, 8)})`;
  return `Codex (${slug})`;
}

function normalizeInputItems(
  input: ProviderImportCodexAccountsInput,
  nowMs: number,
): ReadonlyArray<ParsedCodexAccountItem> {
  const items: Array<ParsedCodexAccountItem> = [];
  if (input.accounts && input.accounts.length > 0) {
    for (const entry of input.accounts) {
      items.push(
        validateAndNormalizeCodexAccount(
          {
            ...(entry.sourceName ? { sourceName: entry.sourceName } : {}),
            ...(entry.email ? { email: entry.email } : {}),
            ...(entry.accountId ? { accountId: entry.accountId } : {}),
            ...(entry.planType ? { planType: entry.planType } : {}),
            accessToken: entry.accessToken,
            ...(entry.refreshToken !== undefined ? { refreshToken: entry.refreshToken } : {}),
            ...(entry.idToken !== undefined ? { idToken: entry.idToken } : {}),
            ...(entry.clientId ? { clientId: entry.clientId } : {}),
            ...(entry.issuer ? { issuer: entry.issuer } : {}),
            ...(entry.lastRefresh ? { lastRefresh: entry.lastRefresh } : {}),
            ...(entry.expiresAtMs !== undefined ? { expiresAt: entry.expiresAtMs } : {}),
          },
          nowMs,
        ),
      );
    }
  }
  if (input.files && input.files.length > 0) {
    items.push(
      ...parseCodexAccountImportSources(
        input.files.map((file) => ({
          ...(file.name ? { name: file.name } : {}),
          content: file.content,
        })),
        { nowMs },
      ),
    );
  }
  return items;
}

export interface ImportCodexAccountsDeps {
  readonly serverSettings: Pick<
    ServerSettingsService.ServerSettingsService["Service"],
    "getSettings" | "updateProviderInstance"
  >;
  readonly liveProviders?: ReadonlyArray<ServerProvider>;
}

export const importCodexAccounts = Effect.fn("CodexAccountImport.import")(function* (
  input: ProviderImportCodexAccountsInput,
  deps: ImportCodexAccountsDeps,
) {
  const path = yield* Path.Path;
  const homeDirectory = yield* HostProcess.HomeDirectory;
  const nowMs = yield* Clock.currentTimeMillis;
  const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

  const parsedItems = normalizeInputItems(input, nowMs);
  if (parsedItems.length === 0) {
    return {
      total: NonNegativeInt.make(0),
      created: NonNegativeInt.make(0),
      updated: NonNegativeInt.make(0),
      failed: NonNegativeInt.make(0),
      items: [],
    } satisfies ProviderImportCodexAccountsResult;
  }

  const settings = yield* deps.serverSettings.getSettings;
  const existingInstances = yield* collectExistingCodexInstances(
    homeDirectory,
    settings.providerInstances,
    deps.liveProviders ?? [],
  );

  const byAccountId = new Map<string, ExistingCodexInstanceRecord>();
  const byEmail = new Map<string, ExistingCodexInstanceRecord>();
  const byInstanceId = new Map<string, ExistingCodexInstanceRecord>();
  const reservedHomePaths = new Set<string>();
  const usedIds = new Set<string>([
    "codex",
    "claudeAgent",
    ...Object.keys(settings.providerInstances),
  ]);

  const registerRecord = (record: ExistingCodexInstanceRecord) => {
    byInstanceId.set(record.instanceId, record);
    const accountIdKey = normalizeAccountIdKey(record.accountId);
    if (accountIdKey) {
      byAccountId.set(accountIdKey, record);
    }
    const emailKey = normalizeEmailKey(record.email);
    if (emailKey) {
      byEmail.set(emailKey, record);
    }
    if (record.resolvedHomePath) {
      reservedHomePaths.add(record.resolvedHomePath);
    }
    usedIds.add(record.instanceId);
  };

  for (const record of existingInstances) {
    registerRecord(record);
  }

  let targetRecord: ExistingCodexInstanceRecord | undefined;
  let targetResolutionError: string | undefined;
  if (input.targetInstanceId !== undefined) {
    const existingTarget = byInstanceId.get(input.targetInstanceId);
    if (existingTarget) {
      targetRecord = existingTarget;
    } else if (
      input.targetInstanceId === DEFAULT_CODEX_INSTANCE_ID &&
      !Object.hasOwn(settings.providerInstances, DEFAULT_CODEX_INSTANCE_ID)
    ) {
      targetRecord = {
        instanceId: DEFAULT_CODEX_INSTANCE_ID,
        isImplicitDefault: true,
        configEntry: undefined,
        resolvedHomePath: path.resolve(path.join(homeDirectory, ".codex")),
      };
      registerRecord(targetRecord);
    } else if (Object.hasOwn(settings.providerInstances, input.targetInstanceId)) {
      targetResolutionError = "Target provider instance is not a Codex account.";
    } else {
      targetResolutionError = "Target Codex provider instance was not found.";
    }
  }

  const results: Array<CodexAccountImportItemResult> = [];
  let createdCount = 0;
  let updatedCount = 0;
  let failedCount = 0;
  let targetConsumed = false;

  for (const item of parsedItems) {
    if (!item.ok) {
      failedCount += 1;
      results.push({
        status: "failed",
        ...(item.sourceName ? { sourceName: item.sourceName } : {}),
        ...(item.email ? { email: item.email } : {}),
        ...(item.accountId ? { accountId: item.accountId } : {}),
        error: item.message,
      });
      continue;
    }

    const account = item.account;
    if (targetResolutionError !== undefined) {
      failedCount += 1;
      results.push({
        status: "failed",
        ...(account.sourceName ? { sourceName: account.sourceName } : {}),
        ...(account.email ? { email: account.email } : {}),
        ...(account.accountId ? { accountId: account.accountId } : {}),
        ...(account.planType ? { planType: account.planType } : {}),
        error: targetResolutionError,
      });
      continue;
    }

    const secrets = [account.accessToken, account.refreshToken, account.idToken];

    const outcome = yield* Effect.gen(function* () {
      const accountIdKey = normalizeAccountIdKey(account.accountId);
      const emailKey = normalizeEmailKey(account.email);
      const matched =
        !targetConsumed && targetRecord
          ? targetRecord
          : ((accountIdKey ? byAccountId.get(accountIdKey) : undefined) ??
            (emailKey ? byEmail.get(emailKey) : undefined));
      if (!targetConsumed && targetRecord) {
        targetConsumed = true;
      }

      const slug = safeCodexSlug({
        ...(account.email ? { email: account.email } : {}),
        ...(account.accountId ? { accountId: account.accountId } : {}),
        ...(account.sourceName ? { fallback: account.sourceName } : {}),
      });

      if (matched) {
        const needsNewHome = !matched.resolvedHomePath;
        const targetHomeDir = matched.resolvedHomePath
          ? matched.resolvedHomePath
          : yield* allocateUnusedCodexHomeDir(homeDirectory, slug, reservedHomePaths);
        const displayPath = toDisplayPath(path, homeDirectory, targetHomeDir);

        yield* writeCodexHomeFiles(
          targetHomeDir,
          account,
          nowIso,
          needsNewHome ? { markManagedInstanceId: matched.instanceId } : undefined,
        );

        const existingConfig = isRecord(matched.configEntry?.config)
          ? matched.configEntry.config
          : {};
        const usesShadowHome = nonEmptyString(existingConfig.shadowHomePath) !== undefined;
        const displayName =
          nonEmptyString(matched.configEntry?.displayName) ?? buildDisplayName(account, slug);

        if (matched.isImplicitDefault) {
          const nextInstance: ProviderInstanceConfig = {
            driver: CODEX_DRIVER,
            displayName,
            enabled: true,
            config: {
              enabled: true,
              setupMode: "existing",
              homePath: displayPath,
            },
          };
          yield* deps.serverSettings.updateProviderInstance({
            operation: "upsert",
            instanceId: matched.instanceId,
            instance: nextInstance,
          });
          registerRecord({
            instanceId: matched.instanceId,
            isImplicitDefault: false,
            configEntry: nextInstance,
            resolvedHomePath: targetHomeDir,
            ...((account.accountId ?? matched.accountId)
              ? { accountId: account.accountId ?? matched.accountId }
              : {}),
            ...((account.email ?? matched.email) ? { email: account.email ?? matched.email } : {}),
          });
        } else if (
          needsNewHome ||
          matched.configEntry?.enabled === false ||
          existingConfig.enabled === false ||
          existingConfig.setupMode === "managed"
        ) {
          const nextInstance: ProviderInstanceConfig = {
            ...(matched.configEntry ?? { driver: CODEX_DRIVER }),
            driver: CODEX_DRIVER,
            displayName,
            enabled: true,
            config: {
              ...existingConfig,
              enabled: true,
              setupMode: "existing",
              ...(usesShadowHome ? {} : { homePath: displayPath }),
            },
          };
          yield* deps.serverSettings.updateProviderInstance({
            operation: "upsert",
            instanceId: matched.instanceId,
            instance: nextInstance,
          });
          registerRecord({
            instanceId: matched.instanceId,
            isImplicitDefault: false,
            configEntry: nextInstance,
            resolvedHomePath: targetHomeDir,
            ...((account.accountId ?? matched.accountId)
              ? { accountId: account.accountId ?? matched.accountId }
              : {}),
            ...((account.email ?? matched.email) ? { email: account.email ?? matched.email } : {}),
          });
        } else {
          registerRecord({
            ...matched,
            resolvedHomePath: targetHomeDir,
            ...((account.accountId ?? matched.accountId)
              ? { accountId: account.accountId ?? matched.accountId }
              : {}),
            ...((account.email ?? matched.email) ? { email: account.email ?? matched.email } : {}),
          });
        }

        return {
          status: "updated" as const,
          ...(account.sourceName ? { sourceName: account.sourceName } : {}),
          ...(account.email ? { email: account.email } : {}),
          ...(account.accountId ? { accountId: account.accountId } : {}),
          ...(account.planType ? { planType: account.planType } : {}),
          instanceId: matched.instanceId,
          displayName,
          homePath: displayPath,
        } satisfies CodexAccountImportItemResult;
      }

      const targetHomeDir = yield* allocateUnusedCodexHomeDir(
        homeDirectory,
        slug,
        reservedHomePaths,
      );
      const displayPath = toDisplayPath(path, homeDirectory, targetHomeDir);
      const instanceId = allocateCodexInstanceId(slug, usedIds);
      const displayName = buildDisplayName(account, slug);

      yield* writeCodexHomeFiles(targetHomeDir, account, nowIso, {
        markManagedInstanceId: instanceId,
      });

      const nextInstance: ProviderInstanceConfig = {
        driver: CODEX_DRIVER,
        displayName,
        enabled: true,
        config: {
          enabled: true,
          setupMode: "existing",
          homePath: displayPath,
        },
      };

      yield* deps.serverSettings
        .updateProviderInstance({
          operation: "create",
          instanceId,
          instance: nextInstance,
        })
        .pipe(
          Effect.tapError(() =>
            FileSystem.FileSystem.pipe(
              Effect.flatMap((fs) => fs.remove(targetHomeDir, { recursive: true })),
              Effect.ignore,
            ),
          ),
        );

      registerRecord({
        instanceId,
        isImplicitDefault: false,
        configEntry: nextInstance,
        resolvedHomePath: targetHomeDir,
        ...(account.accountId ? { accountId: account.accountId } : {}),
        ...(account.email ? { email: account.email } : {}),
      });

      return {
        status: "created" as const,
        ...(account.sourceName ? { sourceName: account.sourceName } : {}),
        ...(account.email ? { email: account.email } : {}),
        ...(account.accountId ? { accountId: account.accountId } : {}),
        ...(account.planType ? { planType: account.planType } : {}),
        instanceId,
        displayName,
        homePath: displayPath,
      } satisfies CodexAccountImportItemResult;
    }).pipe(
      Effect.catch((error) => {
        const rawMessage = error instanceof Error ? error.message : String(error);
        return Effect.succeed({
          status: "failed" as const,
          ...(account.sourceName ? { sourceName: account.sourceName } : {}),
          ...(account.email ? { email: account.email } : {}),
          ...(account.accountId ? { accountId: account.accountId } : {}),
          ...(account.planType ? { planType: account.planType } : {}),
          error: sanitizeErrorMessage(rawMessage, secrets),
        } satisfies CodexAccountImportItemResult);
      }),
    );

    if (outcome.status === "created") createdCount += 1;
    else if (outcome.status === "updated") updatedCount += 1;
    else failedCount += 1;
    results.push(outcome);
  }

  return {
    total: NonNegativeInt.make(results.length),
    created: NonNegativeInt.make(createdCount),
    updated: NonNegativeInt.make(updatedCount),
    failed: NonNegativeInt.make(failedCount),
    items: results,
  } satisfies ProviderImportCodexAccountsResult;
});

/**
 * Removes an isolated profile directory under `$HOME` for a removed provider instance when
 * `deleteLocalConfigDir` is true, or when undefined and the Botvis Codex import marker exists.
 * Never removes default homes, symlinks, paths outside `$HOME`, or directories still in use.
 */
export const cleanupRemovedCodexAccountHome = Effect.fn("CodexAccountImport.cleanupRemovedHome")(
  function* (input: {
    readonly removedInstanceId: ProviderInstanceId;
    readonly removedInstance: ProviderInstanceConfig | undefined;
    readonly remainingInstances: ProviderInstanceConfigMap;
    readonly deleteLocalConfigDir?: boolean | undefined;
  }) {
    if (input.deleteLocalConfigDir === false) {
      return { removed: false } as const;
    }

    const explicitDelete = input.deleteLocalConfigDir === true;
    if (input.removedInstance === undefined) {
      return { removed: false } as const;
    }
    if (input.removedInstanceId === defaultInstanceIdForDriver(input.removedInstance.driver)) {
      return { removed: false } as const;
    }
    if (!explicitDelete && input.removedInstance.driver !== CODEX_DRIVER) {
      return { removed: false } as const;
    }

    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const homeDirectory = yield* HostProcess.HomeDirectory;
    const resolvedHome = path.resolve(homeDirectory);

    const config = isRecord(input.removedInstance.config)
      ? input.removedInstance.config
      : undefined;
    const configuredHome =
      nonEmptyString(config?.shadowHomePath) ?? nonEmptyString(config?.homePath);
    if (!configuredHome) {
      return { removed: false } as const;
    }

    const targetHomeDir = path.resolve(expandHomePath(configuredHome, resolvedHome));
    const dirName = path.basename(targetHomeDir);
    const allowedDirName = explicitDelete
      ? isIsolatedProviderLocalConfigDirName(input.removedInstance.driver, dirName)
      : IMPORTED_CODEX_DIR_PATTERN.test(dirName);
    if (
      targetHomeDir === resolvedHome ||
      path.dirname(targetHomeDir) !== resolvedHome ||
      !allowedDirName
    ) {
      return { removed: false } as const;
    }

    for (const [otherId, otherEntry] of Object.entries(input.remainingInstances)) {
      if (otherId === input.removedInstanceId) continue;
      const otherConfig = isRecord(otherEntry.config) ? otherEntry.config : undefined;
      const otherConfiguredHome =
        nonEmptyString(otherConfig?.shadowHomePath) ?? nonEmptyString(otherConfig?.homePath);
      const otherHome =
        otherConfiguredHome !== undefined
          ? path.resolve(expandHomePath(otherConfiguredHome, resolvedHome))
          : otherEntry.driver === CODEX_DRIVER
            ? resolveExistingCodexHomePath(
                path,
                resolvedHome,
                ProviderInstanceId.make(otherId),
                otherEntry,
              )
            : undefined;
      if (otherHome === targetHomeDir) {
        return { removed: false } as const;
      }
    }

    const targetIsSymlink = Option.isSome(yield* fs.readLink(targetHomeDir).pipe(Effect.option));
    if (targetIsSymlink) {
      return { removed: false } as const;
    }

    const targetStat = yield* fs.stat(targetHomeDir).pipe(Effect.orElseSucceed(() => undefined));
    if (targetStat?.type !== "Directory") {
      return { removed: false } as const;
    }

    if (!explicitDelete) {
      const markerPath = path.join(targetHomeDir, CODEX_IMPORT_MARKER_FILE);
      const markerIsSymlink = Option.isSome(yield* fs.readLink(markerPath).pipe(Effect.option));
      if (markerIsSymlink) {
        return { removed: false } as const;
      }

      const markerRaw = yield* fs
        .readFileString(markerPath)
        .pipe(Effect.orElseSucceed(() => undefined));
      if (!markerRaw) {
        return { removed: false } as const;
      }

      const marker = Option.getOrUndefined(decodeUnknownJson(markerRaw));
      if (!isRecord(marker) || marker.managedBy !== CODEX_IMPORT_MARKER_OWNER) {
        return { removed: false } as const;
      }
    }

    yield* fs.remove(targetHomeDir, { recursive: true });
    return {
      removed: true,
      homePath: toDisplayPath(path, resolvedHome, targetHomeDir),
    } as const;
  },
);
