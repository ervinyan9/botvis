// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { it as effectIt } from "@effect/vitest";
import { DEFAULT_CUSTOM_INSTRUCTIONS, MessageId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { describe, expect } from "vite-plus/test";
import {
  ALL_CHATS_MIGRATION_META_KEY,
  extractUserAllChatsBlocks,
  migrateAllChatsToGlobalMemory,
  type AllChatsSettingsPort,
} from "./allChatsMemoryMigration.ts";
import { BotvisControlPlane } from "./runtime.ts";
import { resolveBotvisTurnContext } from "./turnContext.ts";

function makeFakeSettings(initial: string): {
  port: AllChatsSettingsPort;
  read: () => string;
  write: (next: string) => void;
} {
  let current = initial;
  return {
    port: {
      getSettings: Effect.sync(() => ({ customInstructions: current })),
      updateSettings: (patch) =>
        Effect.sync(() => {
          current = patch.customInstructions;
        }),
    },
    read: () => current,
    write: (next) => {
      current = next;
    },
  };
}

describe("migrateAllChatsToGlobalMemory", () => {
  effectIt.effect(
    "migrates user-authored allChats blocks into file-backed global shared memories once and loads them in Bot chats",
    () =>
      Effect.gen(function* () {
        const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "botvis-allchats-mig-"));
        const cp = new BotvisControlPlane({ dataDir: tmpDir });
        try {
          const legacyDefault =
            "Change these shared instructions only when the user explicitly asks to save, change or remove an instruction or rule. Follow a preference the user states for the current work now; do not save it. If saving it seems useful, you may ask once in a short question, and write nothing until the user says yes. When the user does ask, use instructions_update with a field per topic, not AGENTS.md or memory files; rules for one agent go into that agent's own instructions.";
          const rawAllChats = [
            legacyDefault,
            [
              "专项规范已沉淀为独立 Skill / 平台规则（对应场景按需加载，不写入全局指令）：",
              "- iOS 打包提审 & Botvis 发布 → `ios-appstore-release`",
              "- 视频中英文配音（Colab TTS 优先，不可用时降级 MiniMax）→ `colab-tts`",
            ].join("\n"),
            "所有新增或复用的 API Key、Token、账号密码等敏感凭据，统一保存到 Botvis 的加密密钥库（Secret Vault），不再保存到 macOS 系统钥匙串。",
            "默认允许直接使用本机已配置的 CNB CLI 及其已有认证，无需重复确认或重新索取令牌。不得输出凭据明文，新增凭据仍保存到 Botvis Secret Vault。",
          ].join("\n\n");

          expect(extractUserAllChatsBlocks(rawAllChats)).toHaveLength(3);

          const settings = makeFakeSettings(rawAllChats);
          const first = yield* migrateAllChatsToGlobalMemory(cp, settings.port);

          expect(first.skipped).toBe(false);
          expect(first.migratedIds).toHaveLength(3);
          expect(first.retainedBlocks).toBe(0);
          expect(settings.read()).toBe(DEFAULT_CUSTOM_INSTRUCTIONS);
          expect(cp.store.getMeta(ALL_CHATS_MIGRATION_META_KEY)).toBeTruthy();

          const globals = cp.store.governance.listBotMemories({
            scope: "global",
            status: "active",
          });
          expect(globals).toHaveLength(3);
          for (const entry of globals) {
            expect(entry.botId).toBeNull();
            expect(entry.recallMode).toBe("always");
            expect(NodeFS.existsSync(cp.assetMirror.memoryDetailPath(entry))).toBe(true);
          }
          expect(
            NodeFS.existsSync(
              NodePath.join(cp.dataDirLayout.memoriesAssetsDir, "global", "CORE.md"),
            ),
          ).toBe(true);

          // Bot conversations immediately inherit the migrated global shared memories on every turn.
          const bot = cp.store.saveBot({ id: "bot-ops", name: "Ops", enabled: true });
          const conv = cp.store.inbox.createConversation({
            botId: bot.id,
            scope: "bot",
            title: "Ops Chat",
          });
          const turn = yield* resolveBotvisTurnContext(cp, {
            threadId: ThreadId.make(`botvis:conv:${conv.id}`),
            projectId: ProjectId.make("botvis-chat-project"),
            messageId: MessageId.make("msg-1"),
            text: "检查一下发布流程",
            createdBy: "user",
          });
          expect(turn.text).toContain("ios-appstore-release");
          expect(turn.text).toContain("Botvis 的加密密钥库（Secret Vault）");
          expect(turn.text).toContain("CNB CLI");

          // Second startup skips migration and leaves any later deliberate allChats edits untouched.
          const laterCustom = `${DEFAULT_CUSTOM_INSTRUCTIONS}\n\nDeliberate later instruction.`;
          settings.write(laterCustom);
          const second = yield* migrateAllChatsToGlobalMemory(cp, settings.port);
          expect(second.skipped).toBe(true);
          expect(settings.read()).toBe(laterCustom);
          expect(
            cp.store.governance.listBotMemories({ scope: "global", status: "active" }),
          ).toHaveLength(3);
        } finally {
          cp.close();
          NodeFS.rmSync(tmpDir, { recursive: true, force: true });
        }
      }),
  );

  effectIt.effect(
    "retains blocks that fail secret checks in allChats while migrating clean blocks and handles default-only installs",
    () =>
      Effect.gen(function* () {
        const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "botvis-allchats-sec-"));
        const cp = new BotvisControlPlane({ dataDir: tmpDir });
        try {
          const secretBlock = "Legacy key sk-1234567890abcdefghijklmnop do not lose";
          const cleanBlock = "Always write concise commit messages in English.";
          const settings = makeFakeSettings(
            [DEFAULT_CUSTOM_INSTRUCTIONS, cleanBlock, secretBlock].join("\n\n"),
          );

          const res = yield* migrateAllChatsToGlobalMemory(cp, settings.port);
          expect(res.skipped).toBe(false);
          expect(res.migratedIds).toHaveLength(1);
          expect(res.retainedBlocks).toBe(1);
          expect(settings.read()).toContain(secretBlock);
          expect(settings.read()).not.toContain(cleanBlock);
          expect(
            cp.store.governance
              .listBotMemories({ scope: "global", status: "active" })
              .map((m) => m.content),
          ).toEqual([cleanBlock]);
        } finally {
          cp.close();
          NodeFS.rmSync(tmpDir, { recursive: true, force: true });
        }

        const cleanDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "botvis-allchats-def-"));
        const cleanCp = new BotvisControlPlane({ dataDir: cleanDir });
        try {
          const settings = makeFakeSettings(DEFAULT_CUSTOM_INSTRUCTIONS);
          const res = yield* migrateAllChatsToGlobalMemory(cleanCp, settings.port);
          expect(res).toEqual({ skipped: false, migratedIds: [], retainedBlocks: 0 });
          expect(cleanCp.store.getMeta(ALL_CHATS_MIGRATION_META_KEY)).toBeTruthy();
          expect(cleanCp.store.governance.listBotMemories({ scope: "global" })).toHaveLength(0);
        } finally {
          cleanCp.close();
          NodeFS.rmSync(cleanDir, { recursive: true, force: true });
        }
      }),
  );
});
