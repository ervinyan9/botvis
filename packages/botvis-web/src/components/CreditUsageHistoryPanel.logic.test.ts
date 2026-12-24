import { describe, expect, it } from "vite-plus/test";
import type { BotvisAccountUsageItem } from "@botvis/contracts";
import {
  computeDailyBarSeries,
  formatCompactTokenCount,
  formatCreditsAmount,
  formatUsageDuration,
  formatUsageMetricSummary,
} from "./CreditUsageHistoryPanel.logic.ts";

function makeUsageItem(patch: Partial<BotvisAccountUsageItem>): BotvisAccountUsageItem {
  return {
    id: 1,
    requestId: "req_1",
    category: "llm",
    model: "gpt-5.4-mini",
    capabilityCode: null,
    billingMode: "token",
    creditsCost: 0.15,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    totalTokens: 0,
    imageCount: 0,
    imageSize: null,
    videoCount: 0,
    videoResolution: null,
    videoDurationSeconds: null,
    durationMs: 850,
    createdAt: "2026-12-24T02:00:00Z",
    ...patch,
  };
}

describe("CreditUsageHistoryPanel.logic", () => {
  it("formats fractional and integer credit amounts without truncating small LLM deductions", () => {
    expect(formatCreditsAmount(0.15, "zh")).toBe("0.15");
    expect(formatCreditsAmount(57, "zh")).toBe("57");
    expect(formatCreditsAmount(1234.567, "zh")).toBe("1,234.57");
    expect(formatCreditsAmount(0, "en")).toBe("0");
  });

  it("formats token, image, and video metric summaries accurately", () => {
    expect(
      formatUsageMetricSummary(
        makeUsageItem({
          category: "llm",
          inputTokens: 1200,
          outputTokens: 480,
          cacheReadTokens: 300,
          totalTokens: 1980,
        }),
        "zh",
      ),
    ).toBe("输入 1.2k · 输出 480 · 缓存 300");

    expect(
      formatUsageMetricSummary(
        makeUsageItem({
          category: "image",
          imageCount: 2,
          imageSize: "2K",
        }),
        "zh",
      ),
    ).toBe("2 张 · 2K");

    expect(
      formatUsageMetricSummary(
        makeUsageItem({
          category: "video",
          videoCount: 1,
          videoDurationSeconds: 5,
          videoResolution: "1080p",
        }),
        "en",
      ),
    ).toBe("5s · 1080p");
  });

  it("computes normalized daily bar series with minimum visible bar height", () => {
    const bars = computeDailyBarSeries([
      { date: "2026-12-22", requests: 0, creditsSpent: 0, totalTokens: 0 },
      { date: "2026-12-23", requests: 1, creditsSpent: 0.15, totalTokens: 1200 },
      { date: "2026-12-24", requests: 2, creditsSpent: 100, totalTokens: 0 },
    ]);
    expect(bars).toHaveLength(3);
    expect(bars[0]).toMatchObject({ shortLabel: "12/22", hasSpend: false, heightPercent: 6 });
    expect(bars[1]).toMatchObject({ shortLabel: "12/23", hasSpend: true, heightPercent: 16 });
    expect(bars[2]).toMatchObject({ shortLabel: "12/24", hasSpend: true, heightPercent: 100 });
  });

  it("formats compact tokens and durations cleanly", () => {
    expect(formatCompactTokenCount(950)).toBe("950");
    expect(formatCompactTokenCount(12_400)).toBe("12.4k");
    expect(formatCompactTokenCount(2_340_000)).toBe("2.34M");
    expect(formatUsageDuration(420)).toBe("420ms");
    expect(formatUsageDuration(2450)).toBe("2.5s");
    expect(formatUsageDuration(75_000)).toBe("1m 15s");
    expect(formatUsageDuration(null)).toBe("-");
  });
});
