// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type {
  BotAssetCreateInput,
  BotAssetFeishuSyncState,
  BotAssetKind,
  BotAssetLifecycle,
  BotAssetListFilter,
  BotAssetRecord,
  BotAssetStatus,
  BotAssetUpdatePatch,
} from "@botvis/contracts";
import { DEFAULT_STAGING_RETENTION_DAYS } from "./asset-hub-storage.ts";
import { id } from "./id.ts";
import { parseJson, type BotvisDatabase } from "./projection-db.ts";

const DEFAULT_MIME_BY_KIND: Readonly<Record<BotAssetKind, string>> = {
  image: "image/png",
  video: "video/mp4",
  audio: "audio/mpeg",
  document: "application/pdf",
  copy: "text/plain; charset=utf-8",
  markdown: "text/markdown; charset=utf-8",
  file: "application/octet-stream",
};

const EXT_BY_MIME: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/ogg": "ogg",
  "audio/flac": "flac",
  "audio/mp4": "m4a",
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "text/csv": "csv",
  "text/markdown": "md",
  "text/plain": "txt",
  "application/json": "json",
};

function normalizeMimeType(raw: string | undefined, kind: BotAssetKind): string {
  const trimmed = raw?.trim();
  if (trimmed) return trimmed;
  return DEFAULT_MIME_BY_KIND[kind];
}

export function extensionForAsset(
  mimeType: string,
  kind: BotAssetKind,
  fallbackName?: string,
): string {
  const baseMime = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (EXT_BY_MIME[baseMime]) return EXT_BY_MIME[baseMime]!;
  if (fallbackName) {
    const parsedExt = NodePath.extname(fallbackName).replace(/^\./, "").toLowerCase();
    if (/^[a-z0-9]{1,8}$/.test(parsedExt)) return parsedExt;
  }
  switch (kind) {
    case "image":
      return "png";
    case "video":
      return "mp4";
    case "audio":
      return "mp3";
    case "document":
      return "pdf";
    case "markdown":
      return "md";
    case "copy":
      return "txt";
    default:
      return "bin";
  }
}

function normalizeFeishuSync(raw: unknown): BotAssetFeishuSyncState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { status: "idle" };
  }
  const rec = raw as Record<string, unknown>;
  const status =
    rec.status === "pending" || rec.status === "synced" || rec.status === "failed"
      ? rec.status
      : "idle";
  return {
    status,
    targetUrl: typeof rec.targetUrl === "string" ? rec.targetUrl : null,
    syncedAt: typeof rec.syncedAt === "string" ? rec.syncedAt : null,
    note: typeof rec.note === "string" ? rec.note : null,
  };
}

function rowToAsset(row: Record<string, unknown>): BotAssetRecord {
  const status = String(row.status) as BotAssetStatus;
  const rawLifecycle = row.lifecycle ? String(row.lifecycle) : null;
  const lifecycle: BotAssetLifecycle =
    rawLifecycle === "staging" || rawLifecycle === "saved"
      ? rawLifecycle
      : status === "starred" || status === "approved"
        ? "saved"
        : "staging";
  return {
    id: String(row.id),
    title: String(row.title),
    kind: String(row.kind) as BotAssetKind,
    status,
    lifecycle,
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    savedAt: row.saved_at ? String(row.saved_at) : null,
    hubAssetId: row.hub_asset_id ? String(row.hub_asset_id) : null,
    mimeType: String(row.mime_type || "application/octet-stream"),
    botId: row.bot_id ? String(row.bot_id) : null,
    conversationId: row.conversation_id ? String(row.conversation_id) : null,
    messageId: row.message_id ? String(row.message_id) : null,
    runId: row.run_id ? String(row.run_id) : null,
    parentAssetId: row.parent_asset_id ? String(row.parent_asset_id) : null,
    capabilityCode: row.capability_code ? String(row.capability_code) : null,
    modelCode: row.model_code ? String(row.model_code) : null,
    sourceUrl: row.source_url ? String(row.source_url) : null,
    localPath: row.local_path ? String(row.local_path) : null,
    relativePath: row.relative_path ? String(row.relative_path) : null,
    byteSize: Number(row.byte_size ?? 0),
    sha256: row.sha256 ? String(row.sha256) : null,
    previewText: row.preview_text ? String(row.preview_text) : null,
    contentText: row.content_text ? String(row.content_text) : null,
    tags: parseJson<string[]>(row.tags_json, []),
    metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
    feishuSync: normalizeFeishuSync(parseJson<unknown>(row.feishu_sync_json, null)),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function sanitizeZipFilename(name: string): string {
  return (
    name
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
      .replace(/\s+/g, " ")
      .trim() || "asset"
  );
}

// Pure CRC32 table for zero-dependency store-mode ZIP archive generation
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC32_TABLE[(crc ^ buffer[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntryInput {
  readonly name: string;
  readonly data: Buffer;
}

export function buildStoredZipBuffer(entries: ReadonlyArray<ZipEntryInput>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const dataBuf = entry.data;
    const checksum = crc32(dataBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // local file header signature
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(0, 8); // compression method: store
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0, 12); // mod date
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // central file header signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(0, 10); // store
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralSize = centralParts.reduce((sum, buf) => sum + buf.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // end of central dir signature
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

export interface SaveManagedAssetFileInput {
  readonly assetId: string;
  readonly kind: BotAssetKind;
  readonly mimeType: string;
  readonly data: Buffer;
  readonly originalFilename?: string | undefined;
  readonly lifecycle?: BotAssetLifecycle | undefined;
}

export interface SaveManagedAssetFileResult {
  readonly localPath: string;
  readonly relativePath: string;
  readonly byteSize: number;
  readonly sha256: string;
}

export interface PurgeStagingAssetsResult {
  readonly purgedCount: number;
  readonly purgedIds: string[];
  readonly reclaimedBytes: number;
}

function isManagedRelativePath(relativePath: string | null | undefined): boolean {
  return Boolean(
    relativePath && (relativePath.startsWith("hub/") || relativePath.startsWith("staging/")),
  );
}

function addDaysIso(baseDate: Date, days: number): string {
  const clamped = Math.max(1, Math.trunc(days));
  return new Date(baseDate.getTime() + clamped * 86_400_000).toISOString();
}

export class BotAssetStore {
  private readonly database: BotvisDatabase;
  private readonly now: () => Date;

  constructor(database: BotvisDatabase, now: () => Date = () => new Date()) {
    this.database = database;
    this.now = now;
  }

  saveManagedFile(assetsDir: string, input: SaveManagedAssetFileInput): SaveManagedAssetFileResult {
    const bucket = input.lifecycle === "staging" ? "staging" : "hub";
    const bucketDir = NodePath.join(assetsDir, bucket);
    NodeFS.mkdirSync(bucketDir, { recursive: true });
    const ext = extensionForAsset(input.mimeType, input.kind, input.originalFilename);
    const filename = `${input.assetId}.${ext}`;
    const localPath = NodePath.join(bucketDir, filename);
    NodeFS.writeFileSync(localPath, input.data);
    const sha256 = NodeCrypto.createHash("sha256").update(input.data).digest("hex");
    return {
      localPath,
      relativePath: `${bucket}/${filename}`,
      byteSize: input.data.length,
      sha256,
    };
  }

  private moveManagedFileBetweenBuckets(
    assetsDir: string,
    existing: BotAssetRecord,
    targetBucket: "staging" | "hub",
  ): { readonly localPath: string | null; readonly relativePath: string | null } {
    if (!existing.localPath || !NodeFS.existsSync(existing.localPath)) {
      return { localPath: existing.localPath, relativePath: existing.relativePath };
    }
    if (!isManagedRelativePath(existing.relativePath)) {
      return { localPath: existing.localPath, relativePath: existing.relativePath };
    }
    const filename = NodePath.basename(existing.localPath);
    const nextRelativePath = `${targetBucket}/${filename}`;
    if (existing.relativePath === nextRelativePath) {
      return { localPath: existing.localPath, relativePath: existing.relativePath };
    }
    const targetDir = NodePath.join(assetsDir, targetBucket);
    NodeFS.mkdirSync(targetDir, { recursive: true });
    const nextLocalPath = NodePath.join(targetDir, filename);
    try {
      NodeFS.renameSync(existing.localPath, nextLocalPath);
    } catch {
      NodeFS.copyFileSync(existing.localPath, nextLocalPath);
      try {
        NodeFS.unlinkSync(existing.localPath);
      } catch {
        // Ignore cleanup failure after copy.
      }
    }
    return { localPath: nextLocalPath, relativePath: nextRelativePath };
  }

  createAsset(input: BotAssetCreateInput): BotAssetRecord {
    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const assetId = input.id?.trim() || id("asset");
    const mimeType = normalizeMimeType(input.mimeType, input.kind);
    const contentText = input.contentText ?? null;
    const previewText =
      input.previewText?.trim() ||
      (contentText ? contentText.replace(/\s+/g, " ").trim().slice(0, 220) : null);
    const byteSize =
      typeof input.byteSize === "number" && Number.isFinite(input.byteSize)
        ? Math.max(0, Math.trunc(input.byteSize))
        : contentText
          ? Buffer.byteLength(contentText, "utf8")
          : 0;
    const sha256 =
      input.sha256 ??
      (contentText
        ? NodeCrypto.createHash("sha256").update(contentText, "utf8").digest("hex")
        : null);
    const status: BotAssetStatus = input.status ?? "draft";
    const lifecycle: BotAssetLifecycle =
      input.lifecycle ?? (status === "starred" || status === "approved" ? "saved" : "staging");
    const expiresAt =
      lifecycle === "saved"
        ? null
        : input.expiresAt !== undefined
          ? input.expiresAt
          : addDaysIso(nowDate, DEFAULT_STAGING_RETENTION_DAYS);
    const savedAt =
      lifecycle === "saved" ? (input.savedAt !== undefined ? input.savedAt : nowIso) : null;
    const hubAssetId = input.hubAssetId ?? null;
    const tags = Array.from(
      new Set((input.tags ?? []).map((t) => t.trim()).filter((t) => t.length > 0)),
    );
    const metadata = input.metadata ?? {};
    const feishuSync: BotAssetFeishuSyncState = { status: "idle" };

    this.database.handle
      .prepare(
        `INSERT INTO bot_assets (
          id, title, kind, status, lifecycle, expires_at, saved_at, hub_asset_id,
          mime_type, bot_id, conversation_id, message_id, run_id,
          parent_asset_id, capability_code, model_code, source_url, local_path, relative_path,
          byte_size, sha256, preview_text, content_text, tags_json, metadata_json, feishu_sync_json,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        assetId,
        input.title.trim() || `Asset ${assetId.slice(-6)}`,
        input.kind,
        status,
        lifecycle,
        expiresAt,
        savedAt,
        hubAssetId,
        mimeType,
        input.botId ?? null,
        input.conversationId ?? null,
        input.messageId ?? null,
        input.runId ?? null,
        input.parentAssetId ?? null,
        input.capabilityCode ?? null,
        input.modelCode ?? null,
        input.sourceUrl ?? null,
        input.localPath ?? null,
        input.relativePath ?? null,
        byteSize,
        sha256,
        previewText,
        contentText,
        JSON.stringify(tags),
        JSON.stringify(metadata),
        JSON.stringify(feishuSync),
        nowIso,
        nowIso,
      );

    return this.getAsset(assetId)!;
  }

  getAsset(assetId: string): BotAssetRecord | null {
    const row = this.database.handle
      .prepare("SELECT * FROM bot_assets WHERE id = ?")
      .get(assetId) as Record<string, unknown> | undefined;
    return row ? rowToAsset(row) : null;
  }

  findDuplicate(input: {
    readonly conversationId?: string | null | undefined;
    readonly messageId?: string | null | undefined;
    readonly sourceUrl?: string | null | undefined;
    readonly sha256?: string | null | undefined;
  }): BotAssetRecord | null {
    if (input.messageId && input.sourceUrl) {
      const row = this.database.handle
        .prepare("SELECT * FROM bot_assets WHERE message_id = ? AND source_url = ? LIMIT 1")
        .get(input.messageId, input.sourceUrl) as Record<string, unknown> | undefined;
      if (row) return rowToAsset(row);
    }
    if (input.messageId && input.sha256) {
      const row = this.database.handle
        .prepare("SELECT * FROM bot_assets WHERE message_id = ? AND sha256 = ? LIMIT 1")
        .get(input.messageId, input.sha256) as Record<string, unknown> | undefined;
      if (row) return rowToAsset(row);
    }
    if (input.conversationId && input.sourceUrl) {
      const row = this.database.handle
        .prepare("SELECT * FROM bot_assets WHERE conversation_id = ? AND source_url = ? LIMIT 1")
        .get(input.conversationId, input.sourceUrl) as Record<string, unknown> | undefined;
      if (row) return rowToAsset(row);
    }
    return null;
  }

  listAssets(filter: BotAssetListFilter = {}): BotAssetRecord[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (filter.botId?.trim()) {
      clauses.push("bot_id = ?");
      params.push(filter.botId.trim());
    }
    if (filter.conversationId?.trim()) {
      clauses.push("conversation_id = ?");
      params.push(filter.conversationId.trim());
    }
    if (filter.kind) {
      clauses.push("kind = ?");
      params.push(filter.kind);
    }
    if (filter.status) {
      clauses.push("status = ?");
      params.push(filter.status);
    }
    if (filter.lifecycle && filter.lifecycle !== "all") {
      clauses.push("lifecycle = ?");
      params.push(filter.lifecycle);
    }
    if (filter.parentAssetId?.trim()) {
      clauses.push("parent_asset_id = ?");
      params.push(filter.parentAssetId.trim());
    }
    if (filter.q?.trim()) {
      const like = `%${filter.q.trim().toLowerCase()}%`;
      clauses.push(
        "(LOWER(title) LIKE ? OR LOWER(COALESCE(preview_text, '')) LIKE ? OR LOWER(COALESCE(tags_json, '')) LIKE ? OR LOWER(COALESCE(model_code, '')) LIKE ?)",
      );
      params.push(like, like, like, like);
    }

    const limit = Math.min(500, Math.max(1, Math.trunc(filter.limit ?? 200)));
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.database.handle
      .prepare(`SELECT * FROM bot_assets ${whereSql} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, limit) as Array<Record<string, unknown>>;
    return rows.map(rowToAsset);
  }

  updateAsset(
    assetId: string,
    patch: BotAssetUpdatePatch,
    options?: {
      readonly assetsDir?: string | undefined;
      readonly retentionDays?: number | undefined;
    },
  ): BotAssetRecord | null {
    const existing = this.getAsset(assetId);
    if (!existing) return null;
    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const title = patch.title !== undefined ? patch.title.trim() || existing.title : existing.title;
    const status = patch.status ?? existing.status;
    // Starring or approving a staging asset automatically promotes it to saved so it is never auto-purged.
    let lifecycle: BotAssetLifecycle = patch.lifecycle ?? existing.lifecycle;
    if (
      patch.lifecycle === undefined &&
      existing.lifecycle === "staging" &&
      (status === "starred" || status === "approved")
    ) {
      lifecycle = "saved";
    }
    const expiresAt =
      lifecycle === "saved"
        ? null
        : patch.expiresAt !== undefined
          ? patch.expiresAt
          : existing.lifecycle === "saved"
            ? addDaysIso(nowDate, options?.retentionDays ?? DEFAULT_STAGING_RETENTION_DAYS)
            : (existing.expiresAt ??
              addDaysIso(nowDate, options?.retentionDays ?? DEFAULT_STAGING_RETENTION_DAYS));
    const savedAt =
      lifecycle === "saved"
        ? patch.savedAt !== undefined
          ? patch.savedAt
          : (existing.savedAt ?? nowIso)
        : null;
    const hubAssetId = patch.hubAssetId !== undefined ? patch.hubAssetId : existing.hubAssetId;

    let localPath = existing.localPath;
    let relativePath = existing.relativePath;
    if (options?.assetsDir && lifecycle !== existing.lifecycle) {
      const moved = this.moveManagedFileBetweenBuckets(
        options.assetsDir,
        existing,
        lifecycle === "saved" ? "hub" : "staging",
      );
      localPath = moved.localPath;
      relativePath = moved.relativePath;
    }

    const tags =
      patch.tags !== undefined
        ? Array.from(new Set(patch.tags.map((t) => t.trim()).filter((t) => t.length > 0)))
        : existing.tags;
    const metadata =
      patch.metadata !== undefined
        ? { ...existing.metadata, ...patch.metadata }
        : existing.metadata;
    const feishuSync = patch.feishuSync ?? existing.feishuSync;

    this.database.handle
      .prepare(
        `UPDATE bot_assets
         SET title = ?, status = ?, lifecycle = ?, expires_at = ?, saved_at = ?, hub_asset_id = ?,
             local_path = ?, relative_path = ?, tags_json = ?, metadata_json = ?, feishu_sync_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        title,
        status,
        lifecycle,
        expiresAt,
        savedAt,
        hubAssetId,
        localPath,
        relativePath,
        JSON.stringify(tags),
        JSON.stringify(metadata),
        JSON.stringify(feishuSync),
        nowIso,
        assetId,
      );
    return this.getAsset(assetId);
  }

  promoteAssetToSaved(
    assetsDir: string,
    assetId: string,
    options?: {
      readonly hubAssetId?: string | null | undefined;
      readonly title?: string | undefined;
    },
  ): BotAssetRecord | null {
    return this.updateAsset(
      assetId,
      {
        lifecycle: "saved",
        expiresAt: null,
        ...(options?.hubAssetId !== undefined ? { hubAssetId: options.hubAssetId } : {}),
        ...(options?.title !== undefined ? { title: options.title } : {}),
      },
      { assetsDir },
    );
  }

  demoteAssetToStaging(
    assetsDir: string,
    assetId: string,
    retentionDays = DEFAULT_STAGING_RETENTION_DAYS,
  ): BotAssetRecord | null {
    return this.updateAsset(
      assetId,
      {
        lifecycle: "staging",
        status: "draft",
        expiresAt: addDaysIso(this.now(), retentionDays),
        savedAt: null,
      },
      { assetsDir, retentionDays },
    );
  }

  private unlinkManagedFile(existing: BotAssetRecord): number {
    if (existing.localPath && isManagedRelativePath(existing.relativePath)) {
      try {
        if (NodeFS.existsSync(existing.localPath)) {
          const stat = NodeFS.statSync(existing.localPath);
          NodeFS.unlinkSync(existing.localPath);
          return stat.size;
        }
      } catch {
        // Ignore best-effort file cleanup errors.
      }
    }
    return 0;
  }

  deleteAsset(assetId: string): boolean {
    const existing = this.getAsset(assetId);
    if (!existing) return false;
    this.database.handle.prepare("DELETE FROM bot_assets WHERE id = ?").run(assetId);
    this.unlinkManagedFile(existing);
    return true;
  }

  purgeExpiredStagingAssets(nowIso?: string): PurgeStagingAssetsResult {
    const cutoff = nowIso ?? this.now().toISOString();
    const rows = this.database.handle
      .prepare(
        `SELECT * FROM bot_assets
         WHERE lifecycle = 'staging' AND expires_at IS NOT NULL AND expires_at <= ?`,
      )
      .all(cutoff) as Array<Record<string, unknown>>;
    return this.purgeRows(rows);
  }

  purgeStagingAssetsForConversations(
    conversationIds: ReadonlyArray<string>,
  ): PurgeStagingAssetsResult {
    const unique = Array.from(new Set(conversationIds.map((c) => c.trim()).filter(Boolean)));
    if (unique.length === 0) {
      return { purgedCount: 0, purgedIds: [], reclaimedBytes: 0 };
    }
    const placeholders = unique.map(() => "?").join(", ");
    const rows = this.database.handle
      .prepare(
        `SELECT * FROM bot_assets
         WHERE lifecycle = 'staging' AND conversation_id IN (${placeholders})`,
      )
      .all(...unique) as Array<Record<string, unknown>>;
    return this.purgeRows(rows);
  }

  purgeStagingAssets(options?: {
    readonly mode?: "expired" | "all" | undefined;
    readonly botId?: string | undefined;
    readonly nowIso?: string | undefined;
  }): PurgeStagingAssetsResult {
    const mode = options?.mode ?? "expired";
    const clauses = ["lifecycle = 'staging'"];
    const params: Array<string> = [];
    if (mode === "expired") {
      clauses.push("expires_at IS NOT NULL AND expires_at <= ?");
      params.push(options?.nowIso ?? this.now().toISOString());
    }
    if (options?.botId?.trim()) {
      clauses.push("bot_id = ?");
      params.push(options.botId.trim());
    }
    const rows = this.database.handle
      .prepare(`SELECT * FROM bot_assets WHERE ${clauses.join(" AND ")}`)
      .all(...params) as Array<Record<string, unknown>>;
    return this.purgeRows(rows);
  }

  private purgeRows(rows: Array<Record<string, unknown>>): PurgeStagingAssetsResult {
    if (rows.length === 0) {
      return { purgedCount: 0, purgedIds: [], reclaimedBytes: 0 };
    }
    const assets = rows.map(rowToAsset);
    const ids = assets.map((a) => a.id);
    const placeholders = ids.map(() => "?").join(", ");
    this.database.handle
      .prepare(`DELETE FROM bot_assets WHERE id IN (${placeholders})`)
      .run(...ids);
    let reclaimedBytes = 0;
    for (const asset of assets) {
      reclaimedBytes += this.unlinkManagedFile(asset);
    }
    return {
      purgedCount: assets.length,
      purgedIds: ids,
      reclaimedBytes,
    };
  }

  readAssetBytes(
    asset: BotAssetRecord,
  ): { readonly data: Buffer; readonly mimeType: string; readonly filename: string } | null {
    const ext = extensionForAsset(asset.mimeType, asset.kind, asset.localPath ?? undefined);
    const filename = `${sanitizeZipFilename(asset.title)}.${ext}`;
    if (asset.localPath && NodeFS.existsSync(asset.localPath)) {
      return {
        data: NodeFS.readFileSync(asset.localPath),
        mimeType: asset.mimeType,
        filename,
      };
    }
    if (asset.contentText !== null) {
      return {
        data: Buffer.from(asset.contentText, "utf8"),
        mimeType: asset.mimeType,
        filename,
      };
    }
    return null;
  }

  buildAssetsZipBundle(assetIds: ReadonlyArray<string>): {
    readonly buffer: Buffer;
    readonly includedCount: number;
    readonly skippedIds: string[];
  } {
    const entries: ZipEntryInput[] = [];
    const manifest: Array<Record<string, unknown>> = [];
    const usedNames = new Set<string>();
    const skippedIds: string[] = [];

    for (const assetId of assetIds) {
      const asset = this.getAsset(assetId);
      if (!asset) {
        skippedIds.push(assetId);
        continue;
      }
      const bytes = this.readAssetBytes(asset);
      if (!bytes) {
        manifest.push({
          id: asset.id,
          title: asset.title,
          kind: asset.kind,
          status: asset.status,
          sourceUrl: asset.sourceUrl,
          note: "Remote-only asset (no local bytes cached)",
        });
        skippedIds.push(asset.id);
        continue;
      }
      let entryName = bytes.filename;
      let counter = 2;
      while (usedNames.has(entryName.toLowerCase())) {
        const dot = bytes.filename.lastIndexOf(".");
        entryName =
          dot > 0
            ? `${bytes.filename.slice(0, dot)}-${counter}${bytes.filename.slice(dot)}`
            : `${bytes.filename}-${counter}`;
        counter += 1;
      }
      usedNames.add(entryName.toLowerCase());
      entries.push({ name: entryName, data: bytes.data });
      manifest.push({
        id: asset.id,
        file: entryName,
        title: asset.title,
        kind: asset.kind,
        status: asset.status,
        botId: asset.botId,
        conversationId: asset.conversationId,
        messageId: asset.messageId,
        parentAssetId: asset.parentAssetId,
        createdAt: asset.createdAt,
      });
    }

    entries.push({
      name: "manifest.json",
      data: Buffer.from(
        JSON.stringify({ exportedAt: this.now().toISOString(), items: manifest }, null, 2),
        "utf8",
      ),
    });

    return {
      buffer: buildStoredZipBuffer(entries),
      includedCount: entries.length - 1,
      skippedIds,
    };
  }
}
