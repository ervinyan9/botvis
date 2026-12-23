import type {
  BotProfile,
  BotProjectActionProposal,
  ConversationMessage,
  InboxTask,
  MemoryProposal,
  ProjectInstance,
  QuickCommandProposal,
  Schedule,
  Task,
  ThreadBotvisContextResponse,
  ThreadTurnEnrichment,
} from "@botvis/contracts";
import type { MessageId, RunId, ChatAttachment, OrchestrationV2Run } from "@t3tools/contracts";
import type { TimelineEntry } from "~/session-logic";
import type { ChatMessage } from "~/types";
import type {
  ExperimentalWebComposerRecipient,
  ExperimentalWebThreadActionContext,
} from "~/product/WebFeature";

import type { BotRosterItem } from "../api.ts";
import { isPendingInboxProposal } from "../contracts.ts";
import type { BotvisLocale } from "../i18n.ts";
import { extractConversationIdFromHostThreadId } from "../scheduledTasksAdapter.ts";
import { extractMessageProjectAction } from "./BotProjectActionDialog.tsx";
import { extractTaskSessionTarget } from "./BotTaskStatusBar.logic.ts";
import {
  loadMentionUsage,
  rankBotCandidates,
  rankProjectCandidates,
  type MentionRankingContext,
} from "./mentionRanking.logic.ts";
import { isInternalBotvisChatProject } from "./projectIdentity.logic.ts";

const BOTVIS_MESSAGE_ID_PREFIX = "botvis:msg:";
const BOTVIS_ATTEMPT_SUFFIX_RE = /:a\d+$/;

export function isBotModeThreadId(threadId: string | null | undefined): boolean {
  return (
    typeof threadId === "string" &&
    threadId.startsWith("botvis:") &&
    !threadId.startsWith("botvis:task:")
  );
}

export function normalizeBotvisMessageIdCandidates(id: string | null | undefined): string[] {
  const trimmed = typeof id === "string" ? id.trim() : "";
  if (!trimmed) return [];

  const candidates = new Set<string>([trimmed]);
  const stripPrefix = (value: string) =>
    value.startsWith(BOTVIS_MESSAGE_ID_PREFIX)
      ? value.slice(BOTVIS_MESSAGE_ID_PREFIX.length)
      : value;

  const withoutPrefix = stripPrefix(trimmed);
  if (withoutPrefix) {
    candidates.add(withoutPrefix);
    candidates.add(`${BOTVIS_MESSAGE_ID_PREFIX}${withoutPrefix}`);
  }

  const withoutAttempt = withoutPrefix.replace(BOTVIS_ATTEMPT_SUFFIX_RE, "");
  if (withoutAttempt && withoutAttempt !== withoutPrefix) {
    candidates.add(withoutAttempt);
    candidates.add(`${BOTVIS_MESSAGE_ID_PREFIX}${withoutAttempt}`);
  }

  return Array.from(candidates);
}

function dedupeStrings(values: ReadonlyArray<string>): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const val of values) {
    if (!val || seen.has(val)) continue;
    seen.add(val);
    result.push(val);
  }
  return result;
}

function dedupeByKey<T>(items: ReadonlyArray<T>, getKey: (item: T) => string): T[] {
  const map = new Map<string, T>();
  for (const item of items) {
    map.set(getKey(item), item);
  }
  return Array.from(map.values());
}

function mergeTurnEnrichments(
  enrichments: ReadonlyArray<ThreadTurnEnrichment>,
): ThreadTurnEnrichment | null {
  if (enrichments.length === 0) return null;
  if (enrichments.length === 1) return enrichments[0] ?? null;

  const base = enrichments[enrichments.length - 1]!;
  const citations = dedupeByKey(
    enrichments.flatMap((entry) => entry.citations ?? []),
    (c) => `${c.scope}:${c.id}`,
  );
  const ontologyHighlights = dedupeByKey(
    enrichments.flatMap((entry) => entry.ontologyHighlights ?? []),
    (h) => h.entityId,
  );
  const projectHints = dedupeByKey(
    enrichments.flatMap((entry) => entry.projectHints ?? []),
    (hint) => hint.id,
  );
  const memoryProposalIds = dedupeStrings(
    enrichments.flatMap((entry) => entry.memoryProposalIds ?? []),
  );
  const autoRecordedMemoryIds = dedupeStrings(
    enrichments.flatMap((entry) => entry.autoRecordedMemoryIds ?? []),
  );
  const dispatchedTaskIds = dedupeStrings(
    enrichments.flatMap((entry) => entry.dispatchedTaskIds ?? []),
  );
  const quickCommandProposalIds = dedupeStrings(
    enrichments.flatMap((entry) => entry.quickCommandProposalIds ?? []),
  );
  const referencedProjectIds = dedupeStrings(
    enrichments.flatMap((entry) => entry.referencedProjectIds ?? []),
  );

  let choiceCard = null as ThreadTurnEnrichment["choiceCard"];
  let formCard = null as ThreadTurnEnrichment["formCard"];
  let systemReleaseCard = null as ThreadTurnEnrichment["systemReleaseCard"];
  const actionEntry =
    enrichments.findLast(
      ({ projectAction }) =>
        projectAction?.status === "confirmed" || projectAction?.status === "cancelled",
    ) ?? enrichments.findLast((entry) => entry.projectAction);
  let quickCommandProposal = null as ThreadTurnEnrichment["quickCommandProposal"];
  let proposedPlanMarkdown = null as ThreadTurnEnrichment["proposedPlanMarkdown"];
  for (const entry of enrichments) {
    if (entry.choiceCard) choiceCard = entry.choiceCard;
    if (entry.formCard) formCard = entry.formCard;
    if (entry.systemReleaseCard) systemReleaseCard = entry.systemReleaseCard;
    if (entry.quickCommandProposal) quickCommandProposal = entry.quickCommandProposal;
    if (entry.proposedPlanMarkdown) proposedPlanMarkdown = entry.proposedPlanMarkdown;
  }

  return {
    threadId: base.threadId,
    messageId: actionEntry?.messageId ?? base.messageId,
    botId: base.botId,
    projectId: base.projectId,
    createdAt: enrichments[0]!.createdAt,
    updatedAt: base.updatedAt,
    ...(choiceCard ? { choiceCard } : {}),
    ...(formCard ? { formCard } : {}),
    ...(systemReleaseCard ? { systemReleaseCard } : {}),
    ...(actionEntry ? { projectAction: actionEntry.projectAction } : {}),
    ...(quickCommandProposal ? { quickCommandProposal } : {}),
    ...(proposedPlanMarkdown ? { proposedPlanMarkdown } : {}),
    ...(citations.length > 0 ? { citations } : {}),
    ...(ontologyHighlights.length > 0 ? { ontologyHighlights } : {}),
    ...(projectHints.length > 0 ? { projectHints } : {}),
    ...(memoryProposalIds.length > 0 ? { memoryProposalIds } : {}),
    ...(autoRecordedMemoryIds.length > 0 ? { autoRecordedMemoryIds } : {}),
    ...(dispatchedTaskIds.length > 0 ? { dispatchedTaskIds } : {}),
    ...(quickCommandProposalIds.length > 0 ? { quickCommandProposalIds } : {}),
    ...(referencedProjectIds.length > 0 ? { referencedProjectIds } : {}),
  };
}

export interface FindTurnEnrichmentInput {
  readonly legacyMessageId?: string | undefined;
  readonly enrichments: ReadonlyArray<ThreadTurnEnrichment>;
  readonly messageId: string;
  readonly runId?: string | null | undefined;
  readonly runs?: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "userMessageId">> | undefined;
}

// A single immutable response backs all virtualized rows, including rows remounted on scroll.
const positionsByEnrichments = new WeakMap<
  ReadonlyArray<ThreadTurnEnrichment>,
  Map<string, number[]>
>();

function enrichmentPositions(enrichments: ReadonlyArray<ThreadTurnEnrichment>) {
  let index = positionsByEnrichments.get(enrichments);
  if (index) return index;
  index = new Map<string, number[]>();
  for (const [position, entry] of enrichments.entries()) {
    for (const id of normalizeBotvisMessageIdCandidates(entry.messageId)) {
      const positions = index.get(id);
      if (positions) positions.push(position);
      else index.set(id, [position]);
    }
  }
  positionsByEnrichments.set(enrichments, index);
  return index;
}

export function findTurnEnrichmentForMessage(
  input: FindTurnEnrichmentInput,
): ThreadTurnEnrichment | null {
  const { enrichments, messageId, legacyMessageId, runId, runs } = input;
  if (enrichments.length === 0) return null;
  const index = enrichmentPositions(enrichments);
  const directIds = normalizeBotvisMessageIdCandidates(messageId);
  if (legacyMessageId) directIds.push(legacyMessageId);
  const userId = runId ? runs?.find((run) => run.id === runId)?.userMessageId : null;

  // Aliases can hit the same entry. Preserve response order within each group and apply
  // direct assistant updates last, even when an entry also matches the user turn.
  const direct = new Set<number>();
  for (const id of directIds) {
    for (const position of index.get(id) ?? []) direct.add(position);
  }
  const fromRun = new Set<number>();
  for (const id of normalizeBotvisMessageIdCandidates(userId)) {
    for (const position of index.get(id) ?? []) {
      if (!direct.has(position)) fromRun.add(position);
    }
  }
  if (!direct.size && !fromRun.size) return null;
  const inOrder = (positions: Set<number>) =>
    [...positions].sort((a, b) => a - b).map((position) => enrichments[position]!);
  return mergeTurnEnrichments([...inOrder(fromRun), ...inOrder(direct)]);
}

interface LegacyMessageIndex {
  readonly byMessage: Map<string, number>;
  readonly byActionRun: Map<string, number>;
}

const legacyIndexes = new WeakMap<ReadonlyArray<ConversationMessage>, LegacyMessageIndex>();

export function findLegacyFooterMessage(
  context: ThreadBotvisContextResponse,
  messageId: string,
  runId: string | null,
) {
  const { legacyMessages, turnEnrichments } = context;
  if (!legacyMessages.length) return null;
  let index = legacyIndexes.get(legacyMessages);
  if (!index) {
    const byMessage = new Map<string, number>();
    const byActionRun = new Map<string, number>();
    for (const [position, message] of legacyMessages.entries()) {
      const hostId = message.metadata?.hostMessageId;
      if (!byMessage.has(message.id)) byMessage.set(message.id, position);
      if (typeof hostId === "string" && !byMessage.has(hostId)) byMessage.set(hostId, position);
      if (
        !hostId &&
        message.runId &&
        message.metadata?.projectAction &&
        !byActionRun.has(message.runId)
      ) {
        byActionRun.set(message.runId, position);
      }
    }
    index = { byMessage, byActionRun };
    legacyIndexes.set(legacyMessages, index);
  }
  const direct = index.byMessage.get(messageId);
  const action = runId ? index.byActionRun.get(runId) : undefined;
  // Old replies can be linked by run alone. As with a direct match, the first record wins.
  if (
    action !== undefined &&
    (direct === undefined || action < direct) &&
    turnEnrichments.some((entry) => entry.messageId === messageId && entry.projectAction)
  ) {
    return legacyMessages[action] ?? null;
  }
  return direct === undefined ? null : (legacyMessages[direct] ?? null);
}

export interface LinkedEnrichmentTaskItem {
  readonly task: Task;
  readonly childTasks: ReadonlyArray<Task>;
  readonly targetKind: "bot" | "project";
  readonly targetLabel: string;
}

export interface TaskNavigationOriginContext {
  readonly isBotMode?: boolean | undefined;
  readonly botId?: string | null | undefined;
  readonly conversationId?: string | null | undefined;
  readonly threadId?: string | null | undefined;
}

export type ResolvedTaskNavigationTarget =
  | {
      readonly kind: "bot";
      readonly botId: string;
      readonly conversationId: string | null;
    }
  | {
      readonly kind: "thread";
      readonly threadId: string;
    }
  | {
      readonly kind: "drawer";
      readonly taskId: string;
    };

export function resolveTaskTargetBotId(task: Task): string | null {
  const metaTargetBotId =
    typeof task.metadata?.targetBotId === "string" && task.metadata.targetBotId.trim().length > 0
      ? task.metadata.targetBotId.trim()
      : null;
  if (metaTargetBotId) return metaTargetBotId;
  return typeof task.assignedBotId === "string" && task.assignedBotId.trim().length > 0
    ? task.assignedBotId.trim()
    : null;
}

export function resolveTaskTargetDisplay(input: {
  readonly task: Task;
  readonly childTasks?: ReadonlyArray<Task> | undefined;
  readonly botsById: ReadonlyMap<string, Pick<BotProfile, "id" | "name">>;
  readonly projectsById: ReadonlyMap<string, Pick<ProjectInstance, "id" | "name">>;
}): { readonly targetKind: "bot" | "project"; readonly targetLabel: string } {
  const { task, botsById, projectsById } = input;
  const childTasks = input.childTasks ?? [];
  const targetBotId = resolveTaskTargetBotId(task);
  const bot = targetBotId ? botsById.get(targetBotId) : undefined;
  const primaryProject = task.primaryProjectId
    ? projectsById.get(task.primaryProjectId)
    : undefined;
  const sessionTarget = extractTaskSessionTarget(toInboxTask(task));

  const targetsBotSession =
    sessionTarget?.kind === "conversation" ||
    (sessionTarget?.kind === "thread" &&
      extractConversationIdFromHostThreadId(sessionTarget.threadId) !== null) ||
    (typeof task.metadata?.targetBotId === "string" && task.metadata.targetBotId.trim().length > 0);

  if (targetsBotSession && bot) {
    return { targetKind: "bot", targetLabel: bot.name };
  }

  const targetsProjectSession =
    (sessionTarget?.kind === "thread" &&
      extractConversationIdFromHostThreadId(sessionTarget.threadId) === null) ||
    (task.scope === "project" && primaryProject !== undefined);

  if (targetsProjectSession) {
    return {
      targetKind: "project",
      targetLabel:
        primaryProject?.name ??
        (childTasks.length > 0 ? `${childTasks.length} projects` : task.scope),
    };
  }

  if (task.scope === "portfolio" && childTasks.length > 0) {
    return {
      targetKind: "project",
      targetLabel: `${childTasks.length} projects`,
    };
  }

  if (bot) {
    return { targetKind: "bot", targetLabel: bot.name };
  }

  return {
    targetKind: "project",
    targetLabel:
      primaryProject?.name ??
      (childTasks.length > 0 ? `${childTasks.length} projects` : task.scope),
  };
}

export function resolveTaskNavigationTarget(
  task: Task,
  current?: TaskNavigationOriginContext,
): ResolvedTaskNavigationTarget {
  if (isPendingInboxProposal(task)) {
    return { kind: "drawer", taskId: task.id };
  }
  const sessionTarget = extractTaskSessionTarget(toInboxTask(task));
  const targetBotId =
    (sessionTarget?.kind === "conversation" ? sessionTarget.botId : null) ??
    resolveTaskTargetBotId(task);
  const isSameBotConversation = (botId: string, conversationId: string | null) =>
    Boolean(
      current?.isBotMode &&
      current.botId === botId &&
      (conversationId === null || current.conversationId === conversationId),
    );

  if (sessionTarget?.kind === "conversation") {
    if (targetBotId) {
      if (isSameBotConversation(targetBotId, sessionTarget.conversationId)) {
        return { kind: "drawer", taskId: task.id };
      }
      return {
        kind: "bot",
        botId: targetBotId,
        conversationId: sessionTarget.conversationId,
      };
    }
    return { kind: "drawer", taskId: task.id };
  }

  if (sessionTarget?.kind === "thread") {
    const convIdFromThread = extractConversationIdFromHostThreadId(sessionTarget.threadId);
    if (convIdFromThread && targetBotId) {
      if (isSameBotConversation(targetBotId, convIdFromThread)) {
        return { kind: "drawer", taskId: task.id };
      }
      return {
        kind: "bot",
        botId: targetBotId,
        conversationId: convIdFromThread,
      };
    }
    if (!current?.isBotMode && current?.threadId === sessionTarget.threadId) {
      return { kind: "drawer", taskId: task.id };
    }
    return {
      kind: "thread",
      threadId: sessionTarget.threadId,
    };
  }

  if (task.scope === "bot" && targetBotId) {
    const fallbackConvId =
      typeof task.sourceConversationId === "string" && task.sourceConversationId.trim().length > 0
        ? task.sourceConversationId.trim()
        : null;
    if (!isSameBotConversation(targetBotId, fallbackConvId)) {
      return {
        kind: "bot",
        botId: targetBotId,
        conversationId: fallbackConvId,
      };
    }
  }

  return { kind: "drawer", taskId: task.id };
}

export function resolveLinkedTasksForEnrichment(input: {
  readonly enrichment: ThreadTurnEnrichment | null;
  readonly tasks: ReadonlyArray<Task>;
  readonly botsById: ReadonlyMap<string, Pick<BotProfile, "id" | "name">>;
  readonly projectsById: ReadonlyMap<string, Pick<ProjectInstance, "id" | "name">>;
}): LinkedEnrichmentTaskItem[] {
  const ids = input.enrichment?.dispatchedTaskIds ?? [];
  if (ids.length === 0 || input.tasks.length === 0) return [];

  const tasksById = new Map<string, Task>();
  for (const task of input.tasks) {
    tasksById.set(task.id, task);
  }

  const seen = new Set<string>();
  const resolved: LinkedEnrichmentTaskItem[] = [];
  for (const taskId of ids) {
    if (!taskId || seen.has(taskId)) continue;
    const task = tasksById.get(taskId);
    if (!task) continue;
    seen.add(taskId);

    const childTasks = input.tasks.filter((candidate) => candidate.parentTaskId === task.id);
    const { targetKind, targetLabel } = resolveTaskTargetDisplay({
      task,
      childTasks,
      botsById: input.botsById,
      projectsById: input.projectsById,
    });

    resolved.push({
      task,
      childTasks,
      targetKind,
      targetLabel,
    });
  }
  return resolved;
}

export interface PendingThreadProjectAction {
  readonly messageId: string;
  readonly scrollTargetMessageId?: string | undefined;
  readonly proposal: BotProjectActionProposal;
}

export interface ThreadOverlaySummary {
  readonly tasks: ReadonlyArray<Task>;
  readonly pendingApprovalsCount: number;
  readonly pendingMemoryProposals: ReadonlyArray<MemoryProposal>;
  readonly pendingQuickCommandProposals: ReadonlyArray<QuickCommandProposal>;
  readonly pendingProjectActions: ReadonlyArray<PendingThreadProjectAction>;
  readonly citationCount: number;
}

export function summarizeThreadOverlayContext(
  context: ThreadBotvisContextResponse | null,
  messages?: readonly {
    readonly id: string;
    readonly role: string;
    readonly runId?: string | null | undefined;
  }[],
): ThreadOverlaySummary {
  if (!context) {
    return {
      tasks: [],
      pendingApprovalsCount: 0,
      pendingMemoryProposals: [],
      pendingQuickCommandProposals: [],
      pendingProjectActions: [],
      citationCount: 0,
    };
  }

  const pendingMemoryProposals = context.memoryProposals.filter((p) => p.status === "pending");
  const pendingQuickCommandProposals = context.quickCommandProposals.filter(
    (p) => p.status === "pending",
  );
  const pendingApprovalsCount = context.approvals.filter((a) => a.status === "pending").length;

  const actions = new Map<string, PendingThreadProjectAction>();
  const replyByRun = new Map<string, string>();
  const replyByHostId = new Map<string, string>();
  for (const legacy of context.legacyMessages) {
    const proposal = extractMessageProjectAction(legacy.metadata);
    if (!proposal) continue;
    const hostId =
      typeof legacy.metadata?.hostMessageId === "string" &&
      legacy.metadata.hostMessageId.trim().length > 0
        ? legacy.metadata.hostMessageId.trim()
        : undefined;
    actions.set(legacy.id, {
      messageId: legacy.id,
      scrollTargetMessageId: hostId ?? legacy.id,
      proposal,
    });
    if (hostId) replyByHostId.set(hostId, legacy.id);
    else if (legacy.runId) replyByRun.set(legacy.runId, legacy.id);
  }
  // Older Bot replies only carry the run ID linking them to the host assistant message.
  if (replyByRun.size > 0) {
    for (const message of messages ?? []) {
      if (message.role !== "assistant" || !message.runId) continue;
      const id = replyByRun.get(message.runId);
      if (id) {
        replyByHostId.set(message.id, id);
        const existing = actions.get(id);
        if (existing) {
          actions.set(id, { ...existing, scrollTargetMessageId: message.id });
        }
      }
    }
  }
  const citationKeys = new Set<string>();
  const ontologyKeys = new Set<string>();

  for (const enrichment of context.turnEnrichments) {
    for (const citation of enrichment.citations ?? []) {
      citationKeys.add(`${citation.scope}:${citation.id}`);
    }
    for (const highlight of enrichment.ontologyHighlights ?? []) {
      ontologyKeys.add(highlight.entityId);
    }
    if (enrichment.projectAction) {
      const { messageId, projectAction: proposal } = enrichment;
      const key = replyByHostId.get(messageId) ?? messageId.replace(/^botvis:msg:/, "");
      const prior = actions.get(key);
      if (!prior || prior.proposal.status === "pending") {
        actions.set(key, {
          messageId,
          scrollTargetMessageId: prior?.scrollTargetMessageId ?? messageId,
          proposal,
        });
      }
    }
  }

  return {
    tasks: context.tasks,
    pendingApprovalsCount,
    pendingMemoryProposals,
    pendingQuickCommandProposals,
    pendingProjectActions: [...actions.values()].filter(
      ({ proposal }) => proposal.status === "pending",
    ),
    citationCount: citationKeys.size + ontologyKeys.size,
  };
}

export function hasProjectThreadOverlayContent(
  context: ThreadBotvisContextResponse | null,
): boolean {
  const summary = summarizeThreadOverlayContext(context);
  return (
    summary.tasks.length > 0 ||
    summary.pendingApprovalsCount > 0 ||
    summary.pendingMemoryProposals.length > 0 ||
    summary.pendingQuickCommandProposals.length > 0 ||
    summary.citationCount > 0
  );
}

export function filterUnmigratedLegacyMessages(input: {
  readonly legacyMessages: ReadonlyArray<ConversationMessage>;
  readonly serverMessages: ReadonlyArray<{
    readonly id: string;
    readonly role?: string | undefined;
    readonly text?: string | undefined;
  }>;
  readonly serverRuns?: ReadonlyArray<{ readonly id: string }> | undefined;
}): ConversationMessage[] {
  if (input.legacyMessages.length === 0) return [];

  const serverMessageIds = new Set<string>();
  const serverUserTexts = new Set<string>();
  for (const msg of input.serverMessages) {
    for (const candidate of normalizeBotvisMessageIdCandidates(msg.id)) {
      serverMessageIds.add(candidate);
    }
    if (msg.role === "user" && typeof msg.text === "string") {
      const normalized = msg.text.trim();
      if (normalized.length > 0) {
        serverUserTexts.add(normalized);
      }
    }
  }

  const serverRunIds = new Set<string>((input.serverRuns ?? []).map((run) => String(run.id)));

  return input.legacyMessages.filter((msg) => {
    const status = typeof msg.metadata?.status === "string" ? msg.metadata.status : null;
    if (status === "steered") return false;

    const hostMessageId =
      typeof msg.metadata?.hostMessageId === "string" ? msg.metadata.hostMessageId.trim() : "";
    if (
      hostMessageId &&
      normalizeBotvisMessageIdCandidates(hostMessageId).some((c) => serverMessageIds.has(c))
    ) {
      return false;
    }

    if (normalizeBotvisMessageIdCandidates(msg.id).some((c) => serverMessageIds.has(c))) {
      return false;
    }

    const legacyRunId = typeof msg.metadata?.runId === "string" ? msg.metadata.runId.trim() : "";
    if (legacyRunId && serverRunIds.has(legacyRunId)) {
      return false;
    }

    const bodyText = (msg.content ?? msg.contentRef ?? "").trim();
    if (msg.senderType === "user" && bodyText.length > 0 && serverUserTexts.has(bodyText)) {
      return false;
    }

    if (!bodyText && msg.senderType === "bot" && (status === "pending" || status === "running")) {
      return false;
    }

    return true;
  });
}

function normalizeLegacyAttachments(
  metadata: Record<string, unknown> | null | undefined,
): ReadonlyArray<ChatAttachment> | undefined {
  const raw = metadata?.attachments;
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const valid = raw.filter(
    (item): item is ChatAttachment =>
      Boolean(item) &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      typeof (item as Record<string, unknown>).id === "string" &&
      typeof (item as Record<string, unknown>).type === "string",
  );
  return valid.length > 0 ? valid : undefined;
}

export function convertLegacyMessagesToTimelineEntries(
  legacyMessages: ReadonlyArray<ConversationMessage>,
): TimelineEntry[] {
  return legacyMessages.map((msg) => {
    const role: ChatMessage["role"] =
      msg.senderType === "user" ? "user" : msg.senderType === "system" ? "system" : "assistant";
    const text = msg.content ?? msg.contentRef ?? "";
    const runIdRaw = typeof msg.metadata?.runId === "string" ? msg.metadata.runId.trim() : "";
    const attachments = normalizeLegacyAttachments(msg.metadata);
    const message: ChatMessage = {
      id: msg.id as MessageId,
      role,
      text,
      runId: runIdRaw ? (runIdRaw as RunId) : null,
      streaming: false,
      createdAt: msg.createdAt,
      updatedAt: msg.createdAt,
      ...(attachments ? { attachments } : {}),
    };
    return {
      id: `botvis-legacy:${msg.id}`,
      kind: "message" as const,
      createdAt: msg.createdAt,
      message,
    };
  });
}

export function toInboxTask(task: Task): InboxTask {
  return {
    ...task,
    isRead: true,
    readAt: null,
    linkedProjectIds: task.primaryProjectId ? [task.primaryProjectId] : [],
    childCount: 0,
    activeRunCount: 0,
    pendingApprovalCount: 0,
  };
}

export function convertTasksToInboxTasks(tasks: ReadonlyArray<Task>): InboxTask[] {
  return tasks.map(toInboxTask);
}

export interface BuildBotvisComposerRecipientsInput {
  readonly threadId: string | null;
  readonly currentProjectId?: string | null | undefined;
  readonly currentProjectWorkspaceRoot?: string | null | undefined;
  readonly currentBotId?: string | null | undefined;
  readonly bots: ReadonlyArray<BotRosterItem>;
  readonly projects: ReadonlyArray<ProjectInstance>;
  readonly managedProjectIds?: ReadonlySet<string> | null | undefined;
  readonly schedules?: ReadonlyArray<Schedule> | undefined;
  readonly locale: BotvisLocale;
  readonly botIcon?: ExperimentalWebComposerRecipient["icon"];
  readonly getBotIcon?: (bot: BotRosterItem) => ExperimentalWebComposerRecipient["icon"];
  readonly projectIcon?: ExperimentalWebComposerRecipient["icon"];
  readonly getProjectIcon?: (project: ProjectInstance) => ExperimentalWebComposerRecipient["icon"];
  readonly scheduleIcon?: ExperimentalWebComposerRecipient["icon"];
  readonly openBot: (bot: BotRosterItem, ctx: ExperimentalWebThreadActionContext) => void;
  readonly openProject: (project: ProjectInstance, ctx: ExperimentalWebThreadActionContext) => void;
  readonly openSchedule?: (schedule: Schedule, ctx: ExperimentalWebThreadActionContext) => void;
}

function isSameProject(
  project: ProjectInstance,
  currentProjectId: string | null | undefined,
  currentWorkspaceRoot: string | null | undefined,
): boolean {
  if (currentProjectId && project.id === currentProjectId) return true;
  const trimmedRoot = currentWorkspaceRoot?.trim();
  if (!trimmedRoot) return false;
  return project.workspaceRoot === trimmedRoot || project.realPath === trimmedRoot;
}

export function buildBotvisComposerRecipients(
  input: BuildBotvisComposerRecipientsInput,
): ExperimentalWebComposerRecipient[] {
  const isBotMode = isBotModeThreadId(input.threadId);
  const recipients: ExperimentalWebComposerRecipient[] = [];
  const emptyActivity = new Map<string, number>();
  const rankingContext: MentionRankingContext = {
    usage: loadMentionUsage(),
    tasks: [],
    conversations: [],
    now: Date.now(),
  };

  const uniqueEnabledBots: BotRosterItem[] = [];
  const seenBotIds = new Set<string>();
  for (const bot of input.bots) {
    if (!bot.enabled || seenBotIds.has(bot.id)) continue;
    if (isBotMode && input.currentBotId && bot.id === input.currentBotId) continue;
    seenBotIds.add(bot.id);
    uniqueEnabledBots.push(bot);
  }
  const rankedBots = rankBotCandidates(uniqueEnabledBots, rankingContext, emptyActivity);

  for (const { bot } of rankedBots) {
    const description =
      input.locale === "zh"
        ? "提及此 Bot 协作或同步任务"
        : "Mention this Bot to collaborate or delegate";
    const icon = input.getBotIcon?.(bot) ?? input.botIcon;

    recipients.push({
      id: `botvis-bot:${bot.id}`,
      name: bot.name,
      description,
      group: "bot",
      searchTerms: [bot.id],
      ...(icon ? { icon } : {}),
      behavior: "inline-mention",
      send: async () => ({ repliesHere: true }),
      open: (ctx) => input.openBot(bot, ctx),
    });
  }

  const uniqueActiveProjects: ProjectInstance[] = [];
  const seenProjectIds = new Set<string>();
  for (const project of input.projects) {
    if (
      project.status !== "active" ||
      seenProjectIds.has(project.id) ||
      isInternalBotvisChatProject(project)
    ) {
      continue;
    }
    seenProjectIds.add(project.id);
    uniqueActiveProjects.push(project);
  }

  const buildProjectSearchTerms = (project: ProjectInstance): string[] => {
    const terms = new Set<string>();
    if (project.id) terms.add(project.id);
    for (const alias of project.aliases ?? []) {
      if (alias.trim()) terms.add(alias.trim());
    }
    const dirName = (project.workspaceRoot || project.realPath || "")
      .split(/[\\/]/)
      .filter(Boolean)
      .at(-1);
    if (dirName) terms.add(dirName);
    return Array.from(terms);
  };

  const managedSet = isBotMode ? input.managedProjectIds : null;
  const availableProjects: ProjectInstance[] = [];
  const unmanagedProjects: ProjectInstance[] = [];
  for (const project of uniqueActiveProjects) {
    if (
      !isBotMode &&
      isSameProject(project, input.currentProjectId, input.currentProjectWorkspaceRoot)
    ) {
      continue;
    }
    if (managedSet && !managedSet.has(project.id)) {
      unmanagedProjects.push(project);
    } else {
      availableProjects.push(project);
    }
  }

  const pushProjects = (projects: ProjectInstance[], disabledReason?: string) => {
    for (const { project } of rankProjectCandidates(projects, rankingContext, emptyActivity)) {
      const icon = input.getProjectIcon?.(project) ?? input.projectIcon;
      recipients.push({
        id: `botvis-project:${project.id}`,
        name: project.name,
        description: project.workspaceRoot || project.realPath,
        group: "project",
        searchTerms: buildProjectSearchTerms(project),
        ...(icon ? { icon } : {}),
        behavior: "inline-mention",
        ...(disabledReason ? { disabled: true, disabledReason } : {}),
        send: async () => ({ repliesHere: true }),
        open: (ctx) => input.openProject(project, ctx),
      });
    }
  };
  pushProjects(availableProjects);
  if (isBotMode) {
    pushProjects(
      unmanagedProjects,
      input.locale === "zh"
        ? "当前项目不属于当前 Bot 管辖"
        : "This project is not managed by the current Bot",
    );

    const uniqueSchedules: Schedule[] = [];
    const seenScheduleIds = new Set<string>();
    for (const schedule of input.schedules ?? []) {
      if (!schedule.id || !schedule.name.trim() || seenScheduleIds.has(schedule.id)) continue;
      seenScheduleIds.add(schedule.id);
      uniqueSchedules.push(schedule);
    }
    const sortSchedules = (list: Schedule[]) =>
      list.sort(
        (left, right) =>
          Number(right.enabled) - Number(left.enabled) ||
          right.updatedAt.localeCompare(left.updatedAt),
      );
    const ownedSchedules = sortSchedules(
      uniqueSchedules.filter(
        (schedule) => !input.currentBotId || schedule.botId === input.currentBotId,
      ),
    );
    const unmanagedSchedules = sortSchedules(
      uniqueSchedules.filter(
        (schedule) => Boolean(input.currentBotId) && schedule.botId !== input.currentBotId,
      ),
    );
    const unmanagedScheduleReason =
      input.locale === "zh"
        ? "当前定时任务不属于当前 Bot 管辖"
        : "This schedule is not managed by the current Bot";
    const pushScheduleRecipient = (schedule: Schedule, disabled: boolean) => {
      const statusLabel =
        input.locale === "zh"
          ? schedule.enabled
            ? "定时任务 · 已启用"
            : "定时任务 · 已暂停"
          : schedule.enabled
            ? "Schedule · Enabled"
            : "Schedule · Paused";
      const description = schedule.cron ? `${statusLabel} (${schedule.cron})` : statusLabel;
      recipients.push({
        id: `botvis-schedule:${schedule.id}`,
        name: schedule.name,
        description,
        group: "schedule",
        searchTerms: [
          schedule.id,
          schedule.cron,
          ...(schedule.timezone ? [schedule.timezone] : []),
          "schedule",
          "cron",
          "定时任务",
        ],
        ...(input.scheduleIcon ? { icon: input.scheduleIcon } : {}),
        behavior: "inline-mention",
        ...(disabled ? { disabled: true, disabledReason: unmanagedScheduleReason } : {}),
        send: async () => ({ repliesHere: true }),
        open: (ctx) => input.openSchedule?.(schedule, ctx),
      });
    };
    for (const schedule of ownedSchedules) {
      pushScheduleRecipient(schedule, false);
    }
    for (const schedule of unmanagedSchedules) {
      pushScheduleRecipient(schedule, true);
    }
  }

  return recipients;
}
