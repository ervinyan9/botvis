import type { DesktopBridge, DesktopUpdateState } from "@t3tools/contracts";

const FALLBACK_TRIAGE_COMMAND = "up triage";
const DOWNLOAD_URL = "https://botvis.dev/download/";
const NIGHTLY_DOWNLOAD_URL = "https://github.com/yaakua/botvis/releases";
const ISSUE_URL = "https://github.com/yaakua/botvis/issues/new";
const CLIENT_SETTINGS_STORAGE_KEY = "t3code:client-settings:v1";
const LAST_FAILURE_KEY = "t3code:boot-failed-at";
const REPEAT_FAILURE_MS = 5 * 60_000;
const MAX_CAUSES = 3;
const MAX_ERROR_CHARS = 6_000;
const UNSUPPORTED_WEBKIT_REGEX_ERROR =
  /invalid regular expression:\s*invalid group specifier name/i;

export type BootErrorLocale = "en" | "zh";

interface BootErrorCopy {
  readonly defaultTitle: string;
  readonly defaultDescription: string;
  readonly offlineDescription: string;
  readonly unsupportedMacOSTitle: string;
  readonly unsupportedMacOSDescription: string;
  readonly unsupportedBrowserTitle: string;
  readonly unsupportedBrowserDescription: string;
  readonly reload: string;
  readonly downloadUpdate: string;
  readonly downloadingUpdate: (percent: number) => string;
  readonly restartToUpdate: string;
  readonly updateDownloadFailed: string;
  readonly updateInstallFailed: string;
  readonly moreOptions: string;
  readonly downloadLatestNightly: string;
  readonly downloadReinstall: string;
  readonly triageHint: string;
  readonly copyCommand: string;
  readonly copied: string;
  readonly copiedAnnouncement: string;
  readonly copyBlocked: string;
  readonly pressToCopyMac: string;
  readonly pressToCopyOther: string;
  readonly copyErrorDetails: string;
  readonly detailsPrivacyNote: string;
  readonly fileBugReport: string;
}

/* oxlint-disable t3code/no-untranslated-copy -- boot failure page renders before the i18n runtime loads */
const BOOT_ERROR_COPY: Record<BootErrorLocale, BootErrorCopy> = {
  en: {
    defaultTitle: "Botvis failed to start",
    defaultDescription: "We are not sure why. Try a reload first.",
    offlineDescription: "This browser appears to be offline. Check the connection, then reload.",
    unsupportedMacOSTitle: "macOS 13.5 or later is required",
    unsupportedMacOSDescription:
      "This Mac is running an older system WebView that Botvis cannot load. Update macOS to 13.5 (Ventura) or later, then reopen Botvis.",
    unsupportedBrowserTitle: "This browser version is not supported",
    unsupportedBrowserDescription:
      "Botvis requires Safari 16.4 (macOS 13.3 / iOS 16.4) or a newer browser. Update your browser or operating system, then reload.",
    reload: "Reload",
    downloadUpdate: "Download update",
    downloadingUpdate: (percent) => `Downloading update (${percent}%)`,
    restartToUpdate: "Restart to update",
    updateDownloadFailed: "The update download failed. Try Download update again.",
    updateInstallFailed: "The update install failed. Try Restart to update again.",
    moreOptions: "More options if it keeps failing",
    downloadLatestNightly: "Download and reinstall the latest nightly build",
    downloadReinstall: "Download and reinstall Botvis",
    triageHint:
      "Run this on the computer that runs Botvis. Your agent can check the local logs and help you file a bug report.",
    copyCommand: "Copy command",
    copied: "Copied",
    copiedAnnouncement: "Copied to clipboard.",
    copyBlocked: "Copy was blocked. The text is selected so you can copy it manually.",
    pressToCopyMac: "Press ⌘C to copy",
    pressToCopyOther: "Press Ctrl+C to copy",
    copyErrorDetails: "Copy error details",
    detailsPrivacyNote: "Details may include local file paths and names. Check before sharing.",
    fileBugReport: "File a bug report on GitHub",
  },
  zh: {
    defaultTitle: "Botvis 启动失败",
    defaultDescription: "暂时无法确定原因，请先尝试重新加载。",
    offlineDescription: "当前网络似乎已断开。请检查网络连接后重新加载。",
    unsupportedMacOSTitle: "需要 macOS 13.5 或更高版本",
    unsupportedMacOSDescription:
      "当前 Mac 的系统 WebView 版本过旧，无法加载 Botvis。请将 macOS 升级至 13.5 (Ventura) 或更高版本后重新打开。",
    unsupportedBrowserTitle: "当前浏览器版本不受支持",
    unsupportedBrowserDescription:
      "Botvis 需要 Safari 16.4 (macOS 13.3 / iOS 16.4) 或更新版本的现代浏览器。请升级浏览器或操作系统后重新加载。",
    reload: "重新加载",
    downloadUpdate: "下载更新",
    downloadingUpdate: (percent) => `正在下载更新 (${percent}%)`,
    restartToUpdate: "重启以更新",
    updateDownloadFailed: "更新下载失败，请再次点击“下载更新”。",
    updateInstallFailed: "更新安装失败，请再次点击“重启以更新”。",
    moreOptions: "如果持续失败，查看更多选项",
    downloadLatestNightly: "下载并重新安装最新 Nightly 版本",
    downloadReinstall: "下载并重新安装 Botvis",
    triageHint: "在运行 Botvis 的电脑上执行以下命令，Agent 可检查本地日志并协助提交问题报告。",
    copyCommand: "复制命令",
    copied: "已复制",
    copiedAnnouncement: "已复制到剪贴板。",
    copyBlocked: "复制被拦截，文本已选中，请手动复制。",
    pressToCopyMac: "按 ⌘C 复制",
    pressToCopyOther: "按 Ctrl+C 复制",
    copyErrorDetails: "复制错误详情",
    detailsPrivacyNote: "错误详情可能包含本地文件路径与名称，分享前请先检查。",
    fileBugReport: "在 GitHub 上提交问题报告",
  },
};
/* oxlint-enable t3code/no-untranslated-copy */

/** The Windows launcher is a `.cmd` run from PowerShell, which needs `&` to run a quoted path. */
function launcherCommand(launcherPath: string) {
  if (launcherPath.endsWith(".cmd")) {
    return /^[\w:\\.-]+$/.test(launcherPath)
      ? launcherPath
      : `& '${launcherPath.replace(/['\u2018\u2019\u201A\u201B]/g, "$&$&")}'`;
  }
  return /^[\w@%+=:,./-]+$/.test(launcherPath)
    ? launcherPath
    : `'${launcherPath.replaceAll("'", `'"'"'`)}'`;
}

/** Desktop can run its bundled launcher by path; everything else falls back to the `up` command. */
export async function resolveTriageCommand(bridge: DesktopBridge | undefined) {
  try {
    const state = await bridge?.cliCommand.getState();
    // Windows reports onPath from its PATH entry alone; only an existing launcher proves it runs.
    if (state?.launcherPath) {
      return state.onPath ? "up triage" : `${launcherCommand(state.launcherPath)} triage`;
    }
  } catch (error) {
    console.warn("Could not read the desktop CLI state.", error);
  }
  return FALLBACK_TRIAGE_COMMAND;
}

/** The update button only appears when the desktop updater has a newer build to offer. */
export function updateActionFor(state: DesktopUpdateState | null | undefined) {
  switch (state?.status) {
    case "available":
      return { kind: "download" } as const;
    case "downloading":
      return { kind: "downloading", percent: Math.round(state.downloadPercent ?? 0) } as const;
    case "downloaded":
      return { kind: "install" } as const;
    default:
      return null;
  }
}

function safeString(value: unknown) {
  try {
    return String(value);
  } catch {
    return "";
  }
}

function describeOne(value: unknown) {
  if (value instanceof Error) {
    const header = value.message ? `${value.name}: ${value.message}` : value.name;
    // V8 stacks start with the header; Safari and Firefox stacks do not.
    const stack = typeof value.stack === "string" ? value.stack : "";
    return stack === header || stack.startsWith(`${header}\n`)
      ? stack
      : [header, stack].filter(Boolean).join("\n");
  }
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? safeString(value);
  } catch {
    return safeString(value);
  }
}

/** Hosts can name private machines, and pairing tokens live in query strings and hashes. */
function redact(text: string) {
  return text
    .replace(/\b[a-z][\w+.-]*:\/\/[^\s/?#'"()]+/gi, "")
    .replace(/[?#][^\s'"()]*=[^\s'"()]*?((?::\d+){1,2})?(?=[\s'"()]|$)/g, "$1");
}

export interface BootErrorEnvironment {
  readonly version: string;
  readonly channel: string;
  readonly surface: "desktop" | "web";
  readonly platform: string;
  readonly userAgent: string;
  readonly time: string;
}

export interface BootFailureSummary {
  readonly title: string;
  readonly description: string;
}

function isMacOSEnvironment(
  environment: Pick<BootErrorEnvironment, "platform" | "userAgent">,
): boolean {
  const combined = `${environment.platform} ${environment.userAgent}`;
  if (/iphone|ipad|ipod/i.test(combined)) return false;
  return /darwin|macintosh|macintel|mac os x|\bmacos\b/i.test(combined);
}

/** Older WebKit (< Safari 16.4 / macOS 13.3) rejects lookbehind regexes during module parsing. */
export function isUnsupportedWebKitError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;
  let depth = 0;
  while (current != null && !seen.has(current) && depth <= MAX_CAUSES) {
    seen.add(current);
    if (UNSUPPORTED_WEBKIT_REGEX_ERROR.test(describeOne(current))) {
      return true;
    }
    current = current instanceof Error ? current.cause : undefined;
    depth += 1;
  }
  return false;
}

function matchBootLocale(tag: string | null | undefined): BootErrorLocale | null {
  if (typeof tag !== "string") return null;
  const normalized = tag.trim().toLowerCase();
  if (!normalized || normalized === "auto") return null;
  if (normalized === "zh" || normalized.startsWith("zh-") || normalized.startsWith("zh_")) {
    return "zh";
  }
  if (normalized === "en" || normalized.startsWith("en-") || normalized.startsWith("en_")) {
    return "en";
  }
  return null;
}

export function resolveBootErrorLocale(options?: {
  readonly preferredLanguages?: ReadonlyArray<string>;
  readonly savedLanguage?: string | null;
}): BootErrorLocale {
  const saved = options?.savedLanguage;
  if (typeof saved === "string") {
    const trimmed = saved.trim().toLowerCase();
    if (trimmed && trimmed !== "auto") {
      return matchBootLocale(trimmed) ?? "en";
    }
  }
  for (const tag of options?.preferredLanguages ?? []) {
    const matched = matchBootLocale(tag);
    if (matched) return matched;
  }
  return "en";
}

function readSavedLanguagePreference(): string | null {
  try {
    const raw = window.localStorage.getItem(CLIENT_SETTINGS_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null && "language" in parsed) {
      const value = (parsed as { readonly language?: unknown }).language;
      return typeof value === "string" ? value : null;
    }
  } catch {}
  return null;
}

function detectBootErrorLocale(bridge: DesktopBridge | undefined): BootErrorLocale {
  const preferredLanguages: Array<string> = [];
  try {
    const desktopLanguages = bridge?.getPreferredSystemLanguages?.();
    if (Array.isArray(desktopLanguages)) {
      preferredLanguages.push(...desktopLanguages);
    }
  } catch {}
  if (typeof navigator !== "undefined") {
    if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
      preferredLanguages.push(...navigator.languages);
    } else if (navigator.language) {
      preferredLanguages.push(navigator.language);
    }
  }
  try {
    const systemLocale = bridge?.getSystemLocale?.();
    if (typeof systemLocale === "string" && systemLocale) {
      preferredLanguages.push(systemLocale);
    }
  } catch {}
  return resolveBootErrorLocale({
    preferredLanguages,
    savedLanguage: readSavedLanguagePreference(),
  });
}

export function describeBootFailure(
  error: unknown,
  environment: Pick<BootErrorEnvironment, "surface" | "platform" | "userAgent">,
  options?: { readonly offline?: boolean; readonly locale?: BootErrorLocale },
): BootFailureSummary {
  const copy = BOOT_ERROR_COPY[options?.locale ?? "en"];
  if (options?.offline) {
    return {
      title: copy.defaultTitle,
      description: copy.offlineDescription,
    };
  }
  if (isUnsupportedWebKitError(error)) {
    if (environment.surface === "desktop" && isMacOSEnvironment(environment)) {
      return {
        title: copy.unsupportedMacOSTitle,
        description: copy.unsupportedMacOSDescription,
      };
    }
    return {
      title: copy.unsupportedBrowserTitle,
      description: copy.unsupportedBrowserDescription,
    };
  }
  return {
    title: copy.defaultTitle,
    description: copy.defaultDescription,
  };
}

/** Plain text that is shown and copied as-is, so users see exactly what they share. */
export function buildErrorReport(error: unknown, environment: BootErrorEnvironment) {
  const parts: Array<string> = [];
  const seen = new Set<unknown>();
  let current = error;
  while (current != null && !seen.has(current) && parts.length <= MAX_CAUSES) {
    seen.add(current);
    const text = describeOne(current);
    parts.push(parts.length === 0 ? text : `Caused by: ${text}`);
    current = current instanceof Error ? current.cause : undefined;
  }
  let details = redact(parts.join("\n") || "(no error message)");
  if (details.length > MAX_ERROR_CHARS) {
    details = `${details.slice(0, MAX_ERROR_CHARS)}\n[truncated]`;
  }
  return [
    details,
    "",
    `Version: ${environment.version}`,
    `Channel: ${environment.channel}`,
    `Surface: ${environment.surface}`,
    `Platform: ${environment.platform}`,
    `User agent: ${environment.userAgent}`,
    `Time: ${environment.time}`,
  ].join("\n");
}

function clientPlatform(bridge: DesktopBridge | undefined) {
  try {
    return bridge?.getClientPlatform() ?? navigator.platform;
  } catch {
    return navigator.platform;
  }
}

function readEnvironment(bridge: DesktopBridge | undefined): BootErrorEnvironment {
  const version = import.meta.env.APP_VERSION;
  return {
    version,
    channel:
      import.meta.env.VITE_RELEASE_CHANNEL || /-(nightly|preview)\./.exec(version)?.[1] || "stable",
    surface: bridge ? "desktop" : "web",
    platform: clientPlatform(bridge),
    userAgent: navigator.userAgent,
    time: new Date().toISOString(),
  };
}

/** Opens More options by default when startup already failed in this tab a moment ago. */
function isRepeatFailure(now: number) {
  try {
    const previous = Number(sessionStorage.getItem(LAST_FAILURE_KEY));
    sessionStorage.setItem(LAST_FAILURE_KEY, String(now));
    return now - previous < REPEAT_FAILURE_MS;
  } catch {
    return false;
  }
}

const icon = (paths: string) =>
  `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const COPY_ICON = icon(
  '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
);
const CHECK_ICON = icon('<path d="M20 6 9 17l-5-5"/>');

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  children: ReadonlyArray<Node | string> = [],
) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function selectContents(target: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(target);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function copySelection() {
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  }
}

/** Plain http has no Clipboard API, but the legacy copy command still works on a selection. */
function copyText(
  target: HTMLElement,
  copy: BootErrorCopy,
  onCopied: () => void,
  onBlocked: (hint: string) => void,
) {
  const fallback = () => {
    selectContents(target);
    if (copySelection()) return onCopied();
    onBlocked(
      /Mac|iPhone|iPad/.test(navigator.platform) ? copy.pressToCopyMac : copy.pressToCopyOther,
    );
  };
  const clipboard = window.isSecureContext ? navigator.clipboard : undefined;
  if (typeof clipboard?.writeText !== "function") return fallback();
  clipboard.writeText(target.textContent ?? "").then(onCopied, fallback);
}

function mountUpdateButton(
  bridge: DesktopBridge,
  copy: BootErrorCopy,
  button: HTMLButtonElement,
  note: HTMLParagraphElement,
  announce: (text: string) => void,
) {
  let action: ReturnType<typeof updateActionFor> = null;
  const render = (state: DesktopUpdateState) => {
    action = updateActionFor(state);
    button.hidden = action === null;
    // aria-disabled keeps keyboard focus on the button while the download runs.
    button.setAttribute("aria-disabled", String(action?.kind === "downloading"));
    if (action?.kind === "download") button.textContent = copy.downloadUpdate;
    if (action?.kind === "downloading") button.textContent = copy.downloadingUpdate(action.percent);
    if (action?.kind === "install") button.textContent = copy.restartToUpdate;
    const failure = !action
      ? ""
      : state.errorContext === "download"
        ? copy.updateDownloadFailed
        : state.errorContext === "install"
          ? copy.updateInstallFailed
          : "";
    if (failure === note.textContent) return;
    note.textContent = failure;
    note.hidden = !failure;
    if (failure) announce(failure);
  };
  button.addEventListener("click", () => {
    const run =
      action?.kind === "install"
        ? bridge.installUpdate()
        : action?.kind === "download"
          ? bridge.downloadUpdate()
          : undefined;
    run?.then(
      (result) => render(result.state),
      (error: unknown) => console.warn("Could not update Botvis.", error),
    );
  });
  // A pushed state is newer than the initial read, so the read must not overwrite it.
  let pushed = false;
  try {
    bridge.onUpdateState((state) => {
      pushed = true;
      render(state);
    });
    bridge.getUpdateState().then(
      (state) => pushed || render(state),
      (error: unknown) => console.warn("Could not read the desktop update state.", error),
    );
  } catch (error) {
    console.warn("Could not read the desktop update state.", error);
  }
}

export function showBootError(error: unknown) {
  console.error("Botvis failed to start.", error);
  const bootShell = document.getElementById("boot-shell");
  if (!bootShell) return;

  const bridge = window.desktopBridge;
  const environment = readEnvironment(bridge);
  const offline = !bridge && navigator.onLine === false;
  const locale = detectBootErrorLocale(bridge);
  const copy = BOOT_ERROR_COPY[locale];
  document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";

  const status = element("span", { className: "boot-error-sr" });
  status.setAttribute("aria-live", "polite");
  // Clearing first makes screen readers announce a repeated message.
  let announcement: ReturnType<typeof setTimeout> | undefined;
  const announce = (text: string) => {
    clearTimeout(announcement);
    status.textContent = "";
    announcement = setTimeout(() => (status.textContent = text), 100);
  };

  const summary = describeBootFailure(error, environment, { offline, locale });
  const message = element("div", {}, [
    element("h1", { textContent: summary.title }),
    element("p", { textContent: summary.description }),
  ]);
  message.setAttribute("role", "alert");

  const reload = element("button", {
    id: "boot-error-reload",
    type: "button",
    textContent: copy.reload,
  });
  reload.addEventListener("click", () => window.location.reload());
  const update = element("button", { id: "boot-error-update", type: "button", hidden: true });
  const updateNote = element("p", { id: "boot-error-update-note", hidden: true });
  if (bridge) mountUpdateButton(bridge, copy, update, updateNote, announce);

  const command = element("code", { textContent: FALLBACK_TRIAGE_COMMAND });
  const copyCommand = element("button", {
    className: "boot-error-icon",
    type: "button",
    title: copy.copyCommand,
    innerHTML: COPY_ICON,
  });
  copyCommand.setAttribute("aria-label", copy.copyCommand);
  copyCommand.addEventListener("click", () =>
    copyText(
      command,
      copy,
      () => {
        copyCommand.innerHTML = CHECK_ICON;
        copyCommand.title = copy.copied;
        copyCommand.setAttribute("aria-label", copy.copied);
        announce(copy.copiedAnnouncement);
      },
      (hint) => {
        copyCommand.textContent = hint;
        copyCommand.title = hint;
        copyCommand.setAttribute("aria-label", hint);
        announce(copy.copyBlocked);
      },
    ),
  );
  void resolveTriageCommand(bridge).then((value) => (command.textContent = value));

  let report = "(no error message)";
  try {
    report = buildErrorReport(error, environment);
  } catch (reportError) {
    console.warn("Could not describe the startup error.", reportError);
  }
  const details = element("pre", { id: "boot-error-details", tabIndex: 0, textContent: report });
  const copyDetails = element("button", { type: "button", textContent: copy.copyErrorDetails });
  copyDetails.addEventListener("click", () =>
    copyText(
      details,
      copy,
      () => {
        copyDetails.textContent = copy.copied;
        announce(copy.copiedAnnouncement);
      },
      (hint) => {
        copyDetails.textContent = hint;
        announce(copy.copyBlocked);
      },
    ),
  );

  const issue = new URL(ISSUE_URL);
  issue.searchParams.set("template", "bug_report.yml");
  issue.searchParams.set("title", "Botvis failed to start");
  issue.searchParams.set("area", "apps/web");
  issue.searchParams.set("version", `${environment.version} (${environment.channel})`);
  issue.searchParams.set("environment", `${environment.surface}, ${environment.platform}`);
  const link = (href: string, textContent: string) =>
    element("a", { href, textContent, target: "_blank", rel: "noreferrer" });
  const nightly = environment.channel === "nightly";

  const more = element("details", { open: isRepeatFailure(Date.now()) }, [
    element("summary", { textContent: copy.moreOptions }),
    ...(bridge
      ? [
          link(
            nightly ? NIGHTLY_DOWNLOAD_URL : DOWNLOAD_URL,
            nightly ? copy.downloadLatestNightly : copy.downloadReinstall,
          ),
        ]
      : []),
    element("div", {}, [
      element("p", {
        textContent: copy.triageHint,
      }),
      element("div", { id: "boot-error-command" }, [command, copyCommand]),
    ]),
    element("div", {}, [
      details,
      element("p", {
        textContent: copy.detailsPrivacyNote,
      }),
      element("div", { id: "boot-error-report" }, [
        copyDetails,
        link(issue.href, copy.fileBugReport),
      ]),
    ]),
  ]);

  bootShell.replaceChildren(
    element("div", { id: "boot-error" }, [
      message,
      element("div", { id: "boot-error-actions" }, [reload, update]),
      updateNote,
      more,
      status,
    ]),
  );
}
