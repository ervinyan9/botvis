import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({ readAccess: vi.fn() }));

vi.mock(import("~/state/previewStream"), () => ({
  readPreviewStreamAccess: mocks.readAccess,
}));

import {
  classifyServerPictureInPictureError,
  closeServerPictureInPicture,
  openServerPictureInPicture,
  prepareServerPictureInPicture,
} from "./serverPictureInPicture";

function setup() {
  return {
    [Symbol.dispose]() {
      closeServerPictureInPicture();
      mocks.readAccess.mockReset();
    },
  };
}

it("cancels pending playback without reporting a failed popout", async () => {
  using _cleanup = setup();
  const opening = openServerPictureInPicture({
    environmentId: EnvironmentId.make("environment"),
    threadId: ThreadId.make("thread"),
    tabId: "tab",
    seed: null,
  });
  const video = document.querySelector("video")!;
  const tracks = (video.srcObject as MediaStream).getTracks();
  closeServerPictureInPicture();
  await expect(opening).resolves.toBeUndefined();
  expect(video.isConnected).toBe(false);
  expect(tracks.length).toBeGreaterThan(0);
  expect(tracks.every((track) => track.readyState === "ended")).toBe(true);
  expect(mocks.readAccess).not.toHaveBeenCalled();
});

it("still reports playback failures for an active popout", async () => {
  using _cleanup = setup();
  const error = new Error("Playback failed");
  using _play = vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValue(error);
  const opening = openServerPictureInPicture({
    environmentId: EnvironmentId.make("environment"),
    threadId: ThreadId.make("thread"),
    tabId: "tab",
    seed: null,
  });
  const video = document.querySelector("video")!;
  const tracks = (video.srcObject as MediaStream).getTracks();
  await expect(opening).rejects.toBe(error);
  expect(video.isConnected).toBe(false);
  expect(tracks.every((track) => track.readyState === "ended")).toBe(true);
  expect(mocks.readAccess).not.toHaveBeenCalled();
});

it("requests picture-in-picture synchronously while prepared so user activation is preserved", async () => {
  using _cleanup = setup();
  const release = prepareServerPictureInPicture();
  using _release = { [Symbol.dispose]: () => release() };

  const preparedVideo = document.querySelector("video")!;
  expect(preparedVideo).toBeInstanceOf(HTMLVideoElement);
  await vi.waitFor(() => {
    expect(preparedVideo.readyState).toBeGreaterThanOrEqual(HTMLMediaElement.HAVE_METADATA);
  });

  let requestedSynchronously = false;
  const requestPip = vi
    .spyOn(HTMLVideoElement.prototype, "requestPictureInPicture")
    .mockImplementation(() => {
      requestedSynchronously = true;
      return Promise.resolve({} as PictureInPictureWindow);
    });
  using _pip = requestPip;
  using _play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  mocks.readAccess.mockResolvedValue(null);

  const seed = document.createElement("canvas");
  seed.width = 480;
  seed.height = 300;
  seed.getContext("2d")?.fillRect(0, 0, 480, 300);

  const opening = openServerPictureInPicture({
    environmentId: EnvironmentId.make("environment"),
    threadId: ThreadId.make("thread"),
    tabId: "tab",
    seed,
  });

  // Must invoke requestPictureInPicture before the first await so WebKit preserves user activation.
  expect(requestedSynchronously).toBe(true);
  expect(requestPip).toHaveBeenCalledTimes(1);

  await expect(opening).resolves.toBeUndefined();
  closeServerPictureInPicture();

  // While a consumer still holds preparation, a fresh warm video is ready for the next click.
  const rewarmedVideo = document.querySelector("video");
  expect(rewarmedVideo).toBeInstanceOf(HTMLVideoElement);
  expect(rewarmedVideo).not.toBe(preparedVideo);

  release();
  expect(document.querySelector("video")).toBeNull();
});

it("classifies browser picture-in-picture errors accurately", () => {
  expect(
    classifyServerPictureInPictureError(
      new DOMException("The request is not triggered by a user activation.", "NotAllowedError"),
    ),
  ).toBe("not-allowed");
  expect(
    classifyServerPictureInPictureError(
      new DOMException(
        "The video element does not support the Picture-in-Picture mode.",
        "NotSupportedError",
      ),
    ),
  ).toBe("not-supported");
  expect(
    classifyServerPictureInPictureError(
      new DOMException("Metadata for the video element are not loaded yet.", "InvalidStateError"),
    ),
  ).toBe("not-ready");
  expect(classifyServerPictureInPictureError(new Error("Unexpected"))).toBe("unknown");
});
