import type { DesktopBridge, DesktopUpdateState } from "@t3tools/contracts";
import {
  FRONTEND_HOT_UPDATE_RELOAD_FLASH_MS,
  FRONTEND_HOT_UPDATE_STORAGE_KEY,
  markFrontendHotReloadInProgress,
  recordFrontendAutoReload,
  UiBundleUpdateBanner,
} from "@botvis/web";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../../test/render";
import { ToastProvider } from "../ui/toast";

function makeUpdateState(overrides: Partial<DesktopUpdateState> = {}): DesktopUpdateState {
  return {
    enabled: true,
    status: "up-to-date",
    channel: "latest",
    currentVersion: "2.0.0",
    hostArch: "arm64",
    appArch: "arm64",
    runningUnderArm64Translation: false,
    availableVersion: null,
    downloadedVersion: null,
    releaseNotes: [],
    omittedReleaseCount: 0,
    downloadPercent: null,
    checkedAt: "2026-12-24T01:00:00Z",
    message: null,
    errorContext: null,
    canRetry: false,
    autoDownload: true,
    autoInstallOnIdle: true,
    installPendingIdle: false,
    installing: false,
    webOtaVersion: null,
    ...overrides,
  };
}

function setupDesktopBridge(options: {
  readonly initialState?: DesktopUpdateState;
  readonly loadedWebBundleVersion?: string | null;
}) {
  window.sessionStorage.removeItem(FRONTEND_HOT_UPDATE_STORAGE_KEY);
  markFrontendHotReloadInProgress(false);

  const listeners = new Set<(state: DesktopUpdateState) => void>();
  let currentState = options.initialState ?? makeUpdateState();
  const previousBridge = window.desktopBridge;

  window.desktopBridge = {
    getWebBundleVersion: () => options.loadedWebBundleVersion ?? null,
    getUpdateState: vi.fn(async () => currentState),
    onUpdateState: (listener: (state: DesktopUpdateState) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  } as unknown as DesktopBridge;

  return {
    emit(nextState: DesktopUpdateState) {
      currentState = nextState;
      for (const listener of listeners) {
        listener(nextState);
      }
    },
    [Symbol.dispose]() {
      listeners.clear();
      markFrontendHotReloadInProgress(false);
      window.sessionStorage.removeItem(FRONTEND_HOT_UPDATE_STORAGE_KEY);
      if (previousBridge === undefined) {
        delete window.desktopBridge;
      } else {
        window.desktopBridge = previousBridge;
      }
    },
  };
}

it("flashes loading overlay and auto-reloads on desktop Web OTA update", async () => {
  using bridge = setupDesktopBridge({ loadedWebBundleVersion: null });
  const reloadPage = vi.fn();

  await using _screen = await render(
    <ToastProvider>
      <UiBundleUpdateBanner reloadPage={reloadPage} />
    </ToastProvider>,
  );

  using _timers = fakeTimers();
  await act(() => {
    bridge.emit(makeUpdateState({ webOtaVersion: "2.0.1" }));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });

  await expect.element(page.getByText(/Updating interface…|正在更新界面…/)).toBeVisible();
  await expect.element(page.getByText("v2.0.1")).toBeVisible();
  expect(reloadPage).not.toHaveBeenCalled();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(FRONTEND_HOT_UPDATE_RELOAD_FLASH_MS);
  });
  expect(reloadPage).toHaveBeenCalledTimes(1);
});

it("shows confirmation toast after auto-reload completes without looping", async () => {
  using _bridge = setupDesktopBridge({
    initialState: makeUpdateState({ webOtaVersion: "2.0.1" }),
    loadedWebBundleVersion: "2.0.1",
  });
  recordFrontendAutoReload("2.0.1");
  const reloadPage = vi.fn();

  await using _screen = await render(
    <ToastProvider>
      <UiBundleUpdateBanner reloadPage={reloadPage} />
    </ToastProvider>,
  );

  await expect.element(page.getByText(/Updated to v2\.0\.1|已自动更新至 v2\.0\.1/)).toBeVisible();
  expect(reloadPage).not.toHaveBeenCalled();
});

it("cancels frontend reload flash if a native shell update starts installing", async () => {
  using bridge = setupDesktopBridge({ loadedWebBundleVersion: null });
  const reloadPage = vi.fn();

  await using _screen = await render(
    <ToastProvider>
      <UiBundleUpdateBanner reloadPage={reloadPage} />
    </ToastProvider>,
  );

  using _timers = fakeTimers();
  await act(() => {
    bridge.emit(makeUpdateState({ webOtaVersion: "2.0.1" }));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  await expect.element(page.getByText(/Updating interface…|正在更新界面…/)).toBeVisible();

  await act(() => {
    bridge.emit(makeUpdateState({ webOtaVersion: "2.0.1", installing: true }));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(FRONTEND_HOT_UPDATE_RELOAD_FLASH_MS + 50);
  });

  expect(reloadPage).not.toHaveBeenCalled();
  await expect.element(page.getByText(/Updating interface…|正在更新界面…/)).not.toBeInTheDocument();
});
