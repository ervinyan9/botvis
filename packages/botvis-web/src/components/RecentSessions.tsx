import { useId, useState } from "react";
import { ArrowUpRightIcon, ChevronDownIcon, MessagesSquareIcon } from "lucide-react";

import { expandCompactSidebar, SidebarCompactTooltip } from "~/adaptiveSidebar/adaptiveSidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

import { openBotvisAllSessionsDialog } from "../context/BotvisContext.tsx";
import { useBotvisText } from "../i18n.ts";
import {
  resolveRecentSessionRows,
  type AllBotSessionItem,
  type AllBotSessionsModel,
} from "./BotAllSessionsDialog.logic.ts";
import { SessionOwnerAvatar } from "./BotAllSessionsDialog.tsx";
import type { BotSidebarStatusSummary } from "./BotvisSidebarSection.logic.ts";

const EXPANDED_KEY = "botvis:recent-sessions-expanded";

const statusColors = {
  attention: "text-[var(--botvis-signal,#e54826)]",
  unread: "text-emerald-700 dark:text-emerald-400",
  running: "text-sky-700 dark:text-sky-400",
  waiting: "text-sidebar-muted-foreground",
  idle: "text-sidebar-muted-foreground",
};

interface RecentSessionsProps {
  readonly compact: boolean;
  readonly model: AllBotSessionsModel;
  readonly pinnedStatus: BotSidebarStatusSummary;
  readonly onSelect: (item: AllBotSessionItem) => void;
}

export function RecentSessions({ compact, model, pinnedStatus, onSelect }: RecentSessionsProps) {
  const t = useBotvisText();
  const panelId = useId();
  const [expanded, setExpanded] = useState(() => {
    try {
      return window.localStorage.getItem(EXPANDED_KEY) === "true";
    } catch {
      return false;
    }
  });
  const toggle = () => {
    const next = compact || !expanded;
    setExpanded(next);
    try {
      window.localStorage.setItem(EXPANDED_KEY, String(next));
    } catch {
      // The disclosure still works when storage is disabled.
    }
    if (compact) expandCompactSidebar();
  };
  const label = t("Recent Sessions", "最近会话");
  const description = pinnedStatus.fullLabel ? `${label} · ${pinnedStatus.fullLabel}` : label;
  const trigger = (
    <button
      type="button"
      aria-label={description}
      aria-expanded={!compact && expanded}
      aria-controls={!compact && expanded ? panelId : undefined}
      data-botvis-all-sessions-trigger=""
      data-track="sidebar.botvis.all_sessions"
      data-bot-interactive=""
      data-bot-status={pinnedStatus.kind}
      onClick={toggle}
      className={cn(
        "relative flex w-full cursor-pointer items-center gap-2 border border-sidebar-border/60 bg-sidebar-row-hover/40 text-sidebar-foreground hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring",
        compact ? "h-8 justify-center rounded-lg" : "rounded-xl px-2.5 py-1.5 text-left",
      )}
    >
      <MessagesSquareIcon className="size-4 shrink-0 text-sidebar-muted-foreground" />
      {!compact && (
        <span className="min-w-0 flex-1 truncate text-[13px] leading-snug font-semibold">
          {label}
        </span>
      )}
      {pinnedStatus.compactLabel && (
        <span
          aria-hidden="true"
          className={cn(
            "flex min-w-0 items-center gap-1 text-[11px] font-medium tabular-nums",
            statusColors[pinnedStatus.kind],
            compact && "absolute top-1 right-1",
          )}
        >
          <span className="size-1.5 shrink-0 rounded-full bg-current" />
          {!compact && <span className="truncate">{pinnedStatus.compactLabel}</span>}
        </span>
      )}
      {!compact && (
        <ChevronDownIcon
          aria-hidden="true"
          className={cn(
            "size-3.5 shrink-0 text-sidebar-muted-foreground",
            expanded && "rotate-180",
          )}
        />
      )}
    </button>
  );

  if (compact) return <SidebarCompactTooltip label={description}>{trigger}</SidebarCompactTooltip>;
  return (
    <div className="px-2.5 pt-0.5 pb-1">
      <Tooltip disabled={!pinnedStatus.fullLabel}>
        <TooltipTrigger render={trigger} />
        <TooltipPopup side="right">{pinnedStatus.fullLabel}</TooltipPopup>
      </Tooltip>
      {expanded && (
        <div id={panelId} className="mt-1 border-b border-sidebar-border/60 pb-1">
          <RecentSessionRows model={model} onSelect={onSelect} />
          <button
            type="button"
            data-bot-interactive=""
            onClick={openBotvisAllSessionsDialog}
            className="flex w-full cursor-pointer items-center justify-center gap-1 rounded-md py-1.5 text-xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
          >
            {t("View session history", "查看会话历史")}
            <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

function RecentSessionRows({ model, onSelect }: Pick<RecentSessionsProps, "model" | "onSelect">) {
  const t = useBotvisText();
  const [order, setOrder] = useState<readonly string[]>([]);
  const rows = resolveRecentSessionRows(model, order);
  if (rows.length !== order.length || rows.some((row, index) => row.id !== order[index])) {
    setOrder(rows.map((row) => row.id));
  }

  if (!rows.length) {
    return (
      <p className="py-3 text-center text-xs text-sidebar-muted-foreground">
        {t("No active sessions", "暂无活跃会话")}
      </p>
    );
  }
  const labels = {
    attention: t("Needs action", "待处理"),
    unread: t("Unread", "未读"),
    running: t("Processing", "处理中"),
    waiting: t("Waiting", "等待中"),
    idle: t("Read", "已读"),
  };
  return (
    <div className="max-h-[min(32dvh,18rem)] overflow-y-auto overscroll-contain">
      {rows.map((item) => {
        const title = item.title.trim() || item.ownerName;
        const status = item.needsConfirmation ? t("To confirm", "待确认") : labels[item.status];
        return (
          <Tooltip key={item.id}>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  data-bot-interactive=""
                  data-session-source={item.sourceKind}
                  aria-current={item.isCurrent ? "page" : undefined}
                  onClick={() => onSelect(item)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    item.isCurrent
                      ? "bg-foreground/[0.09] dark:bg-white/[0.12]"
                      : "hover:bg-sidebar-row-hover",
                  )}
                >
                  <SessionOwnerAvatar item={item} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-sidebar-foreground">
                      {title}
                    </span>
                    <span className="flex items-center gap-1.5 text-[11px] text-sidebar-muted-foreground">
                      {title !== item.ownerName && (
                        <span className="min-w-0 flex-1 truncate">{item.ownerName}</span>
                      )}
                      <span className={cn("ml-auto truncate", statusColors[item.status])}>
                        {status}
                      </span>
                    </span>
                  </span>
                </button>
              }
            />
            <TooltipPopup side="right">{title}</TooltipPopup>
          </Tooltip>
        );
      })}
    </div>
  );
}
