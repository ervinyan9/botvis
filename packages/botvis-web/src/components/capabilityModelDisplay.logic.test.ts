import { describe, expect, it } from "vite-plus/test";
import type { BotvisCapabilityCatalogItem, BotvisCapabilitySlotConfig } from "@botvis/contracts";

import {
  estimateCapabilityModelCredits,
  formatCapabilityModelOptionLabel,
  formatCapabilityModelSourceLabel,
  getCapabilityModelPricingNotice,
  resolveCapabilityDefaultDisplaySummary,
} from "./capabilityModelDisplay.logic.ts";

const IMAGE_CATALOG_ITEM: BotvisCapabilityCatalogItem = {
  code: "image.generate",
  name: "图片生成",
  category: "image",
  defaultModelCode: "nano-banana-2-ext",
  models: [
    {
      code: "nano-banana-2-ext",
      displayName: "Nano Banana 2（高性价比特惠通道 · 默认主力）",
      isDefault: true,
      supportedResolutions: ["1024x1024", "2K", "4K"],
      defaultResolution: "1024x1024",
      supportedDurations: [],
      defaultDuration: null,
      estimatedCredits: 12,
      availableChannels: 1,
      billingUnit: "per_image",
      pricingTiers: [
        { resolution: "1024x1024", credits: 12 },
        { resolution: "2K", credits: 14 },
        { resolution: "4K", credits: 18 },
      ],
    },
    {
      code: "nano-banana-pro-official",
      displayName: "Nano Banana Pro（官方直连渠道兜底 · 价格更高）",
      isDefault: false,
      supportedResolutions: ["1024x1024", "2K"],
      defaultResolution: "1024x1024",
      supportedDurations: [],
      defaultDuration: null,
      estimatedCredits: 105,
      availableChannels: 1,
      billingUnit: "per_image",
      defaultParams: {
        pricingNotice: "官方直连通道单价较高，仅作主通道不可用时兜底。",
      },
    },
  ],
};

function makeSlot(patch: Partial<BotvisCapabilitySlotConfig> = {}): BotvisCapabilitySlotConfig {
  return {
    capability: "image.generate",
    mode: "gateway",
    gatewayModel: null,
    gatewayResolution: null,
    gatewayDuration: null,
    byok: {
      baseUrl: "",
      model: "",
      authType: "bearer",
      hasApiKey: false,
    },
    updatedAt: "2026-12-24T00:00:00Z",
    ...patch,
  };
}

describe("capabilityModelDisplay.logic", () => {
  it("formats gateway default summary with compact name and credits", () => {
    const summary = resolveCapabilityDefaultDisplaySummary({
      capability: "image.generate",
      slot: makeSlot(),
      catalogItem: IMAGE_CATALOG_ITEM,
      locale: "zh",
    });
    expect(summary.modelCode).toBe("nano-banana-2-ext");
    expect(summary.compactBadgeText).toBe("默认：Nano Banana 2 · 约 12 积分/张");
    expect(summary.followGlobalOptionText).toBe("跟随全局默认（Nano Banana 2 · 约 12 积分/张）");
    expect(summary.isOfficialFallback).toBe(false);
  });

  it("reflects global slot resolution tier credits and official fallback notice", () => {
    const summary2k = resolveCapabilityDefaultDisplaySummary({
      capability: "image.generate",
      slot: makeSlot({ gatewayResolution: "2K" }),
      catalogItem: IMAGE_CATALOG_ITEM,
      locale: "zh",
    });
    expect(summary2k.estimatedCredits).toBe(14);
    expect(summary2k.compactBadgeText).toBe("默认：Nano Banana 2 · 约 14 积分/张");

    const officialFallback = resolveCapabilityDefaultDisplaySummary({
      capability: "image.generate",
      slot: makeSlot({ gatewayModel: "nano-banana-pro-official" }),
      catalogItem: IMAGE_CATALOG_ITEM,
      locale: "zh",
    });
    expect(officialFallback.isOfficialFallback).toBe(true);
    expect(officialFallback.pricingNotice).toContain("官方直连通道单价较高");
    expect(officialFallback.compactBadgeText).toBe("默认：Nano Banana Pro · 约 105 积分/张");
  });

  it("formats BYOK mode summary cleanly", () => {
    const byokSummary = resolveCapabilityDefaultDisplaySummary({
      capability: "image.generate",
      slot: makeSlot({
        mode: "byok",
        byok: {
          baseUrl: "https://api.example.com",
          model: "flux-pro",
          authType: "bearer",
          hasApiKey: true,
        },
      }),
      catalogItem: IMAGE_CATALOG_ITEM,
      locale: "zh",
    });
    expect(byokSummary.mode).toBe("byok");
    expect(byokSummary.compactBadgeText).toBe("BYOK · flux-pro");
    expect(byokSummary.followGlobalOptionText).toBe("跟随全局默认（BYOK · flux-pro）");
  });

  it("extracts pricingNotice and formats model options and source labels", () => {
    const fallbackModel = IMAGE_CATALOG_ITEM.models[1]!;
    expect(getCapabilityModelPricingNotice(fallbackModel)).toContain("官方直连");
    expect(estimateCapabilityModelCredits(IMAGE_CATALOG_ITEM.models[0], "4K", null)).toBe(18);
    expect(formatCapabilityModelOptionLabel(IMAGE_CATALOG_ITEM.models[0]!, "zh")).toContain(
      "约 12 积分/张",
    );
    expect(formatCapabilityModelSourceLabel("bot_override", "zh")).toBe("Bot 专属配置");
    expect(formatCapabilityModelSourceLabel("request", "en")).toBe("Explicit");
  });
});
