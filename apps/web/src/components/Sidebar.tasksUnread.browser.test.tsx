import "../index.css";
import "../adaptiveSidebar/adaptiveSidebar.css";
import { createMemoryHistory } from "@tanstack/react-router";
import { minuteTick } from "@t3tools/client-runtime/clock";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { I18nProvider } from "~/i18n/I18nProvider";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import { getRouter } from "~/router";
import { resetSidebarViewModeForTest, setSidebarViewMode } from "~/sidebarViewMode/sidebarViewMode";
import { useUiStateStore } from "~/uiStateStore";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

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

function anchorNow(): Date {
  return new Date(`${minuteTick.getSnapshot()}Z`);
}

function localIso(dayOffset: number, hours: number, minutes: number): string {
  const now = anchorNow();
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + dayOffset,
    hours,
    minutes,
    0,
  ).toISOString();
}

function localDateKey(dayOffset: number): string {
  const now = anchorNow();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

it("auto-expands past date sections with unread runs, ignores skipped runs, and lets the unread banner filter directly to unread alerts", async () => {
  const thread = threadWithHistory("base", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });

  const schedules = [
    {
      id: "sched-today",
      botId: "bot-ops",
      name: "每日线上验收与 SEO 复盘",
      cron: "0 9 * * *",
      timezone: "Asia/Shanghai",
      prompt: "Run daily audit",
      enabled: true,
      nextRunAt: null,
      lastRunAt: localIso(0, 9, 0),
      createdAt: localIso(-5, 9, 0),
      updatedAt: localIso(0, 9, 0),
    },
    {
      id: "sched-yesterday",
      botId: "bot-ops",
      name: "夜间海外下载服务巡检",
      cron: "30 23 * * *",
      timezone: "Asia/Shanghai",
      prompt: "Run night patrol",
      enabled: true,
      nextRunAt: null,
      lastRunAt: localIso(-1, 23, 30),
      createdAt: localIso(-5, 9, 0),
      updatedAt: localIso(-1, 23, 30),
    },
  ];
  const occurrences = [
    {
      id: "occ-today-read",
      scheduleId: "sched-today",
      botId: "bot-ops",
      dedupeKey: "k1",
      rootTaskId: "task-today-read",
      scheduledAt: localIso(0, 9, 0),
      startedAt: localIso(0, 9, 0),
      completedAt: localIso(0, 9, 5),
      status: "completed",
      error: null,
      contextSummary: "全部站点状态正常，无异常指标",
    },
    {
      id: "occ-today-skipped",
      scheduleId: "sched-today",
      botId: "bot-ops",
      dedupeKey: "k2",
      rootTaskId: "",
      scheduledAt: localIso(0, 8, 30),
      startedAt: null,
      completedAt: localIso(0, 8, 30),
      status: "skipped",
      error: "Skipped due to concurrencyPolicy=skip (active=1, max=1)",
      contextSummary: null,
    },
    {
      id: "occ-yesterday-unread",
      scheduleId: "sched-yesterday",
      botId: "bot-ops",
      dedupeKey: "k3",
      rootTaskId: "task-yesterday-unread",
      scheduledAt: localIso(-1, 23, 30),
      startedAt: localIso(-1, 23, 30),
      completedAt: localIso(-1, 23, 34),
      status: "completed",
      error: null,
      contextSummary: "发现 1 条待复核巡检报告",
    },
    {
      id: "occ-two-days-ago-read",
      scheduleId: "sched-yesterday",
      botId: "bot-ops",
      dedupeKey: "k4",
      rootTaskId: "task-2d-read",
      scheduledAt: localIso(-2, 23, 30),
      startedAt: localIso(-2, 23, 30),
      completedAt: localIso(-2, 23, 33),
      status: "completed",
      error: null,
      contextSummary: "历史巡检已完成",
    },
  ];

  const originalFetch = globalThis.fetch.bind(globalThis);
  using _fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    if (method === "GET" && /\/schedules\/occurrences(?:\?|$)/.test(url)) {
      return new Response(JSON.stringify({ occurrences }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (method === "GET" && /\/schedules(?:\?|$)/.test(url)) {
      return new Response(JSON.stringify({ schedules }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return originalFetch(input, init);
  });

  useUiStateStore
    .getState()
    .markThreadVisited(
      `${ENVIRONMENT_ID}:botvis:conv:conv_sched_task-today-read`,
      localIso(0, 9, 10),
    );
  useUiStateStore
    .getState()
    .markThreadVisited(
      `${ENVIRONMENT_ID}:botvis:conv:conv_sched_task-2d-read`,
      localIso(-2, 23, 40),
    );

  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "zh",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  startI18n();
  await whenLocaleReady();
  resetSidebarViewModeForTest();
  setSidebarViewMode("tasks");

  await page.viewport(1280, 820);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using screen = await render(
    <I18nProvider>
      <AppRoot router={router} />
    </I18nProvider>,
    {
      // AppRoot brings its own router.
      router: false,
    },
  );

  const unreadFilterBtn = screen.getByTestId("tasks-sidebar-unread-filter");
  await expect.element(unreadFilterBtn).toBeVisible();
  await expect.element(unreadFilterBtn).toHaveTextContent("1 条未读提醒");

  // Yesterday's section has an unread run so it auto-expands and shows its unread badge,
  // while the skipped run from today is NOT counted as unread.
  const yesterdayUnreadBadge = screen.getByTestId(`tasks-sidebar-date-unread-${localDateKey(-1)}`);
  await expect.element(yesterdayUnreadBadge).toBeVisible();
  await expect.element(yesterdayUnreadBadge).toHaveTextContent("1 未读");

  const yesterdayRun = screen.getByTestId("tasks-sidebar-run-occ:occ-yesterday-unread");
  await expect.element(yesterdayRun).toBeVisible();
  await expect.element(yesterdayRun).toHaveAttribute("data-unread", "true");

  const skippedRun = screen.getByTestId("tasks-sidebar-run-occ:occ-today-skipped");
  await expect.element(skippedRun).toBeVisible();
  await expect.element(skippedRun).not.toHaveAttribute("data-unread");

  // Clicking the unread alert pill filters straight to the unread run.
  await userEvent.click(unreadFilterBtn);
  await expect.element(unreadFilterBtn).toHaveAttribute("aria-pressed", "true");
  await expect.element(yesterdayRun).toBeVisible();
  await expect.element(skippedRun).not.toBeInTheDocument();

  // Clicking the unread run marks it read, hides the unread banner, and returns to full list view.
  await userEvent.click(yesterdayRun.getByRole("button").first());
  await expect.element(unreadFilterBtn).not.toBeInTheDocument();
  await expect.element(skippedRun).toBeVisible();

  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "en",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await whenLocaleReady();
  resetSidebarViewModeForTest();
});
