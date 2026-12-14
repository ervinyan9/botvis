import {
  createPreviewFramePainter,
  createPreviewStreamClient,
  type PreviewStreamClient,
} from "@t3tools/client-runtime/preview/server-browser-stream";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { previewPdfAssetUrl } from "@t3tools/shared/preview";
import { useSyncExternalStore } from "react";

import { readPreviewStreamAccess } from "~/state/previewStream";
import { previewStateAtom, type ThreadPreviewState } from "~/previewStateStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";

interface WebKitVideo {
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
}

interface ActivePictureInPicture {
  readonly key: string;
  readonly stop: () => void;
}

interface PreparedSurface {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D | null;
  readonly stream: MediaStream;
  readonly video: HTMLVideoElement & WebKitVideo;
  readonly cancelWarmup: () => void;
  readonly dispose: () => void;
}

const DEFAULT_WIDTH = 640;
const DEFAULT_HEIGHT = 400;
const MAX_WARMUP_FRAMES = 5;

// Owns its stream outside React so the floating window survives panel unmounts.
let active: ActivePictureInPicture | null = null;
let prepared: PreparedSurface | null = null;
let preparedConsumers = 0;
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function validSeed(seed: HTMLCanvasElement | null): HTMLCanvasElement | null {
  return seed && seed.width > 0 && seed.height > 0 ? seed : null;
}

function requestCanvasFrame(stream: MediaStream): void {
  const track = stream.getVideoTracks()[0] as
    | (MediaStreamTrack & { requestFrame?: () => void })
    | undefined;
  track?.requestFrame?.();
}

function paintSurface(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D | null,
  stream: MediaStream,
  seed: HTMLCanvasElement | null,
): void {
  const valid = validSeed(seed);
  const nextWidth = valid?.width ?? (canvas.width > 0 ? canvas.width : DEFAULT_WIDTH);
  const nextHeight = valid?.height ?? (canvas.height > 0 ? canvas.height : DEFAULT_HEIGHT);
  if (canvas.width !== nextWidth) canvas.width = nextWidth;
  if (canvas.height !== nextHeight) canvas.height = nextHeight;
  if (valid) context?.drawImage(valid, 0, 0);
  else context?.fillRect(0, 0, canvas.width, canvas.height);
  requestCanvasFrame(stream);
}

function createSurface(seed: HTMLCanvasElement | null): PreparedSurface {
  const valid = validSeed(seed);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  canvas.width = valid?.width ?? DEFAULT_WIDTH;
  canvas.height = valid?.height ?? DEFAULT_HEIGHT;
  const stream = canvas.captureStream();
  const video = document.createElement("video") as HTMLVideoElement & WebKitVideo;
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  // Safari only floats a video that is in the document.
  video.style.cssText =
    "position:fixed;right:0;bottom:0;width:1px;height:1px;opacity:0;pointer-events:none";
  document.body.append(video);
  // Draw after srcObject and DOM attach so WebKit receives the first frame and loads metadata.
  paintSurface(canvas, context, stream, valid);

  let warmupFrame: number | null = null;
  let warmupAttempts = 0;
  let warmupDone = false;

  const cancelWarmup = () => {
    warmupDone = true;
    if (warmupFrame !== null) {
      cancelAnimationFrame(warmupFrame);
      warmupFrame = null;
    }
    video.removeEventListener("loadedmetadata", cancelWarmup);
  };

  if (video.readyState < HTMLMediaElement.HAVE_METADATA) {
    video.addEventListener("loadedmetadata", cancelWarmup, { once: true });
    const kick = () => {
      warmupFrame = null;
      if (warmupDone || video.readyState >= HTMLMediaElement.HAVE_METADATA) {
        cancelWarmup();
        return;
      }
      paintSurface(canvas, context, stream, null);
      if (++warmupAttempts < MAX_WARMUP_FRAMES) {
        warmupFrame = requestAnimationFrame(kick);
      } else {
        cancelWarmup();
      }
    };
    warmupFrame = requestAnimationFrame(kick);
  }

  return {
    canvas,
    context,
    stream,
    video,
    cancelWarmup,
    dispose: () => {
      cancelWarmup();
      for (const track of stream.getTracks()) track.stop();
      video.srcObject = null;
      video.remove();
    },
  };
}

function ensurePrepared(): void {
  if (prepared || active || preparedConsumers <= 0 || !supportsServerPictureInPicture()) return;
  prepared = createSurface(null);
}

function takePreparedSurface(seed: HTMLCanvasElement | null): PreparedSurface | null {
  if (!prepared) return null;
  const surface = prepared;
  prepared = null;
  surface.cancelWarmup();
  paintSurface(surface.canvas, surface.context, surface.stream, seed);
  return surface;
}

function exitVideoPictureInPicture(video: HTMLVideoElement & WebKitVideo): void {
  if (document.pictureInPictureElement === video) {
    void document.exitPictureInPicture().catch(() => undefined);
  } else if (video.webkitPresentationMode === "picture-in-picture") {
    video.webkitSetPresentationMode?.("inline");
  }
}

function closeActive(rewarm: boolean): void {
  const current = active;
  active = null;
  current?.stop();
  emit();
  if (rewarm) ensurePrepared();
}

export const serverPictureInPictureKey = (threadId: string, tabId: string) =>
  JSON.stringify([threadId, tabId]);

export function supportsServerPictureInPicture(): boolean {
  if (typeof document === "undefined") return false;
  if (typeof HTMLCanvasElement.prototype.captureStream !== "function") return false;
  const video = HTMLVideoElement.prototype as HTMLVideoElement & WebKitVideo;
  return (
    (document.pictureInPictureEnabled && typeof video.requestPictureInPicture === "function") ||
    typeof video.webkitSetPresentationMode === "function"
  );
}

/**
 * Pre-warms a paused hidden video with loaded metadata while a pop-out trigger is mounted.
 * WebKit revokes user activation across awaits, so the video must already have metadata
 * before the click handler invokes requestPictureInPicture() synchronously.
 */
export function prepareServerPictureInPicture(): () => void {
  if (!supportsServerPictureInPicture()) return () => {};
  preparedConsumers += 1;
  ensurePrepared();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    preparedConsumers = Math.max(0, preparedConsumers - 1);
    if (preparedConsumers === 0 && prepared) {
      prepared.dispose();
      prepared = null;
    }
  };
}

export type ServerPictureInPictureErrorKind =
  | "not-supported"
  | "not-allowed"
  | "not-ready"
  | "unknown";

export function classifyServerPictureInPictureError(
  error: unknown,
): ServerPictureInPictureErrorKind {
  const name =
    error instanceof Error || (typeof error === "object" && error !== null && "name" in error)
      ? String((error as { name?: unknown }).name ?? "")
      : "";
  const message =
    error instanceof Error || (typeof error === "object" && error !== null && "message" in error)
      ? String((error as { message?: unknown }).message ?? "")
      : typeof error === "string"
        ? error
        : "";
  if (
    name === "NotSupportedError" ||
    /does not support.*picture-in-picture/iu.test(message) ||
    /picture-in-picture.*not (?:available|supported)/iu.test(message)
  ) {
    return "not-supported";
  }
  if (name === "NotAllowedError" || /user activation|user gesture/iu.test(message)) {
    return "not-allowed";
  }
  if (name === "InvalidStateError" || /not ready|metadata.*not loaded/iu.test(message)) {
    return "not-ready";
  }
  return "unknown";
}

export function useServerPictureInPictureKey(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => active?.key ?? null,
    () => null,
  );
}

export function closeServerPictureInPicture(): void {
  closeActive(true);
}

/** Open during user activation, seeding the video with the currently visible frame. */
export async function openServerPictureInPicture(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly tabId: string;
  readonly seed: HTMLCanvasElement | null;
}): Promise<void> {
  closeActive(false);
  const surface = takePreparedSurface(input.seed) ?? createSurface(input.seed);
  const { canvas, video } = surface;

  const painter = createPreviewFramePainter(canvas);
  let client: PreviewStreamClient | null = null;
  let stopped = false;
  let refusals = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let stopWatchingPreview = () => {};
  let cancelMetadataWait: (() => void) | null = null;
  const onLeave = () => {
    if (active === current) closeActive(true);
  };
  const connect = async (refresh: boolean) => {
    const access = await readPreviewStreamAccess(input.environmentId, refresh);
    if (stopped) return;
    if (!access) {
      closeActive(true);
      return;
    }
    client = createPreviewStreamClient(
      {
        access,
        threadId: input.threadId,
        tabId: input.tabId,
        maxWidth: 1280,
        maxHeight: 1280,
        interactive: false,
      },
      {
        onFrame: (jpeg) => {
          refusals = 0;
          painter.paint(jpeg);
        },
        onViewport: () => undefined,
        onConnectedChange: () => undefined,
        onUnauthorized: () => {
          if (stopped) return;
          if (refusals >= 5) {
            onLeave();
            return;
          }
          retryTimer = setTimeout(() => void connect(true), 1_000 * 2 ** refusals++);
        },
        onGone: onLeave,
      },
    );
  };

  const onPresentationMode = () => {
    if (video.webkitPresentationMode !== "picture-in-picture") onLeave();
  };
  const current: ActivePictureInPicture = {
    key: serverPictureInPictureKey(input.threadId, input.tabId),
    stop: () => {
      stopped = true;
      cancelMetadataWait?.();
      cancelMetadataWait = null;
      stopWatchingPreview();
      if (retryTimer !== null) clearTimeout(retryTimer);
      client?.stop();
      painter.stop();
      video.removeEventListener("leavepictureinpicture", onLeave);
      video.removeEventListener("webkitpresentationmodechanged", onPresentationMode);
      exitVideoPictureInPicture(video);
      surface.dispose();
    },
  };
  active = current;
  emit();

  const requestEnter = (): Promise<unknown> => {
    if (document.pictureInPictureEnabled && typeof video.requestPictureInPicture === "function") {
      video.addEventListener("leavepictureinpicture", onLeave);
      return video.requestPictureInPicture();
    }
    video.addEventListener("webkitpresentationmodechanged", onPresentationMode);
    video.webkitSetPresentationMode?.("picture-in-picture");
    return Promise.resolve();
  };

  try {
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
      // Request PiP synchronously before any await so WebKit preserves user activation.
      const entering = requestEnter();
      const playing = video.play();
      const [enterResult, playResult] = await Promise.allSettled([entering, playing]);
      if (stopped) {
        exitVideoPictureInPicture(video);
        return;
      }
      if (enterResult.status === "rejected") throw enterResult.reason;
      if (playResult.status === "rejected") throw playResult.reason;
    } else {
      await video.play();
      if (stopped) return;
      if (video.readyState < HTMLMediaElement.HAVE_METADATA) {
        await new Promise<void>((resolve) => {
          const finish = () => {
            video.removeEventListener("loadedmetadata", finish);
            if (cancelMetadataWait === finish) cancelMetadataWait = null;
            resolve();
          };
          cancelMetadataWait = finish;
          video.addEventListener("loadedmetadata", finish, { once: true });
        });
      }
      if (stopped) return;
      await requestEnter();
      if (stopped) {
        exitVideoPictureInPicture(video);
        return;
      }
    }
  } catch (error) {
    if (stopped) return;
    onLeave();
    throw error;
  }
  if (active === current) {
    const atom = previewStateAtom(scopedThreadKey(input));
    const closeForPdf = (state: ThreadPreviewState) => {
      const navigation = state.sessions[input.tabId]?.navStatus;
      if (
        navigation?._tag === "Success" &&
        previewPdfAssetUrl(navigation.url, navigation.url) !== null
      ) {
        onLeave();
      }
    };
    // PDFs render in the client and cannot appear in the server's video stream.
    stopWatchingPreview = appAtomRegistry.subscribe(atom, closeForPdf);
    closeForPdf(appAtomRegistry.get(atom));
    if (active === current) void connect(false);
  }
}
