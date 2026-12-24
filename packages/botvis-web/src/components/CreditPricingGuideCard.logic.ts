import type {
  BotvisCapabilityCatalog,
  BotvisCapabilityCatalogItem,
  BotvisCapabilityModelOption,
  BotvisModelContextPricingTier,
  BotvisModelPeakRate,
  BotvisModelPricingItem,
  BotvisModelPricingTable,
  BotvisModelTimePricing,
} from "@botvis/contracts";

export type CreditPricingCategory = "text" | "image" | "video" | "audio";

export type CreditBillingMode = "usage" | "per_image" | "per_second" | "per_call" | "per_minute";

export interface CreditPricingSpecChip {
  readonly labelZh: string;
  readonly labelEn: string;
  readonly credits: number;
}

export interface CreditPricingRow {
  readonly id: string;
  readonly category: CreditPricingCategory;
  readonly capabilityCode: string;
  readonly capabilityLabelZh: string;
  readonly capabilityLabelEn: string;
  readonly modelCode: string;
  readonly modelName: string;
  readonly isDefault: boolean;
  readonly titleZh: string;
  readonly titleEn: string;
  readonly subtitleZh: string;
  readonly subtitleEn: string;
  readonly billingMode: CreditBillingMode;
  readonly billingUnitLabelZh: string;
  readonly billingUnitLabelEn: string;
  readonly priceHeadlineZh: string;
  readonly priceHeadlineEn: string;
  readonly specChips: readonly CreditPricingSpecChip[];
  readonly source: "live" | "builtin";
}

export interface PeakPricingBadge {
  readonly id: string;
  readonly windowText: string;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly multiplier: number;
  readonly kind: "peak" | "offpeak" | "standard";
  readonly weekdaysOnly: boolean;
  readonly timezone?: string | null | undefined;
}

export interface TextModelPricingRow {
  readonly id: string;
  readonly modelCode: string;
  readonly displayName: string;
  readonly vendor: string;
  readonly channelSource: string;
  readonly billingMode: "token" | "per_call" | string;
  readonly inputCreditsPer1M: number | null;
  readonly outputCreditsPer1M: number | null;
  readonly cacheReadCreditsPer1M: number | null;
  readonly cacheWriteCreditsPer1M: number | null;
  readonly cacheWrite1hCreditsPer1M: number | null;
  readonly cacheWrite12hCreditsPer1M: number | null;
  readonly perCallCredits: number | null;
  readonly blendedCreditsPer1M: number | null;
  readonly isBaseline: boolean;
  readonly isDefault: boolean;
  readonly consumptionSpeed: number | null;
  readonly rateDescription: string;
  readonly peakBadges: readonly PeakPricingBadge[];
  readonly longContextBasis?: string | null | undefined;
  readonly longContextTiers: readonly BotvisModelContextPricingTier[];
  readonly source: "model_pricing" | "capability_catalog" | "builtin";
}

export interface CreditPricingGuideModel {
  readonly baseCreditsPerCny: number;
  readonly hasLiveCatalog: boolean;
  readonly textSource: "model_pricing" | "capability_catalog" | "builtin";
  readonly textModels: readonly TextModelPricingRow[];
  readonly hasPeakPricing: boolean;
  readonly hasConsumptionSpeed: boolean;
  readonly mediaRowsByCategory: Readonly<
    Record<Exclude<CreditPricingCategory, "text">, readonly CreditPricingRow[]>
  >;
  readonly rows: readonly CreditPricingRow[];
  readonly countsByCategory: Readonly<Record<CreditPricingCategory, number>>;
}

export const CREDIT_PRICING_CATEGORIES: ReadonlyArray<{
  readonly key: CreditPricingCategory;
  readonly labelZh: string;
  readonly labelEn: string;
}> = [
  { key: "text", labelZh: "文本对话", labelEn: "Text & Chat" },
  { key: "image", labelZh: "图片创作", labelEn: "Images" },
  { key: "video", labelZh: "视频创作", labelEn: "Videos" },
  { key: "audio", labelZh: "语音音频", labelEn: "Voice & Audio" },
];

const BUILTIN_TEXT_MODELS: readonly TextModelPricingRow[] = [
  {
    id: "builtin:text:standard",
    modelCode: "botvis-standard",
    displayName: "默认智能对话模型",
    vendor: "botvis",
    channelSource: "official",
    billingMode: "token",
    inputCreditsPer1M: 100,
    outputCreditsPer1M: 300,
    cacheReadCreditsPer1M: null,
    cacheWriteCreditsPer1M: null,
    cacheWrite1hCreditsPer1M: null,
    cacheWrite12hCreditsPer1M: null,
    perCallCredits: null,
    blendedCreditsPer1M: 150,
    isBaseline: false,
    isDefault: true,
    consumptionSpeed: null,
    rateDescription: "",
    peakBadges: [],
    longContextTiers: [],
    source: "builtin",
  },
];

const BUILTIN_MEDIA_ROWS: readonly CreditPricingRow[] = [
  {
    id: "builtin:image:generate",
    category: "image",
    capabilityCode: "image.generate",
    capabilityLabelZh: "图片生成",
    capabilityLabelEn: "Image Generation",
    modelCode: "standard-image",
    modelName: "商品主图与创意海报",
    isDefault: true,
    titleZh: "图片生成 · 商品主图与创意海报",
    titleEn: "Image Generation · Product Hero & Poster",
    subtitleZh: "按输出分辨率阶梯计费，分辨率越高细节越精细",
    subtitleEn: "Priced per image by output resolution",
    billingMode: "per_image",
    billingUnitLabelZh: "按张 · 分辨率",
    billingUnitLabelEn: "Per image · Resolution",
    priceHeadlineZh: "15 ~ 45 积分 / 张",
    priceHeadlineEn: "15-45 pts / image",
    specChips: [
      { labelZh: "1K 标准", labelEn: "1K Standard", credits: 15 },
      { labelZh: "2K 高清", labelEn: "2K HD", credits: 25 },
      { labelZh: "4K 超清", labelEn: "4K Ultra", credits: 45 },
    ],
    source: "builtin",
  },
  {
    id: "builtin:image:white_bg",
    category: "image",
    capabilityCode: "ecommerce.white_background",
    capabilityLabelZh: "电商白底图与换姿",
    capabilityLabelEn: "White Background & Pose",
    modelCode: "ecommerce-studio",
    modelName: "棚拍白底图 / 模特换姿",
    isDefault: false,
    titleZh: "电商白底图与模特换姿",
    titleEn: "White Background & Model Pose",
    subtitleZh: "一键去背棚拍白底图、保持服装细节换姿势",
    subtitleEn: "Clean studio cutouts and pose swaps keeping product details",
    billingMode: "per_image",
    billingUnitLabelZh: "按张计费",
    billingUnitLabelEn: "Per image",
    priceHeadlineZh: "12 ~ 20 积分 / 张",
    priceHeadlineEn: "12-20 pts / image",
    specChips: [
      { labelZh: "棚拍白底图", labelEn: "White background", credits: 12 },
      { labelZh: "模特换姿", labelEn: "Model pose", credits: 20 },
    ],
    source: "builtin",
  },
  {
    id: "builtin:video:generate",
    category: "video",
    capabilityCode: "video.generate",
    capabilityLabelZh: "短视频生成",
    capabilityLabelEn: "Video Generation",
    modelCode: "standard-video",
    modelName: "文生 / 图生短视频",
    isDefault: true,
    titleZh: "短视频生成 · 文生 / 图生视频",
    titleEn: "Short Video Generation",
    subtitleZh: "按生成时长（秒数）与画面清晰度阶梯计费",
    subtitleEn: "Priced by duration (seconds) and video clarity",
    billingMode: "per_second",
    billingUnitLabelZh: "按秒 · 清晰度",
    billingUnitLabelEn: "Per sec · Clarity",
    priceHeadlineZh: "约 12 积分 / 秒（60 积分起）",
    priceHeadlineEn: "~12 pts / sec (from 60 pts)",
    specChips: [
      { labelZh: "5秒 · 720p", labelEn: "5s · 720p", credits: 60 },
      { labelZh: "5秒 · 1080p", labelEn: "5s · 1080p", credits: 90 },
      { labelZh: "10秒 · 1080p", labelEn: "10s · 1080p", credits: 180 },
    ],
    source: "builtin",
  },
  {
    id: "builtin:video:parse",
    category: "video",
    capabilityCode: "video.parse",
    capabilityLabelZh: "爆款视频解析",
    capabilityLabelEn: "Video Parsing",
    modelCode: "video-parser",
    modelName: "视频链接解析与口播提取",
    isDefault: true,
    titleZh: "爆款视频解析 · 链接解析与口播提取",
    titleEn: "Video Link Parsing & Script Extraction",
    subtitleZh: "解析抖音 / YouTube 热门视频画面与口播文字稿",
    subtitleEn: "Extract Douyin & YouTube video metadata and spoken script",
    billingMode: "per_call",
    billingUnitLabelZh: "按次计费",
    billingUnitLabelEn: "Per run",
    priceHeadlineZh: "8 积分 / 次",
    priceHeadlineEn: "8 pts / run",
    specChips: [{ labelZh: "单条视频解析", labelEn: "Per video", credits: 8 }],
    source: "builtin",
  },
  {
    id: "builtin:audio:vocal",
    category: "audio",
    capabilityCode: "audio.vocal_separate",
    capabilityLabelZh: "语音与音频处理",
    capabilityLabelEn: "Voice & Audio",
    modelCode: "standard-audio",
    modelName: "配音 / 转写 / 人声分离",
    isDefault: true,
    titleZh: "语音配音、转写与人声分离",
    titleEn: "Voiceover, Transcription & Vocal Split",
    subtitleZh: "提取纯净口播人声或背景伴奏、生成商品解说配音",
    subtitleEn: "Clean vocal/BGM separation and voice narration",
    billingMode: "per_minute",
    billingUnitLabelZh: "按时长 / 次",
    billingUnitLabelEn: "Per min / run",
    priceHeadlineZh: "8 ~ 10 积分 / 次",
    priceHeadlineEn: "8-10 pts / run",
    specChips: [
      { labelZh: "人声伴奏分离", labelEn: "Vocal split", credits: 10 },
      { labelZh: "智能配音 / 转写（每分钟）", labelEn: "Voice / ASR (per min)", credits: 8 },
    ],
    source: "builtin",
  },
];

export function formatCreditsValue(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "-";
  const rounded = Math.round(value * 100) / 100;
  return rounded.toLocaleString();
}

export function formatMultiplierValue(multiplier: number): string {
  if (!Number.isFinite(multiplier)) return "1×";
  const rounded = Math.round(multiplier * 100) / 100;
  return `${rounded}×`;
}

export function formatContextTierLabel(tier: BotvisModelContextPricingTier): string {
  if (tier.tierLabel && tier.tierLabel.trim()) return tier.tierLabel.trim();
  const formatTokens = (n: number): string => {
    if (n >= 1_000_000) return `${Math.round((n / 1_000_000) * 10) / 10}M`;
    if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
    return String(n);
  };
  const min = tier.minTokens ?? 0;
  const max = tier.maxTokens ?? null;
  if (min <= 0 && max !== null) return `≤${formatTokens(max)}`;
  if (min > 0 && max === null) return `>${formatTokens(min)}`;
  if (max !== null) return `${formatTokens(min)}-${formatTokens(max)}`;
  return "标准";
}

function parseStartHour(timeText: string): number | null {
  const match = /^(\d{1,2}):\d{2}/.exec(timeText.trim());
  if (!match?.[1]) return null;
  const hour = Number(match[1]);
  return Number.isInteger(hour) && hour >= 0 && hour <= 24 ? hour : null;
}

function inferPeakLabel(
  startTime: string,
  multiplier: number,
  explicitLabel?: string | null,
): { readonly zh: string; readonly en: string; readonly kind: "peak" | "offpeak" | "standard" } {
  const kind: "peak" | "offpeak" | "standard" =
    multiplier > 1 ? "peak" : multiplier < 1 ? "offpeak" : "standard";
  const trimmed = explicitLabel?.trim();
  if (trimmed) {
    return { zh: trimmed, en: trimmed, kind };
  }
  const hour = parseStartHour(startTime);
  if (kind === "offpeak") {
    if (hour !== null && (hour >= 22 || hour < 8)) {
      return { zh: "夜间低谷", en: "Night Off-Peak", kind };
    }
    return { zh: "低谷优惠", en: "Off-Peak", kind };
  }
  if (kind === "peak") {
    if (hour !== null && hour >= 6 && hour < 12) {
      return { zh: "早高峰", en: "Morning Peak", kind };
    }
    if (hour !== null && hour >= 18) {
      return { zh: "晚高峰", en: "Evening Peak", kind };
    }
    return { zh: "高峰", en: "Peak", kind };
  }
  return { zh: "平峰", en: "Standard", kind };
}

export function buildPeakPricingBadges(
  peakRate?: BotvisModelPeakRate | null,
  timePricing?: BotvisModelTimePricing | null,
): PeakPricingBadge[] {
  const badges: PeakPricingBadge[] = [];
  const seenWindows = new Set<string>();

  if (timePricing && Array.isArray(timePricing.periods)) {
    timePricing.periods.forEach((period, index) => {
      const start = period.startTime.trim();
      const end = period.endTime.trim();
      if (!start || !end || !Number.isFinite(period.multiplier) || period.multiplier <= 0) return;
      const windowText = `${start}-${end}`;
      seenWindows.add(`${windowText}:${period.multiplier}`);
      const inferred = inferPeakLabel(start, period.multiplier, period.label);
      badges.push({
        id: `tp:${index}:${windowText}`,
        windowText,
        labelZh: inferred.zh,
        labelEn: inferred.en,
        multiplier: period.multiplier,
        kind: inferred.kind,
        weekdaysOnly: Boolean(timePricing.weekdaysOnly),
        timezone: timePricing.timezone ?? null,
      });
    });
  }

  if (
    peakRate &&
    peakRate.enabled &&
    peakRate.start.trim() &&
    peakRate.end.trim() &&
    Number.isFinite(peakRate.multiplier) &&
    peakRate.multiplier > 0
  ) {
    const windowText = `${peakRate.start.trim()}-${peakRate.end.trim()}`;
    const dedupKey = `${windowText}:${peakRate.multiplier}`;
    if (!seenWindows.has(dedupKey)) {
      const inferred = inferPeakLabel(peakRate.start, peakRate.multiplier, peakRate.label);
      badges.push({
        id: `peak:${windowText}`,
        windowText,
        labelZh: inferred.zh,
        labelEn: inferred.en,
        multiplier: peakRate.multiplier,
        kind: inferred.kind,
        weekdaysOnly: Boolean(peakRate.weekdaysOnly),
        timezone: peakRate.timezone ?? null,
      });
    }
  }

  return badges;
}

export function classifyCapabilityCategory(
  code: string,
  rawCategory?: string | null,
): CreditPricingCategory {
  const normalizedCode = code.toLowerCase();
  const normalizedCat = (rawCategory ?? "").toLowerCase();
  if (
    normalizedCode.startsWith("audio.") ||
    normalizedCode.includes("tts") ||
    normalizedCode.includes("asr") ||
    normalizedCode.includes("voice") ||
    normalizedCode.includes("speech") ||
    normalizedCat.includes("audio") ||
    normalizedCat.includes("voice")
  ) {
    return "audio";
  }
  if (normalizedCode.startsWith("video.") || normalizedCat.includes("video")) {
    return "video";
  }
  if (
    normalizedCode.startsWith("image.") ||
    normalizedCode.startsWith("ecommerce.") ||
    normalizedCat.includes("image") ||
    normalizedCat.includes("vision")
  ) {
    return "image";
  }
  return "text";
}

function inferBillingMode(
  category: CreditPricingCategory,
  code: string,
  model: BotvisCapabilityModelOption,
): CreditBillingMode {
  const raw = (model.billingUnit ?? "").toLowerCase();
  if (raw.includes("token") || raw.includes("char") || raw.includes("usage")) return "usage";
  if (raw.includes("second") || raw.includes("sec")) return "per_second";
  if (raw.includes("minute") || raw.includes("min")) return "per_minute";
  if (raw.includes("image") || raw.includes("pic")) return "per_image";
  if (raw.includes("call") || raw.includes("task") || raw.includes("run")) return "per_call";

  if (code === "video.parse") return "per_call";
  if (category === "video" || model.supportedDurations.length > 0) return "per_second";
  if (category === "image") return "per_image";
  if (category === "audio") return "per_minute";
  return "usage";
}

export function formatBillingUnitLabel(
  mode: CreditBillingMode,
  hasResolutions: boolean,
  hasDurations: boolean,
): { readonly zh: string; readonly en: string } {
  switch (mode) {
    case "usage":
      return { zh: "按 Token 用量", en: "Per 1M Tokens" };
    case "per_image":
      return hasResolutions
        ? { zh: "按张 · 分辨率", en: "Per image · Resolution" }
        : { zh: "按张计费", en: "Per image" };
    case "per_second":
      return hasResolutions
        ? { zh: "按秒 · 清晰度", en: "Per sec · Clarity" }
        : hasDurations
          ? { zh: "按秒计费", en: "Per second" }
          : { zh: "按时长计费", en: "By duration" };
    case "per_minute":
      return { zh: "按分钟 / 次", en: "Per min / run" };
    case "per_call":
    default:
      return { zh: "按次计费", en: "Per run" };
  }
}

function buildLiveSpecChips(
  category: CreditPricingCategory,
  mode: CreditBillingMode,
  model: BotvisCapabilityModelOption,
): CreditPricingSpecChip[] {
  if (model.pricingTiers && model.pricingTiers.length > 0) {
    return model.pricingTiers.slice(0, 8).map((tier) => {
      const parts: string[] = [];
      if (tier.label) {
        parts.push(tier.label);
      } else {
        if (tier.durationSec) parts.push(`${tier.durationSec}秒`);
        if (tier.resolution) parts.push(tier.resolution);
      }
      const label = parts.join(" · ") || "标准规格";
      const labelEnParts: string[] = [];
      if (tier.label) {
        labelEnParts.push(tier.label);
      } else {
        if (tier.durationSec) labelEnParts.push(`${tier.durationSec}s`);
        if (tier.resolution) labelEnParts.push(tier.resolution);
      }
      return {
        labelZh: label,
        labelEn: labelEnParts.join(" · ") || "Standard",
        credits: Math.max(1, Math.round(tier.credits)),
      };
    });
  }

  const base = Math.max(1, Math.round(model.estimatedCredits));

  if (category === "video" && model.supportedDurations.length > 0) {
    const defaultDuration = model.defaultDuration || model.supportedDurations[0] || 5;
    const perSec = base / Math.max(1, defaultDuration);
    const resSuffix = model.defaultResolution ? ` · ${model.defaultResolution}` : "";
    return model.supportedDurations.slice(0, 4).map((dur) => ({
      labelZh: `${dur}秒${resSuffix}`,
      labelEn: `${dur}s${resSuffix}`,
      credits: Math.max(1, Math.round(perSec * dur)),
    }));
  }

  if (category === "image" && model.supportedResolutions.length > 0) {
    return model.supportedResolutions.slice(0, 4).map((res, idx) => {
      const multiplier = idx === 0 ? 1 : idx === 1 ? 1.5 : 2.2;
      const isDefault = model.defaultResolution === res;
      return {
        labelZh: isDefault ? `${res}（默认）` : res,
        labelEn: isDefault ? `${res} (Default)` : res,
        credits: Math.max(1, Math.round(isDefault ? base : base * multiplier)),
      };
    });
  }

  if (mode === "per_minute") {
    return [
      {
        labelZh: "60秒 / 分钟",
        labelEn: "60s / min",
        credits: base,
      },
    ];
  }

  return [
    {
      labelZh: model.defaultResolution ? `默认 ${model.defaultResolution}` : "单次计费",
      labelEn: model.defaultResolution ? `Default ${model.defaultResolution}` : "Per run",
      credits: base,
    },
  ];
}

function buildHeadline(
  mode: CreditBillingMode,
  model: BotvisCapabilityModelOption,
  chips: readonly CreditPricingSpecChip[],
): { readonly zh: string; readonly en: string } {
  const minCredits =
    chips.length > 0
      ? Math.min(...chips.map((c) => c.credits))
      : Math.max(1, Math.round(model.estimatedCredits));
  const maxCredits =
    chips.length > 0
      ? Math.max(...chips.map((c) => c.credits))
      : Math.max(1, Math.round(model.estimatedCredits));
  const hasRange = maxCredits > minCredits;

  switch (mode) {
    case "usage":
      return {
        zh: `约 ${minCredits} 积分 / 次起`,
        en: `From ~${minCredits} pts / chat`,
      };
    case "per_image":
      return {
        zh: hasRange ? `${minCredits} ~ ${maxCredits} 积分 / 张` : `${minCredits} 积分 / 张`,
        en: hasRange ? `${minCredits}-${maxCredits} pts / image` : `${minCredits} pts / image`,
      };
    case "per_second": {
      const dur = model.defaultDuration || model.supportedDurations[0] || 5;
      const perSec = Math.max(1, Math.round(model.estimatedCredits / Math.max(1, dur)));
      return {
        zh: `约 ${perSec} 积分 / 秒（${minCredits} 积分起）`,
        en: `~${perSec} pts / sec (from ${minCredits} pts)`,
      };
    }
    case "per_minute":
      return {
        zh: `${minCredits} 积分 / 分钟`,
        en: `${minCredits} pts / min`,
      };
    case "per_call":
    default:
      return {
        zh: `${minCredits} 积分 / 次`,
        en: `${minCredits} pts / run`,
      };
  }
}

function friendlyCapabilityMeta(cap: BotvisCapabilityCatalogItem): {
  readonly labelZh: string;
  readonly labelEn: string;
  readonly subZh: string;
  readonly subEn: string;
} {
  switch (cap.code) {
    case "model.standard":
    case "llm.inference":
      return {
        labelZh: "智能对话",
        labelEn: "AI Text Chat",
        subZh: "大模型推理与编码代理",
        subEn: "LLM reasoning and coding agent",
      };
    case "image.generate":
      return {
        labelZh: "图片生成",
        labelEn: "Image Generation",
        subZh: "商品主图、种草配图与营销海报",
        subEn: "Hero visuals, social graphics, and posters",
      };
    case "ecommerce.white_background":
      return {
        labelZh: "电商白底图",
        labelEn: "White Background",
        subZh: "商品一键抠图与棚拍纯白主图",
        subEn: "One-click clean studio white-background cutouts",
      };
    case "ecommerce.pose_change":
      return {
        labelZh: "模特换姿",
        labelEn: "Model Pose Swap",
        subZh: "保留服装与商品细节，生成多角度上身图",
        subEn: "Swap model poses while preserving garment details",
      };
    case "video.generate":
      return {
        labelZh: "短视频生成",
        labelEn: "Video Generation",
        subZh: "文生视频、商品图一键生成带货短视频",
        subEn: "Turn text or product photos into short videos",
      };
    case "video.parse":
      return {
        labelZh: "爆款视频解析",
        labelEn: "Video Parse",
        subZh: "提取热门视频画面信息与口播逐字稿",
        subEn: "Extract viral video details and spoken scripts",
      };
    case "audio.vocal_separate":
      return {
        labelZh: "人声伴奏分离",
        labelEn: "Vocal Separation",
        subZh: "分离纯净人声与背景音乐伴奏",
        subEn: "Separate clean vocals from background music",
      };
    case "audio.tts":
      return {
        labelZh: "文本转语音 / 音乐",
        labelEn: "Text to Speech & Music",
        subZh: "商品口播配音、情感旁白与音频生成",
        subEn: "Voiceover narration and audio synthesis",
      };
    case "audio.voice_clone":
      return {
        labelZh: "专属声音克隆",
        labelEn: "Voice Cloning",
        subZh: "上传短人声样本，快速复刻专属主播音色",
        subEn: "Clone a custom voice from a short vocal sample",
      };
    case "audio.asr":
      return {
        labelZh: "语音转文字",
        labelEn: "Speech to Text",
        subZh: "录音、播客与视频口播自动转逐字稿",
        subEn: "Transcribe audio into editable text",
      };
    default:
      return {
        labelZh: cap.name,
        labelEn: cap.name,
        subZh: "由官方网关统一定价并自动扣费",
        subEn: "Managed by official gateway pricing table",
      };
  }
}

function mapPricingItemToTextRow(item: BotvisModelPricingItem): TextModelPricingRow {
  return {
    id: `pricing:${item.modelCode}`,
    modelCode: item.modelCode,
    displayName: item.displayName || item.modelCode,
    vendor: item.vendor || "",
    channelSource: item.channelSource || "official",
    billingMode: item.billingMode || "token",
    inputCreditsPer1M: item.billingMode === "per_call" ? null : item.inputCreditsPer1M,
    outputCreditsPer1M: item.billingMode === "per_call" ? null : item.outputCreditsPer1M,
    cacheReadCreditsPer1M: item.cacheReadCreditsPer1M ?? null,
    cacheWriteCreditsPer1M: item.cacheWriteCreditsPer1M ?? null,
    cacheWrite1hCreditsPer1M: item.cacheWrite1hCreditsPer1M ?? null,
    cacheWrite12hCreditsPer1M: item.cacheWrite12hCreditsPer1M ?? null,
    perCallCredits: item.perCallCredits ?? null,
    blendedCreditsPer1M: item.billingMode === "per_call" ? null : item.blendedCreditsPer1M,
    isBaseline: Boolean(item.isBaseline),
    isDefault: false,
    consumptionSpeed: item.consumptionSpeed ?? null,
    rateDescription: item.rateDescription || "",
    peakBadges: buildPeakPricingBadges(item.peakRate, item.timePricing),
    longContextBasis: item.longContextBasis ?? null,
    longContextTiers: item.longContextTiers ?? [],
    source: "model_pricing",
  };
}

function buildTextRowsFromCatalog(
  catalog: BotvisCapabilityCatalog | null | undefined,
): TextModelPricingRow[] {
  if (!catalog || !Array.isArray(catalog.capabilities)) return [];
  const rows: TextModelPricingRow[] = [];
  const seen = new Set<string>();

  for (const cap of catalog.capabilities) {
    if (classifyCapabilityCategory(cap.code, cap.category) !== "text") continue;
    if (!Array.isArray(cap.models)) continue;
    const sortedModels = [...cap.models].sort((a, b) => {
      const aDef = a.isDefault || a.code === cap.defaultModelCode ? 0 : 1;
      const bDef = b.isDefault || b.code === cap.defaultModelCode ? 0 : 1;
      return aDef - bDef;
    });
    for (const model of sortedModels) {
      const key = model.code.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const isDefault = Boolean(model.isDefault || model.code === cap.defaultModelCode);
      const input = model.inputCreditsPer1M ?? null;
      const output = model.outputCreditsPer1M ?? null;
      const blended =
        input !== null && output !== null
          ? Math.round((input * 0.75 + output * 0.25) * 100) / 100
          : null;
      rows.push({
        id: `cap:${cap.code}:${model.code}`,
        modelCode: model.code,
        displayName: model.displayName || model.code,
        vendor: "",
        channelSource: "official",
        billingMode: input !== null || output !== null ? "token" : "per_call",
        inputCreditsPer1M: input,
        outputCreditsPer1M: output,
        cacheReadCreditsPer1M: model.cacheReadCreditsPer1M ?? null,
        cacheWriteCreditsPer1M: model.cacheWriteCreditsPer1M ?? null,
        cacheWrite1hCreditsPer1M: null,
        cacheWrite12hCreditsPer1M: null,
        perCallCredits: input === null && output === null ? model.estimatedCredits : null,
        blendedCreditsPer1M: blended,
        isBaseline: false,
        isDefault,
        consumptionSpeed: null,
        rateDescription: "",
        peakBadges: buildPeakPricingBadges(model.peakRate, model.timePricing),
        longContextBasis: null,
        longContextTiers: [],
        source: "capability_catalog",
      });
    }
  }
  return rows;
}

export function buildCreditPricingGuide(
  catalog: BotvisCapabilityCatalog | null | undefined,
  modelPricing?: BotvisModelPricingTable | null | undefined,
): CreditPricingGuideModel {
  const baseCreditsPerCny =
    (modelPricing && modelPricing.baseCreditsPerCny > 0 ? modelPricing.baseCreditsPerCny : null) ??
    (catalog && catalog.baseCreditsPerCny > 0 ? catalog.baseCreditsPerCny : 100);

  // 1. Text / LLM models: prefer dedicated gateway /v1/model-pricing list, then /v1/capabilities LLM models, then built-in default.
  const enabledGatewayModels =
    modelPricing && Array.isArray(modelPricing.models)
      ? modelPricing.models
          .filter((m) => m.enabled !== false)
          .toSorted((a, b) => (a.sortOrder ?? 100) - (b.sortOrder ?? 100))
      : [];

  let textModels: TextModelPricingRow[];
  let textSource: "model_pricing" | "capability_catalog" | "builtin";

  if (enabledGatewayModels.length > 0) {
    textModels = enabledGatewayModels.map(mapPricingItemToTextRow);
    textSource = "model_pricing";
  } else {
    const capTextRows = buildTextRowsFromCatalog(catalog);
    if (capTextRows.length > 0) {
      textModels = capTextRows;
      textSource = "capability_catalog";
    } else {
      textModels = [...BUILTIN_TEXT_MODELS];
      textSource = "builtin";
    }
  }

  // 2. Media categories (image, video, audio): include ALL models in each capability from /v1/capabilities.
  const liveMediaRows: CreditPricingRow[] = [];
  const coveredMediaCategories = new Set<Exclude<CreditPricingCategory, "text">>();

  if (catalog && Array.isArray(catalog.capabilities) && catalog.capabilities.length > 0) {
    for (const cap of catalog.capabilities) {
      if (!cap.models || cap.models.length === 0) continue;
      const category = classifyCapabilityCategory(cap.code, cap.category);
      if (category === "text") continue;

      const capMeta = friendlyCapabilityMeta(cap);
      const sortedModels = [...cap.models].sort((a, b) => {
        const aDef = a.isDefault || a.code === cap.defaultModelCode ? 0 : 1;
        const bDef = b.isDefault || b.code === cap.defaultModelCode ? 0 : 1;
        return aDef - bDef;
      });

      for (const model of sortedModels) {
        if (
          model.estimatedCredits <= 0 &&
          (!model.pricingTiers || model.pricingTiers.length === 0)
        ) {
          continue;
        }
        const isDefault = Boolean(model.isDefault || model.code === cap.defaultModelCode);
        const billingMode = inferBillingMode(category, cap.code, model);
        const unitLabel = formatBillingUnitLabel(
          billingMode,
          model.supportedResolutions.length > 0,
          model.supportedDurations.length > 0,
        );
        const specChips = buildLiveSpecChips(category, billingMode, model);
        const headline = buildHeadline(billingMode, model, specChips);

        liveMediaRows.push({
          id: `live:${cap.code}:${model.code}`,
          category,
          capabilityCode: cap.code,
          capabilityLabelZh: capMeta.labelZh,
          capabilityLabelEn: capMeta.labelEn,
          modelCode: model.code,
          modelName: model.displayName || model.code,
          isDefault,
          titleZh: `${capMeta.labelZh} · ${model.displayName || model.code}`,
          titleEn: `${capMeta.labelEn} · ${model.displayName || model.code}`,
          subtitleZh: capMeta.subZh,
          subtitleEn: capMeta.subEn,
          billingMode,
          billingUnitLabelZh: unitLabel.zh,
          billingUnitLabelEn: unitLabel.en,
          priceHeadlineZh: headline.zh,
          priceHeadlineEn: headline.en,
          specChips,
          source: "live",
        });
        coveredMediaCategories.add(category);
      }
    }
  }

  const mergedMediaRows: CreditPricingRow[] = [...liveMediaRows];
  for (const fallback of BUILTIN_MEDIA_ROWS) {
    if (fallback.category === "text") continue;
    if (!coveredMediaCategories.has(fallback.category)) {
      mergedMediaRows.push(fallback);
    }
  }

  const mediaRowsByCategory: Record<Exclude<CreditPricingCategory, "text">, CreditPricingRow[]> = {
    image: [],
    video: [],
    audio: [],
  };
  for (const row of mergedMediaRows) {
    if (row.category !== "text") {
      mediaRowsByCategory[row.category].push(row);
    }
  }

  const countsByCategory: Record<CreditPricingCategory, number> = {
    text: textModels.length,
    image: mediaRowsByCategory.image.length,
    video: mediaRowsByCategory.video.length,
    audio: mediaRowsByCategory.audio.length,
  };

  return {
    baseCreditsPerCny,
    hasLiveCatalog: textSource !== "builtin" || liveMediaRows.length > 0,
    textSource,
    textModels,
    hasPeakPricing: textModels.some((m) => m.peakBadges.length > 0),
    hasConsumptionSpeed: textModels.some(
      (m) => m.consumptionSpeed !== null || m.rateDescription.length > 0,
    ),
    mediaRowsByCategory,
    rows: mergedMediaRows,
    countsByCategory,
  };
}
