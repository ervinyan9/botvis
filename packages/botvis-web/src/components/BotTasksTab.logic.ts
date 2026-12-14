import type { InboxProposalKind, InboxProposalResolution, InboxTask } from "@botvis/contracts";

import { isPendingInboxProposal, readInboxProposal } from "../contracts.ts";

export type BotTaskFilter = "all" | "active" | "needs_action" | "done";

export interface BotTaskCounts {
  readonly total: number;
  readonly active: number;
  readonly needsAction: number;
}

export interface BotTaskProposalDisplay {
  readonly kind: InboxProposalKind;
  readonly pending: boolean;
  readonly resolution: InboxProposalResolution | null;
}

export function isBotActiveTask(task: Pick<InboxTask, "status">): boolean {
  return task.status !== "done" && task.status !== "cancelled" && task.status !== "idea";
}

export function filterBotTasks(
  tasks: ReadonlyArray<InboxTask>,
  filter: BotTaskFilter,
): InboxTask[] {
  switch (filter) {
    case "active":
      return tasks.filter(isBotActiveTask);
    case "needs_action":
      return tasks.filter((task) => task.needsAction);
    case "done":
      return tasks.filter((task) => task.status === "done" || task.status === "cancelled");
    default:
      return [...tasks];
  }
}

export function summarizeBotTaskCounts(tasks: ReadonlyArray<InboxTask>): BotTaskCounts {
  let active = 0;
  let needsAction = 0;
  for (const task of tasks) {
    if (isBotActiveTask(task)) active += 1;
    if (task.needsAction) needsAction += 1;
  }
  return {
    total: tasks.length,
    active,
    needsAction,
  };
}

export function getBotTaskProposalDisplay(
  task: Pick<InboxTask, "status" | "needsAction" | "metadata" | "archivedAt">,
): BotTaskProposalDisplay | null {
  const proposal = readInboxProposal(task);
  if (!proposal) return null;
  return {
    kind: proposal.kind,
    pending: isPendingInboxProposal(task),
    resolution: proposal.resolution ?? null,
  };
}
