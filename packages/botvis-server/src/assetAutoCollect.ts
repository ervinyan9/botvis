// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { AssetHubMediaType, BotAssetKind, BotAssetRecord } from "@botvis/contracts";
import { DEFAULT_STAGING_RETENTION_DAYS } from "@botvis/execution";
import type { BotvisControlPlane } from "./runtime.ts";

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg)(?:$|[?#])/i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)(?:$|[?#])/i;
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|flac|m4a)(?:$|[?#])/i;
const DOCUMENT_EXT_RE = /\.(pdf|docx?|xlsx?|pptx?|csv)(?:$|[?#])/i;

const MARKDOWN_LINK_RE = /(!?)\[([^\]]*)\]\(([^)\s]+)\)/g;

export function inferAssetKindFromPathOrUrl(
  target: string,
  isImageBang = false,
): BotAssetKind | null {
  if (isImageBang || IMAGE_EXT_RE.test(target)) return "image";
  if (VIDEO_EXT_RE.test(target)) return "video";
  if (AUDIO_EXT_RE.test(target)) return "audio";
  if (DOCUMENT_EXT_RE.test(target)) return "document";
  return null;
}

export function inferMimeFromUrl(target: string, kind: BotAssetKind): string {
  const lower = target.toLowerCase();
  if (lower.includes(".jpg") || lower.includes(".jpeg")) return "image/jpeg";
  if (lower.includes(".webp")) return "image/webp";
  if (lower.includes(".gif")) return "image/gif";
  if (lower.includes(".svg")) return "image/svg+xml";
  if (lower.includes(".png")) return "image/png";
  if (lower.includes(".webm")) return "video/webm";
  if (lower.includes(".mov")) return "video/quicktime";
  if (lower.includes(".m4v") || lower.includes(".mp4")) return "video/mp4";
  if (lower.includes(".wav")) return "audio/wav";
  if (lower.includes(".flac")) return "audio/flac";
  if (lower.includes(".ogg")) return "audio/ogg";
  if (lower.includes(".m4a")) return "audio/mp4";
  if (lower.includes(".mp3")) return "audio/mpeg";
  if (lower.includes(".pdf")) return "application/pdf";
  if (lower.includes(".docx")) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  if (lower.includes(".doc")) return "application/msword";
  if (lower.includes(".xlsx")) {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  if (lower.includes(".xls")) return "application/vnd.ms-excel";
  if (lower.includes(".pptx")) {
    return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  }
  if (lower.includes(".ppt")) return "application/vnd.ms-powerpoint";
  if (lower.includes(".csv")) return "text/csv; charset=utf-8";
  switch (kind) {
    case "image":
      return "image/png";
    case "video":
      return "video/mp4";
    case "audio":
      return "audio/mpeg";
    case "document":
      return "application/pdf";
    case "markdown":
      return "text/markdown; charset=utf-8";
    case "copy":
      return "text/plain; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}

export function computeStagingExpiresAt(cp: BotvisControlPlane, now = new Date()): string {
  const days = cp.assetHub.getSettings().stagingRetentionDays || DEFAULT_STAGING_RETENTION_DAYS;
  return new Date(now.getTime() + Math.max(1, Math.trunc(days)) * 86_400_000).toISOString();
}

function toHubMediaType(kind: BotAssetKind): AssetHubMediaType {
  switch (kind) {
    case "image":
      return "image";
    case "video":
      return "video";
    case "audio":
      return "audio";
    default:
      return "document";
  }
}

/**
 * Mirrors a permanently saved BotAsset into the unified Local Asset Hub store (when enabled)
 * so it appears immediately under Permanent Assets, Content Packages, and the extension API.
 */
export function syncSavedBotAssetToHub(
  cp: BotvisControlPlane,
  asset: BotAssetRecord,
): BotAssetRecord {
  if (asset.lifecycle !== "saved") return asset;
  const hubStore = cp.assetHub.getStore();
  if (!hubStore) return asset;

  if (asset.hubAssetId && hubStore.getAsset(asset.hubAssetId)) {
    return asset;
  }

  const bytes = cp.store.assets.readAssetBytes(asset);
  if (!bytes) {
    return asset;
  }

  try {
    const savedHubAsset = hubStore.saveAsset({
      scope: "public",
      title: asset.title,
      asset_category:
        asset.kind === "document" || asset.kind === "markdown" ? "document" : "final_creative",
      media_type: toHubMediaType(asset.kind),
      mime_type: bytes.mimeType,
      original_filename: bytes.filename,
      content_buffer: bytes.data,
      tags: asset.tags.filter((t) => t !== "auto-collected"),
      status: "approved",
      origin_type: "ai_generated",
      metadata: {
        botvisAssetId: asset.id,
        botId: asset.botId,
        conversationId: asset.conversationId,
        messageId: asset.messageId,
        modelCode: asset.modelCode,
        capabilityCode: asset.capabilityCode,
        sourceUrl: asset.sourceUrl,
      },
    });
    const updated = cp.store.assets.updateAsset(asset.id, { hubAssetId: savedHubAsset.id });
    return updated ?? asset;
  } catch {
    return asset;
  }
}

export function unlinkSyncedHubAsset(cp: BotvisControlPlane, hubAssetId: string | null): void {
  if (!hubAssetId) return;
  const hubStore = cp.assetHub.getStore();
  if (!hubStore) return;
  try {
    hubStore.deleteAsset(hubAssetId);
  } catch {
    // Best-effort mirror cleanup.
  }
}

export interface CollectAssetsFromMessageInput {
  readonly botId: string | null;
  readonly conversationId: string | null;
  readonly messageId: string | null;
  readonly runId?: string | null | undefined;
  readonly text: string;
}

/**
 * Stages media and office document links from a completed assistant message into Pending Archive.
 * Plain Markdown chat replies are intentionally skipped unless explicitly saved by the user.
 */
export function collectAssetsFromAssistantText(
  cp: BotvisControlPlane,
  input: CollectAssetsFromMessageInput,
): BotAssetRecord[] {
  const text = input.text.trim();
  if (!text) return [];

  const collected: BotAssetRecord[] = [];
  const seenTargets = new Set<string>();
  const expiresAt = computeStagingExpiresAt(cp);

  for (const match of text.matchAll(MARKDOWN_LINK_RE)) {
    const isBang = match[1] === "!";
    const label = (match[2] ?? "").trim();
    const rawTarget = (match[3] ?? "").trim().replace(/^<|>$/g, "");
    if (!rawTarget || seenTargets.has(rawTarget)) continue;

    const kind = inferAssetKindFromPathOrUrl(rawTarget, isBang);
    if (!kind) continue;
    seenTargets.add(rawTarget);

    const isHttp = /^https?:\/\//i.test(rawTarget);
    const localCandidate = rawTarget.startsWith("file://")
      ? decodeURIComponent(rawTarget.replace(/^file:\/\//i, ""))
      : NodePath.isAbsolute(rawTarget)
        ? rawTarget
        : null;

    if (isHttp) {
      const dup = cp.store.assets.findDuplicate({
        conversationId: input.conversationId,
        messageId: input.messageId,
        sourceUrl: rawTarget,
      });
      if (dup) continue;
    }

    const mimeType = inferMimeFromUrl(rawTarget, kind);
    const assetId = `asset_${NodeCrypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    let localPath: string | null = null;
    let relativePath: string | null = null;
    let byteSize = 0;
    let sha256: string | null = null;

    if (
      localCandidate &&
      NodeFS.existsSync(localCandidate) &&
      NodeFS.statSync(localCandidate).isFile()
    ) {
      const buf = NodeFS.readFileSync(localCandidate);
      const hash = NodeCrypto.createHash("sha256").update(buf).digest("hex");
      const dupByHash = cp.store.assets.findDuplicate({
        conversationId: input.conversationId,
        messageId: input.messageId,
        sha256: hash,
      });
      if (dupByHash) continue;

      const saved = cp.store.assets.saveManagedFile(cp.dataDirLayout.assetsDir, {
        assetId,
        kind,
        mimeType,
        data: buf,
        originalFilename: NodePath.basename(localCandidate),
        lifecycle: "staging",
      });
      localPath = saved.localPath;
      relativePath = saved.relativePath;
      byteSize = saved.byteSize;
      sha256 = saved.sha256;
    } else if (!isHttp) {
      // Skip broken relative or nonexistent local file references.
      continue;
    }

    const asset = cp.store.assets.createAsset({
      id: assetId,
      title: label || NodePath.basename(rawTarget.split("?")[0] || "") || `${kind} deliverable`,
      kind,
      status: "draft",
      lifecycle: "staging",
      expiresAt,
      mimeType,
      botId: input.botId,
      conversationId: input.conversationId,
      messageId: input.messageId,
      runId: input.runId ?? null,
      sourceUrl: isHttp ? rawTarget : null,
      localPath,
      relativePath,
      byteSize,
      sha256,
      tags: ["auto-collected", kind],
      metadata: {
        source: "assistant_message",
        ...(localCandidate ? { originalPath: localCandidate } : {}),
      },
    });
    collected.push(asset);
    cp.publishDomainEvent("asset", asset.id, "asset.created", { asset });
  }

  return collected;
}
