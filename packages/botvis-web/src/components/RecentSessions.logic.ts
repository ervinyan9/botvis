import type { AllBotSessionItem } from "./BotAllSessionsDialog.logic.ts";
import type { SidebarTaskRunItem } from "./BotvisTasksSidebarSection.logic.ts";

export const RECENT_SESSIONS_HEIGHT_STORAGE_KEY = "botvis:recent-sessions-height";
export const MIN_RECENT_SESSIONS_HEIGHT = 64;
export const DEFAULT_RECENT_SESSIONS_FALLBACK_MAX_HEIGHT = 288;
export const MIN_SIDEBAR_BOT_LIST_HEIGHT = 140;

export interface MarkAllUnreadSessionsPlan {
  readonly count: number;
  readonly botReads: ReadonlyArray<{
    readonly botId: string;
    readonly readAt: string;
  }>;
  readonly threadVisits: ReadonlyArray<{
    readonly environmentId: string;
    readonly threadId: string;
    readonly visitedAt: string;
  }>;
  readonly taskRuns: ReadonlyArray<SidebarTaskRunItem>;
}

function resolveLaterIso(
  nowMs: number,
  ...candidates: ReadonlyArray<string | null | undefined>
): string {
  let maxMs = nowMs;
  for (const candidate of candidates) {
    if (!candidate) continue;
    const parsed = Date.parse(candidate);
    if (Number.isFinite(parsed) && parsed > maxMs) {
      maxMs = parsed;
    }
  }
  return new Date(maxMs).toISOString();
}

/**
 * Builds an idempotent read plan for all unread-only (`status === "unread"`) recent sessions.
 * Actionable `attention` items (pending approvals, input, or confirmations) and active
 * `running` / `waiting` items are deliberately preserved.
 */
export function buildMarkAllUnreadSessionsPlan(
  unreadItems: ReadonlyArray<AllBotSessionItem>,
  nowMs: number = Date.now(),
): MarkAllUnreadSessionsPlan {
  const botReadAtById = new Map<string, string>();
  const threadVisitByKey = new Map<
    string,
    { readonly environmentId: string; readonly threadId: string; readonly visitedAt: string }
  >();
  const taskRunByKey = new Map<string, SidebarTaskRunItem>();
  let count = 0;

  for (const item of unreadItems) {
    if (item.status !== "unread") continue;
    count += 1;

    const readAt = resolveLaterIso(
      nowMs,
      item.lastActivityAt,
      item.bot?.lastCompletedAt,
      item.thread?.latestRun?.completedAt,
      item.thread?.updatedAt,
    );

    if (item.botId) {
      const prev = botReadAtById.get(item.botId);
      botReadAtById.set(item.botId, resolveLaterIso(nowMs, prev, readAt));
    }

    if (item.thread) {
      const key = `${item.thread.environmentId}:${item.thread.id}`;
      const prev = threadVisitByKey.get(key);
      threadVisitByKey.set(key, {
        environmentId: item.thread.environmentId,
        threadId: item.thread.id,
        visitedAt: resolveLaterIso(nowMs, prev?.visitedAt, readAt),
      });
    }

    if (item.taskRun && !taskRunByKey.has(item.taskRun.key)) {
      taskRunByKey.set(item.taskRun.key, item.taskRun);
    }
  }

  return {
    count,
    botReads: Array.from(botReadAtById, ([botId, readAt]) => ({ botId, readAt })),
    threadVisits: Array.from(threadVisitByKey.values()),
    taskRuns: Array.from(taskRunByKey.values()),
  };
}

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
