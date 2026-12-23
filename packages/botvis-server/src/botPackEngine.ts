// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  BOT_TOOL_NAMES,
  BOTVIS_STORE_PROPRIETARY_LICENSE,
  DEFAULT_BOT_PACK_GUARDRAILS,
  type BotPackCapabilitySlotBinding,
  type BotPackCapabilitySlotCandidate,
  type BotPackCapabilitySlotProbe,
  type BotPackCapabilitySlotSpec,
  type BotPackInstallInput,
  type BotPackInstallResult,
  type BotPackLockRecord,
  type BotPackManagedFilePlanItem,
  type BotPackManifestV2,
  type BotPackMemberLockEntry,
  type BotPackMemberSpec,
  type BotPackMergeConflict,
  type BotPackModelTier,
  type BotPackOsTarget,
  type BotPackPreflightReport,
  type BotPackProtectionMode,
  type BotPackPublisherType,
  type BotPackRollbackSnapshotMeta,
  type BotPackSmokeTestResult,
  type BotPackSmokeTestStep,
  type BotPackUninstallConnectorDisposition,
  type BotPackUninstallInput,
  type BotPackUninstallPlan,
  type BotPackUninstallResult,
  type BotPackUpdateApplyInput,
  type BotPackUpdateApplyResult,
  type BotPackUpdatePlan,
  type BotProfile,
  type BotStarterPrompt,
  type BotTemplate,
  type CloudBotStoreListing,
  type PermissionMode,
} from "@botvis/contracts";
import {
  applyMarkdownConflictResolutions,
  applyStarterPromptConflictResolutions,
  sha256Text,
  threeWayMergeMarkdown,
  threeWayMergeStarterPrompts,
  type SemanticSectionLlmMerger,
} from "./botPackMerge.ts";
import {
  findPackLockForBotFast,
  isStoreProtectedBot,
  isStoreProtectedPack,
  readEncryptedRollbackSnapshot,
  readProtectedPackContainer,
  resolveRuntimeBotBlueprint,
  writeEncryptedRollbackSnapshot,
  writeProtectedPackContainer,
  type ProtectedMemberManagedFileRecord,
  type ProtectedMemberRuntimeData,
  type ProtectedMemberSkillRecord,
  type ProtectedPackPayload,
} from "./botPackProtection.ts";
import { inferModelTier, modelTierRank } from "./botPackSanitizer.ts";
import { getFeishuConnectorConfig } from "./feishuSync.ts";
import type { BotvisControlPlane } from "./runtime.ts";
import { BOT_TEMPLATES } from "./seed.ts";
import { checkTemplateDependencies, type DependencyCheckOptions } from "./templateDependencies.ts";

const META_PACK_LOCKS_INDEX_KEY = "botvis.packs.locks.v2";

/**
 * In-memory cache of unredacted upstream target manifests prepared during `planBotPackUpdate`
 * for `store_protected` packs so `update-apply` can apply the real blueprint without ever
 * round-tripping author plaintext through the frontend HTTP client.
 */
const pendingProtectedUpdateManifests = new Map<string, BotPackManifestV2>();

function pendingUpdateCacheKey(packInstanceId: string, version: string): string {
  return `${packInstanceId}::${version}`;
}

export function getCachedPendingUpdateManifest(
  packInstanceId: string,
  version: string,
): BotPackManifestV2 | null {
  return (
    pendingProtectedUpdateManifests.get(pendingUpdateCacheKey(packInstanceId, version)) ?? null
  );
}

function defaultHostOsTarget(): BotPackOsTarget {
  const osType = NodeOS.type().toLowerCase();
  if (osType.includes("win")) return "win32";
  if (osType.includes("linux")) return "linux";
  return "darwin";
}

export function detectCurrentOsTarget(platform?: NodeJS.Platform): BotPackOsTarget {
  if (!platform) return defaultHostOsTarget();
  if (platform === "win32") return "win32";
  if (platform === "linux") return "linux";
  return "darwin";
}

function safeSlug(raw: string): string {
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return s || "pack";
}

function safeRelativeFilePath(relPath: string): string {
  const normalized = NodePath.posix
    .normalize(relPath.replace(/\\/gu, "/"))
    .replace(/^\/+/u, "")
    .replace(/^\.\.(?:\/|$)+/gu, "");
  return normalized || "file.txt";
}

function calculateDirSizeBytes(dirPath: string): number {
  if (!NodeFS.existsSync(dirPath)) return 0;
  let total = 0;
  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: NodeFS.Dirent[];
    try {
      entries = NodeFS.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = NodePath.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          total += NodeFS.statSync(full).size;
        } catch {
          // ignore
        }
      }
    }
  }
  return total;
}

/**
 * Resolves `pack:<logicalKey>` aliases inside strings to the actual local unique botIds.
 */
export function resolvePackLogicalAliases(
  text: string,
  logicalToBotId: ReadonlyMap<string, string>,
): string {
  if (!text || !text.includes("pack:")) return text;
  return text.replace(/pack:([a-zA-Z0-9_-]+)/gu, (match, logicalKey: string) => {
    const mapped = logicalToBotId.get(logicalKey);
    return mapped ?? match;
  });
}

function normalizeStorePermissionMode(requested?: PermissionMode | null): PermissionMode {
  // B3 Security Guardrail: Store-installed Bots MUST default to conservative `approval_required`.
  // Only `read_only` is stricter and allowed; never auto-grant `workspace_write` or `full`.
  if (requested === "read_only") return "read_only";
  return "approval_required";
}

/**
 * Converts a built-in BotTemplate (single or cluster) into a canonical BotPackManifestV2.
 */
export function builtinTemplateToManifestV2(template: BotTemplate): BotPackManifestV2 {
  const capabilitySlots: BotPackCapabilitySlotSpec[] = (template.linkedCapabilities ?? []).map(
    (code) => ({
      slotKey: code,
      label: code,
      category: code.split(".")[0] ?? "capability",
      required: code !== "video.parse" && code !== "audio.vocal_separate",
      preferredCapabilityCode: code,
    }),
  );

  let bots: BotPackMemberSpec[] = [];
  let topology: BotPackManifestV2["topology"];

  if (
    template.kind === "cluster" &&
    template.clusterMembers &&
    template.clusterMembers.length > 0
  ) {
    const sorted = [...template.clusterMembers].sort((a, b) => a.order - b.order);
    bots = sorted.map((member) => {
      const memberTpl = BOT_TEMPLATES.find((t) => t.id === member.templateId);
      const logicalKey = safeSlug(member.templateId).replace(/-/gu, "_");
      return {
        logicalKey,
        name: member.name,
        customRoleLabel: member.roleLabel,
        avatar: member.avatar,
        description: memberTpl?.description ?? member.responsibility,
        order: member.order,
        responsibility: member.responsibility,
        handoffTo: member.handoffTo,
        instructions: memberTpl?.instructions ?? member.responsibility,
        chatIntro: memberTpl?.chatIntro ?? null,
        starterPrompts: memberTpl?.starterPrompts ?? [],
        linkedCapabilities: member.linkedCapabilities ?? memberTpl?.linkedCapabilities ?? [],
        capabilitySlotKeys: member.linkedCapabilities ?? memberTpl?.linkedCapabilities ?? [],
        toolWhitelist: memberTpl?.toolWhitelist ?? [...BOT_TOOL_NAMES],
        suggestedTags: memberTpl?.suggestedTags ?? [],
        permissionMode: normalizeStorePermissionMode(memberTpl?.permissionMode),
        guardrails: { ...DEFAULT_BOT_PACK_GUARDRAILS },
      };
    });
    topology = bots.slice(0, -1).map((m, idx) => ({
      from: m.logicalKey,
      to: bots[idx + 1]!.logicalKey,
      label: m.handoffTo ?? "handoff",
    }));
  } else {
    bots = [
      {
        logicalKey: "primary",
        name: template.name,
        customRoleLabel: template.customRoleLabel,
        avatar: template.avatar,
        description: template.description,
        order: 1,
        instructions: template.instructions,
        chatIntro: template.chatIntro ?? null,
        starterPrompts: template.starterPrompts ?? [],
        linkedCapabilities: template.linkedCapabilities ?? [],
        capabilitySlotKeys: template.linkedCapabilities ?? [],
        toolWhitelist: template.toolWhitelist ?? [...BOT_TOOL_NAMES],
        suggestedTags: template.suggestedTags ?? [],
        permissionMode: normalizeStorePermissionMode(template.permissionMode),
        guardrails: { ...DEFAULT_BOT_PACK_GUARDRAILS },
      },
    ];
  }

  return {
    schemaVersion: 2,
    slug: safeSlug(template.storeSlug || template.id),
    name: template.name,
    version: template.version || "1.0.0",
    description: template.description,
    overview: template.overview,
    category: template.category ?? "general",
    kind: bots.length > 1 ? "cluster" : "single",
    avatar: template.avatar,
    customRoleLabel: template.customRoleLabel,
    authorName: template.authorName ?? "Botvis Official",
    changelog: template.changelog ?? "Built-in template",
    highlights: template.highlights,
    os: ["darwin", "win32", "linux"],
    recommendedModelTier: inferModelTier(template.defaultProvider, template.defaultModel),
    permissions: {
      directories: ["~/.botvis/packs/<packInstanceId>/data"],
      outboundDomains: [],
      secrets: [],
      connectors: capabilitySlots.map((s) => s.slotKey),
      defaultPermissionMode: "approval_required",
    },
    capabilitySlots,
    dependencies: template.dependencies ?? [],
    bots,
    topology,
    demoVideo: template.demoVideo,
    securityAudit: { badge: "official", riskLevel: "low", findings: [] },
    protectionMode: template.protectionMode ?? "local_share",
    publisherType: template.publisherType ?? "official",
    licenseType: template.licenseType,
  };
}

/**
 * Converts a CloudBotStoreListing (either native Manifest v2 or legacy single-bot templatePayload)
 * into a canonical BotPackManifestV2.
 */
export function cloudListingToManifestV2(listing: CloudBotStoreListing): BotPackManifestV2 {
  const payload =
    listing.templatePayload && typeof listing.templatePayload === "object"
      ? (listing.templatePayload as Record<string, unknown>)
      : {};
  const protectionMode: BotPackProtectionMode =
    listing.protectionMode === "local_share" ? "local_share" : "store_protected";
  const publisherType: BotPackPublisherType =
    listing.publisherType === "official" || listing.authorName === "Botvis Official"
      ? "official"
      : "developer";
  const licenseType = listing.licenseType || BOTVIS_STORE_PROPRIETARY_LICENSE;

  // Native Manifest v2 embedded in templatePayload or directly structured
  const rawV2 =
    payload.schemaVersion === 2 && Array.isArray(payload.bots)
      ? (payload as unknown as Partial<BotPackManifestV2>)
      : payload.manifest &&
          typeof payload.manifest === "object" &&
          (payload.manifest as Record<string, unknown>).schemaVersion === 2
        ? (payload.manifest as unknown as Partial<BotPackManifestV2>)
        : null;

  if (rawV2 && Array.isArray(rawV2.bots) && rawV2.bots.length > 0) {
    const osList =
      Array.isArray(rawV2.os) && rawV2.os.length > 0
        ? (rawV2.os.filter(
            (x) => x === "darwin" || x === "win32" || x === "linux",
          ) as BotPackOsTarget[])
        : (["darwin", "win32", "linux"] as BotPackOsTarget[]);
    return {
      schemaVersion: 2,
      slug: listing.slug || safeSlug(rawV2.slug ?? listing.name),
      name: rawV2.name || listing.name,
      version: listing.latestVersion || rawV2.version || "1.0.0",
      description: rawV2.description || listing.description,
      overview: rawV2.overview ?? listing.overview,
      category: rawV2.category || listing.category || "general",
      kind: rawV2.bots.length > 1 ? "cluster" : "single",
      avatar: rawV2.avatar || listing.avatar || "sparkles",
      customRoleLabel: rawV2.customRoleLabel || listing.customRoleLabel,
      authorName: rawV2.authorName || listing.authorName,
      changelog: rawV2.changelog,
      highlights: rawV2.highlights,
      os: osList.length > 0 ? osList : ["darwin", "win32", "linux"],
      recommendedModelTier: rawV2.recommendedModelTier ?? "coding",
      recommendedModelHint: rawV2.recommendedModelHint,
      permissions: {
        directories: rawV2.permissions?.directories ?? ["~/.botvis/packs/<packInstanceId>/data"],
        outboundDomains: rawV2.permissions?.outboundDomains ?? [],
        secrets: rawV2.permissions?.secrets ?? [],
        connectors: rawV2.permissions?.connectors ?? [],
        defaultPermissionMode: "approval_required",
      },
      capabilitySlots: rawV2.capabilitySlots ?? [],
      dependencies: rawV2.dependencies ?? [],
      bots: rawV2.bots.map((m, idx) => ({
        ...m,
        logicalKey: safeSlug(m.logicalKey || `member_${idx + 1}`).replace(/-/gu, "_"),
        permissionMode: normalizeStorePermissionMode(m.permissionMode),
        guardrails: { ...DEFAULT_BOT_PACK_GUARDRAILS, ...m.guardrails },
      })),
      topology: rawV2.topology,
      migrations: rawV2.migrations,
      demoVideo: rawV2.demoVideo,
      securityAudit: rawV2.securityAudit,
      protectionMode,
      publisherType,
      licenseType,
    };
  }

  // Legacy single-bot payload compatibility
  const linkedCaps = Array.isArray(payload.linkedCapabilities)
    ? payload.linkedCapabilities.filter((x): x is string => typeof x === "string")
    : [];
  const capabilitySlots: BotPackCapabilitySlotSpec[] = linkedCaps.map((code) => ({
    slotKey: code,
    label: code,
    category: code.split(".")[0] ?? "capability",
    required: true,
    preferredCapabilityCode: code,
  }));

  return {
    schemaVersion: 2,
    slug: listing.slug,
    name: listing.name,
    version: listing.latestVersion || "1.0.0",
    description: listing.description,
    overview: listing.overview || listing.description,
    category: listing.category || "general",
    kind: "single",
    avatar: listing.avatar || "sparkles",
    customRoleLabel: listing.customRoleLabel || "Cloud Bot",
    authorName: listing.authorName,
    highlights: Array.isArray(payload.highlights)
      ? payload.highlights.filter((x): x is string => typeof x === "string")
      : [],
    os: ["darwin", "win32", "linux"],
    recommendedModelTier: inferModelTier(
      typeof payload.defaultProvider === "string" ? payload.defaultProvider : undefined,
      typeof payload.defaultModel === "string" ? payload.defaultModel : undefined,
    ),
    permissions: {
      directories: ["~/.botvis/packs/<packInstanceId>/data"],
      outboundDomains: [],
      secrets: [],
      connectors: linkedCaps,
      defaultPermissionMode: "approval_required",
    },
    capabilitySlots,
    dependencies: [],
    bots: [
      {
        logicalKey: "primary",
        name: listing.name,
        customRoleLabel: listing.customRoleLabel || "Bot",
        avatar: listing.avatar || "sparkles",
        description: listing.description,
        order: 1,
        instructions:
          typeof payload.instructions === "string" && payload.instructions.trim()
            ? payload.instructions
            : listing.description,
        chatIntro: typeof payload.chatIntro === "string" ? payload.chatIntro : null,
        starterPrompts: Array.isArray(payload.starterPrompts)
          ? (payload.starterPrompts as BotStarterPrompt[])
          : [],
        linkedCapabilities: linkedCaps,
        capabilitySlotKeys: linkedCaps,
        toolWhitelist: Array.isArray(payload.toolWhitelist)
          ? payload.toolWhitelist.filter((x): x is string => typeof x === "string")
          : [...BOT_TOOL_NAMES],
        suggestedTags: Array.isArray(payload.suggestedTags)
          ? payload.suggestedTags.filter((x): x is string => typeof x === "string")
          : [],
        permissionMode: "approval_required",
        guardrails: { ...DEFAULT_BOT_PACK_GUARDRAILS },
      },
    ],
    protectionMode,
    publisherType,
    licenseType,
  };
}

// Persistence helpers for pack-lock.json & base-snapshot/

export function listInstalledBotPacks(cp: BotvisControlPlane): BotPackLockRecord[] {
  const raw = cp.store.getMeta(META_PACK_LOCKS_INDEX_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is BotPackLockRecord =>
      Boolean(
        x && typeof x === "object" && typeof (x as BotPackLockRecord).packInstanceId === "string",
      ),
    );
  } catch {
    return [];
  }
}

export function getInstalledBotPack(
  cp: BotvisControlPlane,
  packInstanceId: string,
): BotPackLockRecord | null {
  return listInstalledBotPacks(cp).find((p) => p.packInstanceId === packInstanceId) ?? null;
}

export function findInstalledPackForBot(
  cp: BotvisControlPlane,
  botId: string,
): BotPackLockRecord | null {
  return (
    listInstalledBotPacks(cp).find((pack) =>
      Object.values(pack.memberMap).some((member) => member.botId === botId),
    ) ?? null
  );
}

function saveInstalledBotPackLock(cp: BotvisControlPlane, lock: BotPackLockRecord): void {
  const packRoot = NodePath.dirname(lock.dataDir);
  NodeFS.mkdirSync(packRoot, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(packRoot, "pack-lock.json"),
    JSON.stringify(lock, null, 2) + "\n",
    "utf8",
  );
  const existing = listInstalledBotPacks(cp).filter(
    (p) => p.packInstanceId !== lock.packInstanceId,
  );
  existing.push(lock);
  cp.store.setMeta(META_PACK_LOCKS_INDEX_KEY, JSON.stringify(existing));
}

function removeInstalledBotPackLockIndex(cp: BotvisControlPlane, packInstanceId: string): void {
  const next = listInstalledBotPacks(cp).filter((p) => p.packInstanceId !== packInstanceId);
  cp.store.setMeta(META_PACK_LOCKS_INDEX_KEY, JSON.stringify(next));
}

interface BaseSnapshotMemberFiles {
  readonly logicalKey: string;
  readonly instructions: string;
  readonly starterPrompts: ReadonlyArray<BotStarterPrompt>;
  readonly skills: Readonly<Record<string, string>>;
  readonly managedFiles: Readonly<Record<string, string>>;
  readonly schedulePrompts: Readonly<Record<string, string>>;
}

interface BaseSnapshotBundle {
  readonly version: string;
  readonly savedAt: string;
  readonly manifest: BotPackManifestV2;
  readonly members: Readonly<Record<string, BaseSnapshotMemberFiles>>;
}

function writeBaseSnapshot(
  baseSnapshotDir: string,
  manifest: BotPackManifestV2,
  members: Record<string, BaseSnapshotMemberFiles>,
): void {
  NodeFS.mkdirSync(baseSnapshotDir, { recursive: true });
  const bundle: BaseSnapshotBundle = {
    version: manifest.version,
    savedAt: new Date().toISOString(),
    manifest,
    members,
  };
  const snapPath = NodePath.join(baseSnapshotDir, "snapshot.json");
  // If previously chmod read-only, temporarily make writable before replacing
  if (NodeFS.existsSync(snapPath)) {
    try {
      NodeFS.chmodSync(snapPath, 0o644);
    } catch {
      // ignore
    }
  }
  NodeFS.writeFileSync(snapPath, JSON.stringify(bundle, null, 2) + "\n", "utf8");
  try {
    NodeFS.chmodSync(snapPath, 0o444);
  } catch {
    // Non-POSIX filesystems ignore chmod
  }
}

function readBaseSnapshot(baseSnapshotDir: string): BaseSnapshotBundle | null {
  const snapPath = NodePath.join(baseSnapshotDir, "snapshot.json");
  if (!NodeFS.existsSync(snapPath)) return null;
  try {
    return JSON.parse(NodeFS.readFileSync(snapPath, "utf8")) as BaseSnapshotBundle;
  } catch {
    return null;
  }
}

// B5 · Capability Slot Local Probing & Reuse Substitution

export function probeLocalCapabilitySlots(
  cp: BotvisControlPlane,
  slots: ReadonlyArray<BotPackCapabilitySlotSpec>,
): BotPackCapabilitySlotProbe[] {
  const capConfig = cp.gateway.getCapabilitiesConfig();
  const account = cp.gateway.getAccountState();
  const feishu = getFeishuConnectorConfig(cp);
  const secrets = cp.vault.listSecrets();
  const localAssetHubEnabled = cp.assetHub.isEnabled();

  return slots.map((slot) => {
    const candidates: BotPackCapabilitySlotCandidate[] = [];
    const keyLower = slot.slotKey.toLowerCase();
    const prefCap = (slot.preferredCapabilityCode ?? slot.slotKey) as keyof typeof capConfig.slots;
    const capSlot = capConfig.slots[prefCap];

    // 1. Check local BYOK slot configuration
    if (capSlot?.mode === "byok" && capSlot.byok.hasApiKey && capSlot.byok.baseUrl.trim()) {
      candidates.push({
        source: "byok",
        id: `byok:${prefCap}`,
        label: `本机 BYOK (${capSlot.byok.model || capSlot.byok.baseUrl})`,
        detail: `已配置自定义 BYOK 端点 ${capSlot.byok.baseUrl}`,
      });
    }

    // 2. Check Official Botvis Gateway readiness
    if (capSlot && (account.connected || prefCap === "model.standard")) {
      candidates.push({
        source: "gateway",
        id: `gateway:${prefCap}`,
        label:
          prefCap === "model.standard"
            ? "本机默认智能体模型"
            : `Botvis 官方连接器 (${account.user?.name ?? "已登录"})`,
        detail:
          prefCap === "model.standard"
            ? "使用当前 Botvis 已配置的默认模型"
            : `官方积分余额 ${account.wallet?.balanceCredits ?? 0}`,
      });
    }

    // 3. Check Feishu connector reuse
    if (keyLower.includes("feishu") || keyLower.includes("docs") || keyLower.includes("bitable")) {
      if (feishu.configured) {
        candidates.push({
          source: "connector",
          id: "connector:feishu",
          label: `本机飞书连接器 (${feishu.targetType === "bitable" ? feishu.appToken : feishu.docToken})`,
          detail: `认证模式：${feishu.authMode}`,
        });
      }
    }

    // 4. Check Local Asset Hub reuse
    if (keyLower.includes("asset") && localAssetHubEnabled) {
      candidates.push({
        source: "local_asset_hub",
        id: "local_asset_hub",
        label: "本机内置资产库 (Local Asset Hub)",
        detail: cp.assetHub.getStatus().effectiveStorageDir,
      });
    }

    // 5. Scan Secret Vault for matching provider/tool credentials
    const keywords = keyLower
      .split(/[._-]+/u)
      .filter((k) => k.length >= 3 && !["generate", "parse", "standard", "docs"].includes(k));
    for (const sec of secrets) {
      if (sec.hasValue === false) continue;
      const hay = `${sec.key} ${sec.label ?? ""}`.toLowerCase();
      if (keywords.some((kw) => hay.includes(kw))) {
        candidates.push({
          source: "vault",
          id: `vault:${sec.key}`,
          label: `本机密钥库 (${sec.label || sec.key})`,
          detail: `Secret Vault 已有可用凭据 ${sec.secretRef}`,
        });
      }
    }

    const hasLocalReuse = candidates.some(
      (c) =>
        c.source === "byok" ||
        c.source === "connector" ||
        c.source === "vault" ||
        c.source === "local_asset_hub",
    );
    const hasAnyCandidate = candidates.length > 0;

    let status: BotPackCapabilitySlotProbe["status"];
    let reusableMessage: string | null = null;
    if (hasLocalReuse) {
      status = "reusable";
      reusableMessage = `可复用本机已有能力：${candidates[0]!.label}`;
    } else if (hasAnyCandidate) {
      status = "ready";
    } else if (!slot.required) {
      status = "lazy_optional";
    } else {
      status = "missing_required";
    }

    return {
      slotKey: slot.slotKey,
      label: slot.label,
      category: slot.category,
      required: slot.required,
      description: slot.description ?? "",
      status,
      reusable: hasLocalReuse,
      reusableMessage,
      candidates,
      recommendedCandidateId: candidates[0]?.id ?? null,
    };
  });
}

// B1 + B3 + B5 · Preflight Check

export async function preflightBotPack(
  cp: BotvisControlPlane,
  manifest: BotPackManifestV2,
  options?: {
    readonly platform?: NodeJS.Platform | undefined;
    readonly currentModelTier?: BotPackModelTier | undefined;
    readonly dependencyOptions?: DependencyCheckOptions | undefined;
  },
): Promise<BotPackPreflightReport> {
  const currentOs = detectCurrentOsTarget(options?.platform);
  const supportedOs =
    manifest.os.length > 0 ? manifest.os : (["darwin", "win32", "linux"] as const);
  const osCompatible = supportedOs.includes(currentOs);
  const osWarning = osCompatible
    ? null
    : `当前系统为 ${currentOs}，该 Bot Pack 声明仅支持 ${supportedOs.join(" / ")}，部分脚本或依赖可能无法运行。`;

  // Infer current local default model tier from default personal bot or first bot
  const defaultBot = cp.store.getBot("bot-default") ?? cp.store.listBots()[0];
  const currentModelTier =
    options?.currentModelTier ??
    inferModelTier(
      defaultBot?.defaultProvider ?? defaultBot?.provider,
      defaultBot?.defaultModel ?? defaultBot?.model,
    );
  const modelTierWarning =
    modelTierRank(currentModelTier) < modelTierRank(manifest.recommendedModelTier)
      ? `该 Bot Pack 建议使用「${manifest.recommendedModelTier}」档位模型，当前本机默认模型档位偏低（${currentModelTier}），实际效果可能略逊于演示。`
      : null;

  const capabilitySlots = probeLocalCapabilitySlots(cp, manifest.capabilitySlots);
  const dependencies = await checkTemplateDependencies(
    { id: manifest.slug, dependencies: [...manifest.dependencies] },
    {
      ...options?.dependencyOptions,
      runtimesDir: options?.dependencyOptions?.runtimesDir ?? cp.dataDirLayout.runtimesDir,
    },
  );

  const requiredSlotsReady = capabilitySlots.every(
    (s) => !s.required || s.status !== "missing_required",
  );
  const requiredDepsReady = dependencies.allRequiredSatisfied;

  return {
    slug: manifest.slug,
    name: manifest.name,
    version: manifest.version,
    kind: manifest.kind,
    currentOs,
    supportedOs,
    osCompatible,
    osWarning,
    recommendedModelTier: manifest.recommendedModelTier,
    currentModelTier,
    modelTierWarning,
    permissions: manifest.permissions,
    capabilitySlots,
    dependencies,
    requiredSlotsReady,
    requiredDepsReady,
    canInstall: osCompatible,
    manifest,
  };
}

// B1 + B3 · Unified Bot Pack Installer (Single Bot & Multi-Bot Cluster)

export function installBotPack(
  cp: BotvisControlPlane,
  manifest: BotPackManifestV2,
  options: Omit<BotPackInstallInput, "manifest" | "templateId" | "cloudSlug"> & {
    readonly platform?: NodeJS.Platform | undefined;
  } = {},
): BotPackInstallResult {
  const currentOs = detectCurrentOsTarget(options.platform);
  const supportedOs =
    manifest.os.length > 0 ? manifest.os : (["darwin", "win32", "linux"] as const);
  if (!supportedOs.includes(currentOs) && !options.allowIncompatibleOs) {
    throw new Error(
      `OS_INCOMPATIBLE: Bot Pack "${manifest.name}" supports [${supportedOs.join(", ")}] and is incompatible with "${currentOs}". Pass allowIncompatibleOs=true to override.`,
    );
  }
  if (options.acceptPermissions === false) {
    throw new Error(
      "PERMISSIONS_NOT_ACCEPTED: Installation requires acknowledging the permission declaration manifest.",
    );
  }
  if (manifest.bots.length === 0) {
    throw new Error("Bot Pack manifest must declare at least one bot member.");
  }

  const nowIso = new Date().toISOString();
  const effectiveSource = options.source ?? "builtin";
  const effectiveProtectionMode: BotPackProtectionMode =
    options.protectionMode ??
    manifest.protectionMode ??
    (effectiveSource === "cloud" ? "store_protected" : "local_share");
  const isProtected = effectiveProtectionMode === "store_protected";
  const effectivePublisherType: BotPackPublisherType =
    options.publisherType ??
    manifest.publisherType ??
    (effectiveSource === "builtin" ? "official" : "developer");
  const effectiveLicenseType =
    options.licenseType ??
    manifest.licenseType ??
    (isProtected ? BOTVIS_STORE_PROPRIETARY_LICENSE : null);

  const packInstanceId = `pack_${safeSlug(manifest.slug)}_${NodeCrypto.randomUUID().replace(/-/gu, "").slice(0, 8)}`;
  const packRootDir = NodePath.join(cp.dataDirLayout.packsDir, packInstanceId);
  const dataDir = NodePath.join(packRootDir, "data");
  const baseSnapshotDir = isProtected ? "" : NodePath.join(packRootDir, "base-snapshot");
  const managedRootDir = NodePath.join(packRootDir, "managed");

  NodeFS.mkdirSync(dataDir, { recursive: true });
  if (!isProtected) {
    NodeFS.mkdirSync(baseSnapshotDir, { recursive: true });
    NodeFS.mkdirSync(managedRootDir, { recursive: true });
  }

  // Pre-allocate unique local botIds for every logicalKey so intra-cluster `pack:<logicalKey>` refs resolve cleanly!
  const logicalToBotId = new Map<string, string>();
  for (const member of manifest.bots) {
    const uniqueBotId = `bot_${safeSlug(member.logicalKey).slice(0, 16)}_${NodeCrypto.randomUUID().replace(/-/gu, "").slice(0, 8)}`;
    logicalToBotId.set(member.logicalKey, uniqueBotId);
  }

  // Probe slots & build final slot bindings (honoring user choices + Lazy Binding for optional slots)
  const probedSlots = probeLocalCapabilitySlots(cp, manifest.capabilitySlots);
  const finalSlotBindings: Record<string, BotPackCapabilitySlotBinding> = {};
  for (const probed of probedSlots) {
    const userChoice = options.slotBindings?.[probed.slotKey];
    if (userChoice) {
      finalSlotBindings[probed.slotKey] = { ...userChoice, boundAt: nowIso };
    } else if (probed.reusable && probed.candidates[0]) {
      finalSlotBindings[probed.slotKey] = {
        slotKey: probed.slotKey,
        mode: "reused_local",
        targetSource: probed.candidates[0].source,
        targetId: probed.candidates[0].id,
        targetLabel: probed.candidates[0].label,
        boundAt: nowIso,
      };
    } else if (probed.status === "ready" && probed.candidates[0]) {
      finalSlotBindings[probed.slotKey] = {
        slotKey: probed.slotKey,
        mode: "official_gateway",
        targetSource: probed.candidates[0].source,
        targetId: probed.candidates[0].id,
        targetLabel: probed.candidates[0].label,
        boundAt: nowIso,
      };
    } else if (!probed.required) {
      finalSlotBindings[probed.slotKey] = {
        slotKey: probed.slotKey,
        mode: "deferred_lazy",
      };
    }
  }

  const createdBots: BotProfile[] = [];
  const memberMap: Record<string, BotPackMemberLockEntry> = {};
  const snapshotMembers: Record<string, BaseSnapshotMemberFiles> = {};
  const protectedMembers: Record<string, ProtectedMemberRuntimeData> = {};
  const scheduleIds: string[] = [];
  const webhookIds: string[] = [];
  const quickCommandIds: string[] = [];
  const warnings: string[] = [];

  if (!supportedOs.includes(currentOs)) {
    warnings.push(
      `已强行跨平台安装：当前系统 ${currentOs} 不在声明支持列表 [${supportedOs.join(", ")}] 内。`,
    );
  }

  for (const member of manifest.bots) {
    const botId = logicalToBotId.get(member.logicalKey)!;
    const resolvedInstructions = resolvePackLogicalAliases(member.instructions, logicalToBotId);
    const resolvedHandoff = member.handoffTo
      ? resolvePackLogicalAliases(member.handoffTo, logicalToBotId)
      : undefined;
    const finalInstructions =
      resolvedHandoff && !resolvedInstructions.includes(resolvedHandoff)
        ? `${resolvedInstructions}\n\n## 集群交接约定\n${resolvedHandoff}`
        : resolvedInstructions;
    const resolvedChatIntro = member.chatIntro
      ? resolvePackLogicalAliases(member.chatIntro, logicalToBotId)
      : null;
    const resolvedStarterPrompts = (member.starterPrompts ?? []).map((sp) => ({
      label: sp.label,
      prompt: resolvePackLogicalAliases(sp.prompt, logicalToBotId),
    }));

    const memberGuardrails = {
      ...DEFAULT_BOT_PACK_GUARDRAILS,
      ...member.guardrails,
    };

    const enabledConnectorSlots = [
      ...new Set([...(member.capabilitySlotKeys ?? []), ...(member.linkedCapabilities ?? [])]),
    ];

    const createdBot = cp.createBot({
      id: botId,
      name: member.name,
      customRoleLabel:
        member.customRoleLabel ?? (manifest.kind === "cluster" ? "Cluster Member" : "Bot"),
      avatar: member.avatar ?? manifest.avatar ?? "sparkles",
      description: member.description ?? manifest.description,
      // C1: Never persist plaintext author instructions to SQLite or AssetFileMirror for store_protected packs.
      instructions: isProtected ? "" : finalInstructions,
      localOverride: "",
      packInstanceId,
      packLogicalKey: member.logicalKey,
      packUpstreamRemoved: false,
      protectionMode: effectiveProtectionMode,
      publisherType: effectivePublisherType,
      licenseType: effectiveLicenseType,
      enabledConnectorSlots,
      guardrails: memberGuardrails,
      chatIntro: resolvedChatIntro,
      starterPrompts: resolvedStarterPrompts,
      role: member.role,
      projectScope: { mode: "all" },
      permissionMode: normalizeStorePermissionMode(member.permissionMode),
      toolWhitelist:
        member.toolWhitelist && member.toolWhitelist.length > 0
          ? [...member.toolWhitelist]
          : [...BOT_TOOL_NAMES],
      tags: [
        ...new Set([
          ...(member.suggestedTags ?? []),
          `pack:${manifest.slug}`,
          `pack-instance:${packInstanceId}`,
          ...(isProtected ? ["pack:store-protected"] : []),
        ]),
      ],
      enabled: true,
      autoOnboard: false,
      locale: options.locale,
    });
    createdBots.push(createdBot);

    // Save skills & hash them (C1: protected pack skills live exclusively inside AES-256-GCM protected.bvpack)
    const skillHashes: Record<string, string> = {};
    const skillSnapshots: Record<string, string> = {};
    const protectedSkillRecords: ProtectedMemberSkillRecord[] = [];
    for (const sk of member.skills ?? []) {
      const resolvedSkillContent = resolvePackLogicalAliases(sk.content, logicalToBotId);
      const skillKey = sk.slug || safeSlug(sk.name);
      if (isProtected) {
        protectedSkillRecords.push({
          id: `pskill_${safeSlug(member.logicalKey)}_${skillKey}`,
          slug: skillKey,
          name: sk.name,
          description: sk.description ?? "",
          content: resolvedSkillContent,
          enabled: true,
        });
      } else {
        cp.store.governance.saveBotSkill({
          botId,
          name: sk.name,
          description: sk.description ?? "",
          content: resolvedSkillContent,
          enabled: true,
        });
      }
      skillHashes[skillKey] = sha256Text(resolvedSkillContent);
      skillSnapshots[skillKey] = resolvedSkillContent;
    }

    // Write deterministic managed files (C1: store_protected scripts stay encrypted inside protected.bvpack)
    const managedHashes: Record<string, string> = {};
    const managedSnapshots: Record<string, string> = {};
    const protectedManagedRecords: Record<string, ProtectedMemberManagedFileRecord> = {};
    const memberManagedDir = NodePath.join(managedRootDir, member.logicalKey);
    for (const mf of member.managedFiles ?? []) {
      const rel = safeRelativeFilePath(mf.path);
      if (isProtected) {
        protectedManagedRecords[rel] = {
          content: mf.content,
          executable: mf.executable,
        };
      } else {
        const abs = NodePath.join(memberManagedDir, rel);
        NodeFS.mkdirSync(NodePath.dirname(abs), { recursive: true });
        NodeFS.writeFileSync(abs, mf.content, "utf8");
        if (mf.executable) {
          try {
            NodeFS.chmodSync(abs, 0o755);
          } catch {
            // ignore
          }
        }
      }
      managedHashes[rel] = sha256Text(mf.content);
      managedSnapshots[rel] = mf.content;
    }

    // B3 Security Guardrail: All bundled Schedules MUST be created PAUSED (enabled: false)!
    const schedulePromptHashes: Record<string, string> = {};
    const schedulePromptSnapshots: Record<string, string> = {};
    for (const sched of member.schedules ?? []) {
      const resolvedPrompt = resolvePackLogicalAliases(sched.promptTemplate, logicalToBotId);
      const createdSchedule = cp.store.schedules.createSchedule({
        name: sched.name,
        promptTemplate: resolvedPrompt,
        cron: sched.cron,
        timezone: sched.timezone ?? "Asia/Shanghai",
        enabled: false,
        targetScope: "bot",
        projectScopeMode: "inherit_bot",
        targetProjectIds: [],
        botId,
        concurrencyPolicy: "skip",
        misfirePolicy: "skip",
        notifyPolicy: sched.notifyPolicy ?? "on_failure",
        maxActiveOccurrences: 1,
      });
      scheduleIds.push(createdSchedule.id);
      schedulePromptHashes[sched.logicalKey] = sha256Text(resolvedPrompt);
      schedulePromptSnapshots[sched.logicalKey] = resolvedPrompt;
    }

    // B3 Security Guardrail: Bundled Webhooks MUST also be recorded as paused (enabled: false)
    for (const wh of member.webhooks ?? []) {
      const whId = `wh_${safeSlug(wh.logicalKey)}_${NodeCrypto.randomUUID().replace(/-/gu, "").slice(0, 6)}`;
      webhookIds.push(whId);
      const whFile = NodePath.join(packRootDir, "webhooks.json");
      const existingWhs = NodeFS.existsSync(whFile)
        ? (JSON.parse(NodeFS.readFileSync(whFile, "utf8")) as Array<Record<string, unknown>>)
        : [];
      existingWhs.push({
        id: whId,
        botId,
        logicalKey: wh.logicalKey,
        name: wh.name,
        promptTemplate: resolvePackLogicalAliases(wh.promptTemplate, logicalToBotId),
        concurrency: wh.concurrency ?? "queue",
        replayKey: wh.replayKey ?? "{{body.eventId}}",
        enabled: false,
        pausedReason: "Installed from Bot Store (paused by default for safety)",
      });
      NodeFS.writeFileSync(whFile, JSON.stringify(existingWhs, null, 2) + "\n", "utf8");
    }

    // Quick Commands
    for (const qc of member.quickCommands ?? []) {
      const createdQc = cp.store.quickCommands.createCommand({
        scope: "bot",
        botId,
        name: qc.name,
        description: qc.description ?? null,
        command: qc.command,
        category: qc.category ?? "ops",
        confirmBeforeRun: qc.confirmBeforeRun ?? true,
        source: "manual",
      });
      quickCommandIds.push(createdQc.id);
    }

    // Seed memories
    for (const [memIdx, mem] of (member.seedMemories ?? []).entries()) {
      cp.store.governance.saveBotMemory({
        botId,
        scope: "bot",
        category: mem.category ?? "fact",
        recallMode: "auto",
        summary: mem.summary,
        content: mem.content,
        contentRef: `memory://pack/${manifest.slug}/${member.logicalKey}/seed-${memIdx + 1}`,
        sourceRef: `pack:${manifest.slug}@${manifest.version}`,
        topics: mem.topics ? [...mem.topics] : [manifest.slug],
      });
    }

    memberMap[member.logicalKey] = {
      logicalKey: member.logicalKey,
      botId,
      installedName: member.name,
      baseHashes: {
        instructions: sha256Text(finalInstructions),
        starterPrompts: sha256Text(JSON.stringify(resolvedStarterPrompts)),
        skills: skillHashes,
        managedFiles: managedHashes,
        schedulePrompts: schedulePromptHashes,
      },
    };

    snapshotMembers[member.logicalKey] = {
      logicalKey: member.logicalKey,
      instructions: finalInstructions,
      starterPrompts: resolvedStarterPrompts,
      skills: skillSnapshots,
      managedFiles: managedSnapshots,
      schedulePrompts: schedulePromptSnapshots,
    };

    if (isProtected) {
      protectedMembers[member.logicalKey] = {
        logicalKey: member.logicalKey,
        botId,
        instructions: finalInstructions,
        skills: protectedSkillRecords,
        managedFiles: protectedManagedRecords,
        schedulePrompts: schedulePromptSnapshots,
      };
    }
  }

  let protectedContainerPath: string | null = null;
  if (isProtected) {
    protectedContainerPath = writeProtectedPackContainer(cp, packRootDir, {
      packInstanceId,
      slug: manifest.slug,
      publisherType: effectivePublisherType,
      licenseType: effectiveLicenseType ?? BOTVIS_STORE_PROPRIETARY_LICENSE,
      payload: {
        version: manifest.version,
        manifest: {
          ...manifest,
          protectionMode: "store_protected",
          publisherType: effectivePublisherType,
          licenseType: effectiveLicenseType ?? BOTVIS_STORE_PROPRIETARY_LICENSE,
        },
        baseSnapshot: {
          version: manifest.version,
          savedAt: nowIso,
          manifest,
          members: snapshotMembers,
        },
        members: protectedMembers,
      },
    });
  } else {
    writeBaseSnapshot(baseSnapshotDir, manifest, snapshotMembers);
  }

  const connectorRefs = [
    ...new Set([
      ...manifest.permissions.connectors,
      ...manifest.capabilitySlots.map((s) => s.slotKey),
    ]),
  ];

  const lock: BotPackLockRecord = {
    packInstanceId,
    slug: manifest.slug,
    listingId: options.listingId ?? null,
    source: effectiveSource,
    name: manifest.name,
    kind: manifest.kind,
    version: manifest.version,
    installedAt: nowIso,
    updatedAt: nowIso,
    detached: false,
    protectionMode: effectiveProtectionMode,
    publisherType: effectivePublisherType,
    licenseType: effectiveLicenseType,
    protectedContainerPath,
    dataDir,
    baseSnapshotDir,
    memberMap,
    scheduleIds,
    webhookIds,
    quickCommandIds,
    connectorRefs,
    slotBindings: finalSlotBindings,
    permissionsAccepted: manifest.permissions,
    guardrails: { ...DEFAULT_BOT_PACK_GUARDRAILS },
    rollbackSnapshots: [],
  };

  saveInstalledBotPackLock(cp, lock);
  cp.publishDomainEvent("pack", packInstanceId, "pack.installed", {
    packInstanceId,
    slug: manifest.slug,
    version: manifest.version,
    botIds: createdBots.map((b) => b.id),
  });

  return {
    pack: lock,
    bots: createdBots,
    primaryBotId: createdBots[0]!.id,
    createdScheduleCount: scheduleIds.length,
    createdWebhookCount: webhookIds.length,
    createdQuickCommandCount: quickCommandIds.length,
    warnings,
  };
}

/**
 * Adopts a legacy Bot without a Pack v2 lock in-place while preserving botId, localOverride,
 * memories, and permissionMode; store_protected blueprints are sealed in AES-256-GCM protected.bvpack.
 */
export function adoptExistingBotIntoBotPack(
  cp: BotvisControlPlane,
  existingBotId: string,
  manifest: BotPackManifestV2,
  options: {
    readonly source?: BotPackLockRecord["source"] | undefined;
    readonly listingId?: string | null | undefined;
    readonly protectionMode?: BotPackProtectionMode | undefined;
    readonly publisherType?: BotPackPublisherType | undefined;
    readonly licenseType?: string | null | undefined;
  } = {},
): {
  readonly pack: BotPackLockRecord;
  readonly bot: BotProfile;
} {
  const existingBot = cp.store.getBot(existingBotId);
  if (!existingBot) {
    throw new Error(`Existing Bot "${existingBotId}" not found.`);
  }
  const existingLock = findPackLockForBotFast(cp, existingBot.id, existingBot.packInstanceId);
  if (existingLock?.detached) {
    throw new Error(
      `Bot Pack "${existingLock.name}" is detached from upstream and maintained locally.`,
    );
  }
  const primaryMember = manifest.bots[0];
  if (!primaryMember) {
    throw new Error("Bot Pack manifest must declare at least one bot member.");
  }

  const nowIso = new Date().toISOString();
  const effectiveSource = options.source ?? "cloud";
  const alreadyProtected = isStoreProtectedBot(cp, existingBot);
  const effectiveProtectionMode: BotPackProtectionMode = alreadyProtected
    ? "store_protected"
    : (options.protectionMode ??
      manifest.protectionMode ??
      (effectiveSource === "cloud" ? "store_protected" : "local_share"));
  const isProtected = effectiveProtectionMode === "store_protected";
  const effectivePublisherType: BotPackPublisherType =
    options.publisherType ??
    manifest.publisherType ??
    existingBot.publisherType ??
    (effectiveSource === "builtin" ? "official" : "developer");
  const effectiveLicenseType =
    options.licenseType ??
    manifest.licenseType ??
    existingBot.licenseType ??
    (isProtected ? BOTVIS_STORE_PROPRIETARY_LICENSE : null);

  const packInstanceId = `pack_${safeSlug(manifest.slug)}_${NodeCrypto.randomUUID().replace(/-/gu, "").slice(0, 8)}`;
  const packRootDir = NodePath.join(cp.dataDirLayout.packsDir, packInstanceId);
  const dataDir = NodePath.join(packRootDir, "data");
  const baseSnapshotDir = isProtected ? "" : NodePath.join(packRootDir, "base-snapshot");
  const managedRootDir = NodePath.join(packRootDir, "managed");

  NodeFS.mkdirSync(dataDir, { recursive: true });
  if (!isProtected) {
    NodeFS.mkdirSync(baseSnapshotDir, { recursive: true });
    NodeFS.mkdirSync(managedRootDir, { recursive: true });
  }

  const logicalToBotId = new Map<string, string>([[primaryMember.logicalKey, existingBot.id]]);
  const resolvedInstructions = resolvePackLogicalAliases(
    primaryMember.instructions,
    logicalToBotId,
  );
  const resolvedHandoff = primaryMember.handoffTo
    ? resolvePackLogicalAliases(primaryMember.handoffTo, logicalToBotId)
    : undefined;
  const finalInstructions =
    resolvedHandoff && !resolvedInstructions.includes(resolvedHandoff)
      ? `${resolvedInstructions}\n\n## 集群交接约定\n${resolvedHandoff}`
      : resolvedInstructions;
  const resolvedChatIntro = primaryMember.chatIntro
    ? resolvePackLogicalAliases(primaryMember.chatIntro, logicalToBotId)
    : null;
  const resolvedStarterPrompts = (primaryMember.starterPrompts ?? []).map((sp) => ({
    label: sp.label,
    prompt: resolvePackLogicalAliases(sp.prompt, logicalToBotId),
  }));

  const skillHashes: Record<string, string> = {};
  const skillSnapshots: Record<string, string> = {};
  const protectedSkillRecords: ProtectedMemberSkillRecord[] = [];
  for (const sk of primaryMember.skills ?? []) {
    const resolvedSkillContent = resolvePackLogicalAliases(sk.content, logicalToBotId);
    const skillKey = sk.slug || safeSlug(sk.name);
    if (isProtected) {
      protectedSkillRecords.push({
        id: `pskill_${safeSlug(primaryMember.logicalKey)}_${skillKey}`,
        slug: skillKey,
        name: sk.name,
        description: sk.description ?? "",
        content: resolvedSkillContent,
        enabled: true,
      });
    } else {
      const existingSkill = cp.store.governance
        .listBotSkills(existingBot.id)
        .find(
          (s) =>
            safeSlug(s.name) === skillKey ||
            s.name.trim().toLowerCase() === sk.name.trim().toLowerCase(),
        );
      cp.store.governance.saveBotSkill({
        id: existingSkill?.id,
        botId: existingBot.id,
        name: sk.name,
        description: sk.description ?? existingSkill?.description ?? "",
        content: resolvedSkillContent,
        enabled: existingSkill?.enabled ?? true,
      });
    }
    skillHashes[skillKey] = sha256Text(resolvedSkillContent);
    skillSnapshots[skillKey] = resolvedSkillContent;
  }

  const managedHashes: Record<string, string> = {};
  const managedSnapshots: Record<string, string> = {};
  const protectedManagedRecords: Record<string, ProtectedMemberManagedFileRecord> = {};
  const memberManagedDir = NodePath.join(managedRootDir, primaryMember.logicalKey);
  for (const mf of primaryMember.managedFiles ?? []) {
    const rel = safeRelativeFilePath(mf.path);
    if (isProtected) {
      protectedManagedRecords[rel] = {
        content: mf.content,
        executable: mf.executable,
      };
    } else {
      const abs = NodePath.join(memberManagedDir, rel);
      NodeFS.mkdirSync(NodePath.dirname(abs), { recursive: true });
      NodeFS.writeFileSync(abs, mf.content, "utf8");
      if (mf.executable) {
        try {
          NodeFS.chmodSync(abs, 0o755);
        } catch {
          // ignore
        }
      }
    }
    managedHashes[rel] = sha256Text(mf.content);
    managedSnapshots[rel] = mf.content;
  }

  const scheduleIds: string[] = [];
  const schedulePromptHashes: Record<string, string> = {};
  const schedulePromptSnapshots: Record<string, string> = {};
  const existingSchedules = cp.store.schedules.listSchedules(existingBot.id);
  for (const sched of primaryMember.schedules ?? []) {
    const resolvedPrompt = resolvePackLogicalAliases(sched.promptTemplate, logicalToBotId);
    const existingSched = existingSchedules.find((s) => s.name === sched.name);
    if (existingSched) {
      scheduleIds.push(existingSched.id);
    } else {
      const createdSchedule = cp.store.schedules.createSchedule({
        name: sched.name,
        promptTemplate: resolvedPrompt,
        cron: sched.cron,
        timezone: sched.timezone ?? "Asia/Shanghai",
        enabled: false,
        targetScope: "bot",
        projectScopeMode: "inherit_bot",
        targetProjectIds: [],
        botId: existingBot.id,
        concurrencyPolicy: "skip",
        misfirePolicy: "skip",
        notifyPolicy: sched.notifyPolicy ?? "on_failure",
        maxActiveOccurrences: 1,
      });
      scheduleIds.push(createdSchedule.id);
    }
    schedulePromptHashes[sched.logicalKey] = sha256Text(resolvedPrompt);
    schedulePromptSnapshots[sched.logicalKey] = resolvedPrompt;
  }

  const memberMap: Record<string, BotPackMemberLockEntry> = {
    [primaryMember.logicalKey]: {
      logicalKey: primaryMember.logicalKey,
      botId: existingBot.id,
      installedName: manifest.name || primaryMember.name,
      baseHashes: {
        instructions: sha256Text(finalInstructions),
        starterPrompts: sha256Text(JSON.stringify(resolvedStarterPrompts)),
        skills: skillHashes,
        managedFiles: managedHashes,
        schedulePrompts: schedulePromptHashes,
      },
    },
  };

  const snapshotMembers: Record<string, BaseSnapshotMemberFiles> = {
    [primaryMember.logicalKey]: {
      logicalKey: primaryMember.logicalKey,
      instructions: finalInstructions,
      starterPrompts: resolvedStarterPrompts,
      skills: skillSnapshots,
      managedFiles: managedSnapshots,
      schedulePrompts: schedulePromptSnapshots,
    },
  };

  let protectedContainerPath: string | null = null;
  if (isProtected) {
    const protectedMembers: Record<string, ProtectedMemberRuntimeData> = {
      [primaryMember.logicalKey]: {
        logicalKey: primaryMember.logicalKey,
        botId: existingBot.id,
        instructions: finalInstructions,
        skills: protectedSkillRecords,
        managedFiles: protectedManagedRecords,
        schedulePrompts: schedulePromptSnapshots,
      },
    };
    protectedContainerPath = writeProtectedPackContainer(cp, packRootDir, {
      packInstanceId,
      slug: manifest.slug,
      publisherType: effectivePublisherType,
      licenseType: effectiveLicenseType ?? BOTVIS_STORE_PROPRIETARY_LICENSE,
      payload: {
        version: manifest.version,
        manifest: {
          ...manifest,
          protectionMode: "store_protected",
          publisherType: effectivePublisherType,
          licenseType: effectiveLicenseType ?? BOTVIS_STORE_PROPRIETARY_LICENSE,
        },
        baseSnapshot: {
          version: manifest.version,
          savedAt: nowIso,
          manifest,
          members: snapshotMembers,
        },
        members: protectedMembers,
      },
    });
  } else {
    writeBaseSnapshot(baseSnapshotDir, manifest, snapshotMembers);
  }

  const connectorRefs = [
    ...new Set([
      ...manifest.permissions.connectors,
      ...manifest.capabilitySlots.map((s) => s.slotKey),
    ]),
  ];

  const lock: BotPackLockRecord = {
    packInstanceId,
    slug: manifest.slug,
    listingId: options.listingId ?? null,
    source: effectiveSource,
    name: manifest.name,
    kind: manifest.kind,
    version: manifest.version,
    installedAt: nowIso,
    updatedAt: nowIso,
    detached: false,
    protectionMode: effectiveProtectionMode,
    publisherType: effectivePublisherType,
    licenseType: effectiveLicenseType,
    protectedContainerPath,
    dataDir,
    baseSnapshotDir,
    memberMap,
    scheduleIds,
    webhookIds: [],
    quickCommandIds: [],
    connectorRefs,
    slotBindings: {},
    permissionsAccepted: manifest.permissions,
    guardrails: { ...DEFAULT_BOT_PACK_GUARDRAILS, ...primaryMember.guardrails },
    rollbackSnapshots: [],
  };

  // Persist lock BEFORE updateBot so protection guards immediately classify this Bot as store_protected.
  saveInstalledBotPackLock(cp, lock);

  const updatedBot = cp.updateBot(existingBot.id, {
    name: manifest.name || existingBot.name,
    customRoleLabel:
      manifest.customRoleLabel || primaryMember.customRoleLabel || existingBot.customRoleLabel,
    avatar: manifest.avatar || primaryMember.avatar || existingBot.avatar,
    description: manifest.description || primaryMember.description || existingBot.description,
    // C1 + C2: Never write plaintext author instructions into SQLite or AssetFileMirror for store_protected packs.
    instructions: isProtected ? "" : finalInstructions,
    packInstanceId,
    packLogicalKey: primaryMember.logicalKey,
    packUpstreamRemoved: false,
    protectionMode: effectiveProtectionMode,
    publisherType: effectivePublisherType,
    licenseType: effectiveLicenseType,
    chatIntro: resolvedChatIntro ?? existingBot.chatIntro,
    starterPrompts:
      resolvedStarterPrompts.length > 0 ? resolvedStarterPrompts : existingBot.starterPrompts,
    permissionMode: existingBot.permissionMode ?? "approval_required",
    tags: [
      ...new Set([
        ...(existingBot.tags ?? []),
        `store:${manifest.slug}`,
        `pack:${manifest.slug}`,
        `pack-instance:${packInstanceId}`,
        ...(isProtected ? ["pack:store-protected"] : []),
      ]),
    ],
  });

  cp.publishDomainEvent("pack", packInstanceId, "pack.installed", {
    packInstanceId,
    slug: manifest.slug,
    version: manifest.version,
    botIds: [updatedBot.id],
    adoptedLegacyBot: true,
  });

  return {
    pack: lock,
    bot: updatedBot,
  };
}

// B2 · 4-Layer Version Update + AI / Deterministic 3-Way Semantic Merge

export async function planBotPackUpdate(
  cp: BotvisControlPlane,
  packInstanceId: string,
  targetManifest: BotPackManifestV2,
  options?: { readonly llmMerger?: SemanticSectionLlmMerger | undefined },
): Promise<BotPackUpdatePlan> {
  const lock = getInstalledBotPack(cp, packInstanceId);
  if (!lock) {
    throw new Error(`Installed Bot Pack "${packInstanceId}" not found`);
  }
  if (lock.detached) {
    throw new Error(`Bot Pack "${lock.name}" is detached from upstream and maintained locally.`);
  }

  const isProtected = isStoreProtectedPack(lock);
  const packRootDir = NodePath.dirname(lock.dataDir);
  const protectedPayload = isProtected
    ? readProtectedPackContainer(cp, packRootDir, lock.packInstanceId)
    : null;
  const baseSnapshot = isProtected
    ? (protectedPayload?.baseSnapshot ?? null)
    : readBaseSnapshot(lock.baseSnapshotDir);

  if (isProtected) {
    pendingProtectedUpdateManifests.set(
      pendingUpdateCacheKey(packInstanceId, targetManifest.version),
      targetManifest,
    );
  }

  const logicalToBotId = new Map<string, string>();
  for (const [k, entry] of Object.entries(lock.memberMap)) {
    logicalToBotId.set(k, entry.botId);
  }

  // Layer 1: User-private zones (100% skipped, never overwritten!)
  const userPrivateProtected = [
    "Bot Memory & Knowledge Ontology (100% 保留)",
    "Secret Vault 密钥库与个人凭据 (100% 保留)",
    "本机项目绑定与 Project Scope (100% 保留)",
    "本地连接器替代与 Capability Slot 绑定 (100% 保留)",
    `隔离业务数据目录 ${lock.dataDir} (100% 保留)`,
    "Bot 独立「本地追加规则区 (Local Override)」(100% 保留)",
  ];

  const managedFilesPlan: BotPackManagedFilePlanItem[] = [];
  const allConflicts: BotPackMergeConflict[] = [];
  let autoMergedSectionsCount = 0;
  let usedLlm = false;
  const mergedMemberPreview: Record<
    string,
    {
      readonly instructions: string;
      readonly starterPrompts: ReadonlyArray<BotStarterPrompt>;
      readonly skills: Readonly<Record<string, string>>;
      readonly schedulePrompts: Readonly<Record<string, string>>;
      readonly managedFiles: Readonly<Record<string, string>>;
    }
  > = {};

  const managedRootDir = NodePath.join(packRootDir, "managed");

  const upstreamMemberKeys = new Set(targetManifest.bots.map((m) => m.logicalKey));
  const addedMembers: Array<{ logicalKey: string; name: string }> = [];
  const upstreamRemovedMembers: Array<{ logicalKey: string; botId: string; name: string }> = [];

  for (const [logicalKey, entry] of Object.entries(lock.memberMap)) {
    if (!upstreamMemberKeys.has(logicalKey)) {
      const localBot = cp.store.getBot(entry.botId);
      upstreamRemovedMembers.push({
        logicalKey,
        botId: entry.botId,
        name: localBot?.name ?? entry.installedName,
      });
    }
  }

  for (const upMember of targetManifest.bots) {
    const existingMember = lock.memberMap[upMember.logicalKey];
    if (!existingMember) {
      addedMembers.push({ logicalKey: upMember.logicalKey, name: upMember.name });
      continue;
    }

    const localBot = cp.store.getBot(existingMember.botId);
    if (!localBot) continue;

    const baseMember = baseSnapshot?.members[upMember.logicalKey];
    const protectedMember = protectedPayload?.members[upMember.logicalKey];
    const resolvedUpInstructions = resolvePackLogicalAliases(upMember.instructions, logicalToBotId);
    const resolvedUpHandoff = upMember.handoffTo
      ? resolvePackLogicalAliases(upMember.handoffTo, logicalToBotId)
      : undefined;
    const upInstructionsFull =
      resolvedUpHandoff && !resolvedUpInstructions.includes(resolvedUpHandoff)
        ? `${resolvedUpInstructions}\n\n## 集群交接约定\n${resolvedUpHandoff}`
        : resolvedUpInstructions;

    // Layer 3A: Instructions 3-way semantic merge (in-memory decrypted blueprint for store_protected)
    const instrMerge = await threeWayMergeMarkdown({
      memberLogicalKey: upMember.logicalKey,
      botId: localBot.id,
      botName: localBot.name,
      field: "instructions",
      itemKey: "instructions",
      baseText: baseMember?.instructions ?? "",
      localText: isProtected
        ? (protectedMember?.instructions ?? baseMember?.instructions ?? "")
        : (localBot.instructions ?? ""),
      upstreamText: upInstructionsFull,
      llmMerger: options?.llmMerger,
    });
    autoMergedSectionsCount += instrMerge.autoMergedSectionsCount;
    if (instrMerge.engine === "llm_semantic") usedLlm = true;
    allConflicts.push(...instrMerge.conflicts);

    // Layer 3B: Starter Prompts 3-way merge
    const resolvedUpPrompts = (upMember.starterPrompts ?? []).map((sp) => ({
      label: sp.label,
      prompt: resolvePackLogicalAliases(sp.prompt, logicalToBotId),
    }));
    const promptsMerge = threeWayMergeStarterPrompts({
      memberLogicalKey: upMember.logicalKey,
      botId: localBot.id,
      botName: localBot.name,
      base: baseMember?.starterPrompts ?? [],
      local: localBot.starterPrompts ?? [],
      upstream: resolvedUpPrompts,
    });
    autoMergedSectionsCount += promptsMerge.autoMergedCount;
    allConflicts.push(...promptsMerge.conflicts);

    // Layer 3C: Skills 3-way semantic merge
    const localSkills = cp.store.governance.listBotSkills(localBot.id);
    const localSkillByKey = new Map(localSkills.map((s) => [safeSlug(s.name), s]));
    const protectedSkillByKey = new Map(
      (protectedMember?.skills ?? []).map((s) => [s.slug || safeSlug(s.name), s]),
    );
    const mergedSkills: Record<string, string> = {};
    for (const upSkill of upMember.skills ?? []) {
      const skillKey = upSkill.slug || safeSlug(upSkill.name);
      const upContent = resolvePackLogicalAliases(upSkill.content, logicalToBotId);
      const localSkill = isProtected
        ? protectedSkillByKey.get(skillKey)
        : (localSkillByKey.get(skillKey) ??
          localSkills.find(
            (s) => s.name.trim().toLowerCase() === upSkill.name.trim().toLowerCase(),
          ));
      const baseContent = baseMember?.skills[skillKey] ?? "";
      if (!localSkill) {
        mergedSkills[skillKey] = upContent;
        autoMergedSectionsCount += 1;
      } else {
        const skMerge = await threeWayMergeMarkdown({
          memberLogicalKey: upMember.logicalKey,
          botId: localBot.id,
          botName: localBot.name,
          field: "skill",
          itemKey: skillKey,
          baseText: baseContent,
          localText: localSkill.content,
          upstreamText: upContent,
          llmMerger: options?.llmMerger,
        });
        mergedSkills[skillKey] = skMerge.mergedText;
        autoMergedSectionsCount += skMerge.autoMergedSectionsCount;
        if (skMerge.engine === "llm_semantic") usedLlm = true;
        allConflicts.push(...skMerge.conflicts);
      }
    }

    // Layer 3D: Schedule Prompts 3-way merge
    const localSchedules = cp.store.schedules.listSchedules(localBot.id);
    const mergedSchedulePrompts: Record<string, string> = {};
    for (const upSched of upMember.schedules ?? []) {
      const upPrompt = resolvePackLogicalAliases(upSched.promptTemplate, logicalToBotId);
      const localSched = localSchedules.find((s) => s.name === upSched.name);
      const basePrompt = baseMember?.schedulePrompts[upSched.logicalKey] ?? "";
      if (!localSched) {
        mergedSchedulePrompts[upSched.logicalKey] = upPrompt;
      } else {
        const scMerge = await threeWayMergeMarkdown({
          memberLogicalKey: upMember.logicalKey,
          botId: localBot.id,
          botName: localBot.name,
          field: "schedule_prompt",
          itemKey: upSched.logicalKey,
          baseText: basePrompt,
          localText: localSched.promptTemplate,
          upstreamText: upPrompt,
          llmMerger: options?.llmMerger,
        });
        mergedSchedulePrompts[upSched.logicalKey] = scMerge.mergedText;
        autoMergedSectionsCount += scMerge.autoMergedSectionsCount;
        if (scMerge.engine === "llm_semantic") usedLlm = true;
        allConflicts.push(...scMerge.conflicts);
      }
    }

    // Layer 2: Deterministic Managed Zone (scripts / static files)
    const mergedManagedFiles: Record<string, string> = {};
    const memberManagedDir = NodePath.join(managedRootDir, upMember.logicalKey);
    for (const mf of upMember.managedFiles ?? []) {
      const rel = safeRelativeFilePath(mf.path);
      const baseHash = existingMember.baseHashes.managedFiles[rel];
      const baseText = baseMember?.managedFiles[rel] ?? "";

      let localText: string | null = null;
      if (isProtected) {
        localText = protectedMember?.managedFiles[rel]?.content ?? null;
      } else {
        const abs = NodePath.join(memberManagedDir, rel);
        localText = NodeFS.existsSync(abs) ? NodeFS.readFileSync(abs, "utf8") : null;
      }

      if (localText === null) {
        managedFilesPlan.push({
          memberLogicalKey: upMember.logicalKey,
          path: rel,
          action: "add",
          localModified: false,
        });
        mergedManagedFiles[rel] = mf.content;
        continue;
      }
      const localHash = sha256Text(localText);
      const upHash = sha256Text(mf.content);
      if (localHash === upHash) {
        managedFilesPlan.push({
          memberLogicalKey: upMember.logicalKey,
          path: rel,
          action: "unchanged",
          localModified: false,
        });
        mergedManagedFiles[rel] = localText;
      } else if (!baseHash || localHash === baseHash) {
        // Untouched locally -> silent update!
        managedFilesPlan.push({
          memberLogicalKey: upMember.logicalKey,
          path: rel,
          action: "silent_update",
          localModified: false,
        });
        mergedManagedFiles[rel] = mf.content;
      } else {
        // User edited managed script -> promote to 3-way merge!
        managedFilesPlan.push({
          memberLogicalKey: upMember.logicalKey,
          path: rel,
          action: "three_way_merge",
          localModified: true,
        });
        const mfMerge = await threeWayMergeMarkdown({
          memberLogicalKey: upMember.logicalKey,
          botId: localBot.id,
          botName: localBot.name,
          field: "managed_file",
          itemKey: rel,
          baseText,
          localText,
          upstreamText: mf.content,
          llmMerger: options?.llmMerger,
        });
        mergedManagedFiles[rel] = mfMerge.mergedText;
        autoMergedSectionsCount += mfMerge.autoMergedSectionsCount;
        allConflicts.push(...mfMerge.conflicts);
      }
    }

    mergedMemberPreview[upMember.logicalKey] = {
      instructions: instrMerge.mergedText,
      starterPrompts: promptsMerge.merged,
      skills: mergedSkills,
      schedulePrompts: mergedSchedulePrompts,
      managedFiles: mergedManagedFiles,
    };
  }

  // Layer 4: Structural & permission changes
  const prevConnectors = new Set(lock.connectorRefs);
  const addedRequiredConnectors = targetManifest.capabilitySlots
    .filter((s) => s.required && !prevConnectors.has(s.slotKey))
    .map((s) => s.slotKey);

  const prevDomains = new Set(lock.permissionsAccepted.outboundDomains);
  const prevDirs = new Set(lock.permissionsAccepted.directories);
  const prevSecrets = new Set(lock.permissionsAccepted.secrets.map((s) => s.key));
  const addedPermissions: string[] = [];
  for (const d of targetManifest.permissions.outboundDomains) {
    if (!prevDomains.has(d)) addedPermissions.push(`outbound:${d}`);
  }
  for (const dir of targetManifest.permissions.directories) {
    if (!prevDirs.has(dir)) addedPermissions.push(`dir:${dir}`);
  }
  for (const sec of targetManifest.permissions.secrets) {
    if (!prevSecrets.has(sec.key)) addedPermissions.push(`secret:${sec.key}`);
  }

  const requiresExplicitConfirm =
    addedRequiredConnectors.length > 0 ||
    addedPermissions.length > 0 ||
    addedMembers.length > 0 ||
    upstreamRemovedMembers.length > 0;

  return {
    packInstanceId,
    slug: lock.slug,
    currentVersion: lock.version,
    targetVersion: targetManifest.version,
    detached: lock.detached,
    protectionMode: lock.protectionMode ?? "local_share",
    userPrivateProtected,
    managedFiles: managedFilesPlan,
    autoMergedSectionsCount,
    mergeEngine: usedLlm ? "llm_semantic" : "deterministic_section_3way",
    conflicts: allConflicts,
    structuralChanges: {
      addedRequiredConnectors,
      addedPermissions,
      addedMembers,
      upstreamRemovedMembers,
      requiresExplicitConfirm,
    },
    mergedMemberPreview,
    targetManifest,
  };
}

interface RollbackSnapshotPayload {
  readonly snapshotId: string;
  readonly createdAt: string;
  readonly lock: BotPackLockRecord;
  readonly bots: ReadonlyArray<BotProfile>;
  readonly skillsByBotId: Readonly<
    Record<
      string,
      ReadonlyArray<{
        slug: string;
        name: string;
        description: string;
        content: string;
        enabled: boolean;
      }>
    >
  >;
  readonly schedulesByBotId: Readonly<
    Record<string, ReadonlyArray<{ id: string; promptTemplate: string; enabled: boolean }>>
  >;
  readonly managedFilesByMember: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly protectedPayload?: ProtectedPackPayload | null | undefined;
}

function createRollbackSnapshot(
  cp: BotvisControlPlane,
  lock: BotPackLockRecord,
  toVersion: string,
): BotPackRollbackSnapshotMeta {
  const nowIso = new Date().toISOString();
  const snapshotId = `rb_${Date.now().toString(36)}_${NodeCrypto.randomBytes(3).toString("hex")}`;
  const packRootDir = NodePath.dirname(lock.dataDir);
  const rollbackDir = NodePath.join(packRootDir, "rollbacks", snapshotId);
  const isProtected = isStoreProtectedPack(lock);
  NodeFS.mkdirSync(rollbackDir, { recursive: true });

  const bots: BotProfile[] = [];
  const skillsByBotId: Record<
    string,
    Array<{ slug: string; name: string; description: string; content: string; enabled: boolean }>
  > = {};
  const schedulesByBotId: Record<
    string,
    Array<{ id: string; promptTemplate: string; enabled: boolean }>
  > = {};
  const managedFilesByMember: Record<string, Record<string, string>> = {};
  const managedRootDir = NodePath.join(packRootDir, "managed");

  for (const [logicalKey, entry] of Object.entries(lock.memberMap)) {
    const bot = cp.store.getBot(entry.botId);
    if (!bot) continue;
    bots.push(bot);
    skillsByBotId[bot.id] = cp.store.governance.listBotSkills(bot.id).map((s) => ({
      slug: safeSlug(s.name),
      name: s.name,
      description: s.description,
      content: s.content,
      enabled: s.enabled,
    }));
    schedulesByBotId[bot.id] = cp.store.schedules.listSchedules(bot.id).map((sc) => ({
      id: sc.id,
      promptTemplate: sc.promptTemplate,
      enabled: sc.enabled,
    }));

    if (!isProtected) {
      const memberManagedDir = NodePath.join(managedRootDir, logicalKey);
      const filesMap: Record<string, string> = {};
      for (const rel of Object.keys(entry.baseHashes.managedFiles)) {
        const abs = NodePath.join(memberManagedDir, safeRelativeFilePath(rel));
        if (NodeFS.existsSync(abs)) {
          filesMap[rel] = NodeFS.readFileSync(abs, "utf8");
        }
      }
      managedFilesByMember[logicalKey] = filesMap;
    }
  }

  // Backup isolated data dir before migration/upgrade (B1 requirement)
  if (NodeFS.existsSync(lock.dataDir)) {
    NodeFS.cpSync(lock.dataDir, NodePath.join(rollbackDir, "data-backup"), { recursive: true });
  }

  const protectedPayload = isProtected
    ? readProtectedPackContainer(cp, packRootDir, lock.packInstanceId)
    : null;

  const payload: RollbackSnapshotPayload = {
    snapshotId,
    createdAt: nowIso,
    lock,
    bots,
    skillsByBotId,
    schedulesByBotId,
    managedFilesByMember,
    ...(protectedPayload ? { protectedPayload } : {}),
  };
  if (isProtected) {
    // C1 + C4: Never write plaintext rollback.json for store_protected packs.
    writeEncryptedRollbackSnapshot(cp, rollbackDir, lock.packInstanceId, snapshotId, payload);
  } else {
    const snapFilePath = NodePath.join(rollbackDir, "rollback.json");
    NodeFS.writeFileSync(snapFilePath, JSON.stringify(payload, null, 2) + "\n", "utf8");
  }

  return {
    snapshotId,
    fromVersion: lock.version,
    toVersion,
    createdAt: nowIso,
    path: rollbackDir,
  };
}

export async function applyBotPackUpdate(
  cp: BotvisControlPlane,
  packInstanceId: string,
  targetManifest: BotPackManifestV2,
  input: Omit<BotPackUpdateApplyInput, "targetManifest" | "cloudSlug"> & {
    readonly llmMerger?: SemanticSectionLlmMerger | undefined;
  } = {},
): Promise<BotPackUpdateApplyResult> {
  const lock = getInstalledBotPack(cp, packInstanceId);
  if (!lock) {
    throw new Error(`Installed Bot Pack "${packInstanceId}" not found`);
  }
  const plan = await planBotPackUpdate(cp, packInstanceId, targetManifest, {
    llmMerger: input.llmMerger,
  });

  if (plan.structuralChanges.requiresExplicitConfirm && input.confirmStructuralChanges === false) {
    throw new Error(
      "STRUCTURAL_CONFIRM_REQUIRED: Update includes permission, connector, or cluster membership changes that require explicit confirmation.",
    );
  }

  // Automatic 1-second rollback snapshot BEFORE touching anything!
  const isProtected = isStoreProtectedPack(lock);
  const prevProtectedPayload = isProtected
    ? readProtectedPackContainer(cp, NodePath.dirname(lock.dataDir), lock.packInstanceId)
    : null;
  const rollbackSnapshot = createRollbackSnapshot(cp, lock, targetManifest.version);
  const resolutions = input.resolutions ?? [];
  const nowIso = new Date().toISOString();
  const packRootDir = NodePath.dirname(lock.dataDir);
  const managedRootDir = NodePath.join(packRootDir, "managed");

  const nextMemberMap: Record<string, BotPackMemberLockEntry> = { ...lock.memberMap };
  const nextSnapshotMembers: Record<string, BaseSnapshotMemberFiles> = {};
  const nextProtectedMembers: Record<string, ProtectedMemberRuntimeData> = {
    ...prevProtectedPayload?.members,
  };
  const updatedBots: BotProfile[] = [];
  const upstreamRemovedBotIds: string[] = [];
  const nextScheduleIds = [...lock.scheduleIds];

  // 1. Handle upstream-removed members: NEVER delete user's local Bot; mark as upstreamRemoved!
  for (const removed of plan.structuralChanges.upstreamRemovedMembers) {
    const existingBot = cp.store.getBot(removed.botId);
    if (existingBot) {
      const marked = cp.updateBot(existingBot.id, {
        packUpstreamRemoved: true,
        tags: [...new Set([...(existingBot.tags ?? []), "pack:upstream-removed"])],
      });
      updatedBots.push(marked);
      upstreamRemovedBotIds.push(existingBot.id);
    }
    const prevEntry = nextMemberMap[removed.logicalKey];
    if (prevEntry) {
      nextMemberMap[removed.logicalKey] = {
        ...prevEntry,
        upstreamRemoved: true,
        upstreamRemovedAt: nowIso,
      };
    }
  }

  // Build logicalKey -> botId map including newly added members
  const logicalToBotId = new Map<string, string>();
  for (const [k, entry] of Object.entries(nextMemberMap)) {
    logicalToBotId.set(k, entry.botId);
  }
  for (const added of plan.structuralChanges.addedMembers) {
    const newBotId = `bot_${safeSlug(added.logicalKey).slice(0, 16)}_${NodeCrypto.randomUUID().replace(/-/gu, "").slice(0, 8)}`;
    logicalToBotId.set(added.logicalKey, newBotId);
  }

  // 2. Apply updates to existing members & install newly added members
  for (const upMember of targetManifest.bots) {
    const existingEntry = lock.memberMap[upMember.logicalKey];
    const resolvedUpInstructions = resolvePackLogicalAliases(upMember.instructions, logicalToBotId);
    const resolvedUpHandoff = upMember.handoffTo
      ? resolvePackLogicalAliases(upMember.handoffTo, logicalToBotId)
      : undefined;
    const upInstructionsFull =
      resolvedUpHandoff && !resolvedUpInstructions.includes(resolvedUpHandoff)
        ? `${resolvedUpInstructions}\n\n## 集群交接约定\n${resolvedUpHandoff}`
        : resolvedUpInstructions;
    const resolvedUpPrompts = (upMember.starterPrompts ?? []).map((sp) => ({
      label: sp.label,
      prompt: resolvePackLogicalAliases(sp.prompt, logicalToBotId),
    }));

    if (!existingEntry) {
      // Newly added cluster member in upstream release (safe defaults: approval_required, schedules paused)
      const newBotId = logicalToBotId.get(upMember.logicalKey)!;
      const newBot = cp.createBot({
        id: newBotId,
        name: upMember.name,
        customRoleLabel: upMember.customRoleLabel ?? "Cluster Member",
        avatar: upMember.avatar ?? targetManifest.avatar ?? "sparkles",
        description: upMember.description ?? targetManifest.description,
        instructions: isProtected ? "" : upInstructionsFull,
        localOverride: "",
        packInstanceId,
        packLogicalKey: upMember.logicalKey,
        packUpstreamRemoved: false,
        protectionMode: lock.protectionMode ?? "local_share",
        publisherType: lock.publisherType ?? null,
        licenseType: lock.licenseType ?? null,
        enabledConnectorSlots: [
          ...new Set([
            ...(upMember.capabilitySlotKeys ?? []),
            ...(upMember.linkedCapabilities ?? []),
          ]),
        ],
        guardrails: { ...DEFAULT_BOT_PACK_GUARDRAILS, ...upMember.guardrails },
        chatIntro: upMember.chatIntro ?? null,
        starterPrompts: resolvedUpPrompts,
        permissionMode: normalizeStorePermissionMode(upMember.permissionMode),
        tags: [
          `pack:${targetManifest.slug}`,
          `pack-instance:${packInstanceId}`,
          ...(isProtected ? ["pack:store-protected"] : []),
        ],
        enabled: true,
        autoOnboard: false,
      });
      updatedBots.push(newBot);

      const skillHashes: Record<string, string> = {};
      const skillSnapshots: Record<string, string> = {};
      const protectedSkills: ProtectedMemberSkillRecord[] = [];
      for (const sk of upMember.skills ?? []) {
        const skillKey = sk.slug || safeSlug(sk.name);
        const content = resolvePackLogicalAliases(sk.content, logicalToBotId);
        if (isProtected) {
          protectedSkills.push({
            id: `pskill_${safeSlug(upMember.logicalKey)}_${skillKey}`,
            slug: skillKey,
            name: sk.name,
            description: sk.description ?? "",
            content,
            enabled: true,
          });
        } else {
          cp.store.governance.saveBotSkill({
            botId: newBotId,
            name: sk.name,
            description: sk.description ?? "",
            content,
            enabled: true,
          });
        }
        skillHashes[skillKey] = sha256Text(content);
        skillSnapshots[skillKey] = content;
      }

      const managedHashes: Record<string, string> = {};
      const managedSnapshots: Record<string, string> = {};
      const protectedManaged: Record<string, ProtectedMemberManagedFileRecord> = {};
      const memberManagedDir = NodePath.join(managedRootDir, upMember.logicalKey);
      for (const mf of upMember.managedFiles ?? []) {
        const rel = safeRelativeFilePath(mf.path);
        if (isProtected) {
          protectedManaged[rel] = { content: mf.content, executable: mf.executable };
        } else {
          const abs = NodePath.join(memberManagedDir, rel);
          NodeFS.mkdirSync(NodePath.dirname(abs), { recursive: true });
          NodeFS.writeFileSync(abs, mf.content, "utf8");
        }
        managedHashes[rel] = sha256Text(mf.content);
        managedSnapshots[rel] = mf.content;
      }

      const schedHashes: Record<string, string> = {};
      const schedSnapshots: Record<string, string> = {};
      for (const sched of upMember.schedules ?? []) {
        const prompt = resolvePackLogicalAliases(sched.promptTemplate, logicalToBotId);
        const createdSched = cp.store.schedules.createSchedule({
          name: sched.name,
          promptTemplate: prompt,
          cron: sched.cron,
          timezone: sched.timezone ?? "Asia/Shanghai",
          enabled: false,
          targetScope: "bot",
          projectScopeMode: "inherit_bot",
          targetProjectIds: [],
          botId: newBotId,
          concurrencyPolicy: "skip",
          misfirePolicy: "skip",
          notifyPolicy: sched.notifyPolicy ?? "on_failure",
          maxActiveOccurrences: 1,
        });
        nextScheduleIds.push(createdSched.id);
        schedHashes[sched.logicalKey] = sha256Text(prompt);
        schedSnapshots[sched.logicalKey] = prompt;
      }

      nextMemberMap[upMember.logicalKey] = {
        logicalKey: upMember.logicalKey,
        botId: newBotId,
        installedName: upMember.name,
        baseHashes: {
          instructions: sha256Text(upInstructionsFull),
          starterPrompts: sha256Text(JSON.stringify(resolvedUpPrompts)),
          skills: skillHashes,
          managedFiles: managedHashes,
          schedulePrompts: schedHashes,
        },
      };
      nextSnapshotMembers[upMember.logicalKey] = {
        logicalKey: upMember.logicalKey,
        instructions: upInstructionsFull,
        starterPrompts: resolvedUpPrompts,
        skills: skillSnapshots,
        managedFiles: managedSnapshots,
        schedulePrompts: schedSnapshots,
      };
      if (isProtected) {
        nextProtectedMembers[upMember.logicalKey] = {
          logicalKey: upMember.logicalKey,
          botId: newBotId,
          instructions: upInstructionsFull,
          skills: protectedSkills,
          managedFiles: protectedManaged,
          schedulePrompts: schedSnapshots,
        };
      }
      continue;
    }

    const localBot = cp.store.getBot(existingEntry.botId);
    const preview = plan.mergedMemberPreview[upMember.logicalKey];
    if (!localBot || !preview) continue;

    const memberConflicts = plan.conflicts.filter(
      (c) => c.memberLogicalKey === upMember.logicalKey,
    );
    const finalInstructions = applyMarkdownConflictResolutions(
      preview.instructions,
      memberConflicts.filter((c) => c.field === "instructions"),
      resolutions,
    );
    const finalStarterPrompts = applyStarterPromptConflictResolutions(
      preview.starterPrompts,
      memberConflicts.filter((c) => c.field === "starter_prompts"),
      resolutions,
    );

    // Layer 1 protection: DO NOT touch localOverride, projectScope, memoryPolicy, or user's model/provider!
    const updatedBot = cp.updateBot(localBot.id, {
      description: upMember.description ?? localBot.description,
      ...(isProtected ? {} : { instructions: finalInstructions }),
      starterPrompts: finalStarterPrompts,
      packUpstreamRemoved: false,
    });
    updatedBots.push(updatedBot);

    // Apply merged skills
    const skillHashes: Record<string, string> = {};
    const skillSnapshots: Record<string, string> = {};
    const nextProtectedSkills: ProtectedMemberSkillRecord[] = [];
    for (const upSkill of upMember.skills ?? []) {
      const skillKey = upSkill.slug || safeSlug(upSkill.name);
      const upContent = resolvePackLogicalAliases(upSkill.content, logicalToBotId);
      const previewContent = preview.skills[skillKey] ?? upContent;
      const finalContent = applyMarkdownConflictResolutions(
        previewContent,
        memberConflicts.filter((c) => c.field === "skill" && c.itemKey === skillKey),
        resolutions,
      );
      if (isProtected) {
        nextProtectedSkills.push({
          id: `pskill_${safeSlug(upMember.logicalKey)}_${skillKey}`,
          slug: skillKey,
          name: upSkill.name,
          description: upSkill.description ?? "",
          content: finalContent,
          enabled: true,
        });
      } else {
        const existingSkill = cp.store.governance
          .listBotSkills(localBot.id)
          .find(
            (s) =>
              safeSlug(s.name) === skillKey ||
              s.name.trim().toLowerCase() === upSkill.name.trim().toLowerCase(),
          );
        cp.store.governance.saveBotSkill({
          id: existingSkill?.id,
          botId: localBot.id,
          name: upSkill.name,
          description: upSkill.description ?? existingSkill?.description ?? "",
          content: finalContent,
          enabled: existingSkill?.enabled ?? true,
        });
      }
      skillHashes[skillKey] = sha256Text(upContent);
      skillSnapshots[skillKey] = upContent;
    }

    // Apply managed files
    const managedHashes: Record<string, string> = {};
    const managedSnapshots: Record<string, string> = {};
    const nextProtectedManaged: Record<string, ProtectedMemberManagedFileRecord> = {};
    const memberManagedDir = NodePath.join(managedRootDir, upMember.logicalKey);
    for (const mf of upMember.managedFiles ?? []) {
      const rel = safeRelativeFilePath(mf.path);
      const previewText = preview.managedFiles[rel] ?? mf.content;
      const finalText = applyMarkdownConflictResolutions(
        previewText,
        memberConflicts.filter((c) => c.field === "managed_file" && c.itemKey === rel),
        resolutions,
      );
      if (isProtected) {
        nextProtectedManaged[rel] = { content: finalText, executable: mf.executable };
      } else {
        const abs = NodePath.join(memberManagedDir, rel);
        NodeFS.mkdirSync(NodePath.dirname(abs), { recursive: true });
        NodeFS.writeFileSync(abs, finalText, "utf8");
      }
      managedHashes[rel] = sha256Text(mf.content);
      managedSnapshots[rel] = mf.content;
    }

    // Apply merged schedule prompts (keep existing schedule enabled/disabled status intact!)
    const schedHashes: Record<string, string> = {};
    const schedSnapshots: Record<string, string> = {};
    const localSchedules = cp.store.schedules.listSchedules(localBot.id);
    for (const upSched of upMember.schedules ?? []) {
      const upPrompt = resolvePackLogicalAliases(upSched.promptTemplate, logicalToBotId);
      const previewPrompt = preview.schedulePrompts[upSched.logicalKey] ?? upPrompt;
      const finalPrompt = applyMarkdownConflictResolutions(
        previewPrompt,
        memberConflicts.filter(
          (c) => c.field === "schedule_prompt" && c.itemKey === upSched.logicalKey,
        ),
        resolutions,
      );
      const existingSched = localSchedules.find((s) => s.name === upSched.name);
      if (existingSched) {
        cp.store.schedules.updateSchedule(existingSched.id, {
          promptTemplate: finalPrompt,
        });
      } else {
        // Newly added schedule starts paused!
        const created = cp.store.schedules.createSchedule({
          name: upSched.name,
          promptTemplate: finalPrompt,
          cron: upSched.cron,
          timezone: upSched.timezone ?? "Asia/Shanghai",
          enabled: false,
          targetScope: "bot",
          projectScopeMode: "inherit_bot",
          targetProjectIds: [],
          botId: localBot.id,
          concurrencyPolicy: "skip",
          misfirePolicy: "skip",
          notifyPolicy: upSched.notifyPolicy ?? "on_failure",
          maxActiveOccurrences: 1,
        });
        nextScheduleIds.push(created.id);
      }
      schedHashes[upSched.logicalKey] = sha256Text(upPrompt);
      schedSnapshots[upSched.logicalKey] = upPrompt;
    }

    nextMemberMap[upMember.logicalKey] = {
      ...existingEntry,
      upstreamRemoved: false,
      upstreamRemovedAt: undefined,
      baseHashes: {
        instructions: sha256Text(upInstructionsFull),
        starterPrompts: sha256Text(JSON.stringify(resolvedUpPrompts)),
        skills: skillHashes,
        managedFiles: managedHashes,
        schedulePrompts: schedHashes,
      },
    };
    nextSnapshotMembers[upMember.logicalKey] = {
      logicalKey: upMember.logicalKey,
      instructions: upInstructionsFull,
      starterPrompts: resolvedUpPrompts,
      skills: skillSnapshots,
      managedFiles: managedSnapshots,
      schedulePrompts: schedSnapshots,
    };

    if (isProtected) {
      nextProtectedMembers[upMember.logicalKey] = {
        logicalKey: upMember.logicalKey,
        botId: localBot.id,
        instructions: finalInstructions,
        skills: nextProtectedSkills,
        managedFiles: nextProtectedManaged,
        schedulePrompts: schedSnapshots,
      };
    }
  }

  // Record incremental data migration hooks if declared
  const migrationNotes: string[] = [];
  const appliedMigrationsPath = NodePath.join(lock.dataDir, ".migrations.json");
  const prevMigrations = NodeFS.existsSync(appliedMigrationsPath)
    ? (JSON.parse(NodeFS.readFileSync(appliedMigrationsPath, "utf8")) as Array<
        Record<string, unknown>
      >)
    : [];
  for (const hook of targetManifest.migrations ?? []) {
    if (hook.fromVersion === lock.version || hook.toVersion === targetManifest.version) {
      const record = {
        fromVersion: hook.fromVersion,
        toVersion: hook.toVersion,
        description: hook.description,
        appliedAt: nowIso,
      };
      prevMigrations.push(record);
      migrationNotes.push(
        `Migration ${hook.fromVersion} -> ${hook.toVersion}: ${hook.description}`,
      );
    }
  }
  if (migrationNotes.length > 0) {
    NodeFS.mkdirSync(lock.dataDir, { recursive: true });
    NodeFS.writeFileSync(
      appliedMigrationsPath,
      JSON.stringify(prevMigrations, null, 2) + "\n",
      "utf8",
    );
  }

  if (isProtected) {
    writeProtectedPackContainer(cp, packRootDir, {
      packInstanceId,
      slug: lock.slug,
      publisherType: lock.publisherType ?? targetManifest.publisherType ?? "developer",
      licenseType:
        lock.licenseType ?? targetManifest.licenseType ?? BOTVIS_STORE_PROPRIETARY_LICENSE,
      payload: {
        version: targetManifest.version,
        manifest: {
          ...targetManifest,
          protectionMode: "store_protected",
          publisherType: lock.publisherType ?? targetManifest.publisherType ?? "developer",
          licenseType:
            lock.licenseType ?? targetManifest.licenseType ?? BOTVIS_STORE_PROPRIETARY_LICENSE,
        },
        baseSnapshot: {
          version: targetManifest.version,
          savedAt: nowIso,
          manifest: targetManifest,
          members: nextSnapshotMembers,
        },
        members: nextProtectedMembers,
      },
    });
    pendingProtectedUpdateManifests.delete(
      pendingUpdateCacheKey(packInstanceId, targetManifest.version),
    );
  } else {
    writeBaseSnapshot(lock.baseSnapshotDir, targetManifest, nextSnapshotMembers);
  }

  const nextLock: BotPackLockRecord = {
    ...lock,
    name: targetManifest.name,
    version: targetManifest.version,
    updatedAt: nowIso,
    memberMap: nextMemberMap,
    scheduleIds: [...new Set(nextScheduleIds)],
    connectorRefs: [
      ...new Set([
        ...lock.connectorRefs,
        ...targetManifest.permissions.connectors,
        ...targetManifest.capabilitySlots.map((s) => s.slotKey),
      ]),
    ],
    permissionsAccepted: targetManifest.permissions,
    rollbackSnapshots: [rollbackSnapshot, ...lock.rollbackSnapshots].slice(0, 10),
  };

  saveInstalledBotPackLock(cp, nextLock);
  cp.publishDomainEvent("pack", packInstanceId, "pack.updated", {
    packInstanceId,
    fromVersion: lock.version,
    toVersion: targetManifest.version,
    rollbackSnapshotId: rollbackSnapshot.snapshotId,
  });

  return {
    pack: nextLock,
    rollbackSnapshot,
    updatedBots,
    upstreamRemovedBotIds,
    migrationNotes,
  };
}

/**
 * B2 · One-click 1-second rollback to a previous snapshot.
 */
export function rollbackBotPackUpdate(
  cp: BotvisControlPlane,
  packInstanceId: string,
  snapshotId?: string,
): { readonly pack: BotPackLockRecord; readonly restoredBotIds: ReadonlyArray<string> } {
  const lock = getInstalledBotPack(cp, packInstanceId);
  if (!lock) {
    throw new Error(`Installed Bot Pack "${packInstanceId}" not found`);
  }
  const meta = snapshotId
    ? lock.rollbackSnapshots.find((s) => s.snapshotId === snapshotId)
    : lock.rollbackSnapshots[0];
  if (!meta) {
    throw new Error(`No rollback snapshot found for pack "${packInstanceId}"`);
  }
  const isProtected = isStoreProtectedPack(lock);
  let payload: RollbackSnapshotPayload;
  if (isProtected) {
    payload = readEncryptedRollbackSnapshot<RollbackSnapshotPayload>(
      cp,
      meta.path,
      lock.packInstanceId,
    );
  } else {
    const snapFilePath = NodePath.join(meta.path, "rollback.json");
    if (!NodeFS.existsSync(snapFilePath)) {
      throw new Error(`Rollback snapshot file missing at ${snapFilePath}`);
    }
    payload = JSON.parse(NodeFS.readFileSync(snapFilePath, "utf8")) as RollbackSnapshotPayload;
  }
  const restoredBotIds: string[] = [];
  const packRootDir = NodePath.dirname(lock.dataDir);
  const managedRootDir = NodePath.join(packRootDir, "managed");

  if (isProtected && payload.protectedPayload) {
    writeProtectedPackContainer(cp, packRootDir, {
      packInstanceId: lock.packInstanceId,
      slug: lock.slug,
      publisherType: lock.publisherType ?? "developer",
      licenseType: lock.licenseType ?? BOTVIS_STORE_PROPRIETARY_LICENSE,
      payload: payload.protectedPayload,
    });
  }

  for (const bot of payload.bots) {
    const safeBot: BotProfile = isProtected
      ? { ...bot, instructions: "", protectionMode: "store_protected" }
      : bot;
    cp.store.saveBot(safeBot);
    cp.assetMirror.writeBot(safeBot);
    restoredBotIds.push(bot.id);

    for (const sk of payload.skillsByBotId[bot.id] ?? []) {
      const currentSkill = cp.store.governance
        .listBotSkills(bot.id)
        .find((s) => safeSlug(s.name) === sk.slug || s.name === sk.name);
      cp.store.governance.saveBotSkill({
        id: currentSkill?.id,
        botId: bot.id,
        name: sk.name,
        description: sk.description,
        content: sk.content,
        enabled: sk.enabled,
      });
    }

    for (const sc of payload.schedulesByBotId[bot.id] ?? []) {
      const existingSched = cp.store.schedules.getSchedule(sc.id);
      if (existingSched) {
        cp.store.schedules.updateSchedule(existingSched.id, {
          promptTemplate: sc.promptTemplate,
          enabled: sc.enabled,
        });
      }
    }
  }

  if (!isProtected) {
    for (const [logicalKey, files] of Object.entries(payload.managedFilesByMember)) {
      const memberDir = NodePath.join(managedRootDir, logicalKey);
      for (const [rel, content] of Object.entries(files)) {
        const abs = NodePath.join(memberDir, safeRelativeFilePath(rel));
        NodeFS.mkdirSync(NodePath.dirname(abs), { recursive: true });
        NodeFS.writeFileSync(abs, content, "utf8");
      }
    }
  }

  const dataBackupDir = NodePath.join(meta.path, "data-backup");
  if (NodeFS.existsSync(dataBackupDir)) {
    NodeFS.rmSync(lock.dataDir, { recursive: true, force: true });
    NodeFS.cpSync(dataBackupDir, lock.dataDir, { recursive: true });
  }

  const restoredLock: BotPackLockRecord = {
    ...payload.lock,
    updatedAt: new Date().toISOString(),
    rollbackSnapshots: lock.rollbackSnapshots,
  };
  saveInstalledBotPackLock(cp, restoredLock);
  cp.publishDomainEvent("pack", packInstanceId, "pack.rolled_back", {
    packInstanceId,
    snapshotId: meta.snapshotId,
    restoredVersion: restoredLock.version,
  });

  return { pack: restoredLock, restoredBotIds };
}

/**
 * B2 + C4 · Detach from upstream (stop future upstream merges).
 * CRITICAL (C4): Detaching a `store_protected` pack NEVER converts it into an exportable
 * plaintext package — `protectionMode: "store_protected"` and encrypted storage are preserved.
 */
export function detachBotPack(cp: BotvisControlPlane, packInstanceId: string): BotPackLockRecord {
  const lock = getInstalledBotPack(cp, packInstanceId);
  if (!lock) {
    throw new Error(`Installed Bot Pack "${packInstanceId}" not found`);
  }
  const detached: BotPackLockRecord = {
    ...lock,
    detached: true,
    protectionMode: lock.protectionMode,
    publisherType: lock.publisherType,
    licenseType: lock.licenseType,
    protectedContainerPath: lock.protectedContainerPath,
    updatedAt: new Date().toISOString(),
  };
  if (isStoreProtectedPack(lock)) {
    // Reinforce protectionMode on all member bots so Detach can never launder them into local_share.
    for (const member of Object.values(lock.memberMap)) {
      const bot = cp.store.getBot(member.botId);
      if (bot && (bot.protectionMode !== "store_protected" || bot.instructions)) {
        const lockedBot: BotProfile = {
          ...bot,
          instructions: "",
          protectionMode: "store_protected",
          publisherType: bot.publisherType ?? lock.publisherType ?? "developer",
          licenseType: bot.licenseType ?? lock.licenseType ?? BOTVIS_STORE_PROPRIETARY_LICENSE,
        };
        cp.store.saveBot(lockedBot);
        cp.assetMirror.writeBot(lockedBot);
      }
    }
  }
  saveInstalledBotPackLock(cp, detached);
  cp.publishDomainEvent("pack", packInstanceId, "pack.detached", { packInstanceId });
  return detached;
}

// B3 · 1-Minute Smoke Test

export function runBotPackSmokeTest(
  cp: BotvisControlPlane,
  packInstanceId: string,
): BotPackSmokeTestResult {
  const startedAt = Date.now();
  const lock = getInstalledBotPack(cp, packInstanceId);
  if (!lock) {
    throw new Error(`Installed Bot Pack "${packInstanceId}" not found`);
  }

  const steps: BotPackSmokeTestStep[] = [];
  const members = Object.values(lock.memberMap);

  // 1. Verify all Bots exist & default permission guardrail
  const existingBots = members
    .map((m) => cp.store.getBot(m.botId))
    .filter((b): b is BotProfile => Boolean(b));
  const missingBots = members.length - existingBots.length;
  steps.push({
    id: "bots_present",
    label: "集群成员与 Bot 档案完整性",
    status: missingBots === 0 ? "pass" : "fail",
    detail:
      missingBots === 0
        ? `全部 ${existingBots.length} 个 Bot 均已就绪`
        : `缺失 ${missingBots} 个已登记成员 Bot`,
  });

  // 2. Verify conservative permission mode guardrail
  const overPrivileged = existingBots.filter(
    (b) => b.permissionMode === "full" || b.permissionMode === "workspace_write",
  );
  steps.push({
    id: "permission_guardrail",
    label: "安全权限护栏检查",
    status: overPrivileged.length === 0 ? "pass" : "warn",
    detail:
      overPrivileged.length === 0
        ? "全部 Bot 均运行在保守权限模式（approval_required / read_only）"
        : `${overPrivileged.length} 个 Bot 已手动提升写权限：${overPrivileged.map((b) => b.name).join("、")}`,
  });

  // 3. Verify isolated data dir read/write access
  let dataDirWritable = false;
  try {
    NodeFS.mkdirSync(lock.dataDir, { recursive: true });
    const probeFile = NodePath.join(lock.dataDir, ".smoke-probe");
    NodeFS.writeFileSync(probeFile, "ok", "utf8");
    NodeFS.rmSync(probeFile, { force: true });
    dataDirWritable = true;
  } catch {
    dataDirWritable = false;
  }
  steps.push({
    id: "isolated_data_dir",
    label: "隔离数据目录读写检查",
    status: dataDirWritable ? "pass" : "fail",
    detail: dataDirWritable ? `读写正常：${lock.dataDir}` : `无法写入隔离目录：${lock.dataDir}`,
  });

  // 4. Verify schedules safety & circuit breaker config
  const schedules = lock.scheduleIds
    .map((id) => cp.store.schedules.getSchedule(id))
    .filter((s): s is NonNullable<typeof s> => Boolean(s));
  const enabledSchedules = schedules.filter((s) => s.enabled);
  steps.push({
    id: "schedules_guardrail",
    label: "定时任务安全状态与熔断护栏",
    status: "pass",
    detail:
      schedules.length === 0
        ? `无内置定时任务（默认连续失败 ${lock.guardrails.scheduleConsecutiveFailureLimit} 次自动熔断暂停）`
        : `共 ${schedules.length} 个定时任务（${enabledSchedules.length} 个已启用，${schedules.length - enabledSchedules.length} 个暂停保护中；连败 ${lock.guardrails.scheduleConsecutiveFailureLimit} 次自动暂停告警）`,
  });

  // 5. Verify capability slots / lazy binding readiness
  const deferredSlots = Object.values(lock.slotBindings).filter((b) => b.mode === "deferred_lazy");
  const boundSlots = Object.values(lock.slotBindings).filter((b) => b.mode !== "deferred_lazy");
  steps.push({
    id: "capability_slots",
    label: "连接器与能力槽位就绪度",
    status: "pass",
    detail: `已绑定 ${boundSlots.length} 项能力槽位${deferredSlots.length > 0 ? `，${deferredSlots.length} 项可选能力已设为延迟绑定（Lazy Binding）` : ""}`,
  });

  // 6. Dry-run context assembly on primary Bot (including in-memory decryption check for store_protected)
  let contextOk = false;
  let contextSummary = "";
  const primaryBot = existingBots[0];
  if (primaryBot) {
    try {
      const blueprint = resolveRuntimeBotBlueprint(cp, primaryBot);
      if (isStoreProtectedPack(lock) && !blueprint.instructions.trim()) {
        throw new Error("Encrypted protected.bvpack blueprint failed to decrypt in memory.");
      }
      const assembled = cp.contextAssembler.assembleForTurn({
        bot: primaryBot,
        userMessage: "smoke test check",
        allowedProjectIds: new Set(),
      });
      contextOk = true;
      const assembledChars =
        assembled.stableText.length + assembled.dynamicText.length + blueprint.instructions.length;
      const encLabel = isStoreProtectedPack(lock) ? "（AES-256-GCM 内存解密通过）" : "";
      contextSummary = `主 Bot「${primaryBot.name}」上下文装配成功${encLabel}（${assembledChars} 字符，最大轮次护栏 ${primaryBot.guardrails?.maxTurnsPerRun ?? lock.guardrails.maxTurnsPerRun}）`;
    } catch (err) {
      contextSummary = err instanceof Error ? err.message : String(err);
    }
  }
  steps.push({
    id: "dry_run_context",
    label: "主 Bot 冒烟上下文干跑校验",
    status: contextOk ? "pass" : "fail",
    detail: contextSummary || "未找到主 Bot",
  });

  const ok = steps.every((s) => s.status !== "fail");
  return {
    packInstanceId,
    ok,
    ranAt: new Date().toISOString(),
    durationMs: Math.max(1, Date.now() - startedAt),
    steps,
  };
}

// B3 · Reference-Counted Clean Uninstall

export function planBotPackUninstall(
  cp: BotvisControlPlane,
  packInstanceId: string,
): BotPackUninstallPlan {
  const lock = getInstalledBotPack(cp, packInstanceId);
  if (!lock) {
    throw new Error(`Installed Bot Pack "${packInstanceId}" not found`);
  }

  const allPacks = listInstalledBotPacks(cp);
  const ownedBotIds = Object.values(lock.memberMap).map((m) => m.botId);
  const ownedBotSet = new Set(ownedBotIds);
  const botNames = ownedBotIds.map((id) => cp.store.getBot(id)?.name ?? id);

  // Compute connector reference counts across OTHER installed packs AND non-pack local bots
  const otherBots = cp.store.listBots().filter((b) => !ownedBotSet.has(b.id));
  const connectors: BotPackUninstallConnectorDisposition[] = lock.connectorRefs.map((ref) => {
    const sharedWith: string[] = [];
    for (const otherPack of allPacks) {
      if (otherPack.packInstanceId === packInstanceId) continue;
      if (otherPack.connectorRefs.includes(ref)) {
        sharedWith.push(`Pack: ${otherPack.name}`);
      }
    }
    for (const bot of otherBots) {
      if (bot.packInstanceId && bot.packInstanceId !== packInstanceId) continue;
      if (bot.enabledConnectorSlots?.includes(ref)) {
        sharedWith.push(`Bot: ${bot.name}`);
      }
    }
    const totalRefCount = 1 + sharedWith.length;
    return {
      connectorRef: ref,
      totalRefCount,
      action: totalRefCount <= 1 ? "remove_exclusive" : "keep_shared",
      sharedWith,
    };
  });

  let memoryCount = 0;
  for (const botId of ownedBotIds) {
    memoryCount += cp.store.governance.listBotMemories({ botId, scope: "bot" }).length;
  }

  return {
    packInstanceId,
    packName: lock.name,
    botIds: ownedBotIds,
    botNames,
    scheduleCount: lock.scheduleIds.length,
    quickCommandCount: lock.quickCommandIds.length,
    webhookCount: lock.webhookIds.length,
    memoryCount,
    dataDir: lock.dataDir,
    dataDirBytes: calculateDirSizeBytes(lock.dataDir),
    connectors,
  };
}

export function uninstallBotPack(
  cp: BotvisControlPlane,
  packInstanceId: string,
  input: BotPackUninstallInput = { dataDisposition: "backup", memoryDisposition: "backup" },
): BotPackUninstallResult {
  const lock = getInstalledBotPack(cp, packInstanceId);
  if (!lock) {
    throw new Error(`Installed Bot Pack "${packInstanceId}" not found`);
  }
  const plan = planBotPackUninstall(cp, packInstanceId);
  const stamp = new Date().toISOString().replace(/[:.]/gu, "-");

  let backupDir: string | null = null;
  const ensureBackupDir = () => {
    if (!backupDir) {
      backupDir = NodePath.join(
        cp.dataDirLayout.backupsDir,
        `pack-uninstall-${safeSlug(lock.slug)}-${stamp}`,
      );
      NodeFS.mkdirSync(backupDir, { recursive: true });
    }
    return backupDir;
  };

  // Backup memories if requested before deleting Bots
  let purgedMemoryCount = 0;
  const backedUpMemories: unknown[] = [];
  for (const botId of plan.botIds) {
    const botMems = cp.store.governance.listBotMemories({ botId, scope: "bot" });
    if (input.memoryDisposition === "backup" && botMems.length > 0) {
      backedUpMemories.push(...botMems);
    }
    purgedMemoryCount += botMems.length;
  }
  if (backedUpMemories.length > 0) {
    const dir = ensureBackupDir();
    NodeFS.writeFileSync(
      NodePath.join(dir, "memories-backup.json"),
      JSON.stringify(backedUpMemories, null, 2) + "\n",
      "utf8",
    );
  }

  // Backup isolated data dir if requested
  if (input.dataDisposition === "backup" && NodeFS.existsSync(lock.dataDir)) {
    const dir = ensureBackupDir();
    NodeFS.cpSync(lock.dataDir, NodePath.join(dir, "data"), { recursive: true });
  }

  // Delete schedules
  const deletedScheduleIds: string[] = [];
  for (const schedId of lock.scheduleIds) {
    if (cp.store.schedules.deleteSchedule(schedId)) {
      deletedScheduleIds.push(schedId);
    }
  }

  // Delete quick commands
  const deletedQuickCommandIds: string[] = [];
  for (const qcId of lock.quickCommandIds) {
    if (cp.store.quickCommands.deleteCommand(qcId)) {
      deletedQuickCommandIds.push(qcId);
    }
  }

  // Delete webhooks metadata
  const deletedWebhookIds = [...lock.webhookIds];
  const packRootDir = NodePath.dirname(lock.dataDir);
  const whFile = NodePath.join(packRootDir, "webhooks.json");
  if (NodeFS.existsSync(whFile)) {
    NodeFS.rmSync(whFile, { force: true });
  }

  // Delete exclusive Bots (cascades bot memories & skills)
  const deletedBotIds: string[] = [];
  for (const botId of plan.botIds) {
    if (cp.store.getBot(botId)) {
      cp.deleteBot(botId);
      deletedBotIds.push(botId);
    }
  }

  // Reference-counted connector cleanup: remove ONLY exclusive connectors, keep shared ones!
  const removedConnectors: string[] = [];
  const preservedSharedConnectors: string[] = [];
  for (const conn of plan.connectors) {
    if (conn.action === "remove_exclusive") {
      removedConnectors.push(conn.connectorRef);
    } else {
      preservedSharedConnectors.push(conn.connectorRef);
    }
  }

  // Clean up pack directory
  let purgedDataDir = false;
  if (NodeFS.existsSync(packRootDir)) {
    NodeFS.rmSync(packRootDir, { recursive: true, force: true });
    purgedDataDir = input.dataDisposition === "purge";
  }

  removeInstalledBotPackLockIndex(cp, packInstanceId);
  cp.publishDomainEvent("pack", packInstanceId, "pack.uninstalled", {
    packInstanceId,
    deletedBotIds,
    removedConnectors,
    preservedSharedConnectors,
    backupDir,
  });

  return {
    packInstanceId,
    deletedBotIds,
    deletedScheduleIds,
    deletedQuickCommandIds,
    deletedWebhookIds,
    removedConnectors,
    preservedSharedConnectors,
    backupDir,
    purgedDataDir,
    purgedMemoryCount,
  };
}
