import { describe, expect, it } from "vite-plus/test";
import {
  computeDaysUntilExpiry,
  defaultBillingCurrencyForLocale,
  formatAmountMinor,
  formatLotSourceLabel,
  formatPackagePrice,
  isExpiringSoon,
  reduceCheckoutFlowState,
  sortCreditLotsFefo,
  type CheckoutFlowState,
} from "./CreditTopupPanel.logic.ts";

describe("CreditTopupPanel billing, FEFO ledger, and checkout polling reducer", () => {
  it("formats CNY/USD prices, selects default currency by locale, and sorts lots in FEFO order", () => {
    expect(defaultBillingCurrencyForLocale("zh")).toBe("CNY");
    expect(defaultBillingCurrencyForLocale("en")).toBe("USD");

    expect(formatPackagePrice({ priceCny: 10, priceUsd: 1.5 }, "CNY")).toBe("¥10");
    expect(formatPackagePrice({ priceCny: 10, priceUsd: 1.5 }, "USD")).toBe("$1.50");
    expect(formatAmountMinor(50000, "CNY")).toBe("¥500");
    expect(formatAmountMinor(150, "USD")).toBe("$1.50");

    expect(formatLotSourceLabel("free_trial", "zh")).toContain("永久有效");
    expect(formatLotSourceLabel("free_trial", "en")).toContain("Never expires");
    expect(formatLotSourceLabel("paid", "zh")).toContain("365天");

    const nowMs = Date.parse("2026-12-23T00:00:00.000Z");
    const sorted = sortCreditLotsFefo([
      {
        id: "lot_paid",
        sourceType: "paid",
        remainingCredits: 10000,
        expiresAt: "2027-12-23T00:00:00.000Z",
      },
      {
        id: "lot_empty",
        sourceType: "free_trial",
        remainingCredits: 0,
        expiresAt: "2026-12-25T00:00:00.000Z",
      },
      {
        id: "lot_trial",
        sourceType: "free_trial",
        remainingCredits: 500,
        expiresAt: "2026-12-28T00:00:00.000Z",
      },
    ]);
    expect(sorted.map((l) => l.id)).toEqual(["lot_trial", "lot_paid"]);
    expect(computeDaysUntilExpiry("2026-12-28T00:00:00.000Z", nowMs)).toBe(5);
    expect(isExpiringSoon("2026-12-28T00:00:00.000Z", nowMs)).toBe(true);
    expect(isExpiringSoon("2027-12-23T00:00:00.000Z", nowMs)).toBe(false);
  });

  it("drives checkout flow through creating -> awaiting_payment -> pending polls -> paid balance update", () => {
    let state: CheckoutFlowState = { phase: "idle" };

    state = reduceCheckoutFlowState(state, {
      type: "start_create",
      productCode: "botvis_credits_500",
    });
    expect(state).toEqual({ phase: "creating", productCode: "botvis_credits_500" });

    state = reduceCheckoutFlowState(state, {
      type: "checkout_created",
      productCode: "botvis_credits_500",
      order: {
        orderId: "ord_123",
        checkoutUrl: "https://botvis.dev/checkout/ord_123",
        creditsGranted: 52500,
        amountMinor: 50000,
        currency: "CNY",
      },
    });
    expect(state.phase).toBe("awaiting_payment");

    state = reduceCheckoutFlowState(state, {
      type: "poll_tick",
      orderStatus: {
        orderId: "ord_123",
        status: "pending",
        creditsGranted: 52500,
      },
    });
    expect(state.phase).toBe("awaiting_payment");
    if (state.phase === "awaiting_payment") {
      expect(state.pollCount).toBe(1);
    }

    state = reduceCheckoutFlowState(state, {
      type: "poll_tick",
      orderStatus: {
        orderId: "ord_123",
        status: "paid",
        creditsGranted: 52500,
        balanceCredits: 53000,
      },
    });
    expect(state).toEqual({
      phase: "paid",
      productCode: "botvis_credits_500",
      orderId: "ord_123",
      creditsGranted: 52500,
      balanceCredits: 53000,
    });

    // Expired order path
    let failedState = reduceCheckoutFlowState(
      {
        phase: "awaiting_payment",
        productCode: "botvis_credits_10",
        order: {
          orderId: "ord_exp",
          checkoutUrl: "https://botvis.dev/checkout/ord_exp",
          creditsGranted: 1000,
          amountMinor: 1000,
          currency: "CNY",
        },
        pollCount: 0,
      },
      {
        type: "poll_tick",
        orderStatus: {
          orderId: "ord_exp",
          status: "expired",
          creditsGranted: 1000,
        },
      },
    );
    expect(failedState.phase).toBe("failed");

    failedState = reduceCheckoutFlowState(failedState, { type: "reset" });
    expect(failedState).toEqual({ phase: "idle" });
  });
});
