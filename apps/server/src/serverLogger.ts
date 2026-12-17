import type { ServerLogCategory, ServerLogEntry, ServerLogLevel } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { RotatingFileSink } from "@t3tools/shared/logging";
import * as SharedObservability from "@t3tools/shared/observability";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Redactable from "effect/Redactable";
import * as References from "effect/References";
import * as Tracer from "effect/Tracer";
import * as OtlpExporter from "effect/observability/OtlpExporter";
import * as OtlpLogger from "effect/observability/OtlpLogger";

import * as ServerConfig from "./config.ts";
import * as OtlpExportFailures from "./observability/OtlpExportFailures.ts";

const DEFAULT_SERVER_LOG_MAX_BYTES = 5 * 1024 * 1024;
export const DEFAULT_SERVER_LOG_MAX_FILES = 5;

const VALID_LOG_CATEGORIES: ReadonlySet<string> = new Set<ServerLogCategory>([
  "session",
  "config",
  "schedule",
  "update",
  "provider",
  "auth",
  "system",
]);

const VALID_LOG_LEVELS: ReadonlySet<string> = new Set<ServerLogLevel>([
  "Trace",
  "Debug",
  "Info",
  "Warning",
  "Error",
  "Fatal",
]);

const SENSITIVE_KEY_PATTERN =
  /(?:token|secret|password|passwd|apikey|api_key|authorization|cookie|credential|private_?key|access_?key|refresh_?key|bearer)/i;

const MAX_STRING_FIELD_LENGTH = 4_000;
const MAX_OBJECT_DEPTH = 4;

// HTTP errors logged with --log-ws-events carry the request URL and its connection ticket.
const redactingCredentials = <Output>(logger: Logger.Logger<unknown, Output>) =>
  Logger.make<unknown, Output>((options) =>
    logger.log({ ...options, cause: SharedObservability.redactCauseCredentials(options.cause) }),
  );

// consolePretty collapses Cause fields via util.inspect; render them with Cause.pretty like standalone arguments.
const consolePretty = (): Logger.Logger<unknown, void> => {
  const pretty = redactingCredentials(Logger.consolePretty());
  return Logger.make((options) =>
    pretty.log({
      ...options,
      message: Array.isArray(options.message)
        ? options.message.map(prettyCauseFields)
        : prettyCauseFields(options.message),
    }),
  );
};

function prettyCauseFields(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  // A message with its own redaction hook already decides how it prints.
  if (Redactable.isRedactable(value)) return value;
  // Copy descriptors to preserve symbols without invoking getters.
  const descriptors = Object.getOwnPropertyDescriptors(value);
  let changed = false;
  for (const descriptor of Object.values(descriptors)) {
    if ("value" in descriptor && Cause.isCause(descriptor.value)) {
      descriptor.value = Cause.pretty(descriptor.value);
      changed = true;
    }
  }
  return changed ? Object.create(prototype, descriptors) : value;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function truncateString(value: string): string {
  return value.length <= MAX_STRING_FIELD_LENGTH
    ? value
    : `${value.slice(0, MAX_STRING_FIELD_LENGTH)}...[truncated]`;
}

function sanitizeLogValue(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return truncateString(value);
  if (value instanceof Date) return value.toISOString();
  if (Cause.isCause(value)) {
    return truncateString(Cause.pretty(SharedObservability.redactCauseCredentials(value)));
  }
  if (value instanceof Error) {
    return truncateString(value.stack ?? `${value.name}: ${value.message}`);
  }
  if (typeof value !== "object") return String(value);
  if (Redactable.isRedactable(value)) return "[REDACTED]";
  if (seen.has(value)) return "[Circular]";
  if (depth >= MAX_OBJECT_DEPTH) return "[MaxDepth]";
  seen.add(value);
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeLogValue(item, depth + 1, seen));
  }
  const out: Record<string, unknown> = {};
  for (const [key, entryValue] of Object.entries(value)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = "[REDACTED]";
      continue;
    }
    if (entryValue !== undefined) {
      out[key] = sanitizeLogValue(entryValue, depth + 1, seen);
    }
  }
  return out;
}

function normalizeLogLevel(level: string): ServerLogLevel {
  if (level === "Warn") return "Warning";
  if (VALID_LOG_LEVELS.has(level)) return level as ServerLogLevel;
  return "Info";
}

export function inferLogCategory(input: {
  readonly explicitCategory?: unknown;
  readonly span?: string | undefined;
  readonly message: string;
}): ServerLogCategory {
  if (
    typeof input.explicitCategory === "string" &&
    VALID_LOG_CATEGORIES.has(input.explicitCategory)
  ) {
    return input.explicitCategory as ServerLogCategory;
  }
  const haystack = `${input.span ?? ""} ${input.message}`.toLowerCase();
  if (
    haystack.includes("schedule") ||
    haystack.includes("webhook") ||
    haystack.includes("cron") ||
    haystack.includes("timer")
  ) {
    return "schedule";
  }
  if (
    haystack.includes("setting") ||
    haystack.includes("keybinding") ||
    haystack.includes("serverconfig")
  ) {
    return "config";
  }
  if (
    haystack.includes("maintenancerunner") ||
    haystack.includes("desktopappupdate") ||
    haystack.includes("selfupdate") ||
    haystack.includes("provider update") ||
    haystack.includes("server update") ||
    haystack.includes("app update") ||
    haystack.includes("updateprovider") ||
    haystack.includes("ota")
  ) {
    return "update";
  }
  if (
    haystack.includes("thread") ||
    haystack.includes("turn") ||
    haystack.includes("session") ||
    haystack.includes("orchestrat") ||
    haystack.includes("chat") ||
    haystack.includes("checkpoint") ||
    haystack.includes("worktree")
  ) {
    return "session";
  }
  if (
    haystack.includes("provider") ||
    haystack.includes("claude") ||
    haystack.includes("codex") ||
    haystack.includes("cursor") ||
    haystack.includes("opencode") ||
    haystack.includes("antigravity") ||
    haystack.includes("grok") ||
    haystack.includes("kiro")
  ) {
    return "provider";
  }
  if (
    haystack.includes("auth") ||
    haystack.includes("pair") ||
    haystack.includes("relay") ||
    haystack.includes("tunnel") ||
    haystack.includes("peer") ||
    haystack.includes("secret") ||
    haystack.includes("vault")
  ) {
    return "auth";
  }
  return "system";
}

function readAnnotations(options: Logger.Options<unknown>): Record<string, unknown> {
  const annotations: Record<string, unknown> = {};
  const map = options.fiber?.getRef(References.CurrentLogAnnotations);
  if (map && typeof map === "object") {
    for (const [key, value] of Object.entries(map)) {
      annotations[key] = value;
    }
  }
  return annotations;
}

function readCurrentSpanName(options: Logger.Options<unknown>): string | undefined {
  const span = options.fiber
    ? Context.getOption(options.fiber.context, Tracer.ParentSpan)
    : Option.none();
  if (Option.isSome(span) && span.value._tag === "Span") {
    return span.value.name;
  }
  return undefined;
}

function formatStructuredLogEntry(options: Logger.Options<unknown>): ServerLogEntry {
  const parts = Array.isArray(options.message) ? options.message : [options.message];
  const textParts: string[] = [];
  const data: Record<string, unknown> = {};
  let explicitCategory: unknown;

  const annotations = readAnnotations(options);
  for (const [key, value] of Object.entries(annotations)) {
    if (key === "category" && explicitCategory === undefined) {
      explicitCategory = value;
      continue;
    }
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      data[key] = "[REDACTED]";
    } else if (value !== undefined) {
      data[key] = sanitizeLogValue(value);
    }
  }

  for (const part of parts) {
    if (typeof part === "string") {
      if (part.length > 0) textParts.push(truncateString(part));
      continue;
    }
    if (isPlainRecord(part)) {
      for (const [key, value] of Object.entries(part)) {
        if (key === "category" && explicitCategory === undefined) {
          explicitCategory = value;
          continue;
        }
        if (SENSITIVE_KEY_PATTERN.test(key)) {
          data[key] = "[REDACTED]";
        } else if (value !== undefined) {
          data[key] = sanitizeLogValue(value);
        }
      }
      continue;
    }
    if (part !== undefined && part !== null) {
      textParts.push(truncateString(String(part)));
    }
  }

  const span = readCurrentSpanName(options);
  const message = textParts.join(" ").trim() || span || "(log)";
  const redactedCause = SharedObservability.redactCauseCredentials(options.cause);
  const causeText =
    Cause.hasFails(redactedCause) || Cause.hasDies(redactedCause)
      ? truncateString(Cause.pretty(redactedCause))
      : undefined;
  const category = inferLogCategory({ explicitCategory, span, message });

  return {
    timestamp: options.date.toISOString(),
    level: normalizeLogLevel(options.logLevel),
    category,
    message,
    ...(Object.keys(data).length > 0 ? { data } : {}),
    ...(causeText ? { cause: causeText } : {}),
    ...(span ? { span } : {}),
  };
}

const makePersistentFileLogger = (input: {
  readonly filePath: string;
  readonly maxBytes: number;
  readonly maxFiles: number;
}): Logger.Logger<unknown, void> | null => {
  let sink: RotatingFileSink;
  try {
    sink = new RotatingFileSink({
      filePath: input.filePath,
      maxBytes: input.maxBytes,
      maxFiles: input.maxFiles,
      throwOnError: false,
    });
  } catch {
    return null;
  }
  return Logger.make((options) => {
    try {
      const entry = formatStructuredLogEntry(options);
      sink.write(`${JSON.stringify(entry)}\n`);
    } catch {
      // Never allow file logging serialization or I/O errors to break server execution.
    }
  });
};

export const layer = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const hostName = yield* HostProcess.Hostname;
  const layerMinimumLogLevel = Layer.succeed(References.MinimumLogLevel, config.logLevel);

  const logs = config.otlpLogsExport;
  const otlpLogger =
    config.otlpLogsUrl === undefined
      ? undefined
      : OtlpLogger.make({
          url: config.otlpLogsUrl,
          exportInterval: `${logs.exportIntervalMs} millis`,
          headers: logs.headers,
          resource: ServerConfig.otlpResource(config, hostName),
        }).pipe(Effect.map(redactingCredentials));

  const fileLogger = makePersistentFileLogger({
    filePath: config.serverLogPath,
    maxBytes: config.logMaxBytes ?? DEFAULT_SERVER_LOG_MAX_BYTES,
    maxFiles: config.logMaxFiles ?? DEFAULT_SERVER_LOG_MAX_FILES,
  });

  // Logger.layer replaces the whole set; name every logger here.
  // OTLP includes traced messages as log records, so also using tracerLogger would duplicate in-span exports.
  const layerLogger = Logger.layer(
    [
      consolePretty(),
      ...(fileLogger ? [fileLogger] : []),
      ...(otlpLogger === undefined ? [Logger.tracerLogger] : [otlpLogger]),
    ],
    { mergeWithExisting: false },
  ).pipe(
    Layer.provide(OtlpExporter.layerFlusher),
    Layer.provide(OtlpExportFailures.layer("logs")),
    Layer.provide(SharedObservability.layerOtlpSerialization(logs.protocol)),
  );

  return Layer.mergeAll(layerLogger, layerMinimumLogLevel);
}).pipe(Layer.unwrap);
