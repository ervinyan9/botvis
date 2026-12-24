import type {
  BotvisBillingCheckoutResult,
  BotvisBillingOrderStatus,
  BotvisBillingPackage,
  BotvisCreditLot,
} from "@botvis/contracts";
import type { BotvisLocale } from "../i18n.ts";

export type BillingCurrency = "CNY" | "USD";

export function defaultBillingCurrencyForLocale(locale: BotvisLocale): BillingCurrency {
  return locale === "zh" ? "CNY" : "USD";
}

export function formatPackagePrice(
  pkg: Pick<BotvisBillingPackage, "priceCny" | "priceUsd">,
  currency: BillingCurrency,
): string {
  if (currency === "USD") {
    const fixed = Number.isInteger(pkg.priceUsd)
      ? pkg.priceUsd.toLocaleString("en-US")
      : pkg.priceUsd.toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
    return `$${fixed}`;
  }
  const fixed = Number.isInteger(pkg.priceCny)
    ? pkg.priceCny.toLocaleString("en-US")
    : pkg.priceCny.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `¥${fixed}`;
}

export function formatAmountMinor(amountMinor: number, currency: BillingCurrency): string {
  const major = amountMinor / 100;
  const formatted = Number.isInteger(major) ? String(major) : major.toFixed(2);
  return currency === "USD" ? `$${formatted}` : `¥${formatted}`;
}

export function formatCatalogSyncedAt(
  iso: string | null | undefined,
  locale: BotvisLocale,
): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toLocaleString(locale === "zh" ? "zh-CN" : "en-US", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatLotSourceLabel(sourceType: string, locale: BotvisLocale): string {
  const normalized = sourceType.trim().toLowerCase();
  if (normalized === "free_trial" || normalized === "trial" || normalized === "signup_bonus") {
    return locale === "zh" ? "新用户免费体验（永久有效）" : "Free Trial (Never expires)";
  }
  if (normalized === "bonus" || normalized === "promo" || normalized === "referral") {
    return locale === "zh" ? "活动赠送积分" : "Bonus Credits";
  }
  return locale === "zh" ? "付费充值积分（365天）" : "Purchased Credits (365d)";
}

export function computeDaysUntilExpiry(expiresAt: string, nowMs: number = Date.now()): number {
  const targetMs = Date.parse(expiresAt);
  if (!Number.isFinite(targetMs)) return 0;
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return 0;
  return Math.ceil(diffMs / (24 * 60 * 60 * 1000));
}

export function isExpiringSoon(
  expiresAt: string,
  nowMs: number = Date.now(),
  thresholdDays = 7,
): boolean {
  const days = computeDaysUntilExpiry(expiresAt, nowMs);
  return days > 0 && days <= thresholdDays;
}

export function sortCreditLotsFefo(
  lots: ReadonlyArray<BotvisCreditLot> | undefined | null,
): BotvisCreditLot[] {
  if (!lots || lots.length === 0) return [];
  return lots
    .filter((lot) => lot.remainingCredits > 0)
    .toSorted((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
}

export type CheckoutFlowState =
  | { readonly phase: "idle" }
  | { readonly phase: "creating"; readonly productCode: string }
  | {
      readonly phase: "awaiting_payment";
      readonly productCode: string;
      readonly order: BotvisBillingCheckoutResult;
      readonly pollCount: number;
    }
  | {
      readonly phase: "paid";
      readonly productCode: string;
      readonly orderId: string;
      readonly creditsGranted: number;
      readonly balanceCredits: number | null;
    }
  | {
      readonly phase: "failed";
      readonly productCode: string;
      readonly orderId: string | null;
      readonly message: string;
    };

export type CheckoutFlowAction =
  | { readonly type: "start_create"; readonly productCode: string }
  | {
      readonly type: "checkout_created";
      readonly productCode: string;
      readonly order: BotvisBillingCheckoutResult;
    }
  | { readonly type: "poll_tick"; readonly orderStatus: BotvisBillingOrderStatus }
  | { readonly type: "error"; readonly message: string }
  | { readonly type: "reset" };

export function reduceCheckoutFlowState(
  state: CheckoutFlowState,
  action: CheckoutFlowAction,
): CheckoutFlowState {
  switch (action.type) {
    case "start_create":
      return { phase: "creating", productCode: action.productCode };
    case "checkout_created":
      return {
        phase: "awaiting_payment",
        productCode: action.productCode,
        order: action.order,
        pollCount: 0,
      };
    case "poll_tick": {
      if (state.phase !== "awaiting_payment") return state;
      if (action.orderStatus.status === "paid") {
        return {
          phase: "paid",
          productCode: state.productCode,
          orderId: action.orderStatus.orderId,
          creditsGranted: action.orderStatus.creditsGranted || state.order.creditsGranted,
          balanceCredits: action.orderStatus.balanceCredits ?? null,
        };
      }
      if (
        action.orderStatus.status === "failed" ||
        action.orderStatus.status === "expired" ||
        action.orderStatus.status === "cancelled"
      ) {
        return {
          phase: "failed",
          productCode: state.productCode,
          orderId: action.orderStatus.orderId,
          message:
            action.orderStatus.status === "expired"
              ? "订单已超时关闭，请重新下单。"
              : action.orderStatus.status === "cancelled"
                ? "订单已取消。"
                : "支付未成功，请重试。",
        };
      }
      return {
        ...state,
        pollCount: state.pollCount + 1,
      };
    }
    case "error":
      return {
        phase: "failed",
        productCode: "productCode" in state ? state.productCode : "",
        orderId: state.phase === "awaiting_payment" ? state.order.orderId : null,
        message: action.message,
      };
    case "reset":
      return { phase: "idle" };
  }
}
