import type { Conversation } from "@botvis/contracts";

import type { BotSidebarStatusKind } from "./BotvisSidebarSection.logic.ts";

export interface TabStripOverflowState {
  readonly canScrollLeft: boolean;
  readonly canScrollRight: boolean;
  readonly isOverflowing: boolean;
}

const DEFAULT_OVERFLOW_EPSILON = 2;

export const DEFAULT_HIDDEN_MENU_TODAY_LIMIT = 8;
export const DEFAULT_HIDDEN_MENU_NON_TODAY_LIMIT = 3;

export function computeTabStripOverflow(
  metrics: {
    readonly scrollLeft: number;
    readonly scrollWidth: number;
    readonly clientWidth: number;
    readonly availableWidth?: number;
  },
  epsilon = DEFAULT_OVERFLOW_EPSILON,
): TabStripOverflowState {
  const maxScrollLeft = Math.max(0, metrics.scrollWidth - metrics.clientWidth);
  const isOverflowing =
    metrics.scrollWidth - (metrics.availableWidth ?? metrics.clientWidth) > epsilon;
  if (!isOverflowing) {
    return {
      canScrollLeft: false,
      canScrollRight: false,
      isOverflowing: false,
    };
  }
  const canScrollLeft = metrics.scrollLeft > epsilon;
  const canScrollRight = metrics.scrollLeft < maxScrollLeft - epsilon;
  return {
    canScrollLeft,
    canScrollRight,
    isOverflowing: true,
  };
}

/**
 * Converts vertical wheel input into horizontal scroll delta when hovering a
 * single-row tab strip, while letting native horizontal trackpad gestures pass through.
 */
export function resolveHorizontalWheelDelta(input: {
  readonly deltaX: number;
  readonly deltaY: number;
}): number | null {
  if (input.deltaY === 0) return null;
  if (Math.abs(input.deltaY) <= Math.abs(input.deltaX)) return null;
  return input.deltaY;
}

function isSameLocalCalendarDay(timestampIso: string | null | undefined, now: Date): boolean {
  if (!timestampIso) return false;
  const parsed = Date.parse(timestampIso);
  if (Number.isNaN(parsed)) return false;
  const date = new Date(parsed);
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

function resolveActivityIso(
  conv: Conversation,
  latestActivityAtByConversationId?: ReadonlyMap<string, string> | undefined,
): string {
  const hostTs = latestActivityAtByConversationId?.get(conv.id);
  if (hostTs) {
    const hostMs = Date.parse(hostTs);
    const convMs = Date.parse(conv.updatedAt || conv.createdAt);
    if (!Number.isNaN(hostMs) && (Number.isNaN(convMs) || hostMs >= convMs)) {
      return hostTs;
    }
  }
  return conv.updatedAt || conv.createdAt;
}

export interface PartitionedHiddenConversations {
  /** Priority (unread/active) + capped recent read/idle hidden conversations shown inline in the dropdown. */
  readonly visibleHidden: Conversation[];
  /** Hidden conversations omitted from the dropdown and routed to the History dialog. */
  readonly overflowHiddenCount: number;
  /** Number of priority (unread / running / waiting / attention) hidden conversations. */
  readonly priorityHiddenCount: number;
  /** All read & idle hidden conversation IDs eligible for one-click "Clear read". */
  readonly clearableIdleIds: string[];
}

/**
 * Caps read/idle hidden & scheduled conversations in the Bot conversation dropdown:
 * - Always keeps unread/active hidden conversations visible.
 * - For read/idle conversations: shows more when they happened today (default up to 8);
 *   for non-today items, caps to at most 3 total (filling up to 3 when today has fewer than 3).
 */
export function partitionHiddenConversationsForMenu(input: {
  readonly primaryConversationId?: string | null | undefined;
  readonly hiddenConversations: ReadonlyArray<Conversation>;
  readonly conversationStatusById: ReadonlyMap<string, BotSidebarStatusKind>;
  readonly latestActivityAtByConversationId?: ReadonlyMap<string, string> | undefined;
  readonly now?: Date | undefined;
  readonly todayLimit?: number | undefined;
  readonly nonTodayLimit?: number | undefined;
}): PartitionedHiddenConversations {
  const now = input.now ?? new Date();
  const todayLimit = input.todayLimit ?? DEFAULT_HIDDEN_MENU_TODAY_LIMIT;
  const nonTodayLimit = input.nonTodayLimit ?? DEFAULT_HIDDEN_MENU_NON_TODAY_LIMIT;

  const priorityHidden: Conversation[] = [];
  const idleHidden: Conversation[] = [];
  for (const conv of input.hiddenConversations) {
    const status = input.conversationStatusById.get(conv.id) ?? "idle";
    if (status !== "idle") {
      priorityHidden.push(conv);
    } else {
      idleHidden.push(conv);
    }
  }

  const todayIdle: Conversation[] = [];
  const olderIdle: Conversation[] = [];
  for (const conv of idleHidden) {
    const activityIso = resolveActivityIso(conv, input.latestActivityAtByConversationId);
    if (isSameLocalCalendarDay(activityIso, now)) {
      todayIdle.push(conv);
    } else {
      olderIdle.push(conv);
    }
  }

  let visibleIdle: Conversation[];
  if (todayIdle.length >= nonTodayLimit) {
    visibleIdle = todayIdle.slice(0, todayLimit);
  } else {
    const remainingSlots = Math.max(0, nonTodayLimit - todayIdle.length);
    visibleIdle = [...todayIdle, ...olderIdle.slice(0, remainingSlots)];
  }

  const visibleHidden = [...priorityHidden, ...visibleIdle];
  return {
    visibleHidden,
    overflowHiddenCount: Math.max(0, input.hiddenConversations.length - visibleHidden.length),
    priorityHiddenCount: priorityHidden.length,
    clearableIdleIds: idleHidden
      .filter((conv) => conv.id !== input.primaryConversationId)
      .map((conv) => conv.id),
  };
}

/**
 * Computes the compact badge count on the conversation menu trigger:
 * counts open tabs + priority (unread/active) hidden sessions only, excluding idle read history.
 */
export function computeConversationMenuBadgeCount(input: {
  readonly openTabCount: number;
  readonly priorityHiddenCount: number;
}): number {
  return Math.max(0, input.openTabCount + input.priorityHiddenCount);
}
