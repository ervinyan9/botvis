// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import type * as NodeSqlite from "node:sqlite";
import type {
  BusinessDatabaseBackupRecord,
  BusinessDatabaseDriver,
  BusinessDatabaseSchemaRecord,
  DdlSafetyAuditResult,
  ManagedSystem,
  ManagedSystemDistributionMode,
  ManagedSystemMcpAccessPolicy,
  ManagedSystemMcpTool,
  ManagedSystemMergeConflictBlock,
  ManagedSystemStack,
  ManagedSystemStatus,
  ManagedSystemUpgradeDecisionOption,
  ManagedSystemUpgradeGateResult,
  ManagedSystemUpgradeSession,
  ManagedSystemUpgradeSessionStatus,
  RunStreamEvent,
} from "@botvis/contracts";
import { id } from "./id.ts";
import { type BotvisDatabase, parseJson } from "./projection-db.ts";

export interface UpsertManagedSystemInput {
  id?: string | undefined;
  botId: string;
  slug: string;
  name: string;
  description?: string | null | undefined;
  stack: ManagedSystemStack;
  rootDir: string;
  schemaName: string;
  databaseSecretKey?: string | null | undefined;
  mcpTokenSecretKey?: string | null | undefined;
  buildCommand: string;
  startCommand: string;
  healthPath: string;
  mcpPath: string;
  port?: number | null | undefined;
  pid?: number | null | undefined;
  status?: ManagedSystemStatus | undefined;
  reattached?: boolean | undefined;
  embeddable?: boolean | undefined;
  autoStart?: boolean | undefined;
  lanExposed?: boolean | undefined;
  lanPasscodeHash?: string | null | undefined;
  mcpAccessPolicy?: ManagedSystemMcpAccessPolicy | undefined;
  mcpAllowedBotIds?: ReadonlyArray<string> | undefined;
  discoveredTools?: ReadonlyArray<ManagedSystemMcpTool> | undefined;
  proxyBasePath: string;
  lastError?: string | null | undefined;
  lastHealthAt?: string | null | undefined;
  startedAt?: string | null | undefined;
  distributionMode?: ManagedSystemDistributionMode | undefined;
  upstreamVersion?: string | null | undefined;
  detachedFromUpstream?: boolean | undefined;
}

export interface StoredManagedSystemRow extends ManagedSystem {
  lanPasscodeHash: string | null;
}

function rowToManagedSystem(row: Record<string, unknown>): StoredManagedSystemRow {
  const lanPasscodeHash = row.lan_passcode_hash ? String(row.lan_passcode_hash) : null;
  return {
    id: String(row.id),
    botId: String(row.bot_id),
    slug: String(row.slug),
    name: String(row.name),
    description: row.description ? String(row.description) : null,
    stack: (String(row.stack) === "custom" ? "custom" : "botvis-golden-v1") as ManagedSystemStack,
    rootDir: String(row.root_dir),
    schemaName: String(row.schema_name),
    databaseSecretKey: row.database_secret_key ? String(row.database_secret_key) : null,
    mcpTokenSecretKey: row.mcp_token_secret_key ? String(row.mcp_token_secret_key) : null,
    buildCommand: String(row.build_command),
    startCommand: String(row.start_command),
    healthPath: String(row.health_path),
    mcpPath: String(row.mcp_path),
    port: row.port !== null && row.port !== undefined ? Number(row.port) : null,
    pid: row.pid !== null && row.pid !== undefined ? Number(row.pid) : null,
    status: String(row.status) as ManagedSystemStatus,
    reattached: Boolean(row.reattached),
    embeddable: Boolean(row.embeddable),
    autoStart: Boolean(row.auto_start),
    lanExposed: Boolean(row.lan_exposed),
    lanPasscodeEnabled: Boolean(lanPasscodeHash),
    lanPasscodeHash,
    mcpAccessPolicy: (row.mcp_access_policy
      ? String(row.mcp_access_policy)
      : "workspace") as ManagedSystemMcpAccessPolicy,
    mcpAllowedBotIds: parseJson<string[]>(row.mcp_allowed_bot_ids, []),
    discoveredTools: parseJson<ManagedSystemMcpTool[]>(row.discovered_tools_json, []),
    proxyBasePath: String(row.proxy_base_path),
    lanUrls: [],
    lastError: row.last_error ? String(row.last_error) : null,
    lastHealthAt: row.last_health_at ? String(row.last_health_at) : null,
    startedAt: row.started_at ? String(row.started_at) : null,
    distributionMode: (row.distribution_mode === "managed_prebuilt"
      ? "managed_prebuilt"
      : "forkable_source") as ManagedSystemDistributionMode,
    upstreamVersion: row.upstream_version ? String(row.upstream_version) : null,
    detachedFromUpstream: Boolean(row.detached_from_upstream),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToUpgradeSession(row: Record<string, unknown>): ManagedSystemUpgradeSession {
  return {
    id: String(row.id),
    systemId: String(row.system_id),
    slug: String(row.slug),
    distributionMode: (row.distribution_mode === "managed_prebuilt"
      ? "managed_prebuilt"
      : "forkable_source") as ManagedSystemDistributionMode,
    fromVersion: row.from_version ? String(row.from_version) : null,
    targetVersion: String(row.target_version),
    status: String(row.status) as ManagedSystemUpgradeSessionStatus,
    preUpgradeBackupId: row.pre_upgrade_backup_id ? String(row.pre_upgrade_backup_id) : null,
    ddlAudit: parseJson<DdlSafetyAuditResult>(row.ddl_audit_json, {
      safe: true,
      blockedStatements: [],
    }),
    conflicts: parseJson<ManagedSystemMergeConflictBlock[]>(row.conflicts_json, []),
    gates: parseJson<ManagedSystemUpgradeGateResult[]>(row.gates_json, []),
    decisionOptions: parseJson<ManagedSystemUpgradeDecisionOption[]>(row.decision_options_json, []),
    shadowStagingDir: row.shadow_staging_dir ? String(row.shadow_staging_dir) : null,
    releaseId: row.release_id ? String(row.release_id) : null,
    error: row.error ? String(row.error) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToBusinessDbSchema(row: Record<string, unknown>): BusinessDatabaseSchemaRecord {
  return {
    slug: String(row.slug),
    schemaName: String(row.schema_name),
    roleName: String(row.role_name),
    appId: row.app_id ? String(row.app_id) : null,
    botId: row.bot_id ? String(row.bot_id) : null,
    driver: (String(row.driver) === "postgresql"
      ? "postgresql"
      : "local_isolated") as BusinessDatabaseDriver,
    secretKey: String(row.secret_key),
    databaseUrlPreview: String(row.database_url_preview),
    searchPath: String(row.search_path),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToBusinessDbBackup(row: Record<string, unknown>): BusinessDatabaseBackupRecord {
  return {
    id: String(row.id),
    scope: String(row.scope) === "full" ? "full" : "schema",
    schemaName: row.schema_name ? String(row.schema_name) : null,
    slug: row.slug ? String(row.slug) : null,
    driver: (String(row.driver) === "postgresql"
      ? "postgresql"
      : "local_isolated") as BusinessDatabaseDriver,
    filePath: String(row.file_path),
    fileName: String(row.file_name),
    byteSize: Number(row.byte_size ?? 0),
    compressed: Boolean(row.compressed),
    createdAt: String(row.created_at),
    metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
  };
}

export class OsPlatformStore {
  private readonly db: NodeSqlite.DatabaseSync;
  private readonly database: BotvisDatabase;
  private readonly now: () => Date;

  constructor(database: BotvisDatabase, now: () => Date = () => new Date()) {
    this.database = database;
    this.db = database.handle;
    this.now = now;
  }

  saveManagedSystem(input: UpsertManagedSystemInput): StoredManagedSystemRow {
    const existing = input.id
      ? this.getManagedSystem(input.id)
      : this.getManagedSystemBySlug(input.slug);
    const nowIso = this.now().toISOString();
    const systemId = existing?.id ?? input.id ?? id("sys");
    const createdAt = existing?.createdAt ?? nowIso;
    const lanPasscodeHash =
      input.lanPasscodeHash !== undefined
        ? input.lanPasscodeHash
        : (existing?.lanPasscodeHash ?? null);

    this.db
      .prepare(
        `INSERT INTO managed_systems (
          id, bot_id, slug, name, description, stack, root_dir, schema_name,
          database_secret_key, mcp_token_secret_key, build_command, start_command,
          health_path, mcp_path, port, pid, status, reattached, embeddable,
          auto_start, lan_exposed, lan_passcode_hash, mcp_access_policy,
          mcp_allowed_bot_ids, discovered_tools_json, proxy_base_path,
          last_error, last_health_at, started_at, distribution_mode, upstream_version, detached_from_upstream, created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?
        )
        ON CONFLICT(id) DO UPDATE SET
          bot_id = excluded.bot_id,
          slug = excluded.slug,
          name = excluded.name,
          description = excluded.description,
          stack = excluded.stack,
          root_dir = excluded.root_dir,
          schema_name = excluded.schema_name,
          database_secret_key = excluded.database_secret_key,
          mcp_token_secret_key = excluded.mcp_token_secret_key,
          build_command = excluded.build_command,
          start_command = excluded.start_command,
          health_path = excluded.health_path,
          mcp_path = excluded.mcp_path,
          port = excluded.port,
          pid = excluded.pid,
          status = excluded.status,
          reattached = excluded.reattached,
          embeddable = excluded.embeddable,
          auto_start = excluded.auto_start,
          lan_exposed = excluded.lan_exposed,
          lan_passcode_hash = excluded.lan_passcode_hash,
          mcp_access_policy = excluded.mcp_access_policy,
          mcp_allowed_bot_ids = excluded.mcp_allowed_bot_ids,
          discovered_tools_json = excluded.discovered_tools_json,
          proxy_base_path = excluded.proxy_base_path,
          last_error = excluded.last_error,
          last_health_at = excluded.last_health_at,
          started_at = excluded.started_at,
          distribution_mode = excluded.distribution_mode,
          upstream_version = excluded.upstream_version,
          detached_from_upstream = excluded.detached_from_upstream,
          updated_at = excluded.updated_at`,
      )
      .run(
        systemId,
        input.botId,
        input.slug,
        input.name,
        input.description ?? existing?.description ?? null,
        input.stack,
        input.rootDir,
        input.schemaName,
        input.databaseSecretKey !== undefined
          ? input.databaseSecretKey
          : (existing?.databaseSecretKey ?? null),
        input.mcpTokenSecretKey !== undefined
          ? input.mcpTokenSecretKey
          : (existing?.mcpTokenSecretKey ?? null),
        input.buildCommand,
        input.startCommand,
        input.healthPath,
        input.mcpPath,
        input.port !== undefined ? input.port : (existing?.port ?? null),
        input.pid !== undefined ? input.pid : (existing?.pid ?? null),
        input.status ?? existing?.status ?? "stopped",
        (input.reattached ?? existing?.reattached ?? false) ? 1 : 0,
        (input.embeddable ?? existing?.embeddable ?? true) ? 1 : 0,
        (input.autoStart ?? existing?.autoStart ?? false) ? 1 : 0,
        (input.lanExposed ?? existing?.lanExposed ?? false) ? 1 : 0,
        lanPasscodeHash,
        input.mcpAccessPolicy ?? existing?.mcpAccessPolicy ?? "workspace",
        JSON.stringify(input.mcpAllowedBotIds ?? existing?.mcpAllowedBotIds ?? []),
        JSON.stringify(input.discoveredTools ?? existing?.discoveredTools ?? []),
        input.proxyBasePath,
        input.lastError !== undefined ? input.lastError : (existing?.lastError ?? null),
        input.lastHealthAt !== undefined ? input.lastHealthAt : (existing?.lastHealthAt ?? null),
        input.startedAt !== undefined ? input.startedAt : (existing?.startedAt ?? null),
        input.distributionMode ?? existing?.distributionMode ?? "forkable_source",
        input.upstreamVersion !== undefined
          ? input.upstreamVersion
          : (existing?.upstreamVersion ?? null),
        (input.detachedFromUpstream ?? existing?.detachedFromUpstream ?? false) ? 1 : 0,
        createdAt,
        nowIso,
      );

    return this.getManagedSystem(systemId)!;
  }

  getManagedSystem(systemId: string): StoredManagedSystemRow | null {
    const row = this.db.prepare("SELECT * FROM managed_systems WHERE id = ?").get(systemId) as
      | Record<string, unknown>
      | undefined;
    return row ? rowToManagedSystem(row) : null;
  }

  getManagedSystemBySlug(slug: string): StoredManagedSystemRow | null {
    const row = this.db.prepare("SELECT * FROM managed_systems WHERE slug = ?").get(slug) as
      | Record<string, unknown>
      | undefined;
    return row ? rowToManagedSystem(row) : null;
  }

  listManagedSystems(filter?: { botId?: string | undefined }): StoredManagedSystemRow[] {
    const rows = (
      filter?.botId
        ? this.db
            .prepare("SELECT * FROM managed_systems WHERE bot_id = ? ORDER BY created_at DESC")
            .all(filter.botId)
        : this.db.prepare("SELECT * FROM managed_systems ORDER BY created_at DESC").all()
    ) as Array<Record<string, unknown>>;
    return rows.map(rowToManagedSystem);
  }

  deleteManagedSystem(systemId: string): boolean {
    const result = this.db.prepare("DELETE FROM managed_systems WHERE id = ?").run(systemId);
    return Number(result.changes ?? 0) > 0;
  }

  saveBusinessDbSchema(input: {
    slug: string;
    schemaName: string;
    roleName: string;
    appId?: string | null | undefined;
    botId?: string | null | undefined;
    driver: BusinessDatabaseDriver;
    secretKey: string;
    databaseUrlPreview: string;
    searchPath: string;
  }): BusinessDatabaseSchemaRecord {
    const existing = this.getBusinessDbSchema(input.slug);
    const nowIso = this.now().toISOString();
    const createdAt = existing?.createdAt ?? nowIso;
    this.db
      .prepare(
        `INSERT INTO business_db_schemas (
          slug, schema_name, role_name, app_id, bot_id, driver,
          secret_key, database_url_preview, search_path, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(slug) DO UPDATE SET
          schema_name = excluded.schema_name,
          role_name = excluded.role_name,
          app_id = excluded.app_id,
          bot_id = excluded.bot_id,
          driver = excluded.driver,
          secret_key = excluded.secret_key,
          database_url_preview = excluded.database_url_preview,
          search_path = excluded.search_path,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.slug,
        input.schemaName,
        input.roleName,
        input.appId ?? existing?.appId ?? null,
        input.botId ?? existing?.botId ?? null,
        input.driver,
        input.secretKey,
        input.databaseUrlPreview,
        input.searchPath,
        createdAt,
        nowIso,
      );
    return this.getBusinessDbSchema(input.slug)!;
  }

  getBusinessDbSchema(slug: string): BusinessDatabaseSchemaRecord | null {
    const row = this.db.prepare("SELECT * FROM business_db_schemas WHERE slug = ?").get(slug) as
      | Record<string, unknown>
      | undefined;
    return row ? rowToBusinessDbSchema(row) : null;
  }

  listBusinessDbSchemas(): BusinessDatabaseSchemaRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM business_db_schemas ORDER BY created_at DESC")
      .all() as Array<Record<string, unknown>>;
    return rows.map(rowToBusinessDbSchema);
  }

  deleteBusinessDbSchema(slug: string): boolean {
    const res = this.db.prepare("DELETE FROM business_db_schemas WHERE slug = ?").run(slug);
    return Number(res.changes ?? 0) > 0;
  }

  saveBusinessDbBackup(input: {
    id?: string | undefined;
    scope: "schema" | "full";
    schemaName?: string | null | undefined;
    slug?: string | null | undefined;
    driver: BusinessDatabaseDriver;
    filePath: string;
    fileName: string;
    byteSize: number;
    compressed: boolean;
    metadata?: Record<string, unknown> | undefined;
  }): BusinessDatabaseBackupRecord {
    const backupId = input.id ?? id("bdb");
    const createdAt = this.now().toISOString();
    this.db
      .prepare(
        `INSERT INTO business_db_backups (
          id, scope, schema_name, slug, driver, file_path, file_name,
          byte_size, compressed, metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        backupId,
        input.scope,
        input.schemaName ?? null,
        input.slug ?? null,
        input.driver,
        input.filePath,
        input.fileName,
        input.byteSize,
        input.compressed ? 1 : 0,
        JSON.stringify(input.metadata ?? {}),
        createdAt,
      );
    return this.getBusinessDbBackup(backupId)!;
  }

  getBusinessDbBackup(backupId: string): BusinessDatabaseBackupRecord | null {
    const row = this.db.prepare("SELECT * FROM business_db_backups WHERE id = ?").get(backupId) as
      | Record<string, unknown>
      | undefined;
    return row ? rowToBusinessDbBackup(row) : null;
  }

  listBusinessDbBackups(filter?: {
    slug?: string | undefined;
    scope?: "schema" | "full" | undefined;
    limit?: number | undefined;
  }): BusinessDatabaseBackupRecord[] {
    const clauses: string[] = [];
    const params: NodeSqlite.SQLInputValue[] = [];
    if (filter?.slug) {
      clauses.push("slug = ?");
      params.push(filter.slug);
    }
    if (filter?.scope) {
      clauses.push("scope = ?");
      params.push(filter.scope);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(500, filter?.limit ?? 100));
    params.push(limit);
    const rows = this.db
      .prepare(`SELECT * FROM business_db_backups ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map(rowToBusinessDbBackup);
  }

  deleteBusinessDbBackup(backupId: string): boolean {
    const res = this.db.prepare("DELETE FROM business_db_backups WHERE id = ?").run(backupId);
    return Number(res.changes ?? 0) > 0;
  }

  appendRunStreamEvent(input: {
    runId: string;
    kind: string;
    status?: string | undefined;
    message?: string | undefined;
    payload?: Record<string, unknown> | undefined;
  }): RunStreamEvent {
    return this.database.transaction(() => {
      const row = this.db
        .prepare(
          "SELECT COALESCE(MAX(event_seq), 0) AS max_seq FROM run_stream_events WHERE run_id = ?",
        )
        .get(input.runId) as { max_seq?: number } | undefined;
      const eventSeq = Number(row?.max_seq ?? 0) + 1;
      const occurredAt = this.now().toISOString();
      const payload = input.payload ?? {};
      this.db
        .prepare(
          `INSERT INTO run_stream_events (run_id, event_seq, kind, status, message, payload_json, occurred_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.runId,
          eventSeq,
          input.kind,
          input.status ?? null,
          input.message ?? null,
          JSON.stringify(payload),
          occurredAt,
        );
      return {
        runId: input.runId,
        eventSeq,
        kind: input.kind,
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.message !== undefined ? { message: input.message } : {}),
        payload,
        occurredAt,
      };
    });
  }

  listRunStreamEvents(runId: string, afterSeq = 0, limit = 500): RunStreamEvent[] {
    const safeLimit = Math.max(1, Math.min(2000, limit));
    const rows = this.db
      .prepare(
        `SELECT * FROM run_stream_events
         WHERE run_id = ? AND event_seq > ?
         ORDER BY event_seq ASC
         LIMIT ?`,
      )
      .all(runId, Math.max(0, Math.floor(afterSeq)), safeLimit) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      runId: String(row.run_id),
      eventSeq: Number(row.event_seq),
      kind: String(row.kind),
      ...(row.status ? { status: String(row.status) } : {}),
      ...(row.message ? { message: String(row.message) } : {}),
      payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
      occurredAt: String(row.occurred_at),
    }));
  }

  getLatestRunStreamSeq(runId: string): number {
    const row = this.db
      .prepare(
        "SELECT COALESCE(MAX(event_seq), 0) AS max_seq FROM run_stream_events WHERE run_id = ?",
      )
      .get(runId) as { max_seq?: number } | undefined;
    return Number(row?.max_seq ?? 0);
  }

  saveUpgradeSession(
    input: Omit<ManagedSystemUpgradeSession, "id" | "createdAt" | "updatedAt"> & {
      id?: string | undefined;
      createdAt?: string | undefined;
    },
  ): ManagedSystemUpgradeSession {
    const existing = input.id ? this.getUpgradeSession(input.id) : null;
    const sessionId = existing?.id ?? input.id ?? id("upg");
    const nowIso = this.now().toISOString();
    const createdAt = existing?.createdAt ?? input.createdAt ?? nowIso;

    this.db
      .prepare(
        `INSERT INTO managed_system_upgrade_sessions (
          id, system_id, slug, distribution_mode, from_version, target_version, status,
          pre_upgrade_backup_id, ddl_audit_json, conflicts_json, gates_json,
          decision_options_json, shadow_staging_dir, release_id, error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          pre_upgrade_backup_id = excluded.pre_upgrade_backup_id,
          ddl_audit_json = excluded.ddl_audit_json,
          conflicts_json = excluded.conflicts_json,
          gates_json = excluded.gates_json,
          decision_options_json = excluded.decision_options_json,
          shadow_staging_dir = excluded.shadow_staging_dir,
          release_id = excluded.release_id,
          error = excluded.error,
          updated_at = excluded.updated_at`,
      )
      .run(
        sessionId,
        input.systemId,
        input.slug,
        input.distributionMode,
        input.fromVersion ?? null,
        input.targetVersion,
        input.status,
        input.preUpgradeBackupId ?? null,
        JSON.stringify(input.ddlAudit),
        JSON.stringify(input.conflicts),
        JSON.stringify(input.gates),
        JSON.stringify(input.decisionOptions),
        input.shadowStagingDir ?? null,
        input.releaseId ?? null,
        input.error ?? null,
        createdAt,
        nowIso,
      );
    return this.getUpgradeSession(sessionId)!;
  }

  getUpgradeSession(sessionId: string): ManagedSystemUpgradeSession | null {
    const row = this.db
      .prepare("SELECT * FROM managed_system_upgrade_sessions WHERE id = ?")
      .get(sessionId) as Record<string, unknown> | undefined;
    return row ? rowToUpgradeSession(row) : null;
  }

  listUpgradeSessions(systemId: string, limit = 20): ManagedSystemUpgradeSession[] {
    const safeLimit = Math.max(1, Math.min(200, limit));
    const rows = this.db
      .prepare(
        "SELECT * FROM managed_system_upgrade_sessions WHERE system_id = ? ORDER BY created_at DESC LIMIT ?",
      )
      .all(systemId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map(rowToUpgradeSession);
  }
}
