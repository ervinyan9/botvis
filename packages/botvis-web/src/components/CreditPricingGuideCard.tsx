import { useMemo, useState } from "react";
import {
  FileTextIcon,
  ImageIcon,
  MicIcon,
  ReceiptTextIcon,
  ShieldCheckIcon,
  VideoIcon,
} from "lucide-react";
import type { BotvisCapabilityCatalog } from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import { useBotvisText } from "../i18n.ts";
import {
  buildCreditPricingGuide,
  CREDIT_PRICING_CATEGORIES,
  type CreditPricingCategory,
} from "./CreditPricingGuideCard.logic.ts";

export interface CreditPricingGuideCardProps {
  readonly catalog: BotvisCapabilityCatalog | null;
}

function CategoryIcon({ category }: { readonly category: CreditPricingCategory }) {
  switch (category) {
    case "text":
      return <FileTextIcon className="size-3.5 text-sky-500" />;
    case "image":
      return <ImageIcon className="size-3.5 text-violet-500" />;
    case "video":
      return <VideoIcon className="size-3.5 text-amber-500" />;
    case "audio":
      return <MicIcon className="size-3.5 text-emerald-500" />;
  }
}

export function CreditPricingGuideCard({ catalog }: CreditPricingGuideCardProps) {
  const t = useBotvisText();
  const [activeTab, setActiveTab] = useState<"all" | CreditPricingCategory>("all");

  const guide = useMemo(() => buildCreditPricingGuide(catalog), [catalog]);
  const visibleRows = useMemo(
    () =>
      activeTab === "all" ? guide.rows : guide.rows.filter((row) => row.category === activeTab),
    [activeTab, guide.rows],
  );

  return (
    <section
      data-testid="credit-pricing-guide"
      className="rounded-xl border border-border bg-card p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <ReceiptTextIcon className="size-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-foreground">
                {t("Credit Usage & Pricing Guide", "积分消耗说明")}
              </h2>
              <Badge variant={guide.hasLiveCatalog ? "success" : "secondary"} size="sm">
                {guide.hasLiveCatalog
                  ? t("Synced with Official Rates", "已同步最新计费标准")
                  : t("Standard Reference Rates", "内置参考标准")}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t(
                `1 CNY = ${guide.baseCreditsPerCny} credits. Credits are deducted based on actual usage across text, image, video, and audio tasks.`,
                `参考换算：1 元 = ${guide.baseCreditsPerCny} 积分。涵盖文本对话、图片、视频与语音四类能力，不同画质与时长透明计费。`,
              )}
            </p>
          </div>
        </div>

        {/* Category Filter Pills */}
        <div
          role="tablist"
          aria-label={t("Filter by media type", "按功能类型筛选")}
          className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-muted/40 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "all"}
            onClick={() => setActiveTab("all")}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              activeTab === "all"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t("All", "全部")} ({guide.rows.length})
          </button>
          {CREDIT_PRICING_CATEGORIES.map((cat) => (
            <button
              key={cat.key}
              type="button"
              role="tab"
              aria-selected={activeTab === cat.key}
              onClick={() => setActiveTab(cat.key)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                activeTab === cat.key
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t(cat.labelEn, cat.labelZh)}
            </button>
          ))}
        </div>
      </div>

      {/* Pricing Rows */}
      <div className="mt-4 grid gap-2.5">
        {visibleRows.map((row) => (
          <div
            key={row.id}
            data-pricing-category={row.category}
            className="rounded-lg border border-border/75 bg-background/70 px-3.5 py-3 transition-colors hover:border-border"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <CategoryIcon category={row.category} />
                  <span className="text-xs font-semibold text-foreground">
                    {t(row.titleEn, row.titleZh)}
                  </span>
                  <Badge variant="outline" size="sm">
                    {t(row.billingUnitLabelEn, row.billingUnitLabelZh)}
                  </Badge>
                  {row.source === "live" ? (
                    <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                      {t("Live", "实时标准")}
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {t(row.subtitleEn, row.subtitleZh)}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <div className="font-mono text-xs font-semibold tabular-nums text-foreground">
                  {t(row.priceHeadlineEn, row.priceHeadlineZh)}
                </div>
              </div>
            </div>

            {row.specChips.length > 0 ? (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-border/50 pt-2">
                {row.specChips.map((chip) => (
                  <span
                    key={`${row.id}:${chip.labelZh}`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-muted/35 px-2 py-0.5 text-[11px] text-muted-foreground"
                  >
                    <span>{t(chip.labelEn, chip.labelZh)}</span>
                    <span className="font-mono font-semibold tabular-nums text-foreground">
                      {chip.credits.toLocaleString()} {t("pts", "积分")}
                    </span>
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ))}
      </div>

      {/* Transparent billing guarantee footer */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/25 px-3 py-2 text-[11px] text-muted-foreground">
        <div className="flex items-center gap-1.5">
          <ShieldCheckIcon className="size-3.5 shrink-0 text-emerald-500" />
          <span>
            {t(
              "Failed tasks are refunded automatically. Actual cost depends on selected quality, length, and current official pricing.",
              "任务失败自动全额退还积分；实际扣费以您选择的清晰度、时长及后台实时计费标准为准。",
            )}
          </span>
        </div>
      </div>
    </section>
  );
}
