// @effect-diagnostics nodeBuiltinImport:off -- exclusive copy and streaming hashes are filesystem boundaries missing from Effect's API.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import {
  ATTACHMENT_UPLOAD_URL_TTL_MS,
  type AttachmentCreateUploadUrlInput,
  AttachmentUploadSigningKeyError,
} from "@t3tools/contracts";
import { isSvgAttachment } from "@t3tools/shared/image";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";

import {
  attachmentFileExtension,
  createPendingAttachmentId,
  parseThreadSegmentFromAttachmentId,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  resolveAttachmentPathById,
  sweepStalePendingAttachments,
} from "../attachmentStore.ts";
import { resolveAttachmentRelativePath } from "../attachmentPaths.ts";
import { base64UrlDecodeUtf8, base64UrlEncode } from "../auth/utils.ts";
import * as AssetSigner from "./AssetSigner.ts";
import * as ServerConfig from "../config.ts";
import { inferImageExtension } from "../imageMime.ts";
import * as DocumentText from "../provider/DocumentText.ts";

export const ATTACHMENT_UPLOAD_ROUTE_PREFIX = "/api/attachments/upload";

const PENDING_ATTACHMENT_SWEEP_INTERVAL_MS = 15 * 60_000;
const lastPendingSweepByDirectory = new Map<string, number>();

const AttachmentUploadClaims = Schema.Struct({
  version: Schema.Literal(1),
  kind: Schema.Literal("attachment-upload"),
  type: Schema.Literals(["image", "file"]).pipe(
    Schema.withDecodingDefault(Effect.succeed("image" as const)),
  ),
  attachmentId: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Number,
  expiresAt: Schema.Number,
});
export type AttachmentUploadClaims = typeof AttachmentUploadClaims.Type;

const attachmentUploadClaimsJson = Schema.fromJsonString(AttachmentUploadClaims);
const decodeAttachmentUploadClaims = Schema.decodeUnknownOption(attachmentUploadClaimsJson);
const encodeAttachmentUploadClaims = Schema.encodeSync(attachmentUploadClaimsJson);

function decodeClaims(encodedPayload: string): AttachmentUploadClaims | null {
  try {
    return Option.getOrNull(decodeAttachmentUploadClaims(base64UrlDecodeUtf8(encodedPayload)));
  } catch {
    return null;
  }
}

export const issueAttachmentUploadUrl = Effect.fn("AttachmentUpload.issueUrl")(function* (
  input: AttachmentCreateUploadUrlInput,
) {
  const config = yield* ServerConfig.ServerConfig;
  const nowMs = yield* Clock.currentTimeMillis;
  const previousSweep = lastPendingSweepByDirectory.get(config.attachmentsDir);
  if (
    previousSweep === undefined ||
    nowMs - previousSweep >= PENDING_ATTACHMENT_SWEEP_INTERVAL_MS
  ) {
    lastPendingSweepByDirectory.set(config.attachmentsDir, nowMs);
    const swept = sweepStalePendingAttachments({
      attachmentsDir: config.attachmentsDir,
      nowMs,
    });
    if (swept.deleted > 0) {
      yield* Effect.logInfo("Removed expired attachment uploads.", { deleted: swept.deleted });
    }
  }

  const attachmentType = input.type ?? "image";
  const name =
    attachmentType === "file" && isSvgAttachment(input) && !/\.svg$/i.test(input.name)
      ? `${input.name}.svg`
      : input.name;
  const attachmentId = createPendingAttachmentId(
    attachmentType === "file" ? attachmentFileExtension(name) : undefined,
  );
  const expiresAt = nowMs + ATTACHMENT_UPLOAD_URL_TTL_MS;
  const encodedPayload = base64UrlEncode(
    encodeAttachmentUploadClaims({
      version: 1,
      kind: "attachment-upload",
      type: attachmentType,
      attachmentId,
      name,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      expiresAt,
    }),
  );

  const signer = yield* AssetSigner.AssetSigner;
  const signature = yield* signer
    .sign(encodedPayload)
    .pipe(Effect.mapError((cause) => new AttachmentUploadSigningKeyError({ cause })));
  return {
    attachmentId,
    relativeUrl: `${ATTACHMENT_UPLOAD_ROUTE_PREFIX}/${encodedPayload}.${signature}`,
    expiresAt,
  };
});

export const validateAttachmentUploadToken = Effect.fn("AttachmentUpload.validateToken")(function* (
  token: string,
) {
  const [encodedPayload, signature, unexpectedSegment] = token.split(".");
  if (!encodedPayload || !signature || unexpectedSegment) {
    return null;
  }

  const signer = yield* AssetSigner.AssetSigner;
  const verified = yield* signer.verify(encodedPayload, signature).pipe(
    Effect.tapError((cause) =>
      Effect.logError("Failed to load the attachment upload signing key.", { cause }),
    ),
    Effect.orElseSucceed(() => false),
  );
  if (!verified) {
    return null;
  }

  const claims = decodeClaims(encodedPayload);
  if (!claims || claims.expiresAt <= (yield* Clock.currentTimeMillis)) {
    return null;
  }
  return claims;
});

export type StoreAttachmentUploadResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: number; readonly detail: string };

export interface AttachmentUploadByteRange {
  readonly start: number;
  readonly end: number;
  readonly total: number;
}

export type StoreAttachmentUploadChunkResult =
  | { readonly ok: true; readonly complete: boolean; readonly receivedBytes: number }
  | {
      readonly ok: false;
      readonly status: number;
      readonly detail: string;
      readonly receivedBytes?: number;
    };

export interface AttachmentUploadOffsetResult {
  readonly complete: boolean;
  readonly receivedBytes: number;
}

const CONTENT_RANGE_PATTERN = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i;

export function parseContentRangeHeader(
  header: string | undefined,
): AttachmentUploadByteRange | null {
  if (!header) return null;
  const match = CONTENT_RANGE_PATTERN.exec(header.trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = Number(match[3]);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    !Number.isSafeInteger(total) ||
    start < 0 ||
    end < start ||
    total < 1 ||
    end >= total
  ) {
    return null;
  }
  return { start, end, total };
}

const chunkUploadLocks = new Map<string, { readonly sem: Semaphore.Semaphore; refs: number }>();

function withChunkUploadLock<A, E, R>(
  attachmentId: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> {
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      let entry = chunkUploadLocks.get(attachmentId);
      if (!entry) {
        entry = { sem: Semaphore.makeUnsafe(1), refs: 0 };
        chunkUploadLocks.set(attachmentId, entry);
      }
      entry.refs += 1;
      return entry;
    }),
    (entry) => Semaphore.withPermits(entry.sem, 1)(effect),
    (entry) =>
      Effect.sync(() => {
        entry.refs -= 1;
        if (entry.refs <= 0 && chunkUploadLocks.get(attachmentId) === entry) {
          chunkUploadLocks.delete(attachmentId);
        }
      }),
  );
}

function resolveAttachmentUploadPaths(
  attachmentsDir: string,
  claims: AttachmentUploadClaims,
): { readonly relativePath: string; readonly finalPath: string } | null {
  const extension =
    claims.type === "file"
      ? attachmentFileExtension(claims.name)
      : inferImageExtension({ mimeType: claims.mimeType, fileName: claims.name });
  const relativePath = `${claims.attachmentId}${extension}`;
  const finalPath = resolveAttachmentRelativePath({
    attachmentsDir,
    relativePath,
  });
  if (!finalPath) return null;
  return { relativePath, finalPath };
}

const publishAttachmentPart = Effect.fn("AttachmentUpload.publishPart")(function* (
  partPath: string,
  finalPath: string,
  expectedBytes: number,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  // Publishing without replacement keeps an upload and its cached text immutable.
  const published = yield* fileSystem.link(partPath, finalPath).pipe(
    Effect.as(true),
    Effect.catch((error) => {
      if (error.reason._tag === "AlreadyExists") return Effect.succeed(false);
      return Effect.tryPromise({
        try: () => NodeFSP.copyFile(partPath, finalPath, NodeFSP.constants.COPYFILE_EXCL),
        catch: (cause) =>
          PlatformError.systemError({
            _tag:
              cause instanceof Error && "code" in cause && cause.code === "EEXIST"
                ? "AlreadyExists"
                : "Unknown",
            module: "FileSystem",
            method: "copyFile",
            pathOrDescriptor: finalPath,
            cause,
          }),
      }).pipe(
        Effect.as(true),
        Effect.catchIf(
          (error) => error.reason._tag === "AlreadyExists",
          () => Effect.succeed(false),
        ),
      );
    }),
  );
  if (!published) {
    if (Number((yield* fileSystem.stat(finalPath)).size) !== expectedBytes) {
      return { ok: false, status: 409, detail: "Attachment already uploaded." } as const;
    }
    const hashes = yield* Effect.forEach([partPath, finalPath], (file) =>
      fileSystem.stream(file).pipe(
        Stream.runFold(
          () => NodeCrypto.createHash("sha256"),
          (hash, chunk) => hash.update(chunk),
        ),
        Effect.map((hash) => hash.digest("hex")),
      ),
    );
    if (hashes[0] !== hashes[1]) {
      return { ok: false, status: 409, detail: "Attachment already uploaded." } as const;
    }
  }
  const documents = yield* DocumentText.DocumentText;
  yield* documents.ensure(finalPath);
  return { ok: true } as const;
});

export const getAttachmentUploadOffset = Effect.fn("AttachmentUpload.getOffset")(function* (
  claims: AttachmentUploadClaims,
) {
  const config = yield* ServerConfig.ServerConfig;
  const resolved = resolveAttachmentUploadPaths(config.attachmentsDir, claims);
  if (!resolved) {
    return { complete: false, receivedBytes: 0 } satisfies AttachmentUploadOffsetResult;
  }
  const fileSystem = yield* FileSystem.FileSystem;
  const finalStat = yield* fileSystem
    .stat(resolved.finalPath)
    .pipe(Effect.orElseSucceed(() => null));
  if (finalStat?.type === "File") {
    return {
      complete: true,
      receivedBytes: claims.sizeBytes,
    } satisfies AttachmentUploadOffsetResult;
  }
  const chunkPartPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath: `${resolved.relativePath}.chunked.part`,
  });
  if (!chunkPartPath) {
    return { complete: false, receivedBytes: 0 } satisfies AttachmentUploadOffsetResult;
  }
  const partStat = yield* fileSystem.stat(chunkPartPath).pipe(Effect.orElseSucceed(() => null));
  return {
    complete: false,
    receivedBytes: partStat?.type === "File" ? Number(partStat.size) : 0,
  } satisfies AttachmentUploadOffsetResult;
});

export const storeAttachmentUploadChunk = Effect.fn("AttachmentUpload.storeChunk")(function* (
  claims: AttachmentUploadClaims,
  range: AttachmentUploadByteRange,
  body: Uint8Array | HttpServerRequest.HttpServerRequest["stream"],
) {
  if (range.total !== claims.sizeBytes) {
    return {
      ok: false,
      status: 400,
      detail: `Content-Range total ${range.total} does not match upload size ${claims.sizeBytes}.`,
    } satisfies StoreAttachmentUploadChunkResult;
  }
  const expectedChunkBytes = range.end - range.start + 1;
  if (body instanceof Uint8Array && body.byteLength !== expectedChunkBytes) {
    return {
      ok: false,
      status: 400,
      detail: `Chunk body was ${body.byteLength} bytes, expected ${expectedChunkBytes}.`,
    } satisfies StoreAttachmentUploadChunkResult;
  }

  const config = yield* ServerConfig.ServerConfig;
  const resolved = resolveAttachmentUploadPaths(config.attachmentsDir, claims);
  const chunkPartPath = resolved
    ? resolveAttachmentRelativePath({
        attachmentsDir: config.attachmentsDir,
        relativePath: `${resolved.relativePath}.chunked.part`,
      })
    : null;
  if (!resolved || !chunkPartPath) {
    return {
      ok: false,
      status: 500,
      detail: "Failed to resolve attachment path.",
    } satisfies StoreAttachmentUploadChunkResult;
  }

  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const bodyStream = body instanceof Uint8Array ? Stream.make(body) : body;

  return yield* withChunkUploadLock(
    claims.attachmentId,
    Effect.gen(function* () {
      const existingFinal = yield* fileSystem
        .stat(resolved.finalPath)
        .pipe(Effect.orElseSucceed(() => null));
      if (existingFinal?.type === "File") {
        yield* Stream.runDrain(bodyStream).pipe(Effect.orElseSucceed(() => undefined));
        return {
          ok: true,
          complete: true,
          receivedBytes: claims.sizeBytes,
        } satisfies StoreAttachmentUploadChunkResult;
      }

      const existingPart = yield* fileSystem
        .stat(chunkPartPath)
        .pipe(Effect.orElseSucceed(() => null));
      const currentSize = existingPart?.type === "File" ? Number(existingPart.size) : 0;

      if (range.start > currentSize) {
        yield* Stream.runDrain(bodyStream).pipe(Effect.orElseSucceed(() => undefined));
        return {
          ok: false,
          status: 409,
          detail: `Upload offset mismatch: expected start <= ${currentSize}, got ${range.start}.`,
          receivedBytes: currentSize,
        } satisfies StoreAttachmentUploadChunkResult;
      }

      if (range.end + 1 <= currentSize) {
        // Idempotent retry of a chunk already persisted.
        yield* Stream.runDrain(bodyStream).pipe(Effect.orElseSucceed(() => undefined));
        return {
          ok: true,
          complete: false,
          receivedBytes: currentSize,
        } satisfies StoreAttachmentUploadChunkResult;
      }

      const chunkIoError = (method: string, cause: unknown) =>
        PlatformError.systemError({
          _tag: "Unknown",
          module: "FileSystem",
          method,
          pathOrDescriptor: chunkPartPath,
          cause,
        });

      yield* fileSystem.makeDirectory(path.dirname(resolved.finalPath), { recursive: true });
      const writeResult = yield* Effect.acquireUseRelease(
        Effect.tryPromise({
          try: () => NodeFSP.open(chunkPartPath, existingPart?.type === "File" ? "r+" : "w+"),
          catch: (cause) => chunkIoError("open", cause),
        }),
        (handle) =>
          Effect.gen(function* () {
            let receivedChunkBytes = 0;
            let writeOffset = range.start;
            yield* Stream.runForEach(bodyStream, (chunk) =>
              Effect.gen(function* () {
                receivedChunkBytes += chunk.byteLength;
                if (receivedChunkBytes > expectedChunkBytes) {
                  return;
                }
                let written = 0;
                while (written < chunk.byteLength) {
                  const res = yield* Effect.tryPromise({
                    try: () =>
                      handle.write(chunk, written, chunk.byteLength - written, writeOffset),
                    catch: (cause) => chunkIoError("write", cause),
                  });
                  written += res.bytesWritten;
                  writeOffset += res.bytesWritten;
                }
              }),
            );
            if (receivedChunkBytes !== expectedChunkBytes) {
              // Roll back partial chunk bytes so currentSize stays trustworthy for resume.
              yield* Effect.tryPromise({
                try: () => handle.truncate(currentSize),
                catch: (cause) => chunkIoError("truncate", cause),
              }).pipe(Effect.orElseSucceed(() => undefined));
              return {
                ok: false,
                status: 400,
                detail: `Chunk body was ${receivedChunkBytes} bytes, expected ${expectedChunkBytes}.`,
                receivedBytes: currentSize,
              } satisfies StoreAttachmentUploadChunkResult;
            }
            const nextOffset = range.end + 1;
            if (nextOffset < currentSize) {
              yield* Effect.tryPromise({
                try: () => handle.truncate(nextOffset),
                catch: (cause) => chunkIoError("truncate", cause),
              }).pipe(Effect.orElseSucceed(() => undefined));
            }
            return {
              ok: true,
              complete: nextOffset === claims.sizeBytes,
              receivedBytes: nextOffset,
            } satisfies StoreAttachmentUploadChunkResult;
          }),
        (handle) =>
          Effect.tryPromise({
            try: () => handle.close(),
            catch: (cause) => chunkIoError("close", cause),
          }).pipe(Effect.orElseSucceed(() => undefined)),
      );

      if (!writeResult.ok || !writeResult.complete) {
        return writeResult as StoreAttachmentUploadChunkResult;
      }

      const published = yield* publishAttachmentPart(
        chunkPartPath,
        resolved.finalPath,
        claims.sizeBytes,
      );
      yield* fileSystem
        .remove(chunkPartPath, { force: true })
        .pipe(Effect.orElseSucceed(() => undefined));
      if (!published.ok) {
        return {
          ok: false,
          status: published.status,
          detail: published.detail,
        } satisfies StoreAttachmentUploadChunkResult;
      }
      return {
        ok: true,
        complete: true,
        receivedBytes: claims.sizeBytes,
      } satisfies StoreAttachmentUploadChunkResult;
    }).pipe(
      Effect.catch((cause) =>
        Effect.logError("Failed to persist attachment upload chunk.", {
          attachmentId: claims.attachmentId,
          range,
          cause,
        }).pipe(
          Effect.as({
            ok: false,
            status: 500,
            detail: "Failed to persist upload chunk.",
          } satisfies StoreAttachmentUploadChunkResult),
        ),
      ),
    ),
  );
});

export const storeAttachmentUpload = Effect.fn("AttachmentUpload.store")(function* (
  claims: AttachmentUploadClaims,
  body: Uint8Array | HttpServerRequest.HttpServerRequest["stream"],
) {
  if (body instanceof Uint8Array && body.byteLength !== claims.sizeBytes) {
    return {
      ok: false,
      status: 400,
      detail: `Body was ${body.byteLength} bytes, expected ${claims.sizeBytes}.`,
    } satisfies StoreAttachmentUploadResult;
  }

  const config = yield* ServerConfig.ServerConfig;
  const resolved = resolveAttachmentUploadPaths(config.attachmentsDir, claims);
  const random = yield* SecureRandom.SecureRandom;
  const partId = yield* random.uuidV4();
  const partPath = resolved
    ? resolveAttachmentRelativePath({
        attachmentsDir: config.attachmentsDir,
        relativePath: `${resolved.relativePath}.${partId}.part`,
      })
    : null;
  if (!resolved || !partPath) {
    return { ok: false, status: 500, detail: "Failed to resolve attachment path." };
  }
  const finalPath = resolved.finalPath;

  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  let receivedBytes = 0;
  const bodyStream = body instanceof Uint8Array ? Stream.make(body) : body;
  return yield* Effect.gen(function* () {
    yield* fileSystem.makeDirectory(path.dirname(finalPath), { recursive: true });
    yield* Stream.run(
      bodyStream.pipe(
        Stream.takeWhile((chunk) => {
          receivedBytes += chunk.byteLength;
          return receivedBytes <= claims.sizeBytes;
        }),
      ),
      fileSystem.sink(partPath),
    );
    if (receivedBytes !== claims.sizeBytes) {
      return {
        ok: false,
        status: 400,
        detail: `Body was ${receivedBytes} bytes, expected ${claims.sizeBytes}.`,
      } satisfies StoreAttachmentUploadResult;
    }
    return yield* publishAttachmentPart(partPath, finalPath, receivedBytes);
  }).pipe(
    Effect.catch((cause) =>
      Effect.logError("Failed to persist attachment upload.", {
        attachmentId: claims.attachmentId,
        cause,
      }).pipe(
        Effect.as({
          ok: false,
          status: 500,
          detail: "Failed to persist upload.",
        } satisfies StoreAttachmentUploadResult),
      ),
    ),
    Effect.ensuring(
      fileSystem.remove(partPath, { force: true }).pipe(Effect.orElseSucceed(() => undefined)),
    ),
  );
});

export const deletePendingAttachment = Effect.fn("AttachmentUpload.deletePending")(function* (
  attachmentId: string,
) {
  if (parseThreadSegmentFromAttachmentId(attachmentId) !== PENDING_ATTACHMENT_THREAD_SEGMENT) {
    return;
  }

  const config = yield* ServerConfig.ServerConfig;
  const attachmentPath = resolveAttachmentPathById({
    attachmentsDir: config.attachmentsDir,
    attachmentId,
  });
  if (!attachmentPath) {
    return;
  }

  const fileSystem = yield* FileSystem.FileSystem;
  yield* fileSystem.remove(attachmentPath, { force: true }).pipe(Effect.orElseSucceed(() => {}));
  yield* fileSystem
    .remove(`${attachmentPath}.chunked.part`, { force: true })
    .pipe(Effect.orElseSucceed(() => {}));
  yield* fileSystem.remove(`${attachmentPath}.txt`, { force: true }).pipe(Effect.ignore);
});
