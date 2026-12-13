import { useCallback, useMemo } from "react";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";

import { toastManager } from "~/components/ui/toast";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useUiStateStore } from "~/uiStateStore";

import { useBotvisApi } from "../context/BotvisContext.tsx";
import { useBotvisText } from "../i18n.ts";
import type { HostScheduledTaskLike } from "../scheduledTasksAdapter.ts";
import { dismissScheduleAlertKeys, getHostScheduleAlertKey } from "./BotTaskStatusBar.logic.ts";
import {
  buildMarkTaskRunsReadBatch,
  buildUndoClearTaskRunsBatch,
  collectClearableUnreadTaskRuns,
  type SidebarHostThreadLike,
  type SidebarTaskRunItem,
  type TaskRunLocalReadOverride,
} from "./BotvisTasksSidebarSection.logic.ts";
import {
  getTaskRunReadState,
  restoreTaskRunReadOverrides,
  setTaskRunReadOverrides,
  useTaskRunReadState,
} from "./taskRunReadStateStore.ts";

export function useClearTaskRunAlerts(input: {
  readonly allRuns: ReadonlyArray<SidebarTaskRunItem>;
  readonly threads: ReadonlyArray<Pick<SidebarHostThreadLike, "id" | "environmentId">>;
  readonly hostTasks: ReadonlyArray<HostScheduledTaskLike> | undefined;
}) {
  const { allRuns, threads, hostTasks } = input;
  const api = useBotvisApi();
  const t = useBotvisText();
  const localRunReadState = useTaskRunReadState();
  const threadLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const visitThreadMutation = useAtomCommand(threadEnvironment.visit, {
    reportFailure: false,
  });
  const markThreadUnreadMutation = useAtomCommand(threadEnvironment.markUnread, {
    reportFailure: false,
  });

  const clearableUnreadRuns = useMemo(
    () =>
      collectClearableUnreadTaskRuns(allRuns, {
        localRunReadState,
        threadLastVisitedAtById,
      }),
    [allRuns, localRunReadState, threadLastVisitedAtById],
  );

  const hasUnreadFailedRun = useMemo(
    () => clearableUnreadRuns.some((run) => run.status === "failed"),
    [clearableUnreadRuns],
  );

  const clearAllAlerts = useCallback((): number => {
    if (clearableUnreadRuns.length === 0) return 0;

    const currentReadState = getTaskRunReadState();
    const previousOverrides: Record<string, TaskRunLocalReadOverride | undefined> = {};
    for (const run of clearableUnreadRuns) {
      previousOverrides[run.key] = currentReadState[run.key];
    }

    const batch = buildMarkTaskRunsReadBatch(clearableUnreadRuns);
    setTaskRunReadOverrides(batch.readOverrides);

    const existingThreadKeys = new Set(
      threads.map((thread) => `${thread.environmentId}:${thread.id}`),
    );
    const uiState = useUiStateStore.getState();
    for (const visit of batch.threadVisits) {
      const scopedKey = `${visit.environmentId}:${visit.threadId}`;
      uiState.markThreadVisited(scopedKey, visit.visitedAt);
      if (existingThreadKeys.has(scopedKey)) {
        void visitThreadMutation({
          environmentId: visit.environmentId as EnvironmentId,
          input: {
            threadId: ThreadId.make(visit.threadId),
            visitedAt: visit.visitedAt,
          },
        });
      }
    }

    if (batch.rootTaskIds.length > 0) {
      void api.markTasksRead(batch.rootTaskIds).catch(() => undefined);
    }

    const alertKeys = [...batch.botvisScheduleAlertKeys];
    for (const hostTask of hostTasks ?? []) {
      if (hostTask.lastRunStatus === "failed") {
        alertKeys.push(getHostScheduleAlertKey(hostTask));
      }
    }
    if (alertKeys.length > 0) {
      dismissScheduleAlertKeys(alertKeys);
    }

    const clearedRunsSnapshot = [...clearableUnreadRuns];
    const clearedCount = clearedRunsSnapshot.length;
    let undone = false;
    const toastId = toastManager.add({
      type: "success",
      title: t(
        clearedCount === 1 ? "Cleared 1 task alert" : `Cleared ${clearedCount} task alerts`,
        `已清空 ${clearedCount} 条任务提醒`,
      ),
      actionProps: {
        children: t("Undo", "撤销"),
        onClick: () => {
          if (undone) return;
          undone = true;
          const undoBatch = buildUndoClearTaskRunsBatch(clearedRunsSnapshot, previousOverrides);
          restoreTaskRunReadOverrides(undoBatch.restoredOverrides);
          const currentUiState = useUiStateStore.getState();
          for (const revert of undoBatch.threadUnreads) {
            const scopedKey = `${revert.environmentId}:${revert.threadId}`;
            currentUiState.markThreadUnread(scopedKey, revert.activityAt);
            if (existingThreadKeys.has(scopedKey)) {
              void markThreadUnreadMutation({
                environmentId: revert.environmentId as EnvironmentId,
                input: { threadId: ThreadId.make(revert.threadId) },
              });
            }
          }
          toastManager.close(toastId);
        },
      },
    });

    return clearedCount;
  }, [
    api,
    clearableUnreadRuns,
    hostTasks,
    markThreadUnreadMutation,
    t,
    threads,
    visitThreadMutation,
  ]);

  return {
    clearableUnreadRuns,
    clearableUnreadCount: clearableUnreadRuns.length,
    hasUnreadFailedRun,
    clearAllAlerts,
  };
}
