import type { SecretMetadata } from "@botvis/contracts";
import { describe, expect, it } from "vite-plus/test";

import { filterVaultSecrets, MS_PER_DAY } from "./botvisVault.logic.ts";

const NOW_MS = Date.parse("2026-12-24T12:00:00.000Z");

function makeSecret(overrides: Partial<SecretMetadata> = {}): SecretMetadata {
  const key = overrides.key ?? "api/default";
  return {
    id: overrides.id ?? `sec-${key}`,
    key,
    secretRef: overrides.secretRef ?? `secret://${key}`,
    label: overrides.label ?? "Default Secret",
    kind: overrides.kind ?? "api_key",
    scope: overrides.scope ?? "global",
    botId: overrides.botId ?? null,
    projectId: overrides.projectId ?? null,
    allowedBotIds: overrides.allowedBotIds ?? [],
    allowedSkillIds: overrides.allowedSkillIds ?? [],
    requireApproval: overrides.requireApproval ?? false,
    hasValue: overrides.hasValue ?? true,
    expiresAt: overrides.expiresAt ?? null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    lastUsedAt: null,
  };
}

describe("filterVaultSecrets", () => {
  const secrets: SecretMetadata[] = [
    makeSecret({
      id: "sec-1",
      key: "DATAFORSEO_PROXY_TOKEN",
      label: "DataForSEO HTTPS reverse proxy token",
      kind: "token",
      scope: "global",
    }),
    makeSecret({
      id: "sec-2",
      key: "VIDEO_MINIMAX",
      label: "MiniMax TTS · YangKuiVoice01",
      kind: "api_key",
      scope: "bot",
      botId: "bot-video",
      allowedBotIds: ["bot-video"],
      allowedSkillIds: ["colab-tts"],
      expiresAt: new Date(NOW_MS + 3 * MS_PER_DAY).toISOString(),
    }),
    makeSecret({
      id: "sec-3",
      key: "douyin/youyidian-enterprise",
      label: "抖音企业主账号",
      kind: "env_bundle",
      scope: "project",
      projectId: "proj-1",
      hasValue: false,
      expiresAt: new Date(NOW_MS - 2 * MS_PER_DAY).toISOString(),
    }),
  ];

  const botNameById = new Map([["bot-video", "Video Producer"]]);
  const projectNameById = new Map([["proj-1", "Botvis Main"]]);

  it("matches across label, key, secretRef, kind, bot name, skill, and project name with multi-token AND", () => {
    expect(
      filterVaultSecrets({
        secrets,
        query: "secret://VIDEO_MINIMAX",
        valueFilter: "all",
        nowMs: NOW_MS,
      }).map((s) => s.id),
    ).toEqual(["sec-2"]);

    expect(
      filterVaultSecrets({
        secrets,
        query: "dataforseo token",
        valueFilter: "all",
        nowMs: NOW_MS,
      }).map((s) => s.id),
    ).toEqual(["sec-1"]);

    expect(
      filterVaultSecrets({
        secrets,
        query: "video producer colab-tts",
        valueFilter: "all",
        nowMs: NOW_MS,
        botNameById,
      }).map((s) => s.id),
    ).toEqual(["sec-2"]);

    expect(
      filterVaultSecrets({
        secrets,
        query: "抖音 botvis",
        valueFilter: "all",
        nowMs: NOW_MS,
        projectNameById,
      }).map((s) => s.id),
    ).toEqual(["sec-3"]);
  });

  it("combines search query with status and expiration filters", () => {
    expect(
      filterVaultSecrets({
        secrets,
        query: "minimax",
        valueFilter: "expiring_soon",
        nowMs: NOW_MS,
      }).map((s) => s.id),
    ).toEqual(["sec-2"]);

    expect(
      filterVaultSecrets({
        secrets,
        query: "minimax",
        valueFilter: "expired",
        nowMs: NOW_MS,
      }),
    ).toEqual([]);

    expect(
      filterVaultSecrets({
        secrets,
        query: "",
        valueFilter: "missing",
        nowMs: NOW_MS,
      }).map((s) => s.id),
    ).toEqual(["sec-3"]);
  });
});
