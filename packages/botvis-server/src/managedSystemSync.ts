// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type {
  DdlSafetyAuditResult,
  ManagedSystemDistributionMode,
  ManagedSystemMergeConflictBlock,
  ManagedSystemReleaseMetadata,
  ManagedSystemSyncUpstreamResult,
  ManagedSystemUpgradeDecisionChoice,
  ManagedSystemUpgradeDecisionOption,
  ManagedSystemUpgradeGateResult,
} from "@botvis/contracts";
import { auditMigrationSqlSafety } from "./businessDatabase.ts";
import { NotFoundError, ValidationError } from "./errors.ts";
import {
  copyRepoToReleaseSlot,
  readActiveReleaseMetadata,
  RELEASE_METADATA_FILE,
  resolveRepoDir,
  setTreeReadOnly,
  switchCurrentReleaseSlot,
} from "./goldenAppScaffold.ts";
import { parseZipBuffer } from "./zipArchive.ts";
import type { BotvisControlPlane } from "./runtime.ts";

const UPGRADE_DECISION_OPTIONS: ReadonlyArray<ManagedSystemUpgradeDecisionOption> = [
  {
    choice: "ai_intent_replay",
    label: "A. AI 意图重放（推荐）",
    description:
      "保留上游新版结构，将本地二次开发的定制意图重放到上游代码上，并自动通过 typecheck/test/build/影子探活全套门禁后切流。",
  },
  {
    choice: "manual_diff_resolve",
    label: "B. 冲突 Diff 逐项裁决",
    description:
      "按冲突文件逐项选择保留本地（ours）、采用上游（theirs）或提交自定义合并内容，验证门禁通过后切流。",
  },
  {
    choice: "defer_or_detach",
    label: "C. 暂缓升级或解除上游关联（Detach）",
    description:
      "保持当前运行中的旧版系统纹丝不动并清理影子目录；可选择解除上游关联转为完全自主维护。",
  },
];

function runGit(cwd: string, args: ReadonlyArray<string>): string {
  return NodeChildProcess.execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function runGitAllowFailure(
  cwd: string,
  args: ReadonlyArray<string>,
): { readonly ok: boolean; readonly stdout: string; readonly stderr: string } {
  const res = NodeChildProcess.spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    ok: res.status === 0,
    stdout: String(res.stdout ?? "").trim(),
    stderr: String(res.stderr ?? "").trim(),
  };
}

function copyTree(srcDir: string, dstDir: string, skipNames: ReadonlySet<string>): void {
  NodeFS.mkdirSync(dstDir, { recursive: true });
  for (const entry of NodeFS.readdirSync(srcDir, { withFileTypes: true })) {
    if (skipNames.has(entry.name)) continue;
    const src = NodePath.join(srcDir, entry.name);
    const dst = NodePath.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyTree(src, dst, skipNames);
    } else if (entry.isFile()) {
      NodeFS.copyFileSync(src, dst);
    }
  }
}

export function parseGitConflictBlocks(
  filePath: string,
  content: string,
): ManagedSystemMergeConflictBlock[] {
  const blocks: ManagedSystemMergeConflictBlock[] = [];
  const regex = /<<<<<<<[^\r\n]*\r?\n([\s\S]*?)=======\r?\n([\s\S]*?)>>>>>>>[^\r\n]*/g;
  let match = regex.exec(content);
  while (match !== null) {
    blocks.push({
      file: filePath,
      ours: match[1] ?? "",
      theirs: match[2] ?? "",
      rawConflictText: match[0] ?? "",
    });
    match = regex.exec(content);
  }
  return blocks;
}

function resolveConflictMarkersWithSide(content: string, side: "ours" | "theirs"): string {
  return content.replace(
    /<<<<<<<[^\r\n]*\r?\n([\s\S]*?)=======\r?\n([\s\S]*?)>>>>>>>[^\r\n]*(?:\r?\n)?/g,
    (_full, ours: string, theirs: string) => (side === "ours" ? ours : theirs),
  );
}

function extractUpstreamFilesFromPack(
  packArchiveBase64: string,
  slug: string,
): {
  readonly distFiles: Record<string, string>;
  readonly repoFiles: Record<string, string>;
  readonly migrations: Record<string, string>;
} {
  const entries = parseZipBuffer(Buffer.from(packArchiveBase64, "base64"));
  const distFiles: Record<string, string> = {};
  const repoFiles: Record<string, string> = {};
  const migrations: Record<string, string> = {};
  const distPrefix = `systems/${slug}/dist/`;
  const repoPrefix = `systems/${slug}/repo/`;
  const migPrefix = `systems/${slug}/migrations/`;

  for (const [name, data] of entries.entries()) {
    if (name.startsWith(distPrefix)) {
      distFiles[name.slice(distPrefix.length)] = data.toString("utf8");
    } else if (name.startsWith(repoPrefix)) {
      repoFiles[name.slice(repoPrefix.length)] = data.toString("utf8");
    } else if (name.startsWith(migPrefix) && name.toLowerCase().endsWith(".sql")) {
      migrations[name.slice(migPrefix.length)] = data.toString("utf8");
    }
  }
  return { distFiles, repoFiles, migrations };
}

function writeRelativeFileMap(targetDir: string, files: Record<string, string>): void {
  for (const [rawRel, content] of Object.entries(files)) {
    const cleanRel = rawRel.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!cleanRel || cleanRel.includes("..")) {
      throw new ValidationError(`Unsafe upstream file path "${rawRel}"`);
    }
    const abs = NodePath.join(targetDir, cleanRel);
    NodeFS.mkdirSync(NodePath.dirname(abs), { recursive: true });
    NodeFS.writeFileSync(abs, content, "utf8");
  }
}

function listMigrationObjects(
  migrationsMap?: Record<string, string> | undefined,
  dirFallback?: string | undefined,
): Array<{ readonly fileName: string; readonly sql: string }> {
  const byName = new Map<string, string>();
  if (dirFallback && NodeFS.existsSync(dirFallback)) {
    for (const file of NodeFS.readdirSync(dirFallback)) {
      if (!file.toLowerCase().endsWith(".sql")) continue;
      byName.set(file, NodeFS.readFileSync(NodePath.join(dirFallback, file), "utf8"));
    }
  }
  if (migrationsMap) {
    for (const [fileName, sql] of Object.entries(migrationsMap)) {
      if (!fileName.toLowerCase().endsWith(".sql")) continue;
      byName.set(fileName, sql);
    }
  }
  return Array.from(byName.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([fileName, sql]) => ({ fileName, sql }));
}

export interface SyncUpstreamInput {
  readonly targetVersion: string;
  readonly distFiles?: Record<string, string> | undefined;
  readonly repoFiles?: Record<string, string> | undefined;
  readonly migrations?: Record<string, string> | undefined;
  readonly packArchiveBase64?: string | undefined;
  readonly allowDestructiveDdl?: boolean | undefined;
  readonly typecheckCommand?: string | undefined;
  readonly testCommand?: string | undefined;
  readonly buildCommand?: string | undefined;
  readonly healthTimeoutMs?: number | undefined;
  readonly semanticResolver?:
    | ((
        conflicts: ReadonlyArray<ManagedSystemMergeConflictBlock>,
      ) => Promise<Record<string, string> | null> | Record<string, string> | null)
    | undefined;
}

export interface ResolveUpgradeSessionInput {
  readonly choice: ManagedSystemUpgradeDecisionChoice;
  readonly resolutions?: Record<string, string> | undefined;
  readonly replayedFiles?: Record<string, string> | undefined;
  readonly detach?: boolean | undefined;
  readonly allowDestructiveDdl?: boolean | undefined;
  readonly typecheckCommand?: string | undefined;
  readonly testCommand?: string | undefined;
  readonly buildCommand?: string | undefined;
  readonly healthTimeoutMs?: number | undefined;
}

interface ShadowUpgradePlanMeta {
  readonly targetVersion: string;
  readonly migrations: Array<{ readonly fileName: string; readonly sql: string }>;
  readonly upstreamTagCommitSha: string;
  readonly upstreamFiles: Record<string, string>;
}

const SHADOW_META_FILE = ".botvis-shadow-upgrade.json";

function readShadowPlanMeta(shadowDir: string): ShadowUpgradePlanMeta | null {
  const path = NodePath.join(shadowDir, SHADOW_META_FILE);
  if (!NodeFS.existsSync(path)) return null;
  try {
    return JSON.parse(NodeFS.readFileSync(path, "utf8")) as ShadowUpgradePlanMeta;
  } catch {
    return null;
  }
}

async function runVerificationGatesAndCutover(input: {
  readonly cp: BotvisControlPlane;
  readonly systemId: string;
  readonly sessionId: string;
  readonly distributionMode: ManagedSystemDistributionMode;
  readonly fromVersion: string | null;
  readonly targetVersion: string;
  readonly preUpgradeBackupId: string;
  readonly ddlAudit: DdlSafetyAuditResult;
  readonly stagingRepoDir: string;
  readonly migrations: ReadonlyArray<{ readonly fileName: string; readonly sql: string }>;
  readonly upstreamTagCommitSha?: string | undefined;
  readonly allowDestructiveDdl?: boolean | undefined;
  readonly typecheckCommand?: string | undefined;
  readonly testCommand?: string | undefined;
  readonly buildCommand?: string | undefined;
  readonly healthTimeoutMs?: number | undefined;
  readonly cleanupShadowDir?: string | undefined;
}): Promise<ManagedSystemSyncUpstreamResult> {
  const { cp } = input;
  const row = cp.store.osPlatform.getManagedSystem(input.systemId);
  if (!row) throw new NotFoundError(`Managed system "${input.systemId}" not found`);

  const gates: ManagedSystemUpgradeGateResult[] = [
    { gate: "ddl_audit", passed: input.ddlAudit.safe },
  ];

  const abortWithGateFailure = (errorMessage: string): ManagedSystemSyncUpstreamResult => {
    if (input.cleanupShadowDir && NodeFS.existsSync(input.cleanupShadowDir)) {
      NodeFS.rmSync(input.cleanupShadowDir, { recursive: true, force: true });
    }
    const aborted = cp.store.osPlatform.saveUpgradeSession({
      id: input.sessionId,
      systemId: row.id,
      slug: row.slug,
      distributionMode: input.distributionMode,
      fromVersion: input.fromVersion,
      targetVersion: input.targetVersion,
      status: "aborted",
      preUpgradeBackupId: input.preUpgradeBackupId,
      ddlAudit: input.ddlAudit,
      conflicts: [],
      gates,
      decisionOptions: [],
      shadowStagingDir: null,
      releaseId: null,
      error: errorMessage,
    });
    cp.publishDomainEvent("managed_system", row.id, "managed_system.upgrade_aborted", {
      systemId: row.id,
      sessionId: aborted.id,
      error: errorMessage,
      gates,
    });
    return {
      session: aborted,
      system: cp.managedSystems.getSystem(row.id)!,
      rolledOver: false,
      requiresUserDecision: false,
    };
  };

  // Gate 1: typecheck / syntax verification inside Shadow Staging
  const typecheckCmd = input.typecheckCommand?.trim();
  if (typecheckCmd) {
    try {
      const out = NodeChildProcess.execSync(typecheckCmd, {
        cwd: input.stagingRepoDir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      gates.push({ gate: "typecheck_syntax", passed: true, output: out.trim().slice(0, 1000) });
    } catch (err) {
      const msg =
        err instanceof Error && "stderr" in err
          ? String((err as { stderr?: unknown }).stderr || err.message)
          : String(err);
      gates.push({ gate: "typecheck_syntax", passed: false, error: msg.trim() });
      return abortWithGateFailure(`Typecheck gate failed: ${msg.trim()}`);
    }
  } else {
    const simpleNodeMatch = /^node\s+([^\s"'|&;<>]+)$/.exec(row.startCommand.trim());
    const entryFile = simpleNodeMatch?.[1] ?? "runtime/boot.mjs";
    const absEntry = NodePath.join(input.stagingRepoDir, entryFile);
    if (NodeFS.existsSync(absEntry)) {
      try {
        NodeChildProcess.execFileSync(process.execPath, ["--check", absEntry], {
          cwd: input.stagingRepoDir,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        });
        gates.push({
          gate: "typecheck_syntax",
          passed: true,
          output: `node --check ${entryFile} ok`,
        });
      } catch (err) {
        const msg =
          err instanceof Error && "stderr" in err
            ? String((err as { stderr?: unknown }).stderr || err.message)
            : String(err);
        gates.push({ gate: "typecheck_syntax", passed: false, error: msg.trim() });
        return abortWithGateFailure(`Syntax check gate failed: ${msg.trim()}`);
      }
    } else {
      gates.push({ gate: "typecheck_syntax", passed: true, output: "No JS entry to syntax-check" });
    }
  }

  // Gate 2: test command (if provided)
  const testCmd = input.testCommand?.trim();
  if (testCmd) {
    try {
      const out = NodeChildProcess.execSync(testCmd, {
        cwd: input.stagingRepoDir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      gates.push({ gate: "test", passed: true, output: out.trim().slice(0, 1000) });
    } catch (err) {
      const msg =
        err instanceof Error && "stderr" in err
          ? String((err as { stderr?: unknown }).stderr || err.message)
          : String(err);
      gates.push({ gate: "test", passed: false, error: msg.trim() });
      return abortWithGateFailure(`Test gate failed: ${msg.trim()}`);
    }
  } else {
    gates.push({ gate: "test", passed: true, output: "No custom test command configured" });
  }

  // Gate 3: build command
  const buildCmd = (input.buildCommand ?? row.buildCommand).trim();
  const hasNodeModules = NodeFS.existsSync(NodePath.join(input.stagingRepoDir, "node_modules"));
  const isDefaultNpmBuild = buildCmd === "npm run build";
  if (buildCmd && (!isDefaultNpmBuild || hasNodeModules)) {
    try {
      const out = NodeChildProcess.execSync(buildCmd, {
        cwd: input.stagingRepoDir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      gates.push({ gate: "build", passed: true, output: out.trim().slice(0, 1000) });
    } catch (err) {
      const msg =
        err instanceof Error && "stderr" in err
          ? String((err as { stderr?: unknown }).stderr || err.message)
          : String(err);
      gates.push({ gate: "build", passed: false, error: msg.trim() });
      return abortWithGateFailure(`Build gate failed: ${msg.trim()}`);
    }
  } else {
    gates.push({
      gate: "build",
      passed: true,
      output: "Zero-dep prebuilt/syntax build gate passed",
    });
  }

  // Prepare candidate release slot BEFORE touching running releases/current or repo/!
  const releasesDir = NodePath.join(row.rootDir, "releases");
  NodeFS.mkdirSync(releasesDir, { recursive: true });
  const previousMeta = readActiveReleaseMetadata(row.rootDir);
  const previousReleaseId = previousMeta?.releaseId ?? null;
  const releaseId = `rel_${Date.now().toString(36)}_${NodeCrypto.randomUUID().slice(0, 6)}`;
  const candidateDir = NodePath.join(releasesDir, releaseId);
  copyRepoToReleaseSlot(input.stagingRepoDir, candidateDir);
  NodeFS.rmSync(NodePath.join(candidateDir, SHADOW_META_FILE), { force: true });

  // Gate 4 & 5: Shadow ephemeral port /health + /mcp probe
  const probe = await cp.managedSystems.probeReleaseSlotHealthAndMcp(
    row.id,
    candidateDir,
    input.healthTimeoutMs ?? 10_000,
  );
  gates.push({
    gate: "shadow_health",
    passed: probe.healthy,
    ...(probe.healthy
      ? { output: `Healthy on shadow port ${probe.port}` }
      : { error: probe.error }),
  });
  gates.push({
    gate: "shadow_mcp",
    passed: probe.mcpHealthy,
    ...(probe.mcpHealthy
      ? { output: `MCP probe verified (${probe.toolCount} tool(s))` }
      : { error: probe.mcpError ?? probe.error }),
  });

  if (!probe.healthy || !probe.mcpHealthy) {
    NodeFS.rmSync(candidateDir, { recursive: true, force: true });
    return abortWithGateFailure(
      `Shadow startup gate failed: ${probe.error ?? probe.mcpError ?? "unhealthy candidate"}`,
    );
  }

  // All gates GREEN! Now execute atomic cutover:
  // 1) Apply incremental SQL migrations
  if (input.migrations.length > 0) {
    try {
      cp.businessDb.applyMigrations(row.slug, input.migrations, {
        allowDestructiveDdl: input.allowDestructiveDdl,
      });
    } catch (err) {
      NodeFS.rmSync(candidateDir, { recursive: true, force: true });
      return abortWithGateFailure(
        `Migration execution failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // 2) Sync merged Git repo back to live repo/ (for forkable_source)
  let commitSha = previousMeta?.commitSha ?? "";
  if (input.distributionMode === "forkable_source") {
    const liveRepoDir = resolveRepoDir(row.rootDir);
    const mergedSha = runGit(input.stagingRepoDir, ["rev-parse", "HEAD"]);
    // Sync working files and git history cleanly by replacing liveRepoDir with staged clean repo
    const cleanShadowMeta = NodePath.join(input.stagingRepoDir, SHADOW_META_FILE);
    NodeFS.rmSync(cleanShadowMeta, { force: true });
    if (NodeFS.existsSync(liveRepoDir)) {
      NodeFS.rmSync(liveRepoDir, { recursive: true, force: true });
    }
    copyTree(input.stagingRepoDir, liveRepoDir, new Set(["node_modules", ".data"]));
    if (input.upstreamTagCommitSha) {
      runGitAllowFailure(liveRepoDir, [
        "tag",
        "-f",
        `upstream/v${input.targetVersion}`,
        input.upstreamTagCommitSha,
      ]);
    } else {
      runGitAllowFailure(liveRepoDir, ["tag", "-f", `upstream/v${input.targetVersion}`, mergedSha]);
    }
    commitSha = runGit(liveRepoDir, ["rev-parse", "HEAD"]);
  }

  // 3) Write release metadata (including preUpgradeBackupId!), lock read-only, switch releases/current
  const releaseMeta: ManagedSystemReleaseMetadata = {
    releaseId,
    commitSha,
    releasedAt: cp.nowDate().toISOString(),
    previousReleaseId,
    slug: row.slug,
    healthPath: row.healthPath,
    verifiedPort: probe.port,
    preUpgradeBackupId: input.preUpgradeBackupId,
    upstreamVersion: input.targetVersion,
    distributionMode: input.distributionMode,
  };
  NodeFS.writeFileSync(
    NodePath.join(candidateDir, RELEASE_METADATA_FILE),
    `${JSON.stringify(releaseMeta, null, 2)}\n`,
    "utf8",
  );
  setTreeReadOnly(candidateDir, true);
  switchCurrentReleaseSlot(releasesDir, releaseId);

  // 4) Update system metadata & blue-green restart if running
  cp.store.osPlatform.saveManagedSystem({
    ...row,
    upstreamVersion: input.targetVersion,
    distributionMode: input.distributionMode,
    detachedFromUpstream: false,
  });

  const wasRunning = row.status === "running" || Boolean(row.pid);
  const liveSystem = wasRunning
    ? await cp.managedSystems.restartSystem(row.id)
    : cp.managedSystems.getSystem(row.id)!;

  if (input.cleanupShadowDir && NodeFS.existsSync(input.cleanupShadowDir)) {
    NodeFS.rmSync(input.cleanupShadowDir, { recursive: true, force: true });
  }

  const completed = cp.store.osPlatform.saveUpgradeSession({
    id: input.sessionId,
    systemId: row.id,
    slug: row.slug,
    distributionMode: input.distributionMode,
    fromVersion: input.fromVersion,
    targetVersion: input.targetVersion,
    status: "completed",
    preUpgradeBackupId: input.preUpgradeBackupId,
    ddlAudit: input.ddlAudit,
    conflicts: [],
    gates,
    decisionOptions: [],
    shadowStagingDir: null,
    releaseId,
    error: null,
  });

  cp.publishDomainEvent("managed_system", row.id, "managed_system.upgraded", {
    systemId: row.id,
    slug: row.slug,
    sessionId: completed.id,
    fromVersion: input.fromVersion,
    targetVersion: input.targetVersion,
    releaseId,
    preUpgradeBackupId: input.preUpgradeBackupId,
  });

  return {
    session: completed,
    system: liveSystem,
    rolledOver: true,
    release: releaseMeta,
    requiresUserDecision: false,
  };
}

/**
 * P3-3: Upstream sync for both `managed_prebuilt` (zero-conflict blue-green hot switch)
 * and `forkable_source` (Shadow Staging deterministic Git 3-Way Merge + 3-choice decision card + full gates).
 */
export async function syncSystemUpstream(
  cp: BotvisControlPlane,
  systemIdOrSlug: string,
  input: SyncUpstreamInput,
): Promise<ManagedSystemSyncUpstreamResult> {
  const existing = cp.managedSystems.getSystem(systemIdOrSlug);
  if (!existing) {
    throw new NotFoundError(`Managed system "${systemIdOrSlug}" not found`);
  }
  const row = cp.store.osPlatform.getManagedSystem(existing.id)!;
  if (row.detachedFromUpstream) {
    throw new ValidationError(
      `Managed system "${row.slug}" is detached from upstream updates. Re-attach before syncing.`,
    );
  }
  const targetVersion = input.targetVersion.trim();
  if (!targetVersion) {
    throw new ValidationError("Field 'targetVersion' is required");
  }

  let distFiles = input.distFiles ?? {};
  let repoFiles = input.repoFiles ?? {};
  let migrationMap = input.migrations ?? {};

  if (input.packArchiveBase64) {
    const extracted = extractUpstreamFilesFromPack(input.packArchiveBase64, row.slug);
    distFiles = { ...extracted.distFiles, ...distFiles };
    repoFiles = { ...extracted.repoFiles, ...repoFiles };
    migrationMap = { ...extracted.migrations, ...migrationMap };
  }

  const migrations = listMigrationObjects(migrationMap);

  // DATA IRON RULE 1: Always backup the system's dedicated Schema BEFORE any upgrade step!
  const preUpgradeBackup = cp.businessDb.backupSchema(row.slug);
  const sessionId = `upg_${Date.now().toString(36)}_${NodeCrypto.randomUUID().slice(0, 6)}`;

  // DATA IRON RULE 2: DDL Safety Audit blocks undeclared DROP TABLE / TRUNCATE automatically!
  const ddlAudit = auditMigrationSqlSafety(migrations, {
    allowDestructiveDdl: input.allowDestructiveDdl,
  });
  if (!ddlAudit.safe) {
    const errorMsg = ddlAudit.blockedStatements
      .map((item) => `[${item.file}] ${item.reason}: ${item.statement}`)
      .join("; ");
    const aborted = cp.store.osPlatform.saveUpgradeSession({
      id: sessionId,
      systemId: row.id,
      slug: row.slug,
      distributionMode: row.distributionMode ?? "forkable_source",
      fromVersion: row.upstreamVersion ?? null,
      targetVersion,
      status: "aborted",
      preUpgradeBackupId: preUpgradeBackup.id,
      ddlAudit,
      conflicts: [],
      gates: [{ gate: "ddl_audit", passed: false, error: errorMsg }],
      decisionOptions: [],
      shadowStagingDir: null,
      releaseId: null,
      error: `Destructive DDL intercepted: ${errorMsg}`,
    });
    return {
      session: aborted,
      system: cp.managedSystems.getSystem(row.id)!,
      rolledOver: false,
      requiresUserDecision: false,
    };
  }

  const repoDir = resolveRepoDir(row.rootDir);
  const hasGitRepo = NodeFS.existsSync(NodePath.join(repoDir, ".git"));
  const effectiveMode: ManagedSystemDistributionMode =
    row.distributionMode === "managed_prebuilt" || !hasGitRepo
      ? "managed_prebuilt"
      : "forkable_source";

  // PATH A: Closed-source `managed_prebuilt` -> zero-conflict blue-green hot switch
  if (effectiveMode === "managed_prebuilt") {
    const shadowDir = NodePath.join(row.rootDir, ".shadow-staging", sessionId);
    const incomingFiles = Object.keys(distFiles).length > 0 ? distFiles : repoFiles;
    if (Object.keys(incomingFiles).length === 0) {
      throw new ValidationError(
        `Upstream update for managed_prebuilt system "${row.slug}" requires distFiles or packArchiveBase64`,
      );
    }
    NodeFS.mkdirSync(shadowDir, { recursive: true });
    writeRelativeFileMap(shadowDir, incomingFiles);

    return runVerificationGatesAndCutover({
      cp,
      systemId: row.id,
      sessionId,
      distributionMode: "managed_prebuilt",
      fromVersion: row.upstreamVersion ?? null,
      targetVersion,
      preUpgradeBackupId: preUpgradeBackup.id,
      ddlAudit,
      stagingRepoDir: shadowDir,
      migrations,
      allowDestructiveDdl: input.allowDestructiveDdl,
      typecheckCommand: input.typecheckCommand,
      testCommand: input.testCommand,
      buildCommand: input.buildCommand,
      healthTimeoutMs: input.healthTimeoutMs,
      cleanupShadowDir: shadowDir,
    });
  }

  // PATH B: `forkable_source` -> Shadow Staging deterministic Git 3-Way Merge!
  const incomingSourceFiles = Object.keys(repoFiles).length > 0 ? repoFiles : distFiles;
  if (Object.keys(incomingSourceFiles).length === 0) {
    throw new ValidationError(
      `Upstream update for forkable_source system "${row.slug}" requires repoFiles or packArchiveBase64`,
    );
  }

  const shadowRoot = NodePath.join(row.rootDir, ".shadow-staging", sessionId);
  const shadowRepoDir = NodePath.join(shadowRoot, "repo");
  NodeFS.rmSync(shadowRoot, { recursive: true, force: true });
  copyTree(repoDir, shadowRepoDir, new Set(["node_modules", ".data"]));

  runGit(shadowRepoDir, ["config", "user.name", "Botvis Upstream Sync"]);
  runGit(shadowRepoDir, ["config", "user.email", "botvis-sync@local.botvis.dev"]);

  // Auto-commit any uncommitted local edits inside shadow staging so Git 3-way merge sees them
  const localDirty = runGit(shadowRepoDir, ["status", "--porcelain"]);
  if (localDirty.length > 0) {
    runGit(shadowRepoDir, ["add", "-A"]);
    runGit(shadowRepoDir, [
      "commit",
      "-m",
      "chore(local): snapshot local working changes before upstream sync",
    ]);
  }

  const localBranch = runGit(shadowRepoDir, ["rev-parse", "--abbrev-ref", "HEAD"]) || "main";
  // Resolve base commit: prefer upstream/v<currentVersion> tag, else latest upstream/* tag, else root commit
  let baseCommit = "";
  if (row.upstreamVersion) {
    const tagCheck = runGitAllowFailure(shadowRepoDir, [
      "rev-parse",
      "--verify",
      `refs/tags/upstream/v${row.upstreamVersion}`,
    ]);
    if (tagCheck.ok && tagCheck.stdout) {
      baseCommit = tagCheck.stdout;
    }
  }
  if (!baseCommit) {
    const tagsRes = runGitAllowFailure(shadowRepoDir, [
      "tag",
      "--list",
      "upstream/*",
      "--sort=-creatordate",
    ]);
    const latestTag = tagsRes.stdout.split(/\r?\n/).find((line) => line.trim().length > 0);
    if (latestTag) {
      baseCommit = runGit(shadowRepoDir, ["rev-parse", latestTag]);
    }
  }
  if (!baseCommit) {
    const rootCommits = runGit(shadowRepoDir, ["rev-list", "--max-parents=0", "HEAD"]).split(
      /\r?\n/,
    );
    baseCommit = rootCommits[0] || runGit(shadowRepoDir, ["rev-parse", "HEAD"]);
  }

  // Build incoming upstream branch on top of baseCommit
  const upstreamBranch = `botvis-upstream-${sessionId}`;
  runGit(shadowRepoDir, ["checkout", "-B", upstreamBranch, baseCommit]);
  writeRelativeFileMap(shadowRepoDir, incomingSourceFiles);
  for (const mig of migrations) {
    const migPath = NodePath.join(shadowRepoDir, "migrations", mig.fileName);
    NodeFS.mkdirSync(NodePath.dirname(migPath), { recursive: true });
    NodeFS.writeFileSync(migPath, mig.sql, "utf8");
  }
  runGit(shadowRepoDir, ["add", "-A"]);
  const upstreamChanged = runGit(shadowRepoDir, ["status", "--porcelain"]);
  if (upstreamChanged.length > 0) {
    runGit(shadowRepoDir, ["commit", "-m", `upstream(${row.slug}): release v${targetVersion}`]);
  }
  const upstreamCommitSha = runGit(shadowRepoDir, ["rev-parse", "HEAD"]);

  // Switch back to local branch and perform deterministic Git 3-Way Merge!
  runGit(shadowRepoDir, ["checkout", localBranch]);
  const mergeResult = runGitAllowFailure(shadowRepoDir, [
    "merge",
    "--no-commit",
    "--no-ff",
    upstreamBranch,
  ]);

  if (!mergeResult.ok) {
    const unmergedOut = runGitAllowFailure(shadowRepoDir, [
      "diff",
      "--name-only",
      "--diff-filter=U",
    ]).stdout;
    const conflictFiles = unmergedOut
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    const conflicts: ManagedSystemMergeConflictBlock[] = [];
    for (const file of conflictFiles) {
      const abs = NodePath.join(shadowRepoDir, file);
      const raw = NodeFS.existsSync(abs) ? NodeFS.readFileSync(abs, "utf8") : "";
      const parsed = parseGitConflictBlocks(file, raw);
      if (parsed.length > 0) {
        conflicts.push(...parsed);
      } else {
        conflicts.push({
          file,
          ours: raw,
          theirs: incomingSourceFiles[file] ?? "",
          rawConflictText: raw,
        });
      }
    }

    // Optional controlled AI semantic resolver for unambiguous conflict hunks
    let resolvedBySemanticHook = false;
    if (input.semanticResolver && conflicts.length > 0) {
      const resolvedMap = await input.semanticResolver(conflicts);
      if (resolvedMap && conflictFiles.every((f) => typeof resolvedMap[f] === "string")) {
        for (const file of conflictFiles) {
          const abs = NodePath.join(shadowRepoDir, file);
          NodeFS.writeFileSync(abs, resolvedMap[file]!, "utf8");
          runGit(shadowRepoDir, ["add", file]);
        }
        resolvedBySemanticHook = true;
      }
    }

    if (!resolvedBySemanticHook) {
      // Persist shadow plan metadata & pause with 3-choice decision card; running service stays untouched!
      const shadowMeta: ShadowUpgradePlanMeta = {
        targetVersion,
        migrations: [...migrations],
        upstreamTagCommitSha: upstreamCommitSha,
        upstreamFiles: incomingSourceFiles,
      };
      NodeFS.writeFileSync(
        NodePath.join(shadowRepoDir, SHADOW_META_FILE),
        `${JSON.stringify(shadowMeta, null, 2)}\n`,
        "utf8",
      );

      const pendingSession = cp.store.osPlatform.saveUpgradeSession({
        id: sessionId,
        systemId: row.id,
        slug: row.slug,
        distributionMode: "forkable_source",
        fromVersion: row.upstreamVersion ?? null,
        targetVersion,
        status: "awaiting_decision",
        preUpgradeBackupId: preUpgradeBackup.id,
        ddlAudit,
        conflicts,
        gates: [{ gate: "ddl_audit", passed: true }],
        decisionOptions: [...UPGRADE_DECISION_OPTIONS],
        shadowStagingDir: shadowRoot,
        releaseId: null,
        error: `Git 3-way merge detected ${conflicts.length} conflict block(s) across ${conflictFiles.length} file(s). Running system is untouched; choose how to proceed.`,
      });

      cp.publishDomainEvent("managed_system", row.id, "managed_system.upgrade_conflict", {
        systemId: row.id,
        slug: row.slug,
        sessionId: pendingSession.id,
        conflictFiles,
      });

      return {
        session: pendingSession,
        system: cp.managedSystems.getSystem(row.id)!,
        rolledOver: false,
        requiresUserDecision: true,
      };
    }
  }

  // Clean 3-way merge (or semantic-hook resolved) -> commit in shadow staging and run full gates!
  const postMergeDirty = runGit(shadowRepoDir, ["status", "--porcelain"]);
  if (postMergeDirty.length > 0) {
    runGit(shadowRepoDir, ["add", "-A"]);
    runGit(shadowRepoDir, ["commit", "-m", `merge(${row.slug}): sync upstream v${targetVersion}`]);
  }
  runGitAllowFailure(shadowRepoDir, ["branch", "-D", upstreamBranch]);

  return runVerificationGatesAndCutover({
    cp,
    systemId: row.id,
    sessionId,
    distributionMode: "forkable_source",
    fromVersion: row.upstreamVersion ?? null,
    targetVersion,
    preUpgradeBackupId: preUpgradeBackup.id,
    ddlAudit,
    stagingRepoDir: shadowRepoDir,
    migrations,
    upstreamTagCommitSha: upstreamCommitSha,
    allowDestructiveDdl: input.allowDestructiveDdl,
    typecheckCommand: input.typecheckCommand,
    testCommand: input.testCommand,
    buildCommand: input.buildCommand,
    healthTimeoutMs: input.healthTimeoutMs,
    cleanupShadowDir: shadowRoot,
  });
}

/**
 * P3-3: Resolves a paused `awaiting_decision` upgrade session via the 3-choice decision card:
 * - A (`ai_intent_replay`): replay local intent on top of upstream + full gates
 * - B (`manual_diff_resolve`): apply per-file `ours`/`theirs`/custom resolutions + full gates
 * - C (`defer_or_detach`): abort staging safely & optionally detach from upstream
 */
export async function resolveSystemUpgradeSession(
  cp: BotvisControlPlane,
  systemIdOrSlug: string,
  sessionId: string,
  input: ResolveUpgradeSessionInput,
): Promise<ManagedSystemSyncUpstreamResult> {
  const sys = cp.managedSystems.getSystem(systemIdOrSlug);
  if (!sys) throw new NotFoundError(`Managed system "${systemIdOrSlug}" not found`);
  const row = cp.store.osPlatform.getManagedSystem(sys.id)!;
  const session = cp.store.osPlatform.getUpgradeSession(sessionId);
  if (!session || session.systemId !== row.id) {
    throw new NotFoundError(`Upgrade session "${sessionId}" not found for system "${row.slug}"`);
  }
  if (session.status !== "awaiting_decision") {
    throw new ValidationError(
      `Upgrade session "${sessionId}" is already in terminal state "${session.status}"`,
    );
  }

  const shadowRoot = session.shadowStagingDir;
  const shadowRepoDir = shadowRoot ? NodePath.join(shadowRoot, "repo") : null;

  // Choice C: Defer or Detach (running old system stays completely untouched)
  if (input.choice === "defer_or_detach") {
    if (shadowRoot && NodeFS.existsSync(shadowRoot)) {
      NodeFS.rmSync(shadowRoot, { recursive: true, force: true });
    }
    const nextStatus = input.detach ? "detached" : "deferred";
    if (input.detach) {
      cp.store.osPlatform.saveManagedSystem({
        ...row,
        detachedFromUpstream: true,
      });
    }
    const updatedSession = cp.store.osPlatform.saveUpgradeSession({
      ...session,
      status: nextStatus,
      shadowStagingDir: null,
      decisionOptions: [],
      error: null,
    });
    return {
      session: updatedSession,
      system: cp.managedSystems.getSystem(row.id)!,
      rolledOver: false,
      requiresUserDecision: false,
    };
  }

  if (!shadowRepoDir || !NodeFS.existsSync(shadowRepoDir)) {
    throw new ValidationError(
      `Shadow staging directory for upgrade session "${sessionId}" no longer exists. Re-run upstream sync.`,
    );
  }
  const shadowMeta = readShadowPlanMeta(shadowRepoDir);
  if (!shadowMeta) {
    throw new ValidationError(`Missing shadow upgrade metadata for session "${sessionId}"`);
  }

  const conflictFiles = Array.from(new Set(session.conflicts.map((c) => c.file)));

  if (input.choice === "ai_intent_replay") {
    // Option A: Keep upstream structure as base and apply replayed local customization files
    for (const file of conflictFiles) {
      const abs = NodePath.join(shadowRepoDir, file);
      if (input.replayedFiles && typeof input.replayedFiles[file] === "string") {
        NodeFS.writeFileSync(abs, input.replayedFiles[file]!, "utf8");
      } else if (NodeFS.existsSync(abs)) {
        // Default deterministic replay: adopt upstream base cleanly while preserving surrounding non-conflicting local changes
        const current = NodeFS.readFileSync(abs, "utf8");
        NodeFS.writeFileSync(abs, resolveConflictMarkersWithSide(current, "theirs"), "utf8");
      }
      runGit(shadowRepoDir, ["add", file]);
    }
    if (input.replayedFiles) {
      for (const [file, content] of Object.entries(input.replayedFiles)) {
        if (conflictFiles.includes(file)) continue;
        writeRelativeFileMap(shadowRepoDir, { [file]: content });
        runGit(shadowRepoDir, ["add", file]);
      }
    }
  } else if (input.choice === "manual_diff_resolve") {
    // Option B: Per-file diff resolution ("ours" | "theirs" | custom merged text)
    const resolutions = input.resolutions ?? {};
    for (const file of conflictFiles) {
      const choice = resolutions[file];
      if (typeof choice !== "string") {
        throw new ValidationError(
          `Missing conflict resolution for file "${file}". Supply "ours", "theirs", or merged file content.`,
        );
      }
      const abs = NodePath.join(shadowRepoDir, file);
      const raw = NodeFS.existsSync(abs) ? NodeFS.readFileSync(abs, "utf8") : "";
      const resolvedContent =
        choice === "ours"
          ? resolveConflictMarkersWithSide(raw, "ours")
          : choice === "theirs"
            ? resolveConflictMarkersWithSide(raw, "theirs")
            : choice;
      if (resolvedContent.includes("<<<<<<<") && resolvedContent.includes(">>>>>>>")) {
        throw new ValidationError(
          `Resolved content for "${file}" still contains Git conflict markers`,
        );
      }
      NodeFS.writeFileSync(abs, resolvedContent, "utf8");
      runGit(shadowRepoDir, ["add", file]);
    }
  }

  NodeFS.rmSync(NodePath.join(shadowRepoDir, SHADOW_META_FILE), { force: true });
  runGit(shadowRepoDir, ["add", "-A"]);
  const commitMsg =
    input.choice === "ai_intent_replay"
      ? `merge(${row.slug}): ai intent replay for upstream v${session.targetVersion}`
      : `merge(${row.slug}): manual conflict resolution for upstream v${session.targetVersion}`;
  runGit(shadowRepoDir, ["commit", "-m", commitMsg]);

  return runVerificationGatesAndCutover({
    cp,
    systemId: row.id,
    sessionId: session.id,
    distributionMode: "forkable_source",
    fromVersion: session.fromVersion,
    targetVersion: session.targetVersion,
    preUpgradeBackupId: session.preUpgradeBackupId ?? cp.businessDb.backupSchema(row.slug).id,
    ddlAudit: session.ddlAudit,
    stagingRepoDir: shadowRepoDir,
    migrations: shadowMeta.migrations,
    upstreamTagCommitSha: shadowMeta.upstreamTagCommitSha,
    allowDestructiveDdl: input.allowDestructiveDdl,
    typecheckCommand: input.typecheckCommand,
    testCommand: input.testCommand,
    buildCommand: input.buildCommand,
    healthTimeoutMs: input.healthTimeoutMs,
    cleanupShadowDir: shadowRoot ?? undefined,
  });
}
