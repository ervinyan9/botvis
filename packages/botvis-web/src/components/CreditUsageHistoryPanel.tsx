import { useCallback, useEffect, useState } from "react";
import {
  ActivityIcon,
  CheckIcon,
  CopyIcon,
  HistoryIcon,
  ReceiptIcon,
  RefreshCwIcon,
} from "lucide-react";
import type {
  BotvisAccountState,
  BotvisAccountUsageResponse,
  BotvisUsageCategory,
  BotvisUsageItemCategory,
} from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";

import { openBotvisWelcomeOnboarding, useBotvisApi } from "../context/BotvisContext.tsx";
import { useBotvisLocale, useBotvisText } from "../i18n.ts";
import { formatAmountMinor } from "./CreditTopupPanel.logic.ts";
import {
  USAGE_CATEGORY_OPTIONS,
  USAGE_RANGE_OPTIONS,
  computeDailyBarSeries,
  formatCompactTokenCount,
  formatCreditsAmount,
  formatOrderStatusLabel,
  formatUsageCategoryLabel,
  formatUsageDuration,
  formatUsageMetricSummary,
  formatUsageRangeLabel,
  type UsageRangeDays,
} from "./CreditUsageHistoryPanel.logic.ts";

export interface CreditUsageHistoryPanelProps {
  readonly account: BotvisAccountState | null;
  readonly refreshTrigger?: number | undefined;
  readonly onUsageLoaded?: ((data: BotvisAccountUsageResponse) => void) | undefined;
}

const CATEGORY_BADGE_CLASS: Readonly<Record<BotvisUsageItemCategory, string>> = {
  llm: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  image: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  video: "border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-300",
  other: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
};

function formatDateTime(iso: string, locale: "en" | "zh"): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleString(locale === "zh" ? "zh-CN" : "en-US", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function CreditUsageHistoryPanel({
  account,
  refreshTrigger = 0,
  onUsageLoaded,
}: CreditUsageHistoryPanelProps) {
  const api = useBotvisApi();
  const locale = useBotvisLocale();
  const t = useBotvisText();

  const [subTab, setSubTab] = useState<"usage" | "orders">("usage");
  const [days, setDays] = useState<UsageRangeDays>(7);
  const [category, setCategory] = useState<BotvisUsageCategory>("all");
  const [page, setPage] = useState(1);
  const [manualReloadTick, setManualReloadTick] = useState(0);
  const [, setLastLoadedSeq] = useState(0);
  const [data, setData] = useState<BotvisAccountUsageResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const isConnected = Boolean(account?.connected);
  const reloadSeq = refreshTrigger + manualReloadTick;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads usage history from server when query parameters or refresh triggers change
  useEffect(() => {
    if (!isConnected) return;
    let cancelled = false;
    void Promise.resolve()
      .then(() => {
        if (cancelled) return null;
        setLoading(true);
        setError(null);
        return api.getCreditUsageHistory({
          days,
          page,
          pageSize: 20,
          category,
        });
      })
      .then((res) => {
        if (cancelled || !res) return;
        setData(res);
        setLastLoadedSeq(reloadSeq);
        onUsageLoaded?.(res);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, category, days, isConnected, onUsageLoaded, page, reloadSeq]);

  const handleManualReload = useCallback(() => {
    setManualReloadTick((n) => n + 1);
  }, []);

  const handleCopyRequestId = (requestId: string) => {
    if (!requestId) return;
    void navigator.clipboard?.writeText(requestId).then(() => {
      setCopiedId(requestId);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === requestId ? null : prev));
      }, 1500);
    });
  };

  if (!account?.connected) {
    return (
      <div
        data-testid="credit-usage-history-panel"
        className="flex flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card px-6 py-12 text-center"
      >
        <HistoryIcon className="size-8 text-muted-foreground/60" />
        <div className="space-y-1">
          <div className="text-sm font-semibold text-foreground">
            {t("Sign in to view credit usage history", "登录后查看积分消费明细")}
          </div>
          <p className="max-w-md text-xs text-muted-foreground">
            {t(
              "Track every AI chat, image, video, and audio deduction from the past 7 to 30 days alongside your recharge records.",
              "实时查询最近 7 天至 30 天内的 AI 对话、图片、视频与音频扣费明细及充值订单记录。",
            )}
          </p>
        </div>
        <Button size="sm" onClick={() => openBotvisWelcomeOnboarding()}>
          {t("Sign in to Botvis", "立即登录账号")}
        </Button>
      </div>
    );
  }

  const dailyBars = computeDailyBarSeries(data?.summary.daily ?? [], days <= 7 ? 7 : 14);
  const totalPages = data
    ? Math.max(1, Math.ceil(data.pagination.total / Math.max(1, data.pagination.pageSize)))
    : 1;

  return (
    <div
      data-testid="credit-usage-history-panel"
      className="space-y-4 rounded-xl border border-border bg-card p-5"
    >
      {/* Header + Sub-tabs */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <HistoryIcon className="size-4 text-primary" />
            <h3 className="text-sm font-semibold text-foreground">
              {t("Credit Usage & Billing History", "积分消费明细与充值记录")}
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t(
              "Unified real-time ledger across AI chat, image/video generation, and audio tools. Defaults to the last 7 days.",
              "统一汇总 AI 对话、图片/视频生成与音频工具的实时扣费记录，默认展示最近 7 天，可切换今日或近 30 天。",
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-background p-0.5 text-xs">
            <button
              type="button"
              data-testid="usage-subtab-usage"
              onClick={() => setSubTab("usage")}
              className={`cursor-pointer rounded-md px-2.5 py-1 font-medium ${
                subTab === "usage"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t("Usage Details", "消费明细")}
            </button>
            <button
              type="button"
              data-testid="usage-subtab-orders"
              onClick={() => setSubTab("orders")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 font-medium ${
                subTab === "orders"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <span>{t("Recharge Orders", "充值记录")}</span>
              {(data?.orders.length ?? 0) > 0 ? (
                <span className="rounded bg-background/25 px-1 font-mono text-[10px]">
                  {data?.orders.length}
                </span>
              ) : null}
            </button>
          </div>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={loading}
            onClick={handleManualReload}
          >
            <RefreshCwIcon className={`size-3 ${loading ? "animate-spin" : ""}`} />
            <span>{t("Refresh", "刷新")}</span>
          </Button>
        </div>
      </div>

      {subTab === "usage" ? (
        <div className="space-y-4">
          {/* Range & Category Filters */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="inline-flex rounded-lg border border-border bg-background p-0.5 text-xs">
              {USAGE_RANGE_OPTIONS.map((range) => (
                <button
                  key={range}
                  type="button"
                  data-testid={`usage-range-${range}d`}
                  onClick={() => {
                    setDays(range);
                    setPage(1);
                  }}
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-medium transition-colors ${
                    days === range
                      ? "bg-muted font-semibold text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {formatUsageRangeLabel(range, locale)}
                </button>
              ))}
            </div>

            <div className="inline-flex flex-wrap rounded-lg border border-border bg-background p-0.5 text-xs">
              {USAGE_CATEGORY_OPTIONS.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  data-testid={`usage-category-${cat}`}
                  onClick={() => {
                    setCategory(cat);
                    setPage(1);
                  }}
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-medium transition-colors ${
                    category === cat
                      ? "bg-muted font-semibold text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {formatUsageCategoryLabel(cat, locale)}
                </button>
              ))}
            </div>
          </div>

          {/* Summary KPI + Mini Bar Chart */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-border/60 bg-background/70 p-3.5">
              <div className="text-[11px] text-muted-foreground">
                {t(
                  `Credits Spent (${formatUsageRangeLabel(days, locale)})`,
                  `${formatUsageRangeLabel(days, locale)}累计消耗`,
                )}
              </div>
              <div
                data-testid="usage-summary-credits"
                className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground"
              >
                {data && data.summary.totalCreditsSpent > 0 ? "-" : ""}
                {formatCreditsAmount(data?.summary.totalCreditsSpent ?? 0, locale)}{" "}
                <span className="text-xs font-normal text-muted-foreground">
                  {t("credits", "积分")}
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-border/60 bg-background/70 p-3.5">
              <div className="text-[11px] text-muted-foreground">
                {t("Total Calls & Tokens", "调用次数与 Token 用量")}
              </div>
              <div
                data-testid="usage-summary-requests"
                className="mt-1 flex items-baseline gap-2 font-mono text-xl font-bold tabular-nums text-foreground"
              >
                <span>{(data?.summary.totalRequests ?? 0).toLocaleString()}</span>
                <span className="text-xs font-normal text-muted-foreground">
                  {t("calls", "次")}
                </span>
                {(data?.summary.totalTokens ?? 0) > 0 ? (
                  <span className="ml-auto text-[11px] font-medium text-muted-foreground">
                    {formatCompactTokenCount(data?.summary.totalTokens ?? 0)} tokens
                  </span>
                ) : null}
              </div>
            </div>

            <div className="rounded-lg border border-border/60 bg-background/70 p-3.5">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <ActivityIcon className="size-3" />
                  <span>{t("Daily Trend", "每日消耗趋势")}</span>
                </span>
                <span className="font-mono text-[10px]">
                  {dailyBars[0]?.shortLabel ?? ""} –{" "}
                  {dailyBars[dailyBars.length - 1]?.shortLabel ?? ""}
                </span>
              </div>
              <div data-testid="usage-daily-bars" className="mt-2 flex h-9 items-end gap-1">
                {dailyBars.length > 0 ? (
                  dailyBars.map((bar) => (
                    <Tooltip key={bar.date}>
                      <TooltipTrigger
                        render={
                          <div className="flex h-full flex-1 flex-col justify-end">
                            <div
                              className={`w-full rounded-sm transition-all ${
                                bar.hasSpend
                                  ? "bg-primary/80 hover:bg-primary"
                                  : "bg-muted-foreground/20"
                              }`}
                              style={{ height: `${bar.heightPercent}%` }}
                            />
                          </div>
                        }
                      />
                      <TooltipPopup side="top">
                        <div className="font-mono text-[11px]">
                          {bar.date}: -{formatCreditsAmount(bar.creditsSpent, locale)}{" "}
                          {t("credits", "积分")} ({bar.requests} {t("calls", "次")})
                        </div>
                      </TooltipPopup>
                    </Tooltip>
                  ))
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[11px] text-muted-foreground">
                    -
                  </div>
                )}
              </div>
            </div>
          </div>

          {error ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive-foreground">
              <span>{error}</span>
              <Button size="xs" variant="outline" onClick={handleManualReload}>
                {t("Retry", "重试")}
              </Button>
            </div>
          ) : null}

          {/* Usage Table */}
          <div className="overflow-x-auto rounded-lg border border-border/70">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border/70 bg-muted/40 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">{t("Time", "时间")}</th>
                  <th className="px-3 py-2 font-medium">{t("Category", "分类")}</th>
                  <th className="px-3 py-2 font-medium">{t("Model / Tool", "模型 / 能力")}</th>
                  <th className="px-3 py-2 font-medium">{t("Usage Detail", "用量明细")}</th>
                  <th className="px-3 py-2 text-right font-medium">{t("Latency", "耗时")}</th>
                  <th className="px-3 py-2 text-right font-medium">{t("Credits", "消耗积分")}</th>
                  <th className="px-3 py-2 text-right font-medium">{t("Ref", "单号")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60 bg-background/60">
                {loading && !data ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">
                      {t("Loading usage records...", "正在加载消费明细...")}
                    </td>
                  </tr>
                ) : (data?.items.length ?? 0) === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-10 text-center text-muted-foreground">
                      {t(
                        "No credit deductions recorded in this period.",
                        "所选时间范围内暂无积分消耗记录。",
                      )}
                    </td>
                  </tr>
                ) : (
                  data!.items.map((item) => (
                    <tr
                      key={`${item.id}-${item.requestId}`}
                      data-testid="usage-history-row"
                      className="transition-colors hover:bg-muted/30"
                    >
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-muted-foreground">
                        {formatDateTime(item.createdAt, locale)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <span
                          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium ${CATEGORY_BADGE_CLASS[item.category]}`}
                        >
                          {formatUsageCategoryLabel(item.category, locale)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-mono text-[11.5px] font-medium text-foreground">
                          {item.model || "-"}
                        </div>
                        {item.capabilityCode ? (
                          <div className="font-mono text-[10px] text-muted-foreground">
                            {item.capabilityCode}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5 text-[11.5px] text-muted-foreground">
                        {formatUsageMetricSummary(item, locale)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
                        {formatUsageDuration(item.durationMs)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                        -{formatCreditsAmount(item.creditsCost, locale)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        {item.requestId ? (
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <button
                                  type="button"
                                  onClick={() => handleCopyRequestId(item.requestId)}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground"
                                >
                                  <span>{item.requestId.slice(0, 8)}</span>
                                  {copiedId === item.requestId ? (
                                    <CheckIcon className="size-3 text-emerald-500" />
                                  ) : (
                                    <CopyIcon className="size-3" />
                                  )}
                                </button>
                              }
                            />
                            <TooltipPopup side="top">
                              <span className="font-mono text-[11px]">{item.requestId}</span>
                            </TooltipPopup>
                          </Tooltip>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {data && data.pagination.total > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                {t(
                  `${data.pagination.total.toLocaleString()} records · Page ${page} of ${totalPages}`,
                  `共 ${data.pagination.total.toLocaleString()} 条记录 · 第 ${page} / ${totalPages} 页`,
                )}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  {t("Previous", "上一页")}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={!data.pagination.hasMore || loading}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t("Next", "下一页")}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        /* Recharge Orders Sub-tab */
        <div className="space-y-3" data-testid="usage-orders-list">
          {(data?.orders.length ?? 0) === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-border/60 bg-background/60 py-10 text-center text-xs text-muted-foreground">
              <ReceiptIcon className="size-6 text-muted-foreground/60" />
              <span>{t("No recharge orders yet.", "暂无充值订单记录。")}</span>
            </div>
          ) : (
            <div className="divide-y divide-border/60 rounded-lg border border-border/70 bg-background/60">
              {data!.orders.map((ord) => (
                <div
                  key={ord.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-foreground">
                        {ord.productCode}
                      </span>
                      <Badge size="sm" variant={ord.status === "paid" ? "success" : "secondary"}>
                        {formatOrderStatusLabel(ord.status, locale)}
                      </Badge>
                    </div>
                    <div className="font-mono text-[10.5px] text-muted-foreground">
                      {ord.id} · {formatDateTime(ord.paidAt || ord.createdAt, locale)}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 font-mono tabular-nums">
                    {ord.amountMinor && ord.currency ? (
                      <span className="text-muted-foreground">
                        {formatAmountMinor(ord.amountMinor, ord.currency === "USD" ? "USD" : "CNY")}
                      </span>
                    ) : null}
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                      +{ord.creditsGranted.toLocaleString()} {t("credits", "积分")}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
