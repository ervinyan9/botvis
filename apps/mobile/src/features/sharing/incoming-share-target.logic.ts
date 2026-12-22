import type { DraftComposerAttachment } from "../../lib/composerImages";
import { DEFAULT_BOT_ID } from "../botvis/botsList.logic";
import type { BotRosterItem } from "../botvis/types";
import type { IncomingShareDraft } from "./incoming-share-model";

const ARCHIVE_EXTENSION_RE = /\.(?:zip|gz|gzip|tgz|tar|7z|rar)$/i;
const ARCHIVE_MIME_TYPES = new Set([
  "application/zip",
  "application/x-zip-compressed",
  "application/gzip",
  "application/x-gzip",
  "application/x-tar",
  "application/x-7z-compressed",
  "application/vnd.rar",
  "application/x-rar-compressed",
]);

export function isArchiveAttachment(
  attachment: Pick<DraftComposerAttachment, "name" | "mimeType">,
): boolean {
  return (
    ARCHIVE_MIME_TYPES.has(attachment.mimeType.toLowerCase()) ||
    ARCHIVE_EXTENSION_RE.test(attachment.name)
  );
}

export function formatIncomingShareBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1).replace(/\.0$/, "")} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1).replace(/\.0$/, "")} MB`;
}

export interface IncomingSharePreviewSummary {
  readonly fileCount: number;
  readonly imageCount: number;
  readonly totalSizeBytes: number;
  readonly primaryName: string | null;
  readonly hasArchive: boolean;
  readonly textSnippet: string | null;
}

export function summarizeIncomingShare(share: IncomingShareDraft): IncomingSharePreviewSummary {
  let fileCount = 0;
  let imageCount = 0;
  let totalSizeBytes = 0;
  let hasArchive = false;

  for (const attachment of share.attachments) {
    totalSizeBytes += attachment.sizeBytes;
    if (attachment.type === "image") {
      imageCount += 1;
    } else {
      fileCount += 1;
      if (isArchiveAttachment(attachment)) {
        hasArchive = true;
      }
    }
  }

  const trimmedText = share.text.trim();
  const textSnippet =
    trimmedText.length === 0
      ? null
      : trimmedText.replace(/\s+/g, " ").slice(0, 140) + (trimmedText.length > 140 ? "..." : "");

  return {
    fileCount,
    imageCount,
    totalSizeBytes,
    primaryName: share.attachments[0]?.name ?? null,
    hasArchive,
    textSnippet,
  };
}

export function rankAndFilterShareTargetBots(input: {
  readonly bots: ReadonlyArray<BotRosterItem>;
  readonly pinnedBotIds: ReadonlyArray<string>;
  readonly query: string;
}): ReadonlyArray<BotRosterItem> {
  const enabledBots = input.bots.filter((bot) => bot.enabled !== false);
  const pinnedOrder = new Map<string, number>();
  input.pinnedBotIds.forEach((id, index) => {
    if (!pinnedOrder.has(id)) {
      pinnedOrder.set(id, index);
    }
  });

  const ordered = [...enabledBots].sort((left, right) => {
    const leftDefault = left.id === DEFAULT_BOT_ID ? 0 : 1;
    const rightDefault = right.id === DEFAULT_BOT_ID ? 0 : 1;
    if (leftDefault !== rightDefault) return leftDefault - rightDefault;

    const leftPinned = pinnedOrder.get(left.id);
    const rightPinned = pinnedOrder.get(right.id);
    if (leftPinned !== undefined && rightPinned !== undefined) {
      return leftPinned - rightPinned;
    }
    if (leftPinned !== undefined) return -1;
    if (rightPinned !== undefined) return 1;

    return left.name.localeCompare(right.name);
  });

  const normalizedQuery = input.query.trim().toLowerCase();
  if (normalizedQuery.length === 0) {
    return ordered;
  }

  return ordered.filter((bot) => {
    const haystack = [bot.name, bot.description, bot.customRoleLabel, bot.role, bot.id]
      .filter((value): value is string => typeof value === "string" && value.length > 0)
      .join(" ")
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });
}
