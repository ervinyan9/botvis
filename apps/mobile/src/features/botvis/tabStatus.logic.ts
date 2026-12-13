import {
  countBotBadges,
  formatSidebarUnreadCount,
  getSidebarCategoryBadgeTotal,
  normalizeCategoryCounts,
  resolveSidebarCategoryBadgeTone,
  type SidebarViewBadgeTone,
  type SidebarViewCategoryBadgeCounts,
} from "@t3tools/client-runtime/state/workspace-badges";

import {
  isBotCompletionUnread,
  mergeBotsWithLiveThreads,
  type BotLocalReadOverride,
  type MergeBotsWithLiveThreadsInput,
} from "./botsList.logic";

export interface WorkspaceTabStatusBadge {
  readonly status: SidebarViewBadgeTone | "idle";
  readonly count: number;
  readonly badgeText: string | null;
  readonly badgeColor: string | null;
  readonly counts: SidebarViewCategoryBadgeCounts;
}

export const TAB_STATUS_BADGE_COLORS: Readonly<Record<SidebarViewBadgeTone, string>> = {
  pending_approval: "#f59e0b",
  running: "#0ea5e9",
  unread: "#10b981",
};

export function resolveWorkspaceTabStatusBadge(
  input: SidebarViewCategoryBadgeCounts,
): WorkspaceTabStatusBadge {
  const counts = normalizeCategoryCounts(input);
  const tone = resolveSidebarCategoryBadgeTone(counts);
  const count = getSidebarCategoryBadgeTotal(counts);
  return {
    status: tone ?? "idle",
    count,
    badgeText: formatSidebarUnreadCount(count),
    badgeColor: tone ? TAB_STATUS_BADGE_COLORS[tone] : null,
    counts,
  };
}

export function computeBotsTabStatusCounts(
  input: MergeBotsWithLiveThreadsInput & {
    readonly localReadState: Readonly<Record<string, BotLocalReadOverride>>;
  },
): SidebarViewCategoryBadgeCounts {
  return countBotBadges(mergeBotsWithLiveThreads(input), (bot) =>
    isBotCompletionUnread(bot, input.localReadState[bot.id]),
  );
}

export function formatTabBadgeAccessibilityLabel(
  baseLabel: string,
  badge: WorkspaceTabStatusBadge,
  t: (en: string, zh: string) => string,
): string {
  const { pendingApproval, running, unread } = badge.counts;
  const parts: string[] = [];
  if (pendingApproval > 0) {
    parts.push(
      t(`${pendingApproval} awaiting approval or input`, `${pendingApproval} 待审批或输入`),
    );
  }
  if (running > 0) {
    parts.push(t(`${running} running`, `${running} 处理中`));
  }
  if (unread > 0) {
    parts.push(t(`${unread} unread`, `${unread} 未读`));
  }
  return parts.length === 0 ? baseLabel : `${baseLabel}, ${parts.join(", ")}`;
}
