export const RECENT_SESSIONS_HEIGHT_STORAGE_KEY = "botvis:recent-sessions-height";
export const MIN_RECENT_SESSIONS_HEIGHT = 64;
export const DEFAULT_RECENT_SESSIONS_FALLBACK_MAX_HEIGHT = 288;
export const MIN_SIDEBAR_BOT_LIST_HEIGHT = 140;

export function computeRecentSessionsMaxHeight(input: {
  readonly sidebarHeight: number;
  readonly nonListFixedHeight: number;
  readonly minListHeight?: number | undefined;
  readonly minBotListHeight?: number | undefined;
}): number {
  const minListHeight = input.minListHeight ?? MIN_RECENT_SESSIONS_HEIGHT;
  const minBotListHeight = input.minBotListHeight ?? MIN_SIDEBAR_BOT_LIST_HEIGHT;
  if (!Number.isFinite(input.sidebarHeight) || input.sidebarHeight <= 0) {
    return DEFAULT_RECENT_SESSIONS_FALLBACK_MAX_HEIGHT;
  }
  const nonListFixed = Number.isFinite(input.nonListFixedHeight)
    ? Math.max(0, input.nonListFixedHeight)
    : 0;
  const available = Math.floor(input.sidebarHeight - nonListFixed - minBotListHeight);
  return Math.max(minListHeight, available);
}

export function clampRecentSessionsHeight(
  height: number,
  maxHeight: number,
  minHeight: number = MIN_RECENT_SESSIONS_HEIGHT,
): number {
  const safeMax = Math.max(minHeight, Math.floor(maxHeight));
  if (!Number.isFinite(height)) return minHeight;
  return Math.max(minHeight, Math.min(safeMax, Math.round(height)));
}

export function readStoredRecentSessionsHeight(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(RECENT_SESSIONS_HEIGHT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < MIN_RECENT_SESSIONS_HEIGHT) return null;
    return Math.round(parsed);
  } catch {
    return null;
  }
}

export function writeStoredRecentSessionsHeight(height: number | null): void {
  if (typeof window === "undefined") return;
  try {
    if (height === null) {
      window.localStorage.removeItem(RECENT_SESSIONS_HEIGHT_STORAGE_KEY);
    } else {
      window.localStorage.setItem(RECENT_SESSIONS_HEIGHT_STORAGE_KEY, String(Math.round(height)));
    }
  } catch {
    // Ignore storage write failures.
  }
}
