import type { Task } from "@botvis/contracts";
import {
  isOrchestrationV2WorkActive,
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type EnvironmentId,
} from "@t3tools/contracts";
import type { ExtractedSubagentActivity } from "@t3tools/shared/subagentSteps";
import { useState } from "react";
import { ParallelSubagentRunCard } from "~/components/chat/ParallelSubagentRunCard";
import type { ParallelBranchModel } from "~/components/chat/ParallelSubagentRunCard.logic";
import { useLiveThreadSessionSnapshots } from "~/components/chat/TimelineV2EventRow";
import { toastManager } from "~/components/ui/toast";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useBotvisText } from "../i18n.ts";
import { canRetryTask } from "../taskActions.ts";
import {
  mapTaskStatusToTurnItemStatus,
  readTaskMetadataNumber,
  readTaskMetadataSteps,
  readTaskMetadataString,
  type ParallelDispatchedSessionGroup,
} from "./BotvisDispatchedSessionsCard.logic.ts";

export function BotvisDispatchedSessionsCard(props: {
  readonly environmentId: EnvironmentId;
  readonly parentThreadId: ThreadId;
  readonly group: ParallelDispatchedSessionGroup;
  readonly canOperateThread: boolean;
  readonly retryingTaskId: string | null;
  readonly onOpenTaskConversation: (task: Task) => void;
  readonly onRetryTask: (taskId: string) => void;
}) {
  const t = useBotvisText();
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const [stopping, setStopping] = useState(false);

  const liveTargets = props.group.items.flatMap(({ task }) => {
    const targetThreadId = readTaskMetadataString(task.metadata, "threadId");
    const baseStatus = mapTaskStatusToTurnItemStatus(task.status);
    if (!targetThreadId || !isOrchestrationV2WorkActive(baseStatus)) return [];
    return [[task.id, ThreadId.make(targetThreadId)] as const];
  });

  const liveSnapshots = useLiveThreadSessionSnapshots(props.environmentId, liveTargets);

  const liveActivityById = new Map<string, ExtractedSubagentActivity>();
  const branches: ReadonlyArray<ParallelBranchModel> = props.group.items.map(
    ({ task, targetKind, targetLabel }) => {
      const targetThreadIdRaw = readTaskMetadataString(task.metadata, "threadId");
      const childThreadId = targetThreadIdRaw ? ThreadId.make(targetThreadIdRaw) : null;
      const live = liveSnapshots.get(task.id);
      if (live) {
        liveActivityById.set(task.id, live.activity);
      }

      const taskStatus = mapTaskStatusToTurnItemStatus(task.status);
      // Once the dispatcher marks a task terminal, keep terminal; while active, prefer live orchestrator run status.
      const status = isOrchestrationV2WorkActive(taskStatus)
        ? (live?.status ?? taskStatus)
        : taskStatus;

      const persistedResult =
        readTaskMetadataString(task.metadata, "fullResult") ??
        readTaskMetadataString(task.metadata, "resultSummary") ??
        readTaskMetadataString(task.metadata, "error");
      const modelLabel = readTaskMetadataString(task.metadata, "model") ?? undefined;
      const instanceRaw = readTaskMetadataString(task.metadata, "instanceId");
      const providerInstanceId =
        instanceRaw && /^[a-zA-Z][a-zA-Z0-9_-]*$/u.test(instanceRaw)
          ? ProviderInstanceId.make(instanceRaw)
          : ProviderInstanceId.make("claude-default");

      const botId =
        targetKind === "bot"
          ? (task.assignedBotId ?? readTaskMetadataString(task.metadata, "targetBotId"))
          : null;
      const botConversationId =
        readTaskMetadataString(task.metadata, "targetConversationId") ??
        task.sourceConversationId ??
        null;

      return {
        id: task.id,
        subagentId: NodeId.make(task.id),
        threadId: props.parentThreadId,
        childThreadId,
        providerInstanceId,
        driver: ProviderDriverKind.make("claudeAgent"),
        title: task.title,
        prompt: task.description?.trim() || undefined,
        modelLabel,
        targetLabel,
        targetKind,
        ...(botId
          ? {
              botContext: {
                botId,
                conversationId: botConversationId,
                botName: targetLabel,
              },
            }
          : {}),
        status,
        startedAt: live?.startedAt ?? task.createdAt,
        completedAt: isOrchestrationV2WorkActive(status)
          ? null
          : (live?.completedAt ?? task.completedAt ?? task.updatedAt),
        result: persistedResult ?? live?.result ?? null,
        recentSteps: readTaskMetadataSteps(task.metadata),
        toolCallCount: readTaskMetadataNumber(task.metadata, "toolCallCount"),
        totalTokens: readTaskMetadataNumber(task.metadata, "totalTokens"),
        onOpen: () => props.onOpenTaskConversation(task),
        ...(canRetryTask(task)
          ? {
              onRetry: () => props.onRetryTask(task.id),
              retrying: props.retryingTaskId === task.id,
            }
          : {}),
      };
    },
  );

  const activeChildThreads = branches.filter(
    (branch): branch is ParallelBranchModel & { readonly childThreadId: ThreadId } =>
      isOrchestrationV2WorkActive(branch.status) && branch.childThreadId !== null,
  );

  const handleStopAll = async () => {
    if (stopping || activeChildThreads.length === 0 || !props.canOperateThread) return;
    setStopping(true);
    const results = await Promise.all(
      activeChildThreads.map((branch) =>
        interruptTurn({
          environmentId: props.environmentId,
          input: { threadId: branch.childThreadId },
        }),
      ),
    );
    setStopping(false);
    if (results.some((result) => result._tag === "Failure")) {
      toastManager.add({
        type: "error",
        title: t("Could not stop session", "无法停止子会话"),
      });
    }
  };

  return (
    <ParallelSubagentRunCard
      branches={branches}
      environmentId={props.environmentId}
      liveActivityById={liveActivityById}
      presentation="sessions"
      goalLabel={props.group.goalLabel}
      canStop={props.canOperateThread && activeChildThreads.length > 0}
      stopping={stopping}
      onStopAll={() => void handleStopAll()}
    />
  );
}
