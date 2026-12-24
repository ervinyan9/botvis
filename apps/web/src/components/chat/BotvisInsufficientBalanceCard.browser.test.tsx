import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";

const mockBotvisState = {
  accountSummary: {
    connected: true,
    wallet: {
      balanceCredits: 0,
      frozenCredits: 0,
      dailyLimitCredits: 1000,
      spentTodayCredits: 0,
      sessionSpentTodayCredits: 0,
    },
  } as unknown,
};

vi.mock("@botvis/web", () => ({
  useBotvisStore: () => mockBotvisState,
}));

const { BotvisInsufficientBalanceCard } = await import("./BotvisInsufficientBalanceCard");

it("shows clear balance explanation, live wallet badge, collapsible details, and triggers top-up, switch model, and retry", async () => {
  mockBotvisState.accountSummary = {
    connected: true,
    wallet: {
      balanceCredits: 0,
      frozenCredits: 0,
      dailyLimitCredits: 1000,
      spentTodayCredits: 0,
      sessionSpentTodayCredits: 0,
    },
  };

  const onTopUpCredits = vi.fn();
  const onSwitchModel = vi.fn();
  const onRetry = vi.fn();

  await using screen = await render(
    <BotvisInsufficientBalanceCard
      createdAt="2026-12-24T01:35:00.000Z"
      timestampFormat="12-hour"
      modelLabel="MiniMax-M4"
      technicalDetail="unexpected status 403 Forbidden: insufficient balance, url: https://tokenapi.youidian.com/v1/responses, request id: f8190af1"
      visibility="default"
      canRetry={true}
      hasActions={true}
      onTopUpCredits={onTopUpCredits}
      onSwitchModel={onSwitchModel}
      onRetry={onRetry}
    />,
  );

  await expect.element(screen.getByTestId("botvis-insufficient-balance-card")).toBeVisible();
  await expect
    .element(screen.getByText("Botvis official credits balance is insufficient"))
    .toBeVisible();
  await expect.element(screen.getByText("MiniMax-M4")).toBeVisible();
  await expect
    .element(screen.getByTestId("botvis-balance-card-wallet-badge"))
    .toHaveTextContent("Balance: 0 credits");

  await userEvent.click(screen.getByTestId("botvis-balance-topup-btn"));
  await userEvent.click(screen.getByTestId("botvis-balance-switch-model-btn"));
  await userEvent.click(screen.getByTestId("botvis-balance-retry-btn"));

  expect(onTopUpCredits).toHaveBeenCalledTimes(1);
  expect(onSwitchModel).toHaveBeenCalledTimes(1);
  expect(onRetry).toHaveBeenCalledTimes(1);
});

it("hides Retry when the failed turn is no longer the latest retryable run", async () => {
  mockBotvisState.accountSummary = null;

  await using screen = await render(
    <BotvisInsufficientBalanceCard
      createdAt="2026-12-24T01:35:00.000Z"
      timestampFormat="12-hour"
      modelLabel={null}
      technicalDetail="Code: botvis_insufficient_balance"
      visibility="default"
      canRetry={false}
      hasActions={true}
      onTopUpCredits={vi.fn()}
      onSwitchModel={vi.fn()}
      onRetry={vi.fn()}
    />,
  );

  await expect.element(screen.getByTestId("botvis-balance-topup-btn")).toBeVisible();
  await expect.element(screen.getByTestId("botvis-balance-switch-model-btn")).toBeVisible();
  await expect.element(screen.getByTestId("botvis-balance-retry-btn")).not.toBeInTheDocument();
});
