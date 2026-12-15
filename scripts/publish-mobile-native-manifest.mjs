#!/usr/bin/env node

import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const DEFAULT_IOS_APP_STORE_URL = "https://apps.apple.com/app/botvis/id6844818601";

function printUsage() {
  console.log(`Usage: node scripts/publish-mobile-native-manifest.mjs [options]

Generates or updates downloads.botvis.dev/mobile/latest.json without overwriting
unrelated platforms when only Android or only iOS ships a new native shell.

Options:
  --existing-manifest <path>     Optional path to previously downloaded mobile/latest.json
  --output <path>                Output JSON path (required)
  --version <ver>                Release version for the platform(s) being updated
  --release-url <url>            Public GitHub Release page URL
  --artifacts-dir <dir>          Directory containing built release artifacts (detects Android APK)
  --base-download-url <url>      Primary base URL for APK downloads (e.g. https://downloads.botvis.dev/v1.2.0)
  --fallback-download-url <url>  Fallback APK download base URL (e.g. GitHub Releases download URL)
  --android-version <ver>        Explicit Android native version (overrides --version)
  --android-build <build>        Optional Android versionCode / build string
  --android-min-supported <ver>  Optional minimum supported Android native version
  --ios-version <ver>            Optional iOS native version (only set when iOS is live on App Store)
  --ios-build <build>            Optional iOS CFBundleVersion string
  --ios-app-store-url <url>      Optional App Store URL (default: ${DEFAULT_IOS_APP_STORE_URL})
  --ios-testflight-url <url>     Optional public TestFlight URL
  --ios-min-supported <ver>      Optional minimum supported iOS native version
  -h, --help                     Show this help message
`);
}

function normalizeVersion(raw) {
  return String(raw || "")
    .trim()
    .replace(/^v/i, "");
}

function normalizeUrl(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported URL protocol: ${trimmed}`);
  }
  return parsed.toString();
}

function sha256File(filePath) {
  const hash = NodeCrypto.createHash("sha256");
  hash.update(NodeFS.readFileSync(filePath));
  return hash.digest("hex");
}

function findAndroidApkArtifact(artifactsDir) {
  if (!artifactsDir || !NodeFS.existsSync(artifactsDir)) {
    return null;
  }
  const entries = NodeFS.readdirSync(artifactsDir, { withFileTypes: true }).toSorted((a, b) =>
    a.name.localeCompare(b.name),
  );
  const apkEntry = entries.find(
    (entry) =>
      entry.isFile() && !entry.name.startsWith(".") && entry.name.toLowerCase().endsWith(".apk"),
  );
  if (!apkEntry) {
    return null;
  }
  const fullPath = NodePath.join(artifactsDir, apkEntry.name);
  const stat = NodeFS.statSync(fullPath);
  return {
    filename: apkEntry.name,
    sizeBytes: stat.size,
    sha256: sha256File(fullPath),
  };
}

function readExistingManifest(filePath) {
  if (!filePath || !NodeFS.existsSync(filePath)) {
    return null;
  }
  const raw = NodeFS.readFileSync(filePath, "utf8").trim();
  if (!raw) return null;
  const parsed = JSON.parse(raw);
  return parsed && typeof parsed === "object" ? parsed : null;
}

export function buildMobileNativeManifest({
  existing = /** @type {{schemaVersion?: number, ios?: Record<string, unknown>, android?: Record<string, unknown>} | null} */ (
    null
  ),
  version = "",
  releaseUrl = "",
  artifactsDir = "",
  baseDownloadUrl = "",
  fallbackDownloadUrl = "",
  androidVersion = "",
  androidBuild = "",
  androidMinSupported = "",
  iosVersion = "",
  iosBuild = "",
  iosAppStoreUrl = "",
  iosTestflightUrl = "",
  iosMinSupported = "",
  now = new Date(),
}) {
  const normalizedReleaseUrl = releaseUrl ? normalizeUrl(releaseUrl) : "";
  const apk = findAndroidApkArtifact(artifactsDir);

  let android =
    existing && typeof existing.android === "object" && existing.android !== null
      ? { ...existing.android }
      : undefined;

  const resolvedAndroidVersion = normalizeVersion(androidVersion || (apk ? version : ""));
  if (apk && resolvedAndroidVersion) {
    const normalizedBase = baseDownloadUrl.replace(/\/+$/, "");
    const normalizedFallback = fallbackDownloadUrl.replace(/\/+$/, "");
    if (!normalizedBase) {
      throw new Error("--base-download-url is required when publishing an Android APK.");
    }
    const encodedFilename = encodeURIComponent(apk.filename);
    const downloadUrl = normalizeUrl(`${normalizedBase}/${encodedFilename}`);
    const fallbackUrl = normalizedFallback
      ? normalizeUrl(`${normalizedFallback}/${encodedFilename}`)
      : normalizedReleaseUrl || "";
    android = {
      version: resolvedAndroidVersion,
      ...(androidBuild ? { build: String(androidBuild).trim() } : {}),
      downloadUrl,
      ...(fallbackUrl ? { fallbackUrl } : {}),
      ...(normalizedReleaseUrl ? { releaseUrl: normalizedReleaseUrl } : {}),
      filename: apk.filename,
      sizeBytes: apk.sizeBytes,
      sha256: apk.sha256,
      ...(androidMinSupported
        ? { minSupportedVersion: normalizeVersion(androidMinSupported) }
        : existing?.android?.minSupportedVersion
          ? { minSupportedVersion: normalizeVersion(existing.android.minSupportedVersion) }
          : {}),
    };
  } else if (androidMinSupported && android) {
    android.minSupportedVersion = normalizeVersion(androidMinSupported);
  }

  let ios =
    existing && typeof existing.ios === "object" && existing.ios !== null
      ? { ...existing.ios }
      : undefined;

  const resolvedIosVersion = normalizeVersion(iosVersion);
  const resolvedAppStoreUrl = normalizeUrl(
    iosAppStoreUrl || ios?.appStoreUrl || DEFAULT_IOS_APP_STORE_URL,
  );
  const resolvedTestflightUrl = iosTestflightUrl
    ? normalizeUrl(iosTestflightUrl)
    : ios?.testflightUrl || "";

  if (resolvedIosVersion) {
    ios = {
      version: resolvedIosVersion,
      ...(iosBuild ? { build: String(iosBuild).trim() } : {}),
      appStoreUrl: resolvedAppStoreUrl,
      ...(resolvedTestflightUrl ? { testflightUrl: resolvedTestflightUrl } : {}),
      ...(normalizedReleaseUrl ? { releaseUrl: normalizedReleaseUrl } : {}),
      ...(iosMinSupported
        ? { minSupportedVersion: normalizeVersion(iosMinSupported) }
        : ios?.minSupportedVersion
          ? { minSupportedVersion: normalizeVersion(ios.minSupportedVersion) }
          : {}),
    };
  } else if (ios) {
    ios = {
      ...ios,
      appStoreUrl: resolvedAppStoreUrl,
      ...(resolvedTestflightUrl ? { testflightUrl: resolvedTestflightUrl } : {}),
      ...(iosMinSupported ? { minSupportedVersion: normalizeVersion(iosMinSupported) } : {}),
    };
  } else if (iosAppStoreUrl || iosTestflightUrl || iosMinSupported) {
    ios = {
      appStoreUrl: resolvedAppStoreUrl,
      ...(resolvedTestflightUrl ? { testflightUrl: resolvedTestflightUrl } : {}),
      ...(iosMinSupported ? { minSupportedVersion: normalizeVersion(iosMinSupported) } : {}),
    };
  }

  return {
    schemaVersion: 1,
    updatedAt: now.toISOString(),
    ...(android ? { android } : {}),
    ...(ios ? { ios } : {}),
  };
}

function parseArgs(argv) {
  const args = {
    existingManifest: "",
    output: "",
    version: "",
    releaseUrl: "",
    artifactsDir: "",
    baseDownloadUrl: "",
    fallbackDownloadUrl: "",
    androidVersion: "",
    androidBuild: "",
    androidMinSupported: "",
    iosVersion: "",
    iosBuild: "",
    iosAppStoreUrl: "",
    iosTestflightUrl: "",
    iosMinSupported: "",
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const nextValue = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${arg}`);
      }
      i += 1;
      return argv[i];
    };
    const read = (flag, key) => {
      if (arg === flag) {
        args[key] = nextValue().trim();
        return true;
      }
      if (arg.startsWith(`${flag}=`)) {
        args[key] = arg.slice(flag.length + 1).trim();
        return true;
      }
      return false;
    };

    if (
      read("--existing-manifest", "existingManifest") ||
      read("--output", "output") ||
      read("--version", "version") ||
      read("--release-url", "releaseUrl") ||
      read("--artifacts-dir", "artifactsDir") ||
      read("--base-download-url", "baseDownloadUrl") ||
      read("--fallback-download-url", "fallbackDownloadUrl") ||
      read("--android-version", "androidVersion") ||
      read("--android-build", "androidBuild") ||
      read("--android-min-supported", "androidMinSupported") ||
      read("--ios-version", "iosVersion") ||
      read("--ios-build", "iosBuild") ||
      read("--ios-app-store-url", "iosAppStoreUrl") ||
      read("--ios-testflight-url", "iosTestflightUrl") ||
      read("--ios-min-supported", "iosMinSupported")
    ) {
      continue;
    }
    if (arg === "-h" || arg === "--help") {
      printUsage();
      process.exit(0);
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.output) {
    throw new Error("--output is required.");
  }

  const existing = readExistingManifest(args.existingManifest);
  const manifest = buildMobileNativeManifest({
    existing,
    version: args.version,
    releaseUrl: args.releaseUrl,
    artifactsDir: args.artifactsDir,
    baseDownloadUrl: args.baseDownloadUrl,
    fallbackDownloadUrl: args.fallbackDownloadUrl,
    androidVersion: args.androidVersion,
    androidBuild: args.androidBuild,
    androidMinSupported: args.androidMinSupported,
    iosVersion: args.iosVersion,
    iosBuild: args.iosBuild,
    iosAppStoreUrl: args.iosAppStoreUrl,
    iosTestflightUrl: args.iosTestflightUrl,
    iosMinSupported: args.iosMinSupported,
  });

  if (!manifest.android && !manifest.ios) {
    throw new Error(
      "Refusing to write an empty mobile native manifest (no Android APK or iOS entry found).",
    );
  }

  const outputPath = NodePath.resolve(args.output);
  NodeFS.mkdirSync(NodePath.dirname(outputPath), { recursive: true });
  NodeFS.writeFileSync(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(
    `Wrote mobile native manifest (android=${manifest.android?.version ?? "none"}, ios=${manifest.ios?.version ?? "none"}) to ${args.output}.`,
  );
}

if (
  process.argv[1] &&
  NodePath.resolve(process.argv[1]) === NodePath.resolve(NodeURL.fileURLToPath(import.meta.url))
) {
  try {
    main();
  } catch (error) {
    console.error(`[publish-mobile-native-manifest] Error: ${error.message}`);
    process.exit(1);
  }
}
