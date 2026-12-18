import type { ApprovalRequest, InboxTask } from "@botvis/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  countPendingInboxDecisions,
  getInboxTaskSummary,
  partitionDecisionInbox,
} from "./botvisInbox.logic.ts";

function makeTask(overrides: Partial<InboxTask> = {}): InboxTask {
  return {
    id: overrides.id ?? "task-1",
    title: overrides.title ?? "Sample task",
    description: overrides.description ?? "",
    scope: overrides.scope ?? "global",
    primaryProjectId: overrides.primaryProjectId ?? null,
    parentTaskId: overrides.parentTaskId ?? null,
    sourceConversationId: overrides.sourceConversationId ?? null,
    scheduleId: overrides.scheduleId ?? null,
    occurrenceId: overrides.occurrenceId ?? null,
    assignedBotId: overrides.assignedBotId ?? null,
    source: overrides.source ?? "chat",
    status: overrides.status ?? "done",
    needsAction: overrides.needsAction ?? false,
    priority: overrides.priority ?? "normal",
    archivedAt: overrides.archivedAt ?? null,
    metadata: overrides.metadata ?? {},
    createdAt: overrides.createdAt ?? "2026-12-13T08:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-12-13T08:00:00.000Z",
    completedAt: overrides.completedAt ?? null,
    isRead: overrides.isRead ?? false,
    readAt: overrides.readAt ?? null,
    linkedProjectIds: overrides.linkedProjectIds ?? [],
    childCount: overrides.childCount ?? 0,
    activeRunCount: overrides.activeRunCount ?? 0,
    pendingApprovalCount: overrides.pendingApprovalCount ?? 0,
  };
}

function makeApproval(overrides: Partial<ApprovalRequest> = {}): ApprovalRequest {
  return {
    id: overrides.id ?? "apr-1",
    taskId: overrides.taskId ?? "task-apr",
    runId: overrides.runId ?? null,
    conversationId: overrides.conversationId ?? null,
    projectId: overrides.projectId ?? null,
    worktreeId: overrides.worktreeId ?? null,
    botId: overrides.botId ?? "bot-default",
    provider: overrides.provider ?? null,
    accountId: overrides.accountId ?? null,
    model: overrides.model ?? null,
    actor: overrides.actor ?? "bot",
    action: overrides.action ?? "git_push",
    riskLevel: overrides.riskLevel ?? "high",
    summary: overrides.summary ?? "Push hotfix branch",
    requestPayload: overrides.requestPayload ?? {},
    untrustedSource: overrides.untrustedSource ?? false,
    status: overrides.status ?? "pending",
    decidedBy: overrides.decidedBy ?? null,
    decisionNote: overrides.decisionNote ?? null,
    decidedAt: overrides.decidedAt ?? null,
    createdAt: overrides.createdAt ?? "2026-12-13T09:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-12-13T09:00:00.000Z",
  };
}

describe("botvisInbox.logic", () => {
  it("returns 0 pending decisions when inbox is quiet", () => {
    const tasks = [
      makeTask({ id: "t-done", status: "done", needsAction: false }),
      makeTask({ id: "t-running", status: "in_progress", needsAction: false, activeRunCount: 1 }),
      makeTask({
        id: "t-resolved-proposal",
        status: "done",
        needsAction: false,
        metadata: {
          inboxProposal: {
            kind: "finding",
            resolution: "acknowledged",
          },
        },
      }),
    ];
    const approvals = [makeApproval({ id: "apr-done", status: "approved" })];

    expect(countPendingInboxDecisions(tasks, approvals)).toBe(0);
    const partitioned = partitionDecisionInbox(tasks, approvals);
    expect(partitioned.totalPendingDecisions).toBe(0);
    expect(partitioned.todoApprovals).toHaveLength(0);
    expect(partitioned.todoProposals).toHaveLength(0);
    expect(partitioned.todoAttention).toHaveLength(0);
    // Active tasks sort ahead of settled ones in updates.
    expect(partitioned.updates.map((t) => t.id)).toEqual([
      "t-running",
      "t-done",
      "t-resolved-proposal",
    ]);
  });

  it("partitions approvals, proposals/findings, attention tasks, and updates without double-counting", () => {
    const approval = makeApproval({ id: "apr-pending", taskId: "t-approval" });
    const tasks = [
      makeTask({ id: "t-approval", status: "approval", needsAction: true }),
      makeTask({
        id: "t-prop-normal",
        status: "idea",
        needsAction: true,
        priority: "normal",
        updatedAt: "2026-12-13T10:00:00.000Z",
        metadata: {
          inboxProposal: {
            kind: "proposed_task",
            recommendation: "Keep opt-in by default",
            resolution: null,
          },
        },
      }),
      makeTask({
        id: "t-finding-urgent",
        status: "idea",
        needsAction: true,
        priority: "urgent",
        updatedAt: "2026-12-13T09:00:00.000Z",
        metadata: {
          inboxProposal: {
            kind: "finding",
            evidence: ["Demo env is live", "Sales waiting on credentials"],
            resolution: null,
          },
        },
      }),
      makeTask({
        id: "t-needs-user",
        status: "needs_user",
        needsAction: true,
        updatedAt: "2026-12-13T09:30:00.000Z",
      }),
      makeTask({
        id: "t-archived-proposal",
        status: "idea",
        needsAction: true,
        archivedAt: "2026-12-13T09:00:00.000Z",
        metadata: { inboxProposal: { kind: "proposed_task", resolution: null } },
      }),
      makeTask({
        id: "t-update",
        status: "done",
        metadata: { resultSummary: "Docs synced for v1.4" },
      }),
    ];

    // 1 pending approval + 2 unresolved proposals/findings + 1 needs_user = 4 (t-approval deduplicated, archived ignored)
    expect(countPendingInboxDecisions(tasks, [approval])).toBe(4);
    const partitioned = partitionDecisionInbox(tasks, [approval]);
    expect(partitioned.totalPendingDecisions).toBe(4);
    expect(partitioned.todoApprovals.map((a) => a.id)).toEqual(["apr-pending"]);
    // Urgent finding ranks ahead of normal proposal
    expect(partitioned.todoProposals.map((item) => item.task.id)).toEqual([
      "t-finding-urgent",
      "t-prop-normal",
    ]);
    expect(partitioned.todoAttention.map((t) => t.id)).toEqual(["t-needs-user"]);
    expect(partitioned.updates.map((t) => t.id)).toEqual(["t-update"]);
    expect(getInboxTaskSummary(partitioned.updates[0]!)).toBe("Docs synced for v1.4");

    const withSilent = [
      ...tasks,
      makeTask({
        id: "t-silent-schedule",
        status: "done",
        occurrenceId: "occ-silent-1",
      }),
      makeTask({
        id: "t-silent-failed",
        status: "failed",
        occurrenceId: "occ-silent-2",
      }),
    ];
    const filteredPartition = partitionDecisionInbox(withSilent, [approval], {
      silentTaskIds: new Set(["t-silent-schedule", "t-silent-failed"]),
    });
    expect(filteredPartition.updates.map((t) => t.id)).toEqual(["t-update", "t-silent-failed"]);
  });
});
