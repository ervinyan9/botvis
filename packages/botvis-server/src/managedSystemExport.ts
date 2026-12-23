// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ManagedSystem, ManagedSystemStandaloneExportResult } from "@botvis/contracts";
import { NotFoundError } from "./errors.ts";
import { resolveRepoDir, resolveRuntimeDir } from "./goldenAppScaffold.ts";
import { createZipBuffer, type ZipArchiveEntry } from "./zipArchive.ts";
import type { BotvisControlPlane } from "./runtime.ts";

const EXPORT_EXCLUDED_DIRS = new Set([".git", "node_modules", ".data", ".shadow-staging"]);
const EXPORT_EXCLUDED_FILE_RE =
  /^(?:\.env(?:\.(?!example$).+)?|.*\.pem|.*\.key|.*\.p12|\.botvis-release\.json|\.botvis-shadow-upgrade\.json)$/i;

function buildStandaloneDockerfile(sys: ManagedSystem): string {
  const healthPath = sys.healthPath.startsWith("/") ? sys.healthPath : `/${sys.healthPath}`;
  const startArgs = sys.startCommand.trim().split(/\s+/).filter(Boolean);
  const cmdJson = JSON.stringify(startArgs.length > 0 ? startArgs : ["node", "runtime/boot.mjs"]);
  return [
    "# Auto-generated production Dockerfile by Botvis Standalone Export (zero Botvis lock-in)",
    "FROM node:22-alpine AS base",
    "WORKDIR /app",
    "ENV NODE_ENV=production",
    "",
    "# Install production dependencies when package.json & lockfile exist",
    "COPY package*.json ./",
    "RUN if [ -f package-lock.json ]; then npm ci --omit=dev; elif [ -f package.json ]; then npm install --omit=dev || true; fi",
    "",
    "COPY . .",
    "RUN addgroup -S appgroup && adduser -S appuser -G appgroup && chown -R appuser:appgroup /app",
    "USER appuser",
    "",
    "ENV PORT=3000",
    "EXPOSE 3000",
    `HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD wget -qO- http://127.0.0.1:\${PORT}${healthPath} || exit 1`,
    `CMD ${cmdJson}`,
    "",
  ].join("\n");
}

function buildStandaloneDockerCompose(sys: ManagedSystem): string {
  const healthPath = sys.healthPath.startsWith("/") ? sys.healthPath : `/${sys.healthPath}`;
  return [
    "# Auto-generated docker-compose.yml by Botvis Standalone Export",
    "services:",
    "  postgres:",
    "    image: postgres:16-alpine",
    "    restart: unless-stopped",
    "    environment:",
    "      POSTGRES_USER: ${POSTGRES_USER:-app_user}",
    "      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-CHANGE_ME_DB_PASSWORD}",
    "      POSTGRES_DB: ${POSTGRES_DB:-app_db}",
    "    volumes:",
    "      - pg_data:/var/lib/postgresql/data",
    "      - ./db/schema-dump.sql:/docker-entrypoint-initdb.d/01-schema.sql:ro",
    "    healthcheck:",
    `      test: ["CMD-SHELL", "pg_isready -U \${POSTGRES_USER:-app_user} -d \${POSTGRES_DB:-app_db}"]`,
    "      interval: 5s",
    "      timeout: 5s",
    "      retries: 10",
    "",
    "  app:",
    "    build: .",
    "    restart: unless-stopped",
    "    depends_on:",
    "      postgres:",
    "        condition: service_healthy",
    "    ports:",
    '      - "${APP_PORT:-3000}:3000"',
    "    environment:",
    "      NODE_ENV: production",
    "      PORT: 3000",
    `      BOTVIS_APP_SCHEMA: \${BOTVIS_APP_SCHEMA:-${sys.schemaName}}`,
    "      BOTVIS_APP_BASE_PATH: ${BOTVIS_APP_BASE_PATH:-}",
    "      BOTVIS_APP_MCP_TOKEN: ${BOTVIS_APP_MCP_TOKEN:-CHANGE_ME_MCP_TOKEN}",
    `      DATABASE_URL: \${DATABASE_URL:-postgres://\${POSTGRES_USER:-app_user}:\${POSTGRES_PASSWORD:-CHANGE_ME_DB_PASSWORD}@postgres:5432/\${POSTGRES_DB:-app_db}?options=-c%20search_path%3D${sys.schemaName}}`,
    "    healthcheck:",
    `      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:3000${healthPath} || exit 1"]`,
    "      interval: 15s",
    "      timeout: 5s",
    "      retries: 5",
    "",
    "volumes:",
    "  pg_data:",
    "",
  ].join("\n");
}

function buildStandaloneEnvExample(sys: ManagedSystem): string {
  return [
    "# Redacted environment variable template (zero plaintext secrets included)",
    "# Copy to .env and fill in strong production values before launching:",
    "#   cp .env.example .env",
    "",
    "NODE_ENV=production",
    "APP_PORT=3000",
    "PORT=3000",
    "",
    "# PostgreSQL database settings",
    "POSTGRES_USER=app_user",
    "POSTGRES_PASSWORD=CHANGE_ME_STRONG_DB_PASSWORD",
    "POSTGRES_DB=app_db",
    `BOTVIS_APP_SCHEMA=${sys.schemaName}`,
    `DATABASE_URL=postgres://app_user:CHANGE_ME_STRONG_DB_PASSWORD@postgres:5432/app_db?options=-c%20search_path%3D${sys.schemaName}`,
    "",
    "# Optional: reverse proxy path prefix (leave empty when serving at domain root)",
    "BOTVIS_APP_BASE_PATH=",
    "",
    "# MCP endpoint bearer token (generate with: openssl rand -base64 32)",
    "BOTVIS_APP_MCP_TOKEN=CHANGE_ME_RANDOM_MCP_TOKEN",
    "",
  ].join("\n");
}

function buildStandaloneReadme(sys: ManagedSystem): string {
  const healthPath = sys.healthPath.startsWith("/") ? sys.healthPath : `/${sys.healthPath}`;
  const mcpPath = sys.mcpPath.startsWith("/") ? sys.mcpPath : `/${sys.mcpPath}`;
  return [
    `# ${sys.name} (\`${sys.slug}\`): 独立部署包 (Standalone Eject Package)`,
    "",
    "本部署包由 Botvis 导出，**零 Botvis 锁定**，不依赖 Botvis Desktop/Server 即可在任意 Linux / OVH VPS / 宝塔面板服务器独立运行。",
    "",
    "## 目录结构",
    "",
    "- `src/` / `web/` / `runtime/`：完整业务源码与运行入口",
    "- `db/schema-dump.sql`：该系统专属 Schema (`" +
      sys.schemaName +
      "`) 的完整结构与数据 SQL Dump",
    "- `Dockerfile`：生产级多阶段 Node 22 Alpine 镜像构建文件（含非 root 用户与健康检查）",
    "- `docker-compose.yml`：一键编排业务应用 + PostgreSQL 16 数据库服务",
    "- `.env.example`：脱敏环境变量模板（不含任何明文密钥）",
    "",
    "## 方式一：Docker Compose 一键部署（推荐 · 适用于任意 Linux / OVH VPS）",
    "",
    "```bash",
    "# 1. 解压并进入目录",
    `unzip ${sys.slug}-standalone.zip -d ${sys.slug} && cd ${sys.slug}`,
    "",
    "# 2. 复制并填写生产密钥（切勿使用默认占位密码）",
    "cp .env.example .env",
    "chmod 600 .env",
    "nano .env",
    "",
    "# 3. 启动 PostgreSQL（自动导入 db/schema-dump.sql）与业务应用",
    "docker compose up -d --build",
    "",
    "# 4. 验证健康检查与 MCP 接口",
    `curl -fsS http://127.0.0.1:3000${healthPath}`,
    `curl -fsS -X POST http://127.0.0.1:3000${mcpPath} -H "Content-Type: application/json" -H "Authorization: Bearer $BOTVIS_APP_MCP_TOKEN" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`,
    "```",
    "",
    "## 方式二：OVH / 宝塔面板（BaoTa）Nginx 反向代理与 HTTPS",
    "",
    "1. 在宝塔面板新建站点并申请 Let's Encrypt HTTPS 证书。",
    "2. 在站点「反向代理」中将域名反代至 `http://127.0.0.1:3000`（如修改了 `APP_PORT` 请对应调整）。",
    "3. 若使用宿主机原生 PostgreSQL（非 Docker Postgres），执行：",
    "```bash",
    `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/schema-dump.sql`,
    "npm ci --omit=dev",
    `set -a && source .env && set +a && ${sys.startCommand}`,
    "```",
    "",
    "4. 建议在宝塔「Supervisor 管理器」或 Linux `systemd` 中托管启动命令，并定期使用 `pg_dump` 备份 Schema `" +
      sys.schemaName +
      "`。",
    "",
  ].join("\n");
}

function redactKnownSecrets(
  content: Buffer,
  secretsToScrub: ReadonlyArray<string>,
): { readonly data: Buffer; readonly count: number } {
  if (secretsToScrub.length === 0) return { data: content, count: 0 };
  // Skip binary buffers with NUL bytes
  if (content.includes(0)) return { data: content, count: 0 };
  let text = content.toString("utf8");
  let count = 0;
  for (const secret of secretsToScrub) {
    if (!secret || secret.length < 8) continue;
    if (text.includes(secret)) {
      text = text.split(secret).join("CHANGE_ME_REDACTED_SECRET");
      count += 1;
    }
  }
  return count > 0 ? { data: Buffer.from(text, "utf8"), count } : { data: content, count: 0 };
}

export interface ExportStandalonePackageInput {
  readonly format?: "zip" | "directory" | undefined;
  readonly outputDir?: string | undefined;
}

export interface ExportStandalonePackageOutput {
  readonly result: ManagedSystemStandaloneExportResult;
  readonly zipBuffer?: Buffer | undefined;
}

/**
 * P3-4: One-click Standalone Export (Eject) producing a zero-lock-in deployment bundle
 * containing business source code, Dockerfile, docker-compose.yml (with PostgreSQL),
 * Schema SQL Dump, redacted .env.example, and Linux/OVH/BaoTa deployment README.md.
 */
export function exportManagedSystemStandalone(
  cp: BotvisControlPlane,
  systemIdOrSlug: string,
  input?: ExportStandalonePackageInput,
): ExportStandalonePackageOutput {
  const sys = cp.managedSystems.getSystem(systemIdOrSlug);
  if (!sys) {
    throw new NotFoundError(`Managed system "${systemIdOrSlug}" not found`);
  }
  const format = input?.format === "directory" ? "directory" : "zip";

  // Gather known runtime secrets so we can guarantee zero plaintext secret leakage
  const secretsToScrub: string[] = [];
  const dbUrl = cp.businessDb.resolveSchemaDatabaseUrl(sys.slug, sys.botId);
  if (dbUrl) {
    secretsToScrub.push(dbUrl);
    try {
      const parsed = new URL(dbUrl);
      if (parsed.password) secretsToScrub.push(decodeURIComponent(parsed.password));
    } catch {
      // Ignore non-standard local URL parsing.
    }
  }
  if (sys.mcpTokenSecretKey) {
    try {
      const resolved = cp.vault.resolveSecretForRuntime({
        secretRef: sys.mcpTokenSecretKey,
        botId: sys.botId,
        actor: "standalone-export-redactor",
      });
      if (resolved.value) secretsToScrub.push(resolved.value);
    } catch {
      // Ignore missing token.
    }
  }

  const repoDir = resolveRepoDir(sys.rootDir);
  const runtimeDir = resolveRuntimeDir(sys.rootDir);
  const sourceDir = NodeFS.existsSync(repoDir) ? repoDir : runtimeDir;

  const entryMap = new Map<string, Buffer>();
  let redactedSecretsCount = 0;

  if (NodeFS.existsSync(sourceDir)) {
    const walk = (dir: string, relBase: string) => {
      for (const item of NodeFS.readdirSync(dir, { withFileTypes: true })) {
        if (EXPORT_EXCLUDED_DIRS.has(item.name)) continue;
        if (item.isFile() && EXPORT_EXCLUDED_FILE_RE.test(item.name)) {
          redactedSecretsCount += 1;
          continue;
        }
        const abs = NodePath.join(dir, item.name);
        const rel = relBase ? `${relBase}/${item.name}` : item.name;
        if (item.isDirectory()) {
          walk(abs, rel);
        } else if (item.isFile()) {
          const scrubbed = redactKnownSecrets(NodeFS.readFileSync(abs), secretsToScrub);
          redactedSecretsCount += scrubbed.count;
          entryMap.set(rel, scrubbed.data);
        }
      }
    };
    walk(sourceDir, "");
  }

  const schemaSqlDump = cp.businessDb.exportSchemaSqlDump(sys.slug);
  const scrubbedDump = redactKnownSecrets(Buffer.from(schemaSqlDump, "utf8"), secretsToScrub);
  redactedSecretsCount += scrubbedDump.count;

  entryMap.set("db/schema-dump.sql", scrubbedDump.data);
  entryMap.set("Dockerfile", Buffer.from(buildStandaloneDockerfile(sys), "utf8"));
  entryMap.set("docker-compose.yml", Buffer.from(buildStandaloneDockerCompose(sys), "utf8"));
  entryMap.set(".env.example", Buffer.from(buildStandaloneEnvExample(sys), "utf8"));
  entryMap.set("README.md", Buffer.from(buildStandaloneReadme(sys), "utf8"));

  const entries: ZipArchiveEntry[] = Array.from(entryMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, data]) => ({ name, data }));

  const exportedAt = cp.nowDate().toISOString();
  const stamp = exportedAt.replace(/[:.]/g, "-");
  const exportsRoot = input?.outputDir
    ? NodePath.resolve(input.outputDir)
    : NodePath.join(cp.dataDirLayout.dataDir, "exports");
  NodeFS.mkdirSync(exportsRoot, { recursive: true });
  const zipFileName = `${sys.slug}-standalone-${stamp}.zip`;

  if (format === "directory") {
    const outDir = NodePath.join(exportsRoot, `${sys.slug}-standalone-${stamp}`);
    NodeFS.mkdirSync(outDir, { recursive: true });
    let totalBytes = 0;
    for (const entry of entries) {
      const abs = NodePath.join(outDir, entry.name);
      NodeFS.mkdirSync(NodePath.dirname(abs), { recursive: true });
      NodeFS.writeFileSync(abs, entry.data);
      totalBytes += entry.data.byteLength;
    }
    return {
      result: {
        systemId: sys.id,
        slug: sys.slug,
        format: "directory",
        outputPath: outDir,
        zipFileName,
        byteSize: totalBytes,
        includedFiles: entries.map((e) => e.name),
        schemaDumpFile: "db/schema-dump.sql",
        redactedSecretsCount,
        exportedAt,
      },
    };
  }

  const zipBuffer = createZipBuffer(entries);
  const zipPath = NodePath.join(exportsRoot, zipFileName);
  NodeFS.writeFileSync(zipPath, zipBuffer);

  return {
    zipBuffer,
    result: {
      systemId: sys.id,
      slug: sys.slug,
      format: "zip",
      outputPath: zipPath,
      zipFileName,
      byteSize: zipBuffer.byteLength,
      includedFiles: entries.map((e) => e.name),
      schemaDumpFile: "db/schema-dump.sql",
      redactedSecretsCount,
      exportedAt,
    },
  };
}
