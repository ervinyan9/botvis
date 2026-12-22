// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { BotAssetKind, BotAssetRecord } from "@botvis/contracts";
import type { BotvisControlPlane } from "./runtime.ts";

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg)(?:$|[?#])/i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)(?:$|[?#])/i;
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|flac|m4a)(?:$|[?#])/i;

const MARKDOWN_LINK_RE = /(!?)\[([^\]]*)\]\(([^)\s]+)\)/g;

function inferKindFromPathOrUrl(target: string, isImageBang: boolean): BotAssetKind | null {
  if (isImageBang || IMAGE_EXT_RE.test(target)) return "image";
  if (VIDEO_EXT_RE.test(target)) return "video";
  if (AUDIO_EXT_RE.test(target)) return "audio";
  return null;
}

function inferMimeFromUrl(target: string, kind: BotAssetKind): string {
  const lower = target.toLowerCase();
  if (lower.includes(".jpg") || lower.includes(".jpeg")) return "image/jpeg";
  if (lower.includes(".webp")) return "image/webp";
  if (lower.includes(".gif")) return "image/gif";
  if (lower.includes(".svg")) return "image/svg+xml";
  if (lower.includes(".png")) return "image/png";
  if (lower.includes(".webm")) return "video/webm";
  if (lower.includes(".mov")) return "video/quicktime";
  if (lower.includes(".mp4")) return "video/mp4";
  if (lower.includes(".wav")) return "audio/wav";
  if (lower.includes(".flac")) return "audio/flac";
  if (lower.includes(".ogg")) return "audio/ogg";
  if (lower.includes(".m4a")) return "audio/mp4";
  if (lower.includes(".mp3")) return "audio/mpeg";
  switch (kind) {
    case "image":
      return "image/png";
    case "video":
      return "video/mp4";
    case "audio":
      return "audio/mpeg";
    case "markdown":
      return "text/markdown; charset=utf-8";
    case "copy":
      return "text/plain; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}

const DELIVERABLE_HEADING_HINT_RE =
  /卖点|详情|文案|脚本|方案|标题|种草|大纲|分镜|海报|主图|报告|总结|清单|copy|brief|script|plan|spec/i;

export interface CollectAssetsFromMessageInput {
  readonly botId: string | null;
  readonly conversationId: string | null;
  readonly messageId: string | null;
  readonly runId?: string | null | undefined;
  readonly text: string;
}

/**
 * Automatically extracts media links and structured Markdown / copywriting deliverables
 * from a completed Bot assistant message and archives them into Asset Hub (deduplicated).
 */
export function collectAssetsFromAssistantText(
  cp: BotvisControlPlane,
  input: CollectAssetsFromMessageInput,
): BotAssetRecord[] {
  const text = input.text.trim();
  if (!text) return [];

  const collected: BotAssetRecord[] = [];
  const seenUrls = new Set<string>();

  for (const match of text.matchAll(MARKDOWN_LINK_RE)) {
    const isBang = match[1] === "!";
    const label = (match[2] ?? "").trim();
    const rawTarget = (match[3] ?? "").trim().replace(/^<|>$/g, "");
    if (!rawTarget || seenUrls.has(rawTarget)) continue;

    const kind = inferKindFromPathOrUrl(rawTarget, isBang);
    if (!kind) continue;
    seenUrls.add(rawTarget);

    const isHttp = /^https?:\/\//i.test(rawTarget);
    const localCandidate = rawTarget.startsWith("file://")
      ? decodeURIComponent(rawTarget.replace(/^file:\/\//i, ""))
      : NodePath.isAbsolute(rawTarget)
        ? rawTarget
        : null;

    const dup = cp.store.assets.findDuplicate({
      conversationId: input.conversationId,
      messageId: input.messageId,
      sourceUrl: isHttp ? rawTarget : null,
    });
    if (dup) continue;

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
      const saved = cp.store.assets.saveManagedFile(cp.dataDirLayout.assetsDir, {
        assetId,
        kind,
        mimeType,
        data: buf,
        originalFilename: NodePath.basename(localCandidate),
      });
      localPath = saved.localPath;
      relativePath = saved.relativePath;
      byteSize = saved.byteSize;
      sha256 = saved.sha256;
    }

    const asset = cp.store.assets.createAsset({
      id: assetId,
      title: label || NodePath.basename(rawTarget.split("?")[0] || "") || `${kind} deliverable`,
      kind,
      status: "draft",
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
      metadata: { source: "assistant_message" },
    });
    collected.push(asset);
    cp.publishDomainEvent("asset", asset.id, "asset.created", { asset });
  }

  // Collect structured Markdown / e-commerce copywriting deliverables when clearly formatted as a document.
  const headingMatch = /^#{1,2}\s+(.+)$/m.exec(text);
  const headingTitle = headingMatch?.[1]?.trim() ?? "";
  const sectionCount = (text.match(/^#{2,3}\s+/gm) ?? []).length;
  const looksLikeDeliverable =
    text.length >= 180 &&
    headingTitle.length > 0 &&
    (sectionCount >= 2 || DELIVERABLE_HEADING_HINT_RE.test(headingTitle));

  if (looksLikeDeliverable) {
    const sha256 = NodeCrypto.createHash("sha256").update(text, "utf8").digest("hex");
    const dup = cp.store.assets.findDuplicate({
      conversationId: input.conversationId,
      messageId: input.messageId,
      sha256,
    });
    if (!dup) {
      const isCopy = /卖点|文案|标题|种草|详情页|话术|copy/i.test(headingTitle);
      const kind: BotAssetKind = isCopy ? "copy" : "markdown";
      const mimeType =
        kind === "copy" ? "text/plain; charset=utf-8" : "text/markdown; charset=utf-8";
      const assetId = `asset_${NodeCrypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
      const saved = cp.store.assets.saveManagedFile(cp.dataDirLayout.assetsDir, {
        assetId,
        kind,
        mimeType,
        data: Buffer.from(text, "utf8"),
      });
      const asset = cp.store.assets.createAsset({
        id: assetId,
        title: headingTitle.slice(0, 96),
        kind,
        status: "draft",
        mimeType,
        botId: input.botId,
        conversationId: input.conversationId,
        messageId: input.messageId,
        runId: input.runId ?? null,
        localPath: saved.localPath,
        relativePath: saved.relativePath,
        byteSize: saved.byteSize,
        sha256: saved.sha256,
        contentText: text,
        tags: ["auto-collected", kind],
        metadata: { source: "assistant_message" },
      });
      collected.push(asset);
      cp.publishDomainEvent("asset", asset.id, "asset.created", { asset });
    }
  }

  return collected;
}
