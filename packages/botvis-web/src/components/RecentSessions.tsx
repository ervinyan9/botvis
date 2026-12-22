import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowUpRightIcon,
  CheckCheckIcon,
  ChevronDownIcon,
  MessagesSquareIcon,
} from "lucide-react";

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
import {
  clampRecentSessionsHeight,
  computeRecentSessionsMaxHeight,
  DEFAULT_RECENT_SESSIONS_FALLBACK_MAX_HEIGHT,
  MIN_RECENT_SESSIONS_HEIGHT,
  readStoredRecentSessionsHeight,
  writeStoredRecentSessionsHeight,
} from "./RecentSessions.logic.ts";

const EXPANDED_KEY = "botvis:recent-sessions-expanded";
const KEYBOARD_RESIZE_STEP_PX = 24;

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
  readonly onMarkAllRead?: (() => void) | undefined;
}

export function RecentSessions({
  compact,
  model,
  pinnedStatus,
  onSelect,
  onMarkAllRead,
}: RecentSessionsProps) {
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
        <RecentSessionsPanel
          panelId={panelId}
          model={model}
          onSelect={onSelect}
          onMarkAllRead={onMarkAllRead}
        />
      )}
    </div>
  );
}

interface ResizeDragState {
  readonly pointerId: number;
  readonly startY: number;
  readonly startHeight: number;
  readonly maxHeight: number;
  currentHeight: number;
  moved: boolean;
}

function RecentSessionsPanel({
  panelId,
  model,
  onSelect,
  onMarkAllRead,
}: Pick<RecentSessionsProps, "model" | "onSelect" | "onMarkAllRead"> & {
  readonly panelId: string;
}) {
  const t = useBotvisText();
  const [order, setOrder] = useState<readonly string[]>([]);
  const [pointerInside, setPointerInside] = useState(false);
  const [customHeight, setCustomHeight] = useState<number | null>(() =>
    readStoredRecentSessionsHeight(),
  );
  const [maxListHeight, setMaxListHeight] = useState<number>(
    DEFAULT_RECENT_SESSIONS_FALLBACK_MAX_HEIGHT,
  );
  const [resizing, setResizing] = useState(false);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const listSlotRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<ResizeDragState | null>(null);

  const rows = resolveRecentSessionRows(model, order, { holdNonCurrentRead: pointerInside });
  if (rows.length !== order.length || rows.some((row, index) => row.id !== order[index])) {
    setOrder(rows.map((row) => row.id));
  }
  if (!rows.length && pointerInside) {
    setPointerInside(false);
  }

  const measureMaxHeight = useCallback((): number => {
    const panelEl = panelRef.current;
    const sidebarRoot = panelEl?.closest<HTMLElement>("[data-botvis-sidebar-bots]");
    const sidebarFixed = panelEl?.closest<HTMLElement>("[data-botvis-sidebar-fixed]");
    if (!sidebarRoot || !sidebarFixed) {
      return DEFAULT_RECENT_SESSIONS_FALLBACK_MAX_HEIGHT;
    }
    const listHeight = listSlotRef.current?.getBoundingClientRect().height ?? 0;
    const nonListFixedHeight = Math.max(
      0,
      sidebarFixed.getBoundingClientRect().height - listHeight,
    );
    return computeRecentSessionsMaxHeight({
      sidebarHeight: sidebarRoot.clientHeight,
      nonListFixedHeight,
    });
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes sidebar height budget so resizing Recent Sessions always leaves the Bot list scrollable
  useLayoutEffect(() => {
    const syncMaxHeight = () => {
      const next = measureMaxHeight();
      setMaxListHeight((prev) => (prev === next ? prev : next));
    };
    syncMaxHeight();

    const panelEl = panelRef.current;
    const sidebarRoot = panelEl?.closest<HTMLElement>("[data-botvis-sidebar-bots]");
    const sidebarFixed = panelEl?.closest<HTMLElement>("[data-botvis-sidebar-fixed]");

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && sidebarRoot) {
      observer = new ResizeObserver(syncMaxHeight);
      observer.observe(sidebarRoot);
      if (sidebarFixed) observer.observe(sidebarFixed);
    }
    window.addEventListener("resize", syncMaxHeight);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", syncMaxHeight);
    };
  }, [measureMaxHeight]);

  const effectiveCustomHeight =
    customHeight !== null ? clampRecentSessionsHeight(customHeight, maxListHeight) : null;

  const finishResize = useCallback((pointerId?: number) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    if (pointerId !== undefined && drag.pointerId !== pointerId) return;
    dragStateRef.current = null;
    setResizing(false);
    if (drag.moved) {
      writeStoredRecentSessionsHeight(drag.currentHeight);
    }
  }, []);

  const handleResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || rows.length === 0) return;
      event.preventDefault();
      const freshMax = measureMaxHeight();
      setMaxListHeight(freshMax);
      const renderedHeight =
        listSlotRef.current?.getBoundingClientRect().height ??
        effectiveCustomHeight ??
        MIN_RECENT_SESSIONS_HEIGHT;
      const startHeight = clampRecentSessionsHeight(renderedHeight, freshMax);
      dragStateRef.current = {
        pointerId: event.pointerId,
        startY: event.clientY,
        startHeight,
        maxHeight: freshMax,
        currentHeight: startHeight,
        moved: false,
      };
      setResizing(true);
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointer events in tests may not support capture.
      }
    },
    [effectiveCustomHeight, measureMaxHeight, rows.length],
  );

  const handleResizePointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaY = event.clientY - drag.startY;
    if (!drag.moved && Math.abs(deltaY) < 2) return;
    drag.moved = true;
    const nextHeight = clampRecentSessionsHeight(drag.startHeight + deltaY, drag.maxHeight);
    if (nextHeight !== drag.currentHeight) {
      drag.currentHeight = nextHeight;
      setCustomHeight(nextHeight);
    }
  }, []);

  const handleResizePointerEnd = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        try {
          event.currentTarget.releasePointerCapture(event.pointerId);
        } catch {
          // Ignore release failures when capture was already lost.
        }
      }
      finishResize(event.pointerId);
    },
    [finishResize],
  );

  const resetHeight = useCallback(() => {
    dragStateRef.current = null;
    setResizing(false);
    setCustomHeight(null);
    writeStoredRecentSessionsHeight(null);
  }, []);

  const handleResizeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (rows.length === 0) return;
      if (event.key === "Home") {
        event.preventDefault();
        resetHeight();
        return;
      }
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      const freshMax = measureMaxHeight();
      setMaxListHeight(freshMax);
      const base =
        effectiveCustomHeight ??
        listSlotRef.current?.getBoundingClientRect().height ??
        MIN_RECENT_SESSIONS_HEIGHT;
      const delta = event.key === "ArrowDown" ? KEYBOARD_RESIZE_STEP_PX : -KEYBOARD_RESIZE_STEP_PX;
      const next = clampRecentSessionsHeight(base + delta, freshMax);
      setCustomHeight(next);
      writeStoredRecentSessionsHeight(next);
    },
    [effectiveCustomHeight, measureMaxHeight, resetHeight, rows.length],
  );

  const labels = {
    attention: t("Needs action", "待处理"),
    unread: t("Unread", "未读"),
    running: t("Processing", "处理中"),
    waiting: t("Waiting", "等待中"),
    idle: t("Read", "已读"),
  };

  return (
    <div id={panelId} ref={panelRef} className="mt-1">
      <div ref={listSlotRef}>
        {!rows.length ? (
          <p className="py-3 text-center text-xs text-sidebar-muted-foreground">
            {t("No active sessions", "暂无活跃会话")}
          </p>
        ) : (
          <div
            data-botvis-recent-sessions-list=""
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") setPointerInside(true);
            }}
            onPointerLeave={() => {
              setPointerInside(false);
            }}
            style={
              effectiveCustomHeight !== null
                ? { height: `${effectiveCustomHeight}px` }
                : { maxHeight: `min(32dvh, 18rem, ${maxListHeight}px)` }
            }
            className="overflow-y-auto overscroll-contain"
          >
            {rows.map((item) => {
              const title = item.title.trim() || item.ownerName;
              const status = item.needsConfirmation
                ? t("To confirm", "待确认")
                : labels[item.status];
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
        )}
      </div>

      {model.unreadOnlyCount > 0 && onMarkAllRead ? (
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-bot-interactive=""
            onClick={openBotvisAllSessionsDialog}
            className="flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-1 rounded-md py-1.5 text-xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
          >
            <span className="truncate">{t("View session history", "查看会话历史")}</span>
            <ArrowUpRightIcon className="size-3.5 shrink-0" aria-hidden="true" />
          </button>
          <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-sidebar-border/60" />
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  data-bot-interactive=""
                  data-botvis-recent-sessions-mark-all-read=""
                  onClick={onMarkAllRead}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1.5 text-xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                >
                  <CheckCheckIcon className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{t("Mark all read", "一键已读")}</span>
                </button>
              }
            />
            <TooltipPopup side="right">
              {t(
                `Mark ${model.unreadOnlyCount} unread session${model.unreadOnlyCount === 1 ? "" : "s"} as read`,
                `将 ${model.unreadOnlyCount} 条未读会话标为已读`,
              )}
            </TooltipPopup>
          </Tooltip>
        </div>
      ) : (
        <button
          type="button"
          data-bot-interactive=""
          onClick={openBotvisAllSessionsDialog}
          className="flex w-full cursor-pointer items-center justify-center gap-1 rounded-md py-1.5 text-xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
        >
          {t("View session history", "查看会话历史")}
          <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
        </button>
      )}

      {rows.length > 0 ? (
        <Tooltip disabled={resizing}>
          <TooltipTrigger
            render={
              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label={t("Resize recent sessions height", "拖动调整最近会话高度")}
                aria-valuemin={MIN_RECENT_SESSIONS_HEIGHT}
                aria-valuemax={maxListHeight}
                aria-valuenow={effectiveCustomHeight ?? undefined}
                tabIndex={0}
                data-botvis-recent-sessions-resize=""
                data-resizing={resizing ? "true" : undefined}
                onPointerDown={handleResizePointerDown}
                onPointerMove={handleResizePointerMove}
                onPointerUp={handleResizePointerEnd}
                onPointerCancel={handleResizePointerEnd}
                onLostPointerCapture={handleResizePointerEnd}
                onDoubleClick={resetHeight}
                onKeyDown={handleResizeKeyDown}
                className="group/resize relative -mb-1 flex h-2.5 w-full cursor-row-resize touch-none select-none items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-px w-full transition-colors",
                    resizing
                      ? "bg-primary/65"
                      : "bg-sidebar-border/60 group-hover/resize:bg-sidebar-foreground/30",
                  )}
                />
                <span
                  aria-hidden="true"
                  className={cn(
                    "pointer-events-none absolute h-[3px] w-7 rounded-full transition-opacity",
                    resizing
                      ? "bg-primary/80 opacity-100"
                      : "bg-sidebar-foreground/30 opacity-0 group-hover/resize:opacity-100 group-focus-visible/resize:opacity-100",
                  )}
                />
              </div>
            }
          />
          <TooltipPopup side="right">
            {t("Drag to resize · Double-click to reset", "拖动调整高度 · 双击恢复默认")}
          </TooltipPopup>
        </Tooltip>
      ) : (
        <div aria-hidden="true" className="mt-1 border-b border-sidebar-border/60" />
      )}
    </div>
  );
}
