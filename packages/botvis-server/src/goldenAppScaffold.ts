// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type {
  BotvisAppManifest,
  ManagedSystemStack,
  ManagedSystemStackPolicyDecision,
} from "@botvis/contracts";
import { normalizeAppSlug, schemaNameForSlug } from "./businessDatabase.ts";
import { ValidationError } from "./errors.ts";

export const GOLDEN_STACK_ID: ManagedSystemStack = "botvis-golden-v1";

export const CUSTOM_STACK_WARNING_ZH =
  "自定义技术栈可能无法自动内嵌管理界面、自动适配反代路径或自动注册 /mcp 工具。请确认后再继续，并自行确保提供 /health 与 /mcp 契约。";
export const CUSTOM_STACK_WARNING_EN =
  "Custom stacks may not support automatic same-origin iframe embedding, proxy base paths, or automatic /mcp tool discovery. Confirm to proceed and implement /health and /mcp manually.";

export function evaluateManagedSystemStackPolicy(input: {
  readonly stack?: ManagedSystemStack | undefined;
  readonly confirmCustomStack?: boolean | undefined;
}): ManagedSystemStackPolicyDecision {
  const stack: ManagedSystemStack = input.stack === "custom" ? "custom" : GOLDEN_STACK_ID;
  if (stack === GOLDEN_STACK_ID) {
    return {
      allowed: true,
      requiresConfirmation: false,
      stack: GOLDEN_STACK_ID,
    };
  }
  const warning = `${CUSTOM_STACK_WARNING_ZH} (${CUSTOM_STACK_WARNING_EN})`;
  if (!input.confirmCustomStack) {
    return {
      allowed: false,
      requiresConfirmation: true,
      stack: "custom",
      warning,
    };
  }
  return {
    allowed: true,
    requiresConfirmation: false,
    stack: "custom",
    warning,
  };
}

export interface ScaffoldGoldenAppInput {
  readonly slug: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly targetDir: string;
  readonly lanExposed?: boolean | undefined;
  readonly autoStart?: boolean | undefined;
}

export interface ScaffoldGoldenAppResult {
  readonly rootDir: string;
  readonly manifest: BotvisAppManifest;
  readonly filesCreated: ReadonlyArray<string>;
}

/** Generates the official Botvis Golden App Stack (Hono + /mcp + React/Vite + Multi-Schema PG). */
export function scaffoldGoldenApp(input: ScaffoldGoldenAppInput): ScaffoldGoldenAppResult {
  const slug = normalizeAppSlug(input.slug);
  const name = input.name.trim();
  if (!name) {
    throw new ValidationError("Managed system 'name' is required");
  }
  const schema = schemaNameForSlug(slug);
  const rootDir = NodePath.resolve(input.targetDir);
  NodeFS.mkdirSync(rootDir, { recursive: true });

  const manifest: BotvisAppManifest = {
    slug,
    name,
    ...(input.description?.trim() ? { description: input.description.trim() } : {}),
    stack: GOLDEN_STACK_ID,
    schema,
    buildCommand: "npm run build",
    startCommand: "node runtime/boot.mjs",
    healthPath: "/health",
    mcpPath: "/mcp",
    lanExposed: Boolean(input.lanExposed),
    embeddable: true,
    autoStart: Boolean(input.autoStart),
  };

  const packageJson = {
    name: `botvis-app-${slug}`,
    version: "1.0.0",
    private: true,
    type: "module",
    scripts: {
      dev: "tsx watch src/server.ts",
      build: "tsc --noEmit && vite build web",
      start: "node runtime/boot.mjs",
    },
    dependencies: {
      hono: "^4.7.0",
      "@hono/node-server": "^1.13.7",
      pg: "^8.14.0",
      react: "^19.0.0",
      "react-dom": "^19.0.0",
    },
    devDependencies: {
      "@types/node": "^22.10.0",
      "@types/pg": "^8.11.10",
      "@types/react": "^19.0.0",
      "@types/react-dom": "^19.0.0",
      "@vitejs/plugin-react": "^4.3.4",
      tsx: "^4.19.0",
      typescript: "^5.7.0",
      vite: "^6.1.0",
    },
  };

  const tsconfigJson = {
    compilerOptions: {
      target: "ES2022",
      module: "NodeNext",
      moduleResolution: "NodeNext",
      jsx: "react-jsx",
      strict: true,
      esModuleInterop: true,
      skipLibCheck: true,
      noEmit: true,
    },
    include: ["src/**/*.ts", "web/src/**/*.ts", "web/src/**/*.tsx"],
  };

  const srcDbTs = `import { Pool } from "pg";

export const SCHEMA_NAME = ${JSON.stringify(schema)};

export function createDatabasePool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required");
  }
  return new Pool({ connectionString });
}

export async function ensureSchemaTables(pool: Pool): Promise<void> {
  await pool.query(\`
    CREATE TABLE IF NOT EXISTS records (
      id TEXT PRIMARY KEY,
      collection TEXT NOT NULL DEFAULT 'default',
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      amount DOUBLE PRECISION,
      payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  \`);
}
`;

  const srcMcpTs = `export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  mutatesData?: boolean;
}

export const GOLDEN_APP_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "records_list",
    description: "List business records in ${name} (${schema}) with optional collection/status filter.",
    inputSchema: {
      type: "object",
      properties: {
        collection: { type: "string" },
        status: { type: "string" },
        limit: { type: "integer", default: 50 },
      },
    },
    mutatesData: false,
  },
  {
    name: "records_upsert",
    description: "Create or update a business record in ${name} (${schema}).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        collection: { type: "string", default: "default" },
        title: { type: "string" },
        status: { type: "string", default: "active" },
        amount: { type: "number" },
        payload: { type: "object" },
      },
      required: ["title"],
    },
    mutatesData: true,
  },
  {
    name: "records_stats",
    description: "Aggregate record counts and total amounts grouped by status and collection.",
    inputSchema: {
      type: "object",
      properties: {
        collection: { type: "string" },
      },
    },
    mutatesData: false,
  },
  {
    name: "records_delete",
    description: "Delete a business record by ID from ${name}.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
      },
      required: ["id"],
    },
    mutatesData: true,
  },
];
`;

  const srcServerTs = `import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { createDatabasePool, ensureSchemaTables } from "./db.js";
import { GOLDEN_APP_MCP_TOOLS } from "./mcp.js";

const app = new Hono();
const pool = createDatabasePool();
const mcpToken = process.env.BOTVIS_APP_MCP_TOKEN ?? "";
const basePath = (process.env.BOTVIS_APP_BASE_PATH ?? "").replace(/\\/+$/, "");

app.get("/health", (c) =>
  c.json({ ok: true, slug: ${JSON.stringify(slug)}, schema: ${JSON.stringify(schema)}, basePath }),
);

app.get("/api/records", async (c) => {
  const { rows } = await pool.query("SELECT * FROM records ORDER BY updated_at DESC LIMIT 200");
  return c.json({ records: rows });
});

app.post("/api/records", async (c) => {
  const body = (await c.req.json()) as Record<string, unknown>;
  const id = typeof body.id === "string" && body.id ? body.id : crypto.randomUUID();
  const title = String(body.title ?? "").trim();
  if (!title) return c.json({ error: "title is required" }, 400);
  const collection = String(body.collection ?? "default");
  const status = String(body.status ?? "active");
  const amount = typeof body.amount === "number" ? body.amount : null;
  const payload = body.payload ?? {};
  await pool.query(
    \`INSERT INTO records (id, collection, title, status, amount, payload_json, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, NOW())
     ON CONFLICT (id) DO UPDATE SET
       collection = EXCLUDED.collection,
       title = EXCLUDED.title,
       status = EXCLUDED.status,
       amount = EXCLUDED.amount,
       payload_json = EXCLUDED.payload_json,
       updated_at = NOW()\`,
    [id, collection, title, status, amount, JSON.stringify(payload)],
  );
  return c.json({ ok: true, id }, 201);
});

app.post("/mcp", async (c) => {
  const auth = c.req.header("authorization") ?? "";
  const token = c.req.header("x-botvis-mcp-token") ?? auth.replace(/^Bearer\\s+/i, "");
  if (mcpToken && token !== mcpToken) {
    return c.json({ jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized" } }, 401);
  }
  const req = (await c.req.json()) as { id?: unknown; method?: string; params?: Record<string, unknown> };
  if (req.method === "initialize") {
    return c.json({
      jsonrpc: "2.0",
      id: req.id ?? null,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: ${JSON.stringify(`botvis-app-${slug}`)}, version: "1.0.0" },
      },
    });
  }
  if (req.method === "tools/list") {
    return c.json({ jsonrpc: "2.0", id: req.id ?? null, result: { tools: GOLDEN_APP_MCP_TOOLS } });
  }
  return c.json({ jsonrpc: "2.0", id: req.id ?? null, error: { code: -32601, message: "Method not implemented" } }, 400);
});

async function main() {
  await ensureSchemaTables(pool);
  const port = Number(process.env.PORT ?? 18000);
  serve({ fetch: app.fetch, hostname: "127.0.0.1", port });
}

void main();
`;

  const viteConfigTs = `import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const basePath = process.env.BOTVIS_APP_BASE_PATH
  ? \`\${process.env.BOTVIS_APP_BASE_PATH.replace(/\\/+$/, "")}/\`
  : "./";

export default defineConfig({
  root: "web",
  base: basePath,
  plugins: [react()],
  build: {
    outDir: "../dist/web",
    emptyOutDir: true,
  },
});
`;

  const webIndexHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${name}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/App.tsx"></script>
  </body>
</html>
`;

  const webAppTsx = `import { useEffect, useState } from "react";

interface BusinessRecord {
  id: string;
  collection: string;
  title: string;
  status: string;
  amount: number | null;
  updated_at: string;
}

const BASE_PATH = (
  (window as unknown as { __BOTVIS_APP_BASE_PATH__?: string }).__BOTVIS_APP_BASE_PATH__ ?? ""
).replace(/\\/+$/, "");

export function App() {
  const [records, setRecords] = useState<BusinessRecord[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const loadRecords = async () => {
    const res = await fetch(\`\${BASE_PATH}/api/records\`);
    if (!res.ok) return;
    const data = (await res.json()) as { records?: BusinessRecord[] };
    setRecords(data.records ?? []);
  };

  useEffect(() => {
    void loadRecords();
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === "botvis:refresh-data") {
        void loadRecords();
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const sendSelectedToAi = () => {
    const picked = records.filter((r) => selectedIds.includes(r.id));
    window.parent.postMessage(
      {
        type: "botvis:send-to-ai",
        appSlug: ${JSON.stringify(slug)},
        records: picked,
        summary: \`Selected \${picked.length} record(s) from ${name}\`,
      },
      window.location.origin,
    );
  };

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: 16 }}>
      <h1>${name}</h1>
      <button type="button" onClick={sendSelectedToAi} disabled={selectedIds.length === 0}>
        Send selected to AI ({selectedIds.length})
      </button>
      <ul>
        {records.map((r) => (
          <li key={r.id}>
            <label>
              <input
                type="checkbox"
                checked={selectedIds.includes(r.id)}
                onChange={(e) =>
                  setSelectedIds((prev) =>
                    e.target.checked ? [...prev, r.id] : prev.filter((id) => id !== r.id),
                  )
                }
              />
              {" "}{r.title} [{r.status}]
            </label>
          </li>
        ))}
      </ul>
    </main>
  );
}
`;

  // Zero-dependency runnable Node boot server implementing the exact same Golden App contract:
  // /health, /mcp (Streamable HTTP JSON-RPC 2.0 + BOTVIS_APP_MCP_TOKEN auth), /api/records,
  // and embedded same-origin Management UI with BOTVIS_APP_BASE_PATH + postMessage bridge!
  const runtimeBootMjs = `import * as http from "node:http";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import * as sqlite from "node:sqlite";

const SLUG = ${JSON.stringify(slug)};
const APP_NAME = ${JSON.stringify(name)};
const SCHEMA_NAME = ${JSON.stringify(schema)};
const PORT = Number(process.env.PORT || 18000);
const BASE_PATH = (process.env.BOTVIS_APP_BASE_PATH || "").replace(/\\/+$/, "");
const MCP_TOKEN = process.env.BOTVIS_APP_MCP_TOKEN || "";
const DATABASE_URL = process.env.DATABASE_URL || "";

function resolveSqlitePath() {
  if (DATABASE_URL.startsWith("botvis-local-pg://")) {
    try {
      const parsed = new URL(DATABASE_URL);
      const sp = parsed.searchParams.get("sqlite_path");
      if (sp) return sp;
    } catch {}
  }
  return path.join(process.cwd(), ".data", \`\${SCHEMA_NAME}.sqlite\`);
}

const dbPath = resolveSqlitePath();
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new sqlite.DatabaseSync(dbPath);
db.exec(\`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS records (
    id TEXT PRIMARY KEY,
    collection TEXT NOT NULL DEFAULT 'default',
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    amount REAL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
\`);

const TOOLS = [
  {
    name: "records_list",
    description: \`List records in \${APP_NAME} (\${SCHEMA_NAME})\`,
    inputSchema: {
      type: "object",
      properties: {
        collection: { type: "string" },
        status: { type: "string" },
        limit: { type: "integer" },
      },
    },
    mutatesData: false,
  },
  {
    name: "records_upsert",
    description: \`Create or update a business record in \${APP_NAME}\`,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        collection: { type: "string" },
        title: { type: "string" },
        status: { type: "string" },
        amount: { type: "number" },
        payload: { type: "object" },
      },
      required: ["title"],
    },
    mutatesData: true,
  },
  {
    name: "records_stats",
    description: \`Compute aggregate counts and amounts across records in \${APP_NAME}\`,
    inputSchema: {
      type: "object",
      properties: {
        collection: { type: "string" },
      },
    },
    mutatesData: false,
  },
  {
    name: "records_delete",
    description: \`Delete a record by id in \${APP_NAME}\`,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
      },
      required: ["id"],
    },
    mutatesData: true,
  },
];

function listRecords(args = {}) {
  const clauses = [];
  const params = [];
  if (args.collection) {
    clauses.push("collection = ?");
    params.push(String(args.collection));
  }
  if (args.status) {
    clauses.push("status = ?");
    params.push(String(args.status));
  }
  const where = clauses.length ? \`WHERE \${clauses.join(" AND ")}\` : "";
  const limit = Math.max(1, Math.min(500, Number(args.limit || 100)));
  params.push(limit);
  return db
    .prepare(\`SELECT * FROM records \${where} ORDER BY updated_at DESC LIMIT ?\`)
    .all(...params)
    .map((row) => ({
      ...row,
      payload: (() => {
        try {
          return JSON.parse(String(row.payload_json || "{}"));
        } catch {
          return {};
        }
      })(),
    }));
}

function upsertRecord(args = {}) {
  const title = String(args.title || "").trim();
  if (!title) throw new Error("Field 'title' is required");
  const now = new Date().toISOString();
  const id = args.id ? String(args.id) : \`rec_\${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}\`;
  const collection = String(args.collection || "default");
  const status = String(args.status || "active");
  const amount = args.amount !== undefined && args.amount !== null && args.amount !== "" ? Number(args.amount) : null;
  const payloadJson = JSON.stringify(args.payload && typeof args.payload === "object" ? args.payload : {});
  db.prepare(\`
    INSERT INTO records (id, collection, title, status, amount, payload_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      collection = excluded.collection,
      title = excluded.title,
      status = excluded.status,
      amount = excluded.amount,
      payload_json = excluded.payload_json,
      updated_at = excluded.updated_at
  \`).run(id, collection, title, status, Number.isFinite(amount) ? amount : null, payloadJson, now, now);
  return db.prepare("SELECT * FROM records WHERE id = ?").get(id);
}

function statsRecords(args = {}) {
  const rows = listRecords({ collection: args.collection, limit: 500 });
  const byStatus = {};
  let totalAmount = 0;
  for (const r of rows) {
    const st = String(r.status || "active");
    byStatus[st] = (byStatus[st] || 0) + 1;
    if (typeof r.amount === "number" && Number.isFinite(r.amount)) totalAmount += r.amount;
  }
  return { totalCount: rows.length, totalAmount, byStatus, schema: SCHEMA_NAME };
}

function deleteRecord(args = {}) {
  const id = String(args.id || "").trim();
  if (!id) throw new Error("Field 'id' is required");
  const res = db.prepare("DELETE FROM records WHERE id = ?").run(id);
  return { deleted: Number(res.changes || 0) > 0, id };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 5 * 1024 * 1024) reject(new Error("Body too large"));
    });
    req.on("end", () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(body);
}

function renderHtml() {
  const safeBase = JSON.stringify(BASE_PATH);
  const safeSlug = JSON.stringify(SLUG);
  const safeName = JSON.stringify(APP_NAME);
  return \`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>\${APP_NAME}</title>
  <style>
    :root { color-scheme: light dark; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    body { margin: 0; padding: 16px; background: var(--botvis-bg, #0f1115); color: var(--botvis-fg, #e6e8ec); }
    .card { border: 1px solid rgba(148,163,184,0.22); border-radius: 10px; padding: 14px; background: rgba(148,163,184,0.06); }
    .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    input, select, button { font: inherit; font-size: 13px; border-radius: 6px; padding: 6px 10px; border: 1px solid rgba(148,163,184,0.3); background: transparent; color: inherit; }
    button { cursor: pointer; background: #2563eb; color: #fff; border-color: #2563eb; }
    button.secondary { background: transparent; color: inherit; border-color: rgba(148,163,184,0.35); }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
    th, td { text-align: left; padding: 8px; border-bottom: 1px solid rgba(148,163,184,0.18); }
  </style>
</head>
<body>
  <div class="card">
    <div class="row" style="justify-content: space-between; margin-bottom: 12px;">
      <div>
        <h2 style="margin: 0; font-size: 16px;">\${APP_NAME}</h2>
        <div style="font-size: 12px; opacity: 0.7;">Schema: \${SCHEMA_NAME} · Golden Stack</div>
      </div>
      <div class="row">
        <button id="sendAiBtn" disabled>发给 AI 处理 (0)</button>
        <button id="refreshBtn" class="secondary">刷新</button>
      </div>
    </div>
    <form id="addForm" class="row">
      <input id="titleInput" placeholder="输入新记录标题..." required style="flex:1; min-width: 160px;" />
      <input id="amountInput" type="number" step="0.01" placeholder="金额/数值" style="width: 110px;" />
      <select id="statusInput">
        <option value="active">active</option>
        <option value="pending">pending</option>
        <option value="done">done</option>
      </select>
      <button type="submit">新增记录</button>
    </form>
    <table>
      <thead><tr><th style="width:32px;"></th><th>标题</th><th>状态</th><th>数值</th><th>更新时间</th></tr></thead>
      <tbody id="tbody"></tbody>
    </table>
  </div>
  <script>
    const BASE = \${safeBase};
    const SLUG = \${safeSlug};
    const APP_NAME = \${safeName};
    let records = [];
    const selected = new Set();

    async function load() {
      const res = await fetch(BASE + "/api/records", { cache: "no-store" });
      const data = await res.json();
      records = data.records || [];
      render();
    }

    function render() {
      const tbody = document.getElementById("tbody");
      tbody.innerHTML = "";
      for (const rec of records) {
        const tr = document.createElement("tr");
        const checked = selected.has(rec.id) ? "checked" : "";
        tr.innerHTML =
          '<td><input type="checkbox" data-id="' + String(rec.id) + '" ' + checked + ' /></td>' +
          '<td>' + String(rec.title || "") + '</td>' +
          '<td>' + String(rec.status || "") + '</td>' +
          '<td>' + (rec.amount ?? "-") + '</td>' +
          '<td>' + String(rec.updated_at || "").slice(0, 19) + '</td>';
        tbody.appendChild(tr);
      }
      tbody.querySelectorAll("input[type=checkbox]").forEach((cb) => {
        cb.addEventListener("change", (e) => {
          const id = e.target.getAttribute("data-id");
          if (e.target.checked) selected.add(id); else selected.delete(id);
          updateBtn();
        });
      });
      updateBtn();
    }

    function updateBtn() {
      const btn = document.getElementById("sendAiBtn");
      btn.disabled = selected.size === 0;
      btn.textContent = "发给 AI 处理 (" + selected.size + ")";
    }

    document.getElementById("addForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = document.getElementById("titleInput").value.trim();
      const amountRaw = document.getElementById("amountInput").value;
      const status = document.getElementById("statusInput").value;
      if (!title) return;
      await fetch(BASE + "/api/records", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, status, amount: amountRaw ? Number(amountRaw) : null }),
      });
      document.getElementById("titleInput").value = "";
      document.getElementById("amountInput").value = "";
      await load();
    });

    document.getElementById("refreshBtn").addEventListener("click", () => void load());
    document.getElementById("sendAiBtn").addEventListener("click", () => {
      const picked = records.filter((r) => selected.has(r.id));
      window.parent.postMessage({
        type: "botvis:send-to-ai",
        appSlug: SLUG,
        records: picked,
        summary: "从「" + APP_NAME + "」选中了 " + picked.length + " 条记录，请帮我分析或处理",
      }, window.location.origin);
    });

    window.addEventListener("message", (event) => {
      if (event.origin !== window.location.origin) return;
      if (event.data && event.data.type === "botvis:refresh-data") {
        void load();
      }
    });

    void load();
  </script>
</body>
</html>\`;
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || "/", \`http://127.0.0.1:\${PORT}\`);
    const pathname = reqUrl.pathname;

    if (req.method === "GET" && pathname === "/health") {
      return sendJson(res, 200, { ok: true, slug: SLUG, schema: SCHEMA_NAME, pid: process.pid, port: PORT });
    }

    if (req.method === "GET" && pathname === "/api/records") {
      return sendJson(res, 200, { records: listRecords(Object.fromEntries(reqUrl.searchParams.entries())) });
    }

    if (req.method === "POST" && pathname === "/api/records") {
      const body = await readJsonBody(req);
      const record = upsertRecord(body);
      return sendJson(res, 201, { ok: true, record });
    }

    if (req.method === "DELETE" && pathname.startsWith("/api/records/")) {
      const id = decodeURIComponent(pathname.slice("/api/records/".length));
      return sendJson(res, 200, deleteRecord({ id }));
    }

    if (req.method === "POST" && pathname === "/mcp") {
      const authHeader = String(req.headers["authorization"] || "");
      const headerToken = String(req.headers["x-botvis-mcp-token"] || authHeader.replace(/^Bearer\\s+/i, ""));
      if (MCP_TOKEN && headerToken !== MCP_TOKEN) {
        return sendJson(res, 401, {
          jsonrpc: "2.0",
          error: { code: -32001, message: "Unauthorized MCP token" },
        });
      }
      const rpc = await readJsonBody(req);
      const rpcId = rpc.id ?? null;
      if (rpc.method === "initialize") {
        return sendJson(res, 200, {
          jsonrpc: "2.0",
          id: rpcId,
          result: {
            protocolVersion: "2025-03-26",
            capabilities: { tools: {} },
            serverInfo: { name: \`botvis-app-\${SLUG}\`, version: "1.0.0" },
          },
        });
      }
      if (rpc.method === "tools/list") {
        return sendJson(res, 200, {
          jsonrpc: "2.0",
          id: rpcId,
          result: { tools: TOOLS },
        });
      }
      if (rpc.method === "tools/call") {
        const name = String(rpc.params?.name || "");
        const args = (rpc.params?.arguments && typeof rpc.params.arguments === "object") ? rpc.params.arguments : {};
        let output;
        if (name === "records_list") output = { records: listRecords(args) };
        else if (name === "records_upsert") output = { record: upsertRecord(args) };
        else if (name === "records_stats") output = statsRecords(args);
        else if (name === "records_delete") output = deleteRecord(args);
        else {
          return sendJson(res, 200, {
            jsonrpc: "2.0",
            id: rpcId,
            error: { code: -32601, message: \`Unknown tool "\${name}"\` },
          });
        }
        return sendJson(res, 200, {
          jsonrpc: "2.0",
          id: rpcId,
          result: {
            content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
            structuredContent: output,
          },
        });
      }
      return sendJson(res, 200, {
        jsonrpc: "2.0",
        id: rpcId,
        error: { code: -32601, message: \`Unsupported MCP method "\${rpc.method}"\` },
      });
    }

    if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      return res.end(renderHtml());
    }

    sendJson(res, 404, { error: "Not Found", pathname });
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(\`[botvis-golden-app:\${SLUG}] listening on http://127.0.0.1:\${PORT} (schema=\${SCHEMA_NAME})\`);
});
`;

  const files: ReadonlyArray<readonly [string, string]> = [
    ["botvis-app.json", `${JSON.stringify(manifest, null, 2)}\n`],
    ["package.json", `${JSON.stringify(packageJson, null, 2)}\n`],
    ["tsconfig.json", `${JSON.stringify(tsconfigJson, null, 2)}\n`],
    ["src/db.ts", srcDbTs],
    ["src/mcp.ts", srcMcpTs],
    ["src/server.ts", srcServerTs],
    ["web/vite.config.ts", viteConfigTs],
    ["web/index.html", webIndexHtml],
    ["web/src/App.tsx", webAppTsx],
    ["runtime/boot.mjs", runtimeBootMjs],
  ];

  const filesCreated: string[] = [];
  for (const [relPath, content] of files) {
    const absPath = NodePath.join(rootDir, relPath);
    NodeFS.mkdirSync(NodePath.dirname(absPath), { recursive: true });
    NodeFS.writeFileSync(absPath, content, "utf8");
    filesCreated.push(relPath);
  }

  return { rootDir, manifest, filesCreated };
}

export function buildGoldenStackAndSystemsGuidance(input: {
  readonly botId: string | null;
  readonly accessibleSystems: ReadonlyArray<{
    readonly slug: string;
    readonly name: string;
    readonly status: string;
    readonly ownerBotId: string;
    readonly toolCount: number;
  }>;
}): string {
  const systemLines =
    input.accessibleSystems.length > 0
      ? [
          "Accessible Managed Systems in this workspace (callable across Bots via `botvis_app_list_tools` / `botvis_app_call_tool`):",
          ...input.accessibleSystems
            .slice(0, 12)
            .map(
              (sys) =>
                `- ${sys.name} (slug: ${sys.slug}, status: ${sys.status}, owner: ${sys.ownerBotId}, tools: ${sys.toolCount})`,
            ),
        ]
      : ["No Managed Systems are currently running in this workspace."];

  return [
    "[Botvis Managed Systems & Golden App Stack (关联系统与黄金技术栈规范)]",
    '- When building or linking a business web system for a Bot (ERP, CRM, inventory, dashboard, data tracker, etc.), ALWAYS default to the official Golden Stack (`stack: "botvis-golden-v1"`: Node.js + TypeScript + Hono REST & `/mcp` Streamable HTTP MCP Server + `/health` + React/Vite respecting `BOTVIS_APP_BASE_PATH` + Multi-Schema PostgreSQL `DATABASE_URL`). Business functionality is unrestricted; only the platform chassis is standardized for zero-conflict embedding and cross-Bot MCP interoperability.',
    `- Only allow \`stack: "custom"\` if the user explicitly insists after warning them: "${CUSTOM_STACK_WARNING_ZH}".`,
    "- Use `botvis_app_list_tools` to discover tools exposed by any authorized Managed System in this workspace, and `botvis_app_call_tool` (passing `appSlug` + `toolName` or qualified `app_<slug>__<toolName>`) to read/write/aggregate business data across Bots.",
    ...systemLines,
  ].join("\n");
}
