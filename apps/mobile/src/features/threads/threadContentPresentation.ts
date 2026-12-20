import { type EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import type { EnvironmentThreadStatus } from "@t3tools/client-runtime/state/threads";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export type ThreadContentPresentation =
  | { readonly kind: "ready" }
  | { readonly kind: "loading" }
  | {
      readonly kind: "unavailable";
      readonly title: string;
      readonly detail: string;
    };

export function projectThreadContentPresentation(input: {
  readonly hasDetail: boolean;
  readonly detailError: string | null;
  readonly detailDeleted: boolean;
  readonly connectionState: EnvironmentConnectionPhase;
  readonly resolve?: MessageResolver;
}): ThreadContentPresentation {
  const resolve = input.resolve ?? m;
  if (input.hasDetail) {
    return { kind: "ready" };
  }
  if (input.detailDeleted) {
    return {
      kind: "unavailable",
      title: resolve(msg("Thread unavailable")),
      detail: resolve(msg("This thread was deleted or is no longer available.")),
    };
  }
  if (input.detailError !== null) {
    return {
      kind: "unavailable",
      title: resolve(msg("Could not load conversation")),
      detail: input.detailError,
    };
  }
  if (
    input.connectionState === "connected" ||
    input.connectionState === "connecting" ||
    input.connectionState === "reconnecting"
  ) {
    return { kind: "loading" };
  }
  return {
    kind: "unavailable",
    title: resolve(msg("Messages not cached")),
    detail: resolve(msg("Reconnect this environment to load the conversation.")),
  };
}

export const THREAD_FEED_LOADING_SHOW_DELAY_MS = 150;

export type ThreadFeedLoadingDelayState = {
  readonly key: string;
  readonly startedAt: number | null;
};

export function isThreadFeedWaitingForContent(input: {
  readonly presentationKind: ThreadContentPresentation["kind"];
  readonly presentedFeedLength: number;
  readonly hasWorktreeSetup: boolean;
  readonly hasActiveWork: boolean;
  readonly settling: boolean;
}): boolean {
  const loadingEmptyFeed =
    input.presentationKind === "loading" &&
    input.presentedFeedLength === 0 &&
    !input.hasWorktreeSetup &&
    !input.hasActiveWork;
  return loadingEmptyFeed || input.settling;
}

export function stepThreadFeedLoadingDelay(
  state: ThreadFeedLoadingDelayState | null,
  input: {
    readonly key: string;
    readonly waiting: boolean;
  },
  now: () => number,
): ThreadFeedLoadingDelayState {
  if (!input.waiting) {
    if (state !== null && state.key === input.key && state.startedAt === null) return state;
    return { key: input.key, startedAt: null };
  }
  if (state !== null && state.key === input.key && state.startedAt !== null) {
    return state;
  }
  return { key: input.key, startedAt: now() };
}

export function threadFeedLoadingDeadline(
  state: ThreadFeedLoadingDelayState,
  delayMs: number = THREAD_FEED_LOADING_SHOW_DELAY_MS,
): number | null {
  return state.startedAt === null ? null : state.startedAt + delayMs;
}

export function threadSyncStatusLabel(
  status: EnvironmentThreadStatus,
  presentation: ThreadContentPresentation["kind"],
  resolve: MessageResolver = m,
): string | null {
  if (status !== "empty" && status !== "cached" && status !== "synchronizing") return null;
  if (presentation === "ready") return resolve(msg("Syncing messages…"));
  return presentation === "loading" ? resolve(msg("Loading messages…")) : null;
}
