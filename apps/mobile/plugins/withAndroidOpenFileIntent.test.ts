import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { AndroidConfig, compileModsAsync, XML } from "expo/config-plugins";
import { afterEach, describe, expect, it } from "vite-plus/test";

import withAndroidOpenFileIntent from "./withAndroidOpenFileIntent.cjs";

const MANIFEST = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:name=".MainApplication">
    <activity android:name=".MainActivity" android:exported="true">
      <intent-filter>
        <action android:name="android.intent.action.MAIN"/>
        <category android:name="android.intent.category.LAUNCHER"/>
      </intent-filter>
    </activity>
  </application>
</manifest>`;

const MAIN_ACTIVITY = `package dev.botvis.mobile

import android.os.Build
import android.os.Bundle

import com.facebook.react.ReactActivity

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null)
  }

  override fun getMainComponentName(): String = "main"
}
`;

const projectRoots: string[] = [];

afterEach(() => {
  for (const root of projectRoots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

async function prebuildAndroid(input = { manifest: MANIFEST, mainActivity: MAIN_ACTIVITY }) {
  const projectRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "open-file-intent-"));
  projectRoots.push(projectRoot);
  const sourceRoot = NodePath.join(projectRoot, "android/app/src/main");
  const activityPath = NodePath.join(sourceRoot, "java/dev/botvis/mobile/MainActivity.kt");
  const manifestPath = NodePath.join(sourceRoot, "AndroidManifest.xml");
  NodeFS.mkdirSync(NodePath.dirname(activityPath), { recursive: true });
  NodeFS.writeFileSync(manifestPath, input.manifest);
  NodeFS.writeFileSync(activityPath, input.mainActivity);

  const config = withAndroidOpenFileIntent({
    name: "Botvis",
    slug: "botvis",
  });
  await compileModsAsync(config, {
    projectRoot,
    platforms: ["android"],
  });
  return {
    manifest: NodeFS.readFileSync(manifestPath, "utf8"),
    mainActivity: NodeFS.readFileSync(activityPath, "utf8"),
  };
}

describe("withAndroidOpenFileIntent", () => {
  it("registers ACTION_VIEW for content/file URIs with zip and common document MIME types", async () => {
    const { manifest } = await prebuildAndroid();
    const mainActivity = AndroidConfig.Manifest.getMainActivityOrThrow(
      (await XML.parseXMLAsync(manifest)) as AndroidConfig.Manifest.AndroidManifest,
    );

    const openFileFilters = (mainActivity["intent-filter"] ?? []).filter(
      (filter) =>
        (filter.$ as Record<string, string | undefined> | undefined)?.[
          "botvis-open-file-intent-filter"
        ] === "true",
    );
    expect(openFileFilters).toHaveLength(1);
    const filter = openFileFilters[0]!;
    expect(filter.action?.map((a) => a.$["android:name"])).toEqual(["android.intent.action.VIEW"]);
    expect(filter.category?.map((c) => c.$["android:name"])).toEqual([
      "android.intent.category.DEFAULT",
    ]);

    const schemes = (filter.data ?? []).map((d) => d.$["android:scheme"]).filter(Boolean);
    const mimeTypes = (filter.data ?? []).map((d) => d.$["android:mimeType"]).filter(Boolean);
    expect(schemes).toEqual(["content", "file"]);
    expect(mimeTypes).toEqual(
      expect.arrayContaining([
        "application/zip",
        "application/x-zip-compressed",
        "application/pdf",
        "text/*",
        "application/json",
        "application/octet-stream",
      ]),
    );
    expect(mimeTypes).not.toContain("image/*");
    expect(mimeTypes).not.toContain("video/*");
  });

  it("normalizes file ACTION_VIEW intents before super.onCreate and in onNewIntent, idempotently", async () => {
    const once = await prebuildAndroid();

    expect(once.mainActivity).toMatch(
      /override fun onCreate\(savedInstanceState: Bundle\?\)\s*\{[\s\S]*?normalizeIncomingFileViewIntent\(intent\)[\s\S]*?super\.onCreate\(null\)/,
    );
    expect(once.mainActivity).toContain("override fun onNewIntent(intent: Intent)");
    expect(once.mainActivity).toContain("Intent(Intent.ACTION_SEND)");
    expect(once.mainActivity).toContain("FLAG_GRANT_READ_URI_PERMISSION");

    expect(await prebuildAndroid(once)).toEqual(once);
  });
});
