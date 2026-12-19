import type { ServerProvider } from "@t3tools/contracts";
import {
  isProviderRateLimited,
  summarizeProviderAccountQuota,
  summarizeProviderAccountQuotaWindows,
  type ProviderAccountQuotaSummary,
} from "@t3tools/shared/providerAccountSwitch";
import { resetCountdown } from "@t3tools/shared/usageLimits";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export interface AccountQuotaWindowBadge {
  readonly key: string;
  readonly tag: string;
  readonly remainingPercent: number;
  readonly exhausted: boolean;
  readonly low: boolean;
  readonly compactReset: string | null;
  readonly window: ProviderAccountQuotaSummary;
}

export interface AccountQuotaDisplay {
  readonly windows: ReadonlyArray<AccountQuotaWindowBadge>;
  readonly exhausted: boolean;
  readonly rateLimited: boolean;
  readonly rateLimitedCompactReset: string | null;
  readonly summaryText: string | null;
}

export function formatQuotaWindowTag(quota: ProviderAccountQuotaSummary): string {
  const mins = quota.windowDurationMins;
  if (mins !== undefined && mins > 0) {
    if (mins % 1440 === 0) return `${mins / 1440}d`;
    if (mins % 60 === 0) return `${mins / 60}h`;
    return `${mins}m`;
  }
  switch (quota.windowKind) {
    case "session":
      return "5h";
    case "weekly":
      return "7d";
    case "monthly":
      return "30d";
    default:
      return quota.windowLabel;
  }
}

function formatCompactDuration(ms: number): string {
  const remaining = Math.max(0, ms);
  const days = Math.floor(remaining / DAY_MS);
  const hours = Math.floor((remaining % DAY_MS) / HOUR_MS);
  const minutes = Math.floor((remaining % HOUR_MS) / MINUTE_MS);
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${Math.max(1, minutes)}m`;
}

export function formatCompactQuotaReset(resetsAt: string | undefined, now: number): string | null {
  if (!resetsAt) return null;
  const countdown = resetCountdown(
    {
      id: "reset",
      kind: "session",
      label: "",
      usedPercent: 100,
      resetsAt,
    },
    now,
  );
  if (countdown === null) return null;
  if (countdown.kind === "now") return "↻ 0m";
  if (countdown.kind === "momentarily") return "↻ <1m";
  return `↻ ${formatCompactDuration(countdown.ms)}`;
}

export function resolveEffectiveQuotaNow(
  snapshot: ServerProvider | undefined,
  now: number,
): number {
  const providerMs = snapshot ? Date.parse(snapshot.checkedAt) : Number.NaN;
  const usageMs = snapshot?.usageLimits ? Date.parse(snapshot.usageLimits.checkedAt) : Number.NaN;
  return Math.max(
    now,
    Number.isFinite(providerMs) ? providerMs : 0,
    Number.isFinite(usageMs) ? usageMs : 0,
  );
}

export function summarizeMobileAccountQuota(
  snapshot: ServerProvider | undefined,
  now: number,
): AccountQuotaDisplay {
  const effectiveNow = resolveEffectiveQuotaNow(snapshot, now);
  const quota = summarizeProviderAccountQuota(snapshot, effectiveNow);
  const windows = summarizeProviderAccountQuotaWindows(snapshot, effectiveNow).map((window) => {
    const tag = formatQuotaWindowTag(window);
    const exhausted = window.exhausted || window.remainingPercent === 0;
    const low = exhausted || window.remainingPercent <= 15;
    const compactReset = exhausted ? formatCompactQuotaReset(window.resetsAt, effectiveNow) : null;
    return {
      key: `${window.windowKind}-${tag}`,
      tag,
      remainingPercent: window.remainingPercent,
      exhausted,
      low,
      compactReset,
      window,
    } satisfies AccountQuotaWindowBadge;
  });

  const rateLimited = isProviderRateLimited(snapshot, effectiveNow);
  const rateLimitedCompactReset = rateLimited
    ? formatCompactQuotaReset(snapshot?.rateLimitedUntil, effectiveNow)
    : null;
  const exhausted = quota?.exhausted === true || windows.some((window) => window.exhausted);
  const summaryText =
    windows.length > 0
      ? windows
          .map((window) =>
            window.compactReset
              ? `${window.tag} ${window.remainingPercent}% ${window.compactReset}`
              : `${window.tag} ${window.remainingPercent}%`,
          )
          .join(" · ")
      : null;

  return {
    windows,
    exhausted,
    rateLimited,
    rateLimitedCompactReset,
    summaryText,
  };
}

export function hasVisibleAccountQuota(quota: AccountQuotaDisplay): boolean {
  return quota.windows.length > 0 || quota.exhausted || quota.rateLimited;
}
