import { describe, expect, it } from "vite-plus/test";
import type { Conversation, Schedule, ScheduleOccurrence } from "@botvis/contracts";

import type { BotRosterItem } from "../api.ts";
import {
  buildMarkTaskRunsReadBatch,
  buildScheduleChildConversationId,
  buildSidebarTasksModel,
  buildTaskRunContextMenuItems,
  buildUndoClearTaskRunsBatch,
  buildViewedConversationReadPlan,
  collectClearableUnreadTaskRuns,
  computeTaskRunCounts,
  countTaskRunBadgeCounts,
  countUnreadTaskRuns,
  extractRootTaskIdFromScheduleConversationId,
  filterScheduleGroups,
  filterTaskRuns,
  findMatchingOccurrencesForConversation,
  formatRunDuration,
  getTaskRunActivityAt,
  getTaskRunRetentionCutoffMs,
  groupTaskRunsByDate,
  isTaskRunSilenced,
  isTaskRunUnread,
  isTaskRunWithinRetentionWindow,
  resolveTaskRunRowStyle,
  TASKS_SIDEBAR_RETENTION_DAYS,
  type SidebarTaskRunItem,
  type TaskRunLocalReadOverride,
} from "./BotvisTasksSidebarSection.logic.ts";

function makeBot(id: string, name: string): BotRosterItem {
  return {
    id,
    name,
    role: "domain",
    enabled: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  } as BotRosterItem;
}

function makeSchedule(
  overrides: Partial<Schedule> & { id: string; name: string; botId: string },
): Schedule {
  return {
    promptTemplate: "Run daily check",
    cron: "30 8 * * *",
    timezone: "Asia/Shanghai",
    enabled: true,
    targetScope: "bot",
    targetProjectIds: [],
    concurrencyPolicy: "skip",
    misfirePolicy: "run_once",
    maxActiveOccurrences: 1,
    nextRunAt: "2026-12-12T00:30:00.000Z",
    lastRunAt: "2026-12-11T00:30:00.000Z",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-11T00:30:00.000Z",
    ...overrides,
  };
}

function makeOccurrence(
  overrides: Partial<ScheduleOccurrence> & { id: string; scheduleId: string; rootTaskId: string },
): ScheduleOccurrence {
  return {
    botId: "bot-xhs",
    dedupeKey: `dedupe-${overrides.id}`,
    scheduledAt: "2026-12-11T00:30:00.000Z",
    startedAt: "2026-12-11T00:30:02.000Z",
    completedAt: "2026-12-11T00:31:15.000Z",
    status: "completed",
    error: null,
    ...overrides,
  };
}

describe("BotvisTasksSidebarSection.logic", () => {
  it("builds schedule groups and runs linked to bots and child conversations", () => {
    const bots = [makeBot("bot-xhs", "小红书助手"), makeBot("bot-ops", "运维监控")];
    const schedules = [
      makeSchedule({ id: "sched-1", name: "每日选题雷达", botId: "bot-xhs", cron: "30 8 * * *" }),
      makeSchedule({
        id: "sched-2",
        name: "每日发帖生成",
        botId: "bot-xhs",
        cron: "30 9 * * *",
      }),
      makeSchedule({
        id: "sched-3",
        name: "健康巡检",
        botId: "bot-ops",
        enabled: false,
        lastRunAt: null,
        nextRunAt: null,
      }),
    ];
    const occurrences = [
      makeOccurrence({
        id: "occ-1",
        scheduleId: "sched-1",
        rootTaskId: "task-1",
        status: "failed",
        error: "Task failed",
        scheduledAt: "2026-12-11T00:30:00.000Z",
      }),
      makeOccurrence({
        id: "occ-2",
        scheduleId: "sched-2",
        rootTaskId: "task-2",
        status: "failed",
        error: 'No eligible account available for provider "antigravity"',
        scheduledAt: "2026-12-11T01:30:00.000Z",
      }),
      makeOccurrence({
        id: "occ-3",
        scheduleId: "sched-1",
        rootTaskId: "task-3",
        status: "completed",
        scheduledAt: "2026-12-10T00:30:00.000Z",
      }),
    ];
    const conversations: Conversation[] = [
      {
        id: buildScheduleChildConversationId("task-1"),
        title: "每日选题雷达 · 12-11 08:30",
        scope: "bot",
        botId: "bot-xhs",
        createdAt: "2026-12-11T00:30:00.000Z",
        updatedAt: "2026-12-11T00:31:00.000Z",
      } as Conversation,
    ];

    const now = new Date("2026-12-11T03:00:00.000Z");
    const { allRuns, scheduleGroups } = buildSidebarTasksModel({
      schedules,
      occurrences,
      bots,
      conversations,
      threads: [],
      now,
    });

    expect(allRuns.map((r) => r.occurrenceId)).toEqual(["occ-2", "occ-1", "occ-3"]);
    expect(allRuns[1]?.conversationId).toBe("conv_sched_task-1");
    expect(allRuns[1]?.hasSession).toBe(true);
    expect(allRuns[0]?.conversationId).toBeNull();
    expect(allRuns[0]?.botName).toBe("小红书助手");

    // Enabled schedules with recent activity come before paused schedules
    expect(scheduleGroups.map((g) => g.scheduleId)).toEqual(["sched-2", "sched-1", "sched-3"]);
    expect(scheduleGroups[1]?.runs.map((r) => r.occurrenceId)).toEqual(["occ-1", "occ-3"]);
    expect(scheduleGroups[1]?.failedCount).toBe(1);
    expect(scheduleGroups[1]?.completedCount).toBe(1);

    const counts = computeTaskRunCounts(allRuns, now);
    expect(counts).toEqual({
      total: 3,
      needsApproval: 0,
      running: 0,
      failed: 2,
      completed: 1,
      todayTotal: 2,
      todayFailed: 2,
    });

    const dateGroups = groupTaskRunsByDate(allRuns, now);
    expect(dateGroups.map((g) => g.kind)).toEqual(["today", "yesterday"]);
    expect(dateGroups[0]?.failedCount).toBe(2);
    expect(dateGroups[1]?.completedCount).toBe(1);
  });

  it("surfaces waiting-approval state from host thread shells and filters by waiting_approval", () => {
    const now = new Date("2026-12-09T12:00:00.000Z");
    const bots = [makeBot("bot-1", "小红书助手")];
    const schedules = [makeSchedule({ id: "sched-1", name: "巡检任务", botId: "bot-1" })];
    const occurrences = [
      makeOccurrence({
        id: "occ-approval",
        scheduleId: "sched-1",
        botId: "bot-1",
        rootTaskId: "task-approval",
        status: "running",
        scheduledAt: "2026-12-09T11:30:00.000Z",
      }),
    ];
    const conversations: Conversation[] = [
      {
        id: "conv_sched_task-approval",
        title: "巡检任务 · 12-09 11:30",
        scope: "bot",
        botId: "bot-1",
        projectId: null,
        createdAt: "2026-12-09T11:30:00.000Z",
        updatedAt: "2026-12-09T11:30:00.000Z",
      },
    ];
    const { allRuns, scheduleGroups } = buildSidebarTasksModel({
      schedules,
      occurrences,
      bots,
      conversations,
      threads: [
        {
          id: "botvis:conv:conv_sched_task-approval",
          environmentId: "env-1",
          hasPendingApprovals: true,
          runtime: { status: "running", updatedAt: "2026-12-09T11:31:00.000Z" },
        },
      ],
      now,
    });

    expect(allRuns[0]?.needsApproval).toBe(true);
    expect(scheduleGroups[0]?.approvalCount).toBe(1);
    expect(computeTaskRunCounts(allRuns, now)).toMatchObject({
      needsApproval: 1,
      running: 0,
    });
    expect(
      filterTaskRuns(allRuns, {
        statusFilter: "waiting_approval",
        botIdFilter: null,
        searchQuery: "",
      }),
    ).toHaveLength(1);
  });

  it("filters runs and schedule groups by status, bot, and search query", () => {
    const bots = [makeBot("bot-a", "Alpha"), makeBot("bot-b", "Beta")];
    const schedules = [
      makeSchedule({ id: "s-a", name: "Daily Report", botId: "bot-a" }),
      makeSchedule({ id: "s-b", name: "Nightly Backup", botId: "bot-b" }),
    ];
    const occurrences = [
      makeOccurrence({
        id: "o-1",
        scheduleId: "s-a",
        botId: "bot-a",
        rootTaskId: "t-1",
        status: "failed",
        error: "Rate limit exceeded",
      }),
      makeOccurrence({
        id: "o-2",
        scheduleId: "s-b",
        botId: "bot-b",
        rootTaskId: "t-2",
        status: "completed",
      }),
    ];

    const { allRuns, scheduleGroups } = buildSidebarTasksModel({
      schedules,
      occurrences,
      bots,
      conversations: [],
      threads: [],
      now: new Date("2026-12-11T03:00:00.000Z"),
    });

    expect(
      filterTaskRuns(allRuns, {
        statusFilter: "failed",
        botIdFilter: null,
        searchQuery: "",
      }).map((r) => r.occurrenceId),
    ).toEqual(["o-1"]);

    expect(
      filterTaskRuns(allRuns, {
        statusFilter: "all",
        botIdFilter: "bot-b",
        searchQuery: "",
      }).map((r) => r.occurrenceId),
    ).toEqual(["o-2"]);

    expect(
      filterTaskRuns(allRuns, {
        statusFilter: "all",
        botIdFilter: null,
        searchQuery: "rate limit",
      }).map((r) => r.occurrenceId),
    ).toEqual(["o-1"]);

    expect(
      filterScheduleGroups(scheduleGroups, {
        statusFilter: "failed",
        botIdFilter: null,
        searchQuery: "",
      }).map((g) => g.scheduleId),
    ).toEqual(["s-a"]);
  });

  it("formats run duration and parses child conversation IDs", () => {
    expect(formatRunDuration("2026-12-11T00:30:00.000Z", "2026-12-11T00:30:42.000Z")).toBe("42s");
    expect(formatRunDuration("2026-12-11T00:30:00.000Z", "2026-12-11T00:32:15.000Z")).toBe(
      "2m 15s",
    );
    expect(extractRootTaskIdFromScheduleConversationId("conv_sched_task_123")).toBe("task_123");
    expect(extractRootTaskIdFromScheduleConversationId("conv-default")).toBeNull();
  });

  it("tracks read/unread state and builds context menu items for execution records", () => {
    const run = {
      source: "botvis" as const,
      status: "failed" as const,
      occurrenceId: "occ-1",
      rootTaskId: "task-1",
      conversationId: "conv_sched_task-1",
      threadId: "botvis:conv:conv_sched_task-1",
      error: "Provider timeout",
      scheduledAt: "2026-12-11T08:00:00.000Z",
      startedAt: "2026-12-11T08:00:01.000Z",
      completedAt: "2026-12-11T08:01:00.000Z",
      threadLastVisitedAt: null,
    };

    expect(getTaskRunActivityAt(run)).toBe("2026-12-11T08:01:00.000Z");
    expect(isTaskRunUnread(run)).toBe(true);
    expect(
      isTaskRunUnread(run, {
        localOverride: { mode: "read", readAt: "2026-12-11T08:02:00.000Z" },
      }),
    ).toBe(false);
    expect(
      isTaskRunUnread(run, {
        localOverride: { mode: "unread", targetActivityAt: "2026-12-11T08:01:00.000Z" },
        localThreadLastVisitedAt: "2026-12-11T08:05:00.000Z",
      }),
    ).toBe(true);
    expect(
      isTaskRunUnread(run, {
        localOverride: {
          mode: "unread",
          targetActivityAt: "2026-12-11T08:01:00.000Z",
          markedAt: "2026-12-11T08:03:00.000Z",
        },
        localThreadLastVisitedAt: "2026-12-11T08:05:00.000Z",
      }),
    ).toBe(false);
    expect(isTaskRunUnread({ ...run, status: "running" })).toBe(false);

    // When a user reads the scheduled conversation inside Bot View, ThreadVisitWatermark
    // advances thread.lastVisitedAt to thread.updatedAt (T1), whereas ScheduleOccurrence.completedAt
    // is persisted slightly later (T2 > T1). That visited thread must still count as read.
    const { allRuns: visitedRuns } = buildSidebarTasksModel({
      schedules: [
        makeSchedule({
          id: "sched-visit",
          name: "Matrix Warmup",
          botId: "bot-1",
        }),
      ],
      occurrences: [
        makeOccurrence({
          id: "occ-visited",
          scheduleId: "sched-visit",
          botId: "bot-1",
          rootTaskId: "task-visited",
          status: "completed",
          scheduledAt: "2026-12-11T08:00:00.000Z",
          startedAt: "2026-12-11T08:00:01.000Z",
          completedAt: "2026-12-11T08:01:00.850Z",
        }),
        makeOccurrence({
          id: "occ-unvisited",
          scheduleId: "sched-visit",
          botId: "bot-1",
          rootTaskId: "task-unvisited",
          status: "completed",
          scheduledAt: "2026-12-11T08:00:00.000Z",
          startedAt: "2026-12-11T08:00:01.000Z",
          completedAt: "2026-12-11T08:01:00.850Z",
        }),
        makeOccurrence({
          id: "occ-peeked-mid-run",
          scheduleId: "sched-visit",
          botId: "bot-1",
          rootTaskId: "task-peeked",
          status: "completed",
          scheduledAt: "2026-12-11T08:00:00.000Z",
          startedAt: "2026-12-11T08:00:01.000Z",
          completedAt: "2026-12-11T08:01:00.850Z",
        }),
        makeOccurrence({
          id: "occ-retried-before-thread",
          scheduleId: "sched-visit",
          botId: "bot-1",
          rootTaskId: "task-retried",
          status: "failed",
          scheduledAt: "2026-12-11T08:10:00.000Z",
          startedAt: "2026-12-11T08:10:00.000Z",
          completedAt: "2026-12-11T08:10:01.000Z",
          error: "Dispatch failed",
        }),
        makeOccurrence({
          id: "occ-suffixed-thread",
          scheduleId: "sched-visit",
          botId: "bot-1",
          rootTaskId: "task-suffixed",
          status: "completed",
          scheduledAt: "2026-12-11T08:00:00.000Z",
          startedAt: "2026-12-11T08:00:01.000Z",
          completedAt: "2026-12-11T08:01:00.850Z",
        }),
      ],
      bots: [makeBot("bot-1", "Ops Bot")],
      conversations: [
        {
          id: "conv_sched_task-visited",
          title: "Matrix Warmup",
          scope: "bot",
          botId: "bot-1",
          projectId: null,
          createdAt: "2026-12-11T08:00:01.000Z",
          updatedAt: "2026-12-11T08:01:00.100Z",
        },
        {
          id: "conv_sched_task-unvisited",
          title: "Matrix Warmup",
          scope: "bot",
          botId: "bot-1",
          projectId: null,
          createdAt: "2026-12-11T08:00:01.000Z",
          updatedAt: "2026-12-11T08:01:00.100Z",
        },
        {
          id: "conv_sched_task-peeked",
          title: "Matrix Warmup",
          scope: "bot",
          botId: "bot-1",
          projectId: null,
          createdAt: "2026-12-11T08:00:01.000Z",
          updatedAt: "2026-12-11T08:01:00.100Z",
        },
        {
          id: "conv_sched_task-retried",
          title: "Matrix Warmup",
          scope: "bot",
          botId: "bot-1",
          projectId: null,
          createdAt: "2026-12-11T08:00:01.000Z",
          updatedAt: "2026-12-11T08:01:00.100Z",
        },
        {
          id: "conv_sched_task-suffixed",
          title: "Matrix Warmup",
          scope: "bot",
          botId: "bot-1",
          projectId: null,
          createdAt: "2026-12-11T08:00:01.000Z",
          updatedAt: "2026-12-11T08:01:00.100Z",
        },
      ],
      threads: [
        {
          id: "botvis:conv:conv_sched_task-visited",
          environmentId: "env-1",
          updatedAt: "2026-12-11T08:01:00.100Z",
          lastVisitedAt: "2026-12-11T08:01:00.100Z",
          latestRun: { status: "completed", completedAt: "2026-12-11T08:01:00.100Z" },
        },
        {
          id: "botvis:conv:conv_sched_task-unvisited",
          environmentId: "env-1",
          updatedAt: "2026-12-11T08:01:00.100Z",
          lastVisitedAt: "2026-12-11T08:00:00.999Z",
          latestRun: { status: "completed", completedAt: "2026-12-11T08:01:00.100Z" },
        },
        {
          id: "botvis:conv:conv_sched_task-peeked",
          environmentId: "env-1",
          updatedAt: "2026-12-11T08:01:00.100Z",
          lastVisitedAt: "2026-12-11T08:00:30.000Z",
          latestRun: { status: "completed", completedAt: "2026-12-11T08:01:00.100Z" },
        },
        {
          id: "botvis:conv:conv_sched_task-retried",
          environmentId: "env-1",
          updatedAt: "2026-12-11T08:01:00.100Z",
          lastVisitedAt: "2026-12-11T08:01:00.100Z",
          latestRun: { status: "completed", completedAt: "2026-12-11T08:01:00.100Z" },
        },
        {
          id: "botvis:conv:conv_sched_task-suffixed:r2",
          environmentId: "env-1",
          updatedAt: "2026-12-11T08:01:00.100Z",
          lastVisitedAt: "2026-12-11T08:01:00.100Z",
          latestRun: { status: "completed", completedAt: "2026-12-11T08:01:00.100Z" },
        },
      ],
      environmentId: "env-1",
      now: new Date("2026-12-11T10:00:00.000Z"),
    });
    const byKey = new Map(visitedRuns.map((item) => [item.key, item] as const));
    expect(isTaskRunUnread(byKey.get("occ:occ-visited")!)).toBe(false);
    expect(
      isTaskRunUnread(byKey.get("occ:occ-visited")!, {
        localOverride: {
          mode: "unread",
          targetActivityAt: "2026-12-11T08:01:00.850Z",
          markedAt: "2026-12-11T08:02:00.000Z",
        },
      }),
    ).toBe(true);
    expect(isTaskRunUnread(byKey.get("occ:occ-unvisited")!)).toBe(true);
    expect(isTaskRunUnread(byKey.get("occ:occ-peeked-mid-run")!)).toBe(true);
    expect(isTaskRunUnread(byKey.get("occ:occ-retried-before-thread")!)).toBe(true);
    expect(isTaskRunUnread(byKey.get("occ:occ-suffixed-thread")!)).toBe(false);

    // Viewing a scheduled conversation in Bot View builds a read plan covering
    // local read overrides, thread visit watermark, task read receipts, and alerts.
    const planOccurrences: ScheduleOccurrence[] = [
      makeOccurrence({
        id: "occ-done",
        scheduleId: "sched-1",
        botId: "bot-1",
        rootTaskId: "task-done",
        status: "completed",
        scheduledAt: "2026-12-11T08:00:00.000Z",
        startedAt: "2026-12-11T08:00:01.000Z",
        completedAt: "2026-12-11T08:01:00.850Z",
      }),
      makeOccurrence({
        id: "occ-failed-no-task",
        scheduleId: "sched-1",
        botId: "bot-1",
        rootTaskId: "",
        status: "failed",
        scheduledAt: "2026-12-11T08:05:00.000Z",
        startedAt: "2026-12-11T08:05:01.000Z",
        completedAt: "2026-12-11T08:05:10.000Z",
        error: "Boom",
      }),
      makeOccurrence({
        id: "occ-still-running",
        scheduleId: "sched-1",
        botId: "bot-1",
        rootTaskId: "task-running",
        status: "running",
        scheduledAt: "2026-12-11T08:10:00.000Z",
        startedAt: "2026-12-11T08:10:01.000Z",
        completedAt: null,
      }),
    ];

    expect(
      findMatchingOccurrencesForConversation("conv_sched_task-done", planOccurrences).map(
        (occ) => occ.id,
      ),
    ).toEqual(["occ-done"]);
    expect(
      findMatchingOccurrencesForConversation(
        "conv_sched_occ_occ-failed-no-task",
        planOccurrences,
      ).map((occ) => occ.id),
    ).toEqual(["occ-failed-no-task"]);
    expect(findMatchingOccurrencesForConversation("conv-main", planOccurrences)).toEqual([]);

    const nowMs = Date.parse("2026-12-11T08:06:00.000Z");
    expect(
      buildViewedConversationReadPlan({
        conversationId: "conv_sched_task-done",
        threadId: "botvis:conv:conv_sched_task-done",
        threadLastVisitedAt: "2026-12-11T08:01:00.100Z",
        occurrences: planOccurrences,
        localRunReadState: {},
        clearManualUnread: false,
        nowMs,
      }),
    ).toEqual({
      readOverrides: {
        "occ:occ-done": { mode: "read", readAt: "2026-12-11T08:06:00.000Z" },
      },
      visitAtIso: "2026-12-11T08:06:00.000Z",
      rootTaskIds: ["task-done"],
      botvisScheduleAlertKeys: [],
    });

    // Already synced locally and on the thread produces a no-op plan.
    expect(
      buildViewedConversationReadPlan({
        conversationId: "conv_sched_task-done",
        threadId: "botvis:conv:conv_sched_task-done",
        threadLastVisitedAt: "2026-12-11T08:06:00.000Z",
        occurrences: planOccurrences,
        localRunReadState: {
          "occ:occ-done": { mode: "read", readAt: "2026-12-11T08:06:00.000Z" },
        },
        clearManualUnread: true,
        nowMs,
      }),
    ).toEqual({
      readOverrides: {},
      visitAtIso: null,
      rootTaskIds: [],
      botvisScheduleAlertKeys: [],
    });

    // Failed occ_ fallback conversation dismisses its schedule alert too.
    expect(
      buildViewedConversationReadPlan({
        conversationId: "conv_sched_occ_occ-failed-no-task",
        threadId: "botvis:conv:conv_sched_occ_occ-failed-no-task",
        threadLastVisitedAt: null,
        occurrences: planOccurrences,
        localRunReadState: {},
        clearManualUnread: false,
        nowMs,
      }),
    ).toEqual({
      readOverrides: {
        "occ:occ-failed-no-task": { mode: "read", readAt: "2026-12-11T08:06:00.000Z" },
      },
      visitAtIso: "2026-12-11T08:06:00.000Z",
      rootTaskIds: [],
      botvisScheduleAlertKeys: ["botvis:sched-1:occ-failed-no-task"],
    });

    // Running occurrences are never marked read prematurely.
    expect(
      buildViewedConversationReadPlan({
        conversationId: "conv_sched_task-running",
        threadId: "botvis:conv:conv_sched_task-running",
        threadLastVisitedAt: null,
        occurrences: planOccurrences,
        localRunReadState: {},
        clearManualUnread: true,
        nowMs,
      }),
    ).toEqual({
      readOverrides: {},
      visitAtIso: null,
      rootTaskIds: [],
      botvisScheduleAlertKeys: [],
    });

    // Manual "Mark unread" stays sticky on passive focus return, but clears on explicit entry/interaction.
    const manualUnreadState: Record<string, TaskRunLocalReadOverride> = {
      "occ:occ-done": {
        mode: "unread",
        targetActivityAt: "2026-12-11T08:01:00.850Z",
        markedAt: "2026-12-11T08:05:00.000Z",
      },
    };
    expect(
      buildViewedConversationReadPlan({
        conversationId: "conv_sched_task-done",
        threadId: "botvis:conv:conv_sched_task-done",
        threadLastVisitedAt: "2026-12-11T08:01:00.100Z",
        occurrences: planOccurrences,
        localRunReadState: manualUnreadState,
        clearManualUnread: false,
        nowMs,
      }),
    ).toEqual({
      readOverrides: {},
      visitAtIso: null,
      rootTaskIds: [],
      botvisScheduleAlertKeys: [],
    });
    expect(
      buildViewedConversationReadPlan({
        conversationId: "conv_sched_task-done",
        threadId: "botvis:conv:conv_sched_task-done",
        threadLastVisitedAt: "2026-12-11T08:01:00.100Z",
        occurrences: planOccurrences,
        localRunReadState: manualUnreadState,
        clearManualUnread: true,
        nowMs,
      }),
    ).toEqual({
      readOverrides: {
        "occ:occ-done": { mode: "read", readAt: "2026-12-11T08:06:00.000Z" },
      },
      visitAtIso: "2026-12-11T08:06:00.000Z",
      rootTaskIds: ["task-done"],
      botvisScheduleAlertKeys: [],
    });

    // Host-scheduled/webhook Bot conversation with manual unread override also clears on entry/interaction.
    expect(
      buildViewedConversationReadPlan({
        conversationId: "conv_hook_1",
        threadId: "botvis:conv:conv_hook_1",
        threadLastVisitedAt: "2026-12-11T08:01:00.000Z",
        threadUpdatedAt: "2026-12-11T08:01:00.000Z",
        threadIsRunning: false,
        occurrences: planOccurrences,
        localRunReadState: {
          "host-thread:botvis:conv:conv_hook_1": {
            mode: "unread",
            targetActivityAt: "2026-12-11T08:01:00.000Z",
            markedAt: "2026-12-11T08:05:00.000Z",
          },
        },
        clearManualUnread: true,
        nowMs,
      }),
    ).toEqual({
      readOverrides: {
        "host-thread:botvis:conv:conv_hook_1": {
          mode: "read",
          readAt: "2026-12-11T08:06:00.000Z",
        },
      },
      visitAtIso: "2026-12-11T08:06:00.000Z",
      rootTaskIds: [],
      botvisScheduleAlertKeys: [],
    });

    // Row styles match sidebar session list: unread/attention keep vivid indicators & contrast,
    // read settled runs clear the indicator and dim title/status/error text unless active.
    expect(
      resolveTaskRunRowStyle({ status: "completed", isUnread: true, isActive: false }),
    ).toMatchObject({
      indicatorKind: "completed",
      titleColorClassName: "text-foreground",
      titleFontWeightClassName: "font-medium",
      statusColorClassName: "text-success-foreground",
    });
    expect(
      resolveTaskRunRowStyle({ status: "completed", isUnread: false, isActive: false }),
    ).toMatchObject({
      indicatorKind: null,
      titleFontWeightClassName: "font-normal",
      statusColorClassName: "text-sidebar-muted-foreground/75",
    });
    expect(
      resolveTaskRunRowStyle({ status: "completed", isUnread: false, isActive: true }),
    ).toMatchObject({
      indicatorKind: null,
      titleColorClassName: "text-foreground",
      titleFontWeightClassName: "font-medium",
    });
    expect(
      resolveTaskRunRowStyle({ status: "failed", isUnread: true, isActive: false }),
    ).toMatchObject({
      indicatorKind: "failed",
      titleColorClassName: "text-error-foreground",
      statusColorClassName: "text-error-foreground",
      errorColorClassName: "text-error-foreground",
    });
    expect(
      resolveTaskRunRowStyle({ status: "failed", isUnread: false, isActive: false }),
    ).toMatchObject({
      indicatorKind: null,
      titleFontWeightClassName: "font-normal",
      statusColorClassName: "text-sidebar-muted-foreground/75",
      errorColorClassName: "text-sidebar-muted-foreground/75",
    });
    expect(
      resolveTaskRunRowStyle({
        status: "running",
        needsApproval: true,
        isUnread: false,
        isActive: false,
      }),
    ).toMatchObject({
      indicatorKind: "approval",
      titleColorClassName: "text-warning-foreground",
    });
    expect(
      resolveTaskRunRowStyle({ status: "running", isUnread: false, isActive: false }),
    ).toMatchObject({
      indicatorKind: "running",
      titleColorClassName: "text-foreground",
      titlePulse: true,
    });

    expect(
      countUnreadTaskRuns(
        [
          { ...run, key: "occ:1", environmentId: "env-1" },
          { ...run, key: "occ:2", environmentId: "env-1", threadId: "t-2" },
          { ...run, key: "occ:3", environmentId: "env-1", status: "running" },
        ],
        {
          localRunReadState: {
            "occ:1": { mode: "read", readAt: "2026-12-11T08:02:00.000Z" },
          },
          threadLastVisitedAtById: {},
        },
      ),
    ).toBe(1);

    expect(
      countTaskRunBadgeCounts(
        [
          {
            ...run,
            key: "occ:approval",
            environmentId: "env-1",
            status: "running",
            needsApproval: true,
            needsInput: false,
          },
          {
            ...run,
            key: "occ:running",
            environmentId: "env-1",
            status: "running",
            needsApproval: false,
            needsInput: false,
          },
          {
            ...run,
            key: "occ:unread",
            environmentId: "env-1",
            needsApproval: false,
            needsInput: false,
          },
          {
            ...run,
            key: "occ:read",
            environmentId: "env-1",
            needsApproval: false,
            needsInput: false,
          },
        ],
        {
          localRunReadState: {
            "occ:read": { mode: "read", readAt: "2026-12-11T08:02:00.000Z" },
          },
          threadLastVisitedAtById: {},
        },
      ),
    ).toEqual({
      pendingApproval: 1,
      running: 1,
      unread: 1,
    });

    const t = (en: string) => en;
    const unreadItems = buildTaskRunContextMenuItems({ run, isUnread: true, t });
    expect(unreadItems.map((i) => i.id)).toEqual([
      "open-session",
      "mark-completed",
      "mark-read",
      "task-details",
      "view-schedule",
      "copy-session-id",
      "copy",
      "delete-record",
    ]);
    const copySubmenu = unreadItems.find((i) => i.id === "copy");
    expect(copySubmenu?.children?.map((c) => c.id)).toEqual([
      "copy-task-id",
      "copy-record-id",
      "copy-error",
    ]);

    const readItems = buildTaskRunContextMenuItems({ run, isUnread: false, t });
    expect(readItems.map((i) => i.id)).toContain("mark-unread");
    expect(readItems.find((i) => i.id === "delete-record")?.destructive).toBe(true);
    expect(readItems.find((i) => i.id === "delete-record")?.disabled).toBe(false);

    const completedItems = buildTaskRunContextMenuItems({
      run: { ...run, status: "completed", error: null },
      isUnread: false,
      t,
    });
    expect(completedItems.map((i) => i.id)).toContain("mark-failed");
    expect(completedItems.map((i) => i.id)).not.toContain("mark-completed");
  });

  it("collects clearable unread task runs, builds deduplicated clear batches, and supports undo", () => {
    const baseRun: SidebarTaskRunItem = {
      key: "occ:base",
      source: "botvis",
      occurrenceId: "occ-base",
      scheduleId: "sched-1",
      scheduleName: "Daily Check",
      scheduleCron: "0 9 * * *",
      botId: "bot-1",
      botName: "Ops",
      botAvatar: null,
      status: "completed",
      needsApproval: false,
      needsInput: false,
      scheduledAt: "2026-12-11T08:00:00.000Z",
      startedAt: "2026-12-11T08:00:01.000Z",
      completedAt: "2026-12-11T08:01:00.000Z",
      error: null,
      summary: null,
      rootTaskId: null,
      conversationId: null,
      threadId: null,
      threadLastVisitedAt: null,
      environmentId: "env-1",
      hasSession: false,
    };

    const runs: SidebarTaskRunItem[] = [
      {
        ...baseRun,
        key: "occ:approval",
        occurrenceId: "occ-approval",
        status: "running",
        needsApproval: true,
      },
      {
        ...baseRun,
        key: "occ:input",
        occurrenceId: "occ-input",
        status: "completed",
        needsInput: true,
      },
      {
        ...baseRun,
        key: "occ:running",
        occurrenceId: "occ-running",
        status: "running",
      },
      {
        ...baseRun,
        key: "occ:failed",
        occurrenceId: "occ-failed",
        status: "failed",
        rootTaskId: "task-shared",
        threadId: "thread-shared",
        completedAt: "2026-12-11T08:02:00.000Z",
      },
      {
        ...baseRun,
        key: "occ:completed-shared",
        occurrenceId: "occ-completed-shared",
        status: "completed",
        rootTaskId: "task-shared",
        threadId: "thread-shared",
        completedAt: "2026-12-11T08:05:00.000Z",
      },
      {
        ...baseRun,
        key: "occ:no-thread",
        occurrenceId: "occ-no-thread",
        status: "completed",
        rootTaskId: "task-2",
        threadId: null,
        completedAt: "2026-12-11T08:03:00.000Z",
      },
      {
        ...baseRun,
        key: "occ:already-read",
        occurrenceId: "occ-already-read",
        status: "completed",
        completedAt: "2026-12-11T08:01:00.000Z",
      },
    ];

    const initialReadState: Record<string, TaskRunLocalReadOverride> = {
      "occ:already-read": { mode: "read", readAt: "2026-12-11T08:02:00.000Z" },
    };

    const clearable = collectClearableUnreadTaskRuns(runs, {
      localRunReadState: initialReadState,
      threadLastVisitedAtById: {},
    });
    expect(clearable.map((r) => r.key)).toEqual([
      "occ:failed",
      "occ:completed-shared",
      "occ:no-thread",
    ]);

    const clearNowMs = Date.parse("2026-12-11T08:04:00.000Z");
    const batch = buildMarkTaskRunsReadBatch(clearable, clearNowMs);

    // Keeps max(nowMs, activityMs) per run and deduplicates threadVisits/rootTaskIds/alerts
    expect(batch.readOverrides["occ:failed"]).toEqual({
      mode: "read",
      readAt: "2026-12-11T08:04:00.000Z",
    });
    expect(batch.readOverrides["occ:completed-shared"]).toEqual({
      mode: "read",
      readAt: "2026-12-11T08:05:00.000Z",
    });
    expect(batch.threadVisits).toEqual([
      {
        environmentId: "env-1",
        threadId: "thread-shared",
        visitedAt: "2026-12-11T08:05:00.000Z",
      },
    ]);
    expect(batch.rootTaskIds).toEqual(["task-shared", "task-2"]);
    expect(batch.botvisScheduleAlertKeys).toEqual(["botvis:sched-1:occ-failed"]);

    const clearedReadState: Record<string, TaskRunLocalReadOverride> = {
      ...initialReadState,
      ...batch.readOverrides,
    };
    const clearedThreadVisits: Record<string, string> = {
      "env-1:thread-shared": "2026-12-11T08:05:00.000Z",
    };

    // Unread drops to 0 while pendingApproval and running stay intact
    expect(
      countTaskRunBadgeCounts(runs, {
        localRunReadState: clearedReadState,
        threadLastVisitedAtById: clearedThreadVisits,
      }),
    ).toEqual({
      pendingApproval: 2,
      running: 1,
      unread: 0,
    });

    // Undo restores all cleared runs to unread even though threadLastVisitedAtById was updated
    const previousOverrides: Record<string, TaskRunLocalReadOverride | undefined> = {};
    for (const run of clearable) {
      previousOverrides[run.key] = initialReadState[run.key];
    }
    const undoBatch = buildUndoClearTaskRunsBatch(
      clearable,
      previousOverrides,
      Date.parse("2026-12-11T08:04:30.000Z"),
    );

    const restoredReadState: Record<string, TaskRunLocalReadOverride> = { ...clearedReadState };
    for (const [key, value] of Object.entries(undoBatch.restoredOverrides)) {
      if (value === undefined) delete restoredReadState[key];
      else restoredReadState[key] = value;
    }

    expect(
      countTaskRunBadgeCounts(runs, {
        localRunReadState: restoredReadState,
        threadLastVisitedAtById: clearedThreadVisits,
      }),
    ).toEqual({
      pendingApproval: 2,
      running: 1,
      unread: 3,
    });
    expect(undoBatch.threadUnreads).toEqual([
      {
        environmentId: "env-1",
        threadId: "thread-shared",
        activityAt: "2026-12-11T08:05:00.000Z",
      },
    ]);
  });

  it("retains only the last 7 days of settled task records while keeping active runs and schedule groups", () => {
    const now = new Date(2026, 11, 13, 15, 0, 0); // 2026-12-13 15:00 local
    const cutoffMs = getTaskRunRetentionCutoffMs(now, TASKS_SIDEBAR_RETENTION_DAYS);
    const dayStart = (dayOffset: number, hours = 10) =>
      new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + dayOffset,
        hours,
        0,
        0,
      ).toISOString();

    expect(cutoffMs).toBe(new Date(2026, 11, 7, 0, 0, 0).getTime());

    const bots = [makeBot("bot-1", "Ops Bot")];
    const schedules = [
      makeSchedule({ id: "sched-recent", name: "Recent Schedule", botId: "bot-1" }),
      makeSchedule({ id: "sched-old-only", name: "Old Only Schedule", botId: "bot-1" }),
    ];
    const occurrences = [
      makeOccurrence({
        id: "occ-today",
        scheduleId: "sched-recent",
        botId: "bot-1",
        rootTaskId: "t-today",
        status: "completed",
        scheduledAt: dayStart(0),
        startedAt: dayStart(0),
        completedAt: dayStart(0),
      }),
      makeOccurrence({
        id: "occ-6-days-ago",
        scheduleId: "sched-recent",
        botId: "bot-1",
        rootTaskId: "t-6d",
        status: "completed",
        scheduledAt: new Date(cutoffMs).toISOString(),
        startedAt: new Date(cutoffMs).toISOString(),
        completedAt: new Date(cutoffMs).toISOString(),
      }),
      makeOccurrence({
        id: "occ-expired-7-days-ago",
        scheduleId: "sched-old-only",
        botId: "bot-1",
        rootTaskId: "t-7d",
        status: "failed",
        scheduledAt: new Date(cutoffMs - 1000).toISOString(),
        startedAt: new Date(cutoffMs - 1000).toISOString(),
        completedAt: new Date(cutoffMs - 1000).toISOString(),
      }),
      makeOccurrence({
        id: "occ-old-still-running",
        scheduleId: "sched-old-only",
        botId: "bot-1",
        rootTaskId: "t-old-running",
        status: "running",
        scheduledAt: dayStart(-10),
        startedAt: dayStart(-10),
        completedAt: null,
      }),
      makeOccurrence({
        id: "occ-straddling-cutoff",
        scheduleId: "sched-recent",
        botId: "bot-1",
        rootTaskId: "t-straddle",
        status: "completed",
        scheduledAt: new Date(cutoffMs - 5 * 60_000).toISOString(),
        startedAt: new Date(cutoffMs - 5 * 60_000).toISOString(),
        completedAt: new Date(cutoffMs + 60_000).toISOString(),
      }),
    ];

    const { allRuns, scheduleGroups } = buildSidebarTasksModel({
      schedules,
      occurrences,
      bots,
      conversations: [],
      threads: [
        {
          id: "host-thread-old",
          environmentId: "env-1",
          scheduledTaskId: "host-sched-1",
          createdAt: dayStart(-9),
          latestRun: { status: "completed", completedAt: dayStart(-9) },
        },
        {
          id: "host-thread-recent",
          environmentId: "env-1",
          scheduledTaskId: "host-sched-1",
          createdAt: dayStart(-2),
          latestRun: { status: "completed", completedAt: dayStart(-2) },
        },
      ],
      hostTasks: [
        {
          id: "host-sched-1",
          title: "Host Recent",
          prompt: "Check recent status",
          enabled: true,
          schedule: { type: "fixed_time", timeOfDay: "09:00" },
          projectId: "proj-1",
          threadId: "host-thread-recent",
          createdAt: dayStart(-10),
          updatedAt: dayStart(-2),
          nextRunAt: null,
          lastRunAt: dayStart(-2),
          lastRunStatus: "succeeded",
          lastRunError: null,
          runCount: 2,
        },
        {
          id: "host-sched-old-fallback",
          title: "Host Old Fallback",
          prompt: "Check old fallback",
          enabled: true,
          schedule: { type: "fixed_time", timeOfDay: "09:00" },
          projectId: "proj-1",
          threadId: null,
          createdAt: dayStart(-15),
          updatedAt: dayStart(-12),
          nextRunAt: null,
          lastRunAt: dayStart(-12),
          lastRunStatus: "failed",
          lastRunError: "Old error",
          runCount: 1,
        },
      ],
      environmentId: "env-1",
      now,
    });

    expect(allRuns.map((r) => r.key)).toEqual([
      "occ:occ-today",
      "host-thread:host-thread-recent",
      "occ:occ-6-days-ago",
      "occ:occ-straddling-cutoff",
      "occ:occ-old-still-running",
    ]);

    // Schedule groups remain listed even when their settled runs expired beyond 7 days
    const oldFallbackGroup = scheduleGroups.find((g) => g.scheduleId === "host-sched-old-fallback");
    expect(oldFallbackGroup).toBeDefined();
    expect(oldFallbackGroup?.runs).toEqual([]);

    const oldOnlyGroup = scheduleGroups.find((g) => g.scheduleId === "sched-old-only");
    expect(oldOnlyGroup?.runs.map((r) => r.key)).toEqual(["occ:occ-old-still-running"]);

    expect(
      isTaskRunWithinRetentionWindow(
        {
          status: "completed",
          needsApproval: false,
          needsInput: false,
          scheduledAt: new Date(cutoffMs - 1).toISOString(),
          startedAt: null,
          completedAt: null,
        },
        now,
      ),
    ).toBe(false);
    expect(
      isTaskRunWithinRetentionWindow(
        {
          status: "completed",
          needsApproval: true,
          needsInput: false,
          scheduledAt: dayStart(-30),
          startedAt: null,
          completedAt: dayStart(-30),
        },
        now,
      ),
    ).toBe(true);
  });

  it("hides silent running and completed runs from unread/running badges while retaining them under schedule groups and surfacing failures or approvals", () => {
    const schedule = makeSchedule({
      id: "sched-silent",
      name: "7 台服务器巡检",
      botId: "bot-ops",
      notifyPolicy: "on_report",
    });
    const { allRuns, scheduleGroups } = buildSidebarTasksModel({
      schedules: [schedule],
      occurrences: [
        makeOccurrence({
          id: "occ-silent-running",
          scheduleId: schedule.id,
          botId: "bot-ops",
          rootTaskId: "task-silent-running",
          status: "running",
          completedAt: null,
          silent: true,
          scheduledAt: "2026-12-11T09:05:00.000Z",
        }),
        makeOccurrence({
          id: "occ-silent-done",
          scheduleId: schedule.id,
          botId: "bot-ops",
          rootTaskId: "task-silent-done",
          status: "completed",
          silent: true,
          scheduledAt: "2026-12-11T07:05:00.000Z",
        }),
        makeOccurrence({
          id: "occ-silent-approval",
          scheduleId: schedule.id,
          botId: "bot-ops",
          rootTaskId: "task-silent-approval",
          status: "running",
          completedAt: null,
          silent: true,
          scheduledAt: "2026-12-11T08:05:00.000Z",
        }),
        makeOccurrence({
          id: "occ-silent-failed",
          scheduleId: schedule.id,
          botId: "bot-ops",
          rootTaskId: "task-silent-failed",
          status: "failed",
          error: "Disk > 95%",
          silent: true,
          scheduledAt: "2026-12-11T06:05:00.000Z",
        }),
      ],
      bots: [makeBot("bot-ops", "服务器监控")],
      conversations: [],
      threads: [
        {
          id: "botvis:conv:conv_sched_task-silent-approval",
          environmentId: "env-1",
          hasPendingApprovals: true,
          runtime: { status: "running" },
        },
      ],
      environmentId: "env-1",
      now: new Date("2026-12-11T10:00:00.000Z"),
    });

    // Under Schedules tree, all 4 runs remain visible for inspection,
    // while silent running checks do not inflate runningCount.
    expect(scheduleGroups).toHaveLength(1);
    expect(scheduleGroups[0]?.notifyPolicy).toBe("on_report");
    expect(scheduleGroups[0]?.runs).toHaveLength(4);
    expect(scheduleGroups[0]?.runningCount).toBe(0);
    expect(scheduleGroups[0]?.approvalCount).toBe(1);
    expect(scheduleGroups[0]?.failedCount).toBe(1);

    // Visible Runs list excludes silent running & silent completed runs, but keeps approval & failed.
    const visibleRuns = allRuns.filter((run) => !isTaskRunSilenced(run));
    expect(visibleRuns.map((run) => run.occurrenceId)).toEqual([
      "occ-silent-approval",
      "occ-silent-failed",
    ]);

    // Badge counts completely ignore silent running & silent completed runs.
    const badges = countTaskRunBadgeCounts(allRuns, { localRunReadState: {} });
    expect(badges).toEqual({
      pendingApproval: 1,
      running: 0,
      unread: 1,
    });

    const silentDone = allRuns.find((r) => r.occurrenceId === "occ-silent-done")!;
    expect(isTaskRunUnread(silentDone)).toBe(false);
    const silentFailed = allRuns.find((r) => r.occurrenceId === "occ-silent-failed")!;
    expect(isTaskRunUnread(silentFailed)).toBe(true);
  });

  it("excludes skipped runs and archived/deleted host threads from unread alerts and supports unread filtering", () => {
    const now = new Date("2026-12-23T09:50:00.000Z");
    const bots = [makeBot("bot-1", "Ops Bot")];
    const schedules = [makeSchedule({ id: "sched-1", name: "Daily Patrol", botId: "bot-1" })];
    const occurrences: ScheduleOccurrence[] = [
      makeOccurrence({
        id: "occ-skipped",
        scheduleId: "sched-1",
        botId: "bot-1",
        rootTaskId: "",
        status: "skipped",
        scheduledAt: "2026-12-23T09:00:00.000Z",
        startedAt: null,
        completedAt: "2026-12-23T09:00:00.500Z",
        error: "Skipped due to concurrencyPolicy=skip",
      }),
      makeOccurrence({
        id: "occ-yesterday-unread",
        scheduleId: "sched-1",
        botId: "bot-1",
        rootTaskId: "task-yesterday",
        status: "completed",
        scheduledAt: "2026-12-22T23:30:00.000Z",
        startedAt: "2026-12-22T23:30:01.000Z",
        completedAt: "2026-12-22T23:32:00.000Z",
      }),
      makeOccurrence({
        id: "occ-today-read",
        scheduleId: "sched-1",
        botId: "bot-1",
        rootTaskId: "task-today",
        status: "completed",
        scheduledAt: "2026-12-23T08:00:00.000Z",
        startedAt: "2026-12-23T08:00:01.000Z",
        completedAt: "2026-12-23T08:02:00.000Z",
      }),
    ];

    const { allRuns, scheduleGroups } = buildSidebarTasksModel({
      schedules,
      occurrences,
      bots,
      conversations: [],
      threads: [
        {
          id: "botvis:conv:conv_sched_task-today",
          environmentId: "env-1",
          updatedAt: "2026-12-23T08:02:00.000Z",
          lastVisitedAt: "2026-12-23T08:05:00.000Z",
          latestRun: { status: "completed", completedAt: "2026-12-23T08:02:00.000Z" },
        },
        {
          id: "host-thread-archived",
          environmentId: "env-1",
          scheduledTaskId: "host-archived",
          createdAt: "2026-12-23T07:00:00.000Z",
          updatedAt: "2026-12-23T07:05:00.000Z",
          archivedAt: "2026-12-23T07:10:00.000Z",
          lastVisitedAt: null,
          latestRun: { status: "completed", completedAt: "2026-12-23T07:05:00.000Z" },
        },
        {
          id: "host-thread-deleted",
          environmentId: "env-1",
          scheduledTaskId: "host-deleted",
          createdAt: "2026-12-23T06:00:00.000Z",
          updatedAt: "2026-12-23T06:05:00.000Z",
          deletedAt: "2026-12-23T06:10:00.000Z",
          lastVisitedAt: null,
          latestRun: { status: "completed", completedAt: "2026-12-23T06:05:00.000Z" },
        },
      ],
      hostTasks: [
        {
          id: "host-archived",
          title: "Archived Host Task",
          prompt: "Check",
          enabled: true,
          schedule: { type: "fixed_time", timeOfDay: "07:00" },
          projectId: "proj-1",
          threadId: "host-thread-archived",
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-23T07:05:00.000Z",
          nextRunAt: null,
          lastRunAt: "2026-12-23T07:05:00.000Z",
          lastRunStatus: "succeeded",
          lastRunError: null,
          runCount: 1,
        },
        {
          id: "host-deleted",
          title: "Deleted Host Task",
          prompt: "Check",
          enabled: true,
          schedule: { type: "fixed_time", timeOfDay: "06:00" },
          projectId: "proj-1",
          threadId: "host-thread-deleted",
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-23T06:05:00.000Z",
          nextRunAt: null,
          lastRunAt: "2026-12-23T06:05:00.000Z",
          lastRunStatus: "succeeded",
          lastRunError: null,
          runCount: 1,
        },
      ],
      environmentId: "env-1",
      now,
    });

    // Archived and deleted host threads are excluded and do not produce fallback runs.
    expect(allRuns.map((run) => run.key)).toEqual([
      "occ:occ-skipped",
      "occ:occ-today-read",
      "occ:occ-yesterday-unread",
    ]);

    const skippedRun = allRuns.find((run) => run.key === "occ:occ-skipped")!;
    expect(isTaskRunUnread(skippedRun)).toBe(false);

    const skippedMenu = buildTaskRunContextMenuItems({
      run: skippedRun,
      isUnread: false,
      t: (en) => en,
    });
    expect(skippedMenu.map((item) => item.id)).not.toContain("mark-read");
    expect(skippedMenu.map((item) => item.id)).not.toContain("mark-unread");

    // Only the genuinely unread run from yesterday counts toward badges and clearable alerts.
    expect(countTaskRunBadgeCounts(allRuns, { localRunReadState: {} })).toEqual({
      pendingApproval: 0,
      running: 0,
      unread: 1,
    });
    expect(
      collectClearableUnreadTaskRuns(allRuns, { localRunReadState: {} }).map((r) => r.key),
    ).toEqual(["occ:occ-yesterday-unread"]);

    // Unread filter surfaces the exact clearable unread runs across both Runs and Schedules views.
    const isUnread = (run: SidebarTaskRunItem) => isTaskRunUnread(run);
    expect(
      filterTaskRuns(allRuns, {
        statusFilter: "unread",
        botIdFilter: null,
        searchQuery: "",
        isUnread,
      }).map((run) => run.key),
    ).toEqual(["occ:occ-yesterday-unread"]);

    const unreadGroups = filterScheduleGroups(scheduleGroups, {
      statusFilter: "unread",
      botIdFilter: null,
      searchQuery: "",
      isUnread,
    });
    expect(unreadGroups.map((group) => group.scheduleId)).toEqual(["sched-1"]);
    expect(unreadGroups[0]?.runs.map((run) => run.key)).toEqual(["occ:occ-yesterday-unread"]);
  });
});
