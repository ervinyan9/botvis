import type { DesktopBridge, DesktopCliCommandState, DesktopUpdateState } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  type BootErrorEnvironment,
  buildErrorReport,
  describeBootFailure,
  isUnsupportedWebKitError,
  resolveBootErrorLocale,
  resolveTriageCommand,
  updateActionFor,
} from "./bootError";

const desktopWith = (getState: () => Promise<DesktopCliCommandState>) =>
  ({ cliCommand: { getState } }) as unknown as DesktopBridge;

const notOnPath = (launcherPath: string | null): DesktopCliCommandState => ({
  supported: launcherPath !== null,
  installedPath: null,
  onPath: false,
  launcherPath,
});

describe("resolveTriageCommand", () => {
  it("prefers t3 on PATH, then the desktop launcher", async () => {
    const onPath = { ...notOnPath("/home/me/.t3/bin/t3"), onPath: true };
    await expect(resolveTriageCommand(desktopWith(async () => onPath))).resolves.toBe("up triage");
    await expect(
      resolveTriageCommand(desktopWith(async () => notOnPath("/home/me/.t3/bin/t3"))),
    ).resolves.toBe("/home/me/.t3/bin/t3 triage");
  });

  it("quotes launcher paths for the shell that runs them", async () => {
    await expect(
      resolveTriageCommand(desktopWith(async () => notOnPath("/Users/O'Neil/.t3/bin/t3"))),
    ).resolves.toBe(`'/Users/O'"'"'Neil/.t3/bin/t3' triage`);
    await expect(
      resolveTriageCommand(desktopWith(async () => notOnPath("C:\\Users\\Me\\.t3\\bin\\t3.cmd"))),
    ).resolves.toBe("C:\\Users\\Me\\.t3\\bin\\t3.cmd triage");
    await expect(
      resolveTriageCommand(
        desktopWith(async () => notOnPath("C:\\Users\\Jo O'Neil\\.t3\\bin\\t3.cmd")),
      ),
    ).resolves.toBe("& 'C:\\Users\\Jo O''Neil\\.t3\\bin\\t3.cmd' triage");
  });

  it("falls back to the up command without a usable desktop launcher", async () => {
    using _warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(resolveTriageCommand(undefined)).resolves.toBe("up triage");
    await expect(resolveTriageCommand({} as DesktopBridge)).resolves.toBe("up triage");
    await expect(resolveTriageCommand(desktopWith(async () => notOnPath(null)))).resolves.toBe(
      "up triage",
    );
    const staleWindowsPathEntry = { ...notOnPath(null), supported: true, onPath: true };
    await expect(
      resolveTriageCommand(desktopWith(async () => staleWindowsPathEntry)),
    ).resolves.toBe("up triage");
    await expect(
      resolveTriageCommand(desktopWith(() => Promise.reject(new Error("ipc closed")))),
    ).resolves.toBe("up triage");
  });
});

const environment: BootErrorEnvironment = {
  version: "0.1.3-nightly.20261026.3707",
  channel: "nightly",
  surface: "web",
  platform: "MacIntel",
  userAgent: "Test",
  time: "2026-10-26T00:00:00.000Z",
};

describe("buildErrorReport", () => {
  it("drops hosts and tokens from URLs in the error", () => {
    const error = new TypeError(
      "Failed to fetch dynamically imported module: http://studio.tail1234.ts.net:3773/assets/a.js?pair=SECRET#token=SECRET",
      {
        cause: new Error(
          "ws://studio.tail1234.ts.net:3773/ws?token=SECRET closed, main-a.js?sig=SECRET",
        ),
      },
    );
    error.stack = `TypeError: ${error.message}\n    at http://studio.tail1234.ts.net:3773/src/main.tsx?t=1:10:5`;
    const report = buildErrorReport(error, environment);
    expect(report).not.toContain("SECRET");
    expect(report).not.toContain("tail1234");
    expect(report).toContain("module: /assets/a.js\n    at /src/main.tsx:10:5");
    expect(report).toContain("Caused by: Error: /ws closed, main-a.js");
    expect(report).toContain("Version: 0.1.3-nightly.20261026.3707");
  });

  it("keeps the header when a Firefox stack frame starts with the error name", () => {
    const error = new Error("boot failed");
    error.stack = "ErrorBoundary@/assets/main.js:1:2";
    expect(buildErrorReport(error, environment)).toMatch(
      /^Error: boot failed\nErrorBoundary@\/assets\/main.js:1:2\n/,
    );
    const unnamed = new Error();
    unnamed.stack = "ErrorBoundary@/assets/main.js:1:2";
    expect(buildErrorReport(unnamed, environment)).toMatch(/^Error\nErrorBoundary@/);
  });

  it("stops at cause cycles and survives values that are not errors", () => {
    const loop = new Error("outer");
    loop.cause = loop;
    expect(buildErrorReport(loop, environment).match(/outer/g)).toHaveLength(1);
    expect(buildErrorReport("plain text", environment)).toMatch(/^plain text\n/);
    expect(buildErrorReport({ code: 42 }, environment)).toMatch(/^\{"code":42\}\n/);
    expect(buildErrorReport(Object.create(null), environment)).toMatch(/^\{\}\n/);
    expect(buildErrorReport(undefined, environment)).toMatch(/^\(no error message\)\n/);
  });

  it("cuts long errors but keeps the environment", () => {
    const report = buildErrorReport("x".repeat(20_000), environment);
    expect(report).toContain("[truncated]");
    expect(report.length).toBeLessThan(7_000);
    expect(report).toContain("Time: 2026-10-26T00:00:00.000Z");
  });
});

describe("updateActionFor", () => {
  it("offers an action only when a newer build exists", () => {
    const state = (status: DesktopUpdateState["status"], downloadPercent: number | null = null) =>
      ({ status, downloadPercent }) as DesktopUpdateState;
    expect(updateActionFor(state("available"))).toEqual({ kind: "download" });
    expect(updateActionFor(state("downloading", 41.6))).toEqual({
      kind: "downloading",
      percent: 42,
    });
    expect(updateActionFor(state("downloaded"))).toEqual({ kind: "install" });
    for (const status of ["disabled", "idle", "checking", "up-to-date", "error"] as const) {
      expect(updateActionFor(state(status))).toBeNull();
    }
    expect(updateActionFor(undefined)).toBeNull();
  });
});

describe("isUnsupportedWebKitError and describeBootFailure", () => {
  it("recognizes older WebKit regex parse failures directly and in cause chains", () => {
    const direct = new SyntaxError("Invalid regular expression: invalid group specifier name");
    const wrapped = new Error("Failed to load entry module", { cause: direct });
    expect(isUnsupportedWebKitError(direct)).toBe(true);
    expect(isUnsupportedWebKitError(wrapped)).toBe(true);
    expect(isUnsupportedWebKitError(new SyntaxError("Unexpected token '}'"))).toBe(false);
    expect(isUnsupportedWebKitError(null)).toBe(false);
  });

  it("shows macOS 13.5+ guidance on macOS desktop and browser guidance on web", () => {
    const webkitError = new SyntaxError("Invalid regular expression: invalid group specifier name");

    for (const desktopEnv of [
      {
        surface: "desktop" as const,
        platform: "darwin",
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
      },
      {
        surface: "desktop" as const,
        platform: "MacIntel",
        userAgent: "Test",
      },
    ]) {
      expect(describeBootFailure(webkitError, desktopEnv)).toEqual({
        title: "macOS 13.5 or later is required",
        description:
          "This Mac is running an older system WebView that Botvis cannot load. Update macOS to 13.5 (Ventura) or later, then reopen Botvis.",
      });
    }

    expect(
      describeBootFailure(webkitError, {
        surface: "web",
        platform: "iPhone",
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1",
      }),
    ).toEqual({
      title: "This browser version is not supported",
      description:
        "Botvis requires Safari 16.4 (macOS 13.3 / iOS 16.4) or a newer browser. Update your browser or operating system, then reload.",
    });

    expect(describeBootFailure(new Error("boom"), environment, { offline: true })).toEqual({
      title: "Botvis failed to start",
      description: "This browser appears to be offline. Check the connection, then reload.",
    });

    expect(describeBootFailure(new Error("boom"), environment)).toEqual({
      title: "Botvis failed to start",
      description: "We are not sure why. Try a reload first.",
    });

    expect(
      describeBootFailure(
        webkitError,
        {
          surface: "desktop",
          platform: "darwin",
          userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
        },
        { locale: "zh" },
      ),
    ).toEqual({
      title: "需要 macOS 13.5 或更高版本",
      description:
        "当前 Mac 的系统 WebView 版本过旧，无法加载 Botvis。请将 macOS 升级至 13.5 (Ventura) 或更高版本后重新打开。",
    });

    expect(
      describeBootFailure(
        webkitError,
        {
          surface: "web",
          platform: "iPhone",
          userAgent:
            "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1",
        },
        { locale: "zh" },
      ),
    ).toEqual({
      title: "当前浏览器版本不受支持",
      description:
        "Botvis 需要 Safari 16.4 (macOS 13.3 / iOS 16.4) 或更新版本的现代浏览器。请升级浏览器或操作系统后重新加载。",
    });
  });

  it("resolves boot error locale from saved preference first, then system languages", () => {
    expect(resolveBootErrorLocale({ preferredLanguages: ["zh-Hans-CN", "en-US"] })).toBe("zh");
    expect(resolveBootErrorLocale({ preferredLanguages: ["en-US", "zh-Hans-CN"] })).toBe("en");
    expect(resolveBootErrorLocale({ preferredLanguages: ["ja-JP"] })).toBe("en");
    expect(resolveBootErrorLocale({ savedLanguage: "zh-CN", preferredLanguages: ["en-US"] })).toBe(
      "zh",
    );
    expect(
      resolveBootErrorLocale({ savedLanguage: "en", preferredLanguages: ["zh-Hans-CN"] }),
    ).toBe("en");
    expect(
      resolveBootErrorLocale({ savedLanguage: "auto", preferredLanguages: ["zh-TW", "en-US"] }),
    ).toBe("zh");
  });
});
