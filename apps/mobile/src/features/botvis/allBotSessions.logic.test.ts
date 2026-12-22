import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  MOBILE_ALL_SESSIONS_READ_LIMIT,
  buildMobileAllBotSessionsModel,
  resolveMobileAllSessionsPinnedStatus,
} from "./allBotSessions.logic";
import type { MobileScheduleRunItem } from "./schedules.logic";
import type { BotRosterItem, Conversation } from "./types";

function makeBot(id: string, name: string, overrides: Partial<BotRosterItem> = {}): BotRosterItem {
  return {
    id,
    name,
    role: "domain",
    description: `${name} desc`,
    instructions: "",
    avatar: null,
    enabled: true,
    unread: 0,
    needsAction: 0,
    approvals: 0,
    running: 0,
    waiting: 0,
    lastRunStatus: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeConversation(
  id: string,
  botId: string,
  title: string,
  overrides: Partial<Conversation> = {},
): Conversation {
  return {
    id,
    botId,
    title,
    scope: "bot",
    projectId: null,
    createdAt: "2026-12-17T08:00:00.000Z",
    updatedAt: "2026-12-17T09:00:00.000Z",
    ...overrides,
  };
}

function makeThread(
  convId: string,
  overrides: Partial<EnvironmentThreadShell> & {
    readonly latestMessageText?: string | null;
    readonly latestMessageRole?: "assistant" | "user" | "system";
  } = {},
): EnvironmentThreadShell {
  const { latestMessageText, latestMessageRole, ...rest } = overrides;
  return {
    environmentId: "env-1" as EnvironmentId,
    id: `botvis:conv:${convId}` as ThreadId,
    projectId: "proj-1" as ProjectId,
    title: convId,
    providerInstanceId: "inst-1" as EnvironmentThreadShell["providerInstanceId"],
    modelSelection: {
      instanceId: "inst-1" as EnvironmentThreadShell["providerInstanceId"],
      model: "gpt-5",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    lineage: {
      parentThreadId: null,
      rootThreadId: `botvis:conv:${convId}` as ThreadId,
      relationshipToParent: null,
      sideChat: false,
    },
    forkedFrom: null,
    linkOrigin: null,
    delegatedFrom: null,
    activeProviderThreadId: null,
    latestRun: null,
    runtime: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    goal: null,
    itemCount: 2,
    visibleItemCount: 2,
    createdAt: "2026-12-17T08:00:00.000Z",
    updatedAt: "2026-12-17T09:00:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    pullRequests: [],
    lastVisitedAt: "2026-12-17T09:05:00.000Z",
    deletedAt: null,
    source: {
      latestVisibleMessage:
        latestMessageText === undefined || latestMessageText === null
          ? null
          : {
              id: "msg-1",
              role: latestMessageRole ?? "assistant",
              text: latestMessageText,
              updatedAt: "2026-12-17T09:00:00.000Z",
            },
    } as unknown as EnvironmentThreadShell["source"],
    ...rest,
  };
}

const BASE_RUNTIME: NonNullable<EnvironmentThreadShell["runtime"]> = {
  status: "running",
  activeRunId: "run-1" as NonNullable<EnvironmentThreadShell["runtime"]>["activeRunId"],
  activityStartedAt: "2026-12-17T10:00:00.000Z",
  providerInstanceId: "inst-1" as EnvironmentThreadShell["providerInstanceId"],
  providerName: "Codex",
  lastError: null,
  lastErrorClass: null,
  updatedAt: "2026-12-17T10:30:00.000Z",
};

describe("buildMobileAllBotSessionsModel", () => {
  const NOW_MS = Date.parse("2026-12-17T12:00:00.000Z");

  it("orders unread first, processing second, and recent read capped at 7", () => {
    const botA = makeBot("bot-a", "Alpha");
    const botB = makeBot("bot-b", "Beta");

    const conversations: Conversation[] = [
      makeConversation("conv-unread", "bot-a", "Unread task", {
        createdAt: "2026-12-17T07:00:00.000Z",
        updatedAt: "2026-12-17T11:00:00.000Z",
      }),
      makeConversation("conv-running", "bot-b", "Running task", {
        createdAt: "2026-12-17T08:00:00.000Z",
        updatedAt: "2026-12-17T11:20:00.000Z",
      }),
    ];
    const threads: EnvironmentThreadShell[] = [
      makeThread("conv-unread", {
        updatedAt: "2026-12-17T11:00:00.000Z",
        lastVisitedAt: "2026-12-17T09:00:00.000Z",
        latestRun: {
          runId: "r-1" as NonNullable<EnvironmentThreadShell["latestRun"]>["runId"],
          status: "completed",
          completedAt: "2026-12-17T11:00:00.000Z",
        } as NonNullable<EnvironmentThreadShell["latestRun"]>,
        latestMessageText: "Finished syncing metrics",
      }),
      makeThread("conv-running", {
        updatedAt: "2026-12-17T11:20:00.000Z",
        runtime: { ...BASE_RUNTIME, status: "running", updatedAt: "2026-12-17T11:20:00.000Z" },
      }),
    ];

    for (let i = 1; i <= 9; i += 1) {
      const hour = String(i).padStart(2, "0");
      conversations.push(
        makeConversation(`conv-read-${i}`, "bot-a", `Read ${i}`, {
          createdAt: `2026-12-17T${hour}:00:00.000Z`,
          updatedAt: `2026-12-17T${hour}:10:00.000Z`,
        }),
      );
      threads.push(
        makeThread(`conv-read-${i}`, {
          updatedAt: `2026-12-17T${hour}:10:00.000Z`,
          lastVisitedAt: `2026-12-17T${hour}:20:00.000Z`,
          latestMessageText: `Reply ${i}`,
        }),
      );
    }

    const model = buildMobileAllBotSessionsModel({
      bots: [botA, botB],
      conversations,
      threads,
      environmentId: "env-1" as EnvironmentId,
      livePreviewByThreadKey: {
        "env-1:botvis:conv:conv-running": "Checking build logs...",
      },
      nowMs: NOW_MS,
    });

    expect(model.unreadItems.map((item) => item.conversationId)).toEqual(["conv-unread"]);
    expect(model.processingItems.map((item) => item.conversationId)).toEqual(["conv-running"]);
    expect(model.processingItems[0]?.latestReplyText).toBe("Checking build logs...");
    expect(model.readItems).toHaveLength(MOBILE_ALL_SESSIONS_READ_LIMIT);
    expect(model.hiddenReadCount).toBe(2);
    expect(model.items[0]?.conversationId).toBe("conv-unread");
    expect(model.items[1]?.conversationId).toBe("conv-running");
  });

  it("supports search query and unreadOnly filtering", () => {
    const botA = makeBot("bot-a", "Release Bot");
    const botB = makeBot("bot-b", "SEO Bot");
    const conversations = [
      makeConversation("conv-1", "bot-a", "Deploy iOS"),
      makeConversation("conv-2", "bot-b", "Keyword audit"),
    ];
    const threads = [
      makeThread("conv-1", {
        lastVisitedAt: "2026-12-17T08:00:00.000Z",
        latestRun: {
          runId: "r-1" as NonNullable<EnvironmentThreadShell["latestRun"]>["runId"],
          status: "completed",
          completedAt: "2026-12-17T10:00:00.000Z",
        } as NonNullable<EnvironmentThreadShell["latestRun"]>,
        latestMessageText: "App Store build uploaded",
      }),
      makeThread("conv-2", {
        lastVisitedAt: "2026-12-17T11:00:00.000Z",
        latestMessageText: "Report ready",
      }),
    ];

    const bySearch = buildMobileAllBotSessionsModel({
      bots: [botA, botB],
      conversations,
      threads,
      searchQuery: "app store",
      nowMs: NOW_MS,
    });
    expect(bySearch.items.map((item) => item.conversationId)).toEqual(["conv-1"]);

    const unreadOnly = buildMobileAllBotSessionsModel({
      bots: [botA, botB],
      conversations,
      threads,
      unreadOnly: true,
      nowMs: NOW_MS,
    });
    expect(unreadOnly.items.map((item) => item.conversationId)).toEqual(["conv-1"]);
  });

  it("unifies Bot conversations, Project threads, and Scheduled runs with pinned tile status", () => {
    const bot = makeBot("bot-a", "Ops Bot");
    const project = {
      id: "proj-api" as ProjectId,
      environmentId: "env-1" as EnvironmentId,
      title: "api-server",
      workspaceRoot: "/workspace/api",
      archivedAt: null,
    } as unknown as EnvironmentProject;
    const projectThread: EnvironmentThreadShell = {
      ...makeThread("conv-unused"),
      id: "thread-api-1" as ThreadId,
      projectId: "proj-api" as ProjectId,
      title: "Optimize worker queue",
      createdAt: "2026-12-17T10:00:00.000Z",
      updatedAt: "2026-12-17T11:40:00.000Z",
      lastVisitedAt: "2026-12-17T10:30:00.000Z",
      latestRun: {
        runId: "r-api" as NonNullable<EnvironmentThreadShell["latestRun"]>["runId"],
        status: "completed",
        completedAt: "2026-12-17T11:40:00.000Z",
      } as NonNullable<EnvironmentThreadShell["latestRun"]>,
      source: {
        latestVisibleMessage: {
          id: "m-api",
          role: "assistant",
          text: "Reduced p99 queue latency by 45%.",
          updatedAt: "2026-12-17T11:40:00.000Z",
        },
      } as unknown as EnvironmentThreadShell["source"],
    };
    const scheduleRun: MobileScheduleRunItem = {
      needsApproval: false,
      needsInput: false,
      threadLastVisitedAt: null,
      key: "sched-run-1",
      kind: "bot",
      occurrenceId: "occ-1",
      environmentId: "env-1" as EnvironmentId,
      scheduleId: "sched-1",
      scheduleKey: "bot:sched-1",
      scheduleTitle: "Health Monitor",
      ownerName: "Ops Bot",
      botId: "bot-a",
      botAvatar: null,
      status: "running",
      scheduledAt: "2026-12-17T11:55:00.000Z",
      startedAt: "2026-12-17T11:55:00.000Z",
      completedAt: null,
      error: null,
      summary: "Checking cluster health...",
      rootTaskId: null,
      conversationId: null,
      threadId: null,
    };

    const model = buildMobileAllBotSessionsModel({
      bots: [bot],
      conversations: [],
      threads: [projectThread],
      projects: [project],
      scheduleRuns: [scheduleRun],
      environmentId: "env-1" as EnvironmentId,
      nowMs: NOW_MS,
    });

    expect(model.items.map((item) => item.id)).toEqual([
      "project:env-1:thread-api-1",
      "schedule:sched-run-1",
    ]);
    expect(model.unreadItems).toHaveLength(1);
    expect(model.processingItems).toHaveLength(1);

    const pinnedStatus = resolveMobileAllSessionsPinnedStatus(model);
    expect(pinnedStatus.kind).toBe("unread");
    expect(pinnedStatus.count).toBe(1);
  });

  it("hides prior-day silent schedule conversations even when scheduleRuns only includes today and collapses conv_sched_ duplicates", () => {
    const bot = makeBot("bot-ops", "服务器监控", {
      lastReadAt: "2026-12-16T00:00:00.000Z",
      hasUnreadCompletion: false,
    });
    const yesterdaySilentConv = makeConversation(
      "conv_sched_task-yesterday",
      "bot-ops",
      "7台服务器巡检 · 12-16 22:05",
      {
        silent: true,
        updatedAt: "2026-12-16T14:07:00.000Z",
        createdAt: "2026-12-16T14:05:00.000Z",
      },
    );
    const todaySilentRunningConv = makeConversation(
      "conv_sched_task-today-run",
      "bot-ops",
      "7台服务器巡检 · 12-17 11:05",
      {
        silent: true,
        updatedAt: "2026-12-17T11:05:10.000Z",
        createdAt: "2026-12-17T11:05:00.000Z",
      },
    );
    const oldNormalSchedConv = makeConversation("conv_sched_task-normal-1", "bot-ops", "日报汇总", {
      updatedAt: "2026-12-16T10:00:00.000Z",
      createdAt: "2026-12-16T09:55:00.000Z",
    });
    const latestNormalSchedConv = makeConversation(
      "conv_sched_task-normal-2",
      "bot-ops",
      "日报汇总",
      {
        updatedAt: "2026-12-17T10:00:00.000Z",
        createdAt: "2026-12-17T09:55:00.000Z",
      },
    );
    const yesterdaySilentThread = makeThread(yesterdaySilentConv.id, {
      updatedAt: "2026-12-16T14:07:00.000Z",
      lastVisitedAt: "2026-12-16T00:00:00.000Z",
      latestRun: {
        runId: "r-silent-prev" as NonNullable<EnvironmentThreadShell["latestRun"]>["runId"],
        status: "completed",
        completedAt: "2026-12-16T14:07:00.000Z",
      } as NonNullable<EnvironmentThreadShell["latestRun"]>,
    });
    const todaySilentRunningThread = makeThread(todaySilentRunningConv.id, {
      updatedAt: "2026-12-17T11:05:10.000Z",
      runtime: { status: "running" } as EnvironmentThreadShell["runtime"],
    });
    const oldNormalThread = makeThread(oldNormalSchedConv.id, {
      updatedAt: "2026-12-16T10:00:00.000Z",
      lastVisitedAt: "2026-12-16T00:00:00.000Z",
      latestRun: {
        runId: "r-norm-1" as NonNullable<EnvironmentThreadShell["latestRun"]>["runId"],
        status: "completed",
        completedAt: "2026-12-16T10:00:00.000Z",
      } as NonNullable<EnvironmentThreadShell["latestRun"]>,
    });
    const latestNormalThread = makeThread(latestNormalSchedConv.id, {
      updatedAt: "2026-12-17T10:00:00.000Z",
      lastVisitedAt: "2026-12-16T00:00:00.000Z",
      latestRun: {
        runId: "r-norm-2" as NonNullable<EnvironmentThreadShell["latestRun"]>["runId"],
        status: "completed",
        completedAt: "2026-12-17T10:00:00.000Z",
      } as NonNullable<EnvironmentThreadShell["latestRun"]>,
    });

    const model = buildMobileAllBotSessionsModel({
      bots: [bot],
      conversations: [
        yesterdaySilentConv,
        todaySilentRunningConv,
        oldNormalSchedConv,
        latestNormalSchedConv,
      ],
      threads: [
        yesterdaySilentThread,
        todaySilentRunningThread,
        oldNormalThread,
        latestNormalThread,
      ],
      scheduleRuns: [],
      environmentId: "env-1" as EnvironmentId,
      nowMs: NOW_MS,
    });

    expect(model.items.map((item) => item.conversationId)).toEqual(["conv_sched_task-normal-2"]);
    expect(model.unreadItems).toHaveLength(1);
    expect(model.processingItems).toHaveLength(0);
    expect(model.items[0]?.isScheduled).toBe(true);
  });
});
