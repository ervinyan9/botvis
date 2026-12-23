import type { RunStreamEvent, RunStreamResumeSnapshot } from "@botvis/contracts";
import type { BotvisApiClient, BotvisSseStatus, BotvisSseSubscription } from "./api.ts";

export const ACTIVE_RUN_CURSORS_STORAGE_KEY = "botvis.activeRunCursors.v1";

export interface ActiveRunCursor {
  readonly runId: string;
  readonly threadId?: string | null | undefined;
  readonly botId?: string | null | undefined;
  readonly lastEventSeq: number;
  readonly status: string;
  readonly lastMessage?: string | null | undefined;
  readonly updatedAt: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const TERMINAL_RUN_STATUSES = new Set([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
  "error",
  "done",
]);

export function isTerminalRunStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return TERMINAL_RUN_STATUSES.has(status.trim().toLowerCase());
}

function resolveStorage(override?: StorageLike | null): StorageLike | null {
  if (override !== undefined) return override;
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function readCursorMap(storage?: StorageLike | null): Record<string, ActiveRunCursor> {
  const store = resolveStorage(storage);
  if (!store) return {};
  try {
    const raw = store.getItem(ACTIVE_RUN_CURSORS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, ActiveRunCursor> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const rec = value as Record<string, unknown>;
      const runId = typeof rec.runId === "string" && rec.runId.trim() ? rec.runId.trim() : key;
      const lastEventSeq =
        typeof rec.lastEventSeq === "number" && Number.isFinite(rec.lastEventSeq)
          ? Math.max(0, Math.floor(rec.lastEventSeq))
          : 0;
      const status = typeof rec.status === "string" ? rec.status : "running";
      if (!runId || isTerminalRunStatus(status)) continue;
      result[runId] = {
        runId,
        threadId: typeof rec.threadId === "string" ? rec.threadId : null,
        botId: typeof rec.botId === "string" ? rec.botId : null,
        lastEventSeq,
        status,
        lastMessage: typeof rec.lastMessage === "string" ? rec.lastMessage : null,
        updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : new Date().toISOString(),
      };
    }
    return result;
  } catch {
    return {};
  }
}

function writeCursorMap(map: Record<string, ActiveRunCursor>, storage?: StorageLike | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    const entries = Object.keys(map);
    if (entries.length === 0) {
      store.removeItem(ACTIVE_RUN_CURSORS_STORAGE_KEY);
      return;
    }
    store.setItem(ACTIVE_RUN_CURSORS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore sessionStorage quota errors.
  }
}

export function getActiveRunCursor(
  runId: string,
  storage?: StorageLike | null,
): ActiveRunCursor | null {
  const trimmed = runId.trim();
  if (!trimmed) return null;
  const map = readCursorMap(storage);
  return map[trimmed] ?? null;
}

export function listActiveRunCursors(
  filter?: { readonly threadId?: string | null; readonly botId?: string | null },
  storage?: StorageLike | null,
): ActiveRunCursor[] {
  const map = readCursorMap(storage);
  return Object.values(map)
    .filter((cursor) => {
      if (filter?.threadId && cursor.threadId !== filter.threadId) return false;
      if (filter?.botId && cursor.botId !== filter.botId) return false;
      return true;
    })
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function trackActiveRunCursor(
  input: {
    readonly runId: string;
    readonly threadId?: string | null | undefined;
    readonly botId?: string | null | undefined;
    readonly lastEventSeq?: number | undefined;
    readonly status?: string | undefined;
    readonly lastMessage?: string | null | undefined;
  },
  storage?: StorageLike | null,
): ActiveRunCursor | null {
  const runId = input.runId.trim();
  if (!runId) return null;
  const status = input.status ?? "running";
  if (isTerminalRunStatus(status)) {
    clearActiveRunCursor(runId, storage);
    return null;
  }
  const map = readCursorMap(storage);
  const existing = map[runId];
  const nextSeq = Math.max(
    existing?.lastEventSeq ?? 0,
    typeof input.lastEventSeq === "number" && Number.isFinite(input.lastEventSeq)
      ? Math.max(0, Math.floor(input.lastEventSeq))
      : 0,
  );
  const cursor: ActiveRunCursor = {
    runId,
    threadId: input.threadId !== undefined ? input.threadId : (existing?.threadId ?? null),
    botId: input.botId !== undefined ? input.botId : (existing?.botId ?? null),
    lastEventSeq: nextSeq,
    status,
    lastMessage:
      input.lastMessage !== undefined ? input.lastMessage : (existing?.lastMessage ?? null),
    updatedAt: new Date().toISOString(),
  };
  map[runId] = cursor;
  writeCursorMap(map, storage);
  return cursor;
}

export function clearActiveRunCursor(runId: string, storage?: StorageLike | null): void {
  const trimmed = runId.trim();
  if (!trimmed) return;
  const map = readCursorMap(storage);
  if (!(trimmed in map)) return;
  delete map[trimmed];
  writeCursorMap(map, storage);
}

export function advanceRunCursorFromEvent(
  event: RunStreamEvent,
  context?: {
    readonly threadId?: string | null | undefined;
    readonly botId?: string | null | undefined;
  },
  storage?: StorageLike | null,
): ActiveRunCursor | null {
  const derivedStatus =
    event.status ??
    (event.kind === "run.completed"
      ? "completed"
      : event.kind === "run.failed"
        ? "failed"
        : event.kind === "run.cancelled"
          ? "cancelled"
          : "running");
  if (isTerminalRunStatus(derivedStatus)) {
    clearActiveRunCursor(event.runId, storage);
    return null;
  }
  return trackActiveRunCursor(
    {
      runId: event.runId,
      threadId: context?.threadId,
      botId: context?.botId,
      lastEventSeq: event.eventSeq,
      status: derivedStatus,
      lastMessage: event.message ?? null,
    },
    storage,
  );
}

export interface RunStreamResumerApi {
  readonly getRunEvents: BotvisApiClient["getRunEvents"];
  readonly subscribeRunEvents: BotvisApiClient["subscribeRunEvents"];
}

export interface RunStreamResumerOptions {
  readonly api: RunStreamResumerApi;
  readonly runId: string;
  readonly threadId?: string | null | undefined;
  readonly botId?: string | null | undefined;
  readonly initialAfterSeq?: number | undefined;
  readonly storage?: StorageLike | null | undefined;
  readonly onEvents: (
    events: ReadonlyArray<RunStreamEvent>,
    meta: { readonly lastEventSeq: number; readonly status: string; readonly active: boolean },
  ) => void;
  readonly onConnectionStatus?: (status: BotvisSseStatus) => void;
  readonly onComplete?: (meta: {
    readonly runId: string;
    readonly status: string;
    readonly lastEventSeq: number;
  }) => void;
  readonly onError?: (err: unknown) => void;
}

export interface RunStreamResumerHandle {
  readonly runId: string;
  readonly start: () => Promise<void>;
  readonly stop: () => void;
  readonly getLastSeq: () => number;
}

/**
 * Resumes a run's event stream after reload or UI bundle hot-switch via persisted
 * sessionStorage `eventSeq`, snapshot catch-up, and live SSE reconnection.
 */
export function createRunStreamResumer(options: RunStreamResumerOptions): RunStreamResumerHandle {
  const { api, runId, threadId, botId, storage } = options;
  const persisted = getActiveRunCursor(runId, storage);
  let lastSeq = Math.max(
    persisted?.lastEventSeq ?? 0,
    typeof options.initialAfterSeq === "number" && Number.isFinite(options.initialAfterSeq)
      ? Math.max(0, Math.floor(options.initialAfterSeq))
      : 0,
  );
  let stopped = false;
  let subscription: BotvisSseSubscription | null = null;

  const stop = () => {
    stopped = true;
    subscription?.close();
    subscription = null;
  };

  const handleTerminal = (status: string) => {
    clearActiveRunCursor(runId, storage);
    stop();
    options.onComplete?.({ runId, status, lastEventSeq: lastSeq });
  };

  const start = async (): Promise<void> => {
    if (stopped) return;
    trackActiveRunCursor(
      { runId, threadId, botId, lastEventSeq: lastSeq, status: persisted?.status ?? "running" },
      storage,
    );

    let snapshot: RunStreamResumeSnapshot;
    try {
      snapshot = await api.getRunEvents(runId, lastSeq);
    } catch (err) {
      if (!stopped) options.onError?.(err);
      return;
    }
    if (stopped) return;

    const freshEvents = snapshot.events.filter((ev) => ev.eventSeq > lastSeq);
    if (freshEvents.length > 0) {
      lastSeq = Math.max(lastSeq, freshEvents[freshEvents.length - 1]!.eventSeq);
    } else if (snapshot.lastEventSeq > lastSeq) {
      lastSeq = snapshot.lastEventSeq;
    }

    const terminal = !snapshot.active || isTerminalRunStatus(snapshot.status);
    if (terminal) {
      clearActiveRunCursor(runId, storage);
    } else {
      trackActiveRunCursor(
        {
          runId,
          threadId,
          botId,
          lastEventSeq: lastSeq,
          status: snapshot.status,
          lastMessage: freshEvents.at(-1)?.message ?? persisted?.lastMessage ?? null,
        },
        storage,
      );
    }

    options.onEvents(freshEvents, {
      lastEventSeq: lastSeq,
      status: snapshot.status,
      active: !terminal,
    });

    if (terminal) {
      handleTerminal(snapshot.status);
      return;
    }

    subscription = api.subscribeRunEvents(runId, lastSeq, {
      ...(options.onConnectionStatus ? { onStatus: options.onConnectionStatus } : {}),
      onEvent: (ev) => {
        if (stopped || ev.eventSeq <= lastSeq) return;
        lastSeq = ev.eventSeq;
        const derivedStatus =
          ev.status ??
          (ev.kind === "run.completed"
            ? "completed"
            : ev.kind === "run.failed"
              ? "failed"
              : ev.kind === "run.cancelled"
                ? "cancelled"
                : "running");
        const isDone = isTerminalRunStatus(derivedStatus);
        advanceRunCursorFromEvent(ev, { threadId, botId }, storage);
        options.onEvents([ev], {
          lastEventSeq: lastSeq,
          status: derivedStatus,
          active: !isDone,
        });
        if (isDone) {
          handleTerminal(derivedStatus);
        }
      },
    });
  };

  return {
    runId,
    start,
    stop,
    getLastSeq: () => lastSeq,
  };
}
