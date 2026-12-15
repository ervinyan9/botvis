// @effect-diagnostics nodeBuiltinImport:off globalDate:off - The Node CLI takes filesystem fixtures and a fixed Date.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { buildMobileNativeManifest } from "./publish-mobile-native-manifest.mjs";

describe("buildMobileNativeManifest", () => {
  it("updates Android from an APK artifact while preserving an existing iOS entry", () => {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "botvis-mobile-manifest-"));
    try {
      const apkPath = NodePath.join(tmpDir, "Botvis-1.2.0-android-universal.apk");
      NodeFS.writeFileSync(apkPath, "fake-apk-binary");

      const manifest = buildMobileNativeManifest({
        existing: {
          schemaVersion: 1,
          ios: {
            version: "1.1.7",
            build: "8",
            appStoreUrl: "https://apps.apple.com/app/botvis/id6844818601",
          },
        },
        version: "1.2.0",
        releaseUrl: "https://github.com/yaakua/botvis/releases/tag/v1.2.0",
        artifactsDir: tmpDir,
        baseDownloadUrl: "https://downloads.botvis.dev/v1.2.0",
        fallbackDownloadUrl: "https://github.com/yaakua/botvis/releases/download/v1.2.0",
        now: new Date("2026-12-15T00:00:00.000Z"),
      });

      expect(manifest.schemaVersion).toBe(1);
      expect(manifest.android).toMatchObject({
        version: "1.2.0",
        filename: "Botvis-1.2.0-android-universal.apk",
        downloadUrl: "https://downloads.botvis.dev/v1.2.0/Botvis-1.2.0-android-universal.apk",
        fallbackUrl:
          "https://github.com/yaakua/botvis/releases/download/v1.2.0/Botvis-1.2.0-android-universal.apk",
        releaseUrl: "https://github.com/yaakua/botvis/releases/tag/v1.2.0",
        sizeBytes: "fake-apk-binary".length,
      });
      expect(manifest.ios).toEqual({
        version: "1.1.7",
        build: "8",
        appStoreUrl: "https://apps.apple.com/app/botvis/id6844818601",
      });
    } finally {
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("updates iOS without clobbering an existing Android entry", () => {
    const manifest = buildMobileNativeManifest({
      existing: {
        schemaVersion: 1,
        android: {
          version: "1.1.7",
          downloadUrl: "https://downloads.botvis.dev/v1.1.7/Botvis-1.1.7-android-universal.apk",
        },
      },
      iosVersion: "1.2.0",
      iosBuild: "9",
      releaseUrl: "https://github.com/yaakua/botvis/releases/tag/v1.2.0",
      now: new Date("2026-12-15T00:00:00.000Z"),
    });

    expect(manifest.android).toEqual({
      version: "1.1.7",
      downloadUrl: "https://downloads.botvis.dev/v1.1.7/Botvis-1.1.7-android-universal.apk",
    });
    expect(manifest.ios).toEqual({
      version: "1.2.0",
      build: "9",
      appStoreUrl: "https://apps.apple.com/app/botvis/id6844818601",
      releaseUrl: "https://github.com/yaakua/botvis/releases/tag/v1.2.0",
    });
  });
});
