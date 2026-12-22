import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { BotvisControlPlane } from "./runtime.ts";
import { BOT_TEMPLATES } from "./seed.ts";
import {
  checkTemplateDependencies,
  extractVersionString,
  installTemplateDependency,
  type CommandExecutor,
} from "./templateDependencies.ts";

describe("Bot Store template dependencies & cluster deployment", () => {
  it("parses semver and date-based versions from CLI output", () => {
    expect(extractVersionString("ffmpeg version 7.1.1 Copyright (c) 2000-2024")).toBe("7.1.1");
    expect(extractVersionString("2025.09.26\n")).toBe("2025.09.26");
    expect(extractVersionString("v22.14.0\n")).toBe("22.14.0");
  });

  it("checks installed vs missing binaries and supports whitelist online install", async () => {
    const cluster = BOT_TEMPLATES.find((item) => item.id === "cluster-ecom-fullchain")!;
    expect(cluster).toBeDefined();

    const installed = new Set<string>(["brew", "python3"]);
    const executedCommands: string[] = [];

    const mockExec: CommandExecutor = async (cmd, args) => {
      executedCommands.push(`${cmd} ${args.join(" ")}`);
      if (cmd === "which" || cmd === "where") {
        const bin = args[0] ?? "";
        return installed.has(bin)
          ? { ok: true, stdout: `/opt/homebrew/bin/${bin}\n`, stderr: "" }
          : { ok: false, stdout: "", stderr: "not found", code: 1 };
      }
      if (cmd === "python3" && args[0] === "--version") {
        return { ok: true, stdout: "Python 3.12.8\n", stderr: "" };
      }
      if (cmd === "brew" && args[0] === "install" && args[1] === "ffmpeg") {
        installed.add("ffmpeg");
        return { ok: true, stdout: "==> Pouring ffmpeg--7.1.1.bottle.tar.gz\n", stderr: "" };
      }
      if (cmd === "ffmpeg" && args[0] === "-version") {
        return { ok: true, stdout: "ffmpeg version 7.1.1 Copyright\n", stderr: "" };
      }
      return { ok: false, stdout: "", stderr: "unexpected command", code: 1 };
    };

    const before = await checkTemplateDependencies(cluster, { exec: mockExec });
    expect(before.allRequiredSatisfied).toBe(false);
    const ffmpegBefore = before.items.find((item) => item.dependencyId === "dep-ffmpeg");
    expect(ffmpegBefore?.status).toBe("missing");
    expect(ffmpegBefore?.installable).toBe(true);
    const pyBefore = before.items.find((item) => item.dependencyId === "dep-python3");
    expect(pyBefore?.status).toBe("installed");
    expect(pyBefore?.detectedVersion).toBe("3.12.8");

    const installResult = await installTemplateDependency(cluster, "dep-ffmpeg", {
      exec: mockExec,
    });
    expect(installResult.ok).toBe(true);
    expect(installResult.status).toBe("installed");
    expect(installResult.detectedVersion).toBe("7.1.1");
    expect(installResult.command).toBe("brew install ffmpeg");
    expect(executedCommands).toContain("brew install ffmpeg");

    const after = await checkTemplateDependencies(cluster, { exec: mockExec });
    expect(after.allRequiredSatisfied).toBe(true);

    // Unknown dependency IDs are strictly rejected (no arbitrary command execution)
    const unknown = await installTemplateDependency(cluster, "dep-evil;rm-rf", {
      exec: mockExec,
    });
    expect(unknown.ok).toBe(false);
    expect(unknown.status).toBe("error");
  });

  it("deploys a multi-Bot cluster in one click and reuses existing member Bots", () => {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "botvis-cluster-test-"));
    try {
      const cp = new BotvisControlPlane({ dataDir: tmpDir });
      const result = cp.installBotTemplate("cluster-ecom-fullchain", { locale: "zh" });
      expect(result.kind).toBe("cluster");
      expect(result.bots).toHaveLength(3);
      expect(result.bots.map((b) => b.name)).toEqual([
        "商品视觉出图 Bot",
        "电商卖点与详情文案 Bot",
        "带货音视频加工 Bot",
      ]);
      expect(result.bots[0]?.tags).toContain("cluster:cluster-ecom-fullchain");

      // Second call reuses existing Bots instead of creating duplicates
      const second = cp.installBotTemplate("cluster-ecom-fullchain", {
        locale: "zh",
        reuseExisting: true,
      });
      expect(second.bots.map((b) => b.id)).toEqual(result.bots.map((b) => b.id));
      cp.close();
    } finally {
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
