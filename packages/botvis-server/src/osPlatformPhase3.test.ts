// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalFetch:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { installBotPack, packBotWithSystems, previewBotPack } from "./botvisOsPackEngine.ts";
import {
  buildBotvisBridgeResponse,
  estimateBotvisCapabilityCredits,
  sanitizeBotvisBridgeData,
  validateBotvisBridgeRequest,
} from "./botvisBridge.ts";
import { auditMigrationSqlSafety } from "./businessDatabase.ts";
import { resolveRepoDir, resolveRuntimeDir, setTreeReadOnly } from "./goldenAppScaffold.ts";
import { exportManagedSystemStandalone } from "./managedSystemExport.ts";
import { resolveSystemUpgradeSession, syncSystemUpstream } from "./managedSystemSync.ts";
import { BotvisControlPlane } from "./runtime.ts";
import { parseZipBuffer } from "./zipArchive.ts";

const tempDirs: string[] = [];
const activeControlPlanes: BotvisControlPlane[] = [];

function createTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createTestControlPlane(dataDir: string): BotvisControlPlane {
  const cp = new BotvisControlPlane({
    dataDir,
    disableAssetHubServer: true,
    managedSystemsPortPoolMin: 18500,
    managedSystemsPortPoolMax: 18999,
  });
  activeControlPlanes.push(cp);
  return cp;
}

function gitIn(cwd: string, args: ReadonlyArray<string>): string {
  return NodeChildProcess.execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

afterEach(async () => {
  for (const cp of activeControlPlanes.splice(0)) {
    try {
      for (const sys of cp.managedSystems.listSystems()) {
        if (sys.status !== "stopped" || sys.pid) {
          await cp.managedSystems.stopSystem(sys.id);
        }
      }
    } catch {
      // Ignore cleanup errors on already-closed instances.
    }
    try {
      cp.close();
    } catch {
      // Ignore double close.
    }
  }
  for (const dir of tempDirs.splice(0)) {
    setTreeReadOnly(dir, false);
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Botvis OS Phase 3 Platform Suite (P3-1 ~ P3-4)", () => {
  it("P3-1: persists BotProfile.uiSurface, upgrades built-in ecommerce visual Bot to Hybrid AI App, and enforces botvisBridge whitelist", () => {
    const dir = createTempDir("botvis-os-p31-");
    const cp = createTestControlPlane(dir);

    // Built-in ecommerce visual Bot ships as Hybrid AI App with multi-tab declarative workbench
    const installed = cp.installBotTemplate("tpl-ecom-visual", { reuseExisting: false });
    const ecomBot = cp.store.getBot(installed.primaryBotId)!;
    expect(ecomBot.name).toBe("商品视觉出图 Bot");
    expect(ecomBot.uiSurface).not.toBeNull();
    expect(ecomBot.uiSurface?.defaultView).toBe("workspace_app");
    expect(ecomBot.uiSurface?.kind).toBe("declarative_schema");
    expect(ecomBot.uiSurface?.declarativeSchema?.tabs.map((t) => t.id)).toEqual([
      "scene-image",
      "model-repose",
      "promo-video",
    ]);
    expect(ecomBot.uiSurface?.declarativeSchema?.showAssetGallery).toBe(true);

    // Update Bot uiSurface to split + embedded_app and verify persistence round-trip
    cp.updateBot(ecomBot.id, {
      uiSurface: {
        defaultView: "split",
        kind: "embedded_app",
        embeddedAppSlug: "ecom-studio",
        allowViewSwitch: true,
      },
    });
    const reloaded = cp.store.getBot(ecomBot.id)!;
    expect(reloaded.uiSurface?.defaultView).toBe("split");
    expect(reloaded.uiSurface?.kind).toBe("embedded_app");
    expect(reloaded.uiSurface?.embeddedAppSlug).toBe("ecom-studio");

    // Server-side botvisBridge security whitelist & leak redaction
    expect(
      validateBotvisBridgeRequest({
        expectedAppSlug: "ecom-studio",
        data: {
          type: "botvis:bridge-request",
          requestId: "b1",
          appSlug: "ecom-studio",
          action: "capability.estimate",
          payload: { capability: "video.generate", resolution: "1080p", duration: 10 },
        },
      }).allowed,
    ).toBe(true);

    const est = estimateBotvisCapabilityCredits({
      capability: "video.generate",
      resolution: "1080p",
      duration: 10,
    });
    expect(est.estimatedCredits).toBeGreaterThan(45);

    for (const badAction of ["vault.get_secret", "auth.token", "fs.read_file", "system.exec"]) {
      const denied = validateBotvisBridgeRequest({
        expectedAppSlug: "ecom-studio",
        data: {
          type: "botvis:bridge-request",
          requestId: `bad-${badAction}`,
          appSlug: "ecom-studio",
          action: badAction,
        },
      });
      expect(denied.allowed).toBe(false);
      expect(denied.code).toBe("forbidden_privilege");
    }

    const crossSystem = validateBotvisBridgeRequest({
      expectedAppSlug: "ecom-studio",
      data: {
        type: "botvis:bridge-request",
        requestId: "cross-1",
        appSlug: "ecom-studio",
        action: "mcp.call_tool",
        payload: { appSlug: "other-app", toolName: "list_records" },
      },
    });
    expect(crossSystem.allowed).toBe(false);
    expect(crossSystem.code).toBe("cross_system_denied");

    const sanitizedResp = buildBotvisBridgeResponse({
      requestId: "s1",
      appSlug: "ecom-studio",
      ok: true,
      data: {
        token: "bv_live_secret_token",
        mcpToken: "bvmcp_1234567890",
        databaseUrl: "postgres://role:pass@127.0.0.1/db",
        okCount: 4,
      },
    });
    const cleanData = sanitizeBotvisBridgeData(sanitizedResp.data) as Record<string, unknown>;
    expect(cleanData.token).toBeUndefined();
    expect(cleanData.mcpToken).toBeUndefined();
    expect(cleanData.databaseUrl).toBeUndefined();
    expect(cleanData.okCount).toBe(4);
  });

  it("P3-2: packages Dual-Artifact Bot Pack v2 (with/without repo/), enforces permission confirmation, and runs 5-step install-and-run pipeline", async () => {
    const srcDir = createTempDir("botvis-os-p32-src-");
    const dstDir = createTempDir("botvis-os-p32-dst-");
    const closedDstDir = createTempDir("botvis-os-p32-closed-");
    const srcCp = createTestControlPlane(srcDir);
    const dstCp = createTestControlPlane(dstDir);
    const closedCp = createTestControlPlane(closedDstDir);

    const bot = srcCp.createBot({
      name: "Inventory Hybrid Bot",
      role: "worker",
      uiSurface: {
        defaultView: "workspace_app",
        kind: "embedded_app",
        embeddedAppSlug: "mini-stock",
      },
    });
    const created = await srcCp.managedSystems.createSystem({
      botId: bot.id,
      slug: "mini-stock",
      name: "Mini Stock",
      autoStartNow: true,
    });
    expect(created.system.status).toBe("running");

    // Add a numbered incremental migration 002_add_tags.sql in repo/
    const srcRepo = resolveRepoDir(created.system.rootDir);
    NodeFS.writeFileSync(
      NodePath.join(srcRepo, "migrations", "002_add_notes.sql"),
      "CREATE TABLE IF NOT EXISTS stock_notes (id TEXT PRIMARY KEY, body TEXT NOT NULL);\n",
      "utf8",
    );

    // 1) Default dual-artifact pack (includeSource: true)
    const dualPack = packBotWithSystems(srcCp, {
      botId: bot.id,
      version: "1.0.0",
      includeSource: true,
    });
    expect(dualPack.manifest.schemaVersion).toBe(2);
    expect(dualPack.manifest.uiSurface?.embeddedAppSlug).toBe("mini-stock");
    expect(dualPack.archiveFiles.some((f) => f.startsWith("systems/mini-stock/dist/"))).toBe(true);
    expect(dualPack.archiveFiles.some((f) => f.startsWith("systems/mini-stock/repo/"))).toBe(true);
    expect(dualPack.archiveFiles).toContain("systems/mini-stock/botvis-app.json");
    expect(dualPack.archiveFiles).toContain("systems/mini-stock/migrations/001_init.sql");
    expect(dualPack.archiveFiles).toContain("systems/mini-stock/migrations/002_add_notes.sql");

    // 2) Closed-source commercial pack (includeSource: false -> managed_prebuilt, ZERO repo/)
    const closedPack = packBotWithSystems(srcCp, {
      botId: bot.id,
      version: "1.0.0",
      includeSource: false,
    });
    expect(closedPack.manifest.embeddedSystems[0]?.distributionMode).toBe("managed_prebuilt");
    expect(closedPack.archiveFiles.some((f) => f.startsWith("systems/mini-stock/dist/"))).toBe(
      true,
    );
    expect(closedPack.archiveFiles.some((f) => f.startsWith("systems/mini-stock/repo/"))).toBe(
      false,
    );

    // Stop source system to keep ports clean before installing into target instances
    await srcCp.managedSystems.stopSystem(created.system.id);

    // 3) Preview returns explicit permission & resource manifest (localhost-only by default)
    const preview = previewBotPack(dualPack.archiveBuffer);
    expect(preview.requiresPermissionConfirmation).toBe(true);
    expect(preview.permissionSummary.startsLocalDaemon).toBe(true);
    expect(preview.permissionSummary.lanExposedByDefault).toBe(false);
    expect(preview.permissionSummary.allocatesDatabaseSchemas).toEqual(["app_mini_stock"]);

    // 4) Install WITHOUT permission confirmation is strictly rejected
    await expect(
      installBotPack(dstCp, {
        archiveBuffer: dualPack.archiveBuffer,
        confirmedPermissions: false,
      }),
    ).rejects.toThrow(/Permission confirmation required/i);

    // 5) Install WITH permission confirmation executes all 5 steps and boots live system
    const installed = await installBotPack(dstCp, {
      archiveBuffer: dualPack.archiveBuffer,
      confirmedPermissions: true,
      autoStartNow: true,
    });
    expect(installed.uiSurface?.embeddedAppSlug).toBe("mini-stock");
    expect(installed.systems).toHaveLength(1);
    const liveSys = installed.systems[0]!;
    expect(liveSys.status).toBe("running");
    expect(liveSys.lanExposed).toBe(false);
    expect(liveSys.distributionMode).toBe("forkable_source");
    expect(liveSys.upstreamVersion).toBe("1.0.0");
    expect(liveSys.discoveredTools.length).toBeGreaterThanOrEqual(3);

    const pipeline = installed.pipelines[0]!;
    expect(pipeline.steps.map((s) => s.key)).toEqual([
      "provision_schema",
      "run_migrations",
      "allocate_port_and_env",
      "extract_dist_and_repo",
      "start_probe_and_register",
    ]);
    expect(pipeline.steps.every((s) => s.status === "completed")).toBe(true);
    expect(pipeline.migrationsApplied).toContain("002_add_notes.sql");
    expect(pipeline.upstreamTag).toBe("upstream/v1.0.0");

    // Verify local Git repo/ has upstream/v1.0.0 tag and custom migration table exists in isolated schema DB
    const dstRepo = resolveRepoDir(liveSys.rootDir);
    expect(gitIn(dstRepo, ["tag", "--list"])).toContain("upstream/v1.0.0");
    const localDbPath = dstCp.businessDb.getLocalSchemaDbPath("mini-stock");
    const db = new NodeSqlite.DatabaseSync(localDbPath, { readOnly: true });
    try {
      const tbl = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'stock_notes'")
        .get() as { name?: string } | undefined;
      expect(tbl?.name).toBe("stock_notes");
    } finally {
      db.close();
    }

    // 6) Verify closed-source managed_prebuilt install starts cleanly without repo/
    const installedClosed = await installBotPack(closedCp, {
      archiveBuffer: closedPack.archiveBuffer,
      confirmedPermissions: true,
      autoStartNow: true,
    });
    const closedSys = installedClosed.systems[0]!;
    expect(closedSys.status).toBe("running");
    expect(closedSys.distributionMode).toBe("managed_prebuilt");
    expect(NodeFS.existsSync(NodePath.join(closedSys.rootDir, "repo"))).toBe(false);
  });

  it("P3-3: handles managed_prebuilt hot switch, forkable_source Shadow Git 3-Way Merge + 3-choice decision card, DDL block, gate abort, and full rollback", async () => {
    const dir = createTempDir("botvis-os-p33-");
    const cp = createTestControlPlane(dir);
    const bot = cp.createBot({ name: "Sync Bot", role: "worker" });

    // Create a forkable_source system and start it
    const created = await cp.managedSystems.createSystem({
      botId: bot.id,
      slug: "order-hub",
      name: "Order Hub",
      autoStartNow: true,
    });
    const sys = created.system;
    const repoDir = resolveRepoDir(sys.rootDir);

    // Seed initial custom config file & tag upstream/v1.0.0
    NodeFS.writeFileSync(
      NodePath.join(repoDir, "feature-config.txt"),
      "line1=base\nline2=shared\nline3=base-end\n",
      "utf8",
    );
    gitIn(repoDir, ["add", "-A"]);
    gitIn(repoDir, ["commit", "-m", "chore: baseline v1.0.0"]);
    gitIn(repoDir, ["tag", "-f", "upstream/v1.0.0"]);
    await cp.managedSystems.releaseSystem(sys.id);
    cp.store.osPlatform.saveManagedSystem({
      ...cp.store.osPlatform.getManagedSystem(sys.id)!,
      upstreamVersion: "1.0.0",
    });

    // Insert a record into schema BEFORE upgrade so we can prove rollback restores Schema data!
    const dbPath = cp.businessDb.getLocalSchemaDbPath("order-hub");
    const insertRec = (idVal: string, title: string) => {
      const db = new NodeSqlite.DatabaseSync(dbPath);
      try {
        const now = "2026-12-23T05:00:00.000Z";
        db.prepare(
          "INSERT INTO records (id, collection, title, status, amount, payload_json, created_at, updated_at) VALUES (?, 'orders', ?, 'active', 100, '{}', ?, ?)",
        ).run(idVal, title, now, now);
      } finally {
        db.close();
      }
    };
    const countRecs = () => {
      const db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
      try {
        return Number((db.prepare("SELECT COUNT(*) AS c FROM records").get() as { c: number }).c);
      } finally {
        db.close();
      }
    };
    insertRec("ord-1", "Pre-upgrade Order #1");
    expect(countRecs()).toBe(1);

    // 1) Destructive DDL audit automatically intercepts undeclared DROP TABLE & TRUNCATE
    const auditBlocked = auditMigrationSqlSafety([
      { fileName: "002_bad.sql", sql: "DROP TABLE records; TRUNCATE TABLE records;" },
    ]);
    expect(auditBlocked.safe).toBe(false);
    expect(auditBlocked.blockedStatements.length).toBeGreaterThanOrEqual(2);

    const ddlBlockedRes = await syncSystemUpstream(cp, sys.id, {
      targetVersion: "1.0.1",
      repoFiles: { "feature-config.txt": "line1=base\n" },
      migrations: { "002_drop.sql": "DROP TABLE records;" },
    });
    expect(ddlBlockedRes.rolledOver).toBe(false);
    expect(ddlBlockedRes.session.status).toBe("aborted");
    expect(ddlBlockedRes.session.ddlAudit.safe).toBe(false);
    expect(ddlBlockedRes.session.preUpgradeBackupId).toBeTruthy();

    // 2) Gate failure (broken JS syntax in runtime/boot.mjs) aborts cleanly and protects running old version!
    const beforeAbortReleaseId = cp.managedSystems.getSystem(sys.id)!.activeReleaseId;
    const beforeAbortPid = cp.managedSystems.getSystem(sys.id)!.pid;
    const gateFailRes = await syncSystemUpstream(cp, sys.id, {
      targetVersion: "1.0.2",
      repoFiles: {
        "runtime/boot.mjs": "this is invalid javascript {{{ syntax error",
      },
    });
    expect(gateFailRes.rolledOver).toBe(false);
    expect(gateFailRes.session.status).toBe("aborted");
    expect(gateFailRes.session.gates.some((g) => g.gate === "typecheck_syntax" && !g.passed)).toBe(
      true,
    );
    expect(cp.managedSystems.getSystem(sys.id)!.activeReleaseId).toBe(beforeAbortReleaseId);
    expect(cp.managedSystems.getSystem(sys.id)!.pid).toBe(beforeAbortPid);
    expect(cp.managedSystems.getSystem(sys.id)!.status).toBe("running");

    // 3) Clean non-overlapping Shadow Git 3-Way Merge preserves local edits AND adopts upstream edits
    NodeFS.writeFileSync(
      NodePath.join(repoDir, "local-custom.txt"),
      "local-customization-v1\n",
      "utf8",
    );
    gitIn(repoDir, ["add", "-A"]);
    gitIn(repoDir, ["commit", "-m", "feat(local): add local custom file"]);

    const cleanMergeRes = await syncSystemUpstream(cp, sys.id, {
      targetVersion: "1.1.0",
      repoFiles: {
        "feature-config.txt": "line1=base\nline2=shared\nline3=upstream-v1.1\n",
        "upstream-new.txt": "added-by-upstream-1.1\n",
      },
      migrations: {
        "002_audit_log.sql": "CREATE TABLE IF NOT EXISTS order_audit (id TEXT PRIMARY KEY);\n",
      },
    });
    expect(cleanMergeRes.rolledOver).toBe(true);
    expect(cleanMergeRes.session.status).toBe("completed");
    expect(cleanMergeRes.session.gates.every((g) => g.passed)).toBe(true);
    expect(cleanMergeRes.release?.preUpgradeBackupId).toBeTruthy();
    expect(NodeFS.existsSync(NodePath.join(repoDir, "local-custom.txt"))).toBe(true);
    expect(NodeFS.existsSync(NodePath.join(repoDir, "upstream-new.txt"))).toBe(true);
    expect(gitIn(repoDir, ["tag", "--list"])).toContain("upstream/v1.1.0");

    // Mutate DB AFTER v1.1.0 upgrade, then prove 1-click full rollback restores Git + release slot + Schema backup!
    const v110ReleaseId = cleanMergeRes.release!.releaseId;
    const v100CommitSha = cleanMergeRes.release!.previousReleaseId
      ? cp.managedSystems
          .listReleases(sys.id)
          .find((r) => r.releaseId === cleanMergeRes.release!.previousReleaseId)?.commitSha
      : null;
    insertRec("ord-2", "Post-upgrade Order #2");
    expect(countRecs()).toBe(2);

    const rolledBack = await cp.managedSystems.rollbackRelease(sys.id, undefined, {
      restoreSchema: true,
      revertGit: true,
    });
    expect(rolledBack.release.releaseId).not.toBe(v110ReleaseId);
    expect(rolledBack.restoredBackupId).toBe(cleanMergeRes.release!.preUpgradeBackupId);
    expect(rolledBack.revertedGitCommitSha).toBe(v100CommitSha);
    // Schema rows restored back to pre-upgrade snapshot (1 row instead of 2)!
    expect(countRecs()).toBe(1);

    // 4) Conflicting 3-Way Merge pauses with 3-choice Decision Card; running old service stays untouched!
    NodeFS.writeFileSync(
      NodePath.join(repoDir, "feature-config.txt"),
      "line1=local-override\nline2=local-custom\nline3=base-end\n",
      "utf8",
    );
    gitIn(repoDir, ["add", "-A"]);
    gitIn(repoDir, ["commit", "-m", "feat(local): customize feature-config"]);
    const runningBeforeConflict = cp.managedSystems.getSystem(sys.id)!;

    const conflictRes = await syncSystemUpstream(cp, sys.id, {
      targetVersion: "2.0.0",
      repoFiles: {
        "feature-config.txt": "line1=upstream-v2\nline2=upstream-breaking\nline3=base-end\n",
      },
    });
    expect(conflictRes.rolledOver).toBe(false);
    expect(conflictRes.requiresUserDecision).toBe(true);
    expect(conflictRes.session.status).toBe("awaiting_decision");
    expect(conflictRes.session.conflicts.length).toBeGreaterThanOrEqual(1);
    expect(conflictRes.session.conflicts[0]?.file).toBe("feature-config.txt");
    expect(conflictRes.session.decisionOptions.map((o) => o.choice)).toEqual([
      "ai_intent_replay",
      "manual_diff_resolve",
      "defer_or_detach",
    ]);
    // Running system was NOT touched!
    expect(cp.managedSystems.getSystem(sys.id)!.pid).toBe(runningBeforeConflict.pid);
    expect(cp.managedSystems.getSystem(sys.id)!.activeReleaseId).toBe(
      runningBeforeConflict.activeReleaseId,
    );

    // Resolve via Option B (manual_diff_resolve) -> passes all gates & cuts over to v2.0.0!
    const resolvedB = await resolveSystemUpgradeSession(cp, sys.id, conflictRes.session.id, {
      choice: "manual_diff_resolve",
      resolutions: {
        "feature-config.txt": "line1=upstream-v2\nline2=local-custom-kept\nline3=base-end\n",
      },
    });
    expect(resolvedB.rolledOver).toBe(true);
    expect(resolvedB.session.status).toBe("completed");
    expect(NodeFS.readFileSync(NodePath.join(repoDir, "feature-config.txt"), "utf8")).toContain(
      "local-custom-kept",
    );

    // Test Option C (defer_or_detach with detach=true) on a new conflict
    NodeFS.writeFileSync(
      NodePath.join(repoDir, "feature-config.txt"),
      "line1=local-v2-edit\nline2=local-custom-kept\nline3=base-end\n",
      "utf8",
    );
    gitIn(repoDir, ["add", "-A"]);
    gitIn(repoDir, ["commit", "-m", "feat(local): edit after v2"]);
    const conflict2 = await syncSystemUpstream(cp, sys.id, {
      targetVersion: "2.1.0",
      repoFiles: {
        "feature-config.txt": "line1=upstream-v2.1\nline2=upstream-other\nline3=base-end\n",
      },
    });
    expect(conflict2.requiresUserDecision).toBe(true);
    const detached = await resolveSystemUpgradeSession(cp, sys.id, conflict2.session.id, {
      choice: "defer_or_detach",
      detach: true,
    });
    expect(detached.rolledOver).toBe(false);
    expect(detached.session.status).toBe("detached");
    expect(detached.system.detachedFromUpstream).toBe(true);

    // 5) managed_prebuilt zero-conflict blue-green hot switch
    const prebuiltSys = await cp.managedSystems.createSystem({
      botId: bot.id,
      slug: "closed-billing",
      name: "Closed Billing",
      autoStartNow: true,
    });
    const prebuiltRow = cp.store.osPlatform.getManagedSystem(prebuiltSys.system.id)!;
    cp.store.osPlatform.saveManagedSystem({
      ...prebuiltRow,
      distributionMode: "managed_prebuilt",
      upstreamVersion: "1.0.0",
    });
    const currentBoot = NodeFS.readFileSync(
      NodePath.join(resolveRuntimeDir(prebuiltSys.system.rootDir), "runtime", "boot.mjs"),
      "utf8",
    );
    const prebuiltUpgrade = await syncSystemUpstream(cp, prebuiltSys.system.id, {
      targetVersion: "1.1.0",
      distFiles: {
        "runtime/boot.mjs": currentBoot.replace("Closed Billing", "Closed Billing v1.1"),
        "dist/manifest.json": JSON.stringify({ slug: "closed-billing", version: "1.1.0" }),
      },
    });
    expect(prebuiltUpgrade.rolledOver).toBe(true);
    expect(prebuiltUpgrade.session.distributionMode).toBe("managed_prebuilt");
    expect(prebuiltUpgrade.system.upstreamVersion).toBe("1.1.0");
    expect(prebuiltUpgrade.system.status).toBe("running");
  });

  it("P3-4: exports zero-Botvis-lock-in standalone deployment ZIP with source, Dockerfile, docker-compose.yml, Schema SQL Dump, redacted .env.example, README, and ZERO plaintext secrets", async () => {
    const dir = createTempDir("botvis-os-p34-");
    const cp = createTestControlPlane(dir);
    const bot = cp.createBot({ name: "Export Bot", role: "worker" });
    const created = await cp.managedSystems.createSystem({
      botId: bot.id,
      slug: "crm-eject",
      name: "CRM Eject",
      autoStartNow: false,
    });

    // Seed a business record AND plant an accidental .env file inside repo/ to verify exclusion & redaction
    const dbPath = cp.businessDb.getLocalSchemaDbPath("crm-eject");
    const db = new NodeSqlite.DatabaseSync(dbPath);
    try {
      const now = "2026-12-23T06:00:00.000Z";
      db.prepare(
        "INSERT INTO records (id, collection, title, status, amount, payload_json, created_at, updated_at) VALUES (?, 'customers', ?, 'active', 999, '{\"tier\":\"vip\"}', ?, ?)",
      ).run("cust-1", "VIP Client Alpha", now, now);
    } finally {
      db.close();
    }

    const repoDir = resolveRepoDir(created.system.rootDir);
    const mcpSecret = cp.vault.resolveSecretForRuntime({
      secretRef: created.system.mcpTokenSecretKey!,
      botId: bot.id,
      actor: "test-verify",
    }).value;
    const dbUrlSecret = cp.businessDb.resolveSchemaDatabaseUrl("crm-eject", bot.id)!;
    NodeFS.writeFileSync(
      NodePath.join(repoDir, ".env"),
      `BOTVIS_APP_MCP_TOKEN=${mcpSecret}\n`,
      "utf8",
    );
    NodeFS.writeFileSync(
      NodePath.join(repoDir, "notes.txt"),
      `debug ref should be scrubbed: ${mcpSecret}\n`,
      "utf8",
    );

    const exported = exportManagedSystemStandalone(cp, created.system.id, { format: "zip" });
    expect(exported.zipBuffer).toBeDefined();
    expect(NodeFS.existsSync(exported.result.outputPath)).toBe(true);
    expect(exported.result.redactedSecretsCount).toBeGreaterThanOrEqual(2);

    const zipEntries = parseZipBuffer(exported.zipBuffer!);
    const names = Array.from(zipEntries.keys());

    // Required standalone deliverables
    expect(names).toContain("Dockerfile");
    expect(names).toContain("docker-compose.yml");
    expect(names).toContain("db/schema-dump.sql");
    expect(names).toContain(".env.example");
    expect(names).toContain("README.md");
    expect(names).toContain("src/server.ts");
    expect(names).toContain("runtime/boot.mjs");

    // Excluded sensitive/internal artifacts
    expect(names.some((n) => n.startsWith(".git/"))).toBe(false);
    expect(names).not.toContain(".env");

    // Verify contents & ZERO plaintext secrets anywhere in the entire ZIP!
    const dockerfile = zipEntries.get("Dockerfile")!.toString("utf8");
    expect(dockerfile).toContain("FROM node:22-alpine");
    expect(dockerfile).toContain("HEALTHCHECK");

    const compose = zipEntries.get("docker-compose.yml")!.toString("utf8");
    expect(compose).toContain("postgres:16-alpine");
    expect(compose).toContain("./db/schema-dump.sql:/docker-entrypoint-initdb.d/01-schema.sql:ro");

    const sqlDump = zipEntries.get("db/schema-dump.sql")!.toString("utf8");
    expect(sqlDump).toContain("CREATE SCHEMA IF NOT EXISTS app_crm_eject");
    expect(sqlDump).toContain("VIP Client Alpha");

    const envExample = zipEntries.get(".env.example")!.toString("utf8");
    expect(envExample).toContain("CHANGE_ME_");
    expect(envExample).not.toContain(mcpSecret);
    expect(envExample).not.toContain(dbUrlSecret);

    const readme = zipEntries.get("README.md")!.toString("utf8");
    expect(readme).toContain("docker compose up -d");
    expect(readme).toContain("OVH");
    expect(readme).toContain("宝塔");

    for (const [entryName, data] of zipEntries.entries()) {
      const text = data.toString("utf8");
      expect(text, `Secret leaked in ${entryName}`).not.toContain(mcpSecret);
      expect(text, `DB URL leaked in ${entryName}`).not.toContain(dbUrlSecret);
    }
  });
});
