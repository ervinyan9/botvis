import type { ServerProvider } from "@t3tools/contracts";
import {
  isProviderRateLimited,
  summarizeAntigravityQuotaPools,
  summarizeProviderAccountQuota,
  summarizeProviderAccountQuotaWindows,
  type ProviderAccountQuotaSummary,
} from "@t3tools/shared/providerAccountSwitch";
import { providerRateLimitUntil, resetCountdown } from "@t3tools/shared/usageLimits";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const ANTIGRAVITY_POOL_LABELS = {
  gemini: "Gemini",
  "3p": "Claude / GPT",
} as const;

export interface AccountQuotaWindowBadge {
  readonly key: string;
  readonly tag: string;
  readonly remainingPercent: number;
  readonly exhausted: boolean;
  readonly low: boolean;
  readonly compactReset: string | null;
  readonly window: ProviderAccountQuotaSummary;
}

export interface AccountQuotaPoolDisplay {
  readonly pool: "gemini" | "3p";
  readonly label: string;
  readonly active: boolean;
  readonly windows: ReadonlyArray<AccountQuotaWindowBadge>;
}

export interface AccountQuotaDisplay {
  readonly windows: ReadonlyArray<AccountQuotaWindowBadge>;
  readonly pools: ReadonlyArray<AccountQuotaPoolDisplay>;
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

function toWindowBadge(
  window: ProviderAccountQuotaSummary,
  effectiveNow: number,
): AccountQuotaWindowBadge {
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
  };
}

function formatWindowSummary(windows: ReadonlyArray<AccountQuotaWindowBadge>): string {
  return windows
    .map((window) =>
      window.compactReset
        ? `${window.tag} ${window.remainingPercent}% ${window.compactReset}`
        : `${window.tag} ${window.remainingPercent}%`,
    )
    .join(" · ");
}

export function summarizeMobileAccountQuota(
  snapshot: ServerProvider | undefined,
  now: number,
  model?: string,
): AccountQuotaDisplay {
  const effectiveNow = resolveEffectiveQuotaNow(snapshot, now);
  const quota = summarizeProviderAccountQuota(snapshot, effectiveNow, model);
  const windows = summarizeProviderAccountQuotaWindows(snapshot, effectiveNow, model).map(
    (window) => toWindowBadge(window, effectiveNow),
  );
  const pools: ReadonlyArray<AccountQuotaPoolDisplay> = snapshot
    ? summarizeAntigravityQuotaPools(snapshot, effectiveNow, model).map((entry) => ({
        pool: entry.pool,
        label: ANTIGRAVITY_POOL_LABELS[entry.pool],
        active: entry.active,
        windows: entry.windows.map((window) => toWindowBadge(window, effectiveNow)),
      }))
    : [];

  const rateLimited = isProviderRateLimited(snapshot, effectiveNow, model);
  const rateLimitedUntil = providerRateLimitUntil(snapshot, effectiveNow, model);
  const rateLimitedCompactReset = rateLimited
    ? formatCompactQuotaReset(rateLimitedUntil, effectiveNow)
    : null;
  const exhausted = quota?.exhausted === true || windows.some((window) => window.exhausted);
  const summaryText =
    pools.length > 0
      ? pools.map((pool) => `${pool.label} ${formatWindowSummary(pool.windows)}`).join("; ")
      : windows.length > 0
        ? formatWindowSummary(windows)
        : null;

  return {
    windows,
    pools,
    exhausted,
    rateLimited,
    rateLimitedCompactReset,
    summaryText,
  };
}

export function hasVisibleAccountQuota(quota: AccountQuotaDisplay): boolean {
  return quota.pools.length > 0 || quota.windows.length > 0 || quota.exhausted || quota.rateLimited;
}
