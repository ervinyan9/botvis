import type {
  BotvisCapabilityCatalogItem,
  BotvisCapabilityCode,
  BotvisCapabilityModelOption,
  BotvisCapabilityModelSource,
  BotvisCapabilitySlotConfig,
} from "@botvis/contracts";

export function formatBillingUnitLabel(
  billingUnit: string | null | undefined,
  locale: "zh" | "en",
): string {
  switch (billingUnit) {
    case "per_image":
      return locale === "zh" ? "/张" : "/img";
    case "per_minute":
      return locale === "zh" ? "/分钟" : "/min";
    case "per_second":
      return locale === "zh" ? "/秒" : "/s";
    case "per_call":
      return locale === "zh" ? "/次" : "/call";
    default:
      return locale === "zh" ? "/次" : "/call";
  }
}

export function getCapabilityModelPricingNotice(
  model:
    | Pick<BotvisCapabilityModelOption, "code" | "displayName" | "pricingNotice" | "defaultParams">
    | null
    | undefined,
): string | null {
  if (!model) return null;
  if (typeof model.pricingNotice === "string" && model.pricingNotice.trim().length > 0) {
    return model.pricingNotice.trim();
  }
  const paramNotice = model.defaultParams?.pricingNotice;
  if (typeof paramNotice === "string" && paramNotice.trim().length > 0) {
    return paramNotice.trim();
  }
  if (/官方直连|价格更高|高价兜底/u.test(model.displayName) || /-official$/i.test(model.code)) {
    return "官方直连兜底通道，单价较高，日常使用可切换回高性价比默认模型。";
  }
  return null;
}

export function estimateCapabilityModelCredits(
  model: BotvisCapabilityModelOption | null | undefined,
  resolution?: string | null | undefined,
  duration?: number | null | undefined,
): number | null {
  if (!model) return null;
  if (Array.isArray(model.pricingTiers) && model.pricingTiers.length > 0) {
    const exact = model.pricingTiers.find(
      (tier) =>
        (resolution ? tier.resolution === resolution : !tier.resolution) &&
        (duration != null ? tier.durationSec === duration : tier.durationSec == null),
    );
    if (exact && Number.isFinite(exact.credits) && exact.credits > 0) {
      return exact.credits;
    }
    if (resolution) {
      const byRes = model.pricingTiers.find((tier) => tier.resolution === resolution);
      if (byRes && Number.isFinite(byRes.credits) && byRes.credits > 0) {
        return byRes.credits;
      }
    }
    if (duration != null) {
      const byDur = model.pricingTiers.find((tier) => tier.durationSec === duration);
      if (byDur && Number.isFinite(byDur.credits) && byDur.credits > 0) {
        return byDur.credits;
      }
    }
  }
  return Number.isFinite(model.estimatedCredits) && model.estimatedCredits > 0
    ? model.estimatedCredits
    : null;
}

export function compactModelDisplayName(displayName: string): string {
  const idx = displayName.search(/[（(]/u);
  if (idx > 0) {
    const head = displayName.slice(0, idx).trim();
    if (head.length >= 3) return head;
  }
  return displayName;
}

export interface CapabilityDefaultDisplaySummary {
  readonly capability: BotvisCapabilityCode;
  readonly mode: "gateway" | "byok";
  readonly modelCode: string | null;
  readonly displayName: string;
  readonly compactDisplayName: string;
  readonly estimatedCredits: number | null;
  readonly unitSuffix: string;
  readonly resolution: string | null;
  readonly duration: number | null;
  readonly pricingNotice: string | null;
  readonly isOfficialFallback: boolean;
  readonly compactBadgeText: string;
  readonly followGlobalOptionText: string;
}

export function resolveCapabilityDefaultDisplaySummary(input: {
  readonly capability: BotvisCapabilityCode;
  readonly slot?: BotvisCapabilitySlotConfig | null | undefined;
  readonly catalogItem?: BotvisCapabilityCatalogItem | null | undefined;
  readonly locale: "zh" | "en";
}): CapabilityDefaultDisplaySummary {
  const { capability, slot, catalogItem, locale } = input;
  const isZh = locale === "zh";

  if (slot?.mode === "byok") {
    const byokModel = slot.byok.model?.trim() || (isZh ? "自定义模型" : "Custom model");
    return {
      capability,
      mode: "byok",
      modelCode: slot.byok.model?.trim() || null,
      displayName: byokModel,
      compactDisplayName: byokModel,
      estimatedCredits: 0,
      unitSuffix: "",
      resolution: slot.byok.defaultResolution ?? null,
      duration: slot.byok.defaultDuration ?? null,
      pricingNotice: null,
      isOfficialFallback: false,
      compactBadgeText: isZh ? `BYOK · ${byokModel}` : `BYOK · ${byokModel}`,
      followGlobalOptionText: isZh
        ? `跟随全局默认（BYOK · ${byokModel}）`
        : `Follow global default (BYOK · ${byokModel})`,
    };
  }

  const slotModelCode = slot?.gatewayModel?.trim() || null;
  const gatewayDefaultCode =
    catalogItem?.defaultModelCode ??
    catalogItem?.models.find((m) => m.isDefault)?.code ??
    catalogItem?.models[0]?.code ??
    null;
  const effectiveCode = slotModelCode ?? gatewayDefaultCode;
  const matchedModel =
    catalogItem?.models.find((m) => m.code === effectiveCode) ??
    catalogItem?.models.find((m) => m.code === gatewayDefaultCode) ??
    catalogItem?.models[0] ??
    null;

  const effectiveResolution =
    slot?.gatewayResolution?.trim() || matchedModel?.defaultResolution || null;
  const effectiveDuration = slot?.gatewayDuration ?? matchedModel?.defaultDuration ?? null;
  const displayName =
    matchedModel?.displayName ?? effectiveCode ?? (isZh ? "网关默认模型" : "Gateway default");
  const compactName = compactModelDisplayName(displayName);
  const credits = estimateCapabilityModelCredits(
    matchedModel,
    effectiveResolution,
    effectiveDuration,
  );
  const unitSuffix = formatBillingUnitLabel(matchedModel?.billingUnit, locale);
  const pricingNotice = getCapabilityModelPricingNotice(matchedModel);

  const creditChunk =
    credits !== null && credits > 0
      ? isZh
        ? ` · 约 ${credits} 积分${unitSuffix}`
        : ` · ~${credits} cr${unitSuffix}`
      : "";

  const compactBadgeText = isZh
    ? `默认：${compactName}${creditChunk}`
    : `Default: ${compactName}${creditChunk}`;
  const followGlobalOptionText = isZh
    ? `跟随全局默认（${compactName}${creditChunk}）`
    : `Follow global default (${compactName}${creditChunk})`;

  return {
    capability,
    mode: "gateway",
    modelCode: effectiveCode,
    displayName,
    compactDisplayName: compactName,
    estimatedCredits: credits,
    unitSuffix,
    resolution: effectiveResolution,
    duration: effectiveDuration,
    pricingNotice,
    isOfficialFallback: Boolean(pricingNotice),
    compactBadgeText,
    followGlobalOptionText,
  };
}

export function formatCapabilityModelOptionLabel(
  model: BotvisCapabilityModelOption,
  locale: "zh" | "en",
): string {
  const isZh = locale === "zh";
  const unit = formatBillingUnitLabel(model.billingUnit, locale);
  const parts: string[] = [model.displayName];
  if (Number.isFinite(model.estimatedCredits) && model.estimatedCredits > 0) {
    parts.push(
      isZh
        ? `约 ${model.estimatedCredits} 积分${unit}`
        : `~${model.estimatedCredits} credits${unit}`,
    );
  }
  const notice = getCapabilityModelPricingNotice(model);
  if (notice && !/官方直连|价格更高|高价兜底/u.test(model.displayName)) {
    parts.push(isZh ? "官方高价兜底" : "Official fallback");
  }
  return parts.join(" · ");
}

export function formatCapabilityModelSourceLabel(
  source: BotvisCapabilityModelSource | string | null | undefined,
  locale: "zh" | "en",
): string {
  const isZh = locale === "zh";
  switch (source) {
    case "request":
      return isZh ? "单次指定" : "Explicit";
    case "bot_override":
      return isZh ? "Bot 专属配置" : "Bot Override";
    case "global_slot":
      return isZh ? "全局默认" : "Global Default";
    case "gateway_default":
      return isZh ? "网关默认" : "Gateway Default";
    case "byok":
      return isZh ? "自定义 BYOK" : "Custom BYOK";
    default:
      return isZh ? "官方通道" : "Official";
  }
}
