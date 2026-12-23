import type {
  BotvisAccountState,
  BotvisOfficialCodexStatus,
  BotvisOnboardingState,
} from "@botvis/contracts";
import type { BotvisLocale } from "../i18n.ts";

export type OnboardingModalStep = "welcome" | "authorizing" | "success_setup";

export type ZeroSdkLoginMethodId = "wechat" | "phone" | "google";

export interface ZeroSdkLoginMethodOption {
  readonly id: ZeroSdkLoginMethodId;
  readonly primary: boolean;
  readonly labelEn: string;
  readonly labelZh: string;
  readonly sublabelEn: string;
  readonly sublabelZh: string;
}

export const ONBOARDING_SKIPPED_STORAGE_KEY = "botvis:welcome-onboarding:skipped:v1";

export function readLocalOnboardingSkipped(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(ONBOARDING_SKIPPED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeLocalOnboardingSkipped(skipped: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (skipped) {
      window.localStorage.setItem(ONBOARDING_SKIPPED_STORAGE_KEY, "1");
    } else {
      window.localStorage.removeItem(ONBOARDING_SKIPPED_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

/**
 * Determines whether the Welcome Onboarding Modal should auto-open on first launch.
 * Non-blocking: only auto-opens when the user is NOT signed in AND onboarding has
 * never been skipped or completed (either server-side or in local storage).
 */
export function shouldAutoOpenWelcomeOnboarding(input: {
  readonly account: BotvisAccountState | null;
  readonly onboarding: BotvisOnboardingState | null;
  readonly dismissedInSession: boolean;
  readonly skippedInLocalStorage?: boolean | undefined;
}): boolean {
  if (input.dismissedInSession) return false;
  if (!input.account || input.account.connected) return false;
  if (input.skippedInLocalStorage) return false;
  if (!input.onboarding) return false;
  return input.onboarding.status === "unseen";
}

/**
 * Returns Zero-SDK login methods ordered by user locale:
 * - Chinese (`zh`): WeChat QR + Phone SMS primary, Google secondary
 * - English (`en`): Google primary, WeChat QR + Phone SMS secondary
 */
export function resolveZeroSdkLoginMethods(
  locale: BotvisLocale,
): ReadonlyArray<ZeroSdkLoginMethodOption> {
  const wechat: ZeroSdkLoginMethodOption = {
    id: "wechat",
    primary: locale === "zh",
    labelEn: "WeChat QR",
    labelZh: "微信扫码登录",
    sublabelEn: "Scan with WeChat",
    sublabelZh: "推荐 · 扫码即领 500 积分",
  };
  const phone: ZeroSdkLoginMethodOption = {
    id: "phone",
    primary: locale === "zh",
    labelEn: "Phone SMS",
    labelZh: "手机号验证码登录",
    sublabelEn: "One-time SMS code",
    sublabelZh: "免密码短信快捷登录",
  };
  const google: ZeroSdkLoginMethodOption = {
    id: "google",
    primary: locale !== "zh",
    labelEn: "Continue with Google",
    labelZh: "使用 Google 账号登录",
    sublabelEn: "Recommended · Instant 500 credits",
    sublabelZh: "海外账号快捷登录",
  };

  return locale === "zh" ? [wechat, phone, google] : [google, wechat, phone];
}

export function resolveOnboardingStep(input: {
  readonly accountConnected: boolean;
  readonly authorizing: boolean;
  readonly showSuccessStep: boolean;
}): OnboardingModalStep {
  if (input.accountConnected || input.showSuccessStep) {
    return "success_setup";
  }
  if (input.authorizing) {
    return "authorizing";
  }
  return "welcome";
}

export function computeCodexInstallProgressPercent(
  downloadedBytes: number,
  totalBytes: number | null,
): number | null {
  if (totalBytes === null || !Number.isFinite(totalBytes) || totalBytes <= 0) {
    return null;
  }
  const ratio = Math.max(0, Math.min(1, downloadedBytes / totalBytes));
  return Math.round(ratio * 100);
}

export function formatByteProgress(downloadedBytes: number, totalBytes: number | null): string {
  const toMb = (bytes: number) => `${(Math.max(0, bytes) / (1024 * 1024)).toFixed(1)} MB`;
  if (totalBytes !== null && totalBytes > 0) {
    return `${toMb(downloadedBytes)} / ${toMb(totalBytes)}`;
  }
  return downloadedBytes > 0 ? toMb(downloadedBytes) : "0.0 MB";
}

export function isCodexInstallInProgress(status: BotvisOfficialCodexStatus | null): boolean {
  if (!status) return false;
  return (
    status.installPhase === "downloading" ||
    status.installPhase === "extracting" ||
    status.installPhase === "verifying"
  );
}
