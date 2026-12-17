import type { BotMemoryCategory } from "@botvis/contracts";
import { normalizedMemoryText, PlaintextSecretError, sha256Hex } from "@botvis/execution";
import { DEFAULT_CUSTOM_INSTRUCTIONS, upgradeCustomInstructions } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { BotvisControlPlane } from "./runtime.ts";

export const ALL_CHATS_MIGRATION_META_KEY = "memory.allChatsMigration.v1";

const CONSTRAINT_PATTERN =
  /必须|禁止|不得|绝不|务必|严禁|不再|\b(?:never|must|do not|must not)\b/iu;

export interface AllChatsSettingsPort {
  readonly getSettings: Effect.Effect<{ readonly customInstructions: string }, unknown>;
  readonly updateSettings: (patch: {
    readonly customInstructions: string;
  }) => Effect.Effect<unknown, unknown>;
}

export interface AllChatsMigrationResult {
  readonly skipped: boolean;
  readonly migratedIds: ReadonlyArray<string>;
  readonly retainedBlocks: number;
}

/**
 * Extracts user-authored instruction blocks from `Settings -> Instructions -> All chats`,
 * stripping only the shipped default editing guidance.
 */
export function extractUserAllChatsBlocks(rawCustomInstructions: string): string[] {
  const upgraded = upgradeCustomInstructions(rawCustomInstructions.replace(/\r\n/g, "\n")).trim();
  if (!upgraded) return [];

  const defaultTrimmed = DEFAULT_CUSTOM_INSTRUCTIONS.trim();
  const blocks: string[] = [];

  for (const rawBlock of upgraded.split(/\n[ \t]*\n+/u)) {
    let block = rawBlock.trim();
    if (!block) continue;
    if (block === defaultTrimmed) continue;
    if (block.startsWith(`${defaultTrimmed}\n`)) {
      block = block.slice(defaultTrimmed.length).trim();
    }
    if (block) blocks.push(block);
  }

  return blocks;
}

function summarizeBlock(block: string): string {
  const firstLine = block.split("\n")[0]?.trim() ?? block;
  const cleaned = firstLine.replace(/^[-*#>\s]+/u, "").trim();
  return (cleaned || block).slice(0, 100);
}

function inferCategory(block: string): BotMemoryCategory {
  return CONSTRAINT_PATTERN.test(block) ? "constraint" : "preference";
}

function saveMigratedGlobalBlock(
  cp: BotvisControlPlane,
  block: string,
  hash: string,
): { readonly ok: true; readonly id: string } | { readonly ok: false } {
  try {
    const saved = cp.store.governance.saveBotMemory({
      botId: null,
      sourceBotId: null,
      scope: "global",
      category: inferCategory(block),
      recallMode: "always",
      summary: summarizeBlock(block),
      sourceRef: `migration:allChats:v1:${hash}`,
      contentRef: `inline:migration:allChats:v1:${hash}`,
      content: block,
      createdBy: "migration",
      userLocked: false,
    });
    cp.publishDomainEvent("memory", saved.id, "memory.saved", { memory: saved });
    cp.store.governance.recordAudit({
      actor: "migration",
      botId: null,
      projectId: null,
      action: "memory.migrated_from_all_chats",
      originalRequest: saved.summary ?? saved.id,
      result: saved.id,
    });
    return { ok: true, id: saved.id };
  } catch (error) {
    if (error instanceof PlaintextSecretError) {
      return { ok: false };
    }
    return { ok: false };
  }
}

/**
 * One-time startup migration moving user-authored `allChats` blocks into file-backed global
 * shared memories (`recallMode: "always"`). Blocks that fail validation stay in `allChats`.
 */
export const migrateAllChatsToGlobalMemory = Effect.fn("Botvis.migrateAllChatsToGlobalMemory")(
  function* (
    cp: BotvisControlPlane,
    serverSettings: AllChatsSettingsPort,
  ): Effect.fn.Return<AllChatsMigrationResult, unknown> {
    if (cp.store.getMeta(ALL_CHATS_MIGRATION_META_KEY)) {
      return {
        skipped: true,
        migratedIds: [],
        retainedBlocks: 0,
      };
    }

    const settings = yield* serverSettings.getSettings;
    const blocks = extractUserAllChatsBlocks(settings.customInstructions);
    const nowMillis = yield* Clock.currentTimeMillis;
    const completedAt = new Date(nowMillis).toISOString();

    if (blocks.length === 0) {
      cp.store.setMeta(
        ALL_CHATS_MIGRATION_META_KEY,
        JSON.stringify({ version: 1, completedAt, migratedIds: [], retainedBlocks: 0 }),
      );
      return {
        skipped: false,
        migratedIds: [],
        retainedBlocks: 0,
      };
    }

    const existingGlobals = cp.store.governance.listBotMemories({
      scope: "global",
      status: "active",
    });
    const existingByNormalized = new Map<string, string>();
    for (const entry of existingGlobals) {
      const key = normalizedMemoryText(entry.content ?? entry.summary ?? "");
      if (key && !existingByNormalized.has(key)) {
        existingByNormalized.set(key, entry.id);
      }
    }

    const migratedIds: string[] = [];
    const retainedBlocks: string[] = [];

    for (const block of blocks) {
      const normalized = normalizedMemoryText(block);
      if (!normalized) continue;

      const existingId = existingByNormalized.get(normalized);
      if (existingId) {
        migratedIds.push(existingId);
        continue;
      }

      const hash = sha256Hex(normalized).slice(0, 16);
      const saved = saveMigratedGlobalBlock(cp, block, hash);
      if (!saved.ok) {
        retainedBlocks.push(block);
        continue;
      }
      existingByNormalized.set(normalized, saved.id);
      migratedIds.push(saved.id);
    }

    if (migratedIds.length > 0) {
      const nextCustomInstructions =
        retainedBlocks.length > 0
          ? [DEFAULT_CUSTOM_INSTRUCTIONS, ...retainedBlocks].join("\n\n")
          : DEFAULT_CUSTOM_INSTRUCTIONS;
      yield* serverSettings.updateSettings({ customInstructions: nextCustomInstructions });
    }

    cp.store.setMeta(
      ALL_CHATS_MIGRATION_META_KEY,
      JSON.stringify({
        version: 1,
        completedAt,
        migratedIds,
        retainedBlocks: retainedBlocks.length,
      }),
    );

    return {
      skipped: false,
      migratedIds,
      retainedBlocks: retainedBlocks.length,
    };
  },
);
