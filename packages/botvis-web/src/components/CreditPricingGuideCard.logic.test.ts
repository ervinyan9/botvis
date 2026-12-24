import { describe, expect, it } from "vite-plus/test";
import type { BotvisCapabilityCatalog, BotvisModelPricingTable } from "@botvis/contracts";

import {
  buildCreditPricingGuide,
  buildPeakPricingBadges,
  classifyCapabilityCategory,
  CREDIT_PRICING_CATEGORIES,
} from "./CreditPricingGuideCard.logic.ts";

describe("CreditPricingGuideCard.logic", () => {
  it("exposes strictly the 4 typed categories without an All tab", () => {
    expect(CREDIT_PRICING_CATEGORIES.map((c) => c.key)).toEqual([
      "text",
      "image",
      "video",
      "audio",
    ]);
  });

  it("provides built-in 4-category defaults (text, image, video, audio) when catalogs are absent", () => {
    const guide = buildCreditPricingGuide(null, null);
    expect(guide.baseCreditsPerCny).toBe(100);
    expect(guide.hasLiveCatalog).toBe(false);
    expect(guide.textSource).toBe("builtin");
    expect(guide.countsByCategory.text).toBeGreaterThan(0);
    expect(guide.countsByCategory.image).toBeGreaterThan(0);
    expect(guide.countsByCategory.video).toBeGreaterThan(0);
    expect(guide.countsByCategory.audio).toBeGreaterThan(0);
  });

  it("uses gateway modelPricing table for text models with input, output, cache read/write, peak/off-peak windows, and long-context tiers", () => {
    const modelPricing: BotvisModelPricingTable = {
      catalogVersion: "v2",
      generatedAt: "2026-12-24T02:00:00.000Z",
      baseCreditsPerCny: 100,
      baselineModelCode: "claude-sonnet-4-6",
      inputWeight: 0.75,
      outputWeight: 0.25,
      models: [
        {
          modelCode: "claude-sonnet-4-6",
          displayName: "Claude Sonnet 4.6",
          vendor: "anthropic",
          channelSource: "official",
          billingMode: "token",
          inputCreditsPer1M: 300,
          outputCreditsPer1M: 1500,
          cacheReadCreditsPer1M: 30,
          cacheWriteCreditsPer1M: 375,
          cacheWrite1hCreditsPer1M: 600,
          peakRate: {
            enabled: true,
            start: "19:00",
            end: "23:00",
            multiplier: 1.5,
            timezone: "UTC+08:00",
          },
          timePricing: {
            timezone: "Asia/Shanghai",
            weekdaysOnly: true,
            periods: [
              { startTime: "09:00", endTime: "11:30", multiplier: 1.25 },
              { startTime: "00:00", endTime: "07:00", multiplier: 0.5 },
            ],
          },
          longContextBasis: "whole_request",
          longContextTiers: [
            {
              minTokens: 0,
              maxTokens: 200_000,
              inputCreditsPer1M: 300,
              outputCreditsPer1M: 1500,
              cacheReadCreditsPer1M: 30,
              cacheWriteCreditsPer1M: 375,
            },
            {
              minTokens: 200_000,
              maxTokens: null,
              inputCreditsPer1M: 600,
              outputCreditsPer1M: 2250,
              cacheReadCreditsPer1M: 60,
              cacheWriteCreditsPer1M: 750,
            },
          ],
          blendedCreditsPer1M: 600,
          isBaseline: true,
          consumptionSpeed: 1,
          rateDescription: "1×",
          sortOrder: 1,
          enabled: true,
        },
        {
          modelCode: "disabled-model",
          displayName: "Hidden",
          vendor: "openai",
          channelSource: "official",
          billingMode: "token",
          inputCreditsPer1M: 100,
          outputCreditsPer1M: 200,
          blendedCreditsPer1M: 125,
          isBaseline: false,
          consumptionSpeed: 0.2,
          rateDescription: "0.2×",
          sortOrder: 2,
          enabled: false,
        },
      ],
    };

    const guide = buildCreditPricingGuide(null, modelPricing);
    expect(guide.hasLiveCatalog).toBe(true);
    expect(guide.textSource).toBe("model_pricing");
    expect(guide.hasPeakPricing).toBe(true);
    expect(guide.hasConsumptionSpeed).toBe(true);
    expect(guide.textModels).toHaveLength(1);

    const sonnet = guide.textModels[0]!;
    expect(sonnet.inputCreditsPer1M).toBe(300);
    expect(sonnet.outputCreditsPer1M).toBe(1500);
    expect(sonnet.cacheReadCreditsPer1M).toBe(30);
    expect(sonnet.cacheWriteCreditsPer1M).toBe(375);
    expect(sonnet.cacheWrite1hCreditsPer1M).toBe(600);
    expect(sonnet.longContextTiers).toHaveLength(2);
    expect(sonnet.peakBadges.map((b) => `${b.labelZh}:${b.windowText}:${b.multiplier}`)).toEqual([
      "早高峰:09:00-11:30:1.25",
      "夜间低谷:00:00-07:00:0.5",
      "晚高峰:19:00-23:00:1.5",
    ]);
  });

  it("falls back to ALL capability catalog LLM models when modelPricing is empty and lists all models in media categories", () => {
    const liveCatalog: BotvisCapabilityCatalog = {
      gatewayUrl: "https://tokenapi.youidian.com",
      baseCreditsPerCny: 100,
      fetchedAt: "2026-12-23T09:00:00.000Z",
      capabilities: [
        {
          code: "llm.inference",
          name: "大模型推理",
          category: "llm",
          defaultModelCode: "hy4-flash",
          models: [
            {
              code: "deepseek-v4.1-flash",
              displayName: "DeepSeek V4.1 Flash",
              isDefault: false,
              supportedResolutions: [],
              defaultResolution: null,
              supportedDurations: [],
              defaultDuration: null,
              estimatedCredits: 2,
              availableChannels: 1,
              billingUnit: "per_1m_tokens",
              inputCreditsPer1M: 220,
              outputCreditsPer1M: 880,
              cacheReadCreditsPer1M: 22,
            },
            {
              code: "hy4-flash",
              displayName: "腾讯混元 Hy4 Flash",
              isDefault: true,
              supportedResolutions: [],
              defaultResolution: null,
              supportedDurations: [],
              defaultDuration: null,
              estimatedCredits: 1,
              availableChannels: 2,
              billingUnit: "per_1m_tokens",
              inputCreditsPer1M: 68,
              outputCreditsPer1M: 270,
            },
          ],
        },
        {
          code: "image.generate",
          name: "图片生成",
          category: "image",
          defaultModelCode: "nano-banana",
          models: [
            {
              code: "nano-banana",
              displayName: "Nano Banana Pro",
              isDefault: true,
              supportedResolutions: ["1K", "2K", "4K"],
              defaultResolution: "2K",
              supportedDurations: [],
              defaultDuration: null,
              estimatedCredits: 25,
              availableChannels: 1,
              billingUnit: "per_image",
              pricingTiers: [
                { resolution: "1K", credits: 15 },
                { resolution: "2K", credits: 25 },
                { resolution: "4K", credits: 50 },
              ],
            },
            {
              code: "flux-kontext",
              displayName: "Flux Kontext Pro",
              isDefault: false,
              supportedResolutions: ["1024x1024"],
              defaultResolution: "1024x1024",
              supportedDurations: [],
              defaultDuration: null,
              estimatedCredits: 38,
              availableChannels: 1,
              billingUnit: "per_image",
              pricingTiers: [{ resolution: "1024x1024", credits: 38 }],
            },
          ],
        },
        {
          code: "video.generate",
          name: "视频生成",
          category: "video",
          defaultModelCode: "veo-fast",
          models: [
            {
              code: "veo-fast",
              displayName: "Veo 3 Fast",
              isDefault: true,
              supportedResolutions: ["720p", "1080p"],
              defaultResolution: "720p",
              supportedDurations: [5, 10],
              defaultDuration: 5,
              estimatedCredits: 60,
              availableChannels: 1,
              billingUnit: "per_second",
              pricingTiers: [
                { durationSec: 5, resolution: "720p", credits: 60 },
                { durationSec: 10, resolution: "1080p", credits: 180 },
              ],
            },
          ],
        },
      ],
    };

    const guide = buildCreditPricingGuide(liveCatalog, {
      catalogVersion: "v1-0",
      generatedAt: "2026-12-24T01:00:00.000Z",
      baseCreditsPerCny: 100,
      baselineModelCode: "",
      inputWeight: 0.75,
      outputWeight: 0.25,
      models: [],
    });

    expect(guide.hasLiveCatalog).toBe(true);
    expect(guide.textSource).toBe("capability_catalog");
    // Default text model sorted first, followed by secondary model
    expect(guide.textModels.map((m) => m.modelCode)).toEqual(["hy4-flash", "deepseek-v4.1-flash"]);
    expect(guide.textModels[0]?.isDefault).toBe(true);
    expect(guide.textModels[1]?.cacheReadCreditsPer1M).toBe(22);

    // All image models included (not just the single default model)
    expect(guide.mediaRowsByCategory.image.map((r) => r.modelCode)).toEqual([
      "nano-banana",
      "flux-kontext",
    ]);
    expect(guide.mediaRowsByCategory.image[0]?.priceHeadlineZh).toBe("15 ~ 50 积分 / 张");

    expect(guide.mediaRowsByCategory.video).toHaveLength(1);
    expect(guide.mediaRowsByCategory.video[0]?.specChips[1]?.labelZh).toBe("10秒 · 1080p");

    // Unconfigured audio category still falls back to built-in row
    expect(guide.mediaRowsByCategory.audio[0]?.source).toBe("builtin");
  });

  it("deduplicates overlapping peakRate and timePricing windows", () => {
    const badges = buildPeakPricingBadges(
      { enabled: true, start: "19:00", end: "23:00", multiplier: 1.5 },
      {
        timezone: "UTC+08:00",
        periods: [{ startTime: "19:00", endTime: "23:00", multiplier: 1.5 }],
      },
    );
    expect(badges).toHaveLength(1);
    expect(badges[0]?.labelZh).toBe("晚高峰");
    expect(badges[0]?.kind).toBe("peak");
  });

  it("classifies capability codes into the 4 consumer media categories", () => {
    expect(classifyCapabilityCategory("model.standard", "llm")).toBe("text");
    expect(classifyCapabilityCategory("llm.inference", "llm")).toBe("text");
    expect(classifyCapabilityCategory("ecommerce.white_background", "media_tool")).toBe("image");
    expect(classifyCapabilityCategory("video.parse", "media_tool")).toBe("video");
    expect(classifyCapabilityCategory("audio.vocal_separate", "media_tool")).toBe("audio");
    expect(classifyCapabilityCategory("tts.narration", "speech")).toBe("audio");
  });
});
