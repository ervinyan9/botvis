import type { Task } from "@botvis/contracts";
import { ProviderInstanceId, ThreadId, TurnItemId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  buildCreatedThreadLinkedTasks,
  expandParallelDispatchedTasks,
} from "./BotvisDispatchedSessionsCard.logic.ts";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "Audit auth guards",
    description: "Check OAuth guards in server",
    scope: "project",
    primaryProjectId: "proj-1",
    parentTaskId: null,
    sourceConversationId: "conv-1",
    scheduleId: null,
    assignedBotId: "bot-1",
    source: "chat",
    status: "in_progress",
    needsAction: false,
    priority: "normal",
    createdAt: "2026-12-23T12:00:00.000Z",
    updatedAt: "2026-12-23T12:00:05.000Z",
    completedAt: null,
    metadata: { threadId: "botvis:task:task-1" },
    ...overrides,
  };
}

describe("BotvisDispatchedSessionsCard.logic", () => {
  const botsById = new Map([["bot-1", { id: "bot-1", name: "CodeReviewer" }]]);
  const projectsById = new Map([
    ["proj-1", { id: "proj-1", name: "botvis" }],
    ["proj-2", { id: "proj-2", name: "imgto-web" }],
  ]);

  it("returns null for a single non-portfolio task and expands 2+ child tasks with root goal", () => {
    const single = makeTask();
    expect(
      expandParallelDispatchedTasks({
        linkedTasks: [
          { task: single, childTasks: [], targetKind: "project", targetLabel: "botvis" },
        ],
        botsById,
        projectsById,
      }),
    ).toBeNull();

    const root = makeTask({ id: "root", title: "Release audit", primaryProjectId: null });
    const c1 = makeTask({
      id: "c1",
      parentTaskId: "root",
      title: "Release audit - botvis",
      primaryProjectId: "proj-1",
    });
    const c2 = makeTask({
      id: "c2",
      parentTaskId: "root",
      title: "Release audit - imgto-web",
      primaryProjectId: "proj-2",
    });
    const expanded = expandParallelDispatchedTasks({
      linkedTasks: [
        { task: root, childTasks: [c1, c2], targetKind: "project", targetLabel: "botvis" },
      ],
      botsById,
      projectsById,
    });
    expect(expanded?.goalLabel).toBe("Release audit");
    expect(expanded?.items.map((item) => [item.task.id, item.targetLabel])).toEqual([
      ["c1", "botvis"],
      ["c2", "imgto-web"],
    ]);
  });

  it("expands 2+ top-level dispatched tasks into a parallel session group", () => {
    const t1 = makeTask({ id: "t1", title: "Check SEO" });
    const t2 = makeTask({ id: "t2", title: "Review PR", primaryProjectId: "proj-2" });
    const expanded = expandParallelDispatchedTasks({
      linkedTasks: [
        { task: t1, childTasks: [], targetKind: "bot", targetLabel: "CodeReviewer" },
        { task: t2, childTasks: [], targetKind: "project", targetLabel: "imgto-web" },
      ],
      botsById,
      projectsById,
    });
    expect(expanded?.goalLabel).toBeNull();
    expect(expanded?.items).toHaveLength(2);
  });

  it("projects thread_created items into linked tasks synced with orchestrator shells", () => {
    const linked = buildCreatedThreadLinkedTasks({
      sourceThreadId: "parent-1",
      turnItems: [
        {
          id: TurnItemId.make("ti-1"),
          threadId: ThreadId.make("parent-1"),
          runId: null,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "completed",
          title: "Backend API audit",
          startedAt: null,
          completedAt: null,
          updatedAt: null as never,
          type: "thread_created",
          targetThreadId: ThreadId.make("child-a"),
          targetRunId: null,
          targetProviderInstanceId: ProviderInstanceId.make("claude-default"),
          targetModel: "claude-sonnet-4-6",
        },
        {
          id: TurnItemId.make("ti-2"),
          threadId: ThreadId.make("parent-1"),
          runId: null,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 2,
          status: "completed",
          title: "Already tracked task",
          startedAt: null,
          completedAt: null,
          updatedAt: null as never,
          type: "thread_created",
          targetThreadId: ThreadId.make("child-existing"),
          targetRunId: null,
          targetProviderInstanceId: ProviderInstanceId.make("claude-default"),
          targetModel: "claude-sonnet-4-6",
        },
      ],
      shellsByThreadId: new Map([
        [
          "child-a",
          {
            id: ThreadId.make("child-a"),
            title: "Backend API audit",
            runtime: { status: "running" } as never,
            createdAt: "2026-12-23T12:00:00.000Z",
            updatedAt: "2026-12-23T12:00:03.000Z",
          },
        ],
      ]),
      existingThreadIds: new Set(["child-existing"]),
      defaultTitle: "Parallel session",
    });

    expect(linked).toHaveLength(1);
    expect(linked[0]).toMatchObject({
      id: "session:child-a",
      title: "Backend API audit",
      status: "in_progress",
      activeRunCount: 1,
      metadata: {
        sourceThreadId: "parent-1",
        threadId: "child-a",
      },
    });
  });
});
