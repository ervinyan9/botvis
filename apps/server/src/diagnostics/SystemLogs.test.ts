import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { exportSystemLogs, readSystemLogs } from "./SystemLogs.ts";

it.layer(NodeServices.layer)("SystemLogs", (it) => {
  it.effect("returns empty results gracefully when the log file does not exist yet", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped();
      const logFilePath = path.join(dir, "server.log.ndjson");

      const result = yield* readSystemLogs({
        logFilePath,
        maxFiles: 3,
        input: {},
      });

      expect(result.entries).toEqual([]);
      expect(result.totalMatched).toBe(0);
      expect(result.truncated).toBe(false);
      expect(result.scannedFilePaths).toEqual([]);
      expect(Option.isNone(result.error)).toBe(true);
    }),
  );

  it.effect(
    "scans rotated log files, skips malformed lines, and filters by level/category/query/time",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped();
        const logFilePath = path.join(dir, "server.log.ndjson");

        yield* fs.writeFileString(
          `${logFilePath}.1`,
          [
            JSON.stringify({
              timestamp: "2026-12-17T01:00:00.000Z",
              level: "Info",
              category: "config",
              message: "Server settings updated",
              data: { changedKeys: ["theme"] },
            }),
            "not-valid-json",
            JSON.stringify({
              timestamp: "2026-12-17T02:00:00.000Z",
              level: "Warning",
              category: "update",
              message: "Provider update command failed",
              data: { provider: "claudeAgent", exitCode: 1 },
              cause: "ECONNREFUSED 35.190.46.17:443",
            }),
          ].join("\n") + "\n",
        );

        yield* fs.writeFileString(
          logFilePath,
          [
            JSON.stringify({
              timestamp: "2026-12-17T03:00:00.000Z",
              level: "Info",
              category: "schedule",
              message: "Scheduled task run dispatched",
              data: { taskId: "sched-1" },
            }),
            JSON.stringify({
              timestamp: "2026-12-17T04:00:00.000Z",
              level: "Error",
              category: "session",
              message: "Session turn start failed",
              span: "ProviderTurnStartService.settleStartFailure",
            }),
          ].join("\n") + "\n",
        );

        const all = yield* readSystemLogs({
          logFilePath,
          maxFiles: 2,
          input: { limit: 2 },
        });

        expect(all.totalMatched).toBe(4);
        expect(all.truncated).toBe(true);
        expect(all.entries.map((entry) => entry.message)).toEqual([
          "Session turn start failed",
          "Scheduled task run dispatched",
        ]);
        expect(all.levelCounts).toEqual({ Info: 2, Warning: 1, Error: 1 });
        expect(all.categoryCounts).toEqual({ config: 1, update: 1, schedule: 1, session: 1 });

        const filtered = yield* readSystemLogs({
          logFilePath,
          maxFiles: 2,
          input: {
            categories: ["update"],
            levels: ["Warning", "Error"],
            query: "econnrefused",
          },
        });
        expect(filtered.totalMatched).toBe(1);
        expect(filtered.entries[0]?.message).toBe("Provider update command failed");
        expect(filtered.entries[0]?.cause).toContain("ECONNREFUSED");

        const windowed = yield* readSystemLogs({
          logFilePath,
          maxFiles: 2,
          input: {
            since: "2026-12-17T02:30:00.000Z",
            until: "2026-12-17T03:30:00.000Z",
          },
        });
        expect(windowed.entries.map((entry) => entry.category)).toEqual(["schedule"]);
      }),
  );

  it.effect("exports filtered logs in chronological text and ndjson formats", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped();
      const logFilePath = path.join(dir, "server.log.ndjson");

      yield* fs.writeFileString(
        logFilePath,
        [
          JSON.stringify({
            timestamp: "2026-12-17T01:00:00.000Z",
            level: "Info",
            category: "update",
            message: "Provider update started",
            data: { provider: "claudeAgent" },
          }),
          JSON.stringify({
            timestamp: "2026-12-17T01:05:00.000Z",
            level: "Warning",
            category: "update",
            message: "Provider update failed",
            cause: "Network unreachable",
          }),
        ].join("\n") + "\n",
      );

      const exportedAt = DateTime.makeUnsafe("2026-12-17T05:00:00.000Z");

      const textExport = yield* exportSystemLogs({
        logFilePath,
        maxFiles: 2,
        exportedAt,
        input: { format: "text", categories: ["update"] },
      });
      expect(textExport.fileName).toBe("botvis-logs-2026-12-17T05-00-00Z.log");
      expect(textExport.mimeType).toBe("text/plain;charset=utf-8");
      expect(textExport.entryCount).toBe(2);
      expect(textExport.content).toContain("# Botvis System Logs Export");
      expect(textExport.content.indexOf("Provider update started")).toBeLessThan(
        textExport.content.indexOf("Provider update failed"),
      );
      expect(textExport.content).toContain("cause: Network unreachable");

      const ndjsonExport = yield* exportSystemLogs({
        logFilePath,
        maxFiles: 2,
        exportedAt,
        input: { format: "ndjson", categories: ["update"] },
      });
      expect(ndjsonExport.fileName).toBe("botvis-logs-2026-12-17T05-00-00Z.ndjson");
      expect(ndjsonExport.mimeType).toBe("application/x-ndjson");
      expect(ndjsonExport.content.trim().split("\n")).toHaveLength(2);
    }),
  );
});
