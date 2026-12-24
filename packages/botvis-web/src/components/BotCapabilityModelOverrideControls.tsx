import { AlertTriangleIcon, RotateCcwIcon, SlidersHorizontalIcon } from "lucide-react";
import type {
  BotCapabilityModelOverride,
  BotvisCapabilityCatalogItem,
  BotvisCapabilityCode,
  BotvisCapabilitySlotConfig,
} from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import {
  estimateCapabilityModelCredits,
  formatCapabilityModelOptionLabel,
  getCapabilityModelPricingNotice,
  resolveCapabilityDefaultDisplaySummary,
} from "./capabilityModelDisplay.logic.ts";

export interface BotCapabilityModelOverrideControlsProps {
  readonly capability: BotvisCapabilityCode;
  readonly override: BotCapabilityModelOverride | undefined;
  readonly slot: BotvisCapabilitySlotConfig | undefined;
  readonly catalogItem: BotvisCapabilityCatalogItem | undefined;
  readonly locale: "zh" | "en";
  readonly onChange: (next: BotCapabilityModelOverride | undefined) => void;
  readonly compactHeader?: boolean | undefined;
}

const GLOBAL_VALUE = "__global__";

export function BotCapabilityModelOverrideControls({
  capability,
  override,
  slot,
  catalogItem,
  locale,
  onChange,
  compactHeader = false,
}: BotCapabilityModelOverrideControlsProps) {
  const isZh = locale === "zh";
  const t = (en: string, zh: string) => (isZh ? zh : en);

  const globalSummary = resolveCapabilityDefaultDisplaySummary({
    capability,
    slot,
    catalogItem,
    locale,
  });

  const overrideModelCode = override?.model?.trim() || "";
  const overrideResolution = override?.resolution?.trim() || "";
  const overrideDuration =
    typeof override?.duration === "number" &&
    Number.isFinite(override.duration) &&
    override.duration > 0
      ? override.duration
      : null;

  const hasOverride = Boolean(overrideModelCode || overrideResolution || overrideDuration !== null);

  const models = catalogItem?.models ?? [];
  const effectiveModelCode = overrideModelCode || globalSummary.modelCode || "";
  const effectiveModel =
    models.find((m) => m.code === effectiveModelCode) ??
    models.find((m) => m.code === globalSummary.modelCode) ??
    models[0] ??
    null;

  const supportedResolutions = effectiveModel?.supportedResolutions ?? [];
  const supportedDurations = effectiveModel?.supportedDurations ?? [];
  const activePricingNotice = getCapabilityModelPricingNotice(effectiveModel);

  const emitCleaned = (next: BotCapabilityModelOverride) => {
    const cleanModel = next.model?.trim() || undefined;
    const cleanResolution = next.resolution?.trim() || undefined;
    const cleanDuration =
      typeof next.duration === "number" && Number.isFinite(next.duration) && next.duration > 0
        ? next.duration
        : undefined;
    if (!cleanModel && !cleanResolution && cleanDuration === undefined) {
      onChange(undefined);
      return;
    }
    onChange({
      ...(cleanModel ? { model: cleanModel } : {}),
      ...(cleanResolution ? { resolution: cleanResolution } : {}),
      ...(cleanDuration !== undefined ? { duration: cleanDuration } : {}),
    });
  };

  const handleModelChange = (rawVal: string) => {
    const nextModelCode = rawVal === GLOBAL_VALUE ? undefined : rawVal;
    const nextModelMeta =
      models.find((m) => m.code === (nextModelCode || globalSummary.modelCode)) ?? null;
    const nextResolution =
      overrideResolution &&
      nextModelMeta &&
      nextModelMeta.supportedResolutions.length > 0 &&
      !nextModelMeta.supportedResolutions.includes(overrideResolution)
        ? undefined
        : overrideResolution || undefined;
    const nextDuration =
      overrideDuration !== null &&
      nextModelMeta &&
      nextModelMeta.supportedDurations.length > 0 &&
      !nextModelMeta.supportedDurations.includes(overrideDuration)
        ? undefined
        : (overrideDuration ?? undefined);
    emitCleaned({
      model: nextModelCode,
      resolution: nextResolution,
      duration: nextDuration,
    });
  };

  const handleResolutionChange = (rawVal: string) => {
    emitCleaned({
      model: overrideModelCode || undefined,
      resolution: rawVal === GLOBAL_VALUE ? undefined : rawVal,
      duration: overrideDuration ?? undefined,
    });
  };

  const handleDurationChange = (rawVal: string) => {
    const parsed = rawVal === GLOBAL_VALUE ? undefined : Number(rawVal);
    emitCleaned({
      model: overrideModelCode || undefined,
      resolution: overrideResolution || undefined,
      duration: parsed !== undefined && Number.isFinite(parsed) && parsed > 0 ? parsed : undefined,
    });
  };

  const unknownCustomModel =
    overrideModelCode && !models.some((m) => m.code === overrideModelCode)
      ? overrideModelCode
      : null;

  const effectiveCredits = estimateCapabilityModelCredits(
    effectiveModel,
    overrideResolution || globalSummary.resolution,
    overrideDuration ?? globalSummary.duration,
  );

  return (
    <div
      data-bot-capability-model-override={capability}
      className="space-y-1.5 rounded-md border border-border/70 bg-muted/25 p-2"
    >
      {!compactHeader ? (
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
            <SlidersHorizontalIcon className="size-2.5" />
            <span>{t("Bot Model Override", "本 Bot 默认模型")}</span>
          </span>
          <div className="flex items-center gap-1.5">
            {hasOverride ? (
              <>
                <Badge variant="info" size="sm" className="text-[10px]">
                  {t("Bot Override", "Bot 专属")}
                </Badge>
                <button
                  type="button"
                  onClick={() => onChange(undefined)}
                  className="inline-flex cursor-pointer items-center gap-0.5 text-[10px] text-muted-foreground hover:text-foreground"
                >
                  <RotateCcwIcon className="size-2.5" />
                  <span>{t("Reset", "恢复全局")}</span>
                </button>
              </>
            ) : (
              <span className="text-[10px] text-muted-foreground">
                {t("Follows Global", "跟随全局")}
              </span>
            )}
          </div>
        </div>
      ) : null}

      <select
        aria-label={t(`Model override for ${capability}`, `${capability} 默认模型选择`)}
        data-bot-capability-model-select={capability}
        value={overrideModelCode || GLOBAL_VALUE}
        onChange={(e) => handleModelChange(e.target.value)}
        className="w-full rounded-md border border-border bg-background px-2 py-1 text-[11px] text-foreground"
      >
        <option value={GLOBAL_VALUE}>{globalSummary.followGlobalOptionText}</option>
        {unknownCustomModel ? (
          <option value={unknownCustomModel}>
            {unknownCustomModel} ({t("Custom", "当前已绑定")})
          </option>
        ) : null}
        {models.map((m) => (
          <option key={m.code} value={m.code}>
            {formatCapabilityModelOptionLabel(m, locale)}
          </option>
        ))}
      </select>

      {supportedResolutions.length > 0 || supportedDurations.length > 0 ? (
        <div className="grid grid-cols-2 gap-1.5">
          {supportedResolutions.length > 0 ? (
            <select
              aria-label={t(
                `Resolution override for ${capability}`,
                `${capability} 默认分辨率覆盖`,
              )}
              data-bot-capability-resolution-select={capability}
              value={overrideResolution || GLOBAL_VALUE}
              onChange={(e) => handleResolutionChange(e.target.value)}
              className="w-full rounded-md border border-border bg-background px-2 py-1 text-[10px] text-foreground"
            >
              <option value={GLOBAL_VALUE}>
                {t(
                  `Res: Global (${globalSummary.resolution ?? effectiveModel?.defaultResolution ?? "auto"})`,
                  `分辨率：跟随全局（${globalSummary.resolution ?? effectiveModel?.defaultResolution ?? "自动"}）`,
                )}
              </option>
              {supportedResolutions.map((res) => {
                const tierCredits = estimateCapabilityModelCredits(
                  effectiveModel,
                  res,
                  overrideDuration ?? globalSummary.duration,
                );
                return (
                  <option key={res} value={res}>
                    {tierCredits
                      ? `${res} (${isZh ? `${tierCredits} 积分` : `${tierCredits} cr`})`
                      : res}
                  </option>
                );
              })}
            </select>
          ) : null}

          {supportedDurations.length > 0 ? (
            <select
              aria-label={t(`Duration override for ${capability}`, `${capability} 默认时长覆盖`)}
              data-bot-capability-duration-select={capability}
              value={overrideDuration !== null ? String(overrideDuration) : GLOBAL_VALUE}
              onChange={(e) => handleDurationChange(e.target.value)}
              className="w-full rounded-md border border-border bg-background px-2 py-1 text-[10px] text-foreground"
            >
              <option value={GLOBAL_VALUE}>
                {t(
                  `Dur: Global (${globalSummary.duration ?? effectiveModel?.defaultDuration ?? "auto"}s)`,
                  `时长：跟随全局（${globalSummary.duration ?? effectiveModel?.defaultDuration ?? "自动"}秒）`,
                )}
              </option>
              {supportedDurations.map((dur) => {
                const tierCredits = estimateCapabilityModelCredits(
                  effectiveModel,
                  overrideResolution || globalSummary.resolution,
                  dur,
                );
                return (
                  <option key={dur} value={String(dur)}>
                    {tierCredits
                      ? `${dur}s (${isZh ? `${tierCredits} 积分` : `${tierCredits} cr`})`
                      : `${dur}s`}
                  </option>
                );
              })}
            </select>
          ) : null}
        </div>
      ) : null}

      {activePricingNotice ? (
        <div
          data-capability-pricing-notice={capability}
          className="flex items-start gap-1.5 rounded border border-amber-500/35 bg-amber-500/10 px-2 py-1 text-[10px] leading-snug text-amber-800 dark:text-amber-300"
        >
          <AlertTriangleIcon className="mt-0.5 size-3 shrink-0" />
          <span>
            {activePricingNotice}
            {effectiveCredits
              ? `（${t(`~${effectiveCredits} cr`, `约 ${effectiveCredits} 积分`)}）`
              : ""}
          </span>
        </div>
      ) : null}
    </div>
  );
}
