// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  detectAssetHubDiskCandidates,
  loadLocalAssetHubSettings,
  resolveAssetHubStorage,
  saveLocalAssetHubSettings,
} from "./asset-hub-storage.ts";
import { LocalAssetHubStore } from "./asset-hub-store.ts";

const GIB = 1024 * 1024 * 1024;
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Local Asset Hub OS disk-space auto-adaptation", () => {
  it("picks the largest writable non-system data drive on Windows", () => {
    const result = detectAssetHubDiskCandidates({
      platform: "win32",
      homeDir: "C:\\Users\\alice",
      env: { SystemDrive: "C:", LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local" },
      exists: (p) => ["C:\\", "D:\\", "E:\\"].includes(p),
      statfs: (p) => {
        if (p === "C:\\") return { freeBytes: 40 * GIB, totalBytes: 256 * GIB };
        if (p === "D:\\") return { freeBytes: 320 * GIB, totalBytes: 512 * GIB };
        if (p === "E:\\") return { freeBytes: 850 * GIB, totalBytes: 1024 * GIB };
        return null;
      },
      isWritable: () => true,
      getDeviceId: () => null,
      readdirNames: () => [],
    });

    expect(result.recommendedPath).toBe("E:\\BotvisAssetHub");
    expect(result.recommendedSource).toBe("auto_windows_drive");
    expect(result.candidates[0]?.recommended).toBe(true);
    expect(result.candidates.length).toBe(3);
  });

  it("falls back to LOCALAPPDATA on Windows when only C: exists", () => {
    const result = detectAssetHubDiskCandidates({
      platform: "win32",
      homeDir: "C:\\Users\\alice",
      env: { SystemDrive: "C:", LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local" },
      exists: (p) => p === "C:\\",
      statfs: (p) => (p === "C:\\" ? { freeBytes: 120 * GIB, totalBytes: 512 * GIB } : null),
      isWritable: () => true,
      getDeviceId: () => null,
      readdirNames: () => [],
    });

    expect(result.recommendedPath).toBe("C:\\Users\\alice\\AppData\\Local\\Botvis\\asset-hub");
    expect(result.recommendedSource).toBe("default_fallback");
  });

  it("only probes fixed local drives reported by listWindowsFixedDrives so disconnected network drives never stall", () => {
    const probedPaths: string[] = [];
    const result = detectAssetHubDiskCandidates({
      platform: "win32",
      homeDir: "C:\\Users\\alice",
      env: { SystemDrive: "C:", LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local" },
      listWindowsFixedDrives: () => ["C:", "D:"],
      exists: (p) => {
        probedPaths.push(p);
        if (p === "Z:\\") throw new Error("Must never probe disconnected network drive Z:\\");
        return p === "C:\\" || p === "D:\\";
      },
      statfs: (p) => {
        if (p === "C:\\") return { freeBytes: 80 * GIB, totalBytes: 256 * GIB };
        if (p === "D:\\") return { freeBytes: 500 * GIB, totalBytes: 1024 * GIB };
        return null;
      },
      isWritable: () => true,
      getDeviceId: () => null,
      readdirNames: () => [],
    });

    expect(result.recommendedPath).toBe("D:\\BotvisAssetHub");
    expect(probedPaths).toEqual(["D:\\"]);
  });

  it("prefers ~/BotvisAssetHub on macOS when internal APFS drive has ample free space, while exposing external volumes", () => {
    const result = detectAssetHubDiskCandidates({
      platform: "darwin",
      homeDir: "/Users/alice",
      env: {},
      exists: (p) => p === "/Volumes",
      readdirNames: (p) => (p === "/Volumes" ? ["Macintosh HD", "MediaSSD"] : []),
      getDeviceId: (p) => (p === "/Users/alice" ? 1 : p === "/Volumes/MediaSSD" ? 2 : 1),
      statfs: (p) => {
        if (p === "/Users/alice") return { freeBytes: 180 * GIB, totalBytes: 1000 * GIB };
        if (p === "/Volumes/MediaSSD") return { freeBytes: 1600 * GIB, totalBytes: 2000 * GIB };
        return null;
      },
      isWritable: () => true,
    });

    expect(result.recommendedPath).toBe("/Users/alice/BotvisAssetHub");
    expect(result.recommendedSource).toBe("auto_macos_home");
    expect(result.candidates.map((c) => c.path)).toEqual([
      "/Users/alice/BotvisAssetHub",
      "/Volumes/MediaSSD/BotvisAssetHub",
    ]);
  });

  it("recommends a large writable /Volumes drive on macOS when internal home space is critically low", () => {
    const result = detectAssetHubDiskCandidates({
      platform: "darwin",
      homeDir: "/Users/alice",
      env: {},
      exists: (p) => p === "/Volumes",
      readdirNames: (p) => (p === "/Volumes" ? ["DataDrive"] : []),
      getDeviceId: (p) => (p === "/Users/alice" ? 1 : 2),
      statfs: (p) => {
        if (p === "/Users/alice") return { freeBytes: 8 * GIB, totalBytes: 256 * GIB };
        if (p === "/Volumes/DataDrive") return { freeBytes: 900 * GIB, totalBytes: 1000 * GIB };
        return null;
      },
      isWritable: () => true,
    });

    expect(result.recommendedPath).toBe("/Volumes/DataDrive/BotvisAssetHub");
    expect(result.recommendedSource).toBe("auto_macos_volume");
  });

  it("picks larger writable /data mount on Linux and respects custom storage override", () => {
    const autoResolved = resolveAssetHubStorage(null, {
      platform: "linux",
      homeDir: "/home/alice",
      env: {},
      exists: (p) => p === "/data",
      readdirNames: () => [],
      getDeviceId: (p) => (p === "/home/alice" ? 10 : 20),
      statfs: (p) => {
        if (p === "/home/alice") return { freeBytes: 30 * GIB, totalBytes: 100 * GIB };
        if (p === "/data") return { freeBytes: 500 * GIB, totalBytes: 1000 * GIB };
        return null;
      },
      isWritable: () => true,
    });
    expect(autoResolved.effectiveStorageDir).toBe("/data/BotvisAssetHub");
    expect(autoResolved.storageSource).toBe("auto_linux_mount");

    const customResolved = resolveAssetHubStorage("/tmp/my-custom-assets", {
      platform: "linux",
      homeDir: "/home/alice",
      env: {},
      exists: () => false,
      readdirNames: () => [],
      getDeviceId: () => 10,
      statfs: () => ({ freeBytes: 50 * GIB, totalBytes: 100 * GIB }),
      isWritable: () => true,
    });
    expect(customResolved.storageSource).toBe("custom");
    expect(customResolved.effectiveStorageDir).toBe(NodePath.resolve("/tmp/my-custom-assets"));
  });

  it("persists and reloads LocalAssetHubSettings with enabled=true by default", () => {
    const dataDir = makeTempDir("botvis-ah-settings-");
    const initial = loadLocalAssetHubSettings(dataDir);
    expect(initial.enabled).toBe(true);
    expect(initial.apiPort).toBe(14321);
    expect(initial.apiToken.startsWith("bvah_")).toBe(true);

    saveLocalAssetHubSettings(dataDir, {
      ...initial,
      enabled: false,
      customStorageDir: "/tmp/custom-ah",
      allowRemoteAccess: true,
    });
    const reloaded = loadLocalAssetHubSettings(dataDir);
    expect(reloaded.enabled).toBe(false);
    expect(reloaded.customStorageDir).toBe("/tmp/custom-ah");
    expect(reloaded.allowRemoteAccess).toBe(true);
    expect(reloaded.apiToken).toBe(initial.apiToken);
  });
});

describe("LocalAssetHubStore CRUD & PAH semantics", () => {
  it("manages projects, assets, signed media URLs, content packages, reviews, and publish records", () => {
    const storageDir = makeTempDir("botvis-ah-store-");
    const store = new LocalAssetHubStore(storageDir);
    try {
      const platforms = store.listPlatforms();
      expect(platforms.some((p) => p.slug === "xiaohongshu")).toBe(true);
      expect(platforms.some((p) => p.slug === "youtube")).toBe(true);

      const project = store.createProject({
        name: "Botvis Demo",
        project_type: "website",
        category: "AI Tools",
      });
      expect(project.slug).toBe("botvis-demo");

      const asset = store.saveAsset({
        project_id: project.id,
        title: "Cover Poster",
        asset_category: "final_creative",
        original_filename: "cover.png",
        mime_type: "image/png",
        content_buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        tags: ["cover", "launch"],
        status: "draft",
      });
      expect(asset.media_type).toBe("image");
      expect(asset.media_url).toContain("/api/media/");
      expect(asset.media_url).toContain("sig=");

      const parsedUrl = new URL(asset.media_url, "http://127.0.0.1:14321");
      expect(
        store.verifyMediaSignature(
          asset.r2_key,
          parsedUrl.searchParams.get("exp"),
          parsedUrl.searchParams.get("sig"),
        ),
      ).toBe(true);
      expect(
        store.verifyMediaSignature(asset.r2_key, parsedUrl.searchParams.get("exp"), "bad_sig"),
      ).toBe(false);

      const pkg = store.createPackage({
        project_id: project.id,
        platform: "xiaohongshu",
        title: "新品发布",
        body_text: "本地资产库正式上线！",
        hashtags: ["#Botvis", "#AI"],
        status: "pending_review",
        attached_assets: [{ asset_id: asset.id, role_in_package: "cover", sort_order: 0 }],
      });
      expect(pkg.attached_assets).toHaveLength(1);
      expect(pkg.attached_assets[0]?.role_in_package).toBe("cover");

      // Approve package -> also approves draft asset and returns queued_task_id
      const reviewReceipt = store.reviewPackage(pkg.id, "approve", "Looks good");
      expect(reviewReceipt.package.status).toBe("approved");
      expect(reviewReceipt.queued_task_id).toBeTruthy();
      expect(store.getAsset(asset.id)?.status).toBe("approved");

      // Record multi-platform publishes for the same package -> merges target_platforms and preserves independent records
      const pubXhs = store.createPublishRecord({
        package_id: pkg.id,
        platform: "xiaohongshu",
        post_url: "https://www.xiaohongshu.com/explore/123",
      });
      const pubDouyin = store.createPublishRecord({
        package_id: pkg.id,
        platform: "douyin",
        post_url: "https://www.douyin.com/video/456",
      });
      const pubChannels = store.createPublishRecord({
        package_id: pkg.id,
        platform: "wechat_channels",
      });
      expect(pubXhs.status).toBe("published");
      const afterMultiPub = store.getPackage(pkg.id)!;
      expect(afterMultiPub.status).toBe("published");
      expect(afterMultiPub.target_platforms).toEqual(
        expect.arrayContaining(["xiaohongshu", "douyin", "wechat_channels"]),
      );
      expect(afterMultiPub.publish_records.map((r) => r.platform)).toEqual(
        expect.arrayContaining(["xiaohongshu", "douyin", "wechat_channels"]),
      );

      // Deleting one platform record keeps the package published on remaining platforms
      expect(store.deletePublishRecord(pubDouyin.id)).toBe(true);
      expect(store.getPackage(pkg.id)?.status).toBe("published");
      expect(store.getPackage(pkg.id)?.publish_records).toHaveLength(2);

      // Deleting remaining publish records -> reverts package status back to approved
      expect(store.deletePublishRecord(pubXhs.id)).toBe(true);
      expect(store.deletePublishRecord(pubChannels.id)).toBe(true);
      expect(store.getPackage(pkg.id)?.status).toBe("approved");

      const stats = store.getStorageStats();
      expect(stats.totalProjects).toBe(1);
      expect(stats.totalAssets).toBe(1);
      expect(stats.totalPackages).toBe(1);
      expect(stats.totalMediaBytes).toBe(8);
    } finally {
      store.close();
    }
  });
});
