import { describe, expect, it } from "vite-plus/test";
import type { BotvisCapabilityCatalog } from "@botvis/contracts";

import {
  buildCreditPricingGuide,
  classifyCapabilityCategory,
} from "./CreditPricingGuideCard.logic.ts";

describe("CreditPricingGuideCard.logic", () => {
  it("provides built-in 4-category defaults (text, image, video, audio) when catalog is absent", () => {
    const guide = buildCreditPricingGuide(null);
    expect(guide.baseCreditsPerCny).toBe(100);
    expect(guide.hasLiveCatalog).toBe(false);
    expect(guide.countsByCategory.text).toBeGreaterThan(0);
    expect(guide.countsByCategory.image).toBeGreaterThan(0);
    expect(guide.countsByCategory.video).toBeGreaterThan(0);
    expect(guide.countsByCategory.audio).toBeGreaterThan(0);

    // Ensure consumer-friendly Chinese copy avoids developer jargon
    for (const row of guide.rows) {
      const combined = `${row.titleZh} ${row.subtitleZh} ${row.billingUnitLabelZh} ${row.priceHeadlineZh}`;
      expect(combined).not.toMatch(/token|byok|codex|cli|api key/i);
    }
  });

  it("merges live admin-configured pricing tiers and keeps uncovered categories with built-in defaults", () => {
    const liveCatalog: BotvisCapabilityCatalog = {
      gatewayUrl: "https://gateway.botvis.dev",
      baseCreditsPerCny: 100,
      fetchedAt: "2026-12-23T09:00:00.000Z",
      capabilities: [
        {
          code: "model.standard",
          name: "智能对话",
          category: "text",
          defaultModelCode: "botvis-pro",
          models: [
            {
              code: "botvis-pro",
              displayName: "旗舰文字模型",
              isDefault: true,
              supportedResolutions: [],
              defaultResolution: null,
              supportedDurations: [],
              defaultDuration: null,
              estimatedCredits: 5,
              availableChannels: 2,
              billingUnit: "per_1m_tokens",
              inputCreditsPer1M: 300,
              outputCreditsPer1M: 900,
            },
          ],
        },
        {
          code: "image.generate",
          name: "图片生成",
          category: "media_tool",
          defaultModelCode: "nano-banana",
          models: [
            {
              code: "nano-banana",
              displayName: "高清商品图",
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
          ],
        },
        {
          code: "video.generate",
          name: "视频生成",
          category: "media_tool",
          defaultModelCode: "veo-fast",
          models: [
            {
              code: "veo-fast",
              displayName: "带货短视频引擎",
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

    const guide = buildCreditPricingGuide(liveCatalog);
    expect(guide.hasLiveCatalog).toBe(true);

    const textRow = guide.rows.find((r) => r.category === "text");
    expect(textRow?.source).toBe("live");
    expect(textRow?.billingMode).toBe("usage");
    expect(textRow?.specChips.map((c) => c.credits)).toEqual([3, 9]);

    const imageRow = guide.rows.find((r) => r.category === "image");
    expect(imageRow?.source).toBe("live");
    expect(imageRow?.priceHeadlineZh).toBe("15 ~ 50 积分 / 张");
    expect(imageRow?.specChips).toHaveLength(3);

    const videoRow = guide.rows.find((r) => r.category === "video");
    expect(videoRow?.source).toBe("live");
    expect(videoRow?.billingMode).toBe("per_second");
    expect(videoRow?.specChips[1]?.labelZh).toBe("10秒 · 1080p");
    expect(videoRow?.specChips[1]?.credits).toBe(180);

    // Unconfigured audio category still falls back to built-in row
    const audioRow = guide.rows.find((r) => r.category === "audio");
    expect(audioRow?.source).toBe("builtin");
  });

  it("classifies capability codes into the 4 consumer media categories", () => {
    expect(classifyCapabilityCategory("model.standard", "llm")).toBe("text");
    expect(classifyCapabilityCategory("ecommerce.white_background", "media_tool")).toBe("image");
    expect(classifyCapabilityCategory("video.parse", "media_tool")).toBe("video");
    expect(classifyCapabilityCategory("audio.vocal_separate", "media_tool")).toBe("audio");
    expect(classifyCapabilityCategory("tts.narration", "speech")).toBe("audio");
  });
});
