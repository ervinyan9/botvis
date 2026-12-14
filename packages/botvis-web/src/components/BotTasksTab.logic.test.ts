import { describe, expect, it } from "vite-plus/test";
import type { InboxTask, TaskStatus } from "@botvis/contracts";

import {
  filterBotTasks,
  getBotTaskProposalDisplay,
  isBotActiveTask,
  summarizeBotTaskCounts,
} from "./BotTasksTab.logic.ts";

function makeTask(id: string, status: TaskStatus, overrides: Partial<InboxTask> = {}): InboxTask {
  return {
    id,
    parentTaskId: null,
    title: `Task ${id}`,
    description: "",
    scope: "bot",
    primaryProjectId: null,
    sourceConversationId: "conv-1",
    assignedBotId: "bot-1",
    scheduleId: null,
    source: "chat",
    status,
    needsAction: status === "needs_user" || status === "approval",
    priority: "normal",
    archivedAt: null,
    createdAt: "2026-12-14T08:00:00.000Z",
    updatedAt: "2026-12-14T08:00:00.000Z",
    completedAt: status === "done" ? "2026-12-14T08:00:00.000Z" : null,
    metadata: {},
    isRead: true,
    readAt: null,
    linkedProjectIds: [],
    childCount: 0,
    activeRunCount: 0,
    pendingApprovalCount: 0,
    ...overrides,
  };
}

describe("BotTasksTab.logic", () => {
  it("excludes idea inbox findings/proposals from active counts while keeping them in needs_action", () => {
    const finding = makeTask("t-finding", "idea", {
      needsAction: true,
      metadata: {
        inboxProposal: {
          kind: "finding",
          resolution: null,
        },
      },
    });
    const running = makeTask("t-run", "in_progress");
    const done = makeTask("t-done", "done");
    const cancelled = makeTask("t-cancel", "cancelled");

    const tasks = [finding, running, done, cancelled];

    expect(isBotActiveTask(finding)).toBe(false);
    expect(isBotActiveTask(running)).toBe(true);
    expect(summarizeBotTaskCounts(tasks)).toEqual({
      total: 4,
      active: 1,
      needsAction: 1,
    });
    expect(filterBotTasks(tasks, "active").map((t) => t.id)).toEqual(["t-run"]);
    expect(filterBotTasks(tasks, "needs_action").map((t) => t.id)).toEqual(["t-finding"]);
    expect(filterBotTasks(tasks, "done").map((t) => t.id)).toEqual(["t-done", "t-cancel"]);
  });

  it("describes pending and resolved inbox proposals separately from plain tasks", () => {
    const pendingFinding = makeTask("t-f1", "idea", {
      needsAction: true,
      metadata: { inboxProposal: { kind: "finding", resolution: null } },
    });
    const resolvedFinding = makeTask("t-f2", "done", {
      needsAction: false,
      metadata: { inboxProposal: { kind: "finding", resolution: "acknowledged" } },
    });
    const pendingProposal = makeTask("t-p1", "idea", {
      needsAction: true,
      metadata: { inboxProposal: { kind: "proposed_task", resolution: null } },
    });
    const plainTask = makeTask("t-plain", "in_progress");

    expect(getBotTaskProposalDisplay(pendingFinding)).toEqual({
      kind: "finding",
      pending: true,
      resolution: null,
    });
    expect(getBotTaskProposalDisplay(resolvedFinding)).toEqual({
      kind: "finding",
      pending: false,
      resolution: "acknowledged",
    });
    expect(getBotTaskProposalDisplay(pendingProposal)).toEqual({
      kind: "proposed_task",
      pending: true,
      resolution: null,
    });
    expect(getBotTaskProposalDisplay(plainTask)).toBeNull();
  });
});
