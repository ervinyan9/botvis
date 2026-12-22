import type { SharePayload } from "expo-sharing";

const EXTENSION_MIME_TYPES: Readonly<Record<string, string>> = {
  zip: "application/zip",
  gz: "application/gzip",
  gzip: "application/gzip",
  tgz: "application/gzip",
  tar: "application/x-tar",
  "7z": "application/x-7z-compressed",
  rar: "application/vnd.rar",
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  json: "application/json",
  xml: "application/xml",
  csv: "text/csv",
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
  log: "text/plain",
  yaml: "text/plain",
  yml: "text/plain",
  toml: "text/plain",
  ini: "text/plain",
  env: "text/plain",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "application/javascript",
  mjs: "application/javascript",
  ts: "text/plain",
  tsx: "text/plain",
  jsx: "text/plain",
  py: "text/plain",
  go: "text/plain",
  rs: "text/plain",
  swift: "text/plain",
  kt: "text/plain",
  java: "text/plain",
  sql: "application/sql",
  sh: "text/plain",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  mp4: "video/mp4",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
};

export function isIncomingOpenFileUrl(url: string): boolean {
  return /^file:/i.test(url.trim());
}

export function inferMimeTypeFromFileName(fileName: string): string {
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === fileName.length - 1) {
    return "application/octet-stream";
  }
  const ext = fileName.slice(dotIndex + 1).toLowerCase();
  return EXTENSION_MIME_TYPES[ext] ?? "application/octet-stream";
}

function extractFileNameFromFileUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "file:") {
      return undefined;
    }
    const segment = parsed.pathname.split("/").findLast((part) => part.length > 0);
    if (!segment) {
      return undefined;
    }
    const decoded = decodeURIComponent(segment).trim();
    return decoded.length > 0 ? decoded : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Converts an OS "Open with" file:// URL (e.g. iOS Documents/Inbox handoff)
 * into a standard SharePayload consumed by IncomingShareInbox.
 */
export function sharePayloadFromOpenFileUrl(url: string): SharePayload | null {
  const trimmed = url.trim();
  if (!isIncomingOpenFileUrl(trimmed)) {
    return null;
  }
  const originalName = extractFileNameFromFileUrl(trimmed);
  const mimeType = originalName
    ? inferMimeTypeFromFileName(originalName)
    : "application/octet-stream";
  const shareType: SharePayload["shareType"] = mimeType.startsWith("image/")
    ? "image"
    : mimeType.startsWith("audio/")
      ? "audio"
      : mimeType.startsWith("video/")
        ? "video"
        : "file";

  return {
    value: trimmed,
    shareType,
    mimeType,
    ...(originalName ? { originalName } : {}),
  };
}
