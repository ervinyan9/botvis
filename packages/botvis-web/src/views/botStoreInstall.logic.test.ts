import { describe, expect, it } from "vite-plus/test";
import type {
  BotPackCapabilitySlotProbe,
  BotPackLockRecord,
  BotPackPreflightReport,
  BotTemplate,
} from "@botvis/contracts";

import {
  buildBotPackInstallPayload,
  buildDefaultSlotBindings,
  buildSlotBindingOptions,
  canConfirmBotPackInstall,
  findMatchingInstalledPack,
  resolveBotStoreCardAction,
  resolveSelectedSlotOptionValue,
} from "./botStoreInstall.logic.ts";

function makeTemplate(overrides: Partial<BotTemplate> = {}): BotTemplate {
  return {
    id: "tpl-general-assistant",
    kind: "bot",
    name: "General Bot",
    customRoleLabel: "Assistant",
    avatar: "sparkles",
    description: "Desc",
    instructions: "Do work",
    projectScope: { mode: "all" },
    defaultProvider: "codex",
    defaultModel: "",
    permissionMode: "approval_required",
    memoryPolicy: {
      autoRecordRoutineFacts: true,
      confirmOnConflictUpdate: true,
      confirmOnForget: true,
      confirmOnCrossProjectPromote: true,
    },
    toolWhitelist: [],
    ...overrides,
  };
}

function makePackLock(overrides: Partial<BotPackLockRecord> = {}): BotPackLockRecord {
  return {
    packInstanceId: "pack_demo_1234",
    slug: "demo-cloud-bot",
    listingId: "listing_1",
    source: "cloud",
    name: "Demo Cloud Bot",
    kind: "single",
    version: "1.0.0",
    installedAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    detached: false,
    dataDir: "~/.botvis/packs/pack_demo_1234/data",
    baseSnapshotDir: "~/.botvis/packs/pack_demo_1234/base-snapshot",
    memberMap: {},
    scheduleIds: [],
    webhookIds: [],
    quickCommandIds: [],
    connectorRefs: [],
    slotBindings: {},
    permissionsAccepted: {
      directories: ["~/.botvis/packs/pack_demo_1234/data"],
      outboundDomains: [],
      secrets: [],
      connectors: [],
      defaultPermissionMode: "approval_required",
    },
    guardrails: {
      maxTurnsPerRun: 12,
      maxSubtasksPerRun: 6,
      scheduleConsecutiveFailureLimit: 3,
    },
    rollbackSnapshots: [],
    ...overrides,
  };
}

function makePreflight(overrides: Partial<BotPackPreflightReport> = {}): BotPackPreflightReport {
  return {
    slug: "demo-pack",
    name: "Demo Pack",
    version: "1.0.0",
    kind: "single",
    currentOs: "darwin",
    supportedOs: ["darwin", "win32", "linux"],
    osCompatible: true,
    osWarning: null,
    recommendedModelTier: "coding",
    currentModelTier: "coding",
    modelTierWarning: null,
    permissions: {
      directories: ["~/.botvis/packs/<packInstanceId>/data"],
      outboundDomains: [],
      secrets: [],
      connectors: [],
      defaultPermissionMode: "approval_required",
    },
    capabilitySlots: [],
    dependencies: {
      templateId: "demo-pack",
      checkedAt: "2026-01-01T00:00:00.000Z",
      allRequiredSatisfied: true,
      items: [],
    },
    requiredSlotsReady: true,
    requiredDepsReady: true,
    canInstall: true,
    manifest: {} as BotPackPreflightReport["manifest"],
    ...overrides,
  };
}

describe("botStoreInstall.logic", () => {
  it("routes new builtin and cloud installs through detail modal, and active cloud updates through 3-way merge", () => {
    const builtinTpl = makeTemplate({ id: "tpl-ecom-cluster", kind: "cluster" });
    const cloudTpl = makeTemplate({
      id: "cloud:demo-cloud-bot",
      source: "cloud",
      storeSlug: "demo-cloud-bot",
      storeListingId: "listing_1",
      version: "1.2.0",
    });

    const activePack = makePackLock({ slug: "demo-cloud-bot", detached: false });
    const detachedPack = makePackLock({
      packInstanceId: "pack_detached",
      slug: "demo-cloud-bot",
      detached: true,
    });

    expect(resolveBotStoreCardAction(builtinTpl, [activePack])).toEqual({
      kind: "open_detail_modal",
    });
    expect(resolveBotStoreCardAction(cloudTpl, [])).toEqual({
      kind: "open_detail_modal",
    });
    expect(resolveBotStoreCardAction(cloudTpl, [detachedPack])).toEqual({
      kind: "open_detail_modal",
    });
    expect(findMatchingInstalledPack(cloudTpl, [detachedPack, activePack])).toEqual(activePack);
    expect(resolveBotStoreCardAction(cloudTpl, [detachedPack, activePack])).toEqual({
      kind: "open_update_merge",
      pack: activePack,
    });
  });

  it("enforces OS compatibility override and permission acceptance before confirming install", () => {
    const compatiblePf = makePreflight({ osCompatible: true });
    const incompatiblePf = makePreflight({
      osCompatible: false,
      supportedOs: ["win32"],
      osWarning: "Only Windows supported",
    });

    expect(
      canConfirmBotPackInstall({
        checkingDeps: true,
        preflight: compatiblePf,
        permissionsAccepted: true,
        allowIncompatibleOs: false,
      }),
    ).toBe(false);

    expect(
      canConfirmBotPackInstall({
        checkingDeps: false,
        preflight: compatiblePf,
        permissionsAccepted: false,
        allowIncompatibleOs: false,
      }),
    ).toBe(false);

    expect(
      canConfirmBotPackInstall({
        checkingDeps: false,
        preflight: incompatiblePf,
        permissionsAccepted: true,
        allowIncompatibleOs: false,
      }),
    ).toBe(false);

    expect(
      canConfirmBotPackInstall({
        checkingDeps: false,
        preflight: incompatiblePf,
        permissionsAccepted: true,
        allowIncompatibleOs: true,
      }),
    ).toBe(true);
  });

  it("builds default and switchable capability slot bindings (local reuse, official gateway, lazy optional)", () => {
    const slots: BotPackCapabilitySlotProbe[] = [
      {
        slotKey: "image.generate",
        label: "Image Gen",
        category: "image",
        required: true,
        description: "",
        status: "reusable",
        reusable: true,
        reusableMessage: "可复用本机 BYOK",
        candidates: [
          {
            source: "byok",
            id: "byok:image.generate",
            label: "本机 BYOK (flux)",
            detail: "https://byok.example",
          },
          {
            source: "gateway",
            id: "gateway:image.generate",
            label: "Botvis 官方连接器 (Admin)",
            detail: "100 credits",
          },
        ],
        recommendedCandidateId: "byok:image.generate",
      },
      {
        slotKey: "video.parse",
        label: "Video Parse",
        category: "video",
        required: false,
        description: "",
        status: "lazy_optional",
        reusable: false,
        reusableMessage: null,
        candidates: [],
        recommendedCandidateId: null,
      },
      {
        slotKey: "feishu.docs",
        label: "Feishu Docs",
        category: "connector",
        required: false,
        description: "",
        status: "reusable",
        reusable: true,
        reusableMessage: "可复用本机飞书连接器",
        candidates: [
          {
            source: "connector",
            id: "connector:feishu",
            label: "本机飞书连接器",
            detail: "tenant_access_token",
          },
        ],
        recommendedCandidateId: "connector:feishu",
      },
    ];

    const defaults = buildDefaultSlotBindings(slots, "zh");
    expect(defaults["image.generate"]).toMatchObject({
      slotKey: "image.generate",
      mode: "reused_local",
      targetSource: "byok",
      targetId: "byok:image.generate",
    });
    expect(defaults["video.parse"]).toMatchObject({
      slotKey: "video.parse",
      mode: "deferred_lazy",
    });
    expect(defaults["feishu.docs"]).toMatchObject({
      slotKey: "feishu.docs",
      mode: "reused_local",
      targetSource: "connector",
      targetId: "connector:feishu",
    });

    const feishuOptions = buildSlotBindingOptions(slots[2]!, "zh");
    expect(feishuOptions.map((o) => o.binding.mode)).toEqual([
      "reused_local",
      "official_gateway",
      "deferred_lazy",
    ]);
    expect(resolveSelectedSlotOptionValue(defaults["feishu.docs"], feishuOptions)).toBe(
      "candidate:connector:feishu",
    );
    expect(
      resolveSelectedSlotOptionValue(
        { slotKey: "feishu.docs", mode: "deferred_lazy" },
        feishuOptions,
      ),
    ).toBe("deferred_lazy");
  });

  it("constructs unified installBotPack payloads for builtin and cloud templates with slotBindings", () => {
    const slotBindings = {
      "image.generate": {
        slotKey: "image.generate",
        mode: "reused_local" as const,
        targetSource: "byok" as const,
        targetId: "byok:image.generate",
        targetLabel: "本机 BYOK",
      },
    };

    const builtinPayload = buildBotPackInstallPayload(makeTemplate({ id: "tpl-ecom-cluster" }), {
      acceptPermissions: true,
      allowIncompatibleOs: false,
      slotBindings,
      locale: "zh",
    });
    expect(builtinPayload).toEqual({
      templateId: "tpl-ecom-cluster",
      source: "builtin",
      acceptPermissions: true,
      allowIncompatibleOs: false,
      slotBindings,
      locale: "zh",
    });

    const cloudPayload = buildBotPackInstallPayload(
      makeTemplate({
        id: "cloud:growth-pack",
        source: "cloud",
        storeSlug: "growth-pack",
        storeListingId: "lst_99",
      }),
      {
        acceptPermissions: true,
        allowIncompatibleOs: true,
        slotBindings,
        locale: "en",
      },
    );
    expect(cloudPayload).toEqual({
      cloudSlug: "growth-pack",
      source: "cloud",
      listingId: "lst_99",
      acceptPermissions: true,
      allowIncompatibleOs: true,
      slotBindings,
      locale: "en",
    });
  });
});
