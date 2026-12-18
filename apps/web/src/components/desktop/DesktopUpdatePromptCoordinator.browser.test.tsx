import type { DesktopBridge, DesktopUpdateState } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ToastProvider } from "../ui/toast";
import { UPDATE_PROMPT_SNOOZE_STORAGE_KEY } from "./desktopUpdatePrompt.logic";

const mockState = vi.hoisted(() => ({
  updateState: null as DesktopUpdateState | null,
  threads: [] as Array<{ readonly runtime?: { readonly status?: string } }>,
}));

vi.mock("../../state/desktopUpdate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/desktopUpdate")>()),
  useDesktopUpdateState: () => mockState.updateState,
}));

vi.mock("../../state/entities", () => ({
  useServerConfigs: () => new Map(),
  useVisibleThreadShells: () => mockState.threads,
}));

import { DesktopUpdatePromptCoordinator } from "./DesktopUpdatePromptCoordinator";

function makeUpdateState(overrides: Partial<DesktopUpdateState> = {}): DesktopUpdateState {
  return {
    enabled: true,
    status: "downloaded",
    channel: "latest",
    currentVersion: "1.1.28",
    hostArch: "arm64",
    appArch: "arm64",
    runningUnderArm64Translation: false,
    availableVersion: "1.1.29",
    downloadedVersion: "1.1.29",
    releaseNotes: [],
    omittedReleaseCount: 0,
    downloadPercent: 100,
    checkedAt: "2026-12-18T01:00:00Z",
    message: null,
    errorContext: null,
    canRetry: false,
    autoDownload: true,
    autoInstallOnIdle: true,
    installPendingIdle: false,
    installing: false,
    ...overrides,
  };
}

function setup(
  updateState: DesktopUpdateState | null,
  overrides: {
    readonly threads?: Array<{ readonly runtime?: { readonly status?: string } }>;
    readonly installUpdate?: DesktopBridge["installUpdate"];
  } = {},
) {
  window.localStorage.removeItem(UPDATE_PROMPT_SNOOZE_STORAGE_KEY);
  mockState.updateState = updateState;
  mockState.threads = overrides.threads ?? [];

  const installUpdate =
    overrides.installUpdate ??
    vi.fn(async () => ({
      accepted: true,
      completed: true,
      state: makeUpdateState({ installing: true }),
    }));
  const previousBridge = window.desktopBridge;
  window.desktopBridge = {
    installUpdate,
    downloadUpdate: vi.fn(async () => ({
      accepted: true,
      completed: true,
      state: makeUpdateState(),
    })),
    scheduleInstallWhenIdle: vi.fn(async () => makeUpdateState({ installPendingIdle: true })),
    reportUserActivity: vi.fn(async () => undefined),
    openExternal: vi.fn(async () => true),
  } as unknown as DesktopBridge;

  return {
    installUpdate,
    [Symbol.dispose]() {
      if (previousBridge === undefined) {
        delete window.desktopBridge;
      } else {
        window.desktopBridge = previousBridge;
      }
      window.localStorage.removeItem(UPDATE_PROMPT_SNOOZE_STORAGE_KEY);
    },
  };
}

it("shows a non-blocking toast instead of a modal dialog when a downloaded update is ready", async () => {
  using ctx = setup(makeUpdateState());
  await using _screen = await render(
    <ToastProvider>
      <DesktopUpdatePromptCoordinator />
    </ToastProvider>,
  );

  await expect.element(page.getByText("Update 1.1.29 ready to install")).toBeVisible();
  await expect
    .element(page.getByText(/Will install automatically when idle, or restart now to update\./))
    .toBeVisible();
  expect(document.querySelector('[data-slot="dialog-popup"], [aria-modal="true"]')).toBeNull();

  await userEvent.click(page.getByRole("button", { name: "Update now" }));
  await vi.waitFor(() => {
    expect(ctx.installUpdate).toHaveBeenCalledWith("1.1.29");
  });
});

it("shows a non-blocking installing toast instead of a modal dialog while installing", async () => {
  using _ctx = setup(makeUpdateState({ installing: true }));
  await using _screen = await render(
    <ToastProvider>
      <DesktopUpdatePromptCoordinator />
    </ToastProvider>,
  );

  await expect.element(page.getByText("Updating…")).toBeVisible();
  await expect
    .element(page.getByText("Installing update 1.1.29… Botvis will restart automatically."))
    .toBeVisible();
  expect(document.querySelector('[data-slot="dialog-popup"], [aria-modal="true"]')).toBeNull();
});
