import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CalendarClockIcon,
  CheckCheckIcon,
  FileArchiveIcon,
  HistoryIcon,
  MessageSquareIcon,
  SearchIcon,
} from "lucide-react";
import type { Conversation } from "@botvis/contracts";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";

import { useBotvisApi } from "../context/BotvisContext.tsx";
import { isScheduleChildConversationId } from "../hubSelection.ts";
import { useBotvisText } from "../i18n.ts";
import type { BotSidebarStatusKind } from "./BotvisSidebarSection.logic.ts";
import { isActiveConversationStatus } from "./botLiveStatus.logic.ts";

type HistoryFilter = "all" | "direct" | "scheduled" | "archived";

export interface BotConversationHistoryDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly botId: string;
  readonly botName: string;
  readonly primaryConversationId: string | null;
  readonly conversationStatusById: ReadonlyMap<string, BotSidebarStatusKind>;
  readonly onOpenConversation: (conversation: Conversation) => void;
  readonly onArchiveConversation: (conversationId: string) => Promise<void> | void;
  readonly onUnarchiveConversation: (conversationId: string) => Promise<void> | void;
  readonly onClearReadConversations?: (
    conversationIds: ReadonlyArray<string>,
  ) => Promise<void> | void;
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const date = new Date(ms);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString([], {
    ...(sameYear ? {} : { year: "numeric" }),
    month: "short",
    day: "numeric",
  });
}

export function BotConversationHistoryDialog({
  open,
  onOpenChange,
  botId,
  botName,
  primaryConversationId,
  conversationStatusById,
  onOpenConversation,
  onArchiveConversation,
  onUnarchiveConversation,
  onClearReadConversations,
}: BotConversationHistoryDialogProps) {
  const api = useBotvisApi();
  const t = useBotvisText();
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<Conversation[]>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const loadHistory = useCallback(async () => {
    try {
      const list = await api.listConversations({
        botId,
        includeArchived: true,
        limit: 500,
      });
      setItems(list);
      setLoadedKey(botId);
    } catch {
      // Keep prior items on transient fetch error.
    }
  }, [api, botId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches full archived+active conversation history when the dialog opens
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void api
      .listConversations({
        botId,
        includeArchived: true,
        limit: 500,
      })
      .then((list) => {
        if (cancelled) return;
        setItems(list);
        setLoadedKey(botId);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [api, botId, open]);

  const loading = open && loadedKey !== botId;

  const counts = useMemo(() => {
    let direct = 0;
    let scheduled = 0;
    let archived = 0;
    for (const conv of items) {
      if (conv.archivedAt) archived += 1;
      if (isScheduleChildConversationId(conv.id)) scheduled += 1;
      else direct += 1;
    }
    return { all: items.length, direct, scheduled, archived };
  }, [items]);

  const clearableIds = useMemo(() => {
    return items
      .filter((conv) => {
        if (conv.archivedAt) return false;
        if (conv.id === primaryConversationId) return false;
        const status = conversationStatusById.get(conv.id) ?? "idle";
        return status === "idle";
      })
      .map((conv) => conv.id);
  }, [conversationStatusById, items, primaryConversationId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((conv) => {
      if (filter === "direct" && isScheduleChildConversationId(conv.id)) return false;
      if (filter === "scheduled" && !isScheduleChildConversationId(conv.id)) return false;
      if (filter === "archived" && !conv.archivedAt) return false;
      if (q) {
        const hay = `${conv.title} ${conv.compactedSummary ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [filter, items, query]);

  const handleArchive = async (convId: string) => {
    setBusyId(convId);
    try {
      await onArchiveConversation(convId);
      await loadHistory();
    } finally {
      setBusyId(null);
    }
  };

  const handleUnarchive = async (convId: string) => {
    setBusyId(convId);
    try {
      await onUnarchiveConversation(convId);
      await loadHistory();
    } finally {
      setBusyId(null);
    }
  };

  const handleClearRead = async () => {
    if (!onClearReadConversations || clearableIds.length === 0) return;
    setBulkBusy(true);
    try {
      await onClearReadConversations(clearableIds);
      await loadHistory();
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <div className="flex items-center justify-between gap-2 pr-6">
            <div className="flex items-center gap-2">
              <HistoryIcon className="size-4 text-muted-foreground" />
              <DialogTitle>
                {t(`${botName} Conversation History`, `${botName} · 全部历史会话`)}
              </DialogTitle>
            </div>
            {onClearReadConversations && clearableIds.length > 0 ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={bulkBusy}
                onClick={() => void handleClearRead()}
              >
                <CheckCheckIcon className="size-3.5" />
                <span>
                  {t(`Archive read (${clearableIds.length})`, `归档已读（${clearableIds.length}）`)}
                </span>
              </Button>
            ) : null}
          </div>
          <DialogDescription>
            {t(
              "Browse direct chats, scheduled runs, archived sessions, and compacted cold summaries.",
              "浏览普通会话、定时任务会话、已归档记录以及超期压缩保留的摘要。",
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2.5 border-b border-border/60 px-6 pb-3">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("Search title or summary...", "搜索标题或压缩摘要...")}
              className="h-8 w-full rounded-md border border-input bg-background pr-3 pl-8 text-xs text-foreground placeholder:text-muted-foreground focus:ring-1 focus:ring-ring focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: "all", label: t("All", "全部"), count: counts.all },
                { id: "direct", label: t("Direct", "普通"), count: counts.direct },
                { id: "scheduled", label: t("Scheduled", "定时"), count: counts.scheduled },
                { id: "archived", label: t("Archived", "已归档"), count: counts.archived },
              ] as const
            ).map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors ${
                    active
                      ? "bg-accent font-medium text-foreground"
                      : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className="font-mono text-[10.5px] tabular-nums opacity-75">
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <DialogPanel className="max-h-[58vh] space-y-1.5 overflow-y-auto pt-3">
          {loading && items.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              {t("Loading conversation history...", "正在加载历史会话...")}
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              {t("No matching conversations.", "暂无匹配的会话记录。")}
            </div>
          ) : (
            filtered.map((conv) => {
              const isSchedule = isScheduleChildConversationId(conv.id);
              const isArchived = Boolean(conv.archivedAt);
              const isCompacted = Boolean(conv.compactedAt);
              const isPrimary = conv.id === primaryConversationId;
              const status = conversationStatusById.get(conv.id) ?? "idle";
              const canArchive = !isArchived && !isPrimary && !isActiveConversationStatus(status);
              const Icon = isCompacted
                ? FileArchiveIcon
                : isSchedule
                  ? CalendarClockIcon
                  : MessageSquareIcon;
              return (
                <div
                  key={conv.id}
                  className="group flex items-start gap-2 rounded-lg border border-border/60 bg-card/40 px-3 py-2.5 transition-colors hover:border-border hover:bg-accent/35"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onOpenConversation(conv);
                      onOpenChange(false);
                    }}
                    className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                  >
                    <Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-foreground">
                          {conv.title}
                        </span>
                        {isPrimary ? (
                          <span className="shrink-0 rounded bg-accent px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {t("Main", "主会话")}
                          </span>
                        ) : null}
                        {isCompacted ? (
                          <span className="shrink-0 rounded bg-amber-500/12 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                            {t("Compacted summary", "已压缩摘要")}
                          </span>
                        ) : isArchived ? (
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {t("Archived", "已归档")}
                          </span>
                        ) : null}
                      </div>
                      {conv.compactedSummary ? (
                        <p className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                          {conv.compactedSummary}
                        </p>
                      ) : null}
                      <div className="text-[10.5px] text-muted-foreground/80">
                        {formatShortDate(conv.updatedAt || conv.createdAt)}
                        {conv.archivedAt
                          ? ` · ${t("Archived", "归档于")} ${formatShortDate(conv.archivedAt)}`
                          : ""}
                      </div>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    {isArchived ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        disabled={busyId === conv.id}
                        aria-label={t("Restore conversation", "恢复会话")}
                        onClick={() => void handleUnarchive(conv.id)}
                      >
                        <ArchiveRestoreIcon className="size-3.5" />
                        <span>{t("Restore", "恢复")}</span>
                      </Button>
                    ) : canArchive ? (
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        disabled={busyId === conv.id}
                        aria-label={t("Archive conversation", "归档会话")}
                        onClick={() => void handleArchive(conv.id)}
                      >
                        <ArchiveIcon className="size-3.5" />
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
