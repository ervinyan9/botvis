import type {
  ServerExportLogsInput,
  ServerExportLogsResult,
  ServerGetLogsInput,
  ServerGetLogsResult,
  ServerLogCategory,
  ServerLogEntry,
  ServerLogLevel,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";

const DEFAULT_READ_LIMIT = 200;
const MAX_READ_LIMIT = 2_000;
const DEFAULT_EXPORT_LIMIT = 5_000;
const MAX_EXPORT_LIMIT = 20_000;

const VALID_LEVELS: ReadonlySet<string> = new Set<ServerLogLevel>([
  "Trace",
  "Debug",
  "Info",
  "Warning",
  "Error",
  "Fatal",
]);

const VALID_CATEGORIES: ReadonlySet<string> = new Set<ServerLogCategory>([
  "session",
  "config",
  "schedule",
  "update",
  "provider",
  "auth",
  "system",
]);

export interface ReadSystemLogsOptions {
  readonly logFilePath: string;
  readonly maxFiles: number;
  readonly input: ServerGetLogsInput;
  readonly readAt?: DateTime.Utc;
}

export interface ExportSystemLogsOptions {
  readonly logFilePath: string;
  readonly maxFiles: number;
  readonly input: ServerExportLogsInput;
  readonly exportedAt?: DateTime.Utc;
}

/**
 * Returns candidate paths ordered from oldest backup to active file
 * so line order across files is chronological.
 */
function toRotatedLogPaths(logFilePath: string, maxFiles: number): ReadonlyArray<string> {
  const backupCount = Math.max(0, Math.floor(maxFiles));
  const backups = Array.from(
    { length: backupCount },
    (_, index) => `${logFilePath}.${backupCount - index}`,
  );
  return [...backups, logFilePath];
}

function isNotFoundError(error: PlatformError.PlatformError): boolean {
  return error.reason._tag === "NotFound";
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTimestampMs(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseLogLine(line: string): ServerLogEntry | null {
  const trimmed = line.trim();
  if (trimmed.length === 0) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!isPlainRecord(raw)) return null;
  const timestamp =
    typeof raw.timestamp === "string" && raw.timestamp.trim().length > 0
      ? raw.timestamp.trim()
      : null;
  const message = typeof raw.message === "string" ? raw.message : null;
  if (!timestamp || message === null) return null;

  const rawLevel = typeof raw.level === "string" ? raw.level : "Info";
  const level: ServerLogLevel =
    rawLevel === "Warn"
      ? "Warning"
      : VALID_LEVELS.has(rawLevel)
        ? (rawLevel as ServerLogLevel)
        : "Info";

  const rawCategory = typeof raw.category === "string" ? raw.category : "system";
  const category: ServerLogCategory = VALID_CATEGORIES.has(rawCategory)
    ? (rawCategory as ServerLogCategory)
    : "system";

  const data = isPlainRecord(raw.data) ? raw.data : undefined;
  const cause = typeof raw.cause === "string" && raw.cause.length > 0 ? raw.cause : undefined;
  const span = typeof raw.span === "string" && raw.span.length > 0 ? raw.span : undefined;

  return {
    timestamp,
    level,
    category,
    message,
    ...(data ? { data } : {}),
    ...(cause ? { cause } : {}),
    ...(span ? { span } : {}),
  };
}

function matchesQuery(entry: ServerLogEntry, needle: string): boolean {
  if (needle.length === 0) return true;
  if (entry.message.toLowerCase().includes(needle)) return true;
  if (entry.category.toLowerCase().includes(needle)) return true;
  if (entry.level.toLowerCase().includes(needle)) return true;
  if (entry.span && entry.span.toLowerCase().includes(needle)) return true;
  if (entry.cause && entry.cause.toLowerCase().includes(needle)) return true;
  if (entry.data) {
    try {
      if (JSON.stringify(entry.data).toLowerCase().includes(needle)) return true;
    } catch {
      // Ignore unserializable objects.
    }
  }
  return false;
}

function clampLimit(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(value)));
}

const scanSystemLogs = Effect.fn("SystemLogs.scan")(function* (input: {
  readonly logFilePath: string;
  readonly maxFiles: number;
  readonly levels?: ReadonlyArray<ServerLogLevel> | undefined;
  readonly categories?: ReadonlyArray<ServerLogCategory> | undefined;
  readonly query?: string | undefined;
  readonly since?: string | undefined;
  readonly until?: string | undefined;
}) {
  const fs = yield* FileSystem.FileSystem;
  const paths = toRotatedLogPaths(input.logFilePath, input.maxFiles);
  const scannedFilePaths: string[] = [];
  const levelCounts: Record<string, number> = {};
  const categoryCounts: Record<string, number> = {};
  const matched: ServerLogEntry[] = [];
  const levelFilter =
    input.levels && input.levels.length > 0 ? new Set<ServerLogLevel>(input.levels) : null;
  const categoryFilter =
    input.categories && input.categories.length > 0
      ? new Set<ServerLogCategory>(input.categories)
      : null;
  const queryNeedle = input.query?.trim().toLowerCase() ?? "";
  const sinceMs = parseTimestampMs(input.since);
  const untilMs = parseTimestampMs(input.until);
  let readError: string | null = null;

  for (const filePath of paths) {
    const content = yield* fs.readFileString(filePath).pipe(
      Effect.map((text) => ({ found: true as const, text })),
      Effect.catch((error) => {
        if (isNotFoundError(error)) {
          return Effect.succeed({ found: false as const, text: "" });
        }
        readError = error.message;
        return Effect.succeed({ found: false as const, text: "" });
      }),
    );
    if (!content.found) continue;
    scannedFilePaths.push(filePath);
    for (const line of content.text.split(/\r?\n/u)) {
      const entry = parseLogLine(line);
      if (!entry) continue;
      const entryMs = parseTimestampMs(entry.timestamp);
      if (sinceMs !== null && entryMs !== null && entryMs < sinceMs) continue;
      if (untilMs !== null && entryMs !== null && entryMs > untilMs) continue;
      if (!matchesQuery(entry, queryNeedle)) continue;

      levelCounts[entry.level] = (levelCounts[entry.level] ?? 0) + 1;
      categoryCounts[entry.category] = (categoryCounts[entry.category] ?? 0) + 1;

      if (levelFilter && !levelFilter.has(entry.level)) continue;
      if (categoryFilter && !categoryFilter.has(entry.category)) continue;

      matched.push(entry);
    }
  }

  return {
    scannedFilePaths,
    levelCounts,
    categoryCounts,
    matched,
    readError,
  };
});

export const readSystemLogs = Effect.fn("SystemLogs.read")(function* (
  options: ReadSystemLogsOptions,
): Effect.fn.Return<ServerGetLogsResult, never, FileSystem.FileSystem> {
  const readAt = options.readAt ?? (yield* DateTime.now);
  const limit = clampLimit(options.input.limit, DEFAULT_READ_LIMIT, MAX_READ_LIMIT);
  const scanned = yield* scanSystemLogs({
    logFilePath: options.logFilePath,
    maxFiles: options.maxFiles,
    levels: options.input.levels,
    categories: options.input.categories,
    query: options.input.query,
    since: options.input.since,
    until: options.input.until,
  });

  const totalMatched = scanned.matched.length;
  const truncated = totalMatched > limit;
  // Return newest entries first for interactive viewing.
  const entries = scanned.matched.slice(-limit).toReversed();

  return {
    logFilePath: options.logFilePath,
    scannedFilePaths: scanned.scannedFilePaths,
    readAt,
    totalMatched,
    truncated,
    levelCounts: scanned.levelCounts,
    categoryCounts: scanned.categoryCounts,
    entries,
    error: Option.fromNullishOr(scanned.readError),
  };
});

function formatEntryAsTextLine(entry: ServerLogEntry): string {
  const header = `[${entry.timestamp}] [${entry.level.toUpperCase()}] [${entry.category}]${
    entry.span ? ` (${entry.span})` : ""
  } ${entry.message}`;
  const extras: string[] = [];
  if (entry.data && Object.keys(entry.data).length > 0) {
    try {
      extras.push(`  data: ${JSON.stringify(entry.data)}`);
    } catch {
      // Ignore serialization issues.
    }
  }
  if (entry.cause) {
    extras.push(`  cause: ${entry.cause.replaceAll("\n", "\n    ")}`);
  }
  return extras.length > 0 ? `${header}\n${extras.join("\n")}` : header;
}

export const exportSystemLogs = Effect.fn("SystemLogs.export")(function* (
  options: ExportSystemLogsOptions,
): Effect.fn.Return<ServerExportLogsResult, never, FileSystem.FileSystem> {
  const exportedAt = options.exportedAt ?? (yield* DateTime.now);
  const format = options.input.format ?? "text";
  const limit = clampLimit(options.input.limit, DEFAULT_EXPORT_LIMIT, MAX_EXPORT_LIMIT);
  const scanned = yield* scanSystemLogs({
    logFilePath: options.logFilePath,
    maxFiles: options.maxFiles,
    levels: options.input.levels,
    categories: options.input.categories,
    query: options.input.query,
    since: options.input.since,
    until: options.input.until,
  });

  const truncated = scanned.matched.length > limit;
  // Keep chronological order for exported logs so timelines read top-to-bottom.
  const exportedEntries = scanned.matched.slice(-limit);
  const timestampSlug = DateTime.formatIso(exportedAt)
    .replaceAll(":", "-")
    .replace(/\.\d+Z$/u, "Z");

  if (format === "ndjson") {
    return {
      fileName: `botvis-logs-${timestampSlug}.ndjson`,
      mimeType: "application/x-ndjson",
      content:
        exportedEntries.map((entry) => JSON.stringify(entry)).join("\n") +
        (exportedEntries.length > 0 ? "\n" : ""),
      entryCount: exportedEntries.length,
      truncated,
      exportedAt,
    };
  }

  const headerLines = [
    `# Botvis System Logs Export`,
    `# Exported at: ${DateTime.formatIso(exportedAt)}`,
    `# Entries: ${exportedEntries.length}${truncated ? ` (truncated from ${scanned.matched.length})` : ""}`,
    `# Source: ${options.logFilePath}`,
    "",
  ];
  const bodyLines = exportedEntries.map(formatEntryAsTextLine);

  return {
    fileName: `botvis-logs-${timestampSlug}.log`,
    mimeType: "text/plain;charset=utf-8",
    content: `${[...headerLines, ...bodyLines].join("\n")}\n`,
    entryCount: exportedEntries.length,
    truncated,
    exportedAt,
  };
});
