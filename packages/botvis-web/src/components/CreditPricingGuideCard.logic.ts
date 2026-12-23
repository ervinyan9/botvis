import type {
  BotvisCapabilityCatalog,
  BotvisCapabilityCatalogItem,
  BotvisCapabilityModelOption,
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

export interface CreditPricingGuideModel {
  readonly baseCreditsPerCny: number;
  readonly hasLiveCatalog: boolean;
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

const BUILTIN_PRICING_ROWS: readonly CreditPricingRow[] = [
  {
    id: "builtin:text:standard",
    category: "text",
    capabilityCode: "model.standard",
    titleZh: "智能文字助手与文案写作",
    titleEn: "Smart AI Chat & Copywriting",
    subtitleZh: "日常问答、商品标题、详情页卖点与客服话术",
    subtitleEn: "Daily Q&A, product copy, listing scripts, and replies",
    billingMode: "usage",
    billingUnitLabelZh: "按字数用量",
    billingUnitLabelEn: "By text length",
    priceHeadlineZh: "约 2 ~ 10 积分 / 次对话",
    priceHeadlineEn: "~2 to 10 pts / chat",
    specChips: [
      { labelZh: "短句问答", labelEn: "Short Q&A", credits: 2 },
      { labelZh: "常规文案", labelEn: "Standard copy", credits: 5 },
      { labelZh: "长文深度分析", labelEn: "Long-form analysis", credits: 12 },
    ],
    source: "builtin",
  },
  {
    id: "builtin:image:generate",
    category: "image",
    capabilityCode: "image.generate",
    titleZh: "商品主图与创意海报生成",
    titleEn: "Product Hero & Poster Generation",
    subtitleZh: "支持按不同清晰度出图，清晰度越高细节越精细",
    subtitleEn: "Priced per image by output resolution",
    billingMode: "per_image",
    billingUnitLabelZh: "按张 · 分辨率",
    billingUnitLabelEn: "Per image · Resolution",
    priceHeadlineZh: "15 积分 / 张起",
    priceHeadlineEn: "From 15 pts / image",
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
    titleZh: "电商白底图与模特换姿",
    titleEn: "White Background & Model Pose",
    subtitleZh: "一键去背棚拍白底图、保持服装细节换姿势",
    subtitleEn: "Clean studio cutouts and pose swaps keeping product details",
    billingMode: "per_image",
    billingUnitLabelZh: "按张计费",
    billingUnitLabelEn: "Per image",
    priceHeadlineZh: "12 积分 / 张起",
    priceHeadlineEn: "From 12 pts / image",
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
    titleZh: "商品短视频生成（文生 / 图生视频）",
    titleEn: "Short Video Generation",
    subtitleZh: "按生成时长（秒数）与画面清晰度阶梯计费",
    subtitleEn: "Priced by duration (seconds) and video clarity",
    billingMode: "per_second",
    billingUnitLabelZh: "按秒 · 清晰度",
    billingUnitLabelEn: "Per sec · Clarity",
    priceHeadlineZh: "约 12 积分 / 秒起",
    priceHeadlineEn: "From ~12 pts / sec",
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
    titleZh: "爆款视频链接解析与口播提取",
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
    titleZh: "语音配音、转写与人声分离",
    titleEn: "Voiceover, Transcription & Vocal Split",
    subtitleZh: "提取纯净口播人声或背景伴奏、生成商品解说配音",
    subtitleEn: "Clean vocal/BGM separation and voice narration",
    billingMode: "per_minute",
    billingUnitLabelZh: "按次 / 按时长",
    billingUnitLabelEn: "Per run / duration",
    priceHeadlineZh: "10 积分 / 次起",
    priceHeadlineEn: "From 10 pts / run",
    specChips: [
      { labelZh: "人声伴奏分离", labelEn: "Vocal split", credits: 10 },
      { labelZh: "智能配音 / 转写（每分钟）", labelEn: "Voice / ASR (per min)", credits: 8 },
    ],
    source: "builtin",
  },
];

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
      return { zh: "按字数用量", en: "By text length" };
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
      return { zh: "按时长 / 次", en: "Per min / run" };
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
    return model.pricingTiers.slice(0, 4).map((tier) => {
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

  if (mode === "usage" && (model.inputCreditsPer1M || model.outputCreditsPer1M)) {
    const chips: CreditPricingSpecChip[] = [];
    if (model.inputCreditsPer1M && model.inputCreditsPer1M > 0) {
      const per10k = Math.max(1, Math.round(model.inputCreditsPer1M / 100));
      chips.push({
        labelZh: "阅读提问（每万字参考）",
        labelEn: "Input (~10k chars)",
        credits: per10k,
      });
    }
    if (model.outputCreditsPer1M && model.outputCreditsPer1M > 0) {
      const per10k = Math.max(1, Math.round(model.outputCreditsPer1M / 100));
      chips.push({
        labelZh: "生成回复（每万字参考）",
        labelEn: "Output (~10k chars)",
        credits: per10k,
      });
    }
    if (chips.length > 0) return chips;
  }

  if (category === "video" && model.supportedDurations.length > 0) {
    const defaultDuration = model.defaultDuration || model.supportedDurations[0] || 5;
    const perSec = base / Math.max(1, defaultDuration);
    const resSuffix = model.defaultResolution ? ` · ${model.defaultResolution}` : "";
    return model.supportedDurations.slice(0, 3).map((dur) => ({
      labelZh: `${dur}秒${resSuffix}`,
      labelEn: `${dur}s${resSuffix}`,
      credits: Math.max(1, Math.round(perSec * dur)),
    }));
  }

  if (category === "image" && model.supportedResolutions.length > 0) {
    return model.supportedResolutions.slice(0, 3).map((res, idx) => {
      const multiplier = idx === 0 ? 1 : idx === 1 ? 1.5 : 2.2;
      const isDefault = model.defaultResolution === res;
      return {
        labelZh: isDefault ? `${res}（默认）` : res,
        labelEn: isDefault ? `${res} (Default)` : res,
        credits: Math.max(1, Math.round(isDefault ? base : base * multiplier)),
      };
    });
  }

  return [
    {
      labelZh: model.defaultResolution ? `默认 ${model.defaultResolution}` : "单次参考",
      labelEn: model.defaultResolution ? `Default ${model.defaultResolution}` : "Standard",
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
        zh: `${minCredits} 积分 / 次起`,
        en: `From ${minCredits} pts / run`,
      };
    case "per_call":
    default:
      return {
        zh: `${minCredits} 积分 / 次`,
        en: `${minCredits} pts / run`,
      };
  }
}

function friendlyCapabilityTitle(
  cap: BotvisCapabilityCatalogItem,
  model: BotvisCapabilityModelOption,
): { readonly zh: string; readonly en: string; readonly subZh: string; readonly subEn: string } {
  switch (cap.code) {
    case "model.standard":
      return {
        zh: `智能文字对话 · ${model.displayName}`,
        en: `AI Text Chat · ${model.displayName}`,
        subZh: "日常问答、商品文案、活动策划与智能总结",
        subEn: "Q&A, product copywriting, planning, and summaries",
      };
    case "image.generate":
      return {
        zh: `图片生成 · ${model.displayName}`,
        en: `Image Generation · ${model.displayName}`,
        subZh: "商品主图、种草配图与营销海报",
        subEn: "Hero visuals, social graphics, and posters",
      };
    case "ecommerce.white_background":
      return {
        zh: `电商白底图 · ${model.displayName}`,
        en: `White Background · ${model.displayName}`,
        subZh: "商品一键抠图与棚拍纯白主图",
        subEn: "One-click clean studio white-background cutouts",
      };
    case "ecommerce.pose_change":
      return {
        zh: `模特换姿 · ${model.displayName}`,
        en: `Model Pose Swap · ${model.displayName}`,
        subZh: "保留服装与商品细节，生成多角度上身图",
        subEn: "Swap model poses while preserving garment details",
      };
    case "video.generate":
      return {
        zh: `短视频生成 · ${model.displayName}`,
        en: `Video Generation · ${model.displayName}`,
        subZh: "文生视频、商品图一键生成带货短视频",
        subEn: "Turn text or product photos into short videos",
      };
    case "video.parse":
      return {
        zh: `爆款视频解析 · ${model.displayName}`,
        en: `Video Parse · ${model.displayName}`,
        subZh: "提取热门视频画面信息与口播逐字稿",
        subEn: "Extract viral video details and spoken scripts",
      };
    case "audio.vocal_separate":
      return {
        zh: `人声与音频处理 · ${model.displayName}`,
        en: `Voice & Audio · ${model.displayName}`,
        subZh: "分离纯净人声与背景音乐伴奏",
        subEn: "Separate clean vocals from background music",
      };
    case "audio.tts":
      return {
        zh: `智能文本转语音 · ${model.displayName}`,
        en: `Text to Speech · ${model.displayName}`,
        subZh: "商品口播配音、情感旁白与音频生成",
        subEn: "Voiceover narration and audio synthesis",
      };
    case "audio.voice_clone":
      return {
        zh: `专属声音克隆 · ${model.displayName}`,
        en: `Voice Cloning · ${model.displayName}`,
        subZh: "上传短人声样本，快速复刻专属主播音色",
        subEn: "Clone a custom voice from a short vocal sample",
      };
    case "audio.asr":
      return {
        zh: `语音转文字 · ${model.displayName}`,
        en: `Speech to Text · ${model.displayName}`,
        subZh: "录音、播客与视频口播自动转逐字稿",
        subEn: "Transcribe audio into editable text",
      };
    default:
      return {
        zh: `${cap.name} · ${model.displayName}`,
        en: `${cap.name} · ${model.displayName}`,
        subZh: "由官方后台统一定价并自动扣费",
        subEn: "Managed by official pricing table",
      };
  }
}

export function buildCreditPricingGuide(
  catalog: BotvisCapabilityCatalog | null | undefined,
): CreditPricingGuideModel {
  const baseCreditsPerCny =
    catalog && catalog.baseCreditsPerCny > 0 ? catalog.baseCreditsPerCny : 100;
  const liveRows: CreditPricingRow[] = [];
  const coveredCategories = new Set<CreditPricingCategory>();
  const coveredCapabilities = new Set<string>();

  if (catalog && Array.isArray(catalog.capabilities) && catalog.capabilities.length > 0) {
    for (const cap of catalog.capabilities) {
      if (!cap.models || cap.models.length === 0) continue;
      const category = classifyCapabilityCategory(cap.code, cap.category);
      const selectedModel =
        cap.models.find((m) => m.isDefault || m.code === cap.defaultModelCode) ?? cap.models[0];
      if (!selectedModel || selectedModel.estimatedCredits <= 0) continue;

      const billingMode = inferBillingMode(category, cap.code, selectedModel);
      const unitLabel = formatBillingUnitLabel(
        billingMode,
        selectedModel.supportedResolutions.length > 0,
        selectedModel.supportedDurations.length > 0,
      );
      const specChips = buildLiveSpecChips(category, billingMode, selectedModel);
      const headline = buildHeadline(billingMode, selectedModel, specChips);
      const titles = friendlyCapabilityTitle(cap, selectedModel);

      liveRows.push({
        id: `live:${cap.code}:${selectedModel.code}`,
        category,
        capabilityCode: cap.code,
        titleZh: titles.zh,
        titleEn: titles.en,
        subtitleZh: titles.subZh,
        subtitleEn: titles.subEn,
        billingMode,
        billingUnitLabelZh: unitLabel.zh,
        billingUnitLabelEn: unitLabel.en,
        priceHeadlineZh: headline.zh,
        priceHeadlineEn: headline.en,
        specChips,
        source: "live",
      });
      coveredCategories.add(category);
      coveredCapabilities.add(cap.code);
    }
  }

  // Always guarantee all 4 categories (text / image / video / audio) have clear guidance:
  // use live admin-configured rows first, and fill any uncovered category with built-in defaults.
  const mergedRows: CreditPricingRow[] = [...liveRows];
  for (const fallback of BUILTIN_PRICING_ROWS) {
    if (
      !coveredCategories.has(fallback.category) &&
      !coveredCapabilities.has(fallback.capabilityCode)
    ) {
      mergedRows.push(fallback);
    }
  }

  const categoryOrder: Record<CreditPricingCategory, number> = {
    text: 0,
    image: 1,
    video: 2,
    audio: 3,
  };
  mergedRows.sort((a, b) => categoryOrder[a.category] - categoryOrder[b.category]);

  const countsByCategory: Record<CreditPricingCategory, number> = {
    text: 0,
    image: 0,
    video: 0,
    audio: 0,
  };
  for (const row of mergedRows) {
    countsByCategory[row.category] += 1;
  }

  return {
    baseCreditsPerCny,
    hasLiveCatalog: liveRows.length > 0,
    rows: mergedRows,
    countsByCategory,
  };
}
