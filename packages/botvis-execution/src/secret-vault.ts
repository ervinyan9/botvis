// @effect-diagnostics nodeBuiltinImport:off globalDate:off extendsNativeError:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type * as NodeSqlite from "node:sqlite";
import { id } from "./id.ts";
import { parseJson, type BotvisDatabase } from "./projection-db.ts";
import type {
  SecretAccessAction,
  SecretAccessLog,
  SecretKind,
  SecretMetadata,
  SecretScope,
  VaultExportEnvelope,
  VaultImportFormat,
  VaultImportPreview,
  VaultImportPreviewItem,
  VaultImportResult,
  VaultImportStrategy,
} from "./types.ts";

interface EncryptedVaultRecord {
  readonly ivBase64: string;
  readonly authTagBase64: string;
  readonly ciphertextBase64: string;
  readonly updatedAt: string;
}

interface EncryptedVaultFile {
  readonly format: "botvis-vault-file-v1" | "botvis-local-vault-v1";
  readonly updatedAt?: string | undefined;
  readonly entries: Record<string, EncryptedVaultRecord>;
  readonly records?: Record<string, EncryptedVaultRecord> | undefined;
}

interface ExportedSecretEntry {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly kind: SecretKind;
  readonly scope: SecretScope;
  readonly botId: string | null;
  readonly projectId: string | null;
  readonly allowedBotIds: string[];
  readonly allowedSkillIds: string[];
  readonly requireApproval: boolean;
  readonly expiresAt?: string | null | undefined;
}

export type SecretAccessDeniedCode =
  | "SECRET_ACCESS_DENIED"
  | "SECRET_APPROVAL_REQUIRED"
  | "SECRET_EXPIRED";

export class SecretAccessDeniedError extends Error {
  readonly code: SecretAccessDeniedCode;
  readonly secretKey: string;

  constructor(
    message: string,
    secretKey: string,
    code: SecretAccessDeniedCode = "SECRET_ACCESS_DENIED",
  ) {
    super(message);
    this.name = "SecretAccessDeniedError";
    this.secretKey = secretKey;
    this.code = code;
  }
}

export interface SecretVaultServiceOptions {
  readonly database: BotvisDatabase;
  readonly vaultFilePath: string;
  readonly masterKey?: Buffer | string | undefined;
  readonly now?: (() => Date) | undefined;
}

export interface CreateSecretInput {
  readonly key: string;
  readonly label?: string | undefined;
  readonly value: string;
  readonly kind?: SecretKind | undefined;
  readonly scope?: SecretScope | undefined;
  readonly botId?: string | null | undefined;
  readonly projectId?: string | null | undefined;
  readonly allowedBotIds?: string[] | undefined;
  readonly allowedSkillIds?: string[] | undefined;
  readonly requireApproval?: boolean | undefined;
  readonly expiresAt?: string | null | undefined;
  readonly expiresInDays?: number | null | undefined;
  readonly actor?: string | undefined;
}

export interface UpdateSecretInput {
  readonly label?: string | undefined;
  readonly value?: string | undefined;
  readonly kind?: SecretKind | undefined;
  readonly scope?: SecretScope | undefined;
  readonly botId?: string | null | undefined;
  readonly projectId?: string | null | undefined;
  readonly allowedBotIds?: string[] | undefined;
  readonly allowedSkillIds?: string[] | undefined;
  readonly requireApproval?: boolean | undefined;
  readonly expiresAt?: string | null | undefined;
  readonly expiresInDays?: number | null | undefined;
  readonly actor?: string | undefined;
}

export interface ResolveSecretRuntimeInput {
  readonly secretRef: string;
  readonly botId?: string | null | undefined;
  readonly skillId?: string | null | undefined;
  readonly projectId?: string | null | undefined;
  readonly taskId?: string | null | undefined;
  readonly runId?: string | null | undefined;
  readonly actor?: string | undefined;
  readonly approved?: boolean | undefined;
}

export interface EphemeralSecretResolution {
  readonly secretId: string;
  readonly secretKey: string;
  readonly secretRef: string;
  readonly expiresAt: string | null;
  readonly value: string;
  readonly redact: (text: string) => string;
}

export interface MaterializeSecretEntryInput {
  readonly secretRef: string;
  readonly envName?: string | undefined;
}

export interface MaterializeSecretsInput {
  readonly entries: ReadonlyArray<MaterializeSecretEntryInput>;
  readonly format?: "raw" | "env" | undefined;
  readonly botId?: string | null | undefined;
  readonly skillId?: string | null | undefined;
  readonly projectId?: string | null | undefined;
  readonly taskId?: string | null | undefined;
  readonly runId?: string | null | undefined;
  readonly actor?: string | undefined;
  readonly approved?: boolean | undefined;
  readonly ttlMs?: number | undefined;
}

export interface MaterializedSecretItem {
  readonly secretId: string;
  readonly secretKey: string;
  readonly secretRef: string;
  readonly expiresAt: string | null;
  readonly envName: string;
}

export interface EphemeralSecretFileResult {
  readonly file: string;
  readonly format: "raw" | "env";
  readonly expiresAt: string;
  readonly items: ReadonlyArray<MaterializedSecretItem>;
}

export interface UpsertSecretResult {
  readonly secret: SecretMetadata;
  readonly created: boolean;
  readonly updated: boolean;
}

export interface SecretImportEntryInput {
  readonly key: string;
  readonly label?: string | undefined;
  readonly value: string;
  readonly kind?: SecretKind | undefined;
  readonly scope?: SecretScope | undefined;
  readonly botId?: string | null | undefined;
  readonly projectId?: string | null | undefined;
  readonly allowedBotIds?: string[] | undefined;
  readonly allowedSkillIds?: string[] | undefined;
  readonly requireApproval?: boolean | undefined;
  readonly expiresAt?: string | null | undefined;
}

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keyLen: 32 } as const;
const DEFAULT_EPHEMERAL_TTL_MS = 15 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_EXPIRES_IN_DAYS = 36_500;
const EXPIRING_SOON_DAYS = 7;
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type SecretExpirationState = "never" | "active" | "expiring_soon" | "expired";

export interface SecretExpirationInfo {
  readonly status: SecretExpirationState;
  readonly isExpired: boolean;
  readonly expiresAt: string | null;
  readonly daysRemaining: number | null;
}

export function normalizeSecretExpiresAt(raw: string): string {
  const trimmed = raw.trim();
  const dateOnly = DATE_ONLY_RE.exec(trimmed);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const utcEnd = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
    if (
      utcEnd.getUTCFullYear() !== year ||
      utcEnd.getUTCMonth() !== month - 1 ||
      utcEnd.getUTCDate() !== day
    ) {
      throw new Error(`Invalid expiresAt date "${raw}"`);
    }
    return utcEnd.toISOString();
  }
  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) {
    throw new Error(
      `Invalid expiresAt value "${raw}". Provide an ISO 8601 timestamp or YYYY-MM-DD date.`,
    );
  }
  return new Date(parsedMs).toISOString();
}

export function resolveSecretExpiresAt(
  input: {
    readonly expiresAt?: string | null | undefined;
    readonly expiresInDays?: number | null | undefined;
  },
  now: Date = new Date(),
): { readonly specified: boolean; readonly value: string | null } {
  const hasExplicitDate = typeof input.expiresAt === "string" && input.expiresAt.trim().length > 0;
  const hasExplicitDays = input.expiresInDays !== undefined && input.expiresInDays !== null;
  if (hasExplicitDate && hasExplicitDays) {
    throw new Error("Provide either 'expiresAt' or 'expiresInDays', not both.");
  }
  if (hasExplicitDays) {
    const days = input.expiresInDays;
    if (
      typeof days !== "number" ||
      !Number.isFinite(days) ||
      days <= 0 ||
      days > MAX_EXPIRES_IN_DAYS
    ) {
      throw new Error(
        `Invalid expiresInDays "${String(days)}". Expected a positive number up to ${MAX_EXPIRES_IN_DAYS}.`,
      );
    }
    return {
      specified: true,
      value: new Date(now.getTime() + Math.round(days * MS_PER_DAY)).toISOString(),
    };
  }
  if (hasExplicitDate) {
    return { specified: true, value: normalizeSecretExpiresAt(input.expiresAt as string) };
  }
  if (
    input.expiresInDays === null ||
    input.expiresAt === null ||
    (typeof input.expiresAt === "string" && input.expiresAt.trim() === "")
  ) {
    return { specified: true, value: null };
  }
  return { specified: false, value: null };
}

export function getSecretExpirationInfo(
  expiresAt: string | null | undefined,
  now: Date = new Date(),
): SecretExpirationInfo {
  if (!expiresAt) {
    return { status: "never", isExpired: false, expiresAt: null, daysRemaining: null };
  }
  const ms = Date.parse(expiresAt);
  if (!Number.isFinite(ms)) {
    return { status: "never", isExpired: false, expiresAt: null, daysRemaining: null };
  }
  const diffMs = ms - now.getTime();
  if (diffMs <= 0) {
    return { status: "expired", isExpired: true, expiresAt, daysRemaining: 0 };
  }
  const daysRemaining = Math.ceil(diffMs / MS_PER_DAY);
  return {
    status: daysRemaining <= EXPIRING_SOON_DAYS ? "expiring_soon" : "active",
    isExpired: false,
    expiresAt,
    daysRemaining,
  };
}

export function isSecretExpired(
  expiresAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  return getSecretExpirationInfo(expiresAt, now).isExpired;
}

export function normalizeSecretKey(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:secret|vault):\/\//i, "")
    .replace(/^\/+|\/+$/g, "");
}

export function toSecretRef(key: string): string {
  return `secret://${normalizeSecretKey(key)}`;
}

export function inferSecretKind(rawKey: string, label?: string): SecretKind {
  const sample = `${rawKey} ${label ?? ""}`;
  if (/ssh|private[_-]?key|pem\b/i.test(sample)) return "ssh_key";
  if (/pass(?:word)?|pwd|passwd/i.test(sample)) return "password";
  if (/token|jwt|bearer|\bpat\b|oauth/i.test(sample)) return "token";
  if (
    /api[_-]?key|secret[_-]?(?:id|key)|access[_-]?key|app[_-]?secret|client[_-]?secret|\bkey\b/i.test(
      sample,
    )
  ) {
    return "api_key";
  }
  return "other";
}

export function toVaultEnvVarName(rawKey: string): string {
  const cleaned = normalizeSecretKey(rawKey)
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
  if (!cleaned) return "BOTVIS_SECRET";
  return /^[A-Z_]/.test(cleaned) ? cleaned : `SECRET_${cleaned}`;
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function rowToSecretMetadata(row: Record<string, unknown>): SecretMetadata {
  const key = String(row.key);
  const rawSecretRef = typeof row.secret_ref === "string" ? row.secret_ref.trim() : "";
  return {
    id: String(row.id),
    key,
    secretRef: rawSecretRef || toSecretRef(key),
    label: String(row.label),
    kind: String(row.kind) as SecretKind,
    scope: String(row.scope) as SecretScope,
    botId: row.bot_id ? String(row.bot_id) : null,
    projectId: row.project_id ? String(row.project_id) : null,
    allowedBotIds: parseJson<string[]>(row.allowed_bot_ids, []),
    allowedSkillIds: parseJson<string[]>(row.allowed_skill_ids, []),
    requireApproval: Boolean(row.require_approval),
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    lastUsedAt: row.last_used_at ? String(row.last_used_at) : null,
  };
}

function rowToAccessLog(row: Record<string, unknown>): SecretAccessLog {
  return {
    id: String(row.id),
    secretId: String(row.secret_id),
    secretKey: String(row.secret_key),
    action: String(row.action) as SecretAccessAction,
    botId: row.bot_id ? String(row.bot_id) : null,
    skillId: row.skill_id ? String(row.skill_id) : null,
    projectId: row.project_id ? String(row.project_id) : null,
    taskId: row.task_id ? String(row.task_id) : null,
    runId: row.run_id ? String(row.run_id) : null,
    actor: String(row.actor),
    allowed: Boolean(row.allowed),
    reason: row.reason ? String(row.reason) : null,
    createdAt: String(row.created_at),
  };
}

function encryptAesGcm(
  key: Buffer,
  plaintext: string,
  aad?: string,
  updatedAt = new Date().toISOString(),
): EncryptedVaultRecord {
  const iv = NodeCrypto.randomBytes(12);
  const cipher = NodeCrypto.createCipheriv("aes-256-gcm", key, iv);
  if (aad) {
    cipher.setAAD(Buffer.from(aad, "utf8"));
  }
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ivBase64: iv.toString("base64"),
    authTagBase64: authTag.toString("base64"),
    ciphertextBase64: encrypted.toString("base64"),
    updatedAt,
  };
}

function decryptAesGcm(key: Buffer, record: EncryptedVaultRecord, aad?: string): string {
  const iv = Buffer.from(record.ivBase64, "base64");
  const authTag = Buffer.from(record.authTagBase64, "base64");
  const ciphertext = Buffer.from(record.ciphertextBase64, "base64");
  const decipher = NodeCrypto.createDecipheriv("aes-256-gcm", key, iv);
  if (aad) {
    decipher.setAAD(Buffer.from(aad, "utf8"));
  }
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString("utf8");
}

function deriveKeyFromPassphrase(
  passphrase: string,
  salt: Buffer,
  params: { N: number; r: number; p: number; keyLen: number } = SCRYPT_PARAMS,
): Buffer {
  return NodeCrypto.scryptSync(passphrase, salt, params.keyLen, {
    N: params.N,
    r: params.r,
    p: params.p,
  });
}

function parseDotenvPayload(payload: string): ExportedSecretEntry[] {
  const entries: ExportedSecretEntry[] = [];
  for (const rawLine of payload.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const withoutExport = line.startsWith("export ") ? line.slice("export ".length).trim() : line;
    const eqIdx = withoutExport.indexOf("=");
    if (eqIdx <= 0) continue;
    const rawKey = withoutExport.slice(0, eqIdx).trim();
    let val = withoutExport.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    if (!rawKey) continue;
    const key = rawKey.toLowerCase().replace(/[^a-z0-9/_-]+/g, "_");
    const kind = inferSecretKind(rawKey);
    entries.push({
      key,
      label: rawKey,
      value: val,
      kind,
      scope: "global",
      botId: null,
      projectId: null,
      allowedBotIds: [],
      allowedSkillIds: [],
      requireApproval: false,
    });
  }
  return entries;
}

const JSON_SECRET_FIELD_RE =
  /secret|token|api[_-]?key|access[_-]?key|private[_-]?key|pass(?:word)?|pwd|auth|cred|cookie|cert|signature|webhook|dsn|connection[_-]?string|key$/i;

function normalizeJsonPathSegment(segment: string): string {
  return segment
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function normalizeJsonScope(raw: unknown): SecretScope {
  return raw === "bot" || raw === "project" ? raw : "global";
}

function normalizeJsonKind(raw: unknown, fallbackKey: string, label?: string): SecretKind {
  if (
    raw === "api_key" ||
    raw === "password" ||
    raw === "token" ||
    raw === "ssh_key" ||
    raw === "env_bundle" ||
    raw === "other"
  ) {
    return raw;
  }
  return inferSecretKind(fallbackKey, label);
}

function parseJsonSecretPayload(payload: string): {
  entries: ExportedSecretEntry[];
  warnings: string[];
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    throw new Error("Invalid JSON payload");
  }

  const warnings = [
    "Plaintext JSON credentials will be encrypted into the local vault; review keys before importing.",
  ];

  // Case 1: Array of explicit { key, value, label?, kind?, scope? } objects
  if (Array.isArray(parsed)) {
    const entries: ExportedSecretEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const rawKey = typeof rec.key === "string" ? normalizeSecretKey(rec.key) : "";
      const rawVal = typeof rec.value === "string" ? rec.value : "";
      if (!rawKey || !rawVal) continue;
      const label = typeof rec.label === "string" && rec.label.trim() ? rec.label.trim() : rawKey;
      entries.push({
        key: rawKey,
        label,
        value: rawVal,
        kind: normalizeJsonKind(rec.kind, rawKey, label),
        scope: normalizeJsonScope(rec.scope),
        botId: typeof rec.botId === "string" && rec.botId.trim() ? rec.botId.trim() : null,
        projectId:
          typeof rec.projectId === "string" && rec.projectId.trim() ? rec.projectId.trim() : null,
        allowedBotIds: Array.isArray(rec.allowedBotIds) ? rec.allowedBotIds.map(String) : [],
        allowedSkillIds: Array.isArray(rec.allowedSkillIds) ? rec.allowedSkillIds.map(String) : [],
        requireApproval: Boolean(rec.requireApproval),
        expiresAt:
          typeof rec.expiresAt === "string" && rec.expiresAt.trim()
            ? normalizeSecretExpiresAt(rec.expiresAt)
            : null,
      });
    }
    return { entries, warnings };
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("JSON payload must be an object or an array of { key, value } entries");
  }

  // Case 2: Object (flat or nested config such as *.private.json)
  interface LeafCandidate {
    pathSegments: string[];
    value: string;
    isSecretLike: boolean;
  }
  const leaves: LeafCandidate[] = [];
  let maxDepth = 0;

  const walk = (node: Record<string, unknown>, prefix: string[]) => {
    for (const [k, v] of Object.entries(node)) {
      if (!k.trim()) continue;
      const nextPath = [...prefix, k.trim()];
      if (typeof v === "string") {
        const trimmed = v.trim();
        if (!trimmed) continue;
        maxDepth = Math.max(maxDepth, nextPath.length);
        const joined = nextPath.join(".");
        leaves.push({
          pathSegments: nextPath,
          value: v,
          isSecretLike:
            JSON_SECRET_FIELD_RE.test(k) ||
            JSON_SECRET_FIELD_RE.test(joined) ||
            /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(v),
        });
      } else if (v && typeof v === "object" && !Array.isArray(v)) {
        walk(v as Record<string, unknown>, nextPath);
      }
    }
  };
  walk(parsed as Record<string, unknown>, []);

  const secretLeaves = leaves.filter((leaf) => leaf.isSecretLike);
  const useOnlySecretLeaves =
    maxDepth > 1 && secretLeaves.length > 0 && secretLeaves.length < leaves.length;
  const selectedLeaves = useOnlySecretLeaves ? secretLeaves : leaves;

  if (useOnlySecretLeaves) {
    const skippedCount = leaves.length - secretLeaves.length;
    warnings.push(
      `Detected nested JSON config: extracted ${secretLeaves.length} credential field(s) and skipped ${skippedCount} non-secret config field(s).`,
    );
  }

  const entries: ExportedSecretEntry[] = [];
  const seenKeys = new Set<string>();
  for (const leaf of selectedLeaves) {
    const normalizedSegments = leaf.pathSegments
      .map(normalizeJsonPathSegment)
      .filter((seg) => seg.length > 0);
    if (normalizedSegments.length === 0) continue;
    const key = normalizedSegments.join("/");
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const label = leaf.pathSegments.join(".");
    entries.push({
      key,
      label,
      value: leaf.value,
      kind: inferSecretKind(key, label),
      scope: "global",
      botId: null,
      projectId: null,
      allowedBotIds: [],
      allowedSkillIds: [],
      requireApproval: false,
    });
  }

  return { entries, warnings };
}

/**
 * Independent AES-256-GCM Secret Vault.
 * Metadata & access audit logs live in SQLite; encrypted ciphertexts live in vault/secrets.vault.enc (0600).
 */
export class SecretVaultService {
  readonly vaultFilePath: string;
  private readonly db: NodeSqlite.DatabaseSync;
  private readonly now: () => Date;
  private readonly masterKey: Buffer;

  constructor(options: SecretVaultServiceOptions) {
    this.db = options.database.handle;
    this.vaultFilePath = options.vaultFilePath;
    this.now = options.now ?? (() => new Date());
    this.masterKey = this.resolveMasterKey(options.masterKey);
  }

  /**
   * Derives a domain-separated 256-bit subkey via HKDF-SHA256 from the local Vault
   * persistent master key without ever exposing raw masterKey material.
   */
  deriveSubkey(info: string, salt: Buffer | string): Buffer {
    const saltBuf = Buffer.isBuffer(salt) ? salt : Buffer.from(salt, "utf8");
    const derived = NodeCrypto.hkdfSync(
      "sha256",
      this.masterKey,
      saltBuf,
      Buffer.from(info, "utf8"),
      32,
    );
    return Buffer.from(derived);
  }

  private resolveMasterKey(explicit?: Buffer | string): Buffer {
    if (Buffer.isBuffer(explicit)) {
      return explicit.length === 32
        ? explicit
        : NodeCrypto.createHash("sha256").update(explicit).digest();
    }
    const envRaw = explicit ?? process.env.BOTVIS_VAULT_MASTER_KEY;
    if (typeof envRaw === "string" && envRaw.trim()) {
      const trimmed = envRaw.trim();
      if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
        return Buffer.from(trimmed, "hex");
      }
      return NodeCrypto.createHash("sha256").update(trimmed, "utf8").digest();
    }

    const vaultDir = NodePath.dirname(this.vaultFilePath);
    NodeFS.mkdirSync(vaultDir, { recursive: true, mode: 0o700 });
    try {
      NodeFS.chmodSync(vaultDir, 0o700);
    } catch {
      // Ignore on filesystems that do not support POSIX chmod.
    }
    const keyFilePath = NodePath.join(vaultDir, ".master.key");
    if (NodeFS.existsSync(keyFilePath)) {
      const hex = NodeFS.readFileSync(keyFilePath, "utf8").trim();
      if (/^[0-9a-fA-F]{64}$/.test(hex)) {
        return Buffer.from(hex, "hex");
      }
    }
    const generated = NodeCrypto.randomBytes(32);
    NodeFS.writeFileSync(keyFilePath, generated.toString("hex") + "\n", {
      encoding: "utf8",
      mode: 0o600,
    });
    try {
      NodeFS.chmodSync(keyFilePath, 0o600);
    } catch {
      // Ignore on non-POSIX FS.
    }
    return generated;
  }

  private readVaultFile(): EncryptedVaultFile {
    if (!NodeFS.existsSync(this.vaultFilePath)) {
      return { format: "botvis-vault-file-v1", entries: {} };
    }
    const raw = NodeFS.readFileSync(this.vaultFilePath, "utf8");
    if (!raw.trim()) {
      return { format: "botvis-vault-file-v1", entries: {} };
    }
    const parsed = JSON.parse(raw) as Partial<EncryptedVaultFile> | null;
    const entries =
      parsed?.entries && typeof parsed.entries === "object" ? { ...parsed.entries } : {};
    const records =
      parsed?.records &&
      typeof parsed.records === "object" &&
      Object.keys(parsed.records).length > 0
        ? { ...parsed.records }
        : undefined;
    return {
      format: "botvis-vault-file-v1",
      updatedAt: typeof parsed?.updatedAt === "string" ? parsed.updatedAt : undefined,
      entries,
      ...(records ? { records } : {}),
    };
  }

  private writeVaultFile(vault: EncryptedVaultFile): void {
    const dir = NodePath.dirname(this.vaultFilePath);
    NodeFS.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const records =
      vault.records && Object.keys(vault.records).length > 0 ? vault.records : undefined;
    const payload: EncryptedVaultFile = {
      format: "botvis-vault-file-v1",
      updatedAt: this.now().toISOString(),
      entries: vault.entries,
      ...(records ? { records } : {}),
    };
    const tmpPath = `${this.vaultFilePath}.tmp-${process.pid}-${Date.now()}`;
    NodeFS.writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + "\n", {
      encoding: "utf8",
      mode: 0o600,
    });
    NodeFS.renameSync(tmpPath, this.vaultFilePath);
    try {
      NodeFS.chmodSync(this.vaultFilePath, 0o600);
    } catch {
      // Ignore on non-POSIX FS.
    }
  }

  private hasEncryptedRecord(
    vault: EncryptedVaultFile,
    meta: { readonly id: string; readonly key: string },
  ): boolean {
    const candidates = [
      vault.entries[meta.key],
      vault.records?.[meta.id],
      vault.entries[meta.id],
      vault.records?.[meta.key],
    ];
    return candidates.some(
      (rec) =>
        Boolean(rec) &&
        typeof rec?.ivBase64 === "string" &&
        rec.ivBase64.length > 0 &&
        typeof rec.authTagBase64 === "string" &&
        rec.authTagBase64.length > 0 &&
        typeof rec.ciphertextBase64 === "string" &&
        rec.ciphertextBase64.length > 0,
    );
  }

  private decryptSecretRecord(
    vault: EncryptedVaultFile,
    meta: { readonly id: string; readonly key: string },
  ): string | null {
    const candidates: Array<{
      readonly record: EncryptedVaultRecord | undefined;
      readonly aads: ReadonlyArray<string | undefined>;
    }> = [
      { record: vault.entries[meta.key], aads: [meta.key, undefined] },
      { record: vault.records?.[meta.id], aads: [undefined, meta.key, meta.id] },
      { record: vault.entries[meta.id], aads: [meta.key, meta.id, undefined] },
      { record: vault.records?.[meta.key], aads: [meta.key, undefined] },
    ];
    let lastError: unknown = null;
    let sawRecord = false;
    for (const candidate of candidates) {
      if (!candidate.record) continue;
      sawRecord = true;
      for (const aad of candidate.aads) {
        try {
          return decryptAesGcm(this.masterKey, candidate.record, aad);
        } catch (error) {
          lastError = error;
        }
      }
    }
    if (sawRecord) {
      throw lastError instanceof Error
        ? lastError
        : new Error(`Failed to decrypt secret "${meta.key}"`);
    }
    return null;
  }

  private recordAccessLog(input: {
    secretId: string;
    secretKey: string;
    action: SecretAccessAction;
    botId?: string | null | undefined;
    skillId?: string | null | undefined;
    projectId?: string | null | undefined;
    taskId?: string | null | undefined;
    runId?: string | null | undefined;
    actor?: string | undefined;
    allowed: boolean;
    reason?: string | null | undefined;
  }): SecretAccessLog {
    const entry: SecretAccessLog = {
      id: id("slog"),
      secretId: input.secretId,
      secretKey: input.secretKey,
      action: input.action,
      botId: input.botId ?? null,
      skillId: input.skillId ?? null,
      projectId: input.projectId ?? null,
      taskId: input.taskId ?? null,
      runId: input.runId ?? null,
      actor: input.actor ?? "local-user",
      allowed: input.allowed,
      reason: input.reason ?? null,
      createdAt: this.now().toISOString(),
    };
    this.db
      .prepare(
        `INSERT INTO secret_access_logs
          (id, secret_id, secret_key, action, bot_id, skill_id, project_id, task_id, run_id, actor, allowed, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.id,
        entry.secretId,
        entry.secretKey,
        entry.action,
        entry.botId,
        entry.skillId,
        entry.projectId,
        entry.taskId,
        entry.runId,
        entry.actor,
        entry.allowed ? 1 : 0,
        entry.reason,
        entry.createdAt,
      );
    return entry;
  }

  listSecrets(
    filter: {
      scope?: SecretScope | undefined;
      botId?: string | undefined;
      projectId?: string | undefined;
    } = {},
  ): SecretMetadata[] {
    const clauses: string[] = [];
    const params: NodeSqlite.SQLInputValue[] = [];
    if (filter.scope) {
      clauses.push("scope = ?");
      params.push(filter.scope);
    }
    if (filter.botId) {
      clauses.push("bot_id = ?");
      params.push(filter.botId);
    }
    if (filter.projectId) {
      clauses.push("project_id = ?");
      params.push(filter.projectId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(`SELECT * FROM secret_metadata ${where} ORDER BY key ASC`)
      .all(...params) as Array<Record<string, unknown>>;
    const vault = this.readVaultFile();
    return rows.map((row) => {
      const meta = rowToSecretMetadata(row);
      return {
        ...meta,
        hasValue: this.hasEncryptedRecord(vault, meta),
      };
    });
  }

  /**
   * Lists metadata for secrets accessible to a given caller context (botId / projectId).
   * Never returns secret plaintext values.
   */
  listAccessibleSecrets(
    filter: {
      botId?: string | null | undefined;
      projectId?: string | null | undefined;
      scope?: SecretScope | undefined;
      kind?: SecretKind | undefined;
      query?: string | undefined;
    } = {},
  ): SecretMetadata[] {
    const all = this.listSecrets({ scope: filter.scope });
    const q = filter.query?.trim().toLowerCase() ?? "";
    return all.filter((meta) => {
      if (meta.scope === "bot" && meta.botId && filter.botId !== meta.botId) {
        return false;
      }
      if (meta.scope === "project" && meta.projectId && filter.projectId !== meta.projectId) {
        return false;
      }
      if (
        meta.allowedBotIds.length > 0 &&
        (!filter.botId || !meta.allowedBotIds.includes(filter.botId))
      ) {
        return false;
      }
      if (filter.kind && meta.kind !== filter.kind) {
        return false;
      }
      if (q) {
        const haystack = `${meta.key} ${meta.secretRef} ${meta.label} ${meta.kind}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }

  upsertSecret(
    input: CreateSecretInput & { readonly overwrite?: boolean | undefined },
  ): UpsertSecretResult {
    const key = normalizeSecretKey(input.key);
    if (!key) throw new Error("Secret key is required");
    if (typeof input.value !== "string" || input.value.length === 0) {
      throw new Error("Secret value is required");
    }
    const existing = this.getSecretMetadata(key);
    if (!existing) {
      const secret = this.createSecret({ ...input, key });
      return { secret, created: true, updated: false };
    }
    if (input.overwrite === false) {
      throw new Error(`Secret "${key}" already exists`);
    }
    const secret = this.updateSecret(existing.id, {
      label: input.label !== undefined ? input.label : existing.label,
      value: input.value,
      kind: input.kind ?? existing.kind,
      scope: input.scope ?? existing.scope,
      botId: input.botId !== undefined ? input.botId : existing.botId,
      projectId: input.projectId !== undefined ? input.projectId : existing.projectId,
      allowedBotIds: input.allowedBotIds ?? existing.allowedBotIds,
      allowedSkillIds: input.allowedSkillIds ?? existing.allowedSkillIds,
      requireApproval:
        input.requireApproval !== undefined ? input.requireApproval : existing.requireApproval,
      expiresAt: input.expiresAt,
      expiresInDays: input.expiresInDays,
      actor: input.actor,
    });
    return { secret, created: false, updated: true };
  }

  getSecretMetadata(idOrKey: string): SecretMetadata | null {
    const normalized = normalizeSecretKey(idOrKey);
    const row = this.db
      .prepare("SELECT * FROM secret_metadata WHERE id = ? OR key = ?")
      .get(idOrKey, normalized) as Record<string, unknown> | undefined;
    if (!row) return null;
    const meta = rowToSecretMetadata(row);
    return {
      ...meta,
      hasValue: this.hasEncryptedRecord(this.readVaultFile(), meta),
    };
  }

  createSecret(input: CreateSecretInput): SecretMetadata {
    const key = normalizeSecretKey(input.key);
    if (!key) throw new Error("Secret key is required");
    if (typeof input.value !== "string" || input.value.length === 0) {
      throw new Error("Secret value is required");
    }
    const existing = this.getSecretMetadata(key);
    if (existing) {
      throw new Error(`Secret "${key}" already exists`);
    }

    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const resolvedExpiry = resolveSecretExpiresAt(input, nowDate);
    const meta: SecretMetadata = {
      id: id("sec"),
      key,
      secretRef: toSecretRef(key),
      label: input.label?.trim() || key,
      kind: input.kind ?? "other",
      scope: input.scope ?? "global",
      botId: input.scope === "bot" ? (input.botId ?? null) : (input.botId ?? null),
      projectId: input.scope === "project" ? (input.projectId ?? null) : (input.projectId ?? null),
      allowedBotIds: [...(input.allowedBotIds ?? [])],
      allowedSkillIds: [...(input.allowedSkillIds ?? [])],
      requireApproval: Boolean(input.requireApproval),
      hasValue: true,
      expiresAt: resolvedExpiry.specified ? resolvedExpiry.value : null,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastUsedAt: null,
    };

    const vault = this.readVaultFile();
    const prevEntry = vault.entries[meta.key];
    const prevRecord = vault.records?.[meta.id];
    vault.entries[meta.key] = encryptAesGcm(this.masterKey, input.value, meta.key, nowIso);
    if (vault.records) {
      delete vault.records[meta.id];
    }
    this.writeVaultFile(vault);

    try {
      this.db
        .prepare(
          `INSERT INTO secret_metadata
            (id, key, secret_ref, label, kind, scope, bot_id, project_id, allowed_bot_ids, allowed_skill_ids, require_approval, expires_at, created_at, updated_at, last_used_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          meta.id,
          meta.key,
          meta.secretRef,
          meta.label,
          meta.kind,
          meta.scope,
          meta.botId,
          meta.projectId,
          JSON.stringify(meta.allowedBotIds),
          JSON.stringify(meta.allowedSkillIds),
          meta.requireApproval ? 1 : 0,
          meta.expiresAt,
          meta.createdAt,
          meta.updatedAt,
          meta.lastUsedAt,
        );
    } catch (error) {
      try {
        const rollbackVault = this.readVaultFile();
        if (prevEntry) {
          rollbackVault.entries[meta.key] = prevEntry;
        } else {
          delete rollbackVault.entries[meta.key];
        }
        if (prevRecord) {
          const nextRecords = { ...rollbackVault.records, [meta.id]: prevRecord };
          this.writeVaultFile({ ...rollbackVault, records: nextRecords });
        } else {
          this.writeVaultFile(rollbackVault);
        }
      } catch {
        // Best-effort rollback of vault file if DB insert failed.
      }
      throw error;
    }

    this.recordAccessLog({
      secretId: meta.id,
      secretKey: meta.key,
      action: "create",
      botId: meta.botId,
      projectId: meta.projectId,
      actor: input.actor ?? "local-user",
      allowed: true,
    });
    return meta;
  }

  updateSecret(secretId: string, patch: UpdateSecretInput): SecretMetadata {
    const current = this.getSecretMetadata(secretId);
    if (!current) throw new Error(`Secret "${secretId}" not found`);
    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const resolvedExpiry = resolveSecretExpiresAt(patch, nowDate);
    const updated: SecretMetadata = {
      ...current,
      label: patch.label !== undefined ? patch.label.trim() || current.key : current.label,
      kind: patch.kind ?? current.kind,
      scope: patch.scope ?? current.scope,
      botId: patch.botId !== undefined ? patch.botId : current.botId,
      projectId: patch.projectId !== undefined ? patch.projectId : current.projectId,
      allowedBotIds: patch.allowedBotIds ?? current.allowedBotIds,
      allowedSkillIds: patch.allowedSkillIds ?? current.allowedSkillIds,
      requireApproval:
        patch.requireApproval !== undefined ? patch.requireApproval : current.requireApproval,
      hasValue:
        typeof patch.value === "string" && patch.value.length > 0
          ? true
          : (current.hasValue ?? false),
      expiresAt: resolvedExpiry.specified ? resolvedExpiry.value : current.expiresAt,
      updatedAt: nowIso,
    };

    let prevEntry: EncryptedVaultRecord | undefined;
    let prevRecord: EncryptedVaultRecord | undefined;
    const wroteVaultValue = typeof patch.value === "string" && patch.value.length > 0;
    if (wroteVaultValue) {
      const vault = this.readVaultFile();
      prevEntry = vault.entries[current.key];
      prevRecord = vault.records?.[current.id];
      vault.entries[current.key] = encryptAesGcm(this.masterKey, patch.value!, current.key, nowIso);
      if (vault.records) {
        delete vault.records[current.id];
      }
      this.writeVaultFile(vault);
    }

    try {
      this.db
        .prepare(
          `UPDATE secret_metadata
           SET secret_ref = ?, label = ?, kind = ?, scope = ?, bot_id = ?, project_id = ?,
               allowed_bot_ids = ?, allowed_skill_ids = ?, require_approval = ?, expires_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          updated.secretRef,
          updated.label,
          updated.kind,
          updated.scope,
          updated.botId,
          updated.projectId,
          JSON.stringify(updated.allowedBotIds),
          JSON.stringify(updated.allowedSkillIds),
          updated.requireApproval ? 1 : 0,
          updated.expiresAt,
          updated.updatedAt,
          updated.id,
        );
    } catch (error) {
      if (wroteVaultValue) {
        try {
          const rollbackVault = this.readVaultFile();
          if (prevEntry) {
            rollbackVault.entries[current.key] = prevEntry;
          } else {
            delete rollbackVault.entries[current.key];
          }
          if (prevRecord) {
            const nextRecords = { ...rollbackVault.records, [current.id]: prevRecord };
            this.writeVaultFile({ ...rollbackVault, records: nextRecords });
          } else {
            this.writeVaultFile(rollbackVault);
          }
        } catch {
          // Best-effort rollback of vault file if DB update failed.
        }
      }
      throw error;
    }

    this.recordAccessLog({
      secretId: updated.id,
      secretKey: updated.key,
      action: "update",
      botId: updated.botId,
      projectId: updated.projectId,
      actor: patch.actor ?? "local-user",
      allowed: true,
    });
    return updated;
  }

  deleteSecret(secretId: string, actor = "local-user"): boolean {
    const current = this.getSecretMetadata(secretId);
    if (!current) return false;

    const vault = this.readVaultFile();
    delete vault.entries[current.key];
    delete vault.entries[current.id];
    if (vault.records) {
      delete vault.records[current.id];
      delete vault.records[current.key];
    }
    this.writeVaultFile(vault);

    this.db.prepare("DELETE FROM secret_metadata WHERE id = ?").run(current.id);
    this.recordAccessLog({
      secretId: current.id,
      secretKey: current.key,
      action: "delete",
      botId: current.botId,
      projectId: current.projectId,
      actor,
      allowed: true,
    });
    return true;
  }

  /**
   * Just-In-Time Ephemeral Resolution: validates Bot/Skill/Project scope and approval gate,
   * decrypts in memory only, logs non-plaintext audit entry, and returns an output redactor.
   */
  resolveSecretForRuntime(input: ResolveSecretRuntimeInput): EphemeralSecretResolution {
    const key = normalizeSecretKey(input.secretRef);
    const meta = this.getSecretMetadata(key);
    if (!meta) {
      throw new SecretAccessDeniedError(`Secret "${key}" not found in vault`, key);
    }

    const deny = (reason: string, code: SecretAccessDeniedCode = "SECRET_ACCESS_DENIED"): never => {
      this.recordAccessLog({
        secretId: meta.id,
        secretKey: meta.key,
        action: "deny",
        botId: input.botId,
        skillId: input.skillId,
        projectId: input.projectId,
        taskId: input.taskId,
        runId: input.runId,
        actor: input.actor ?? "runtime",
        allowed: false,
        reason,
      });
      throw new SecretAccessDeniedError(reason, meta.key, code);
    };

    if (meta.scope === "bot" && meta.botId && input.botId !== meta.botId) {
      deny(`Secret "${meta.key}" is restricted to bot "${meta.botId}"`);
    }
    if (meta.scope === "project" && meta.projectId && input.projectId !== meta.projectId) {
      deny(`Secret "${meta.key}" is restricted to project "${meta.projectId}"`);
    }
    if (
      meta.allowedBotIds.length > 0 &&
      (!input.botId || !meta.allowedBotIds.includes(input.botId))
    ) {
      deny(`Bot "${input.botId ?? "unknown"}" is not in allowedBotIds for "${meta.key}"`);
    }
    if (
      meta.allowedSkillIds.length > 0 &&
      (!input.skillId || !meta.allowedSkillIds.includes(input.skillId))
    ) {
      deny(`Skill "${input.skillId ?? "unknown"}" is not in allowedSkillIds for "${meta.key}"`);
    }
    if (meta.requireApproval && !input.approved) {
      deny(
        `Secret "${meta.key}" requires explicit user approval before runtime resolution`,
        "SECRET_APPROVAL_REQUIRED",
      );
    }
    const nowDate = this.now();
    if (isSecretExpired(meta.expiresAt, nowDate)) {
      const expiredDate = meta.expiresAt!.slice(0, 10);
      deny(
        `Secret "${meta.key}" (${meta.secretRef}) expired on ${expiredDate} and needs to be renewed before use. Inform the user that this credential has expired and ask them to update it.`,
        "SECRET_EXPIRED",
      );
    }

    const vault = this.readVaultFile();
    const value = this.decryptSecretRecord(vault, meta);
    if (value === null) {
      return deny(`Encrypted payload for secret "${meta.key}" is missing from vault file`);
    }
    const nowIso = nowDate.toISOString();
    this.db
      .prepare("UPDATE secret_metadata SET last_used_at = ? WHERE id = ?")
      .run(nowIso, meta.id);

    this.recordAccessLog({
      secretId: meta.id,
      secretKey: meta.key,
      action: "resolve",
      botId: input.botId,
      skillId: input.skillId,
      projectId: input.projectId,
      taskId: input.taskId,
      runId: input.runId,
      actor: input.actor ?? "runtime",
      allowed: true,
    });

    const tokenPattern = value ? new RegExp(escapeRegExp(value), "g") : null;
    const replacement = `[REDACTED:${meta.key}]`;
    return {
      secretId: meta.id,
      secretKey: meta.key,
      secretRef: meta.secretRef,
      expiresAt: meta.expiresAt,
      value,
      redact: (text: string) => (tokenPattern ? text.replace(tokenPattern, replacement) : text),
    };
  }

  /**
   * Strict-mode secret delivery: validates access and audit-logs every requested secret,
   * then materializes the decrypted value(s) to an owner-only (0600) ephemeral file inside
   * `<vaultDir>/ephemeral/` so plaintext never enters model conversation context.
   */
  materializeSecretsToEphemeralFile(input: MaterializeSecretsInput): EphemeralSecretFileResult {
    if (!input.entries || input.entries.length === 0) {
      throw new Error("At least one secretRef is required");
    }
    const format: "raw" | "env" =
      input.format === "raw"
        ? input.entries.length === 1
          ? "raw"
          : (() => {
              throw new Error(
                'format "raw" supports only a single secretRef; use "env" for multiple secrets',
              );
            })()
        : input.format === "env"
          ? "env"
          : input.entries.length > 1
            ? "env"
            : "raw";

    const ttlMs = Math.max(
      60_000,
      Math.min(24 * 60 * 60 * 1000, input.ttlMs ?? DEFAULT_EPHEMERAL_TTL_MS),
    );
    const nowDate = this.now();
    const expiresAt = new Date(nowDate.getTime() + ttlMs).toISOString();

    const ephemeralDir = NodePath.join(NodePath.dirname(this.vaultFilePath), "ephemeral");
    NodeFS.mkdirSync(ephemeralDir, { recursive: true, mode: 0o700 });
    try {
      NodeFS.chmodSync(ephemeralDir, 0o700);
    } catch {
      // Ignore on non-POSIX FS.
    }
    this.sweepExpiredEphemeralFiles(ephemeralDir, nowDate.getTime(), ttlMs);

    const resolvedList: Array<{
      readonly resolution: EphemeralSecretResolution;
      readonly envName: string;
    }> = [];
    const usedEnvNames = new Set<string>();

    for (const entry of input.entries) {
      const resolution = this.resolveSecretForRuntime({
        secretRef: entry.secretRef,
        botId: input.botId,
        skillId: input.skillId,
        projectId: input.projectId,
        taskId: input.taskId,
        runId: input.runId,
        actor: input.actor ?? "mcp-agent",
        approved: input.approved,
      });

      const baseEnvName = entry.envName?.trim()
        ? entry.envName
            .trim()
            .replace(/[^A-Za-z0-9_]+/g, "_")
            .replace(/^([^A-Za-z_])/, "_$1")
        : toVaultEnvVarName(resolution.secretKey);
      let envName = baseEnvName || "BOTVIS_SECRET";
      let suffix = 2;
      while (usedEnvNames.has(envName)) {
        envName = `${baseEnvName}_${suffix}`;
        suffix += 1;
      }
      usedEnvNames.add(envName);
      resolvedList.push({ resolution, envName });
    }

    const token = NodeCrypto.randomBytes(16).toString("hex");
    const ext = format === "env" ? "env" : "secret";
    const filePath = NodePath.join(ephemeralDir, `botvis-secret-${token}.${ext}`);
    const content =
      format === "raw"
        ? resolvedList[0]!.resolution.value
        : resolvedList
            .map(
              ({ envName, resolution }) =>
                `export ${envName}=${shellSingleQuote(resolution.value)}`,
            )
            .join("\n") + "\n";

    NodeFS.writeFileSync(filePath, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
    try {
      NodeFS.chmodSync(filePath, 0o600);
    } catch {
      // Ignore on non-POSIX FS.
    }

    return {
      file: filePath,
      format,
      expiresAt,
      items: resolvedList.map(({ resolution, envName }) => ({
        secretId: resolution.secretId,
        secretKey: resolution.secretKey,
        secretRef: resolution.secretRef,
        expiresAt: resolution.expiresAt,
        envName,
      })),
    };
  }

  private sweepExpiredEphemeralFiles(ephemeralDir: string, nowMs: number, ttlMs: number): void {
    try {
      for (const name of NodeFS.readdirSync(ephemeralDir)) {
        if (!name.startsWith("botvis-secret-")) continue;
        const fullPath = NodePath.join(ephemeralDir, name);
        try {
          const stat = NodeFS.statSync(fullPath);
          if (stat.isFile() && nowMs - stat.mtimeMs > ttlMs) {
            NodeFS.unlinkSync(fullPath);
          }
        } catch {
          // Ignore race conditions on cleanup.
        }
      }
    } catch {
      // Ignore unreadable dir on cleanup.
    }
  }

  listAccessLogs(secretId?: string, limit = 100): SecretAccessLog[] {
    const safeLimit = Math.max(1, Math.min(1000, Math.floor(limit)));
    const rows = (
      secretId
        ? this.db
            .prepare(
              "SELECT * FROM secret_access_logs WHERE secret_id = ? ORDER BY created_at DESC LIMIT ?",
            )
            .all(secretId, safeLimit)
        : this.db
            .prepare("SELECT * FROM secret_access_logs ORDER BY created_at DESC LIMIT ?")
            .all(safeLimit)
    ) as Array<Record<string, unknown>>;
    return rows.map(rowToAccessLog);
  }

  exportEncrypted(passphrase: string, actor = "local-user"): VaultExportEnvelope {
    if (!passphrase || passphrase.length < 4) {
      throw new Error(
        "A migration passphrase of at least 4 characters is required for vault export",
      );
    }
    const allMeta = this.listSecrets();
    const vault = this.readVaultFile();
    const exported: ExportedSecretEntry[] = [];
    for (const meta of allMeta) {
      const value = this.decryptSecretRecord(vault, meta);
      if (value === null) continue;
      exported.push({
        key: meta.key,
        label: meta.label,
        value,
        kind: meta.kind,
        scope: meta.scope,
        botId: meta.botId,
        projectId: meta.projectId,
        allowedBotIds: meta.allowedBotIds,
        allowedSkillIds: meta.allowedSkillIds,
        requireApproval: meta.requireApproval,
        expiresAt: meta.expiresAt,
      });
    }

    const salt = NodeCrypto.randomBytes(16);
    const derivedKey = deriveKeyFromPassphrase(passphrase, salt, SCRYPT_PARAMS);
    const enc = encryptAesGcm(derivedKey, JSON.stringify({ secrets: exported }));
    const exportedAt = this.now().toISOString();

    this.recordAccessLog({
      secretId: "vault-export",
      secretKey: "*",
      action: "export",
      actor,
      allowed: true,
      reason: `Exported ${exported.length} secret(s) to encrypted archive`,
    });

    return {
      format: "botvis-vault-enc-v1",
      kdf: "scrypt",
      kdfParams: { ...SCRYPT_PARAMS },
      saltBase64: salt.toString("base64"),
      ivBase64: enc.ivBase64,
      authTagBase64: enc.authTagBase64,
      ciphertextBase64: enc.ciphertextBase64,
      exportedAt,
      secretCount: exported.length,
    };
  }

  private decodeImportEntries(
    format: VaultImportFormat,
    payload: string,
    passphrase?: string,
  ): { entries: ExportedSecretEntry[]; warnings: string[] } {
    if (format === "dotenv") {
      const entries = parseDotenvPayload(payload);
      return {
        entries,
        warnings: [
          "Plaintext .env data will be encrypted into the local vault; remove the source file after import.",
        ],
      };
    }
    if (format === "json") {
      return parseJsonSecretPayload(payload);
    }
    if (format === "keychain") {
      throw new Error('Use the keychain import endpoint for format "keychain"');
    }
    if (!passphrase) {
      throw new Error("Passphrase is required to decrypt a .botvis-vault.enc archive");
    }
    let envelope: VaultExportEnvelope;
    try {
      envelope = JSON.parse(payload) as VaultExportEnvelope;
    } catch {
      throw new Error("Invalid .botvis-vault.enc JSON envelope");
    }
    if (envelope.format !== "botvis-vault-enc-v1") {
      throw new Error(`Unsupported vault export format "${String(envelope.format)}"`);
    }
    const salt = Buffer.from(envelope.saltBase64, "base64");
    const derivedKey = deriveKeyFromPassphrase(passphrase, salt, {
      N: envelope.kdfParams?.N ?? SCRYPT_PARAMS.N,
      r: envelope.kdfParams?.r ?? SCRYPT_PARAMS.r,
      p: envelope.kdfParams?.p ?? SCRYPT_PARAMS.p,
      keyLen: envelope.kdfParams?.keyLen ?? SCRYPT_PARAMS.keyLen,
    });
    let plaintext: string;
    try {
      plaintext = decryptAesGcm(derivedKey, {
        ivBase64: envelope.ivBase64,
        authTagBase64: envelope.authTagBase64,
        ciphertextBase64: envelope.ciphertextBase64,
        updatedAt: envelope.exportedAt,
      });
    } catch {
      throw new Error("Failed to decrypt vault archive: wrong passphrase or corrupted file");
    }
    const parsed = JSON.parse(plaintext) as { secrets?: ExportedSecretEntry[] };
    return { entries: Array.isArray(parsed.secrets) ? parsed.secrets : [], warnings: [] };
  }

  private resolveRenamedKey(baseKey: string, occupied: Set<string>): string {
    let idx = 2;
    while (occupied.has(`${baseKey}-imported-${idx}`)) {
      idx += 1;
    }
    const candidate = `${baseKey}-imported-${idx}`;
    occupied.add(candidate);
    return candidate;
  }

  previewImport(input: {
    format: VaultImportFormat;
    payload: string;
    passphrase?: string | undefined;
    strategy?: VaultImportStrategy | undefined;
  }): VaultImportPreview {
    const strategy = input.strategy ?? "skip";
    const { entries, warnings } = this.decodeImportEntries(
      input.format,
      input.payload,
      input.passphrase,
    );
    const existingByKey = new Map(this.listSecrets().map((s) => [s.key, s]));
    const occupied = new Set(existingByKey.keys());

    const items: VaultImportPreviewItem[] = entries.map((entry) => {
      const normalizedKey = normalizeSecretKey(entry.key);
      const existing = existingByKey.get(normalizedKey) ?? null;
      if (!existing) {
        occupied.add(normalizedKey);
        return {
          key: normalizedKey,
          label: entry.label || normalizedKey,
          kind: entry.kind,
          scope: entry.scope,
          conflict: false,
          existingSecretId: null,
          resolvedKey: normalizedKey,
          action: "create",
        };
      }
      const resolvedKey =
        strategy === "rename" ? this.resolveRenamedKey(normalizedKey, occupied) : normalizedKey;
      return {
        key: normalizedKey,
        label: entry.label || normalizedKey,
        kind: entry.kind,
        scope: entry.scope,
        conflict: true,
        existingSecretId: existing.id,
        resolvedKey,
        action: strategy,
      };
    });

    const conflictCount = items.filter((i) => i.conflict).length;
    return {
      format: input.format,
      total: items.length,
      newCount: items.length - conflictCount,
      conflictCount,
      items,
      warnings,
    };
  }

  applyImport(input: {
    format: VaultImportFormat;
    payload: string;
    passphrase?: string | undefined;
    strategy: VaultImportStrategy;
    actor?: string | undefined;
  }): VaultImportResult {
    const { entries, warnings } = this.decodeImportEntries(
      input.format,
      input.payload,
      input.passphrase,
    );
    return this.importEntries({
      format: input.format,
      entries,
      warnings,
      strategy: input.strategy,
      actor: input.actor,
    });
  }

  importEntries(input: {
    format: VaultImportFormat;
    entries: ReadonlyArray<SecretImportEntryInput>;
    strategy: VaultImportStrategy;
    warnings?: ReadonlyArray<string> | undefined;
    actor?: string | undefined;
  }): VaultImportResult {
    const actor = input.actor ?? "local-user";
    const warnings = [...(input.warnings ?? [])];
    const existingByKey = new Map(this.listSecrets().map((s) => [s.key, s]));
    const occupied = new Set(existingByKey.keys());

    let imported = 0;
    let overwritten = 0;
    let renamed = 0;
    let skipped = 0;
    const items: VaultImportPreviewItem[] = [];

    for (const rawEntry of input.entries) {
      const normalizedKey = normalizeSecretKey(rawEntry.key);
      if (!normalizedKey || typeof rawEntry.value !== "string" || rawEntry.value.length === 0) {
        continue;
      }
      const entryLabel = rawEntry.label?.trim() || normalizedKey;
      const entryKind = rawEntry.kind ?? inferSecretKind(normalizedKey, entryLabel);
      const entryScope: SecretScope = rawEntry.scope ?? "global";
      const existing = existingByKey.get(normalizedKey) ?? null;

      if (!existing) {
        const created = this.createSecret({
          key: normalizedKey,
          label: entryLabel,
          value: rawEntry.value,
          kind: entryKind,
          scope: entryScope,
          botId: rawEntry.botId ?? null,
          projectId: rawEntry.projectId ?? null,
          allowedBotIds: rawEntry.allowedBotIds ?? [],
          allowedSkillIds: rawEntry.allowedSkillIds ?? [],
          requireApproval: Boolean(rawEntry.requireApproval),
          expiresAt: rawEntry.expiresAt,
          actor,
        });
        existingByKey.set(created.key, created);
        occupied.add(created.key);
        imported += 1;
        items.push({
          key: normalizedKey,
          label: created.label,
          kind: created.kind,
          scope: created.scope,
          conflict: false,
          existingSecretId: null,
          resolvedKey: created.key,
          action: "create",
        });
        continue;
      }

      if (input.strategy === "skip") {
        skipped += 1;
        items.push({
          key: normalizedKey,
          label: entryLabel,
          kind: entryKind,
          scope: entryScope,
          conflict: true,
          existingSecretId: existing.id,
          resolvedKey: normalizedKey,
          action: "skip",
        });
      } else if (input.strategy === "overwrite") {
        this.updateSecret(existing.id, {
          label: entryLabel || existing.label,
          value: rawEntry.value,
          kind: entryKind,
          scope: entryScope,
          botId: rawEntry.botId !== undefined ? rawEntry.botId : existing.botId,
          projectId: rawEntry.projectId !== undefined ? rawEntry.projectId : existing.projectId,
          allowedBotIds: rawEntry.allowedBotIds ?? existing.allowedBotIds,
          allowedSkillIds: rawEntry.allowedSkillIds ?? existing.allowedSkillIds,
          requireApproval:
            rawEntry.requireApproval !== undefined
              ? rawEntry.requireApproval
              : existing.requireApproval,
          expiresAt: rawEntry.expiresAt !== undefined ? rawEntry.expiresAt : existing.expiresAt,
          actor,
        });
        overwritten += 1;
        items.push({
          key: normalizedKey,
          label: entryLabel,
          kind: entryKind,
          scope: entryScope,
          conflict: true,
          existingSecretId: existing.id,
          resolvedKey: normalizedKey,
          action: "overwrite",
        });
      } else {
        const newKey = this.resolveRenamedKey(normalizedKey, occupied);
        const created = this.createSecret({
          key: newKey,
          label: `${entryLabel} (imported)`,
          value: rawEntry.value,
          kind: entryKind,
          scope: entryScope,
          botId: rawEntry.botId ?? null,
          projectId: rawEntry.projectId ?? null,
          allowedBotIds: rawEntry.allowedBotIds ?? [],
          allowedSkillIds: rawEntry.allowedSkillIds ?? [],
          requireApproval: Boolean(rawEntry.requireApproval),
          expiresAt: rawEntry.expiresAt,
          actor,
        });
        existingByKey.set(created.key, created);
        renamed += 1;
        items.push({
          key: normalizedKey,
          label: created.label,
          kind: created.kind,
          scope: created.scope,
          conflict: true,
          existingSecretId: existing.id,
          resolvedKey: created.key,
          action: "rename",
        });
      }
    }

    this.recordAccessLog({
      secretId: "vault-import",
      secretKey: "*",
      action: "import",
      actor,
      allowed: true,
      reason: `Format=${input.format}: imported=${imported}, overwritten=${overwritten}, renamed=${renamed}, skipped=${skipped}`,
    });

    return {
      format: input.format,
      strategy: input.strategy,
      imported,
      overwritten,
      renamed,
      skipped,
      items,
      warnings,
    };
  }
}
