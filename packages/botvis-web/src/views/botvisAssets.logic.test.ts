import type { Conversation } from "@botvis/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { BotRosterItem } from "../api.ts";
import {
  RECENT_ASSET_CONVERSATIONS_LIMIT,
  filterAssetConversations,
  filterAssetPickerBots,
  resolveConversationFilterAfterBotChange,
} from "./botvisAssets.logic.ts";

function makeConversation(id: string, overrides: Partial<Conversation> = {}): Conversation {
  return {
    id,
    botId: "bot-a",
    title: `Conversation ${id}`,
    scope: "bot",
    projectId: null,
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

function makeBot(id: string, name: string, overrides: Partial<BotRosterItem> = {}): BotRosterItem {
  return {
    id,
    name,
    enabled: true,
    unread: 0,
    needsAction: 0,
    approvals: 0,
    running: 0,
    waiting: 0,
    lastRunStatus: null,
    ...overrides,
  };
}

describe("botvisAssets.logic", () => {
  it("shows only the most recent conversations by default and surfaces an older selected conversation", () => {
    const conversations = Array.from({ length: 10 }, (_, idx) =>
      makeConversation(`conv-${idx + 1}`, {
        title: `Session ${idx + 1}`,
        updatedAt: `2026-12-${String(10 + idx).padStart(2, "0")}T10:00:00.000Z`,
        lastMessageAt: `2026-12-${String(10 + idx).padStart(2, "0")}T10:00:00.000Z`,
      }),
    );

    const result = filterAssetConversations({
      conversations,
      query: "",
      selectedConversationId: "conv-1",
    });

    expect(result.mode).toBe("recent");
    expect(result.items).toHaveLength(RECENT_ASSET_CONVERSATIONS_LIMIT);
    expect(result.items[0]?.id).toBe("conv-10");
    expect(result.items.at(-1)?.id).toBe("conv-5");
    expect(result.totalCount).toBe(10);
    expect(result.hiddenCount).toBe(4);
    expect(result.selectedConversation?.id).toBe("conv-1");
    expect(result.selectedOutsideRecent?.id).toBe("conv-1");
  });

  it("searches beyond the recent cap, respects bot scope, and ranks title matches first", () => {
    const conversations = [
      makeConversation("conv-old-prefix", {
        botId: "bot-a",
        title: "音子 AI 海外巡检",
        lastMessageAt: "2026-12-01T08:00:00.000Z",
      }),
      makeConversation("conv-new-preview", {
        botId: "bot-a",
        title: "每日例行检查",
        lastMessagePreview: "本次检查覆盖音子 AI 节点",
        lastMessageAt: "2026-12-24T09:00:00.000Z",
      }),
      makeConversation("conv-other-bot", {
        botId: "bot-b",
        title: "音子 AI 跨 Bot 对话",
        lastMessageAt: "2026-12-24T10:00:00.000Z",
      }),
    ];

    const result = filterAssetConversations({
      conversations,
      botId: "bot-a",
      query: "音子 AI",
      selectedConversationId: "all",
      recentLimit: 1,
    });

    expect(result.mode).toBe("search");
    expect(result.totalCount).toBe(2);
    expect(result.totalMatchedCount).toBe(2);
    expect(result.items.map((item) => item.id)).toEqual(["conv-old-prefix", "conv-new-preview"]);
  });

  it("matches conversations by bot name when browsing across all bots", () => {
    const bots = [makeBot("bot-ops", "统一站点运维"), makeBot("bot-media", "短视频工厂")];
    const botNameById = new Map(bots.map((bot) => [bot.id, bot.name] as const));
    const conversations = [
      makeConversation("conv-1", { botId: "bot-ops", title: "服务器巡检" }),
      makeConversation("conv-2", { botId: "bot-media", title: "分镜脚本" }),
    ];

    const result = filterAssetConversations({
      conversations,
      query: "短视频",
      selectedConversationId: "all",
      botNameById,
    });

    expect(result.items.map((item) => item.id)).toEqual(["conv-2"]);
  });

  it("filters bots in the picker modal by name, localized role, description, or tags", () => {
    const bots = [
      makeBot("bot-1", "音子 AI 运维", {
        customRoleLabel: "Personal Agent",
        description: "负责站点监控",
        tags: ["ops", "seo"],
      }),
      makeBot("bot-2", "主图设计师", {
        customRoleLabel: "电商视觉",
        description: "生成商品海报与卖点图",
        tags: ["design"],
      }),
    ];

    expect(filterAssetPickerBots(bots, "个人助手", "zh").map((b) => b.id)).toEqual(["bot-1"]);
    expect(filterAssetPickerBots(bots, "海报", "zh").map((b) => b.id)).toEqual(["bot-2"]);
    expect(filterAssetPickerBots(bots, "seo", "en").map((b) => b.id)).toEqual(["bot-1"]);
  });

  it("resets conversation filter when switching to a bot that does not own the selected conversation", () => {
    const conversations = [
      makeConversation("conv-a", { botId: "bot-a" }),
      makeConversation("conv-b", { botId: "bot-b" }),
    ];

    expect(resolveConversationFilterAfterBotChange("conv-a", "bot-b", conversations)).toBe("all");
    expect(resolveConversationFilterAfterBotChange("conv-a", "bot-a", conversations)).toBe(
      "conv-a",
    );
    expect(resolveConversationFilterAfterBotChange("conv-a", undefined, conversations)).toBe(
      "conv-a",
    );
  });
});
