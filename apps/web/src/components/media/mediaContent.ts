import { msg } from "gt-react";

import { m } from "~/i18n/messages";

/** Resolves web references without inheriting the desktop renderer's custom app scheme. */
export function resolveProtocolRelativeMediaUrl(src: string): string {
  if (!src.startsWith("//")) return src;
  const protocol =
    typeof window !== "undefined" && window.location.protocol === "http:" ? "http:" : "https:";
  return `${protocol}${src}`;
}

// Data URL escapes are raw bytes, not UTF-8, so `%89` must stay one byte.
function decodePercentBytes(payload: string) {
  const encoder = new TextEncoder();
  return Uint8Array.from(
    payload
      .split(/(%[0-9a-f]{2})/i)
      .flatMap((part) =>
        /^%[0-9a-f]{2}$/i.test(part)
          ? [Number.parseInt(part.slice(1), 16)]
          : [...encoder.encode(part)],
      ),
  );
}

/** Decodes inline media locally; desktop connect-src omits `data:`, so fetch() cannot read it. */
function readDataUrlBlob(src: string): Blob {
  // A fragment is never part of the payload; a literal `#` in data must be escaped as `%23`.
  const url = src.split("#", 1)[0] ?? src;
  const comma = url.indexOf(",");
  const [mimeType = "", ...parameters] = url.slice("data:".length, comma).split(";");
  const payload = url.slice(comma + 1);
  try {
    if (comma < 0) throw new Error(m(msg("Missing data URL payload.")));
    const isBase64 = parameters.some((parameter) => parameter.trim().toLowerCase() === "base64");
    // Base64 text is ASCII, so any escape that is not valid UTF-8 is malformed anyway.
    const bytes = isBase64
      ? Uint8Array.from(atob(decodeURIComponent(payload)), (char) => char.charCodeAt(0))
      : decodePercentBytes(payload);
    return new Blob([bytes], { type: mimeType || "text/plain" });
  } catch (cause) {
    throw new Error(m(msg("This inline media could not be decoded.")), { cause });
  }
}

async function fetchMediaBlob(src: string): Promise<Blob> {
  const response = await fetch(src).catch(() => null);
  if (response?.ok) return response.blob();
  // An <img> can show media that fetch() may not read (CORS, CSP, cookies); desktop reads it natively.
  const desktop = typeof window === "undefined" ? undefined : window.desktopBridge;
  const native =
    desktop && /^https?:/i.test(src) ? await desktop.readMedia(src).catch(() => null) : null;
  if (native && native.status >= 200 && native.status < 300) {
    return new Blob([new Uint8Array(native.data)], { type: native.mimeType });
  }
  const status = native?.status ?? response?.status;
  if (status !== undefined)
    throw new Error(m(msg("The file could not be fetched (HTTP {status}).", { status })));
  throw new Error(
    desktop
      ? m(msg("The file could not be fetched. Check the connection and try again."))
      : m(
          msg(
            "The file could not be fetched. The host may block browser access (CORS), or the connection may be unavailable.",
          ),
        ),
  );
}

async function readUrlBlob(
  src: string,
  options?: { readonly rejectHtml?: boolean },
): Promise<Blob> {
  if (/^data:/i.test(src)) return readDataUrlBlob(src);
  const blob = await fetchMediaBlob(src);
  if (options?.rejectHtml === true && blob.type.split(";", 1)[0] === "text/html") {
    throw new Error(
      m(msg("This link returned a web page instead of media. Open the original URL.")),
    );
  }
  return blob;
}

async function readMediaBlob(src: string): Promise<Blob> {
  return readUrlBlob(src, { rejectHtml: true });
}

const MIME_EXTENSION_MAP: Readonly<Record<string, string>> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "image/avif": ".avif",
  "image/bmp": ".bmp",
  "image/x-icon": ".ico",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "video/ogg": ".ogv",
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/flac": ".flac",
  "audio/webm": ".weba",
  "application/pdf": ".pdf",
};

export function ensureMediaFileNameExtension(name: string, mimeType?: string): string {
  const trimmed = name.trim() || "media";
  if (/\.[a-z0-9]{1,8}$/i.test(trimmed)) return trimmed;
  const normalizedMime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  const extension = MIME_EXTENSION_MAP[normalizedMime];
  return extension ? `${trimmed}${extension}` : trimmed;
}

export async function saveBlobToFile(
  blob: Blob,
  name: string,
  options?: { readonly inferExtension?: boolean },
): Promise<void> {
  const fileName =
    options?.inferExtension === true
      ? ensureMediaFileNameExtension(name, blob.type)
      : name.trim() || "file";
  const desktop = typeof window === "undefined" ? undefined : window.desktopBridge;
  if (desktop?.saveMedia) {
    const data = new Uint8Array(await blob.arrayBuffer());
    await desktop.saveMedia({
      name: fileName,
      data,
      ...(blob.type ? { mimeType: blob.type } : {}),
    });
    return;
  }
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = "noopener";
    anchor.style.display = "none";
    document.body?.append(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

export async function downloadMedia(src: string, name: string): Promise<void> {
  const blob = await readMediaBlob(src);
  await saveBlobToFile(blob, name, { inferExtension: true });
}

export async function downloadFile(src: string, name: string): Promise<void> {
  const blob = await readUrlBlob(src, { rejectHtml: false });
  await saveBlobToFile(blob, name, { inferExtension: false });
}

export async function readMediaPng(src: string): Promise<Blob> {
  const blob = await readMediaBlob(src);
  if (blob.type.split(";", 1)[0] === "image/png") return blob;

  const url = URL.createObjectURL(blob);
  const image = new Image();
  image.src = url;
  try {
    try {
      await image.decode();
    } catch (cause) {
      throw new Error(
        m(msg("The browser could not decode this image for copying. Try saving it instead.")),
        {
          cause,
        },
      );
    }
    const { naturalWidth: width, naturalHeight: height } = image;
    if (width <= 0 || height <= 0 || width * height > 64_000_000) {
      throw new Error(
        m(msg("This image is too large or has no usable dimensions. Try saving it instead.")),
      );
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error(m(msg("Image copying is unavailable in this browser.")));
    context.drawImage(image, 0, 0);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (png) =>
          png
            ? resolve(png)
            : reject(new Error(m(msg("The image could not be converted to PNG.")))),
        "image/png",
      );
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
