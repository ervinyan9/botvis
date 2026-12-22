import { describe, expect, it } from "vite-plus/test";

import type { BotRosterItem } from "../botvis/types";
import type { IncomingShareDraft } from "./incoming-share-model";
import {
  formatIncomingShareBytes,
  isArchiveAttachment,
  rankAndFilterShareTargetBots,
  summarizeIncomingShare,
} from "./incoming-share-target.logic";

function makeBot(
  overrides: Partial<BotRosterItem> & Pick<BotRosterItem, "id" | "name">,
): BotRosterItem {
  return {
    id: overrides.id,
    name: overrides.name,
    role: overrides.role ?? "worker",
    customRoleLabel: overrides.customRoleLabel ?? null,
    avatar: overrides.avatar ?? null,
    description: overrides.description ?? "",
    enabled: overrides.enabled ?? true,
    unread: overrides.unread ?? 0,
    needsAction: overrides.needsAction ?? 0,
    approvals: overrides.approvals ?? 0,
    running: overrides.running ?? 0,
    waiting: overrides.waiting ?? 0,
    lastRunStatus: overrides.lastRunStatus ?? null,
    lastCompletedAt: overrides.lastCompletedAt ?? null,
    lastReadAt: overrides.lastReadAt ?? null,
    chatIntro: overrides.chatIntro ?? null,
    ...(overrides.projectScope ? { projectScope: overrides.projectScope } : {}),
  };
}

describe("incoming-share-target.logic", () => {
  it("formats byte sizes cleanly", () => {
    expect(formatIncomingShareBytes(0)).toBe("0 B");
    expect(formatIncomingShareBytes(512)).toBe("512 B");
    expect(formatIncomingShareBytes(55 * 1024)).toBe("55 KB");
    expect(formatIncomingShareBytes(1.5 * 1024 * 1024)).toBe("1.5 MB");
  });

  it("identifies archive attachments by MIME type or filename extension", () => {
    expect(
      isArchiveAttachment({
        name: "gettoken-switch-diagnostics-20261222-104950.zip",
        mimeType: "application/octet-stream",
      }),
    ).toBe(true);
    expect(isArchiveAttachment({ name: "bundle.bin", mimeType: "application/zip" })).toBe(true);
    expect(isArchiveAttachment({ name: "report.pdf", mimeType: "application/pdf" })).toBe(false);
  });

  it("summarizes opened zip file drafts", () => {
    const draft: IncomingShareDraft = {
      schemaVersion: 1,
      id: "share-zip",
      createdAt: "2026-12-22T11:00:00.000Z",
      text: "",
      attachments: [
        {
          id: "share-zip-file-0",
          type: "file",
          name: "gettoken-switch-diagnostics-20261222-104950.zip",
          mimeType: "application/zip",
          sizeBytes: 56320,
          fileUri: "file:///cache/gettoken-switch-diagnostics-20261222-104950.zip",
        },
      ],
      warnings: [],
    };
    expect(summarizeIncomingShare(draft)).toEqual({
      fileCount: 1,
      imageCount: 0,
      totalSizeBytes: 56320,
      primaryName: "gettoken-switch-diagnostics-20261222-104950.zip",
      hasArchive: true,
      textSnippet: null,
    });
  });

  it("orders enabled bots with default and pinned first, then filters by query", () => {
    const bots = [
      makeBot({ id: "bot-z", name: "Zeta Ops", description: "Server monitoring" }),
      makeBot({ id: "bot-disabled", name: "Disabled Bot", enabled: false }),
      makeBot({ id: "bot-a", name: "Alpha Dev", description: "Code helper" }),
      makeBot({ id: "bot-default", name: "Personal Bot" }),
      makeBot({ id: "bot-pin", name: "Pinned QA", description: "Diagnostics analyzer" }),
    ];

    expect(
      rankAndFilterShareTargetBots({
        bots,
        pinnedBotIds: ["bot-pin"],
        query: "",
      }).map((bot) => bot.id),
    ).toEqual(["bot-default", "bot-pin", "bot-a", "bot-z"]);

    expect(
      rankAndFilterShareTargetBots({
        bots,
        pinnedBotIds: ["bot-pin"],
        query: "diag",
      }).map((bot) => bot.id),
    ).toEqual(["bot-pin"]);
  });
});
