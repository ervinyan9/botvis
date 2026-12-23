import { useEffect, useState } from "react";
import { ActivityIcon, CheckCircle2Icon } from "lucide-react";
import type { RunStreamEvent } from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import {
  getBotvisStoreSnapshot,
  subscribeBotvisStore,
  useBotvisApi,
} from "../context/BotvisContext.tsx";
import { useBotvisText } from "../i18n.ts";
import {
  clearActiveRunCursor,
  createRunStreamResumer,
  isTerminalRunStatus,
  listActiveRunCursors,
  trackActiveRunCursor,
} from "../runStreamResume.ts";

export interface ResumedRunProgressState {
  readonly runId: string;
  readonly status: string;
  readonly lastEventSeq: number;
  readonly active: boolean;
  readonly events: ReadonlyArray<RunStreamEvent>;
  readonly latestMessage: string | null;
}

/**
 * Tracks active runId/eventSeq cursors in sessionStorage and automatically resumes
 * missed + live events after page refresh or Web UI bundle hot-reload.
 */
export function useRunStreamResume(input: {
  readonly threadId: string | null;
  readonly botId: string | null;
  readonly activeRunId?: string | null | undefined;
}): ResumedRunProgressState | null {
  const api = useBotvisApi();
  const [sseRunIdByThread, setSseRunIdByThread] = useState<{
    readonly threadId: string;
    readonly runId: string;
  } | null>(null);
  const [progress, setProgress] = useState<ResumedRunProgressState | null>(null);

  const persistedRunId = input.threadId
    ? (listActiveRunCursors({ threadId: input.threadId })[0]?.runId ?? null)
    : null;
  const sseRunId =
    input.threadId && sseRunIdByThread?.threadId === input.threadId ? sseRunIdByThread.runId : null;
  const trackedRunId = input.activeRunId ?? sseRunId ?? persistedRunId;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persists activeRunId cursor into window.sessionStorage for reload resume
  useEffect(() => {
    if (!input.activeRunId) return;
    trackActiveRunCursor({
      runId: input.activeRunId,
      threadId: input.threadId,
      botId: input.botId,
      status: "running",
    });
  }, [input.activeRunId, input.botId, input.threadId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to external Botvis SSE store to capture active runIds for this thread
  useEffect(() => {
    if (!input.threadId) return;
    const threadId = input.threadId;
    return subscribeBotvisStore(() => {
      const ev = getBotvisStoreSnapshot().lastEvent;
      if (!ev) return;
      const evThreadId = typeof ev.payload.threadId === "string" ? ev.payload.threadId : null;
      if (evThreadId && evThreadId !== threadId) return;
      const runId =
        ev.aggregateType === "run"
          ? ev.aggregateId
          : typeof ev.payload.runId === "string"
            ? ev.payload.runId
            : null;
      if (!runId) return;
      const status = typeof ev.payload.status === "string" ? ev.payload.status : "running";
      if (isTerminalRunStatus(status)) {
        clearActiveRunCursor(runId);
        return;
      }
      if (evThreadId === threadId) {
        trackActiveRunCursor({
          runId,
          threadId,
          botId: input.botId,
          status,
        });
        setSseRunIdByThread({ threadId, runId });
      }
    });
  }, [input.botId, input.threadId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- manages resumable HTTP/SSE run event stream connection until unmount
  useEffect(() => {
    if (!trackedRunId) return;
    const resumer = createRunStreamResumer({
      api,
      runId: trackedRunId,
      threadId: input.threadId,
      botId: input.botId,
      onEvents: (newEvents, meta) => {
        setProgress((prev) => {
          const merged =
            prev && prev.runId === trackedRunId
              ? [...prev.events, ...newEvents].slice(-50)
              : newEvents.slice(-50);
          const latestMsg =
            [...merged].reverse().find((ev) => ev.message && ev.message.trim().length > 0)
              ?.message ?? (prev?.runId === trackedRunId ? prev.latestMessage : null);
          return {
            runId: trackedRunId,
            status: meta.status,
            lastEventSeq: meta.lastEventSeq,
            active: meta.active,
            events: merged,
            latestMessage: latestMsg ?? null,
          };
        });
      },
      onComplete: ({ status, lastEventSeq }) => {
        setProgress((prev) =>
          prev && prev.runId === trackedRunId
            ? { ...prev, status, lastEventSeq, active: false }
            : prev,
        );
      },
    });
    void resumer.start();
    return () => {
      resumer.stop();
    };
  }, [api, input.botId, input.threadId, trackedRunId]);

  if (!trackedRunId || !progress || progress.runId !== trackedRunId) {
    return null;
  }
  return progress;
}

export function RunStreamResumeStrip({
  progress,
}: {
  readonly progress: ResumedRunProgressState | null;
}) {
  const t = useBotvisText();
  if (!progress || (progress.events.length === 0 && !progress.active)) {
    return null;
  }

  return (
    <div
      className="flex items-center justify-between gap-2 border-b border-border/70 bg-primary/5 px-3 py-1.5 text-[11px]"
      data-botvis-run-stream-resume={progress.runId}
      data-botvis-run-stream-seq={progress.lastEventSeq}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        {progress.active ? (
          <ActivityIcon className="size-3.5 shrink-0 animate-pulse text-primary" />
        ) : (
          <CheckCircle2Icon className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
        )}
        <span className="font-medium text-foreground">
          {progress.active
            ? t("Resumed live run stream", "已断点续传恢复运行流")
            : t("Resumed run finished", "续传任务已完成")}
        </span>
        <Badge variant="outline" size="sm">
          #{progress.lastEventSeq}
        </Badge>
        {progress.latestMessage ? (
          <span className="truncate text-muted-foreground">{progress.latestMessage}</span>
        ) : null}
      </div>
      <Badge variant={progress.active ? "secondary" : "outline"} size="sm">
        {progress.status}
      </Badge>
    </div>
  );
}
