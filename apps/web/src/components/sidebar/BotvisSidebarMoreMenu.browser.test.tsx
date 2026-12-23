import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { BotvisSidebarMoreMenu } from "./BotvisSidebarMoreMenu";

const envId = EnvironmentId.make("env-test");
let mockAccountResponse: Record<string, unknown> = {
  account: {
    connected: false,
    authType: null,
    user: null,
    wallet: null,
    rechargeUrl: "https://botvis.dev/credits",
  },
};

vi.mock("~/state/environments", () => ({
  usePrimaryEnvironmentId: () => envId,
  useEnvironmentHttpBaseUrl: () => "http://127.0.0.1:3773",
}));

vi.mock("~/state/environmentFetch", () => ({
  createEnvironmentFetch: () => async () =>
    new Response(JSON.stringify(mockAccountResponse), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
}));

it("renders signed-in account summary and dispatches secondary menu navigation", async () => {
  mockAccountResponse = {
    account: {
      connected: true,
      authType: "desktop_oauth",
      user: { id: "usr_1", name: "YangKui", email: "yk@botvis.dev", avatarUrl: null },
      wallet: { balanceCredits: 2450 },
      rechargeUrl: "https://botvis.dev/credits",
    },
  };

  const close = vi.fn();
  const onNavigateAccount = vi.fn();
  const onNavigateSettings = vi.fn();
  const onNavigateAgentSettings = vi.fn();
  const onNavigateAssets = vi.fn();
  const onNavigateBotStore = vi.fn();
  const onNavigateFeedback = vi.fn();
  const noop = vi.fn();

  await using screen = await render(
    <BotvisSidebarMoreMenu
      close={close}
      pullRequestsSupported={false}
      issuesSupported={false}
      onNavigateAccount={onNavigateAccount}
      onNavigateSettings={onNavigateSettings}
      onNavigateAgentSettings={onNavigateAgentSettings}
      onNavigateAssets={onNavigateAssets}
      onNavigateBotStore={onNavigateBotStore}
      onNavigateOntology={noop}
      onNavigateSchedules={noop}
      onNavigateVault={noop}
      onNavigateUsage={noop}
      onNavigateFeedback={onNavigateFeedback}
      onNavigatePullRequests={noop}
      onNavigateIssues={noop}
    />,
  );

  await expect.element(screen.getByText("YangKui")).toBeVisible();
  await expect.element(screen.getByText("2,450")).toBeVisible();

  await userEvent.click(screen.getByText("Agent Settings"));
  expect(onNavigateAgentSettings).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);

  await userEvent.click(screen.getByText("Asset Hub"));
  expect(onNavigateAssets).toHaveBeenCalledTimes(1);

  await userEvent.click(screen.getByText("Bot Store"));
  expect(onNavigateBotStore).toHaveBeenCalledTimes(1);

  await userEvent.click(screen.getByText("Connectors"));
  expect(onNavigateAccount).toHaveBeenCalledTimes(1);

  await userEvent.click(screen.getByText("Settings"));
  expect(onNavigateSettings).toHaveBeenCalledTimes(1);

  await userEvent.click(screen.getByText("Feedback & Support"));
  expect(onNavigateFeedback).toHaveBeenCalledTimes(1);

  await userEvent.click(screen.getByText("YangKui"));
  expect(onNavigateAccount).toHaveBeenCalledTimes(2);
});
