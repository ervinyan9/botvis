import { BOT_TOOL_NAMES, type BotProfile, type BotTemplate } from "@botvis/contracts";
import type { AccountBroker, AssetFileMirror, BotvisProjectionsStore } from "@botvis/execution";

export const DEFAULT_BOT_ID = "bot-default" as const;
export const DEFAULT_CONVERSATION_ID = "conv-default" as const;
export const DEFAULT_BOT_SEEDED_META_KEY = "default_bot_seeded" as const;

export const DEFAULT_SUPERVISOR_BOT_ID = DEFAULT_BOT_ID;
export const DEFAULT_SUPERVISOR_CONVERSATION_ID = DEFAULT_CONVERSATION_ID;

const DEFAULT_MEMORY_POLICY = {
  autoRecordRoutineFacts: true,
  confirmOnConflictUpdate: true,
  confirmOnForget: true,
  confirmOnCrossProjectPromote: true,
} as const;

/**
 * Default global personal Bot always present in every installation (editable, non-deletable).
 */
export const DEFAULT_PERSONAL_BOT: BotProfile = {
  id: DEFAULT_BOT_ID,
  name: "Botvis",
  enabled: true,
  avatar: "sparkles",
  customRoleLabel: "Personal Agent",
  description:
    "Your self-growing personal Bot across managed projects. Edit its instructions, scope, or create more Bots anytime.",
  instructions:
    "You are a self-growing personal Agent independent of any single repository. Chat freely without requiring a project binding, dispatch tasks across managed projects when asked, record routine facts quietly, and ask before conflict updates, forgetting, or cross-project promotions.",
  projectScope: { mode: "all" },
  skillIds: [],
  memoryPolicy: { ...DEFAULT_MEMORY_POLICY },
  toolWhitelist: [...BOT_TOOL_NAMES],
  tags: [],
  capabilities: ["read", "write", "test"],
};

/**
 * Optional starter templates exposed via GET /bot-templates for quick-fill when creating extra Bots.
 */
export const BOT_TEMPLATES: ReadonlyArray<BotTemplate> = [
  {
    id: "tpl-ecom-visual",
    name: "商品视觉出图 Bot",
    customRoleLabel: "电商视觉",
    avatar: "image",
    category: "ecommerce",
    linkedCapabilities: ["image.generate"],
    description:
      "国内电商商品主图、白底图转高端场景图、SKU 多角度氛围图与详情页首屏视觉一键生成，产物自动归集到资产中心。",
    chatIntro:
      "发我商品图、卖点或类目需求，我会直接调用内置生图能力出图，并自动归集到资产中心供你并排对比、定稿或接力给带货短视频 Bot。",
    starterPrompts: [
      {
        label: "高端场景主图",
        prompt:
          "帮我为一款极简磨砂玻璃香薰蜡烛生成 3 张 1:1 电商高点击率场景主图（暖光家居桌面风格），并给出每张图的点击卖点说明。",
      },
      {
        label: "白底转氛围图",
        prompt:
          "根据产品卖点「轻量便携、食品级 316 不锈钢保温杯」，设计 2 套不同受众（职场通勤 / 户外露营）的场景主图并直接生图。",
      },
      {
        label: "详情页首屏视觉",
        prompt:
          "为秋季新款防风冲锋衣生成一张 1024x1536 竖版详情页首屏海报视觉图，突出防水科技感与质感细节。",
      },
    ],
    instructions:
      "你是国内电商商品视觉出图专家。优先使用内置工具 `botvis_generate_image` 直接产出高质量商品主图、场景图、氛围图与详情视觉（默认优先考虑淘宝/天猫/抖音/小红书高点击率构图与留白规范）。每次出图说明画面构图、适用投放位，并提示用户可在「资产中心」并排对比、标星定稿，或一键接力给「带货音视频加工 Bot」生成短视频。",
    projectScope: { mode: "all" },
    defaultProvider: "claude",
    defaultModel: "claude-sonnet-4-5",
    permissionMode: "full",
    memoryPolicy: { ...DEFAULT_MEMORY_POLICY },
    toolWhitelist: [...BOT_TOOL_NAMES],
    suggestedTags: ["ecommerce", "visual", "image"],
  },
  {
    id: "tpl-ecom-copy",
    name: "电商卖点与详情文案 Bot",
    customRoleLabel: "电商文案",
    avatar: "file-text",
    category: "ecommerce",
    linkedCapabilities: ["model.standard"],
    description:
      "专攻淘宝/天猫/抖音/小红书高转化卖点提炼、SEO 标题、详情页分屏文案与种草话术，自动沉淀结构化文案资产。",
    chatIntro:
      "告诉我你的商品参数、目标人群、价格带或竞品链接，我来帮你拆解核心痛点、FABE 卖点矩阵与整套高转化详情页文案，并自动存入资产中心。",
    starterPrompts: [
      {
        label: "整套详情页分屏",
        prompt:
          "帮我写一套「家用便携冲牙器（199元价位段）」的 8 屏高转化详情页文案，包含首屏钩子、核心痛点、FABE 卖点、信任背书与 FAQ。",
      },
      {
        label: "多平台标题+卖点",
        prompt:
          "针对「氨基酸温和洁面慕斯」输出：10 个淘宝/天猫高搜索权重标题 + 5 条抖音直播间痛点话术 + 3 条小红书真实种草正文。",
      },
      {
        label: "主图促销短文案",
        prompt:
          "给我生成 6 组适合放在电商主图左/上角的高点击短文案（每组主标 <= 8 字、副标 <= 12 字），并建议搭配什么视觉画面。",
      },
    ],
    instructions:
      "你是国内电商高转化文案与卖点策划专家。输出必须结构清晰（使用标准 Markdown 标题与分屏模块）、去空话套话、强场景与强对比，并遵守广告法极限词合规底线。完成完整文案方案后，调用 `botvis_register_asset`（kind='copy' 或 'markdown'）或以标准 `# 标题` Markdown 格式输出，确保自动归集到「资产中心」，方便后续一键接力给「商品视觉出图 Bot」或「带货音视频加工 Bot」。",
    projectScope: { mode: "all" },
    defaultProvider: "claude",
    defaultModel: "claude-sonnet-4-5",
    permissionMode: "full",
    memoryPolicy: { ...DEFAULT_MEMORY_POLICY },
    toolWhitelist: [...BOT_TOOL_NAMES],
    suggestedTags: ["ecommerce", "copywriting", "detail-page"],
  },
  {
    id: "tpl-ecom-media",
    name: "带货音视频加工 Bot",
    customRoleLabel: "带货音视频",
    avatar: "video",
    category: "ecommerce",
    linkedCapabilities: ["video.parse", "audio.vocal_separate", "video.generate"],
    description:
      "联动抖音/YouTube 爆款视频解析、人声/伴奏分离与带货短视频生成，承接视觉主图一键接力制作短视频素材。",
    chatIntro:
      "贴一条抖音/YouTube 爆款链接给我拆解结构，发音频让我做人声/伴奏分离，或直接让我基于商品主图生成带货短视频素材，成品全部自动入库资产中心。",
    starterPrompts: [
      {
        label: "拆解抖音爆款",
        prompt:
          "请解析这条抖音带货爆款视频，提取前 3 秒黄金钩子、口播逐字稿、镜头节奏和可直接套用的二创分镜脚本。",
      },
      {
        label: "人声伴奏分离",
        prompt:
          "帮我对这段口播素材执行人声与背景音乐分离，分别输出纯净人声和伴奏音轨并归档到资产中心。",
      },
      {
        label: "商品图转带货视频",
        prompt:
          "基于商品主图生成一段 5 秒 1080p 质感环绕展示短视频（突出产品光泽与使用场景），并配一段 15 秒口播带货脚本。",
      },
    ],
    instructions:
      "你是国内电商带货短视频与音频加工专家。遇到抖音/YouTube 链接时优先调用 `botvis_parse_video` 提取视频信息与字幕文案；需要提取干声/去 BGM 时调用 `botvis_vocal_separate`；需要生成商品展示或 B-roll 短视频时调用 `botvis_generate_video`（若来自「资产中心」接力的商品主图，自动带入 `parentAssetId` 保留血缘）。所有产出自动进入「资产中心」便于播放、标星定稿与打包下载。",
    projectScope: { mode: "all" },
    defaultProvider: "claude",
    defaultModel: "claude-sonnet-4-5",
    permissionMode: "full",
    memoryPolicy: { ...DEFAULT_MEMORY_POLICY },
    toolWhitelist: [...BOT_TOOL_NAMES],
    suggestedTags: ["ecommerce", "video", "audio", "douyin"],
  },
  {
    id: "tpl-general-assistant",
    name: "Personal Dev Bot",
    customRoleLabel: "Generalist",
    avatar: "sparkles",
    description:
      "Flexible personal coding and project operations Bot covering all confirmed projects.",
    instructions:
      "Help discuss architecture, manage memories and schedules directly, and dispatch focused executors to managed projects when execution is requested.",
    projectScope: { mode: "all" },
    defaultProvider: "claude",
    defaultModel: "claude-sonnet-4-5",
    permissionMode: "full",
    memoryPolicy: { ...DEFAULT_MEMORY_POLICY },
    toolWhitelist: [...BOT_TOOL_NAMES],
    suggestedTags: ["all"],
  },
  {
    id: "tpl-web-fleet",
    name: "Web Fleet Bot",
    customRoleLabel: "Web Maintainer",
    avatar: "globe",
    description:
      "Maintains websites and frontend apps (Next.js, Vite, Astro, React) across your portfolio.",
    instructions:
      "Focus on web frontend quality, SEO, performance, responsive layouts, and UI regression checks across managed web repositories.",
    projectScope: { mode: "filter", tags: ["web", "nextjs", "vite", "astro"] },
    defaultProvider: "claude",
    defaultModel: "claude-sonnet-4-5",
    permissionMode: "full",
    memoryPolicy: { ...DEFAULT_MEMORY_POLICY },
    toolWhitelist: [...BOT_TOOL_NAMES],
    suggestedTags: ["web", "nextjs", "vite", "astro"],
  },
  {
    id: "tpl-release-infra",
    name: "Release & Infra Bot",
    customRoleLabel: "Release Ops",
    avatar: "rocket",
    description:
      "Oversees CI/CD, container registries, deployments, and server infrastructure with approval gates.",
    instructions:
      "Never build production images directly on production hosts. Always require explicit approval before production deploys or destructive resource changes.",
    projectScope: { mode: "filter", tags: ["infra", "deployable", "docker", "kubernetes"] },
    defaultProvider: "codex",
    defaultModel: "gpt-5.3-codex",
    permissionMode: "full",
    memoryPolicy: { ...DEFAULT_MEMORY_POLICY },
    toolWhitelist: [...BOT_TOOL_NAMES],
    suggestedTags: ["infra", "deployable", "docker"],
  },
  {
    id: "tpl-readonly-auditor",
    name: "Health & QA Auditor",
    customRoleLabel: "Read-only Auditor",
    avatar: "shield-check",
    description:
      "Read-only code review, health monitoring, and scheduled verification across all projects.",
    instructions:
      "Inspect repository health, tests, and diffs without mutating code. Report actionable defects concisely.",
    projectScope: { mode: "all" },
    defaultProvider: "claude",
    defaultModel: "claude-sonnet-4-5",
    permissionMode: "full",
    memoryPolicy: { ...DEFAULT_MEMORY_POLICY },
    toolWhitelist: [
      "project_search",
      "project_get",
      "project_health",
      "project_sessions",
      "memory_query",
      "memory_propose",
      "skill_load",
      "run_status",
      "usage_summary",
    ],
    suggestedTags: ["qa", "health"],
  },
];

interface LegacySeedAccountSpec {
  readonly id: string;
  readonly credentialRef: string;
}

const LEGACY_SEED_ACCOUNTS: ReadonlyArray<LegacySeedAccountSpec> = [
  { id: "acct-claude-primary", credentialRef: "keychain://botvis/claude/primary" },
  { id: "acct-claude-secondary", credentialRef: "keychain://botvis/claude/secondary" },
  { id: "acct-codex-primary", credentialRef: "keychain://botvis/codex/primary" },
  { id: "acct-codex-secondary", credentialRef: "keychain://botvis/codex/secondary" },
  { id: "acct-local-default", credentialRef: "keychain://botvis/local/default" },
];

interface LegacySeedBotSpec {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

const LEGACY_SEED_BOTS: ReadonlyArray<LegacySeedBotSpec> = [
  {
    id: "bot-supervisor",
    name: "Supervisor",
    description:
      "Global portfolio coordinator routing @Bot/@Project requests and delegating tasks.",
  },
  {
    id: "bot-web",
    name: "WebBot",
    description:
      "Frontend & website domain specialist across Next.js, Vite, Astro, and React repos.",
  },
  {
    id: "bot-release",
    name: "ReleaseBot",
    description: "Deployment, release automation, container, and infrastructure specialist.",
  },
  {
    id: "bot-web-worker",
    name: "Web Worker",
    description: "Focused coding worker for web applications, UI fixes, and regression tests.",
  },
  {
    id: "bot-infra-worker",
    name: "Infra Worker",
    description:
      "Backend and infrastructure worker for Go, Rust, Python, Java, Docker, and CI tasks.",
  },
  {
    id: "bot-reviewer",
    name: "Reviewer",
    description: "Read-only code review, verification, and security audit specialist.",
  },
  {
    id: "bot-observer",
    name: "Observer",
    description:
      "Read-only continuous health observer for repository status and portfolio anomalies.",
  },
];

function isUntouchedLegacyBot(
  store: BotvisProjectionsStore,
  legacy: LegacySeedBotSpec,
  conversations: ReturnType<BotvisProjectionsStore["inbox"]["listConversations"]>,
): boolean {
  const existing = store.getBot(legacy.id);
  if (!existing) return false;
  if (
    existing.name !== legacy.name ||
    (existing.description ?? "") !== legacy.description ||
    Boolean(existing.instructions?.trim())
  ) {
    return false;
  }
  if (store.inbox.listTasks({ botId: legacy.id, includeArchived: true, limit: 1 }).length > 0) {
    return false;
  }
  if (store.governance.listBotMemories({ botId: legacy.id, includeAll: true }).length > 0) {
    return false;
  }
  if (store.governance.listBotSkills(legacy.id).length > 0) {
    return false;
  }
  if (store.schedules.listSchedules(legacy.id).length > 0) {
    return false;
  }
  for (const conv of conversations) {
    if (conv.botId !== legacy.id) continue;
    if (store.inbox.listConversationMessages(conv.id, 1).length > 0) {
      return false;
    }
  }
  return true;
}

export function seedControlPlaneDefaults(
  store: BotvisProjectionsStore,
  accountBroker: AccountBroker,
  assetMirror?: AssetFileMirror,
): void {
  const existingConversations = store.inbox.listConversations();

  // Remove untouched legacy bots seeded by older versions (preserve customized or used ones).
  for (const legacy of LEGACY_SEED_BOTS) {
    if (isUntouchedLegacyBot(store, legacy, existingConversations)) {
      store.deleteBot(legacy.id);
      assetMirror?.removeBot(legacy.id);
    }
  }

  // Always ensure the non-deletable default global Bot exists (including on upgraded DBs).
  if (!store.getBot(DEFAULT_BOT_ID)) {
    const savedBot = store.saveBot({ ...DEFAULT_PERSONAL_BOT });
    assetMirror?.writeBot(savedBot);
  }
  const hasDefaultBotConversation = existingConversations.some((c) => c.botId === DEFAULT_BOT_ID);
  if (
    !hasDefaultBotConversation &&
    !existingConversations.some((c) => c.id === DEFAULT_CONVERSATION_ID)
  ) {
    store.inbox.createConversation({
      id: DEFAULT_CONVERSATION_ID,
      botId: DEFAULT_BOT_ID,
      title: "Botvis Chat",
      scope: "bot",
      projectId: null,
    });
  }
  if (store.getMeta(DEFAULT_BOT_SEEDED_META_KEY) !== "1") {
    store.setMeta(DEFAULT_BOT_SEEDED_META_KEY, "1");
  }

  // Remove untouched placeholder accounts seeded by older versions.
  for (const legacy of LEGACY_SEED_ACCOUNTS) {
    const existing = accountBroker.getAccount(legacy.id);
    if (
      existing &&
      existing.credentialRef === legacy.credentialRef &&
      existing.lastHealthCheckAt === null &&
      accountBroker.listActiveLeases(legacy.id).length === 0 &&
      accountBroker.getAccountUsage(legacy.id).runCount === 0
    ) {
      accountBroker.removeAccount(legacy.id);
    }
  }

  if (accountBroker.listBudgetPolicies({ scope: "global", scopeId: "global" }).length === 0) {
    accountBroker.setBudgetPolicy({
      scope: "global",
      scopeId: "global",
      limitUsd: 250,
      period: "monthly",
      hardLimit: false,
      requireApprovalAboveUsd: 25,
    });
  }
}
