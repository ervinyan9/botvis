import type { SidebarViewCategoryBadgeCounts } from "./workspaceBadges.ts";

export interface TaskRunBadgeItem {
  readonly key: string;
  readonly status: string;
  readonly needsApproval: boolean;
  readonly needsInput: boolean;
  readonly scheduledAt: string;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly threadId: string | null;
  readonly threadLastVisitedAt: string | null;
  readonly environmentId: string | null;
}

export type TaskRunLocalReadOverride =
  | { readonly mode: "read"; readonly readAt: string }
  | {
      readonly mode: "unread";
      readonly targetActivityAt: string;
      readonly markedAt?: string | undefined;
    };

export function getTaskRunActivityAt(
  run: Pick<TaskRunBadgeItem, "completedAt" | "startedAt" | "scheduledAt">,
): string {
  return run.completedAt ?? run.startedAt ?? run.scheduledAt;
}

export function isTaskRunUnread(
  run: Pick<
    TaskRunBadgeItem,
    "status" | "completedAt" | "startedAt" | "scheduledAt" | "threadLastVisitedAt"
  >,
  options?: {
    readonly localOverride?: TaskRunLocalReadOverride | null | undefined;
    readonly localThreadLastVisitedAt?: string | null | undefined;
  },
): boolean {
  if (run.status === "running" || run.status === "pending") {
    return false;
  }
  const activityAt = getTaskRunActivityAt(run);
  const activityMs = Date.parse(activityAt);
  if (Number.isNaN(activityMs)) {
    return false;
  }
  const candidates = [run.threadLastVisitedAt, options?.localThreadLastVisitedAt];
  let latestVisitedMs = -Infinity;
  for (const candidate of candidates) {
    if (!candidate) continue;
    const ms = Date.parse(candidate);
    if (!Number.isNaN(ms) && ms > latestVisitedMs) {
      latestVisitedMs = ms;
    }
  }
  const localOverride = options?.localOverride ?? null;
  if (localOverride) {
    if (localOverride.mode === "unread") {
      if (localOverride.targetActivityAt === activityAt) {
        if (localOverride.markedAt) {
          const markedMs = Date.parse(localOverride.markedAt);
          if (!Number.isNaN(markedMs) && latestVisitedMs > markedMs) {
            return false;
          }
        }
        return true;
      }
    } else {
      const overrideMs = Date.parse(localOverride.readAt);
      if (!Number.isNaN(overrideMs) && overrideMs >= activityMs) {
        return false;
      }
    }
  }
  if (latestVisitedMs !== -Infinity) {
    return activityMs > latestVisitedMs;
  }
  return true;
}

export function countTaskRunBadgeCounts(
  runs: readonly TaskRunBadgeItem[],
  options?: {
    readonly localRunReadState: Readonly<Record<string, TaskRunLocalReadOverride>>;
    readonly threadLastVisitedAtById?: Readonly<Record<string, string>>;
  },
): SidebarViewCategoryBadgeCounts {
  let pendingApproval = 0;
  let running = 0;
  let unread = 0;
  for (const run of runs) {
    if (run.needsApproval || run.needsInput) {
      pendingApproval += 1;
      continue;
    }
    if (run.status === "running" || run.status === "pending") {
      running += 1;
      continue;
    }
    const localThreadLastVisitedAt =
      run.threadId && run.environmentId
        ? options?.threadLastVisitedAtById?.[`${run.environmentId}:${run.threadId}`]
        : undefined;
    if (
      isTaskRunUnread(run, {
        localOverride: options?.localRunReadState[run.key],
        localThreadLastVisitedAt,
      })
    ) {
      unread += 1;
    }
  }
  return { pendingApproval, running, unread };
}
