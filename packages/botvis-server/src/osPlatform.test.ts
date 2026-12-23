// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { it as effectIt } from "@effect/vitest";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { MessageId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { resolveDynamicStaticUiBundle } from "../../../apps/server/src/uiBundleRegistry.ts";
import {
  buildTapFirstGuidance,
  extractBotFormCard,
  stripIncompleteFormBlock,
  validateBotFormSubmission,
} from "./botFormCard.ts";
import {
  buildProvisionSchemaSql,
  BusinessDatabaseService,
  schemaNameForSlug,
} from "./businessDatabase.ts";
import { evaluateManagedSystemStackPolicy, scaffoldGoldenApp } from "./goldenAppScaffold.ts";
import { isProcessAlive } from "./managedSystems.ts";
import { BotvisControlPlane } from "./runtime.ts";
import { resolveBotvisTurnContext } from "./turnContext.ts";
import { UiBundleManager } from "./uiBundleManager.ts";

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
  });
  activeControlPlanes.push(cp);
  return cp;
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
      // Ignore cleanup errors on already-closed test instances.
    }
    try {
      cp.close();
    } catch {
      // Ignore double-close.
    }
  }
  for (const dir of tempDirs.splice(0)) {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Botvis OS Phase 1 & Phase 2 Platform Suite", () => {
  effectIt.effect(
    "P1-1 & P1-2: extracts/validates BotFormCard and injects toggleable Tap-First guidance into Bot turns",
    () =>
      Effect.gen(function* () {
        const rawAssistantText = [
          "请先确认导入配置：",
          "```botvis-form",
          JSON.stringify({
            id: "form-csv-1",
            title: "客户导入",
            fields: [
              { name: "owner", label: "负责人", type: "text", required: true },
              { name: "budget", label: "预算", type: "number", min: 100 },
              { name: "file", label: "CSV 文件", type: "csv_import" },
            ],
          }),
          "```",
        ].join("\n");

        const extracted = extractBotFormCard(rawAssistantText);
        expect(extracted.text).toBe("请先确认导入配置：");
        expect(extracted.formCard?.id).toBe("form-csv-1");
        expect(extracted.formCard?.fields).toHaveLength(3);

        expect(stripIncompleteFormBlock('思考中...\n```botvis-form\n{"title":"half')).toBe(
          "思考中...",
        );

        const invalid = validateBotFormSubmission(extracted.formCard!, { owner: "", budget: 10 });
        expect(invalid.valid).toBe(false);
        expect(invalid.errors.owner).toBeDefined();
        expect(invalid.errors.budget).toBeDefined();

        const valid = validateBotFormSubmission(extracted.formCard!, {
          owner: "Alice",
          budget: 500,
        });
        expect(valid.valid).toBe(true);

        const dir = createTempDir("botvis-os-p12-");
        const cp = createTestControlPlane(dir);
        const bot = cp.createBot({ name: "Ops Bot", role: "worker" });
        const conv = cp.store.inbox.createConversation({
          botId: bot.id,
          title: "Test Conv",
          scope: "bot",
        });
        const threadId = ThreadId.make(`botvis:conv:${conv.id}`);

        const turnDefault = yield* resolveBotvisTurnContext(cp, {
          threadId,
          projectId: ProjectId.make("botvis-chat-project"),
          messageId: MessageId.make("msg-1"),
          text: "帮我录入客户数据",
          createdBy: "user",
        });
        expect(turnDefault.text).toContain("Tap-First Interactive UX");
        expect(turnDefault.text).toContain("botvis_ask_form");
        expect(turnDefault.text).toContain("botvis-golden-v1");

        cp.updateBot(bot.id, { tapFirstInteractive: false });
        expect(buildTapFirstGuidance(cp.store.getBot(bot.id))).toBeNull();
        const turnDisabled = yield* resolveBotvisTurnContext(cp, {
          threadId,
          projectId: ProjectId.make("botvis-chat-project"),
          messageId: MessageId.make("msg-2"),
          text: "帮我录入客户数据",
          createdBy: "user",
        });
        expect(turnDisabled.text).not.toContain("Tap-First Interactive UX");
      }),
  );

  it("P1-3: hot-switches Web UI static bundles without server restart and resumes run events by eventSeq", () => {
    const dir = createTempDir("botvis-os-p13-");
    const cp = createTestControlPlane(dir);
    const eventsSeen: string[] = [];
    const manager = new UiBundleManager({
      bundlesDir: NodePath.join(dir, "ui-bundles-test"),
      registerWithCoreHttp: true,
      onChanged: (state) => {
        if (state.activeVersion) eventsSeen.push(state.activeVersion);
      },
    });
    try {
      const stateV1 = manager.installBundle({
        version: "1.0.0",
        activate: true,
        files: {
          "index.html": "<!doctype html><title>v1</title>",
          "assets/app-11111111.js": "console.log('v1');",
        },
      });
      expect(stateV1.activeVersion).toBe("1.0.0");
      const resolved1 = resolveDynamicStaticUiBundle();
      expect(resolved1.version).toBe("1.0.0");
      expect(resolved1.staticDir).toContain("1.0.0");

      const stateV2 = manager.installBundle({
        version: "1.1.0",
        activate: true,
        files: {
          "index.html": "<!doctype html><title>v2</title>",
          "assets/app-22222222.js": "console.log('v2');",
        },
      });
      expect(stateV2.activeVersion).toBe("1.1.0");
      const resolved2 = resolveDynamicStaticUiBundle();
      expect(resolved2.version).toBe("1.1.0");
      expect(resolved2.generation).toBeGreaterThan(resolved1.generation);
      expect(eventsSeen).toEqual(["1.0.0", "1.1.0"]);
    } finally {
      manager.dispose();
    }

    // Resumable run event stream按 runId / eventSeq 断点续传
    cp.publishDomainEvent("run", "run_resume_1", "run.started", {
      runId: "run_resume_1",
      status: "running",
      message: "Step 1 started",
    });
    cp.publishDomainEvent("run", "run_resume_1", "run.progress", {
      runId: "run_resume_1",
      status: "running",
      message: "Step 2 progressing",
    });
    cp.publishDomainEvent("run", "run_resume_1", "run.completed", {
      runId: "run_resume_1",
      status: "completed",
      message: "Done",
    });

    const allEvents = cp.store.osPlatform.listRunStreamEvents("run_resume_1", 0);
    expect(allEvents.map((e) => e.eventSeq)).toEqual([1, 2, 3]);
    const resumed = cp.store.osPlatform.listRunStreamEvents("run_resume_1", 1);
    expect(resumed.map((e) => e.eventSeq)).toEqual([2, 3]);
    expect(resumed[1]?.status).toBe("completed");
  });

  it("P2-1: enforces Multi-Schema DB isolation, Secret Vault injection, backups with retention, and single-schema restore", () => {
    const dir = createTempDir("botvis-os-p21-");
    const cp = createTestControlPlane(dir);
    const dbService = new BusinessDatabaseService({
      store: cp.store,
      vault: cp.vault,
      dataDir: dir,
      backupsDir: NodePath.join(dir, "backups", "business-db"),
      retentionCount: 2,
      autoBackupEnabled: false,
    });

    // Verify strict PostgreSQL Multi-Schema DDL contract
    const ddl = buildProvisionSchemaSql({
      schemaName: "app_sales_crm",
      roleName: "role_app_sales_crm",
      password: "secret",
      databaseName: "botvis_business",
    });
    const joined = ddl.join("\n");
    expect(joined).toContain(
      "CREATE SCHEMA IF NOT EXISTS app_sales_crm AUTHORIZATION role_app_sales_crm",
    );
    expect(joined).toContain("REVOKE ALL ON SCHEMA public FROM role_app_sales_crm");
    expect(joined).toContain("ALTER ROLE role_app_sales_crm SET search_path TO app_sales_crm");

    // Provision two isolated schemas
    const crm = dbService.provisionSchema({ slug: "sales-crm", botId: "bot-1" });
    const erp = dbService.provisionSchema({ slug: "mini-erp", botId: "bot-2" });
    expect(crm.record.schemaName).toBe(schemaNameForSlug("sales-crm"));
    expect(erp.record.schemaName).toBe("app_mini_erp");
    expect(cp.vault.getSecretMetadata(crm.secretKey)).not.toBeNull();
    expect(dbService.resolveSchemaDatabaseUrl("sales-crm", "bot-1")).toContain(
      "search_path=app_sales_crm",
    );

    // Write isolated records into CRM and ERP
    const crmDb = new NodeSqlite.DatabaseSync(crm.localSchemaDbPath!);
    const erpDb = new NodeSqlite.DatabaseSync(erp.localSchemaDbPath!);
    try {
      const now = "2026-12-23T02:00:00.000Z";
      crmDb
        .prepare(
          "INSERT INTO records (id, collection, title, status, amount, payload_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run("c1", "leads", "Acme Lead", "active", 1200, "{}", now, now);
      erpDb
        .prepare(
          "INSERT INTO records (id, collection, title, status, amount, payload_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run("e1", "orders", "Order #1", "done", 800, "{}", now, now);
    } finally {
      crmDb.close();
      erpDb.close();
    }

    // Create 3 schema backups -> retentionCount=2 should prune the oldest automatically!
    const b1 = dbService.backupSchema("sales-crm");
    const b2 = dbService.backupSchema("sales-crm");
    const b3 = dbService.backupSchema("sales-crm");
    expect(NodeFS.existsSync(b3.filePath)).toBe(true);
    const remainingCrmBackups = cp.store.osPlatform.listBusinessDbBackups({
      slug: "sales-crm",
      scope: "schema",
    });
    expect(remainingCrmBackups).toHaveLength(2);
    expect(remainingCrmBackups.map((b) => b.id)).not.toContain(b1.id);
    expect(remainingCrmBackups.map((b) => b.id)).toContain(b2.id);

    // Corrupt/delete CRM records, then restore single schema from b3 without touching ERP!
    const crmMutate = new NodeSqlite.DatabaseSync(crm.localSchemaDbPath!);
    crmMutate.exec("DELETE FROM records");
    crmMutate.close();

    const restored = dbService.restoreBackup(b3.id);
    expect(restored.restoredSchema).toBe("app_sales_crm");
    expect(restored.restoredRows).toBe(1);

    const verifyCrm = new NodeSqlite.DatabaseSync(crm.localSchemaDbPath!, { readOnly: true });
    const verifyErp = new NodeSqlite.DatabaseSync(erp.localSchemaDbPath!, { readOnly: true });
    try {
      const crmRows = verifyCrm.prepare("SELECT * FROM records").all() as Array<{ title: string }>;
      const erpRows = verifyErp.prepare("SELECT * FROM records").all() as Array<{ title: string }>;
      expect(crmRows).toHaveLength(1);
      expect(crmRows[0]?.title).toBe("Acme Lead");
      expect(erpRows).toHaveLength(1);
      expect(erpRows[0]?.title).toBe("Order #1");
    } finally {
      verifyCrm.close();
      verifyErp.close();
    }

    const fullBackup = dbService.backupFull();
    expect(fullBackup.scope).toBe("full");
    expect(NodeFS.existsSync(fullBackup.filePath)).toBe(true);
  });

  it("P2-2: scaffolds Golden App Stack and enforces bounded scope confirmation for custom stacks", () => {
    const dir = createTempDir("botvis-os-p22-");
    const targetDir = NodePath.join(dir, "inventory-app");
    const result = scaffoldGoldenApp({
      slug: "inventory-app",
      name: "Inventory Hub",
      targetDir,
    });
    expect(result.manifest.stack).toBe("botvis-golden-v1");
    expect(result.manifest.mcpPath).toBe("/mcp");
    expect(result.manifest.healthPath).toBe("/health");
    expect(result.manifest.schema).toBe("app_inventory_app");
    expect(NodeFS.existsSync(NodePath.join(targetDir, "botvis-app.json"))).toBe(true);
    expect(NodeFS.existsSync(NodePath.join(targetDir, "src/server.ts"))).toBe(true);
    expect(NodeFS.existsSync(NodePath.join(targetDir, "web/vite.config.ts"))).toBe(true);
    expect(NodeFS.existsSync(NodePath.join(targetDir, "runtime/boot.mjs"))).toBe(true);

    // Bounded scope guard
    const goldenDecision = evaluateManagedSystemStackPolicy({});
    expect(goldenDecision.allowed).toBe(true);
    expect(goldenDecision.stack).toBe("botvis-golden-v1");

    const customBlocked = evaluateManagedSystemStackPolicy({ stack: "custom" });
    expect(customBlocked.allowed).toBe(false);
    expect(customBlocked.requiresConfirmation).toBe(true);
    expect(customBlocked.warning).toContain("自定义技术栈");

    const customConfirmed = evaluateManagedSystemStackPolicy({
      stack: "custom",
      confirmCustomStack: true,
    });
    expect(customConfirmed.allowed).toBe(true);
    expect(customConfirmed.requiresConfirmation).toBe(false);
  });

  it("P1-3 + P2-3 + P2-4: boots real Golden App on auto port pool, proxies with LAN passcode, runs cross-Bot MCP calls, and reattaches detached process across Core Server restart", async () => {
    const dir = createTempDir("botvis-os-e2e-");
    const cp1 = createTestControlPlane(dir);
    const botAlpha = cp1.createBot({ name: "Bot Alpha", role: "worker" });
    const botBeta = cp1.createBot({ name: "Bot Beta", role: "worker" });

    // Occupy port 18000 to verify port pool skips busy ports automatically
    const blocker = NodeNet.createServer();
    await new Promise<void>((resolve) => blocker.listen(18000, "127.0.0.1", () => resolve()));

    try {
      const created = await cp1.managedSystems.createSystem({
        botId: botAlpha.id,
        slug: "crm-live",
        name: "CRM Live",
        lanExposed: true,
        lanPasscode: "secret-lan-99",
        mcpAccessPolicy: "workspace",
        autoStartNow: true,
      });

      const sys = created.system;
      expect(sys.status).toBe("running");
      expect(sys.pid).toBeGreaterThan(0);
      expect(sys.port).toBeGreaterThanOrEqual(18001);
      expect(sys.port).toBeLessThanOrEqual(18999);
      expect(sys.discoveredTools.map((t) => t.qualifiedName)).toContain(
        "app_crm_live__records_upsert",
      );

      // Track data_changed events emitted when MCP mutations run (P2-5 refresh bridge)
      const dataChangedEvents: Array<Record<string, unknown>> = [];
      cp1.subscribe((ev) => {
        if (ev.type === "managed_system.data_changed") {
          dataChangedEvents.push(ev.payload);
        }
      });

      // P2-4: Bot Beta (NOT the owner!) discovers & calls Bot Alpha's Managed System via global MCP bus!
      const betaTools = cp1.managedSystems.listAccessibleMcpTools(botBeta.id);
      expect(betaTools.some((t) => t.qualifiedName === "app_crm_live__records_upsert")).toBe(true);

      const upsertRes = await cp1.managedSystems.invokeMcpTool({
        toolName: "app_crm_live__records_upsert",
        arguments: { title: "Cross-Bot Deal", status: "active", amount: 4500 },
        callerBotId: botBeta.id,
      });
      expect(upsertRes.isError).toBe(false);
      expect(upsertRes.mutatesData).toBe(true);
      expect(dataChangedEvents).toHaveLength(1);
      expect(dataChangedEvents[0]?.appSlug).toBe("crm-live");

      const statsRes = await cp1.managedSystems.invokeMcpTool({
        appSlug: "crm-live",
        toolName: "records_stats",
        arguments: {},
        callerBotId: botBeta.id,
      });
      expect(statsRes.isError).toBe(false);
      expect(
        (statsRes.structuredContent as { totalCount: number; totalAmount: number }).totalCount,
      ).toBe(1);
      expect(
        (statsRes.structuredContent as { totalCount: number; totalAmount: number }).totalAmount,
      ).toBe(4500);

      // Enforce owner_only access policy blocks Bot Beta
      cp1.managedSystems.updateSystem(sys.id, { mcpAccessPolicy: "owner_only" });
      await expect(
        cp1.managedSystems.invokeMcpTool({
          appSlug: "crm-live",
          toolName: "records_list",
          callerBotId: botBeta.id,
        }),
      ).rejects.toThrow(/not authorized/i);
      cp1.managedSystems.updateSystem(sys.id, { mcpAccessPolicy: "workspace" });

      // P2-3: Unified Reverse Proxy (same-origin iframe headers + LAN passcode guard)
      const localUiRes = await cp1.managedSystems.proxyRequest({
        appSlug: "crm-live",
        method: "GET",
        subpath: "/",
        search: "",
        headers: {},
        remoteAddress: "127.0.0.1",
      });
      expect(localUiRes.status).toBe(200);
      expect(localUiRes.headers["content-security-policy"]).toBe("frame-ancestors 'self'");
      expect(Buffer.from(localUiRes.body).toString("utf8")).toContain("CRM Live");

      const lanNoPass = await cp1.managedSystems.proxyRequest({
        appSlug: "crm-live",
        method: "GET",
        subpath: "/api/records",
        search: "",
        headers: {},
        remoteAddress: "192.168.1.50",
      });
      expect(lanNoPass.status).toBe(401);

      const lanWithPass = await cp1.managedSystems.proxyRequest({
        appSlug: "crm-live",
        method: "GET",
        subpath: "/api/records",
        search: "",
        headers: { "x-botvis-app-passcode": "secret-lan-99" },
        remoteAddress: "192.168.1.50",
      });
      expect(lanWithPass.status).toBe(200);
      expect(Buffer.from(lanWithPass.body).toString("utf8")).toContain("Cross-Bot Deal");

      // P1-3: Simulate Core Server restart -> cp1.close() must NOT kill the detached child!
      const originalPid = sys.pid!;
      const originalPort = sys.port!;
      cp1.close();
      expect(isProcessAlive(originalPid)).toBe(true);

      // Start fresh Core Server instance against same dataDir and Reattach!
      const cp2 = createTestControlPlane(dir);
      const reattachResult = await cp2.managedSystems.reattachSurvivingProcesses();
      expect(reattachResult.reattachedIds).toContain(sys.id);

      const reattached = cp2.managedSystems.getSystem(sys.id)!;
      expect(reattached.status).toBe("running");
      expect(reattached.reattached).toBe(true);
      expect(reattached.pid).toBe(originalPid);
      expect(reattached.port).toBe(originalPort);
      expect(reattached.discoveredTools.length).toBeGreaterThanOrEqual(4);

      // Stop cleanly at end
      const stopped = await cp2.managedSystems.stopSystem(sys.id);
      expect(stopped.status).toBe("stopped");
      expect(isProcessAlive(originalPid)).toBe(false);
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });
});
