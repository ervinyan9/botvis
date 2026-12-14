import { describe, expect, it } from "vite-plus/test";

import { isReleaseChoreCommit } from "./generate-bilingual-release-notes.mjs";
import {
  buildPendingChangesCommitMessage,
  parseArgs,
  partitionUntrackedFiles,
  resolveNextVersion,
} from "./release-botvis-auto.mjs";

describe("release-botvis-auto", () => {
  it("parses one-click defaults and explicit flags", () => {
    expect(parseArgs([])).toMatchObject({
      dryRun: false,
      version: "",
      forceMode: "",
      forceIos: null,
      skipPush: false,
      strictClean: false,
      allowDirty: true,
      commitMessage: "",
    });

    expect(
      parseArgs(["--version", "v1.2.3", "--mode=ota", "--strict-clean", "-m", "feat: ready"]),
    ).toMatchObject({
      version: "1.2.3",
      forceMode: "ota",
      strictClean: true,
      allowDirty: false,
      commitMessage: "feat: ready",
    });

    expect(() => parseArgs(["--mode", "invalid"])).toThrow(/Invalid --mode/);
    expect(() => parseArgs(["--version", "not-a-semver"])).toThrow(/Invalid --version/);
  });

  it("resolves next patch version above both latest tag and package version", () => {
    expect(
      resolveNextVersion({
        latestTag: "v1.1.16",
        currentPkgVersion: "1.1.14",
      }),
    ).toBe("1.1.17");

    expect(
      resolveNextVersion({
        latestTag: "v1.1.16",
        currentPkgVersion: "1.1.18",
      }),
    ).toBe("1.1.19");

    expect(
      resolveNextVersion({
        explicitVersion: "v1.2.0",
        latestTag: "v1.1.16",
        currentPkgVersion: "1.1.18",
      }),
    ).toBe("1.2.0");
  });

  it("filters large binaries and media blobs out of auto-staged untracked files", () => {
    const sizes: Record<string, number> = {
      "apps/web/src/NewFeature.tsx": 4_200,
      "video/demo.mp4": 45_000_000,
      "artifacts/Botvis.dmg": 120_000_000,
      "tmp/huge-dump.json": 12 * 1024 * 1024,
      "packages/contracts/src/newContract.ts": 1_024,
    };

    const result = partitionUntrackedFiles(Object.keys(sizes), (file) => sizes[file] ?? 0);

    expect(result.safe).toEqual([
      "apps/web/src/NewFeature.tsx",
      "packages/contracts/src/newContract.ts",
    ]);
    expect(result.skipped.map((entry) => entry.file)).toEqual([
      "video/demo.mp4",
      "artifacts/Botvis.dmg",
      "tmp/huge-dump.json",
    ]);
  });

  it("builds a descriptive pending-changes commit message that release notes preserve", () => {
    const msg = buildPendingChangesCommitMessage(
      [
        "apps/web/src/components/settings/CodexJsonImportSection.tsx",
        "apps/web/src/components/settings/SettingsTargetMachineSwitcher.tsx",
        "apps/server/src/provider/CodexAccountImportService.ts",
        "packages/botvis-web/src/components/BotTaskStatusBar.tsx",
      ],
      "1.1.17",
    );

    expect(msg.subject).toBe("chore(web,botvis,server): commit pending updates before v1.1.17");
    expect(msg.body).toContain("apps/web (2 files)");
    expect(msg.body).toContain("apps/server (1 file)");
    expect(isReleaseChoreCommit(`abc1234 ${msg.subject}`)).toBe(false);

    expect(
      buildPendingChangesCommitMessage(["apps/web/src/a.tsx"], "1.1.17", "feat: custom"),
    ).toEqual({
      subject: "feat: custom",
      body: "",
    });
  });
});
