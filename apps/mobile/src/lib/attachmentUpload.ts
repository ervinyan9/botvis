import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import {
  isAssetAttachmentNotFoundFailure,
  runAttachmentUploadCycle,
  verifyPersistedAttachmentUpload,
} from "@t3tools/client-runtime/state/attachments";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { msg } from "gt-react-native";
import { m } from "../i18n/messages";
import type {
  ChatFileAttachment,
  ChatImageAttachment,
  EnvironmentId,
  UploadChatImageAttachment,
} from "@t3tools/contracts";
import {
  AuthOrchestrationOperateScope,
  PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { appAtomRegistry } from "../state/atom-registry";
import { assetEnvironment } from "../state/assets";
import { attachmentEnvironment } from "../state/attachments";
import { environmentSession, readEnvironmentScope } from "../state/session";
import { resolveOwnedComposerAttachmentFileUri } from "./composerAttachmentFiles";
import { retainComposerAttachmentFileForPreview } from "./composerAttachmentPreviewRetention";
import {
  isComposerImageAttachment,
  isFileBackedComposerAttachment,
  type DraftComposerAttachment,
  type DraftComposerImageAttachment,
} from "./composerImages";
import { imageMimeType } from "@t3tools/shared/image";
import { uuidv4 } from "./uuid";
import {
  attachmentUploadError,
  type AttachmentUploadError,
} from "@t3tools/client-runtime/state/attachment-uploads";

export type UploadedMobileAttachment =
  | UploadChatImageAttachment
  | ChatImageAttachment
  | ChatFileAttachment;

export function withUploadedMobileAttachmentReferences(input: {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly uploadedAttachments: ReadonlyArray<UploadedMobileAttachment>;
}): ReadonlyArray<DraftComposerAttachment> {
  return input.attachments.map((attachment, index) => {
    const uploaded = input.uploadedAttachments[index];
    // Files-picked images upload as images; compare wire types to retain uploaded ids and avoid re-uploading.
    const uploadedAs = isComposerImageAttachment(attachment) ? "image" : attachment.type;
    if (
      !uploaded ||
      !("id" in uploaded) ||
      uploadedAs !== uploaded.type ||
      (attachment.uploadedAttachmentId === uploaded.id &&
        attachment.uploadEnvironmentId === input.environmentId)
    ) {
      return attachment;
    }
    return {
      ...attachment,
      uploadedAttachmentId: uploaded.id,
      uploadEnvironmentId: input.environmentId,
    };
  });
}

export async function releasePendingAttachmentUploads(
  environmentId: EnvironmentId,
  attachmentIds: ReadonlyArray<string>,
): Promise<void> {
  const deleteOnce = async (attachmentId: string): Promise<boolean> => {
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      throw new Error("This connection cannot delete pending attachments.");
    }
    const result = await runAtomCommand(
      appAtomRegistry,
      attachmentEnvironment.remove,
      { environmentId, input: { attachmentId } },
      { reportFailure: false, reportDefect: false },
    );
    return (
      result._tag === "Success" ||
      isAssetAttachmentNotFoundFailure(squashAtomCommandFailure(result))
    );
  };

  const failedAttachmentIds: string[] = [];
  for (const attachmentId of attachmentIds) {
    if (!(await deleteOnce(attachmentId)) && !(await deleteOnce(attachmentId))) {
      failedAttachmentIds.push(attachmentId);
    }
  }
  if (failedAttachmentIds.length > 0) {
    throw new Error(
      `Could not delete ${failedAttachmentIds.length} pending attachment upload(s): ${failedAttachmentIds.join(", ")}.`,
    );
  }
}

async function releaseCreatedUploadsQuietly(
  environmentId: EnvironmentId,
  attachmentIds: ReadonlyArray<string>,
): Promise<void> {
  try {
    await releasePendingAttachmentUploads(environmentId, attachmentIds);
  } catch (error) {
    console.warn("[attachments] could not delete abandoned pending uploads", error);
  }
}

export interface PreparedTurnAttachments {
  readonly status: "ready";
  readonly attachments: ReadonlyArray<UploadedMobileAttachment>;
  readonly draftAttachments: ReadonlyArray<DraftComposerAttachment>;
  readonly pendingAttachmentIds: ReadonlyArray<string>;
}

export type PrepareTurnAttachmentsResult =
  | PreparedTurnAttachments
  | { readonly status: "abandoned" };

/** Promote Files-picked images consistently in headers, payloads and references or ChatImageAttachment rejects them. */
function composerAttachmentWireMimeType(attachment: DraftComposerAttachment): string {
  if (!isComposerImageAttachment(attachment)) return attachment.mimeType;
  return supportedImageWireMimeType(attachment);
}

function supportedImageWireMimeType(
  attachment: DraftComposerAttachment,
): (typeof PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES)[number] {
  const inferred = imageMimeType(attachment);
  const mimeType = PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES.find(
    (type) => type === attachment.mimeType.toLowerCase() || type === inferred,
  );
  if (!mimeType) {
    throw new Error(m(msg("Unsupported image type for ''{name}''.", { name: attachment.name })));
  }
  return mimeType;
}

function uploadedReference(
  attachment: DraftComposerAttachment,
  id: string,
): ChatImageAttachment | ChatFileAttachment {
  const fields = {
    id,
    name: attachment.name,
    mimeType: composerAttachmentWireMimeType(attachment),
    sizeBytes: attachment.sizeBytes,
  };
  return isComposerImageAttachment(attachment)
    ? { type: "image", ...fields }
    : {
        type: "file",
        ...fields,
        ...(attachment.source ? { source: attachment.source } : {}),
      };
}

function attachmentUploadInput(attachment: DraftComposerAttachment) {
  const fields = { name: attachment.name, sizeBytes: attachment.sizeBytes };
  return isComposerImageAttachment(attachment)
    ? { ...fields, mimeType: supportedImageWireMimeType(attachment) }
    : { type: "file" as const, ...fields, mimeType: attachment.mimeType };
}

async function toUploadChatImageAttachments(
  attachments: ReadonlyArray<DraftComposerImageAttachment>,
): Promise<ReadonlyArray<UploadChatImageAttachment>> {
  return Promise.all(
    attachments.map(async (attachment) => ({
      type: attachment.type,
      name: attachment.name,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
      dataUrl: await composerImageAttachmentDataUrl(attachment),
    })),
  );
}

async function composerImageAttachmentDataUrl(
  attachment: DraftComposerImageAttachment,
): Promise<string> {
  if (attachment.dataUrl !== undefined) {
    return attachment.dataUrl;
  }
  if (!isFileBackedComposerAttachment(attachment)) {
    throw new Error(`'${attachment.name}' is no longer available. Attach the image again.`);
  }
  const release = retainComposerAttachmentFileForPreview(attachment);
  try {
    const { File, Paths } = await import("expo-file-system");
    const uri =
      resolveOwnedComposerAttachmentFileUri(attachment.fileUri, Paths.document.uri) ??
      attachment.fileUri;
    const base64 = await new File(uri).base64();
    return `data:${attachment.mimeType};base64,${base64}`;
  } finally {
    release();
  }
}

const CHUNKED_UPLOAD_THRESHOLD_BYTES = 2 * 1024 * 1024;
const CHUNKED_UPLOAD_CHUNK_BYTES = 2 * 1024 * 1024;
const CHUNKED_UPLOAD_MAX_RETRIES = 4;
const CHUNKED_UPLOAD_RETRY_BASE_DELAY_MS = 800;

function isRetryableUploadStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 504);
}

function readCaseInsensitiveHeader(
  headers: Readonly<Record<string, string>> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) return value;
  }
  return undefined;
}

function parseUploadOffset(raw: string | null | undefined, maxBytes: number): number | null {
  if (!raw) return null;
  const parsed = Number(raw.trim());
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > maxBytes) return null;
  return parsed;
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new Error("Upload cancelled."));
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Upload cancelled."));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function probeServerUploadOffset(
  url: string,
  totalBytes: number,
  signal: AbortSignal,
): Promise<{ readonly complete: boolean; readonly offset: number } | null> {
  if (typeof fetch !== "function" || signal.aborted) return null;
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(url, {
      method: "HEAD",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) return null;
    if (response.headers.get("x-upload-complete") === "1") {
      return { complete: true, offset: totalBytes };
    }
    const offset = parseUploadOffset(response.headers.get("x-upload-offset"), totalBytes);
    if (offset === null) return null;
    return { complete: offset >= totalBytes, offset };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}

function buildUploadHttpError(attachmentName: string, status: number): Error {
  if (status === 408 || status === 504) {
    return new Error(
      m(msg("Upload timed out for ''{name}''. Tap to retry.", { name: attachmentName })),
    );
  }
  if (status === 413) {
    return new Error(m(msg("''{name}'' is too large to upload.", { name: attachmentName })));
  }
  return new Error(
    m(
      msg("Upload failed for ''{name}'' ({status}).", {
        name: attachmentName,
        status: String(status),
      }),
    ),
  );
}

async function uploadSingleShot(
  file: InstanceType<typeof import("expo-file-system").File>,
  attachment: DraftComposerAttachment,
  url: string,
  mimeType: string,
  uploadType: (typeof import("expo-file-system").UploadType)["BINARY_CONTENT"],
  signal: AbortSignal,
  onProgress?: (progress: number) => void,
): Promise<void> {
  const result = await file.upload(url, {
    httpMethod: "POST",
    uploadType,
    headers: { "Content-Type": mimeType },
    signal,
    ...(onProgress
      ? {
          // Native events carry Int64 counts, which expo-modules-jsi delivers as BigInt despite the `number` type.
          onProgress: ({ bytesSent, totalBytes }) => {
            const total = Number(totalBytes);
            if (total > 0) onProgress(Number(bytesSent) / total);
          },
        }
      : {}),
  });
  if (result.status < 200 || result.status >= 300) {
    throw buildUploadHttpError(attachment.name, result.status);
  }
}

async function uploadFileBytesChunked(
  sourceFile: InstanceType<typeof import("expo-file-system").File>,
  attachment: DraftComposerAttachment,
  url: string,
  mimeType: string,
  expoFS: typeof import("expo-file-system"),
  signal: AbortSignal,
  onProgress?: (progress: number) => void,
): Promise<"uploaded" | "fallback-single-shot"> {
  const totalBytes = attachment.sizeBytes;
  const handle = sourceFile.open(expoFS.FileMode?.ReadOnly);
  const chunkFile = new expoFS.File(expoFS.Paths.cache, `t3-chunk-${uuidv4()}`);
  let offset = 0;
  let attempt = 0;

  try {
    while (offset < totalBytes) {
      if (signal.aborted) throw new Error("Upload cancelled.");
      const chunkLength = Math.min(CHUNKED_UPLOAD_CHUNK_BYTES, totalBytes - offset);
      handle.offset = offset;
      const chunkBytes = await handle.readBytes(chunkLength);
      if (chunkBytes.byteLength === 0) {
        throw new Error(`'${attachment.name}' is no longer available. Attach the file again.`);
      }
      const actualEnd = offset + chunkBytes.byteLength - 1;

      chunkFile.create({ overwrite: true });
      await chunkFile.write(chunkBytes);

      let result: Awaited<ReturnType<typeof chunkFile.upload>> | null = null;
      let caughtError: unknown = null;
      try {
        result = await chunkFile.upload(url, {
          httpMethod: "POST",
          uploadType: expoFS.UploadType.BINARY_CONTENT,
          headers: {
            "Content-Type": mimeType,
            "Content-Range": `bytes ${offset}-${actualEnd}/${totalBytes}`,
          },
          signal,
          ...(onProgress
            ? {
                onProgress: ({ bytesSent }) => {
                  const sentInChunk = Math.min(chunkBytes.byteLength, Number(bytesSent));
                  onProgress(Math.min(1, (offset + sentInChunk) / totalBytes));
                },
              }
            : {}),
        });
      } catch (error) {
        caughtError = error;
      }

      if (signal.aborted) {
        throw new Error("Upload cancelled.");
      }

      if (result !== null) {
        if (result.status === 204) {
          onProgress?.(1);
          return "uploaded";
        }
        if (result.status >= 200 && result.status < 300) {
          const serverOffset = parseUploadOffset(
            readCaseInsensitiveHeader(result.headers, "x-upload-offset"),
            totalBytes,
          );
          offset = Math.max(actualEnd + 1, serverOffset ?? 0);
          attempt = 0;
          onProgress?.(Math.min(1, offset / totalBytes));
          continue;
        }
        // Older servers do not recognize Content-Range and reject chunk 0 with 400.
        if (offset === 0 && result.status === 400) {
          return "fallback-single-shot";
        }
        if (result.status === 409) {
          const headerOffset = parseUploadOffset(
            readCaseInsensitiveHeader(result.headers, "x-upload-offset"),
            totalBytes,
          );
          if (headerOffset !== null && headerOffset !== offset) {
            offset = headerOffset;
            attempt = 0;
            onProgress?.(Math.min(1, offset / totalBytes));
            continue;
          }
          const probed = await probeServerUploadOffset(url, totalBytes, signal);
          if (probed?.complete) {
            onProgress?.(1);
            return "uploaded";
          }
          if (probed !== null && probed.offset !== offset) {
            offset = probed.offset;
            attempt = 0;
            onProgress?.(Math.min(1, offset / totalBytes));
            continue;
          }
        }
        if (!isRetryableUploadStatus(result.status) || attempt >= CHUNKED_UPLOAD_MAX_RETRIES) {
          throw buildUploadHttpError(attachment.name, result.status);
        }
      } else if (attempt >= CHUNKED_UPLOAD_MAX_RETRIES) {
        throw caughtError instanceof Error
          ? caughtError
          : new Error(
              m(msg("Upload timed out for ''{name}''. Tap to retry.", { name: attachment.name })),
            );
      }

      attempt += 1;
      await sleepAbortable(CHUNKED_UPLOAD_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1), signal);
      const probed = await probeServerUploadOffset(url, totalBytes, signal);
      if (probed?.complete) {
        onProgress?.(1);
        return "uploaded";
      }
      if (probed !== null) {
        offset = probed.offset;
        onProgress?.(Math.min(1, offset / totalBytes));
      }
    }
    return "uploaded";
  } finally {
    try {
      handle.close();
    } catch {
      // Ignore already-closed handle errors.
    }
    if (chunkFile.exists) {
      try {
        chunkFile.delete();
      } catch {
        // Best-effort cleanup of temp chunk slice.
      }
    }
  }
}

async function uploadFileBytes(
  environmentId: EnvironmentId,
  attachment: DraftComposerAttachment,
  url: string,
  signal: AbortSignal,
  onProgress?: (progress: number) => void,
): Promise<void> {
  const expoFS = await import("expo-file-system");
  const { File, Paths, UploadType } = expoFS;
  if (signal.aborted) throw new Error("Upload cancelled.");
  if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
    throw new Error(m(msg("This connection cannot upload attachments.")));
  }
  const fileUri = attachment.fileUri;
  const inlineDataUrl = attachment.type === "image" ? attachment.dataUrl : undefined;
  if (fileUri === undefined && inlineDataUrl === undefined) {
    throw new Error(`'${attachment.name}' is no longer available. Attach the image again.`);
  }
  const mimeType = composerAttachmentWireMimeType(attachment);
  const file =
    fileUri === undefined
      ? new File(Paths.cache, `t3-upload-${uuidv4()}`)
      : new File(resolveOwnedComposerAttachmentFileUri(fileUri, Paths.document.uri) ?? fileUri);
  try {
    if (fileUri === undefined && inlineDataUrl !== undefined) {
      file.create();
      await file.write(inlineDataUrl.slice(inlineDataUrl.indexOf(",") + 1), {
        encoding: "base64",
      });
    }
    const shouldChunk =
      fileUri !== undefined &&
      attachment.sizeBytes > CHUNKED_UPLOAD_THRESHOLD_BYTES &&
      typeof file.open === "function";
    if (shouldChunk) {
      const outcome = await uploadFileBytesChunked(
        file,
        attachment,
        url,
        mimeType,
        expoFS,
        signal,
        onProgress,
      );
      if (outcome === "uploaded") {
        return;
      }
    }
    await uploadSingleShot(
      file,
      attachment,
      url,
      mimeType,
      UploadType.BINARY_CONTENT,
      signal,
      onProgress,
    );
  } finally {
    if (fileUri === undefined && file.exists) file.delete();
  }
}

function requireUploadAccess(environmentId: EnvironmentId): void {
  if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
    throw new Error(m(msg("This connection cannot upload attachments.")));
  }
}

/**
 * Uploads one attachment and returns its uploaded id, reusing an earlier upload the server
 * still has. Interrupting it aborts the native transfer and deletes the pending upload it minted;
 * a failed transfer deletes it too.
 */
export const uploadComposerAttachment = Effect.fn("uploadComposerAttachment")(function* (
  environmentId: EnvironmentId,
  attachment: DraftComposerAttachment,
  onProgress?: (progress: number) => void,
) {
  yield* Effect.try({
    try: () => requireUploadAccess(environmentId),
    catch: attachmentUploadError,
  });
  if (
    attachment.uploadEnvironmentId === environmentId &&
    attachment.uploadedAttachmentId !== undefined
  ) {
    const verification = yield* verifyPersistedAttachmentUpload({
      registry: appAtomRegistry,
      createAssetUrl: assetEnvironment.createUrl,
      environmentId,
      attachmentId: attachment.uploadedAttachmentId,
    });
    if (verification.status === "failed") {
      return yield* attachmentUploadError(verification.error);
    }
    if (verification.status === "verified") return attachment.uploadedAttachmentId;
  }
  yield* Effect.try({
    try: () => requireUploadAccess(environmentId),
    catch: attachmentUploadError,
  });
  if (
    Option.isNone(
      appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
    )
  ) {
    return yield* attachmentUploadError(new Error(m(msg("The environment is not connected."))));
  }
  const result = yield* runAttachmentUploadCycle({
    registry: appAtomRegistry,
    createUploadUrl: attachmentEnvironment.createUploadUrl,
    remove: attachmentEnvironment.remove,
    environmentId,
    upload: attachmentUploadInput(attachment),
    // Resolve at transfer time; reconnects may change the base URL.
    resolveUploadUrl: (relativeUrl) => {
      if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return null;
      const connection = appAtomRegistry.get(
        environmentSession.preparedConnectionValueAtom(environmentId),
      );
      return Option.isNone(connection)
        ? null
        : resolveAssetUrl(connection.value.httpBaseUrl, relativeUrl);
    },
    transport: (url) =>
      Effect.tryPromise({
        try: (signal) => uploadFileBytes(environmentId, attachment, url, signal, onProgress),
        catch: attachmentUploadError,
      }),
  });
  if (result.status === "uploaded") return result.attachmentId;
  if (result.attachmentId !== null) {
    yield* Effect.promise(() =>
      releaseCreatedUploadsQuietly(environmentId, [result.attachmentId!]),
    );
  }
  return yield* attachmentUploadError(
    result.step === "resolve-url" &&
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
      ? new Error(m(msg("This connection cannot upload attachments.")))
      : result.error instanceof Error
        ? result.error
        : new Error(m(msg("Upload failed for ''{name}''.", { name: attachment.name }))),
  );
});

/**
 * Turns a message's attachments into wire references. `uploadAttachment` is the shared upload
 * registry, so a send joins an upload the composer already started; interrupting this stops
 * waiting without cancelling that shared upload. persistUploadedReferences runs only for new
 * uploaded ids; save them to their owner so crash retries reuse bytes.
 */
export const prepareTurnAttachments = Effect.fn("prepareTurnAttachments")(function* (input: {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly supportsImageUploads?: boolean;
  readonly uploadAttachment: (
    attachment: DraftComposerAttachment,
  ) => Effect.Effect<string, AttachmentUploadError>;
  readonly persistUploadedReferences?: (
    draftAttachments: ReadonlyArray<DraftComposerAttachment>,
  ) => Effect.Effect<"persisted" | "abandon">;
}) {
  const { environmentId } = input;
  const inlineImages = (attachments: ReadonlyArray<DraftComposerAttachment>) =>
    Effect.tryPromise({
      try: () =>
        toUploadChatImageAttachments(
          attachments.filter(
            (attachment): attachment is DraftComposerImageAttachment => attachment.type === "image",
          ),
        ),
      catch: attachmentUploadError,
    });
  const files = input.attachments.filter((attachment) => attachment.type === "file");
  if (input.attachments.length === 0 || (files.length === 0 && !input.supportsImageUploads)) {
    const imageAttachments = yield* inlineImages(input.attachments);
    return {
      status: "ready",
      attachments: imageAttachments,
      draftAttachments: input.attachments,
      pendingAttachmentIds: [],
    } satisfies PreparedTurnAttachments as PrepareTurnAttachmentsResult;
  }

  yield* Effect.try({
    try: () => requireUploadAccess(environmentId),
    catch: attachmentUploadError,
  });
  const uploadedAttachments: UploadedMobileAttachment[] = [];
  const pendingAttachmentIds: string[] = [];
  for (const attachment of input.attachments) {
    if (attachment.type === "image" && !input.supportsImageUploads) {
      uploadedAttachments.push(...(yield* inlineImages([attachment])));
      continue;
    }
    const uploadedId = yield* input.uploadAttachment(attachment);
    pendingAttachmentIds.push(uploadedId);
    uploadedAttachments.push(uploadedReference(attachment, uploadedId));
  }

  const draftAttachments = withUploadedMobileAttachmentReferences({
    environmentId,
    attachments: input.attachments,
    uploadedAttachments,
  });
  const referencesChanged = draftAttachments.some(
    (attachment, index) => attachment !== input.attachments[index],
  );
  if (
    referencesChanged &&
    input.persistUploadedReferences &&
    (yield* input.persistUploadedReferences(draftAttachments)) === "abandon"
  ) {
    return { status: "abandoned" } as PrepareTurnAttachmentsResult;
  }
  return {
    status: "ready",
    attachments: uploadedAttachments,
    draftAttachments,
    pendingAttachmentIds,
  } satisfies PreparedTurnAttachments as PrepareTurnAttachmentsResult;
});
