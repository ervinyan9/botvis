import type {
  BotvisAccountUsageDailyPoint,
  BotvisAccountUsageItem,
  BotvisUsageCategory,
  BotvisUsageItemCategory,
} from "@botvis/contracts";

export type UsageLocale = "en" | "zh";

export const USAGE_RANGE_OPTIONS = [1, 7, 30] as const;
export type UsageRangeDays = (typeof USAGE_RANGE_OPTIONS)[number];

export const USAGE_CATEGORY_OPTIONS: readonly BotvisUsageCategory[] = [
  "all",
  "llm",
  "image",
  "video",
  "other",
] as const;

export function formatCreditsAmount(value: number, locale: UsageLocale = "zh"): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 100) / 100;
  return rounded.toLocaleString(locale === "zh" ? "zh-CN" : "en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

export function formatCompactTokenCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "0";
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(2)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(Math.trunc(count));
}

export function formatUsageCategoryLabel(
  category: BotvisUsageCategory | BotvisUsageItemCategory,
  locale: UsageLocale = "zh",
): string {
  if (locale === "zh") {
    switch (category) {
      case "all":
        return "全部";
      case "llm":
        return "AI 对话";
      case "image":
        return "图片生成";
      case "video":
        return "视频生成";
      case "other":
        return "音频与工具";
    }
  }
  switch (category) {
    case "all":
      return "All";
    case "llm":
      return "AI Chat";
    case "image":
      return "Images";
    case "video":
      return "Videos";
    case "other":
      return "Audio & Tools";
  }
}

export function formatUsageRangeLabel(days: UsageRangeDays, locale: UsageLocale = "zh"): string {
  if (locale === "zh") {
    if (days === 1) return "今日";
    return `近 ${days} 天`;
  }
  if (days === 1) return "Today";
  return `Last ${days}d`;
}

export function formatUsageMetricSummary(
  item: BotvisAccountUsageItem,
  locale: UsageLocale = "zh",
): string {
  if (item.category === "video") {
    const parts: string[] = [];
    if (item.videoDurationSeconds && item.videoDurationSeconds > 0) {
      parts.push(`${item.videoDurationSeconds}s`);
    }
    if (item.videoResolution) {
      parts.push(item.videoResolution);
    }
    if (item.videoCount > 1) {
      parts.push(locale === "zh" ? `${item.videoCount} 条` : `${item.videoCount} clips`);
    }
    return parts.join(" · ") || (locale === "zh" ? "视频生成" : "Video generation");
  }

  if (item.category === "image") {
    const parts: string[] = [];
    if (item.imageCount > 0) {
      parts.push(locale === "zh" ? `${item.imageCount} 张` : `${item.imageCount} img`);
    }
    if (item.imageSize) {
      parts.push(item.imageSize);
    }
    return parts.join(" · ") || (locale === "zh" ? "图片生成" : "Image generation");
  }

  if (item.totalTokens > 0) {
    const parts = [
      locale === "zh"
        ? `输入 ${formatCompactTokenCount(item.inputTokens)}`
        : `${formatCompactTokenCount(item.inputTokens)} in`,
      locale === "zh"
        ? `输出 ${formatCompactTokenCount(item.outputTokens)}`
        : `${formatCompactTokenCount(item.outputTokens)} out`,
    ];
    if (item.cacheReadTokens > 0) {
      parts.push(
        locale === "zh"
          ? `缓存 ${formatCompactTokenCount(item.cacheReadTokens)}`
          : `${formatCompactTokenCount(item.cacheReadTokens)} cache`,
      );
    }
    return parts.join(" · ");
  }

  return item.capabilityCode || item.billingMode || (locale === "zh" ? "按次计费" : "Per request");
}

export function formatUsageDuration(durationMs: number | null | undefined): string {
  if (
    durationMs === null ||
    durationMs === undefined ||
    !Number.isFinite(durationMs) ||
    durationMs <= 0
  ) {
    return "-";
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)}ms`;
  }
  const sec = durationMs / 1000;
  if (sec < 60) {
    return `${sec.toFixed(1)}s`;
  }
  const mins = Math.floor(sec / 60);
  const remSec = Math.round(sec % 60);
  return `${mins}m ${remSec}s`;
}

export function formatShortDayLabel(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length === 3) {
    return `${parts[1]}/${parts[2]}`;
  }
  return dateStr;
}

export interface UsageDailyBarItem {
  readonly date: string;
  readonly shortLabel: string;
  readonly requests: number;
  readonly creditsSpent: number;
  readonly heightPercent: number;
  readonly hasSpend: boolean;
}

export function computeDailyBarSeries(
  daily: readonly BotvisAccountUsageDailyPoint[],
  maxBars = 14,
): UsageDailyBarItem[] {
  const sliced = daily.slice(-maxBars);
  const maxSpend = sliced.reduce((acc, d) => (d.creditsSpent > acc ? d.creditsSpent : acc), 0);
  return sliced.map((point) => {
    const hasSpend = point.creditsSpent > 0;
    const heightPercent =
      hasSpend && maxSpend > 0
        ? Math.max(16, Math.round((point.creditsSpent / maxSpend) * 100))
        : 6;
    return {
      date: point.date,
      shortLabel: formatShortDayLabel(point.date),
      requests: point.requests,
      creditsSpent: point.creditsSpent,
      heightPercent,
      hasSpend,
    };
  });
}

export function formatOrderStatusLabel(status: string, locale: UsageLocale = "zh"): string {
  const normalized = status.trim().toLowerCase();
  if (locale === "zh") {
    switch (normalized) {
      case "paid":
        return "已支付";
      case "pending":
        return "待支付";
      case "failed":
        return "支付失败";
      case "expired":
        return "已过期";
      case "cancelled":
        return "已取消";
      default:
        return status;
    }
  }
  switch (normalized) {
    case "paid":
      return "Paid";
    case "pending":
      return "Pending";
    case "failed":
      return "Failed";
    case "expired":
      return "Expired";
    case "cancelled":
      return "Cancelled";
    default:
      return status;
  }
}
