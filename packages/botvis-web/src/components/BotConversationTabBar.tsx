import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useGT } from "gt-react";
import {
  CalendarClockIcon,
  CheckIcon,
  ChevronDownIcon,
  MessageSquareIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import type { Conversation } from "@botvis/contracts";

import { Button } from "~/components/ui/button";
import { SlidingTabIndicator } from "~/components/ui/motion";
import { Popover, PopoverClose, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { observeResize } from "~/lib/observeResize";

import { isScheduleChildConversationId } from "../hubSelection.ts";
import { useBotvisText } from "../i18n.ts";
import type { BotSidebarStatusKind } from "./BotvisSidebarSection.logic.ts";
import { isActiveConversationStatus } from "./botLiveStatus.logic.ts";
import {
  computeTabStripOverflow,
  resolveHorizontalWheelDelta,
  type TabStripOverflowState,
} from "./BotConversationTabBar.logic.ts";

function ConversationTabStatusDot({
  status,
  label,
}: {
  readonly status: Exclude<BotSidebarStatusKind, "idle">;
  readonly label: string;
}) {
  if (status === "running" || status === "waiting") {
    const haloClass = status === "running" ? "bg-sky-400/75" : "bg-muted-foreground/50";
    const dotClass = status === "running" ? "bg-sky-500" : "bg-muted-foreground";
    return (
      <span
        aria-label={label}
        className="relative inline-flex size-3 shrink-0 items-center justify-center"
      >
        {status === "running" ? (
          <span
            className={`absolute inline-flex size-2 rounded-full opacity-75 motion-safe:animate-ping ${haloClass}`}
          />
        ) : null}
        <span className={`relative inline-flex size-2 rounded-full ${dotClass}`} />
      </span>
    );
  }
  const dotClass = status === "attention" ? "bg-amber-500" : "bg-emerald-500";
  return (
    <span aria-label={label} className="inline-flex size-3 shrink-0 items-center justify-center">
      <span className={`inline-flex size-2 rounded-full ${dotClass}`} />
    </span>
  );
}

const INITIAL_OVERFLOW: TabStripOverflowState = {
  canScrollLeft: false,
  canScrollRight: false,
  isOverflowing: false,
};

interface BotConversationTabBarProps {
  readonly conversations: ReadonlyArray<Conversation>;
  readonly hiddenConversations?: ReadonlyArray<Conversation> | undefined;
  readonly selectedConversationId: string | null;
  readonly isDraftConversation: boolean;
  readonly conversationStatusById: ReadonlyMap<string, BotSidebarStatusKind>;
  readonly onSelectConversation: (conversationId: string) => void;
  readonly onCloseConversation: (conversationId: string) => void;
  readonly onOpenNewChat: () => void;
  readonly onCloseNewChat: () => void;
}

export function BotConversationTabBar({
  conversations,
  hiddenConversations = [],
  selectedConversationId,
  isDraftConversation,
  conversationStatusById,
  onSelectConversation,
  onCloseConversation,
  onOpenNewChat,
  onCloseNewChat,
}: BotConversationTabBarProps) {
  const gt = useGT();
  const t = useBotvisText();
  const availableRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const tablistRef = useRef<HTMLDivElement | null>(null);
  const [overflow, setOverflow] = useState<TabStripOverflowState>(INITIAL_OVERFLOW);

  const syncOverflow = useCallback(() => {
    const el = viewportRef.current;
    const available = availableRef.current;
    const list = tablistRef.current;
    if (!el || !available || !list) return;
    const next = computeTabStripOverflow({
      scrollLeft: el.scrollLeft,
      scrollWidth: list.offsetWidth,
      availableWidth: available.clientWidth,
      clientWidth: el.clientWidth,
    });
    setOverflow((prev) =>
      prev.canScrollLeft === next.canScrollLeft &&
      prev.canScrollRight === next.canScrollRight &&
      prev.isOverflowing === next.isOverflowing
        ? prev
        : next,
    );
  }, []);

  const revealActiveTab = useCallback(() => {
    const viewport = viewportRef.current;
    const active = tablistRef.current?.querySelector<HTMLElement>('[data-conv-tab="active"]');
    if (!viewport || !active) return;
    const left = active.offsetLeft;
    const right = left + active.offsetWidth;
    if (left < viewport.scrollLeft || active.offsetWidth > viewport.clientWidth) {
      viewport.scrollLeft = left;
    } else if (right > viewport.scrollLeft + viewport.clientWidth) {
      viewport.scrollLeft = right - viewport.clientWidth;
    }
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the selected tab visible when navigation changes outside the strip
  useLayoutEffect(() => {
    if (isDraftConversation || selectedConversationId) revealActiveTab();
    syncOverflow();
  }, [selectedConversationId, isDraftConversation, revealActiveTab, syncOverflow]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observe the actual tab widths and handle non-passive wheel input
  useLayoutEffect(() => {
    const el = viewportRef.current;
    const available = availableRef.current;
    const list = tablistRef.current;
    if (!el || !available || !list) return;

    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey || el.scrollWidth <= el.clientWidth) return;
      const delta = resolveHorizontalWheelDelta(event);
      if (delta === null) return;
      event.preventDefault();
      el.scrollLeft += delta;
    };

    // The menu changes the viewport width. Defer layout writes past ResizeObserver delivery.
    let frame = 0;
    const stopResize = observeResize([available, el, list], () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        revealActiveTab();
        syncOverflow();
      });
    });
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      stopResize();
      el.removeEventListener("wheel", handleWheel);
    };
  }, [revealActiveTab, syncOverflow]);

  const resolveStatusLabel = (convStatus: BotSidebarStatusKind): string | null =>
    convStatus === "running"
      ? t("Session running", "会话处理中")
      : convStatus === "waiting"
        ? t("Session waiting", "会话等待中")
        : convStatus === "attention"
          ? t("Needs attention", "待处理")
          : convStatus === "unread"
            ? t("New completed reply", "有新的已完成结果")
            : null;

  const tabs = conversations.map((conv, index) => {
    const child = isScheduleChildConversationId(conv.id);
    const status = conversationStatusById.get(conv.id) ?? "idle";
    const label = resolveStatusLabel(status);
    const Icon = child ? CalendarClockIcon : MessageSquareIcon;
    const canClose = (index > 0 || child) && !isActiveConversationStatus(status);
    return {
      id: conv.id,
      title: conv.title,
      active: !isDraftConversation && conv.id === selectedConversationId,
      status,
      icon:
        status !== "idle" && label ? (
          <ConversationTabStatusDot status={status} label={label} />
        ) : (
          <Icon className="size-3 shrink-0 opacity-70" />
        ),
      select: () => onSelectConversation(conv.id),
      close: canClose ? () => onCloseConversation(conv.id) : undefined,
      closeLabel: gt("Close tab {title}", { title: conv.title }),
    };
  });
  if (isDraftConversation) {
    tabs.push({
      id: "__draft__",
      title: gt("New Chat"),
      active: true,
      status: "idle",
      icon: <MessageSquareIcon className="size-3 shrink-0 opacity-70" />,
      select: onOpenNewChat,
      close: conversations.length > 0 ? onCloseNewChat : undefined,
      closeLabel: gt("Close new chat tab"),
    });
  }

  const hiddenEntries = hiddenConversations.map((conv) => {
    const child = isScheduleChildConversationId(conv.id);
    const status = conversationStatusById.get(conv.id) ?? "idle";
    const label = resolveStatusLabel(status);
    const Icon = child ? CalendarClockIcon : MessageSquareIcon;
    return {
      id: conv.id,
      title: conv.title,
      status,
      icon:
        status !== "idle" && label ? (
          <ConversationTabStatusDot status={status} label={label} />
        ) : (
          <Icon className="size-3 shrink-0 opacity-70" />
        ),
      select: () => onSelectConversation(conv.id),
    };
  });

  const showConversationMenu = overflow.isOverflowing || hiddenEntries.length > 0;
  const totalConversationCount = tabs.length + hiddenEntries.length;
  const hasHiddenUnread = hiddenEntries.some((entry) => entry.status === "unread");

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <div ref={availableRef} className="flex min-w-0 items-center gap-1">
        <div className="relative min-w-0">
          <div
            ref={viewportRef}
            onScroll={syncOverflow}
            className="overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [-webkit-app-region:no-drag]"
          >
            <div
              ref={tablistRef}
              role="tablist"
              aria-label={gt("Bot conversations")}
              className="relative isolate flex w-max items-center gap-1"
            >
              <SlidingTabIndicator variant="accent" activeSelector='[data-conv-tab="active"]' />
              {tabs.map((tab) => (
                <div
                  key={tab.id}
                  data-conversation-status={tab.status}
                  data-conv-tab={tab.active ? "active" : undefined}
                  className={`relative z-1 inline-flex max-w-[12.5rem] shrink-0 items-center rounded-md text-xs transition-colors ${
                    tab.active
                      ? "bg-accent font-medium text-foreground in-[[data-sliding-indicator-ready]]:bg-transparent"
                      : tab.status === "unread"
                        ? "font-medium text-foreground/90 hover:bg-accent/50 hover:text-foreground"
                        : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                  }`}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab.active}
                    onClick={tab.select}
                    className={`inline-flex min-w-0 items-center gap-1.5 py-1 pl-2.5 ${tab.close ? "pr-1" : "pr-2.5"}`}
                  >
                    {tab.icon}
                    <span className="truncate">{tab.title}</span>
                  </button>
                  {tab.close ? (
                    <button
                      type="button"
                      aria-label={tab.closeLabel}
                      onClick={tab.close}
                      className="mr-1 inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-70 transition-opacity hover:bg-background/70 hover:text-foreground hover:opacity-100"
                    >
                      <XIcon className="size-2.5" />
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
          {overflow.canScrollLeft ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 z-10 w-4 bg-linear-to-r from-background to-transparent"
            />
          ) : null}
          {overflow.canScrollRight ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 z-10 w-4 bg-linear-to-l from-background to-transparent"
            />
          ) : null}
        </div>

        {showConversationMenu ? (
          <Popover>
            <PopoverTrigger
              render={
                <Button
                  size="xs"
                  variant="ghost-muted"
                  className="[-webkit-app-region:no-drag]"
                  aria-label={t("All conversation tabs", "全部会话标签")}
                >
                  <ChevronDownIcon className="size-3.5" />
                  <span className="tabular-nums">{totalConversationCount}</span>
                  {hasHiddenUnread ? (
                    <span
                      aria-hidden="true"
                      className="inline-flex size-1.5 shrink-0 rounded-full bg-emerald-500"
                    />
                  ) : null}
                </Button>
              }
            />
            <PopoverPopup align="end" padding="none" width="sm">
              <div className="max-h-72 overflow-y-auto p-1">
                {tabs.map((tab) => (
                  <div
                    key={tab.id}
                    className={`flex items-center gap-1 rounded-md text-xs transition-colors ${
                      tab.active
                        ? "bg-accent font-medium text-foreground"
                        : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                    }`}
                  >
                    <PopoverClose
                      onClick={() => {
                        tab.select();
                        if (tab.active) revealActiveTab();
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-2 pr-1 text-left"
                    >
                      {tab.icon}
                      <span className="min-w-0 flex-1 truncate">{tab.title}</span>
                      {tab.active ? <CheckIcon className="size-3 shrink-0" /> : null}
                    </PopoverClose>
                    {tab.close ? (
                      <button
                        type="button"
                        aria-label={tab.closeLabel}
                        onClick={tab.close}
                        className="mr-1 inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-60 transition-opacity hover:bg-background/70 hover:text-foreground hover:opacity-100"
                      >
                        <XIcon className="size-3" />
                      </button>
                    ) : null}
                  </div>
                ))}
                {hiddenEntries.length > 0 ? (
                  <div className="mt-1 border-t border-border/60 pt-1">
                    <div className="flex items-center justify-between px-2 py-1 text-[10.5px] font-medium text-muted-foreground">
                      <span>{t("Hidden & schedule sessions", "已隐藏与定时会话")}</span>
                      <span className="font-mono tabular-nums">{hiddenEntries.length}</span>
                    </div>
                    {hiddenEntries.map((entry) => (
                      <PopoverClose
                        key={entry.id}
                        onClick={entry.select}
                        className={`flex w-full items-center gap-2 rounded-md py-1.5 px-2 text-left text-xs transition-colors ${
                          entry.status === "unread"
                            ? "font-medium text-foreground/90 hover:bg-accent/60 hover:text-foreground"
                            : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                        }`}
                      >
                        {entry.icon}
                        <span className="min-w-0 flex-1 truncate">{entry.title}</span>
                      </PopoverClose>
                    ))}
                  </div>
                ) : null}
              </div>
            </PopoverPopup>
          </Popover>
        ) : null}
      </div>

      <Button
        size="icon-xs"
        variant="ghost"
        className="shrink-0 [-webkit-app-region:no-drag]"
        aria-label={gt("New Chat")}
        onClick={onOpenNewChat}
      >
        <PlusIcon className="size-3.5" />
      </Button>
    </div>
  );
}
