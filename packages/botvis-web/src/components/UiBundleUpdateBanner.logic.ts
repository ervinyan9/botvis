import type { DomainEvent } from "@botvis/contracts";
import type { DesktopUpdateState } from "@t3tools/contracts";

export const FRONTEND_HOT_UPDATE_STORAGE_KEY = "botvis:frontend-hot-update:v1";
export const FRONTEND_HOT_UPDATE_RELOAD_FLASH_MS = 1_100;
export const FRONTEND_HOT_UPDATE_LOOP_GUARD_MS = 5 * 60 * 1000;
export const FRONTEND_HOT_UPDATE_ANNOUNCE_WINDOW_MS = 60 * 1000;
export const FRONTEND_HOT_UPDATE_IME_MAX_WAIT_MS = 8 * 1000;

export interface UiBundleBannerState {
  readonly availableVersion: string | null;
  readonly dismissedVersion: string | null;
}

export const INITIAL_UI_BUNDLE_BANNER_STATE: UiBundleBannerState = {
  availableVersion: null,
  dismissedVersion: null,
};

interface PersistedFrontendHotUpdateRecord {
  readonly version: string;
  readonly reloadedAt: number;
  readonly announced: boolean;
}

export interface PendingFrontendUpdateAnnouncement {
  readonly version: string;
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

let hotReloadInProgress = false;

export function markFrontendHotReloadInProgress(active = true): void {
  hotReloadInProgress = active;
}

export function isFrontendHotReloadInProgress(): boolean {
  return hotReloadInProgress;
}

export function formatFrontendUpdateVersionLabel(rawVersion: string): string {
  const trimmed = rawVersion.trim();
  if (!trimmed) return "";
  return /^[vV]/u.test(trimmed) ? `v${trimmed.slice(1)}` : `v${trimmed}`;
}

export function reduceFrontendHotUpdateVersion(
  prev: UiBundleBannerState,
  rawVersion: string | null | undefined,
): UiBundleBannerState {
  const activeVersion =
    typeof rawVersion === "string" && rawVersion.trim().length > 0 ? rawVersion.trim() : null;
  if (!activeVersion || activeVersion === prev.availableVersion) {
    return prev;
  }
  return {
    availableVersion: activeVersion,
    dismissedVersion: prev.dismissedVersion === activeVersion ? prev.dismissedVersion : null,
  };
}

/**
 * Pure reducer that locks `ui.bundle_updated` versions into persistent state so
 * subsequent unrelated SSE events never overwrite or dismiss the update state.
 */
export function reduceUiBundleBannerEvent(
  prev: UiBundleBannerState,
  event: DomainEvent | null,
): UiBundleBannerState {
  if (!event || event.type !== "ui.bundle_updated") {
    return prev;
  }
  const activeVersion =
    typeof event.payload.activeVersion === "string" ? event.payload.activeVersion : null;
  return reduceFrontendHotUpdateVersion(prev, activeVersion);
}

export function dismissUiBundleBanner(state: UiBundleBannerState): UiBundleBannerState {
  if (!state.availableVersion) return state;
  return {
    ...state,
    dismissedVersion: state.availableVersion,
  };
}

export function getVisibleUiBundleVersion(state: UiBundleBannerState): string | null {
  if (!state.availableVersion) return null;
  if (state.availableVersion === state.dismissedVersion) return null;
  return state.availableVersion;
}

/**
 * Returns the newly activated desktop Web OTA version when the desktop shell is now
 * serving a newer frontend bundle than the one this window initially booted with.
 * Returns null while a full native client update is actively installing.
 */
export function resolveDesktopWebOtaUpdateVersion(input: {
  readonly state: Pick<DesktopUpdateState, "webOtaVersion" | "installing"> | null | undefined;
  readonly loadedWebBundleVersion: string | null | undefined;
}): string | null {
  const { state, loadedWebBundleVersion } = input;
  if (!state || state.installing) {
    return null;
  }
  const nextVersion =
    typeof state.webOtaVersion === "string" && state.webOtaVersion.trim().length > 0
      ? state.webOtaVersion.trim()
      : null;
  if (!nextVersion) {
    return null;
  }
  const loadedVersion =
    typeof loadedWebBundleVersion === "string" && loadedWebBundleVersion.trim().length > 0
      ? loadedWebBundleVersion.trim()
      : null;
  if (loadedVersion === nextVersion) {
    return null;
  }
  return nextVersion;
}

function defaultSessionStorage(): StorageLike | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

function readPersistedRecord(
  storage: StorageLike | undefined,
): PersistedFrontendHotUpdateRecord | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(FRONTEND_HOT_UPDATE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedFrontendHotUpdateRecord>;
    if (
      typeof parsed.version === "string" &&
      parsed.version.trim().length > 0 &&
      typeof parsed.reloadedAt === "number" &&
      Number.isFinite(parsed.reloadedAt)
    ) {
      return {
        version: parsed.version.trim(),
        reloadedAt: parsed.reloadedAt,
        announced: Boolean(parsed.announced),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writePersistedRecord(
  record: PersistedFrontendHotUpdateRecord,
  storage: StorageLike | undefined,
): void {
  if (!storage) return;
  try {
    storage.setItem(FRONTEND_HOT_UPDATE_STORAGE_KEY, JSON.stringify(record));
  } catch {}
}

/**
 * Prevents infinite reload loops if a proxy/cache serves an older index.html even after reload.
 */
export function canAutoReloadFrontendVersion(
  version: string,
  nowMs: number = Date.now(),
  storage: StorageLike | undefined = defaultSessionStorage(),
): boolean {
  const normalized = version.trim();
  if (!normalized) return false;
  const record = readPersistedRecord(storage);
  if (!record) return true;
  if (record.version !== normalized) return true;
  return nowMs - record.reloadedAt >= FRONTEND_HOT_UPDATE_LOOP_GUARD_MS;
}

export function recordFrontendAutoReload(
  version: string,
  nowMs: number = Date.now(),
  storage: StorageLike | undefined = defaultSessionStorage(),
): void {
  const normalized = version.trim();
  if (!normalized) return;
  writePersistedRecord(
    {
      version: normalized,
      reloadedAt: nowMs,
      announced: false,
    },
    storage,
  );
}

/**
 * Consumes a pending post-reload update announcement once after reload so the UI can show
 * a crisp confirmation toast while keeping the loop-guard timestamp intact.
 */
export function consumePendingFrontendUpdateAnnouncement(
  nowMs: number = Date.now(),
  storage: StorageLike | undefined = defaultSessionStorage(),
): PendingFrontendUpdateAnnouncement | null {
  const record = readPersistedRecord(storage);
  if (!record || record.announced) {
    return null;
  }
  const ageMs = nowMs - record.reloadedAt;
  writePersistedRecord(
    {
      ...record,
      announced: true,
    },
    storage,
  );
  if (ageMs < 0 || ageMs > FRONTEND_HOT_UPDATE_ANNOUNCE_WINDOW_MS) {
    return null;
  }
  return { version: record.version };
}
