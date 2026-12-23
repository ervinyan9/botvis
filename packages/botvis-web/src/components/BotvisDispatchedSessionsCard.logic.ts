import type { BotProfile, InboxTask, ProjectInstance, Task, TaskStatus } from "@botvis/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ThreadStructureTurnItem } from "@t3tools/client-runtime/state/shell";
import {
  type OrchestrationV2Run,
  type OrchestrationV2SubagentStep,
  type OrchestrationV2TurnItemStatus,
} from "@t3tools/contracts";
import {
  resolveTaskTargetDisplay,
  type LinkedEnrichmentTaskItem,
} from "./BotvisThreadIntegration.logic.ts";

export interface ParallelDispatchedSessionItem {
  readonly task: Task;
  readonly targetKind: "bot" | "project";
  readonly targetLabel: string;
}

export interface ParallelDispatchedSessionGroup {
  readonly goalLabel: string | null;
  readonly items: ReadonlyArray<ParallelDispatchedSessionItem>;
}

/**
 * Expands linked enrichment tasks into a parallel multi-session tree group whenever
 * a turn dispatched 2 or more concurrent sessions (either 2+ top-level tasks, or a
 * portfolio root task split into 2+ child tasks).
 */
export function expandParallelDispatchedTasks(input: {
  readonly linkedTasks: ReadonlyArray<LinkedEnrichmentTaskItem>;
  readonly botsById: ReadonlyMap<string, Pick<BotProfile, "id" | "name">>;
  readonly projectsById: ReadonlyMap<string, Pick<ProjectInstance, "id" | "name">>;
}): ParallelDispatchedSessionGroup | null {
  const { linkedTasks, botsById, projectsById } = input;
  if (linkedTasks.length === 0) return null;

  if (linkedTasks.length === 1) {
    const single = linkedTasks[0]!;
    if (single.childTasks.length < 2) return null;
    return {
      goalLabel: single.task.title,
      items: single.childTasks.map((child) => {
        const display = resolveTaskTargetDisplay({
          task: child,
          botsById,
          projectsById,
        });
        return {
          task: child,
          targetKind: display.targetKind,
          targetLabel: display.targetLabel,
        };
      }),
    };
  }

  const items: ParallelDispatchedSessionItem[] = [];
  const seen = new Set<string>();
  for (const entry of linkedTasks) {
    if (entry.childTasks.length >= 2) {
      for (const child of entry.childTasks) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        const display = resolveTaskTargetDisplay({
          task: child,
          botsById,
          projectsById,
        });
        items.push({
          task: child,
          targetKind: display.targetKind,
          targetLabel: display.targetLabel,
        });
      }
      continue;
    }
    if (seen.has(entry.task.id)) continue;
    seen.add(entry.task.id);
    items.push({
      task: entry.task,
      targetKind: entry.targetKind,
      targetLabel: entry.targetLabel,
    });
  }

  return items.length >= 2 ? { goalLabel: null, items } : null;
}

export function mapTaskStatusToTurnItemStatus(status: TaskStatus): OrchestrationV2TurnItemStatus {
  switch (status) {
    case "queued":
    case "idea":
      return "pending";
    case "in_progress":
    case "to_verify":
      return "running";
    case "approval":
    case "needs_user":
    case "blocked":
      return "waiting";
    case "done":
      return "completed";
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
  }
}

export function mapRunStatusToTaskStatus(
  runStatus: OrchestrationV2Run["status"] | string | undefined,
): TaskStatus {
  switch (runStatus) {
    case "queued":
      return "queued";
    case "preparing":
    case "starting":
    case "running":
      return "in_progress";
    case "waiting":
      return "needs_user";
    case "failed":
      return "failed";
    case "cancelled":
    case "interrupted":
      return "cancelled";
    case "completed":
    case "idle":
    default:
      return "done";
  }
}

export function readTaskMetadataSteps(
  metadata: Record<string, unknown> | undefined,
): ReadonlyArray<OrchestrationV2SubagentStep> | undefined {
  const raw = metadata?.recentSteps;
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const steps: OrchestrationV2SubagentStep[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const candidate = item as Record<string, unknown>;
    if (
      typeof candidate.id === "string" &&
      candidate.id.trim().length > 0 &&
      typeof candidate.label === "string" &&
      candidate.label.trim().length > 0 &&
      typeof candidate.kind === "string" &&
      typeof candidate.status === "string"
    ) {
      steps.push({
        id: candidate.id.trim(),
        kind: candidate.kind as OrchestrationV2SubagentStep["kind"],
        label: candidate.label.trim(),
        status: candidate.status as OrchestrationV2SubagentStep["status"],
      });
    }
  }
  return steps.length > 0 ? steps : undefined;
}

export function readTaskMetadataNumber(
  metadata: Record<string, unknown> | undefined,
  key: string,
): number | undefined {
  const value = metadata?.[key];
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : undefined;
}

export function readTaskMetadataString(
  metadata: Record<string, unknown> | undefined,
  key: string,
): string | null {
  const value = metadata?.[key];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Projects `thread_created` turn items from the current thread into lightweight
 * linked-task records synced with the orchestrator's thread shells so multi-session
 * runs stay visible in the current conversation's Linked Tasks list.
 */
export function buildCreatedThreadLinkedTasks(input: {
  readonly sourceThreadId: string;
  readonly turnItems: ReadonlyArray<ThreadStructureTurnItem> | undefined;
  readonly shellsByThreadId: ReadonlyMap<
    string,
    Pick<EnvironmentThreadShell, "id" | "title" | "runtime" | "updatedAt" | "createdAt">
  >;
  readonly existingThreadIds: ReadonlySet<string>;
  readonly defaultTitle: string;
}): ReadonlyArray<InboxTask> {
  if (!input.turnItems || input.turnItems.length === 0) return [];
  const createdItems = input.turnItems.filter(
    (item): item is Extract<ThreadStructureTurnItem, { readonly type: "thread_created" }> =>
      item.type === "thread_created",
  );
  if (createdItems.length === 0) return [];

  const result: InboxTask[] = [];
  const seen = new Set<string>(input.existingThreadIds);
  for (const item of createdItems) {
    const targetId = String(item.targetThreadId);
    if (seen.has(targetId)) continue;
    seen.add(targetId);

    const shell = input.shellsByThreadId.get(targetId);
    const status = mapRunStatusToTaskStatus(shell?.runtime?.status);
    const nowIso = new Date().toISOString();
    const createdAt = shell?.createdAt ?? nowIso;
    const updatedAt = shell?.updatedAt ?? createdAt;
    const active = status === "in_progress" || status === "queued" || status === "needs_user";

    result.push({
      id: `session:${targetId}`,
      title: shell?.title?.trim() || item.title?.trim() || input.defaultTitle,
      description: "",
      scope: "project",
      primaryProjectId: null,
      parentTaskId: null,
      sourceConversationId: null,
      scheduleId: null,
      assignedBotId: null,
      source: "chat",
      status,
      needsAction: status === "needs_user",
      priority: "normal",
      metadata: {
        dispatchedByAi: true,
        sourceThreadId: input.sourceThreadId,
        threadId: targetId,
        model: item.targetModel,
      },
      createdAt,
      updatedAt,
      completedAt: active ? null : updatedAt,
      isRead: true,
      readAt: null,
      linkedProjectIds: [],
      childCount: 0,
      activeRunCount: active ? 1 : 0,
      pendingApprovalCount: status === "needs_user" ? 1 : 0,
    });
  }
  return result;
}
