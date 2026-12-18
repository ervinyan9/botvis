import type {
  ApprovalRequest,
  InboxProposalPayload,
  InboxTask,
  InboxTaskPriority,
} from "@botvis/contracts";
import { isSilentScheduleTask } from "@t3tools/client-runtime/state/task-run-badges";
import {
  INBOX_STATUS_RANK,
  isInboxDecisionTask,
  isPendingInboxProposal,
  readInboxProposal,
} from "../contracts.ts";

const PRIORITY_WEIGHT: Readonly<Record<InboxTaskPriority, number>> = {
  urgent: 0,
  high: 1,
  normal: 2,
  low: 3,
};

export interface InboxProposalItem {
  readonly task: InboxTask;
  readonly proposal: InboxProposalPayload;
}

export interface DecisionInboxPartition {
  readonly todoApprovals: ReadonlyArray<ApprovalRequest>;
  readonly todoProposals: ReadonlyArray<InboxProposalItem>;
  readonly todoAttention: ReadonlyArray<InboxTask>;
  readonly updates: ReadonlyArray<InboxTask>;
  readonly totalPendingDecisions: number;
}

export function countPendingInboxDecisions(
  tasks: ReadonlyArray<InboxTask>,
  approvals: ReadonlyArray<ApprovalRequest>,
): number {
  const pendingApprovals = approvals.filter((item) => item.status === "pending");
  const approvalTaskIds = new Set(
    pendingApprovals.map((item) => item.taskId).filter((id): id is string => Boolean(id)),
  );
  let taskCount = 0;
  for (const task of tasks) {
    if (!isInboxDecisionTask(task)) continue;
    if (task.status === "approval" && approvalTaskIds.has(task.id)) continue;
    taskCount += 1;
  }
  return pendingApprovals.length + taskCount;
}

const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

export function partitionDecisionInbox(
  tasks: ReadonlyArray<InboxTask>,
  approvals: ReadonlyArray<ApprovalRequest>,
  options?: {
    readonly silentTaskIds?: ReadonlySet<string> | undefined;
    readonly silentOccurrenceIds?: ReadonlySet<string> | undefined;
  },
): DecisionInboxPartition {
  const silentTaskIds = options?.silentTaskIds ?? EMPTY_STRING_SET;
  const silentOccurrenceIds = options?.silentOccurrenceIds ?? EMPTY_STRING_SET;
  const todoApprovals = approvals
    .filter((item) => item.status === "pending")
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));

  const approvalTaskIds = new Set(
    todoApprovals.map((item) => item.taskId).filter((id): id is string => Boolean(id)),
  );

  const todoProposals: InboxProposalItem[] = [];
  const todoAttention: InboxTask[] = [];
  const updates: InboxTask[] = [];

  for (const task of tasks) {
    if (task.archivedAt) continue;

    if (isPendingInboxProposal(task)) {
      const proposal = readInboxProposal(task);
      if (proposal) {
        todoProposals.push({ task, proposal });
        continue;
      }
    }

    if (task.status === "approval" && approvalTaskIds.has(task.id)) {
      // Already represented by its dedicated approval decision card.
      continue;
    }

    if (isInboxDecisionTask(task)) {
      todoAttention.push(task);
      continue;
    }

    if (
      (silentTaskIds.size > 0 || silentOccurrenceIds.size > 0) &&
      isSilentScheduleTask(task, silentTaskIds, silentOccurrenceIds)
    ) {
      continue;
    }

    updates.push(task);
  }

  todoProposals.sort(
    (a, b) =>
      PRIORITY_WEIGHT[a.task.priority] - PRIORITY_WEIGHT[b.task.priority] ||
      b.task.updatedAt.localeCompare(a.task.updatedAt),
  );

  todoAttention.sort(
    (a, b) =>
      (INBOX_STATUS_RANK[a.status] ?? 99) - (INBOX_STATUS_RANK[b.status] ?? 99) ||
      PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority] ||
      b.updatedAt.localeCompare(a.updatedAt),
  );

  updates.sort((a, b) => {
    const aActive = a.status === "in_progress" || a.status === "queued" || a.activeRunCount > 0;
    const bActive = b.status === "in_progress" || b.status === "queued" || b.activeRunCount > 0;
    if (aActive !== bActive) return aActive ? -1 : 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  return {
    todoApprovals,
    todoProposals,
    todoAttention,
    updates,
    totalPendingDecisions: todoApprovals.length + todoProposals.length + todoAttention.length,
  };
}

export function getInboxTaskSummary(task: InboxTask): string {
  const resultSummary =
    typeof task.metadata?.resultSummary === "string" ? task.metadata.resultSummary.trim() : "";
  if (resultSummary) return resultSummary;
  const errorText = typeof task.metadata?.error === "string" ? task.metadata.error.trim() : "";
  if (task.status === "failed" && errorText) return errorText;
  const proposal = readInboxProposal(task);
  if (proposal?.resolvedNote) return proposal.resolvedNote;
  if (task.description.trim()) return task.description.trim();
  if (proposal?.recommendation) return proposal.recommendation;
  return "";
}
