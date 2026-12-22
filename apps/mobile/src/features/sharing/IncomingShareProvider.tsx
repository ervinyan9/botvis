import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import * as Linking from "expo-linking";
import {
  EnvironmentId,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  type ThreadId,
} from "@t3tools/contracts";
import {
  clearSharedPayloads,
  getResolvedSharedPayloadsAsync,
  getSharedPayloads,
  type ResolvedSharePayload,
  type SharePayload,
} from "expo-sharing";
import { msg } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { CommonActions, StackActions } from "@react-navigation/native";

import { isIncomingOpenFileUrl, sharePayloadFromOpenFileUrl } from "./incoming-file-url";
import {
  buildIncomingShareDraft,
  isShareFileUriUnderOwnedRoots,
  selectIncomingShareAttachments,
  selectIncomingShareAttachmentsForServer,
  type IncomingShareDestination,
  type IncomingShareDraft,
} from "./incoming-share-model";
import { createIncomingSharePayloadReader } from "./incoming-share-native";
import { IncomingShareInbox } from "./incoming-share-inbox";
import { persistComposerAttachmentFile } from "../../lib/composerImages";
import { subscribeAppActive } from "../../lib/appState";
import { coalescedRun } from "../../lib/coalescedRun";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { selectWorkspaceDetail } from "../layout/workspace/workspace-detail-selection";
import { isDraftThreadRoute } from "../threads/thread-route-state";
import { makeIncomingShareImports } from "../threads/incomingShareImport";
import { liveNewTaskFlowKeys } from "../threads/new-task-flow-state";
import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";
import {
  getComposerDraftSnapshot,
  mergeComposerDraftContent,
  scheduleUnusedComposerAttachmentCleanup,
  undoComposerDraftMerge,
} from "../../state/use-composer-drafts";
import {
  EMPTY_INCOMING_SHARE_PRESENTATION_STATE,
  transitionIncomingSharePresentation,
} from "./incoming-share-presentation";
import {
  loadIncomingShareDrafts,
  removeIncomingShareDraft,
  writeIncomingShareDraft,
} from "./incoming-share-storage";

function receiveSharingEnabled(): boolean {
  if (Platform.OS === "android") {
    return true;
  }
  if (Platform.OS !== "ios") {
    return false;
  }
  return Constants.expoConfig?.extra?.iosPersonalTeamBuild !== true;
}

const readNativeSharedPayloads = createIncomingSharePayloadReader({
  platform: Platform.OS,
  readPayloads: getSharedPayloads,
});

// Holds file:// URLs delivered via OS "Open with" (primarily iOS Documents/Inbox handoffs).
let pendingOpenFilePayloads: SharePayload[] = [];

function enqueueOpenFileUrl(url: string): boolean {
  const payload = sharePayloadFromOpenFileUrl(url);
  if (!payload) {
    return false;
  }
  if (!pendingOpenFilePayloads.some((item) => item.value === payload.value)) {
    pendingOpenFilePayloads = [...pendingOpenFilePayloads, payload];
  }
  return true;
}

function getIncomingSharePayloads(): ReadonlyArray<SharePayload> {
  if (pendingOpenFilePayloads.length > 0) {
    return pendingOpenFilePayloads;
  }
  return readNativeSharedPayloads();
}

function clearIncomingSharePayloads(): void {
  if (pendingOpenFilePayloads.length > 0) {
    pendingOpenFilePayloads = [];
    return;
  }
  clearSharedPayloads();
}

async function resolvedPayloadsForFiles(): Promise<ReadonlyArray<ResolvedSharePayload>> {
  try {
    return await getResolvedSharedPayloadsAsync();
  } catch (error) {
    // Raw iOS copied file URLs remain usable; Android's File API can read content URIs when resolution fails.
    console.warn("[incoming-share] could not resolve shared file metadata", error);
    return [];
  }
}

async function incomingShareIdForPayloads(payloads: ReadonlyArray<SharePayload>): Promise<string> {
  const fingerprint = JSON.stringify(
    payloads.map((payload) => ({
      shareType: payload.shareType,
      mimeType: payload.mimeType ?? null,
      value: payload.value,
    })),
  );
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, fingerprint);
  return `share-${digest}`;
}

async function readBase64(uri: string): Promise<string> {
  const { File } = await import("expo-file-system");
  return new File(uri).base64();
}

async function readFileSize(uri: string): Promise<number | null> {
  const { File } = await import("expo-file-system");
  return new File(uri).size ?? null;
}

async function removeOwnedFile(uri: string): Promise<void> {
  if (!uri.startsWith("file:")) {
    return;
  }
  try {
    const { File, Paths } = await import("expo-file-system");
    // Delete only app-owned files; iOS open-in-place shares can reference the sender's original.
    const ownedRootUris = [
      Paths.document.uri,
      Paths.cache.uri,
      ...Object.values(Paths.appleSharedContainers ?? {}).map((directory) => directory.uri),
    ];
    if (!isShareFileUriUnderOwnedRoots(uri, ownedRootUris)) {
      return;
    }
    const file = new File(uri);
    if (file.exists) {
      file.delete();
    }
  } catch (error) {
    console.warn("[incoming-share] could not remove temporary shared file", error);
  }
}

async function removeReplayedPayloadFiles(payloads: ReadonlyArray<SharePayload>): Promise<void> {
  const uris = new Set<string>();
  for (const payload of payloads) {
    if (["image", "file", "audio", "video"].includes(payload.shareType)) {
      uris.add(payload.value);
    }
  }
  if (uris.size === 0) {
    return;
  }
  const resolvedPayloads = payloads.some((payload) =>
    ["file", "audio", "video"].includes(payload.shareType),
  )
    ? []
    : await resolvedPayloadsForFiles();
  for (const payload of resolvedPayloads) {
    if (["image", "file", "audio", "video"].includes(payload.shareType) && payload.contentUri) {
      uris.add(payload.contentUri);
    }
  }
  await Promise.all([...uris].map(removeOwnedFile));
}

// Share the queue across remounts so lifecycle notifications cannot ingest one handoff twice.
const incomingShareInbox = new IncomingShareInbox({
  loadDrafts: loadIncomingShareDrafts,
  writeDraft: writeIncomingShareDraft,
  removeDraft: removeIncomingShareDraft,
  getPayloads: getIncomingSharePayloads,
  clearPayloads: clearIncomingSharePayloads,
  buildDraft: async ({ payloads, id, createdAt }) => {
    const cleanupUris = new Set<string>();
    const persistedUris = new Set<string>();
    const hasGenericFilePayload = payloads.some((payload) =>
      ["file", "audio", "video"].includes(payload.shareType),
    );
    const resolvedPayloads =
      !hasGenericFilePayload && payloads.some((payload) => payload.shareType === "image")
        ? await resolvedPayloadsForFiles()
        : [];
    const draft = await buildIncomingShareDraft({
      payloads,
      resolvedPayloads,
      fileReader: {
        readBase64,
        persistFile: async (uri, name) => {
          const persistedUri = await persistComposerAttachmentFile(
            uri,
            name,
            PROVIDER_SEND_TURN_MAX_FILE_BYTES,
          );
          persistedUris.add(persistedUri);
          return persistedUri;
        },
        readSize: readFileSize,
        removeOwnedFile: (uri) => {
          cleanupUris.add(uri);
        },
      },
      id,
      createdAt,
    });
    return {
      draft,
      cleanup: async () => {
        await Promise.all([...cleanupUris].map(removeOwnedFile));
      },
      rollback: async () => {
        await Promise.all([...persistedUris].map(removeOwnedFile));
      },
    };
  },
  cleanupReplayedPayloads: removeReplayedPayloadFiles,
  idForPayloads: incomingShareIdForPayloads,
  now: () => new Date().toISOString(),
  onClearError: (error) => {
    console.warn("[incoming-share] could not acknowledge native payload", error);
  },
  onCleanupError: (error) => {
    console.warn("[incoming-share] could not remove temporary shared file", error);
  },
});

interface IncomingShareSnapshot {
  readonly drafts: ReadonlyArray<IncomingShareDraft>;
  readonly isLoading: boolean;
}

let snapshot: IncomingShareSnapshot = { drafts: [], isLoading: true };
const snapshotListeners = new Set<() => void>();
let presentation = EMPTY_INCOMING_SHARE_PRESENTATION_STATE;

function publish(drafts: ReadonlyArray<IncomingShareDraft>) {
  snapshot = { drafts, isLoading: false };
  for (const listener of snapshotListeners) listener();
  presentPendingIncomingShare();
}

function subscribeIncomingShares(onChange: () => void) {
  snapshotListeners.add(onChange);
  return () => {
    snapshotListeners.delete(onChange);
  };
}

function getIncomingShareSnapshot() {
  return snapshot;
}

function reportRefreshFailure(cause: unknown) {
  console.warn(
    "[incoming-share] refresh failed",
    cause,
    cause instanceof Error ? cause.cause : null,
  );
  const error =
    cause instanceof Error ? cause : new Error(m(msg("Could not import shared content.")));
  Dialog.alert(m(msg("Could not import shared content")), error.message, [
    { text: m(msg("Dismiss")), style: "cancel" },
    { text: m(msg("Retry")), onPress: () => void refreshIncomingShares() },
  ]);
}

// A resume while a refresh runs may carry a native handoff that refresh already
// passed, so it queues one more refresh instead of joining the running one.
const refreshIncomingShares = coalescedRun(async () => {
  const enabled = receiveSharingEnabled();
  try {
    publish(await incomingShareInbox.refresh({ ingestNative: enabled }));
  } catch (cause) {
    const persisted = await incomingShareInbox.refresh({ ingestNative: false }).catch(() => null);
    publish(persisted ?? snapshot.drafts);
    reportRefreshFailure(cause);
  }
});

function isIncomingShareFlowRoute(
  route:
    | {
        readonly name: string;
        readonly params?: object;
      }
    | undefined,
): boolean {
  if (!route) return false;
  if (route.name === "IncomingShareTarget") return true;
  if (route.name === "NewTaskProject") {
    return Boolean((route.params as { incomingShareId?: unknown } | undefined)?.incomingShareId);
  }
  return isDraftThreadRoute(route);
}

/**
 * Opens the oldest pending share in the destination chooser (or resumes its
 * reserved draft) unless the user already dismissed it. Runs whenever the inbox
 * or the root navigation state changes.
 */
export function presentPendingIncomingShare(): void {
  if (!rootNavigationRef.isReady()) return;
  const state = rootNavigationRef.getRootState();
  if (!state) return;
  const pendingShare = snapshot.drafts[0] ?? null;
  const transition = transitionIncomingSharePresentation(presentation, {
    isShareSheetPresented: isIncomingShareFlowRoute(state.routes[state.index]),
    pendingShareId: pendingShare?.id ?? null,
  });
  presentation = transition.state;
  if (!transition.shareIdToPresent) return;
  if (pendingShare?.destination) {
    rootNavigationRef.dispatch(
      selectWorkspaceDetail({
        name: "Thread",
        params: {
          draft: {
            environmentId: pendingShare.destination.environmentId,
            projectId: pendingShare.destination.projectId,
            incomingShareId: transition.shareIdToPresent,
          },
        },
      }),
    );
    return;
  }
  rootNavigationRef.dispatch(
    StackActions.push("IncomingShareTarget", {
      incomingShareId: transition.shareIdToPresent,
    }),
  );
}

/** App-lifetime: loads the inbox and re-ingests native handoffs on resume and open-file URLs. */
export function startIncomingShareInbox(): () => void {
  const enabled = receiveSharingEnabled();
  if (enabled) {
    void Linking.getInitialURL()
      .then((initialUrl) => {
        if (initialUrl && isIncomingOpenFileUrl(initialUrl) && enqueueOpenFileUrl(initialUrl)) {
          return refreshIncomingShares();
        }
        return refreshIncomingShares();
      })
      .catch(() => void refreshIncomingShares());
  } else {
    void refreshIncomingShares();
  }

  if (!enabled) {
    return () => {};
  }

  const unsubscribeActive = subscribeAppActive(() => void refreshIncomingShares());
  const urlSubscription = Linking.addEventListener("url", ({ url }) => {
    if (isIncomingOpenFileUrl(url) && enqueueOpenFileUrl(url)) {
      void refreshIncomingShares();
      return;
    }
    if (url.includes("://expo-sharing")) {
      void refreshIncomingShares();
    }
  });

  return () => {
    unsubscribeActive();
    urlSubscription.remove();
  };
}

async function consumeShare(shareId: string) {
  publish(await incomingShareInbox.consume(shareId));
}

/** Discards an unchosen incoming share and sweeps any temporary files it owned. */
export async function discardIncomingShare(shareId: string): Promise<void> {
  const existing = snapshot.drafts.find((draft) => draft.id === shareId) ?? null;
  try {
    await consumeShare(shareId);
  } catch (error) {
    console.warn("[incoming-share] could not discard share", error);
  }
  if (existing && existing.attachments.length > 0) {
    scheduleUnusedComposerAttachmentCleanup(existing.attachments);
  }
}

/**
 * Merges a pending incoming share into an existing thread (such as a Bot
 * conversation), consumes it from the inbox, and cleans up skipped files.
 */
export async function deliverIncomingShareToThread(input: {
  readonly shareId: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}): Promise<void> {
  const share = snapshot.drafts.find((draft) => draft.id === input.shareId) ?? null;
  if (!share) {
    throw new Error(m(msg("The shared content is no longer in the inbox.")));
  }
  const serverConfig = appAtomRegistry.get(serverEnvironment.configValueAtom(input.environmentId));
  const selected =
    serverConfig !== null
      ? selectIncomingShareAttachmentsForServer({
          attachments: share.attachments,
          serverConfig,
        })
      : {
          status: "ready" as const,
          ...selectIncomingShareAttachments({
            attachments: share.attachments,
            maxFileAttachmentBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES,
          }),
        };
  if (selected.status !== "ready") {
    throw new Error(m(msg("Server attachment support is still loading.")));
  }
  const draftKey = scopedThreadKey(input.environmentId, input.threadId);
  const { skippedAttachmentCount } = await mergeComposerDraftContent(draftKey, {
    text: share.text,
    attachments: selected.attachments,
    sourceShareId: share.id,
  });
  await consumeShare(share.id);
  const retainedIds = new Set(
    getComposerDraftSnapshot(draftKey).attachments.map((attachment) => attachment.id),
  );
  scheduleUnusedComposerAttachmentCleanup(
    share.attachments.filter((attachment) => !retainedIds.has(attachment.id)),
  );
  const warnings = [...share.warnings, ...selected.warnings];
  if (skippedAttachmentCount > 0) {
    warnings.push(
      m(
        msg(
          "{count, plural, one {{count} shared file was skipped because this draft reached the attachment limit.} other {{count} shared files were skipped because this draft reached the attachment limit.}}",
          { count: skippedAttachmentCount },
        ),
      ),
    );
  }
  if (warnings.length > 0) {
    Dialog.alert(m(msg("Some shared content was skipped")), warnings.join("\n"));
  }
}

async function reserveShare(shareId: string, destination: IncomingShareDestination) {
  publish(await incomingShareInbox.reserve(shareId, destination));
}

async function releaseShareReservation(
  shareId: string,
  expectedDestination: IncomingShareDestination,
) {
  publish(await incomingShareInbox.releaseReservation(shareId, expectedDestination));
}

/** Moves shares into new-task drafts; see makeIncomingShareImports. */
export const incomingShareImports = makeIncomingShareImports({
  registry: appAtomRegistry,
  getShare: (shareId) => snapshot.drafts.find((draft) => draft.id === shareId) ?? null,
  reserve: reserveShare,
  release: releaseShareReservation,
  consume: consumeShare,
  readDraft: getComposerDraftSnapshot,
  undoMerge: undoComposerDraftMerge,
  mergeIntoDraft: mergeComposerDraftContent,
  selectAttachments: (share, environmentId) =>
    selectIncomingShareAttachmentsForServer({
      attachments: share.attachments,
      serverConfig: appAtomRegistry.get(
        serverEnvironment.configValueAtom(EnvironmentId.make(environmentId)),
      ),
    }),
  releaseUnusedAttachments: scheduleUnusedComposerAttachmentCleanup,
  onWarnings: (warnings) => {
    Dialog.alert(m(msg("Some shared content was skipped")), warnings.join("\n"));
  },
  onImportFailure: (target, error) => {
    Dialog.alert(
      m(msg("Could not import shared content")),
      error instanceof Error
        ? (errorDisplayMessage(error, m) ?? error.message)
        : m(msg("The shared content could not be saved.")),
      [
        {
          text: m(msg("Cancel import")),
          style: "cancel",
          onPress: () => void incomingShareImports.cancel(target),
        },
        { text: m(msg("Retry")), onPress: () => incomingShareImports.retry(target) },
      ],
      { cancelable: false },
    );
  },
  onCancelFailure: (target, error) => {
    Dialog.alert(
      m(msg("Could not cancel import")),
      error instanceof Error
        ? (errorDisplayMessage(error, m) ?? error.message)
        : m(msg("The shared content could not be restored safely.")),
      [
        { text: m(msg("Retry import")), onPress: () => incomingShareImports.retry(target) },
        { text: m(msg("Retry cancel")), onPress: () => void incomingShareImports.cancel(target) },
      ],
      { cancelable: false },
    );
  },
  leave: (target) => {
    rootNavigationRef.dispatch({
      ...CommonActions.goBack(),
      source: target.routeKey,
      target: rootNavigationRef.getRootState()?.key,
    });
  },
});

/** Abandons the share imports of draft routes that left the stack. */
export function pruneIncomingShareImports(state: Parameters<typeof liveNewTaskFlowKeys>[0]) {
  void incomingShareImports.prune(liveNewTaskFlowKeys(state));
}

export function useIncomingShare() {
  const { drafts, isLoading } = useSyncExternalStore(
    subscribeIncomingShares,
    getIncomingShareSnapshot,
  );
  return {
    pendingShare: drafts[0] ?? null,
    isLoading,
    getShare: (shareId: string) => drafts.find((draft) => draft.id === shareId) ?? null,
    releaseShareReservation,
  };
}
