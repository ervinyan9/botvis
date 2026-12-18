import type { DesktopUpdateState } from "@t3tools/contracts";

export const UPDATE_PROMPT_SNOOZE_STORAGE_KEY = "botvis:desktop-update-prompt-snooze:v1";
export const UPDATE_PROMPT_SNOOZE_MS = 4 * 60 * 60 * 1000;
export const UPDATE_NOTICE_VISIBLE_MS = 10 * 1000;
export const USER_ACTIVITY_REPORT_INTERVAL_MS = 60 * 1000;

export interface UpdatePromptSnooze {
  readonly version: string;
  readonly untilMs: number;
}

export function readUpdatePromptSnooze(
  storage: Pick<Storage, "getItem"> | undefined = typeof window !== "undefined"
    ? window.localStorage
    : undefined,
): UpdatePromptSnooze | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(UPDATE_PROMPT_SNOOZE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UpdatePromptSnooze>;
    if (
      typeof parsed.version === "string" &&
      parsed.version.trim().length > 0 &&
      typeof parsed.untilMs === "number" &&
      Number.isFinite(parsed.untilMs)
    ) {
      return { version: parsed.version, untilMs: parsed.untilMs };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeUpdatePromptSnooze(
  version: string,
  nowMs: number = Date.now(),
  storage: Pick<Storage, "setItem"> | undefined = typeof window !== "undefined"
    ? window.localStorage
    : undefined,
): UpdatePromptSnooze {
  const entry: UpdatePromptSnooze = {
    version,
    untilMs: nowMs + UPDATE_PROMPT_SNOOZE_MS,
  };
  if (storage) {
    try {
      storage.setItem(UPDATE_PROMPT_SNOOZE_STORAGE_KEY, JSON.stringify(entry));
    } catch {}
  }
  return entry;
}

export type DesktopUpdatePromptTarget =
  | { readonly mode: "installing"; readonly version: string | null }
  | { readonly mode: "install"; readonly version: string }
  | { readonly mode: "download"; readonly version: string; readonly failedDownload: boolean };

function isPromptSnoozed(
  version: string,
  snooze: UpdatePromptSnooze | null,
  nowMs: number,
): boolean {
  return Boolean(snooze && snooze.version === version && nowMs < snooze.untilMs);
}

export function resolveDesktopUpdatePrompt(input: {
  readonly state: DesktopUpdateState | null;
  readonly snooze: UpdatePromptSnooze | null;
  readonly nowMs: number;
}): DesktopUpdatePromptTarget | null {
  const { state, snooze, nowMs } = input;
  if (!state || !state.enabled) return null;

  if (state.installing) {
    return {
      mode: "installing",
      version: state.downloadedVersion ?? state.availableVersion ?? null,
    };
  }

  if (state.status === "downloaded" && state.downloadedVersion && !state.installPendingIdle) {
    if (isPromptSnoozed(state.downloadedVersion, snooze, nowMs)) {
      return null;
    }
    return { mode: "install", version: state.downloadedVersion };
  }

  if (
    state.availableVersion &&
    ((state.status === "available" && !state.autoDownload) ||
      (state.status === "error" && state.errorContext === "download"))
  ) {
    if (isPromptSnoozed(state.availableVersion, snooze, nowMs)) {
      return null;
    }
    return {
      mode: "download",
      version: state.availableVersion,
      failedDownload: state.status === "error",
    };
  }

  return null;
}

export function shouldPromptDownloadedUpdate(input: {
  readonly state: DesktopUpdateState | null;
  readonly snooze: UpdatePromptSnooze | null;
  readonly nowMs: number;
}): boolean {
  return resolveDesktopUpdatePrompt(input)?.mode === "install";
}

export function shouldReportUserActivity(lastReportedAtMs: number | null, nowMs: number): boolean {
  if (lastReportedAtMs === null) return true;
  return nowMs - lastReportedAtMs >= USER_ACTIVITY_REPORT_INTERVAL_MS;
}
