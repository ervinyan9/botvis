import { BotSettingsList } from "./BotSettingsList.tsx";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  getSilentScheduleOccurrenceIds,
  getSilentScheduleTaskIds,
  subscribeSilentScheduleTargets,
} from "@t3tools/client-runtime/state/task-run-badges";
import {
  ArrowUpRightIcon,
  ExternalLinkIcon,
  LightbulbIcon,
  ListTodoIcon,
  RefreshCwIcon,
  SparklesIcon,
} from "lucide-react";
import type { Conversation, InboxTask, ProjectInstance } from "@botvis/contracts";

import { Tooltip, TooltipTrigger, TooltipPopup } from "~/components/ui/tooltip";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  makeBotSessionNavKey,
  makeThreadSessionNavKey,
  pushSessionNavOrigin,
} from "~/state/sessionNavStack";

import type { BotRosterItem } from "../api.ts";
import {
  openBotvisTaskDrawer,
  setBotvisWorkspaceMode,
  useBotvisApi,
  useBotvisEnvironment,
  useBotvisRefreshEffect,
} from "../context/BotvisContext.tsx";
import { useBotvisLocale, useBotvisText } from "../i18n.ts";
import { formatLocalizedRelativeTime, sortInboxTasks } from "../sorting.ts";
import {
  filterBotTasks,
  getBotTaskProposalDisplay,
  summarizeBotTaskCounts,
  type BotTaskFilter,
} from "./BotTasksTab.logic.ts";
import { filterVisibleBotTasks } from "./BotTaskStatusBar.logic.ts";
import { extractTaskSessionTarget } from "./BotTaskStatusBar.tsx";
import { BotvisProjectIdentity } from "./BotvisProjectIdentity.tsx";
import { TaskStatusBadge } from "./StatusBadges.tsx";

type TaskFilter = BotTaskFilter;

export interface BotTasksTabProps {
  readonly bot: BotRosterItem;
  readonly tasks: ReadonlyArray<InboxTask>;
  readonly conversations: ReadonlyArray<Conversation>;
  readonly projects: ReadonlyArray<ProjectInstance>;
  readonly onOpenConversation?: (conversationId: string, botId?: string) => void;
}

export function BotTasksTab({
  bot,
  tasks,
  conversations,
  projects,
  onOpenConversation,
}: BotTasksTabProps) {
  const api = useBotvisApi();
  const t = useBotvisText();
  const locale = useBotvisLocale();
  const navigate = useNavigate();
  const primaryEnvironment = useBotvisEnvironment();

  const [activityTaskIds, setActivityTaskIds] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<TaskFilter>(() =>
    bot.needsAction > 0 ? "needs_action" : "all",
  );
  const [loading, setLoading] = useState(true);

  const loadActivity = useCallback(async () => {
    setLoading(true);
    try {
      const activity = await api.getBotActivity(bot.id);
      setActivityTaskIds(new Set(activity.tasks.map((task) => task.id)));
    } catch {
      // Fall back to direct task/conversation association.
    } finally {
      setLoading(false);
    }
  }, [api, bot.id]);

  useBotvisRefreshEffect(loadActivity);

  const botConversationIds = useMemo(
    () => new Set(conversations.filter((conv) => conv.botId === bot.id).map((conv) => conv.id)),
    [bot.id, conversations],
  );

  const projectMap = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects],
  );

  const silentTaskIds = useSyncExternalStore(
    subscribeSilentScheduleTargets,
    getSilentScheduleTaskIds,
    getSilentScheduleTaskIds,
  );
  const silentOccurrenceIds = useSyncExternalStore(
    subscribeSilentScheduleTargets,
    getSilentScheduleOccurrenceIds,
    getSilentScheduleOccurrenceIds,
  );

  const botTasks = useMemo(() => {
    const matched = tasks.filter(
      (task) =>
        task.assignedBotId === bot.id ||
        (task.sourceConversationId !== null &&
          task.sourceConversationId !== undefined &&
          botConversationIds.has(task.sourceConversationId)) ||
        activityTaskIds.has(task.id),
    );
    return sortInboxTasks(filterVisibleBotTasks(matched, { silentTaskIds, silentOccurrenceIds }));
  }, [activityTaskIds, bot.id, botConversationIds, silentOccurrenceIds, silentTaskIds, tasks]);

  const filteredTasks = useMemo(() => filterBotTasks(botTasks, filter), [botTasks, filter]);

  const { active: activeCount, needsAction: needsActionCount } = useMemo(
    () => summarizeBotTaskCounts(botTasks),
    [botTasks],
  );

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-muted p-1">
          {(
            [
              { id: "all", label: t(`All (${botTasks.length})`, `全部 (${botTasks.length})`) },
              { id: "active", label: t(`Active (${activeCount})`, `进行中 (${activeCount})`) },
              {
                id: "needs_action",
                label: t(`Needs Action (${needsActionCount})`, `待处理 (${needsActionCount})`),
              },
              { id: "done", label: t("Completed", "已完成") },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={filter === item.id}
              onClick={() => setFilter(item.id)}
              className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs tabular-nums transition-colors ${
                filter === item.id
                  ? "bg-background font-semibold text-foreground shadow-sm"
                  : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <Button size="xs" variant="outline" onClick={() => setBotvisWorkspaceMode("tasks")}>
            {t("All Tasks", "查看全部任务")}
            <ArrowUpRightIcon className="size-3.5" />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t("Refresh", "刷新")}
            disabled={loading}
            onClick={() => void loadActivity()}
          >
            <RefreshCwIcon className="size-3.5" />
          </Button>
        </div>
      </div>

      {loading && botTasks.length === 0 ? (
        <div className="py-10 text-center text-muted-foreground">
          {t("Loading tasks...", "正在加载任务...")}
        </div>
      ) : filteredTasks.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border py-12 text-center text-muted-foreground">
          <ListTodoIcon className="size-10 rounded-xl bg-sky-500/10 p-2.5 text-sky-700 dark:text-sky-300" />
          <p className="text-xs">
            {botTasks.length === 0
              ? t(
                  `No tasks assigned to ${bot.name} yet. Chat with ${bot.name} or dispatch across projects to create tasks.`,
                  `${bot.name} 暂无关联任务。在对话中发送指令或批量派发项目后，任务会显示在这里。`,
                )
              : t("No tasks match the current filter.", "当前筛选条件下没有任务。")}
          </p>
        </div>
      ) : (
        <BotSettingsList
          items={filteredTasks}
          key={filter}
          className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-background"
        >
          {(task) => {
            const linkedProjects = task.linkedProjectIds
              .map((projectId) => projectMap.get(projectId))
              .filter((project): project is ProjectInstance => Boolean(project));
            const proposalDisplay = getBotTaskProposalDisplay(task);
            const sessionTarget = extractTaskSessionTarget(task);
            const canOpenSession =
              sessionTarget !== null &&
              (sessionTarget.kind === "conversation"
                ? Boolean(onOpenConversation)
                : Boolean(primaryEnvironment?.environmentId));
            return (
              <div
                key={task.id}
                className="flex w-full flex-col @md:flex-row @md:items-center justify-between gap-2 px-4 py-3.5 transition-colors hover:bg-accent/40"
              >
                <Tooltip>
                  <TooltipTrigger
                    onClick={() => openBotvisTaskDrawer(task.id)}
                    className="min-w-0 flex-1 cursor-pointer space-y-1.5 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere text-[13px] font-semibold text-foreground">
                        {task.title}
                      </span>
                      {proposalDisplay ? (
                        <>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              proposalDisplay.kind === "finding"
                                ? "bg-sky-500/14 text-sky-700 dark:text-sky-300"
                                : "bg-amber-500/14 text-amber-700 dark:text-amber-300"
                            }`}
                          >
                            {proposalDisplay.kind === "finding" ? (
                              <LightbulbIcon className="size-3" />
                            ) : (
                              <SparklesIcon className="size-3" />
                            )}
                            {proposalDisplay.kind === "finding"
                              ? t("Finding", "洞察")
                              : t("Proposed Task", "任务提案")}
                          </span>
                          {proposalDisplay.pending ? (
                            <Badge
                              size="sm"
                              variant={proposalDisplay.kind === "finding" ? "info" : "warning"}
                            >
                              {proposalDisplay.kind === "finding"
                                ? t("Needs Review", "待查看")
                                : t("Action Needed", "待确认")}
                            </Badge>
                          ) : proposalDisplay.resolution ? (
                            <Badge size="sm" variant="secondary">
                              {proposalDisplay.resolution === "acknowledged"
                                ? t("Acknowledged", "已知悉")
                                : proposalDisplay.resolution === "accepted"
                                  ? t("Accepted", "已接受")
                                  : t("Dismissed", "已忽略")}
                            </Badge>
                          ) : null}
                        </>
                      ) : (
                        <>
                          <TaskStatusBadge status={task.status} />
                          {task.needsAction ? (
                            <Badge size="sm" variant="warning">
                              {t("Action Needed", "待确认")}
                            </Badge>
                          ) : null}
                        </>
                      )}
                    </div>
                    {task.description ? (
                      <p className="line-clamp-1 wrap-anywhere text-[11px] text-muted-foreground">
                        {task.description}
                      </p>
                    ) : null}
                    <div className="flex max-h-20 flex-wrap items-center gap-2 overflow-y-auto text-[11px] text-muted-foreground">
                      {linkedProjects.map((proj) => (
                        <BotvisProjectIdentity
                          key={proj.id}
                          project={proj}
                          maxTags={2}
                          iconClassName="size-3 shrink-0"
                          nameClassName="text-[11px] text-muted-foreground"
                        />
                      ))}
                      <time dateTime={task.updatedAt} className="tabular-nums">
                        {formatLocalizedRelativeTime(task.updatedAt, locale)}
                      </time>
                    </div>
                  </TooltipTrigger>
                  <TooltipPopup>
                    <div className="line-clamp-5 wrap-anywhere">{task.title}</div>
                    <div className="font-mono text-[11px]">{task.id}</div>
                  </TooltipPopup>
                </Tooltip>
                {canOpenSession && sessionTarget ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      const origin = {
                        kind: "bot" as const,
                        botId: bot.id,
                        conversationId: conversations[0]?.id ?? null,
                        title: bot.name,
                        ownerKind: "bot" as const,
                        ownerLabel: bot.name,
                      };
                      if (sessionTarget.kind === "conversation") {
                        const targetBotId = sessionTarget.botId ?? bot.id;
                        pushSessionNavOrigin(
                          origin,
                          makeBotSessionNavKey(targetBotId, sessionTarget.conversationId),
                        );
                        onOpenConversation?.(sessionTarget.conversationId, targetBotId);
                        return;
                      }
                      if (!primaryEnvironment?.environmentId) return;
                      pushSessionNavOrigin(
                        origin,
                        makeThreadSessionNavKey(
                          primaryEnvironment.environmentId,
                          sessionTarget.threadId,
                        ),
                      );
                      void navigate({
                        to: "/$environmentId/$threadId",
                        params: {
                          environmentId: primaryEnvironment.environmentId,
                          threadId: sessionTarget.threadId,
                        },
                      });
                    }}
                  >
                    <ExternalLinkIcon className="size-3" />
                    {proposalDisplay?.pending
                      ? t("Source Chat", "来源对话")
                      : t("Open Session", "进入会话")}
                  </Button>
                ) : null}
              </div>
            );
          }}
        </BotSettingsList>
      )}
    </div>
  );
}
