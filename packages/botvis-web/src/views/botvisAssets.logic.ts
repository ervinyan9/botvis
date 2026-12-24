import type { Conversation } from "@botvis/contracts";

import type { BotRosterItem } from "../api.ts";
import {
  type BotvisLocale,
  localizeBuiltInBotDescription,
  localizeBuiltInBotRoleLabel,
} from "../i18n.ts";

export const RECENT_ASSET_CONVERSATIONS_LIMIT = 6;
export const SEARCH_ASSET_CONVERSATIONS_LIMIT = 40;

export function getConversationActivityTimestamp(
  conversation: Pick<Conversation, "lastMessageAt" | "updatedAt" | "createdAt">,
): number {
  const candidates = [conversation.lastMessageAt, conversation.updatedAt, conversation.createdAt];
  for (const iso of candidates) {
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (!Number.isNaN(ms)) return ms;
  }
  return 0;
}

export function sortConversationsByRecency(
  conversations: ReadonlyArray<Conversation>,
): Conversation[] {
  return [...conversations].sort((a, b) => {
    const activityDiff = getConversationActivityTimestamp(b) - getConversationActivityTimestamp(a);
    if (activityDiff !== 0) return activityDiff;
    const updatedDiff = Date.parse(b.updatedAt || "0") - Date.parse(a.updatedAt || "0");
    if (!Number.isNaN(updatedDiff) && updatedDiff !== 0) return updatedDiff;
    return a.id.localeCompare(b.id);
  });
}

function tokenizeQuery(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

export interface FilterAssetConversationsInput {
  readonly conversations: ReadonlyArray<Conversation>;
  readonly botId?: string | undefined;
  readonly query: string;
  readonly selectedConversationId: string;
  readonly botNameById?: ReadonlyMap<string, string> | undefined;
  readonly recentLimit?: number | undefined;
  readonly searchLimit?: number | undefined;
}

export interface FilterAssetConversationsResult {
  readonly mode: "recent" | "search";
  readonly items: Conversation[];
  readonly totalCount: number;
  readonly totalMatchedCount: number;
  readonly hiddenCount: number;
  readonly selectedConversation: Conversation | null;
  readonly selectedOutsideRecent: Conversation | null;
}

export function filterAssetConversations(
  input: FilterAssetConversationsInput,
): FilterAssetConversationsResult {
  const recentLimit = input.recentLimit ?? RECENT_ASSET_CONVERSATIONS_LIMIT;
  const searchLimit = input.searchLimit ?? SEARCH_ASSET_CONVERSATIONS_LIMIT;

  const scoped = sortConversationsByRecency(
    input.botId
      ? input.conversations.filter((conversation) => conversation.botId === input.botId)
      : input.conversations,
  );

  const selectedConversation =
    input.selectedConversationId !== "all"
      ? (scoped.find((conversation) => conversation.id === input.selectedConversationId) ?? null)
      : null;

  const tokens = tokenizeQuery(input.query);
  if (tokens.length === 0) {
    const items = scoped.slice(0, recentLimit);
    const selectedInRecent =
      selectedConversation !== null &&
      items.some((conversation) => conversation.id === selectedConversation.id);
    return {
      mode: "recent",
      items,
      totalCount: scoped.length,
      totalMatchedCount: scoped.length,
      hiddenCount: Math.max(0, scoped.length - items.length),
      selectedConversation,
      selectedOutsideRecent: selectedInRecent ? null : selectedConversation,
    };
  }

  const normalizedQuery = input.query.trim().toLowerCase();
  const matched = scoped
    .map((conversation) => {
      const titleLower = conversation.title.toLowerCase();
      const botName = conversation.botId ? (input.botNameById?.get(conversation.botId) ?? "") : "";
      const haystack = [
        titleLower,
        botName.toLowerCase(),
        (conversation.lastMessagePreview ?? "").toLowerCase(),
        conversation.id.toLowerCase(),
      ].join("\n");

      if (!tokens.every((token) => haystack.includes(token))) {
        return null;
      }

      const rank = titleLower.startsWith(normalizedQuery)
        ? 0
        : titleLower.includes(normalizedQuery)
          ? 1
          : 2;

      return { conversation, rank };
    })
    .filter((entry): entry is { conversation: Conversation; rank: number } => entry !== null)
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return (
        getConversationActivityTimestamp(b.conversation) -
        getConversationActivityTimestamp(a.conversation)
      );
    })
    .map((entry) => entry.conversation);

  const items = matched.slice(0, searchLimit);
  return {
    mode: "search",
    items,
    totalCount: scoped.length,
    totalMatchedCount: matched.length,
    hiddenCount: Math.max(0, matched.length - items.length),
    selectedConversation,
    selectedOutsideRecent: null,
  };
}

export function filterAssetPickerBots(
  bots: ReadonlyArray<BotRosterItem>,
  query: string,
  locale: BotvisLocale,
): BotRosterItem[] {
  const tokens = tokenizeQuery(query);
  if (tokens.length === 0) {
    return [...bots];
  }

  return bots.filter((bot) => {
    const roleLabel = localizeBuiltInBotRoleLabel(bot.customRoleLabel, locale) ?? "";
    const description = localizeBuiltInBotDescription(bot.description, locale) ?? "";
    const haystack = [bot.name, roleLabel, description, ...(bot.tags ?? []), bot.id]
      .join("\n")
      .toLowerCase();

    return tokens.every((token) => haystack.includes(token));
  });
}

export function resolveConversationFilterAfterBotChange(
  currentConversationId: string,
  nextBotId: string | undefined,
  conversations: ReadonlyArray<Pick<Conversation, "id" | "botId">>,
): string {
  if (currentConversationId === "all" || !nextBotId) {
    return currentConversationId;
  }
  const match = conversations.find((conversation) => conversation.id === currentConversationId);
  return match && match.botId === nextBotId ? currentConversationId : "all";
}
