// @effect-diagnostics nodeBuiltinImport:off -- bounded tail reads of the native CLI log.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { antigravityAuthDirectory } from "./acp/AntigravityProfilePaths.ts";

export interface AntigravityVerificationRequired {
  readonly kind: "verification" | "appeal";
  readonly message: string;
  readonly url?: string;
  readonly actionLabel?: string;
}

const MAX_VERIFICATION_URL_LENGTH = 4_096;
const MAX_LOG_TAIL_BYTES = 64 * 1024;
const VERIFICATION_SIGNAL =
  /\bVALIDATION_REQUIRED\b|Verify your account to continue|Verification Required/i;
const APPEAL_SIGNAL = /\bappeal(?:_url|\s+a\s+Terms\s+of\s+Service|\s+this\s+decision)\b/i;

const JSON_URL_FIELDS: ReadonlyArray<readonly [RegExp, "verification" | "appeal"]> = [
  [
    /"(?:validation_url|validationUrl|verification_url|verificationUrl)"\s*:\s*"((?:\\.|[^"\\])+)"/g,
    "verification",
  ],
  [/"(?:appeal_url|appealUrl)"\s*:\s*"((?:\\.|[^"\\])+)"/g, "appeal"],
];

const TEXT_URL_FIELDS: ReadonlyArray<readonly [RegExp, "verification" | "appeal"]> = [
  [
    /(?:\b(?:validation_url|validationUrl|verification_url|verificationUrl)\b\s*[:=]\s*|Verify account:\s*)(https:\/\/[^\s"'<>\]\u0000-\u001f]+)/gi,
    "verification",
  ],
  [/\b(?:appeal_url|appealUrl)\b\s*[:=]\s*(https:\/\/[^\s"'<>\]\u0000-\u001f]+)/gi, "appeal"],
];

const INLINE_HTTPS_URL = /https:\/\/[^\s"'<>\]\u0000-\u001f]+/gi;

function decodeJsonUrl(raw: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(`"${raw}"`);
    return typeof parsed === "string" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function trimTrailingUrlPunctuation(value: string): string {
  return value.replace(/[),.;!?]+$/u, "");
}

function normalizeSafeAntigravityVerificationUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const candidate = trimTrailingUrlPunctuation(raw.trim());
  if (
    candidate.length === 0 ||
    candidate.length > MAX_VERIFICATION_URL_LENGTH ||
    /[\s\u0000-\u001f\u007f]/u.test(candidate)
  ) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "") {
    return undefined;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/u, "");
  if (host === "googleapis.com" || host.endsWith(".googleapis.com")) {
    return undefined;
  }
  const allowed =
    host === "google.com" ||
    host.endsWith(".google.com") ||
    host === "antigravity.google" ||
    host.endsWith(".antigravity.google") ||
    host === "g.co";
  if (!allowed) return undefined;
  return parsed.toString();
}

function readVarint(
  bytes: Uint8Array,
  offset: number,
): { readonly value: number; readonly next: number } | undefined {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (pos < bytes.length && shift <= 35) {
    const byte = bytes[pos++]!;
    result += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) {
      return Number.isSafeInteger(result) ? { value: result, next: pos } : undefined;
    }
    shift += 7;
  }
  return undefined;
}

/**
 * Walks protobuf wire-format length-delimited fields so URL strings end at their exact byte
 * boundary instead of bleeding into the following protobuf field's tag byte.
 */
function extractProtobufHttpsStrings(bytes: Uint8Array, depth = 0, out: string[] = []): string[] {
  if (depth > 6 || bytes.length === 0) return out;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pos = 0;
  while (pos < bytes.length) {
    const tag = readVarint(bytes, pos);
    if (!tag || tag.value === 0) break;
    pos = tag.next;
    const wireType = tag.value & 7;
    if (wireType === 0) {
      const value = readVarint(bytes, pos);
      if (!value) break;
      pos = value.next;
    } else if (wireType === 1) {
      if (pos + 8 > bytes.length) break;
      pos += 8;
    } else if (wireType === 5) {
      if (pos + 4 > bytes.length) break;
      pos += 4;
    } else if (wireType === 2) {
      const length = readVarint(bytes, pos);
      if (!length || length.value < 0 || length.next + length.value > bytes.length) break;
      const slice = bytes.subarray(length.next, length.next + length.value);
      pos = length.next + length.value;
      if (slice.length >= 8) {
        try {
          const text = decoder.decode(slice);
          if (text.startsWith("https://")) {
            out.push(text);
          }
        } catch {
          // Binary submessage or non-UTF8 bytes; descend below.
        }
        extractProtobufHttpsStrings(slice, depth + 1, out);
      }
    } else {
      break;
    }
  }
  return out;
}

function findTaggedUrl(
  text: string,
): { readonly url: string; readonly kind: "verification" | "appeal" } | undefined {
  let appealMatch: string | undefined;
  for (const [pattern, kind] of JSON_URL_FIELDS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const decoded = decodeJsonUrl(match[1] ?? "");
      const safe = normalizeSafeAntigravityVerificationUrl(decoded);
      if (!safe) continue;
      if (kind === "verification") return { url: safe, kind };
      appealMatch ??= safe;
    }
  }
  for (const [pattern, kind] of TEXT_URL_FIELDS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const safe = normalizeSafeAntigravityVerificationUrl(match[1]);
      if (!safe) continue;
      if (kind === "verification") return { url: safe, kind };
      appealMatch ??= safe;
    }
  }
  return appealMatch ? { url: appealMatch, kind: "appeal" } : undefined;
}

function findFallbackUrl(bytes: Uint8Array | undefined, text: string): string | undefined {
  if (bytes !== undefined) {
    const candidates = extractProtobufHttpsStrings(bytes);
    for (const candidate of candidates) {
      const safe = normalizeSafeAntigravityVerificationUrl(candidate);
      if (safe) return safe;
    }
  }
  INLINE_HTTPS_URL.lastIndex = 0;
  for (const match of text.matchAll(INLINE_HTTPS_URL)) {
    const safe = normalizeSafeAntigravityVerificationUrl(match[0]);
    if (safe) return safe;
  }
  return undefined;
}

export function parseAntigravityVerificationRequired(input: {
  readonly bytes?: Uint8Array | undefined;
  readonly text?: string | undefined;
}): AntigravityVerificationRequired | undefined {
  const text =
    input.text ?? (input.bytes !== undefined ? new TextDecoder().decode(input.bytes) : "");
  if (!text) return undefined;

  const tagged = findTaggedUrl(text);
  const hasSignal = VERIFICATION_SIGNAL.test(text);
  if (!tagged && !hasSignal) return undefined;

  const url = tagged?.url ?? findFallbackUrl(input.bytes, text);
  const kind: "verification" | "appeal" =
    tagged?.kind ?? (APPEAL_SIGNAL.test(text) ? "appeal" : "verification");
  const actionLabel = url ? (kind === "appeal" ? "Open appeal page" : "Verify account") : undefined;
  const message =
    kind === "appeal"
      ? "Google requires an appeal or verification for this account before it can continue."
      : "Verify your account to continue.";

  return {
    kind,
    message,
    ...(url !== undefined ? { url } : {}),
    ...(actionLabel !== undefined ? { actionLabel } : {}),
  };
}

async function readTailText(filePath: string): Promise<string | undefined> {
  let handle: NodeFSP.FileHandle | undefined;
  try {
    handle = await NodeFSP.open(filePath, "r");
    const info = await handle.stat();
    if (!info.isFile() || info.size <= 0) return undefined;
    const readBytes = Math.min(info.size, MAX_LOG_TAIL_BYTES);
    const buffer = Buffer.allocUnsafe(readBytes);
    const { bytesRead } = await handle.read(buffer, 0, readBytes, info.size - readBytes);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } catch {
    return undefined;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/**
 * Best-effort read-only fallback when the SQLite error step reports `VALIDATION_REQUIRED`
 * without embedding the `validation_url`: scan the tail of this profile's latest CLI/ACP log.
 */
export async function readAntigravityLogVerification(
  profileRoot: string,
): Promise<AntigravityVerificationRequired | undefined> {
  const authDir = await antigravityAuthDirectory(profileRoot).catch(() => "antigravity-acp");
  const candidates: string[] = [NodePath.join(profileRoot, "antigravity-cli", "cli.log")];
  for (const logDir of new Set([
    NodePath.join(profileRoot, authDir, "log"),
    NodePath.join(profileRoot, "antigravity-cli", "log"),
  ])) {
    const entries = await NodeFSP.readdir(logDir).catch(() => [] as string[]);
    const latest = [...entries]
      .filter((name) => name.endsWith(".log"))
      .sort()
      .at(-1);
    if (latest) candidates.push(NodePath.join(logDir, latest));
  }
  for (const filePath of candidates) {
    const tail = await readTailText(filePath);
    if (!tail) continue;
    const parsed = parseAntigravityVerificationRequired({ text: tail });
    if (parsed?.url) return parsed;
  }
  return undefined;
}
