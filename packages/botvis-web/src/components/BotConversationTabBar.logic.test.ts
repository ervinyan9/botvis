import type { Conversation } from "@botvis/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { BotSidebarStatusKind } from "./BotvisSidebarSection.logic.ts";
import {
  computeConversationMenuBadgeCount,
  computeTabStripOverflow,
  partitionHiddenConversationsForMenu,
  resolveHorizontalWheelDelta,
} from "./BotConversationTabBar.logic.ts";

function makeConv(id: string, updatedAt: string): Conversation {
  return {
    id,
    botId: "bot-1",
    title: id,
    scope: "global",
    projectId: null,
    createdAt: updatedAt,
    updatedAt,
  };
}

describe("BotConversationTabBar.logic", () => {
  it("reports no overflow when content fits within epsilon", () => {
    expect(computeTabStripOverflow({ scrollLeft: 0, scrollWidth: 400, clientWidth: 400 })).toEqual({
      canScrollLeft: false,
      canScrollRight: false,
      isOverflowing: false,
    });
    expect(computeTabStripOverflow({ scrollLeft: 0, scrollWidth: 402, clientWidth: 400 })).toEqual({
      canScrollLeft: false,
      canScrollRight: false,
      isOverflowing: false,
    });
    // The overflow menu itself must not keep the strip overflowing after a resize.
    expect(
      computeTabStripOverflow({
        scrollLeft: 0,
        scrollWidth: 400,
        clientWidth: 378,
        availableWidth: 410,
      }),
    ).toEqual({ canScrollLeft: false, canScrollRight: false, isOverflowing: false });
  });

  it("tracks left, middle, and right overflow edges", () => {
    expect(computeTabStripOverflow({ scrollLeft: 0, scrollWidth: 700, clientWidth: 400 })).toEqual({
      canScrollLeft: false,
      canScrollRight: true,
      isOverflowing: true,
    });

    expect(
      computeTabStripOverflow({ scrollLeft: 120, scrollWidth: 700, clientWidth: 400 }),
    ).toEqual({
      canScrollLeft: true,
      canScrollRight: true,
      isOverflowing: true,
    });

    expect(
      computeTabStripOverflow({ scrollLeft: 299, scrollWidth: 700, clientWidth: 400 }),
    ).toEqual({
      canScrollLeft: true,
      canScrollRight: false,
      isOverflowing: true,
    });
  });

  it("maps dominant vertical wheel motion to horizontal scroll and preserves trackpad horizontal motion", () => {
    expect(resolveHorizontalWheelDelta({ deltaX: 0, deltaY: 48 })).toBe(48);
    expect(resolveHorizontalWheelDelta({ deltaX: 4, deltaY: -36 })).toBe(-36);
    expect(resolveHorizontalWheelDelta({ deltaX: 40, deltaY: 12 })).toBeNull();
    expect(resolveHorizontalWheelDelta({ deltaX: 0, deltaY: 0 })).toBeNull();
  });

  it("caps non-today read/idle hidden conversations to 3 and keeps unread/active items visible", () => {
    const now = new Date(2026, 11, 15, 14, 0, 0);
    const yesterday = new Date(2026, 11, 14, 10, 0, 0).toISOString();
    const hidden = [
      makeConv("conv_sched_unread", yesterday),
      makeConv("conv-main", yesterday),
      makeConv("conv_sched_old_2", yesterday),
      makeConv("conv_sched_old_3", yesterday),
      makeConv("conv_sched_old_4", yesterday),
      makeConv("conv_sched_old_5", yesterday),
    ];
    const statuses = new Map<string, BotSidebarStatusKind>([["conv_sched_unread", "unread"]]);
    const result = partitionHiddenConversationsForMenu({
      primaryConversationId: "conv-main",
      hiddenConversations: hidden,
      conversationStatusById: statuses,
      now,
    });

    expect(result.visibleHidden.map((c) => c.id)).toEqual([
      "conv_sched_unread",
      "conv-main",
      "conv_sched_old_2",
      "conv_sched_old_3",
    ]);
    expect(result.overflowHiddenCount).toBe(2);
    expect(result.priorityHiddenCount).toBe(1);
    expect(result.clearableIdleIds).toEqual([
      "conv_sched_old_2",
      "conv_sched_old_3",
      "conv_sched_old_4",
      "conv_sched_old_5",
    ]);
    expect(
      computeConversationMenuBadgeCount({
        openTabCount: 2,
        priorityHiddenCount: result.priorityHiddenCount,
      }),
    ).toBe(3);
  });

  it("shows more read/idle conversations when they occurred today (up to todayLimit) and hides older ones", () => {
    const now = new Date(2026, 11, 15, 14, 0, 0);
    const todayTs = (hour: number) => new Date(2026, 11, 15, hour, 0, 0).toISOString();
    const yesterdayTs = new Date(2026, 11, 14, 18, 0, 0).toISOString();

    const hidden = [
      makeConv("conv_sched_t1", todayTs(13)),
      makeConv("conv_sched_t2", todayTs(12)),
      makeConv("conv_sched_t3", todayTs(11)),
      makeConv("conv_sched_t4", todayTs(10)),
      makeConv("conv_sched_t5", todayTs(9)),
      makeConv("conv_sched_y1", yesterdayTs),
      makeConv("conv_sched_y2", yesterdayTs),
    ];
    const result = partitionHiddenConversationsForMenu({
      hiddenConversations: hidden,
      conversationStatusById: new Map(),
      now,
    });

    expect(result.visibleHidden.map((c) => c.id)).toEqual([
      "conv_sched_t1",
      "conv_sched_t2",
      "conv_sched_t3",
      "conv_sched_t4",
      "conv_sched_t5",
    ]);
    expect(result.overflowHiddenCount).toBe(2);
  });

  it("fills up to 3 total with older items when fewer than 3 idle conversations happened today", () => {
    const now = new Date(2026, 11, 15, 14, 0, 0);
    const todayTs = new Date(2026, 11, 15, 9, 0, 0).toISOString();
    const yesterdayTs = new Date(2026, 11, 14, 18, 0, 0).toISOString();

    const hidden = [
      makeConv("conv_sched_t1", todayTs),
      makeConv("conv_sched_y1", yesterdayTs),
      makeConv("conv_sched_y2", yesterdayTs),
      makeConv("conv_sched_y3", yesterdayTs),
    ];
    const result = partitionHiddenConversationsForMenu({
      hiddenConversations: hidden,
      conversationStatusById: new Map(),
      now,
    });

    expect(result.visibleHidden.map((c) => c.id)).toEqual([
      "conv_sched_t1",
      "conv_sched_y1",
      "conv_sched_y2",
    ]);
    expect(result.overflowHiddenCount).toBe(1);
  });
});
