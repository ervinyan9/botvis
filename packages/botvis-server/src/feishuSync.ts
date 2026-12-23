// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import type {
  BotAssetRecord,
  FeishuConnectorConfig,
  FeishuConnectorConfigPatch,
  FeishuSyncAssetResult,
} from "@botvis/contracts";
import type { BotvisControlPlane } from "./runtime.ts";

const META_FEISHU_CONFIG_KEY = "botvis.connector.feishu.v1";
export const VAULT_FEISHU_APP_SECRET_KEY = "botvis/feishu/app_secret";
export const VAULT_FEISHU_OAUTH_TOKEN_KEY = "botvis/feishu/oauth_access_token";
export const DEFAULT_FEISHU_OPEN_API_BASE = "https://open.feishu.cn";

interface StoredFeishuConfig {
  authMode: "app_credentials" | "oauth";
  appId: string;
  targetType: "bitable" | "docx";
  appToken: string;
  tableId: string;
  docToken: string;
  baseUrl: string;
  fieldMapping: FeishuConnectorConfig["fieldMapping"];
  updatedAt: string | null;
}

const DEFAULT_FIELD_MAPPING: FeishuConnectorConfig["fieldMapping"] = {
  titleField: "标题",
  kindField: "类型",
  contentField: "内容摘要",
  sourceUrlField: "来源链接",
  attachmentField: "附件",
};

function normalizeBaseUrl(raw?: string | null): string {
  const trimmed = raw?.trim();
  if (!trimmed) return DEFAULT_FEISHU_OPEN_API_BASE;
  try {
    const u = new URL(trimmed);
    if (u.protocol === "http:" || u.protocol === "https:") {
      return u.toString().replace(/\/+$/u, "");
    }
  } catch {
    // ignore invalid URL
  }
  return DEFAULT_FEISHU_OPEN_API_BASE;
}

function readStoredConfig(cp: BotvisControlPlane): StoredFeishuConfig {
  const raw = cp.store.getMeta(META_FEISHU_CONFIG_KEY);
  if (!raw) {
    return {
      authMode: "app_credentials",
      appId: "",
      targetType: "bitable",
      appToken: "",
      tableId: "",
      docToken: "",
      baseUrl: DEFAULT_FEISHU_OPEN_API_BASE,
      fieldMapping: { ...DEFAULT_FIELD_MAPPING },
      updatedAt: null,
    };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<StoredFeishuConfig>;
    return {
      authMode: parsed.authMode === "oauth" ? "oauth" : "app_credentials",
      appId: typeof parsed.appId === "string" ? parsed.appId : "",
      targetType: parsed.targetType === "docx" ? "docx" : "bitable",
      appToken: typeof parsed.appToken === "string" ? parsed.appToken : "",
      tableId: typeof parsed.tableId === "string" ? parsed.tableId : "",
      docToken: typeof parsed.docToken === "string" ? parsed.docToken : "",
      baseUrl: normalizeBaseUrl(parsed.baseUrl),
      fieldMapping: {
        ...DEFAULT_FIELD_MAPPING,
        ...parsed.fieldMapping,
      },
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
    };
  } catch {
    return {
      authMode: "app_credentials",
      appId: "",
      targetType: "bitable",
      appToken: "",
      tableId: "",
      docToken: "",
      baseUrl: DEFAULT_FEISHU_OPEN_API_BASE,
      fieldMapping: { ...DEFAULT_FIELD_MAPPING },
      updatedAt: null,
    };
  }
}

function resolveVaultValue(cp: BotvisControlPlane, key: string): string | null {
  const meta = cp.vault.getSecretMetadata(key);
  if (!meta) return null;
  try {
    return cp.vault.resolveSecretForRuntime({
      secretRef: `secret://${key}`,
      actor: "botvis.feishu",
      approved: true,
    }).value;
  } catch {
    return null;
  }
}

export function getFeishuConnectorConfig(cp: BotvisControlPlane): FeishuConnectorConfig {
  const stored = readStoredConfig(cp);
  const hasAppSecret = Boolean(cp.vault.getSecretMetadata(VAULT_FEISHU_APP_SECRET_KEY));
  const hasOAuthToken = Boolean(cp.vault.getSecretMetadata(VAULT_FEISHU_OAUTH_TOKEN_KEY));
  const authReady =
    stored.authMode === "oauth" ? hasOAuthToken : Boolean(stored.appId.trim() && hasAppSecret);
  const targetReady =
    stored.targetType === "docx"
      ? Boolean(stored.docToken.trim())
      : Boolean(stored.appToken.trim() && stored.tableId.trim());
  return {
    configured: authReady && targetReady,
    authMode: stored.authMode,
    appId: stored.appId,
    hasAppSecret,
    hasOAuthToken,
    targetType: stored.targetType,
    appToken: stored.appToken,
    tableId: stored.tableId,
    docToken: stored.docToken,
    baseUrl: stored.baseUrl,
    fieldMapping: stored.fieldMapping,
    updatedAt: stored.updatedAt,
  };
}

export function updateFeishuConnectorConfig(
  cp: BotvisControlPlane,
  patch: FeishuConnectorConfigPatch,
): FeishuConnectorConfig {
  const prev = readStoredConfig(cp);
  const nowIso = new Date().toISOString();

  if (patch.clearAppSecret) {
    const meta = cp.vault.getSecretMetadata(VAULT_FEISHU_APP_SECRET_KEY);
    if (meta) cp.vault.deleteSecret(meta.id);
  } else if (typeof patch.appSecret === "string" && patch.appSecret.trim()) {
    cp.vault.upsertSecret({
      key: VAULT_FEISHU_APP_SECRET_KEY,
      label: "Feishu App Secret (Botvis Connector)",
      value: patch.appSecret.trim(),
      kind: "api_key",
      scope: "global",
      requireApproval: false,
      actor: "botvis.feishu",
    });
  }

  if (patch.clearOAuthToken) {
    const meta = cp.vault.getSecretMetadata(VAULT_FEISHU_OAUTH_TOKEN_KEY);
    if (meta) cp.vault.deleteSecret(meta.id);
  } else if (typeof patch.oauthAccessToken === "string" && patch.oauthAccessToken.trim()) {
    cp.vault.upsertSecret({
      key: VAULT_FEISHU_OAUTH_TOKEN_KEY,
      label: "Feishu OAuth Access Token (Botvis Connector)",
      value: patch.oauthAccessToken.trim(),
      kind: "token",
      scope: "global",
      requireApproval: false,
      actor: "botvis.feishu",
    });
  }

  const next: StoredFeishuConfig = {
    authMode: patch.authMode ?? prev.authMode,
    appId: patch.appId !== undefined ? patch.appId.trim() : prev.appId,
    targetType: patch.targetType ?? prev.targetType,
    appToken: patch.appToken !== undefined ? patch.appToken.trim() : prev.appToken,
    tableId: patch.tableId !== undefined ? patch.tableId.trim() : prev.tableId,
    docToken: patch.docToken !== undefined ? patch.docToken.trim() : prev.docToken,
    baseUrl: patch.baseUrl !== undefined ? normalizeBaseUrl(patch.baseUrl) : prev.baseUrl,
    fieldMapping: {
      ...prev.fieldMapping,
      ...patch.fieldMapping,
    },
    updatedAt: nowIso,
  };
  cp.store.setMeta(META_FEISHU_CONFIG_KEY, JSON.stringify(next));
  return getFeishuConnectorConfig(cp);
}

export function buildFeishuOAuthStartUrl(
  cp: BotvisControlPlane,
  redirectUri = "botvis://connectors/feishu/callback",
): { readonly authorizeUrl: string; readonly state: string; readonly redirectUri: string } {
  const state = NodeCrypto.randomBytes(16).toString("hex");
  const webUrl = cp.gateway.getWebUrl();
  const url = new URL("/api/v1/oauth/connectors/feishu/start", `${webUrl}/`);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  return {
    authorizeUrl: url.toString(),
    state,
    redirectUri,
  };
}

async function parseFeishuJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : { rawText: text };
  } catch {
    return { rawText: text };
  }
}

async function acquireFeishuAccessToken(
  cp: BotvisControlPlane,
  cfg: FeishuConnectorConfig,
  fetchImpl: typeof fetch,
): Promise<string> {
  if (cfg.authMode === "oauth") {
    const oauthToken = resolveVaultValue(cp, VAULT_FEISHU_OAUTH_TOKEN_KEY);
    if (!oauthToken) {
      throw new Error(
        "未找到飞书 OAuth Token。请先在「设置 → 账号与连接器 → 飞书同步」完成授权，或切换为自建应用 App ID / App Secret。",
      );
    }
    return oauthToken;
  }

  const appSecret = resolveVaultValue(cp, VAULT_FEISHU_APP_SECRET_KEY);
  if (!cfg.appId.trim() || !appSecret) {
    throw new Error(
      "尚未配置飞书 App ID 或 App Secret。请前往「设置 → 账号与连接器 → 飞书同步」保存凭据后再同步。",
    );
  }

  const res = await fetchImpl(`${cfg.baseUrl}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      app_id: cfg.appId.trim(),
      app_secret: appSecret,
    }),
  });
  const payload = await parseFeishuJson(res);
  const code = typeof payload.code === "number" ? payload.code : res.ok ? 0 : res.status;
  const token =
    typeof payload.tenant_access_token === "string" ? payload.tenant_access_token.trim() : "";
  if (!res.ok || code !== 0 || !token) {
    const msg =
      typeof payload.msg === "string" && payload.msg.trim()
        ? payload.msg.trim()
        : `HTTP ${res.status}`;
    throw new Error(`获取飞书 tenant_access_token 失败（code=${code}）：${msg}`);
  }
  return token;
}

async function uploadMediaToFeishuDrive(input: {
  readonly baseUrl: string;
  readonly token: string;
  readonly appToken: string;
  readonly asset: BotAssetRecord;
  readonly bytes: Buffer;
  readonly filename: string;
  readonly mimeType: string;
  readonly fetchImpl: typeof fetch;
}): Promise<string> {
  const parentType = input.asset.kind === "image" ? "bitable_image" : "bitable_file";
  const form = new FormData();
  form.append("file_name", input.filename);
  form.append("parent_type", parentType);
  form.append("parent_node", input.appToken);
  form.append("size", String(input.bytes.byteLength));
  const blob = new Blob([new Uint8Array(input.bytes)], {
    type: input.mimeType || "application/octet-stream",
  });
  form.append("file", blob, input.filename);

  const res = await input.fetchImpl(`${input.baseUrl}/open-apis/drive/v1/medias/upload_all`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.token}`,
    },
    body: form,
  });
  const payload = await parseFeishuJson(res);
  const code = typeof payload.code === "number" ? payload.code : res.ok ? 0 : res.status;
  const data =
    payload.data && typeof payload.data === "object"
      ? (payload.data as Record<string, unknown>)
      : {};
  const fileToken = typeof data.file_token === "string" ? data.file_token.trim() : "";
  if (!res.ok || code !== 0 || !fileToken) {
    const msg =
      typeof payload.msg === "string" && payload.msg.trim()
        ? payload.msg.trim()
        : `HTTP ${res.status}`;
    throw new Error(`上传附件到飞书云盘失败（code=${code}）：${msg}`);
  }
  return fileToken;
}

export interface SyncAssetToFeishuOptions {
  readonly appToken?: string | undefined;
  readonly tableId?: string | undefined;
  readonly docToken?: string | undefined;
  readonly targetType?: "bitable" | "docx" | undefined;
  readonly note?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

/** Syncs a Bot Asset to Feishu Bitable or Cloud Doc via real Feishu Open APIs (B6). */
export async function syncAssetToFeishu(
  cp: BotvisControlPlane,
  assetId: string,
  options: SyncAssetToFeishuOptions = {},
): Promise<{ readonly asset: BotAssetRecord; readonly result: FeishuSyncAssetResult }> {
  const existing = cp.store.assets.getAsset(assetId);
  if (!existing) {
    throw new Error(`Asset "${assetId}" not found`);
  }

  const cfg = getFeishuConnectorConfig(cp);
  const targetType = options.targetType ?? cfg.targetType;
  const appToken = options.appToken?.trim() || cfg.appToken.trim();
  const tableId = options.tableId?.trim() || cfg.tableId.trim();
  const docToken = options.docToken?.trim() || cfg.docToken.trim();
  const fetchImpl = options.fetchImpl ?? cp.gateway.getFetchImpl();

  try {
    if (targetType === "bitable" && (!appToken || !tableId)) {
      throw new Error(
        "尚未配置飞书多维表格 appToken / tableId。请在「设置 → 账号与连接器 → 飞书同步」填入目标表格信息。",
      );
    }
    if (targetType === "docx" && !docToken) {
      throw new Error(
        "尚未配置飞书云文档 docToken。请在「设置 → 账号与连接器 → 飞书同步」填入目标云文档 Token。",
      );
    }

    const token = await acquireFeishuAccessToken(cp, cfg, fetchImpl);
    let fileToken: string | null = null;
    let recordId: string | null = null;
    let targetUrl: string;

    if (targetType === "bitable") {
      // Upload attachment if binary file exists locally
      const isMedia =
        existing.kind === "image" ||
        existing.kind === "video" ||
        existing.kind === "audio" ||
        existing.kind === "file";
      if (isMedia) {
        const assetBytes = cp.store.assets.readAssetBytes(existing);
        if (assetBytes) {
          fileToken = await uploadMediaToFeishuDrive({
            baseUrl: cfg.baseUrl,
            token,
            appToken,
            asset: existing,
            bytes: assetBytes.data,
            filename:
              assetBytes.filename ||
              `${existing.id}${NodePath.extname(existing.localPath ?? "") || ".bin"}`,
            mimeType: assetBytes.mimeType || existing.mimeType,
            fetchImpl,
          });
        }
      }

      const fm = cfg.fieldMapping;
      const fields: Record<string, unknown> = {
        [fm.titleField]: existing.title,
        [fm.kindField]: existing.kind,
      };
      const summaryText =
        existing.contentText?.trim() ||
        existing.previewText?.trim() ||
        options.note?.trim() ||
        `Botvis Asset (${existing.id})`;
      if (fm.contentField) {
        fields[fm.contentField] = summaryText.slice(0, 10_000);
      }
      if (fm.sourceUrlField && existing.sourceUrl) {
        fields[fm.sourceUrlField] = { link: existing.sourceUrl, text: existing.title };
      }
      if (fm.attachmentField && fileToken) {
        fields[fm.attachmentField] = [{ file_token: fileToken }];
      }

      const recRes = await fetchImpl(
        `${cfg.baseUrl}/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json; charset=utf-8",
          },
          body: JSON.stringify({ fields }),
        },
      );
      const recPayload = await parseFeishuJson(recRes);
      const code =
        typeof recPayload.code === "number" ? recPayload.code : recRes.ok ? 0 : recRes.status;
      const data =
        recPayload.data && typeof recPayload.data === "object"
          ? (recPayload.data as Record<string, unknown>)
          : {};
      const recordObj =
        data.record && typeof data.record === "object"
          ? (data.record as Record<string, unknown>)
          : {};
      recordId = typeof recordObj.record_id === "string" ? recordObj.record_id : null;
      if (!recRes.ok || code !== 0 || !recordId) {
        const msg =
          typeof recPayload.msg === "string" && recPayload.msg.trim()
            ? recPayload.msg.trim()
            : `HTTP ${recRes.status}`;
        throw new Error(`写入飞书多维表格记录失败（code=${code}）：${msg}`);
      }
      targetUrl =
        typeof recordObj.shared_url === "string" && recordObj.shared_url.trim()
          ? recordObj.shared_url.trim()
          : `https://feishu.cn/base/${encodeURIComponent(appToken)}?table=${encodeURIComponent(tableId)}&record=${encodeURIComponent(recordId)}`;
    } else {
      // Append block to Feishu Cloud Doc (docx)
      const contentLines = [
        `${existing.title} [${existing.kind}]`,
        existing.contentText?.trim() || existing.previewText?.trim() || "",
        existing.sourceUrl ? `Source: ${existing.sourceUrl}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const docRes = await fetchImpl(
        `${cfg.baseUrl}/open-apis/docx/v1/documents/${encodeURIComponent(docToken)}/blocks/${encodeURIComponent(docToken)}/children`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json; charset=utf-8",
          },
          body: JSON.stringify({
            children: [
              {
                block_type: 2,
                text: {
                  elements: [{ text_run: { content: contentLines.slice(0, 8_000) } }],
                },
              },
            ],
          }),
        },
      );
      const docPayload = await parseFeishuJson(docRes);
      const code =
        typeof docPayload.code === "number" ? docPayload.code : docRes.ok ? 0 : docRes.status;
      if (!docRes.ok || code !== 0) {
        const msg =
          typeof docPayload.msg === "string" && docPayload.msg.trim()
            ? docPayload.msg.trim()
            : `HTTP ${docRes.status}`;
        throw new Error(`写入飞书云文档失败（code=${code}）：${msg}`);
      }
      targetUrl = `https://feishu.cn/docx/${encodeURIComponent(docToken)}`;
    }

    const syncedAt = new Date().toISOString();
    const updated = cp.store.assets.updateAsset(assetId, {
      feishuSync: {
        status: "synced",
        targetUrl,
        syncedAt,
        note: fileToken
          ? `已同步至飞书并上传附件（file_token: ${fileToken}）`
          : `已同步至飞书${recordId ? `（record_id: ${recordId}）` : ""}`,
      },
    })!;
    cp.publishDomainEvent("asset", assetId, "asset.feishu_synced", {
      asset: updated,
      recordId,
      fileToken,
      targetUrl,
    });
    return {
      asset: updated,
      result: {
        ok: true,
        recordId,
        fileToken,
        targetUrl,
        error: null,
      },
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const failedAsset = cp.store.assets.updateAsset(assetId, {
      feishuSync: {
        status: "failed",
        targetUrl: existing.feishuSync.targetUrl ?? null,
        syncedAt: existing.feishuSync.syncedAt ?? null,
        note: errorMessage,
      },
    })!;
    cp.publishDomainEvent("asset", assetId, "asset.feishu_sync_failed", {
      asset: failedAsset,
      error: errorMessage,
    });
    return {
      asset: failedAsset,
      result: {
        ok: false,
        recordId: null,
        fileToken: null,
        targetUrl: null,
        error: errorMessage,
      },
    };
  }
}
