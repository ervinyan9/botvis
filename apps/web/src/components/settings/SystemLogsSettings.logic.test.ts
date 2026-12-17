import { describe, expect, it } from "vite-plus/test";

import {
  buildSystemLogsExportInput,
  buildSystemLogsQueryInput,
  DEFAULT_SYSTEM_LOGS_FILTERS,
  formatLogEntryForClipboard,
  resolveLogLevelsForFilter,
  resolveLogSinceIso,
} from "./SystemLogsSettings.logic";

describe("SystemLogsSettings.logic", () => {
  it("maps level filters to server log levels", () => {
    expect(resolveLogLevelsForFilter("all")).toBeUndefined();
    expect(resolveLogLevelsForFilter("error")).toEqual(["Error", "Fatal"]);
    expect(resolveLogLevelsForFilter("warning")).toEqual(["Warning"]);
    expect(resolveLogLevelsForFilter("info")).toEqual(["Info"]);
    expect(resolveLogLevelsForFilter("debug")).toEqual(["Debug", "Trace"]);
  });

  it("builds query and export inputs with trimmed search and time bounds", () => {
    const nowMs = Date.parse("2026-12-17T12:00:00.000Z");
    expect(resolveLogSinceIso("all", nowMs)).toBeUndefined();
    expect(resolveLogSinceIso("1h", nowMs)).toBe("2026-12-17T11:00:00.000Z");

    const queryInput = buildSystemLogsQueryInput(
      {
        ...DEFAULT_SYSTEM_LOGS_FILTERS,
        query: "  claude  ",
        category: "update",
        level: "error",
        timeWindow: "1h",
      },
      nowMs,
    );
    expect(queryInput).toEqual({
      levels: ["Error", "Fatal"],
      categories: ["update"],
      query: "claude",
      since: "2026-12-17T11:00:00.000Z",
      limit: 300,
    });

    const exportInput = buildSystemLogsExportInput(
      {
        ...DEFAULT_SYSTEM_LOGS_FILTERS,
        category: "schedule",
        timeWindow: "all",
      },
      "ndjson",
      nowMs,
    );
    expect(exportInput).toEqual({
      categories: ["schedule"],
      format: "ndjson",
      limit: 10_000,
    });
  });

  it("formats structured log entries for clipboard copying", () => {
    const formatted = formatLogEntryForClipboard({
      timestamp: "2026-12-17T05:00:00.000Z",
      level: "Warning",
      category: "update",
      message: "Provider update command failed",
      span: "ProviderMaintenanceRunner.updateProvider",
      data: { provider: "claudeAgent", exitCode: 1 },
      cause: "ECONNREFUSED",
    });
    expect(formatted).toContain(
      "[2026-12-17T05:00:00.000Z] [WARNING] [update] (ProviderMaintenanceRunner.updateProvider) Provider update command failed",
    );
    expect(formatted).toContain('"provider": "claudeAgent"');
    expect(formatted).toContain("Cause:\nECONNREFUSED");
  });
});
