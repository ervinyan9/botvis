import type {
  ServerExportLogsInput,
  ServerGetLogsInput,
  ServerLogCategory,
  ServerLogEntry,
  ServerLogExportFormat,
  ServerLogLevel,
} from "@t3tools/contracts";

export type LogTimeWindow = "1h" | "24h" | "7d" | "all";
export type LogLevelFilter = "all" | "error" | "warning" | "info" | "debug";
export type LogCategoryFilter = "all" | ServerLogCategory;

export interface SystemLogsFilterState {
  readonly query: string;
  readonly category: LogCategoryFilter;
  readonly level: LogLevelFilter;
  readonly timeWindow: LogTimeWindow;
  readonly limit: number;
}

export const DEFAULT_SYSTEM_LOGS_FILTERS: SystemLogsFilterState = {
  query: "",
  category: "all",
  level: "all",
  timeWindow: "24h",
  limit: 300,
};

export const SYSTEM_LOG_CATEGORIES: ReadonlyArray<ServerLogCategory> = [
  "session",
  "config",
  "schedule",
  "update",
  "provider",
  "auth",
  "system",
];

const TIME_WINDOW_MS: Readonly<Record<Exclude<LogTimeWindow, "all">, number>> = {
  "1h": 60 * 60 * 1_000,
  "24h": 24 * 60 * 60 * 1_000,
  "7d": 7 * 24 * 60 * 60 * 1_000,
};

export function resolveLogLevelsForFilter(
  level: LogLevelFilter,
): ReadonlyArray<ServerLogLevel> | undefined {
  switch (level) {
    case "error":
      return ["Error", "Fatal"];
    case "warning":
      return ["Warning"];
    case "info":
      return ["Info"];
    case "debug":
      return ["Debug", "Trace"];
    case "all":
      return undefined;
  }
}

export function resolveLogSinceIso(timeWindow: LogTimeWindow, nowMs: number): string | undefined {
  if (timeWindow === "all") return undefined;
  return new Date(nowMs - TIME_WINDOW_MS[timeWindow]).toISOString();
}

export function buildSystemLogsQueryInput(
  filters: SystemLogsFilterState,
  nowMs: number,
): ServerGetLogsInput {
  const levels = resolveLogLevelsForFilter(filters.level);
  const since = resolveLogSinceIso(filters.timeWindow, nowMs);
  const trimmedQuery = filters.query.trim();
  return {
    ...(levels ? { levels: [...levels] } : {}),
    ...(filters.category !== "all" ? { categories: [filters.category] } : {}),
    ...(trimmedQuery.length > 0 ? { query: trimmedQuery } : {}),
    ...(since ? { since } : {}),
    limit: filters.limit,
  };
}

export function buildSystemLogsExportInput(
  filters: SystemLogsFilterState,
  format: ServerLogExportFormat,
  nowMs: number,
): ServerExportLogsInput {
  const query = buildSystemLogsQueryInput(filters, nowMs);
  return {
    ...query,
    format,
    limit: 10_000,
  };
}

export function formatLogTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  const seconds = pad(date.getSeconds());
  const millis = pad(date.getMilliseconds(), 3);
  return `${month}-${day} ${hours}:${minutes}:${seconds}.${millis}`;
}

export function formatLogEntryForClipboard(entry: ServerLogEntry): string {
  const lines = [
    `[${entry.timestamp}] [${entry.level.toUpperCase()}] [${entry.category}]${
      entry.span ? ` (${entry.span})` : ""
    } ${entry.message}`,
  ];
  if (entry.data && Object.keys(entry.data).length > 0) {
    lines.push(JSON.stringify(entry.data, null, 2));
  }
  if (entry.cause) {
    lines.push(`Cause:\n${entry.cause}`);
  }
  return lines.join("\n");
}
