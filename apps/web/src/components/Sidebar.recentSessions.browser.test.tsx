import "../index.css";
import "../adaptiveSidebar/adaptiveSidebar.css";
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithQuestion,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

it("keeps the recent session list open while switching between project threads in the Bot sidebar", async () => {
  const first = threadWithQuestion("alpha", "Confirm alpha?");
  const second = threadWithQuestion("beta", "Confirm beta?");
  using _environment = installFakeEnvironment(
    [first, second].map((thread) => ({
      ...thread,
      pendingRuntimeRequest: thread.runtimeRequests![0]!,
    })),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${first.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  const sessions = screen.getByRole("button", { name: /Recent Sessions/ });
  await expect.element(sessions).toBeVisible();
  await userEvent.click(sessions);
  const beta = screen.getByRole("button", { name: /Thread beta/ }).first();
  await expect.element(beta).toBeVisible();
  await userEvent.click(beta);
  await expect.element(beta).toHaveAttribute("aria-current", "page");
  await expect.element(sessions).toHaveAttribute("aria-expanded", "true");
  const alpha = screen.getByRole("button", { name: /Thread alpha/ }).first();
  await userEvent.click(alpha);
  await expect.element(alpha).toHaveAttribute("aria-current", "page");

  // Dragging the divider resizes the recent sessions list while keeping the Bot list scrollable.
  const divider = screen.getByRole("separator", { name: /Resize recent sessions height/ });
  await expect.element(divider).toBeVisible();
  const listEl = document.querySelector<HTMLElement>("[data-botvis-recent-sessions-list]");
  expect(listEl).not.toBeNull();
  const dividerEl = divider.element() as HTMLElement;
  const startRect = dividerEl.getBoundingClientRect();
  dividerEl.dispatchEvent(
    new PointerEvent("pointerdown", {
      bubbles: true,
      button: 0,
      pointerId: 1,
      clientY: startRect.top,
    }),
  );
  dividerEl.dispatchEvent(
    new PointerEvent("pointermove", {
      bubbles: true,
      pointerId: 1,
      clientY: startRect.top + 900,
    }),
  );
  dividerEl.dispatchEvent(
    new PointerEvent("pointerup", {
      bubbles: true,
      pointerId: 1,
      clientY: startRect.top + 900,
    }),
  );
  await expect.poll(() => Number.parseFloat(listEl!.style.height)).toBeGreaterThan(150);
  const botScrollViewport = document.querySelector<HTMLElement>(
    "[data-botvis-sidebar-bots] [data-slot='scroll-area-viewport']",
  );
  expect(botScrollViewport).not.toBeNull();
  expect(botScrollViewport!.getBoundingClientRect().height).toBeGreaterThanOrEqual(135);

  // Double-clicking the divider resets back to auto height.
  await userEvent.dblClick(divider);
  await expect.poll(() => listEl!.style.height).toBe("");

  await userEvent.click(screen.getByRole("button", { name: "View session history" }));
  const history = page.getByRole("dialog", { name: "Recent Sessions" });
  await expect.element(history).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(history).not.toBeInTheDocument();
  await userEvent.click(screen.getByTestId("sidebar-view-mode-projects"));
  await expect.element(sessions).not.toBeInTheDocument();
  await userEvent.click(screen.getByTestId("sidebar-view-mode-bots"));
  await expect.element(sessions).toHaveAttribute("aria-expanded", "true");
  await userEvent.click(sessions);
  await expect.element(sessions).toHaveAttribute("aria-expanded", "false");
  await expect
    .element(screen.getByRole("button", { name: "View session history" }))
    .not.toBeInTheDocument();
});
