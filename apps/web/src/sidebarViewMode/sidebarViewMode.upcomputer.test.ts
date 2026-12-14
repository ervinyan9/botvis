import { describe, expect, it } from "vite-plus/test";

import {
  clearSidebarProjectLocate,
  DEFAULT_SIDEBAR_VIEW_MODE,
  EMPTY_SIDEBAR_VIEW_UNREAD_COUNTS,
  formatSidebarUnreadCount,
  getPendingSidebarProjectLocate,
  getSidebarCategoryBadgeTotal,
  getSidebarViewMode,
  getSidebarViewUnreadCounts,
  requestSidebarProjectLocate,
  resetSidebarViewModeForTest,
  resolveSidebarCategoryBadgeDisplay,
  resolveSidebarCategoryBadgeTone,
  setSidebarViewMode,
  setSidebarViewUnreadCounts,
  toggleSidebarViewMode,
} from "./sidebarViewMode";

describe("sidebarViewMode", () => {
  it("defaults to bots and cycles cleanly across bots, projects, and tasks", () => {
    resetSidebarViewModeForTest();
    expect(getSidebarViewMode()).toBe(DEFAULT_SIDEBAR_VIEW_MODE);
    expect(getSidebarViewMode()).toBe("bots");

    toggleSidebarViewMode();
    expect(getSidebarViewMode()).toBe("projects");

    toggleSidebarViewMode();
    expect(getSidebarViewMode()).toBe("tasks");

    toggleSidebarViewMode();
    expect(getSidebarViewMode()).toBe("bots");

    setSidebarViewMode("tasks");
    expect(getSidebarViewMode()).toBe("tasks");

    setSidebarViewMode("projects");
    expect(getSidebarViewMode()).toBe("projects");
    resetSidebarViewModeForTest();
  });

  it("switches to projects mode and tracks monotonic project-locate requests", () => {
    resetSidebarViewModeForTest("bots");
    expect(getPendingSidebarProjectLocate()).toBeNull();

    requestSidebarProjectLocate({ environmentId: "env-local", projectId: "proj-1" });
    expect(getSidebarViewMode()).toBe("projects");
    const first = getPendingSidebarProjectLocate();
    expect(first).toEqual({
      environmentId: "env-local",
      projectId: "proj-1",
      nonce: expect.any(Number),
    });

    requestSidebarProjectLocate({ environmentId: "env-local", projectId: "proj-2" });
    const second = getPendingSidebarProjectLocate();
    expect(second?.projectId).toBe("proj-2");
    expect(second?.nonce).toBeGreaterThan(first?.nonce ?? 0);

    // Clearing a stale nonce keeps the latest request intact.
    clearSidebarProjectLocate(first?.nonce);
    expect(getPendingSidebarProjectLocate()).toEqual(second);

    clearSidebarProjectLocate(second?.nonce);
    expect(getPendingSidebarProjectLocate()).toBeNull();

    resetSidebarViewModeForTest();
  });

  it("tracks categorized unread counts and formats badge labels cleanly", () => {
    resetSidebarViewModeForTest();
    expect(getSidebarViewUnreadCounts()).toEqual(EMPTY_SIDEBAR_VIEW_UNREAD_COUNTS);

    setSidebarViewUnreadCounts({
      bots: { pendingApproval: 1, running: 2, unread: 3 },
      projects: { pendingApproval: 0, running: 2, unread: 5 },
      tasks: { pendingApproval: 0, running: 0, unread: 120 },
    });
    expect(getSidebarViewUnreadCounts()).toEqual({
      bots: { pendingApproval: 1, running: 2, unread: 3 },
      projects: { pendingApproval: 0, running: 2, unread: 5 },
      tasks: { pendingApproval: 0, running: 0, unread: 120 },
    });

    expect(getSidebarCategoryBadgeTotal(getSidebarViewUnreadCounts().bots)).toBe(6);
    expect(resolveSidebarCategoryBadgeTone(getSidebarViewUnreadCounts().bots)).toBe(
      "pending_approval",
    );
    expect(resolveSidebarCategoryBadgeTone(getSidebarViewUnreadCounts().projects)).toBe("running");
    expect(resolveSidebarCategoryBadgeTone(getSidebarViewUnreadCounts().tasks)).toBe("unread");
    expect(
      resolveSidebarCategoryBadgeTone({ pendingApproval: 0, running: 0, unread: 0 }),
    ).toBeNull();

    // Clamps invalid / negative numbers to 0.
    setSidebarViewUnreadCounts({
      bots: { pendingApproval: -3, running: Number.NaN, unread: 1.9 },
      projects: { pendingApproval: 0, running: 0, unread: 0 },
      tasks: { pendingApproval: 0, running: 0, unread: 0 },
    });
    expect(getSidebarViewUnreadCounts().bots).toEqual({
      pendingApproval: 0,
      running: 0,
      unread: 1,
    });

    expect(formatSidebarUnreadCount(0)).toBeNull();
    expect(formatSidebarUnreadCount(-1)).toBeNull();
    expect(formatSidebarUnreadCount(7)).toBe("7");
    expect(formatSidebarUnreadCount(99)).toBe("99");
    expect(formatSidebarUnreadCount(100)).toBe("99+");

    expect(
      resolveSidebarCategoryBadgeDisplay({ pendingApproval: 0, running: 0, unread: 0 }),
    ).toBeNull();
    expect(
      resolveSidebarCategoryBadgeDisplay({ pendingApproval: 0, running: 3, unread: 0 }),
    ).toEqual({
      tone: "running",
      total: 3,
      completed: 0,
      running: 3,
      pendingApproval: 0,
      readyText: "0",
      totalText: "3",
      text: "0/3",
      isProgress: true,
    });
    expect(
      resolveSidebarCategoryBadgeDisplay({ pendingApproval: 0, running: 1, unread: 2 }),
    ).toEqual({
      tone: "running",
      total: 3,
      completed: 2,
      running: 1,
      pendingApproval: 0,
      readyText: "2",
      totalText: "3",
      text: "2/3",
      isProgress: true,
    });
    expect(
      resolveSidebarCategoryBadgeDisplay({ pendingApproval: 0, running: 0, unread: 3 }),
    ).toEqual({
      tone: "unread",
      total: 3,
      completed: 3,
      running: 0,
      pendingApproval: 0,
      readyText: null,
      totalText: "3",
      text: "3",
      isProgress: false,
    });
    expect(
      resolveSidebarCategoryBadgeDisplay({ pendingApproval: 1, running: 1, unread: 1 }),
    ).toEqual({
      tone: "pending_approval",
      total: 3,
      completed: 1,
      running: 1,
      pendingApproval: 1,
      readyText: "2",
      totalText: "3",
      text: "2/3",
      isProgress: true,
    });
    expect(
      resolveSidebarCategoryBadgeDisplay({ pendingApproval: 1, running: 0, unread: 2 }),
    ).toEqual({
      tone: "pending_approval",
      total: 3,
      completed: 2,
      running: 0,
      pendingApproval: 1,
      readyText: null,
      totalText: "3",
      text: "3",
      isProgress: false,
    });
    expect(
      resolveSidebarCategoryBadgeDisplay({ pendingApproval: 0, running: 5, unread: 100 })?.text,
    ).toBe("99+/99+");

    resetSidebarViewModeForTest();
    expect(getSidebarViewUnreadCounts()).toEqual(EMPTY_SIDEBAR_VIEW_UNREAD_COUNTS);
  });
});
