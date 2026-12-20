// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { stageWebAssets } from "./build-wails-desktop.mjs";

describe("build-wails-desktop stageWebAssets", () => {
  it("strips .map sourcemaps recursively and removes stale target files", () => {
    const tmpRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "botvis-stage-web-"));
    try {
      const srcDir = NodePath.join(tmpRoot, "dist");
      const dstDir = NodePath.join(tmpRoot, "staged");
      NodeFS.mkdirSync(NodePath.join(srcDir, "assets"), { recursive: true });
      NodeFS.mkdirSync(NodePath.join(dstDir, "assets"), { recursive: true });

      NodeFS.writeFileSync(NodePath.join(srcDir, "index.html"), "<html></html>");
      NodeFS.writeFileSync(NodePath.join(srcDir, "assets", "main.js"), "console.log('ok');");
      NodeFS.writeFileSync(NodePath.join(srcDir, "assets", "main.js.map"), '{"version":3}');
      NodeFS.writeFileSync(NodePath.join(srcDir, "assets", "style.css"), "body{}");
      NodeFS.writeFileSync(NodePath.join(srcDir, "assets", "style.css.map"), '{"version":3}');
      NodeFS.writeFileSync(NodePath.join(dstDir, "assets", "stale.js.map"), "stale");

      stageWebAssets(srcDir, dstDir);

      expect(NodeFS.existsSync(NodePath.join(dstDir, "index.html"))).toBe(true);
      expect(NodeFS.existsSync(NodePath.join(dstDir, "assets", "main.js"))).toBe(true);
      expect(NodeFS.existsSync(NodePath.join(dstDir, "assets", "style.css"))).toBe(true);
      expect(NodeFS.existsSync(NodePath.join(dstDir, "assets", "main.js.map"))).toBe(false);
      expect(NodeFS.existsSync(NodePath.join(dstDir, "assets", "style.css.map"))).toBe(false);
      expect(NodeFS.existsSync(NodePath.join(dstDir, "assets", "stale.js.map"))).toBe(false);
    } finally {
      NodeFS.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
