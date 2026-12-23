import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  ArrowUpCircleIcon,
  BoxesIcon,
  CheckCircle2Icon,
  CloudIcon,
  CloudUploadIcon,
  CpuIcon,
  DownloadIcon,
  ExternalLinkIcon,
  EyeIcon,
  FolderUpIcon,
  LockIcon,
  PlayCircleIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
  Settings2Icon,
  ShieldCheckIcon,
  ShoppingBagIcon,
  StoreIcon,
  TerminalIcon,
  Trash2Icon,
  UnlinkIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import type {
  BotPackCapabilitySlotBinding,
  BotPackLockRecord,
  BotPackPreflightReport,
  BotPackSmokeTestResult,
  BotPackUninstallPlan,
  BotPackUpdatePlan,
  BotTemplate,
  BotTemplateDependencyCheckResult,
  BotTemplateDependencyInstallResult,
  BotvisAccountState,
  BotvisCapabilityConfigMap,
  CloudBotStoreListing,
  LocalBotStoreLink,
} from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";

import { parseBotStoreInstallDeepLink } from "../botStoreDeepLink.ts";
import { BotvisBotAvatar } from "../components/BotvisBotAvatar.tsx";
import { BotvisShell } from "../components/BotvisShell.tsx";
import {
  bumpBotvisEventVersion,
  selectBotvisBot,
  setBotvisDraftConversation,
  setBotvisSettingsOpen,
  setBotvisWorkspaceMode,
  useBotvisApi,
  useBotvisRefreshEffect,
  useBotvisStore,
} from "../context/BotvisContext.tsx";
import { useBotvisLocale, useBotvisText } from "../i18n.ts";
import {
  BotPackExportPublishModal,
  BotPackSmokeTestModal,
  BotPackUninstallModal,
  BotPackUpdateMergeModal,
} from "./BotPackModals.tsx";
import {
  type BotStoreDeployOptions,
  buildBotPackInstallPayload,
  buildDefaultSlotBindings,
  buildSlotBindingOptions,
  canConfirmBotPackInstall,
  findMatchingInstalledPack,
  resolveBotStoreCardAction,
  resolveSelectedSlotOptionValue,
} from "./botStoreInstall.logic.ts";
import {
  type StorePublisherFilter,
  buildStorePublishSuccessNotice,
  matchesPublisherFilter,
  partitionExportableBots,
  resolveListingReviewDisplay,
  resolveStorePublishCapability,
  resolveTemplateProtectionMode,
  resolveTemplatePublisherType,
} from "./botStoreRoles.logic.ts";

type StoreCategoryFilter =
  | "all"
  | "community"
  | "clusters"
  | "ecommerce"
  | "engineering"
  | "general";

function cloudListingToBotTemplate(listing: CloudBotStoreListing): BotTemplate {
  const payload = listing.templatePayload ?? {};
  return {
    id: `cloud:${listing.slug}`,
    kind: listing.kind === "cluster" ? "cluster" : "bot",
    name: listing.name,
    customRoleLabel: listing.customRoleLabel || "Cloud Bot",
    avatar: listing.avatar || "sparkles",
    description: listing.description,
    overview: listing.overview || listing.description,
    highlights: Array.isArray(payload.highlights)
      ? payload.highlights.filter((item): item is string => typeof item === "string")
      : [],
    instructions:
      typeof payload.instructions === "string" ? payload.instructions : listing.description,
    chatIntro: typeof payload.chatIntro === "string" ? payload.chatIntro : undefined,
    category:
      listing.category === "ecommerce" ||
      listing.category === "engineering" ||
      listing.category === "media"
        ? listing.category
        : "general",
    linkedCapabilities: Array.isArray(payload.linkedCapabilities)
      ? (payload.linkedCapabilities as BotTemplate["linkedCapabilities"])
      : undefined,
    projectScope: { mode: "all" },
    defaultProvider:
      typeof payload.defaultProvider === "string" ? payload.defaultProvider : "codex",
    defaultModel: typeof payload.defaultModel === "string" ? payload.defaultModel : "",
    permissionMode: "approval_required",
    memoryPolicy: {
      autoRecordRoutineFacts: true,
      confirmOnConflictUpdate: true,
      confirmOnForget: true,
      confirmOnCrossProjectPromote: true,
    },
    toolWhitelist: Array.isArray(payload.toolWhitelist)
      ? payload.toolWhitelist.filter((item): item is string => typeof item === "string")
      : [],
    suggestedTags: Array.isArray(payload.suggestedTags)
      ? payload.suggestedTags.filter((item): item is string => typeof item === "string")
      : [],
    source: "cloud",
    storeListingId: listing.id,
    storeSlug: listing.slug,
    version: listing.latestVersion,
    authorName: listing.authorName,
    isOwner: listing.isOwner,
    installCount: listing.installCount,
    updatedAt: listing.updatedAt,
    publisherType: listing.publisherType,
    protectionMode: listing.protectionMode ?? "store_protected",
    licenseType: listing.licenseType,
    listingStatus: listing.status,
    reviewStatus: listing.reviewStatus,
    reviewNote: listing.reviewNote,
    pendingVersion: listing.pendingVersion,
  };
}

function nextPatchVersion(version: string): string {
  const parts = version.replace(/^v/i, "").split(".");
  const major = Number.parseInt(parts[0] ?? "1", 10) || 1;
  const minor = Number.parseInt(parts[1] ?? "0", 10) || 0;
  const patch = Number.parseInt(parts[2] ?? "0", 10) || 0;
  return `${major}.${minor}.${patch + 1}`;
}

const CAPABILITY_META: Readonly<
  Record<string, { readonly en: string; readonly zh: string; readonly descZh: string }>
> = {
  "image.generate": {
    en: "Image Gen",
    zh: "官方生图",
    descZh: "商品主图、场景图、详情首屏视觉生成（支持官方积分或 BYOK）",
  },
  "video.generate": {
    en: "Video Gen",
    zh: "官方生视频",
    descZh: "商品图转带货短视频、质感展示镜头生成（支持官方积分或 BYOK）",
  },
  "video.parse": {
    en: "Video Parse",
    zh: "抖音/YT解析",
    descZh: "爆款视频链接解析、逐字稿与镜头节奏拆解",
  },
  "audio.vocal_separate": {
    en: "Vocal Separate",
    zh: "人声分离",
    descZh: "口播干声与背景音乐一键分离提取",
  },
  "model.standard": {
    en: "Copy & LLM",
    zh: "文案推理",
    descZh: "高转化卖点提炼、结构化方案与代码/任务推理",
  },
  "ecommerce.white_background": {
    en: "White BG",
    zh: "电商白底图",
    descZh: "商品一键去背景换纯白底图，适配主图规范",
  },
  "ecommerce.pose_change": {
    en: "Pose Change",
    zh: "模特换姿",
    descZh: "商品穿戴与模特姿势多角度生成",
  },
};

const TEMPLATE_ZH_FALLBACK: Readonly<
  Record<string, { readonly name: string; readonly role: string; readonly description: string }>
> = {
  "tpl-general-assistant": {
    name: "全能开发 Bot",
    role: "通用助手",
    description: "覆盖全部已确认项目的个人开发与项目协作 Bot，支持对话讨论、记忆管理与任务派发。",
  },
  "tpl-web-fleet": {
    name: "前端站点 Bot",
    role: "前端维护",
    description: "专注 Web 与前端项目（Next.js、Vite、Astro、React）的质量巡检、性能与 UI 检查。",
  },
  "tpl-release-infra": {
    name: "发布与运维 Bot",
    role: "发布运维",
    description: "负责 CI/CD、镜像构建、部署与基础设施巡检，涉及生产发布时强制人工审批。",
  },
  "tpl-readonly-auditor": {
    name: "代码与健康巡检 Bot",
    role: "只读审计",
    description: "只读模式进行代码审查、回归验证与定时健康检查，不直接修改业务代码。",
  },
};

function resolveTemplateCategory(
  tpl: BotTemplate,
): Exclude<StoreCategoryFilter, "all" | "clusters"> {
  if (tpl.category === "ecommerce" || tpl.id.startsWith("tpl-ecom-") || tpl.id.includes("ecom")) {
    return "ecommerce";
  }
  if (tpl.id === "tpl-general-assistant") return "general";
  return "engineering";
}

function formatDuration(sec?: number): string {
  if (!sec || sec <= 0) return "01:00";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

interface BotStoreDetailModalProps {
  readonly template: BotTemplate;
  readonly existingBotByName: ReadonlyMap<string, string>;
  readonly accountState: BotvisAccountState | null;
  readonly capabilityConfigs: BotvisCapabilityConfigMap | null;
  readonly installingId: string | null;
  readonly onClose: () => void;
  readonly onDeploy: (tpl: BotTemplate, options: BotStoreDeployOptions) => Promise<void>;
  readonly onOpenBot: (botId: string) => void;
  readonly onOpenGatewaySettings: () => void;
}

function BotStoreDetailModal({
  template,
  existingBotByName,
  accountState,
  capabilityConfigs,
  installingId,
  onClose,
  onDeploy,
  onOpenBot,
  onOpenGatewaySettings,
}: BotStoreDetailModalProps) {
  const api = useBotvisApi();
  const locale = useBotvisLocale();
  const t = useBotvisText();

  const [activeChapterIdx, setActiveChapterIdx] = useState(0);
  const [depCheck, setDepCheck] = useState<BotTemplateDependencyCheckResult | null>(null);
  const [preflight, setPreflight] = useState<BotPackPreflightReport | null>(null);
  const [permissionsAccepted, setPermissionsAccepted] = useState(true);
  const [allowIncompatibleOs, setAllowIncompatibleOs] = useState(false);
  const [slotBindings, setSlotBindings] = useState<Record<string, BotPackCapabilitySlotBinding>>(
    {},
  );
  const [checkingDeps, setCheckingDeps] = useState(true);
  const [installingDepId, setInstallingDepId] = useState<string | null>(null);
  const [installingAllDeps, setInstallingAllDeps] = useState(false);
  const [depInstallLogs, setDepInstallLogs] = useState<
    Record<string, BotTemplateDependencyInstallResult>
  >({});

  const installLocale: "zh" | "en" = locale === "zh" ? "zh" : "en";

  const zh = locale === "zh" ? TEMPLATE_ZH_FALLBACK[template.id] : undefined;
  const title = zh?.name ?? template.name;
  const roleLabel = zh?.role ?? template.customRoleLabel;
  const description = zh?.description ?? template.description;
  const isCluster = template.kind === "cluster";
  const publisherType = resolveTemplatePublisherType(template);
  const isStoreProtected = resolveTemplateProtectionMode(template) === "store_protected";
  const chapters = template.demoVideo?.chapters ?? [];
  const activeChapter = chapters[activeChapterIdx] ?? chapters[0] ?? null;

  const runDependencyCheck = useCallback(async () => {
    setCheckingDeps(true);
    try {
      if (typeof api.preflightBotPack === "function") {
        const pf = await api.preflightBotPack(
          template.source === "cloud" && template.storeSlug
            ? { cloudSlug: template.storeSlug }
            : { templateId: template.id },
        );
        setPreflight(pf);
        setDepCheck(pf.dependencies);
        setSlotBindings((prev) => ({
          ...buildDefaultSlotBindings(pf.capabilitySlots, installLocale),
          ...prev,
        }));
      } else {
        const result = await api.checkBotTemplateDependencies(template.id);
        setDepCheck(result);
      }
    } catch {
      try {
        const result = await api.checkBotTemplateDependencies(template.id);
        setDepCheck(result);
      } catch {
        setDepCheck(null);
      }
    } finally {
      setCheckingDeps(false);
    }
  }, [api, installLocale, template.id, template.source, template.storeSlug]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads live preflight & dependency diagnostics whenever the inspected template opens
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        if (typeof api.preflightBotPack === "function") {
          const pf = await api.preflightBotPack(
            template.source === "cloud" && template.storeSlug
              ? { cloudSlug: template.storeSlug }
              : { templateId: template.id },
          );
          if (!cancelled) {
            setPreflight(pf);
            setDepCheck(pf.dependencies);
            setSlotBindings(buildDefaultSlotBindings(pf.capabilitySlots, installLocale));
          }
          return;
        }
      } catch {
        // Fallback to checkBotTemplateDependencies
      }
      try {
        const result = await api.checkBotTemplateDependencies(template.id);
        if (!cancelled) setDepCheck(result);
      } catch {
        if (!cancelled) setDepCheck(null);
      }
    };
    void load().finally(() => {
      if (!cancelled) setCheckingDeps(false);
    });
    return () => {
      cancelled = true;
    };
  }, [api, installLocale, template.id, template.source, template.storeSlug]);

  const handleInstallSingleDep = async (dependencyId: string) => {
    setInstallingDepId(dependencyId);
    try {
      const res = await api.installBotTemplateDependency(template.id, dependencyId);
      setDepInstallLogs((prev) => ({ ...prev, [dependencyId]: res }));
      await runDependencyCheck();
    } finally {
      setInstallingDepId(null);
    }
  };

  const missingInstallableDeps = (depCheck?.items ?? []).filter(
    (item) => item.status !== "installed" && item.installable,
  );

  const handleInstallAllMissing = async () => {
    if (missingInstallableDeps.length === 0) return;
    setInstallingAllDeps(true);
    try {
      for (const item of missingInstallableDeps) {
        setInstallingDepId(item.dependencyId);
        const res = await api.installBotTemplateDependency(template.id, item.dependencyId);
        setDepInstallLogs((prev) => ({ ...prev, [item.dependencyId]: res }));
      }
      await runDependencyCheck();
    } finally {
      setInstallingDepId(null);
      setInstallingAllDeps(false);
    }
  };

  const resolveCapabilityStatus = (
    code: string,
  ): {
    readonly ready: boolean;
    readonly label: string;
  } => {
    const slotConfig = capabilityConfigs?.slots?.[code as keyof BotvisCapabilityConfigMap["slots"]];
    if (slotConfig?.mode === "byok" && slotConfig.byok?.apiKeySecretRef) {
      return { ready: true, label: t("BYOK Ready", "BYOK 已就绪") };
    }
    if (code === "model.standard") {
      return { ready: true, label: t("Agent Model Ready", "智能体模型已就绪") };
    }
    if (accountState?.connected) {
      return { ready: true, label: t("Official Connector Ready", "官方积分连接器已就绪") };
    }
    return { ready: false, label: t("Sign in or Configure BYOK", "待登录或配置 BYOK") };
  };

  const clusterMembers = template.clusterMembers ?? [];
  const installedCount = isCluster
    ? clusterMembers.filter((member) => existingBotByName.has(member.name.trim().toLowerCase()))
        .length
    : existingBotByName.has(title.trim().toLowerCase())
      ? 1
      : 0;
  const singleInstalledBotId = !isCluster
    ? (existingBotByName.get(title.trim().toLowerCase()) ?? null)
    : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-bot-store-detail-dialog=""
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-[2px] sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div className="flex items-start gap-3">
            {isCluster && clusterMembers.length > 0 ? (
              <div className="flex shrink-0 -space-x-2 pt-0.5">
                {clusterMembers.slice(0, 3).map((member) => (
                  <div key={member.templateId} className="rounded-xl ring-2 ring-card">
                    <BotvisBotAvatar
                      avatar={member.avatar}
                      botId={member.templateId}
                      state="idle"
                      size={36}
                      decorative
                    />
                  </div>
                ))}
              </div>
            ) : (
              <BotvisBotAvatar
                avatar={template.avatar}
                botId={template.id}
                state="idle"
                size={42}
                decorative
              />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-semibold text-foreground">{title}</h3>
                <Badge
                  data-publisher-badge={publisherType}
                  variant={publisherType === "official" ? "default" : "info"}
                  size="sm"
                >
                  {publisherType === "official"
                    ? t("👑 Official", "👑 官方出品")
                    : t("🟦 Certified Developer", "🟦 认证开发者")}
                </Badge>
                {isStoreProtected ? (
                  <Badge variant="warning" size="sm">
                    <LockIcon className="mr-1 size-3" />
                    {t("Store Protected", "闭源受保护")}
                  </Badge>
                ) : null}
                <Badge variant={isCluster ? "default" : "secondary"} size="sm">
                  {isCluster ? (
                    <BoxesIcon className="mr-1 size-3" />
                  ) : (
                    <ShoppingBagIcon className="mr-1 size-3" />
                  )}
                  {isCluster
                    ? t(
                        `${clusterMembers.length} Bots Cluster`,
                        `多 Bot 集群 · ${clusterMembers.length} 个角色`,
                      )
                    : roleLabel}
                </Badge>
                {installedCount > 0 ? (
                  <Badge variant="success" size="sm">
                    <CheckCircle2Icon className="mr-1 size-3" />
                    {isCluster
                      ? t(
                          `${installedCount}/${clusterMembers.length} Enabled`,
                          `已启用 ${installedCount}/${clusterMembers.length}`,
                        )
                      : t("Enabled", "已启用")}
                  </Badge>
                ) : null}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
            </div>
          </div>
          <Button size="icon-xs" variant="ghost" aria-label={t("Close", "关闭")} onClick={onClose}>
            <XIcon className="size-4" />
          </Button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* 1. Demo Video & Interactive Walkthrough */}
          {template.demoVideo ? (
            <section className="overflow-hidden rounded-xl border border-border bg-background/70">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/35 px-4 py-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <PlayCircleIcon className="size-4 text-primary" />
                  <span>{t("Demo Video & Walkthrough", "演示视频与实战流程")}</span>
                </div>
                <span className="rounded bg-background px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                  {formatDuration(template.demoVideo.durationSec)}
                </span>
              </div>

              <div className="grid gap-4 p-4 md:grid-cols-[1.25fr_1fr]">
                {/* Video Player or Interactive Stage */}
                {template.demoVideo.url ? (
                  <video
                    controls
                    poster={template.demoVideo.posterUrl ?? undefined}
                    src={template.demoVideo.url}
                    className="aspect-video w-full rounded-lg border border-border bg-black object-cover"
                  />
                ) : (
                  <div className="relative flex aspect-video flex-col justify-between overflow-hidden rounded-lg border border-border bg-gradient-to-br from-primary/12 via-card to-muted/80 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <Badge variant="default" size="sm">
                        {activeChapter?.timeLabel ?? "00:00"}
                      </Badge>
                      {activeChapter?.capability && CAPABILITY_META[activeChapter.capability] ? (
                        <Badge variant="secondary" size="sm">
                          <CpuIcon className="mr-1 size-3" />
                          {t(
                            CAPABILITY_META[activeChapter.capability]!.en,
                            CAPABILITY_META[activeChapter.capability]!.zh,
                          )}
                        </Badge>
                      ) : null}
                    </div>

                    <div className="my-auto space-y-2 py-2">
                      <div className="text-sm font-semibold text-foreground">
                        {activeChapter?.title ?? template.demoVideo.title ?? title}
                      </div>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {activeChapter?.description ?? template.demoVideo.summary ?? description}
                      </p>
                    </div>

                    <div className="flex items-center justify-between border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
                      <span>
                        {template.demoVideo.title ?? t("Workflow Preview", "实战流程预览")}
                      </span>
                      <span className="font-mono tabular-nums">
                        {chapters.length > 0
                          ? `${activeChapterIdx + 1}/${chapters.length}`
                          : formatDuration(template.demoVideo.durationSec)}
                      </span>
                    </div>
                  </div>
                )}

                {/* Chapter Timeline Selector */}
                <div className="flex flex-col gap-1.5">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    {t("Key workflow chapters", "演示分镜节点（点击切换预览）")}
                  </div>
                  {chapters.length > 0 ? (
                    chapters.map((chapter, idx) => (
                      <button
                        key={chapter.timeLabel + chapter.title}
                        type="button"
                        onClick={() => setActiveChapterIdx(idx)}
                        className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                          idx === activeChapterIdx
                            ? "border-primary/45 bg-primary/8 text-foreground"
                            : "border-border/70 bg-card/70 text-muted-foreground hover:border-border hover:text-foreground"
                        }`}
                      >
                        <span className="mt-0.5 shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
                          {chapter.timeLabel}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-foreground">
                            {chapter.title}
                          </div>
                          <div className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                            {chapter.description}
                          </div>
                        </div>
                      </button>
                    ))
                  ) : (
                    <p className="text-xs text-muted-foreground">{template.demoVideo.summary}</p>
                  )}
                </div>
              </div>
            </section>
          ) : null}

          {/* 2. Cluster Members Pipeline (Cluster Templates Only) */}
          {isCluster && clusterMembers.length > 0 ? (
            <section className="space-y-3 rounded-xl border border-border bg-background/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <BoxesIcon className="size-4 text-primary" />
                  <span>{t("Cluster Topology & Bot Roles", "集群角色构成与协同接力链路")}</span>
                </div>
                <span className="text-[11px] text-muted-foreground">
                  {t(
                    "One-click deploy creates and links all member Bots automatically.",
                    "一键部署将自动创建全部子 Bot 并写入协同交接指令",
                  )}
                </span>
              </div>

              <div className="grid gap-3 md:grid-cols-3">
                {[...clusterMembers]
                  .sort((a, b) => a.order - b.order)
                  .map((member, idx, arr) => {
                    const memberInstalledId =
                      existingBotByName.get(member.name.trim().toLowerCase()) ?? null;
                    return (
                      <div
                        key={member.templateId}
                        className="relative flex flex-col justify-between gap-2.5 rounded-xl border border-border bg-card p-3"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <BotvisBotAvatar
                                avatar={member.avatar}
                                botId={member.templateId}
                                state="idle"
                                size={28}
                                decorative
                              />
                              <div className="min-w-0">
                                <div className="truncate text-xs font-semibold text-foreground">
                                  {member.order}. {member.name}
                                </div>
                                <div className="text-[11px] text-muted-foreground">
                                  {member.roleLabel}
                                </div>
                              </div>
                            </div>
                            {memberInstalledId ? (
                              <Badge variant="success" size="sm">
                                {t("Ready", "已启用")}
                              </Badge>
                            ) : null}
                          </div>
                          <p className="text-[11px] leading-relaxed text-muted-foreground">
                            {member.responsibility}
                          </p>
                        </div>

                        {member.handoffTo && idx < arr.length - 1 ? (
                          <div className="flex items-start gap-1.5 rounded-md bg-muted/50 px-2 py-1.5 text-[10px] text-muted-foreground">
                            <ArrowRightIcon className="mt-0.5 size-3 shrink-0 text-primary" />
                            <span>{member.handoffTo}</span>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
              </div>
            </section>
          ) : null}

          {/* 3. Detailed Overview & Highlights */}
          <section className="space-y-3 rounded-xl border border-border bg-background/60 p-4">
            <div className="text-xs font-semibold text-foreground">
              {t("Overview & Highlights", "模板说明与核心亮点")}
            </div>
            {isStoreProtected ? (
              <div
                data-store-protected-notice=""
                className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/8 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300"
              >
                <LockIcon className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  {t(
                    "Closed-source protected Botvis Store package: encrypted locally via AES-256-GCM (non-exportable, source hidden). You can freely customize personal habits via Local Override Rules and the Memory layer.",
                    "商城闭源受保护包：安装后核心蓝图在本机 AES-256-GCM 加密封存，不可导出或查看原版指令；完整开放「本地追加规则 (Local Override)」与「Memory 记忆层」供你按个人习惯微调。",
                  )}
                </span>
              </div>
            ) : null}
            <p className="text-xs leading-relaxed text-muted-foreground">
              {template.overview ?? description}
            </p>
            {template.highlights && template.highlights.length > 0 ? (
              <ul className="grid gap-1.5 sm:grid-cols-2">
                {template.highlights.map((item) => (
                  <li key={item} className="flex items-start gap-1.5 text-xs text-foreground/90">
                    <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0 text-success" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          {/* 4. Capabilities Used & Live Readiness */}
          {template.linkedCapabilities && template.linkedCapabilities.length > 0 ? (
            <section className="space-y-3 rounded-xl border border-border bg-background/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <CpuIcon className="size-4 text-primary" />
                  <span>{t("Capabilities Used", "使用到的核心能力与通道状态")}</span>
                </div>
                <Button size="xs" variant="outline" onClick={onOpenGatewaySettings}>
                  <Settings2Icon className="size-3" />
                  <span>{t("Configure Connectors / BYOK", "配置连接器 / BYOK")}</span>
                </Button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {template.linkedCapabilities.map((cap) => {
                  const meta = CAPABILITY_META[cap];
                  const status = resolveCapabilityStatus(cap);
                  return (
                    <div
                      key={cap}
                      className="flex items-start justify-between gap-2 rounded-lg border border-border/80 bg-card px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-foreground">
                          {meta ? t(meta.en, meta.zh) : cap}
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {meta?.descZh ?? cap}
                        </div>
                      </div>
                      <Badge
                        variant={status.ready ? "success" : "warning"}
                        size="sm"
                        className="shrink-0"
                      >
                        {status.label}
                      </Badge>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          {/* 5. Third-party Dependencies Live Check & Online Installer */}
          <section
            data-bot-store-dependencies=""
            className="space-y-3 rounded-xl border border-border bg-background/60 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <WrenchIcon className="size-4 text-primary" />
                <span className="text-xs font-semibold text-foreground">
                  {t("Third-Party Dependencies", "第三方依赖检测与在线安装")}
                </span>
                {depCheck ? (
                  <Badge variant={depCheck.allRequiredSatisfied ? "success" : "warning"} size="sm">
                    {depCheck.items.length === 0
                      ? t("No External Deps", "免本地依赖")
                      : depCheck.allRequiredSatisfied
                        ? t("Required Satisfied", "必需依赖已满足")
                        : t("Action Needed", "有必需依赖缺失")}
                  </Badge>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                {missingInstallableDeps.length > 0 ? (
                  <Button
                    size="xs"
                    disabled={installingAllDeps || installingDepId !== null || checkingDeps}
                    onClick={() => void handleInstallAllMissing()}
                  >
                    <DownloadIcon className="size-3" />
                    <span>
                      {installingAllDeps
                        ? t("Installing...", "正在安装...")
                        : t(
                            `Install Missing (${missingInstallableDeps.length})`,
                            `一键安装缺失依赖 (${missingInstallableDeps.length})`,
                          )}
                    </span>
                  </Button>
                ) : null}
                <Button
                  size="xs"
                  variant="outline"
                  disabled={checkingDeps || installingAllDeps}
                  onClick={() => void runDependencyCheck()}
                >
                  <RefreshCwIcon className={`size-3 ${checkingDeps ? "animate-spin" : ""}`} />
                  <span>{t("Re-check", "重新检测")}</span>
                </Button>
              </div>
            </div>

            {checkingDeps && !depCheck ? (
              <div className="py-4 text-center text-xs text-muted-foreground">
                {t("Checking local runtime dependencies...", "正在检测本机第三方依赖环境...")}
              </div>
            ) : (depCheck?.items.length ?? 0) === 0 ? (
              <div className="rounded-lg border border-border/70 bg-card px-3 py-2.5 text-xs text-muted-foreground">
                {t(
                  "This template requires no local third-party CLI or packages and runs immediately.",
                  "当前模板无需安装任何本地第三方命令行或依赖包，启用即可直接运行。",
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {(depCheck?.items ?? []).map((item) => {
                  const isInstallingThis = installingDepId === item.dependencyId;
                  const installLog = depInstallLogs[item.dependencyId];
                  const isSatisfied = item.status === "installed";
                  return (
                    <div
                      key={item.dependencyId}
                      data-dependency-id={item.dependencyId}
                      className="rounded-lg border border-border/80 bg-card p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-semibold text-foreground">
                              {item.name}
                            </span>
                            <Badge variant={item.required ? "secondary" : "outline"} size="sm">
                              {item.required ? t("Required", "必需") : t("Optional", "可选")}
                            </Badge>
                            {isSatisfied ? (
                              <Badge variant="success" size="sm">
                                <CheckCircle2Icon className="mr-1 size-3" />
                                {item.detectedVersion
                                  ? `${t("Installed", "已安装")} ${item.detectedVersion}`
                                  : t("Installed", "已安装")}
                              </Badge>
                            ) : (
                              <Badge variant={item.required ? "error" : "warning"} size="sm">
                                <AlertTriangleIcon className="mr-1 size-3" />
                                {t("Missing", "未安装")}
                              </Badge>
                            )}
                          </div>
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            {item.description}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                            {item.detectedPath ? (
                              <span className="font-mono">{item.detectedPath}</span>
                            ) : item.installCommandPreview ? (
                              <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                                <TerminalIcon className="size-2.5" />
                                {item.installCommandPreview}
                              </span>
                            ) : null}
                            {item.docsUrl ? (
                              <a
                                href={item.docsUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-0.5 text-primary hover:underline"
                              >
                                <span>{t("Docs", "文档")}</span>
                                <ExternalLinkIcon className="size-2.5" />
                              </a>
                            ) : null}
                          </div>
                        </div>

                        {!isSatisfied ? (
                          <div className="shrink-0">
                            {item.installable ? (
                              <Button
                                size="xs"
                                variant={item.required ? "default" : "outline"}
                                disabled={isInstallingThis || installingAllDeps}
                                onClick={() => void handleInstallSingleDep(item.dependencyId)}
                              >
                                <DownloadIcon className="size-3" />
                                <span>
                                  {isInstallingThis
                                    ? t("Installing...", "安装中...")
                                    : t("Install Online", "在线安装")}
                                </span>
                              </Button>
                            ) : (
                              <span className="text-[11px] text-muted-foreground">
                                {t("Manual install", "需手动安装")}
                              </span>
                            )}
                          </div>
                        ) : null}
                      </div>

                      {installLog ? (
                        <div className="mt-2 rounded-md border border-border/70 bg-muted/40 p-2">
                          <div className="flex items-center justify-between text-[11px]">
                            <span
                              className={
                                installLog.ok
                                  ? "font-medium text-success"
                                  : "font-medium text-destructive"
                              }
                            >
                              {installLog.ok
                                ? t("Installed successfully", "在线安装完成并校验通过")
                                : (installLog.error ?? t("Install failed", "安装失败"))}
                            </span>
                            {installLog.command ? (
                              <span className="font-mono text-[10px] text-muted-foreground">
                                $ {installLog.command}
                              </span>
                            ) : null}
                          </div>
                          {installLog.logs ? (
                            <pre className="mt-1.5 max-h-28 overflow-auto rounded bg-background/80 p-2 font-mono text-[10px] whitespace-pre-wrap text-muted-foreground">
                              {installLog.logs}
                            </pre>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 6. B1 + B3 + B5 · Preflight: OS Compatibility, Model Tier, Capability Slot Local Reuse & Permission Declaration */}
          {preflight ? (
            <section
              data-bot-store-preflight=""
              className="space-y-3 rounded-xl border border-border bg-background/60 p-4 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-foreground">
                  <ShieldCheckIcon className="size-4 text-primary" />
                  <span>
                    {t(
                      "Security Guardrails, OS Compatibility & Capability Slot Reuse",
                      "安装前安全护栏、跨平台校验与本机能力槽位复用",
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant={preflight.osCompatible ? "success" : "error"} size="sm">
                    OS: {preflight.supportedOs.join(" / ")}
                  </Badge>
                  <Badge variant="outline" size="sm">
                    {t(
                      `Model Tier: ${preflight.recommendedModelTier}`,
                      `建议档位：${preflight.recommendedModelTier}`,
                    )}
                  </Badge>
                  <Badge variant="secondary" size="sm">
                    {t("Default: approval_required", "默认权限：需审批确认")}
                  </Badge>
                </div>
              </div>

              {!preflight.osCompatible ? (
                <div
                  data-bot-store-os-incompatible=""
                  className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-destructive-foreground"
                >
                  <div>
                    {preflight.osWarning ??
                      t(
                        `Current OS (${preflight.currentOs}) is not in the supported list (${preflight.supportedOs.join(" / ")}).`,
                        `当前系统（${preflight.currentOs}）不在声明支持列表（${preflight.supportedOs.join(" / ")}）内。`,
                      )}
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 font-medium text-foreground">
                    <input
                      type="checkbox"
                      data-allow-incompatible-os=""
                      checked={allowIncompatibleOs}
                      onChange={(e) => setAllowIncompatibleOs(e.target.checked)}
                    />
                    <span>
                      {t(
                        "I understand this Pack is incompatible with my OS and still want to force install",
                        "我知晓系统不兼容，仍强行安装",
                      )}
                    </span>
                  </label>
                </div>
              ) : null}

              {preflight.modelTierWarning ? (
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-amber-800 dark:text-amber-300">
                  {preflight.modelTierWarning}
                </div>
              ) : null}

              {/* Capability Slot Reuse Probes & User Binding Selector (B5) */}
              {preflight.capabilitySlots.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="font-medium text-foreground">
                    {t(
                      "Capability Slots (Auto-Reuse & Lazy Binding)",
                      "能力槽位自动探测（复用本机能力 / 官方连接器 / 延迟绑定）",
                    )}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {preflight.capabilitySlots.map((slot) => {
                      const options = buildSlotBindingOptions(slot, installLocale);
                      const currentBinding = slotBindings[slot.slotKey];
                      const selectedValue = resolveSelectedSlotOptionValue(currentBinding, options);
                      const effectiveMode = currentBinding?.mode;
                      const badgeVariant =
                        effectiveMode === "reused_local" || effectiveMode === "official_gateway"
                          ? "success"
                          : effectiveMode === "deferred_lazy"
                            ? "secondary"
                            : slot.status === "reusable" || slot.status === "ready"
                              ? "success"
                              : slot.status === "lazy_optional"
                                ? "secondary"
                                : "warning";
                      const badgeLabel =
                        effectiveMode === "reused_local"
                          ? t("Reuse Local", "复用本机已有能力")
                          : effectiveMode === "official_gateway"
                            ? t("Official Connector", "Botvis 官方连接器")
                            : effectiveMode === "deferred_lazy"
                              ? t("Lazy Binding", "延迟绑定")
                              : slot.status === "reusable"
                                ? t("Reuse Local", "可复用本机已有能力")
                                : slot.status === "ready"
                                  ? t("Ready", "已就绪")
                                  : slot.status === "lazy_optional"
                                    ? t("Lazy Binding", "延迟绑定")
                                    : t("Needs Setup", "待配置");

                      return (
                        <div
                          key={slot.slotKey}
                          data-capability-slot={slot.slotKey}
                          className="space-y-1.5 rounded-lg border border-border/80 bg-card px-2.5 py-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="truncate font-medium text-foreground">
                                {slot.label}{" "}
                                <span className="font-mono text-[10px] text-muted-foreground">
                                  ({slot.required ? t("Required", "必选") : t("Optional", "可选")})
                                </span>
                              </div>
                              {slot.reusableMessage ? (
                                <div className="truncate text-[11px] text-emerald-600 dark:text-emerald-400">
                                  {slot.reusableMessage}
                                </div>
                              ) : null}
                            </div>
                            <Badge variant={badgeVariant} size="sm" className="shrink-0">
                              {badgeLabel}
                            </Badge>
                          </div>

                          {options.length > 0 ? (
                            <select
                              aria-label={t(
                                `Binding for ${slot.label}`,
                                `${slot.label} 能力槽位绑定方式`,
                              )}
                              data-slot-binding-select={slot.slotKey}
                              value={selectedValue}
                              onChange={(e) => {
                                const picked = options.find((opt) => opt.value === e.target.value);
                                if (!picked) return;
                                setSlotBindings((prev) => ({
                                  ...prev,
                                  [slot.slotKey]: picked.binding,
                                }));
                              }}
                              className="w-full rounded-md border border-border bg-background px-2 py-1 text-[11px] text-foreground"
                            >
                              {options.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {/* Permission Declaration Manifest (B3) */}
              <div className="space-y-1.5 rounded-lg border border-border/80 bg-card p-3">
                <div className="font-medium text-foreground">
                  {t("Permission Declaration Checklist", "权限声明清单（安装前必读）")}
                </div>
                <div className="grid gap-1 text-[11px] text-muted-foreground sm:grid-cols-2">
                  <div>
                    {t("Isolated Data Dir: ", "隔离数据目录：")}
                    <span className="font-mono">
                      {preflight.permissions.directories.join(", ") || "~/.botvis/packs/<id>/data"}
                    </span>
                  </div>
                  <div>
                    {t("Outbound Domains: ", "外网域名：")}
                    <span className="font-mono">
                      {preflight.permissions.outboundDomains.join(", ") ||
                        t("None declared", "无额外声明")}
                    </span>
                  </div>
                  <div>
                    {t("Secrets Required: ", "涉及密钥：")}
                    <span className="font-mono">
                      {preflight.permissions.secrets.map((s) => s.key).join(", ") ||
                        t("None", "无")}
                    </span>
                  </div>
                  <div>
                    {t("Auto-Paused Safety: ", "默认安全护栏：")}
                    {t(
                      "All schedules & webhooks start paused; approval_required by default",
                      "定时任务与 Webhook 安装后默认暂停；默认权限为 approval_required",
                    )}
                  </div>
                </div>
                <label className="mt-1.5 flex items-center gap-2 font-medium text-foreground">
                  <input
                    type="checkbox"
                    checked={permissionsAccepted}
                    onChange={(e) => setPermissionsAccepted(e.target.checked)}
                  />
                  <span>
                    {t(
                      "I have reviewed the permission declaration and agree to install with conservative guardrails",
                      "我已核对以上权限声明清单，同意以安全护栏模式安装",
                    )}
                  </span>
                </label>
              </div>
            </section>
          ) : null}
        </div>

        {/* Sticky Modal Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/25 px-5 py-3">
          <div className="text-xs text-muted-foreground">
            {preflight && !preflight.osCompatible && !allowIncompatibleOs ? (
              <span className="inline-flex items-center gap-1.5 text-destructive-foreground">
                <AlertTriangleIcon className="size-3.5 text-destructive" />
                {t(
                  "Blocked due to OS incompatibility. Check the override option above to force install.",
                  "当前系统不兼容已阻断安装，如需继续请勾选上方「我知晓系统不兼容，仍强行安装」。",
                )}
              </span>
            ) : depCheck && !depCheck.allRequiredSatisfied ? (
              <span className="inline-flex items-center gap-1.5 text-warning-foreground">
                <AlertTriangleIcon className="size-3.5 text-warning" />
                {t(
                  "Some required local dependencies are missing. You can install them above first.",
                  "存在未安装的必需第三方依赖，建议先点击上方「在线安装」再启用。",
                )}
              </span>
            ) : (
              <span>
                {isCluster
                  ? t(
                      `Ready to deploy ${clusterMembers.length} collaborating Bots.`,
                      `已就绪，将一键部署 ${clusterMembers.length} 个协同 Bot 并关联资产中心。`,
                    )
                  : t(
                      "Ready to enable and open chat immediately.",
                      "已就绪，一键启用后即可进入对话。",
                    )}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {singleInstalledBotId ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  onClose();
                  onOpenBot(singleInstalledBotId);
                }}
              >
                {t("Open Bot", "打开对话")}
              </Button>
            ) : null}
            <Button
              size="sm"
              data-bot-store-confirm-install=""
              disabled={
                installingId !== null ||
                !canConfirmBotPackInstall({
                  checkingDeps,
                  preflight,
                  permissionsAccepted,
                  allowIncompatibleOs,
                })
              }
              onClick={() =>
                void onDeploy(template, {
                  acceptPermissions: permissionsAccepted,
                  allowIncompatibleOs: Boolean(
                    preflight && !preflight.osCompatible && allowIncompatibleOs,
                  ),
                  slotBindings: Object.keys(slotBindings).length > 0 ? slotBindings : undefined,
                })
              }
            >
              <PlusIcon className="size-3.5" />
              <span>
                {installingId === template.id
                  ? t("Deploying...", "部署中...")
                  : isCluster
                    ? t("Deploy Cluster", "一键部署集群")
                    : singleInstalledBotId
                      ? t("Create Copy", "再建一个")
                      : t("Enable Now", "一键启用")}
              </span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function BotvisBotStoreContent({
  initialDetailTemplateId = null,
}: {
  readonly initialDetailTemplateId?: string | null;
} = {}) {
  const api = useBotvisApi();
  const navigate = useNavigate();
  const locale = useBotvisLocale();
  const t = useBotvisText();
  const { bots } = useBotvisStore();

  const [templates, setTemplates] = useState<BotTemplate[]>([]);
  const [cloudListings, setCloudListings] = useState<CloudBotStoreListing[]>([]);
  const [localStoreLinks, setLocalStoreLinks] = useState<LocalBotStoreLink[]>([]);
  const [cloudStoreError, setCloudStoreError] = useState<string | null>(null);
  const [accountState, setAccountState] = useState<BotvisAccountState | null>(null);
  const [capabilityConfigs, setCapabilityConfigs] = useState<BotvisCapabilityConfigMap | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [category, setCategory] = useState<StoreCategoryFilter>("all");
  const [publisherFilter, setPublisherFilter] = useState<StorePublisherFilter>("all");
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(
    initialDetailTemplateId,
  );
  const [publishDialogOpen, setPublishDialogOpen] = useState(false);
  const [updatingListing, setUpdatingListing] = useState<CloudBotStoreListing | null>(null);
  const [publishBotId, setPublishBotId] = useState<string>("");
  const [publishSlug, setPublishSlug] = useState<string>("");
  const [publishCategory, setPublishCategory] = useState<string>("general");
  const [publishVersion, setPublishVersion] = useState<string>("1.0.0");
  const [publishDescription, setPublishDescription] = useState<string>("");
  const [publishChangelog, setPublishChangelog] = useState<string>("");
  const [publishing, setPublishing] = useState(false);

  // B1-B7: Installed Packs, 3-Way Update Merge, Smoke Test, Clean Uninstall, .botpack Export/Import, Deep Link
  const [installedPacks, setInstalledPacks] = useState<BotPackLockRecord[]>([]);
  const [exportWizardOpen, setExportWizardOpen] = useState(false);
  const [activeUpdateModal, setActiveUpdateModal] = useState<{
    readonly pack: BotPackLockRecord;
    readonly plan: BotPackUpdatePlan;
  } | null>(null);
  const [activeSmokeModal, setActiveSmokeModal] = useState<{
    readonly packName: string;
    readonly result: BotPackSmokeTestResult;
  } | null>(null);
  const [activeUninstallPlan, setActiveUninstallPlan] = useState<BotPackUninstallPlan | null>(null);
  const [packBusyId, setPackBusyId] = useState<string | null>(null);
  const importFileRef = useRef<HTMLInputElement | null>(null);
  const deepLinkOpenedRef = useRef<string | null>(null);

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, cloudRes, accountRes, routingRes, packsRes] = await Promise.all([
        api.listBotTemplates(),
        api.listCloudBotStoreListings?.().catch(() => null) ?? Promise.resolve(null),
        api.getAccountState?.().catch(() => null) ?? Promise.resolve(null),
        api.getCapabilitiesConfig?.().catch(() => null) ?? Promise.resolve(null),
        api.listInstalledBotPacks?.().catch(() => []) ?? Promise.resolve([]),
      ]);
      setTemplates(list);
      setInstalledPacks(packsRes);
      if (cloudRes) {
        setCloudListings(cloudRes.items ?? []);
        setLocalStoreLinks(cloudRes.localLinks ?? []);
        setCloudStoreError(cloudRes.remoteError ?? null);
      }
      if (accountRes) setAccountState(accountRes);
      if (routingRes) setCapabilityConfigs(routingRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useBotvisRefreshEffect(loadTemplates);

  // B7: Automatically resolve botvis://store/install/<slug> or ?install=<slug> deep link
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- handles external deep-link install parameters on route entry
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleDeepLink = () => {
      const parsed = parseBotStoreInstallDeepLink({
        href: window.location.href,
        search: window.location.search,
        hash: window.location.hash,
      });
      if (!parsed || deepLinkOpenedRef.current === parsed.slug) return;
      deepLinkOpenedRef.current = parsed.slug;
      const existingCloud = cloudListings.find((item) => item.slug === parsed.slug);
      if (existingCloud) {
        setSelectedTemplateId(`cloud:${existingCloud.slug}`);
        return;
      }
      const existingBuiltin = templates.find((item) => item.id === parsed.slug);
      if (existingBuiltin) {
        setSelectedTemplateId(existingBuiltin.id);
        return;
      }
      if (typeof api.getCloudBotStoreListing === "function") {
        void api
          .getCloudBotStoreListing(parsed.slug)
          .then((res) => {
            setCloudListings((prev) =>
              prev.some((x) => x.slug === res.listing.slug) ? prev : [res.listing, ...prev],
            );
            setSelectedTemplateId(`cloud:${res.listing.slug}`);
          })
          .catch((err) => {
            setError(
              err instanceof Error
                ? err.message
                : t(
                    `Failed to load Bot Pack "${parsed.slug}"`,
                    `无法加载 Bot Pack「${parsed.slug}」`,
                  ),
            );
          });
      }
    };
    handleDeepLink();
    window.addEventListener("hashchange", handleDeepLink);
    return () => window.removeEventListener("hashchange", handleDeepLink);
  }, [api, cloudListings, templates, t]);

  const handleImportBotpackFile = async (file: File) => {
    setError(null);
    setNotice(null);
    try {
      const rawJson = await file.text();
      const parsed = await api.previewImportBotPack({ rawJson });
      const installed = await api.installBotPack({
        manifest: parsed.manifest,
        source: "file",
        acceptPermissions: true,
        allowIncompatibleOs: !parsed.report.osCompatible,
        locale: locale === "zh" ? "zh" : "en",
      });
      bumpBotvisEventVersion();
      await loadTemplates();
      setNotice(
        t(
          `Imported .botpack "${parsed.manifest.name}" (${installed.bots.length} Bot(s)) safely with approval_required guardrails.`,
          `已安全导入离线包「${parsed.manifest.name}」（${installed.bots.length} 个 Bot，默认权限 approval_required，定时任务已暂停）。`,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSmokeTestPack = async (pack: BotPackLockRecord) => {
    setPackBusyId(pack.packInstanceId);
    setError(null);
    try {
      const result = await api.runBotPackSmokeTest(pack.packInstanceId);
      setActiveSmokeModal({ packName: pack.name, result });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPackBusyId(null);
    }
  };

  const handleOpenUpdateMerge = async (pack: BotPackLockRecord) => {
    setPackBusyId(pack.packInstanceId);
    setError(null);
    try {
      const plan = await api.planBotPackUpdate(pack.packInstanceId, { cloudSlug: pack.slug });
      setActiveUpdateModal({ pack, plan });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPackBusyId(null);
    }
  };

  const handleRollbackPack = async (pack: BotPackLockRecord) => {
    setPackBusyId(pack.packInstanceId);
    setError(null);
    try {
      const res = await api.rollbackBotPackUpdate(pack.packInstanceId);
      bumpBotvisEventVersion();
      await loadTemplates();
      setNotice(
        t(
          `Rolled back "${pack.name}" to v${res.pack.version}.`,
          `已将「${pack.name}」1 秒回滚至 v${res.pack.version}。`,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPackBusyId(null);
    }
  };

  const handleOpenUninstallPlan = async (pack: BotPackLockRecord) => {
    setPackBusyId(pack.packInstanceId);
    setError(null);
    try {
      const plan = await api.planBotPackUninstall(pack.packInstanceId);
      setActiveUninstallPlan(plan);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPackBusyId(null);
    }
  };

  const publishCapability = useMemo(
    () => resolveStorePublishCapability(accountState),
    [accountState],
  );

  const { exportable: exportableBots, protectedBots } = useMemo(
    () => partitionExportableBots(bots),
    [bots],
  );

  const myPublishedListings = useMemo(
    () => cloudListings.filter((item) => item.isOwner),
    [cloudListings],
  );

  const allTemplates = useMemo(() => {
    const publicCloud = cloudListings
      .filter((item) => item.status === "published" || item.isOwner)
      .map(cloudListingToBotTemplate);
    return [...publicCloud, ...templates];
  }, [cloudListings, templates]);

  const installedLinkBySlug = useMemo(() => {
    const map = new Map<string, LocalBotStoreLink>();
    for (const link of localStoreLinks) {
      if (link.role === "installed") {
        map.set(link.slug, link);
      }
    }
    return map;
  }, [localStoreLinks]);

  const publishedLinkBySlug = useMemo(() => {
    const map = new Map<string, LocalBotStoreLink>();
    for (const link of localStoreLinks) {
      if (link.role === "published") {
        map.set(link.slug, link);
      }
    }
    return map;
  }, [localStoreLinks]);

  const existingBotByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const bot of bots) {
      map.set(bot.name.trim().toLowerCase(), bot.id);
    }
    return map;
  }, [bots]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allTemplates.filter((tpl) => {
      if (!matchesPublisherFilter(tpl, publisherFilter)) return false;
      if (category === "community") {
        if (tpl.source !== "cloud") return false;
      } else if (category === "clusters") {
        if (tpl.kind !== "cluster") return false;
      } else if (category !== "all") {
        const cat = resolveTemplateCategory(tpl);
        if (cat !== category) return false;
      }
      if (!q) return true;
      const zh = TEMPLATE_ZH_FALLBACK[tpl.id];
      const hay = [
        tpl.name,
        tpl.customRoleLabel,
        tpl.description,
        tpl.overview ?? "",
        tpl.authorName ?? "",
        tpl.storeSlug ?? "",
        zh?.name ?? "",
        zh?.role ?? "",
        zh?.description ?? "",
        ...(tpl.suggestedTags ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [allTemplates, category, publisherFilter, query]);

  const selectedTemplate = useMemo(
    () => allTemplates.find((tpl) => tpl.id === selectedTemplateId) ?? null,
    [allTemplates, selectedTemplateId],
  );

  const openPublishDialog = () => {
    const defaultBot = exportableBots.find((b) => b.id !== "bot-default") ?? exportableBots[0];
    setUpdatingListing(null);
    setPublishBotId(defaultBot?.id ?? "");
    setPublishSlug("");
    setPublishCategory("general");
    setPublishVersion("1.0.0");
    setPublishDescription(defaultBot?.description ?? "");
    setPublishChangelog("Initial release");
    setPublishDialogOpen(true);
  };

  const openUpdateDialog = (listing: CloudBotStoreListing) => {
    const linked = publishedLinkBySlug.get(listing.slug);
    const linkedExportable = linked ? exportableBots.find((b) => b.id === linked.botId) : undefined;
    setUpdatingListing(listing);
    setPublishBotId(linkedExportable?.id ?? exportableBots[0]?.id ?? "");
    setPublishSlug(listing.slug);
    setPublishCategory(listing.category || "general");
    setPublishVersion(nextPatchVersion(listing.latestVersion));
    setPublishDescription(listing.description);
    setPublishChangelog("");
    setPublishDialogOpen(true);
  };

  const handleSubmitPublishOrUpdate = async () => {
    if (!publishCapability.canPublish) {
      setError(
        t(
          "Only Certified Developers or Admins can publish to Bot Store. Apply at botvis.dev/account or export an offline .botpack instead.",
          "仅认证开发者或管理员可上架到官方商城。你可以前往官网 /account 申请认证开发者，或使用本地 .botpack 离线导出分享。",
        ),
      );
      return;
    }
    setPublishing(true);
    setError(null);
    setNotice(null);
    const uiLocale: "zh" | "en" = locale === "zh" ? "zh" : "en";
    try {
      if (updatingListing) {
        const res = await api.updateCloudBotStoreListing(updatingListing.slug, {
          botId: publishBotId || undefined,
          category: publishCategory,
          description: publishDescription.trim() || undefined,
          version: publishVersion.trim() || undefined,
          changelog: publishChangelog.trim() || `Updated to v${publishVersion.trim()}`,
        });
        setNotice(
          buildStorePublishSuccessNotice({
            listing: res.listing,
            version: res.version,
            role: publishCapability.role,
            isUpdate: true,
            locale: uiLocale,
          }),
        );
      } else {
        if (!publishBotId) {
          throw new Error(
            t("Select an exportable local Bot to publish.", "请选择要上架的本地自建 Bot。"),
          );
        }
        const res = await api.publishBotToCloudStore({
          botId: publishBotId,
          slug: publishSlug.trim() || undefined,
          category: publishCategory,
          description: publishDescription.trim() || undefined,
          version: publishVersion.trim() || "1.0.0",
          changelog: publishChangelog.trim() || "Initial release",
        });
        setNotice(
          buildStorePublishSuccessNotice({
            listing: res.listing,
            version: res.version,
            role: publishCapability.role,
            isUpdate: false,
            locale: uiLocale,
          }),
        );
      }
      setPublishDialogOpen(false);
      setUpdatingListing(null);
      await loadTemplates();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPublishing(false);
    }
  };

  const handleOpenBot = (botId: string) => {
    selectBotvisBot(botId);
    setBotvisSettingsOpen(false);
    setBotvisWorkspaceMode("bot");
    void navigate({ to: "/$", params: { _splat: "botvis" } });
  };

  const handleDeployTemplate = async (tpl: BotTemplate, options?: BotStoreDeployOptions) => {
    setInstallingId(tpl.id);
    setError(null);
    setNotice(null);
    const installLocale: "zh" | "en" = locale === "zh" ? "zh" : "en";
    const deployOptions: BotStoreDeployOptions = {
      acceptPermissions: options?.acceptPermissions ?? true,
      allowIncompatibleOs: options?.allowIncompatibleOs ?? false,
      slotBindings: options?.slotBindings,
    };
    try {
      if (typeof api.installBotPack === "function") {
        const payload = buildBotPackInstallPayload(tpl, {
          ...deployOptions,
          locale: installLocale,
        });
        const installed = await api.installBotPack(payload);
        bumpBotvisEventVersion();
        setSelectedTemplateId(null);
        await loadTemplates();
        selectBotvisBot(installed.primaryBotId);
        setBotvisDraftConversation(installed.primaryBotId, true);
        setBotvisSettingsOpen(false);
        setBotvisWorkspaceMode("bot");
        void navigate({ to: "/$", params: { _splat: "botvis" } });
        return;
      }

      if (tpl.source === "cloud" && tpl.storeSlug) {
        const installedLink = installedLinkBySlug.get(tpl.storeSlug);
        const pulled = await api.pullCloudBotStoreListing(
          tpl.storeSlug,
          installedLink?.botId ? { updateExistingBotId: installedLink.botId } : undefined,
        );
        bumpBotvisEventVersion();
        setSelectedTemplateId(null);
        await loadTemplates();
        selectBotvisBot(pulled.bot.id);
        setBotvisDraftConversation(pulled.bot.id, true);
        setBotvisSettingsOpen(false);
        setBotvisWorkspaceMode("bot");
        void navigate({ to: "/$", params: { _splat: "botvis" } });
        return;
      }

      if (typeof api.installBotTemplate === "function") {
        const installed = await api.installBotTemplate(tpl.id, {
          locale: installLocale,
          reuseExisting: tpl.kind === "cluster",
        });
        bumpBotvisEventVersion();
        setSelectedTemplateId(null);
        selectBotvisBot(installed.primaryBotId);
        setBotvisDraftConversation(installed.primaryBotId, true);
        setBotvisSettingsOpen(false);
        setBotvisWorkspaceMode("bot");
        void navigate({ to: "/$", params: { _splat: "botvis" } });
        return;
      }

      const zh = locale === "zh" ? TEMPLATE_ZH_FALLBACK[tpl.id] : undefined;
      const displayName = zh?.name ?? tpl.name;
      const created = await api.createBot({
        name: displayName,
        customRoleLabel: zh?.role ?? tpl.customRoleLabel,
        avatar: tpl.avatar,
        description: zh?.description ?? tpl.description,
        instructions: tpl.instructions,
        chatIntro: tpl.chatIntro ?? null,
        starterPrompts: tpl.starterPrompts,
        projectScope: tpl.projectScope,
        defaultProvider: tpl.defaultProvider,
        defaultModel: tpl.defaultModel,
        permissionMode: tpl.permissionMode,
        memoryPolicy: tpl.memoryPolicy,
        toolWhitelist: tpl.toolWhitelist,
        tags: tpl.suggestedTags ?? [],
        enabled: true,
      });
      bumpBotvisEventVersion();
      setSelectedTemplateId(null);
      selectBotvisBot(created.id);
      setBotvisDraftConversation(created.id, true);
      setBotvisSettingsOpen(false);
      setBotvisWorkspaceMode("bot");
      void navigate({ to: "/$", params: { _splat: "botvis" } });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setInstallingId(null);
    }
  };

  const clusterCount = templates.filter((tpl) => tpl.kind === "cluster").length;

  return (
    <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-5 p-4 sm:p-6">
      {/* Store Banner */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card p-5">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <StoreIcon className="size-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-foreground">
                {t("Bot Store", "Bot 商城")}
              </h2>
              <Badge variant="secondary" size="sm">
                {t(`${templates.length} Templates`, `${templates.length} 款开箱即用`)}
              </Badge>
              {clusterCount > 0 ? (
                <Badge variant="default" size="sm">
                  <BoxesIcon className="mr-1 size-3" />
                  {t(`${clusterCount} Multi-Bot Clusters`, `${clusterCount} 套多 Bot 协同集群`)}
                </Badge>
              ) : null}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {t(
                "Browse single Bots and multi-Bot clusters with demo walkthroughs, capability checks, and one-click third-party dependency installation.",
                "浏览单 Bot 模板与多 Bot 协同集群：支持演示视频与流程说明、能力通道状态校验、第三方依赖在线检测与一键安装。",
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={importFileRef}
            type="file"
            accept=".botpack,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImportBotpackFile(file);
              e.target.value = "";
            }}
          />
          <Button
            size="xs"
            variant="outline"
            data-bot-store-import-btn=""
            onClick={() => importFileRef.current?.click()}
          >
            <FolderUpIcon className="size-3.5" />
            <span>{t("Import .botpack", "导入 .botpack")}</span>
          </Button>
          <Button
            size="xs"
            variant="outline"
            data-bot-store-export-btn=""
            onClick={() => setExportWizardOpen(true)}
          >
            <DownloadIcon className="size-3.5" />
            <span>{t("Sanitize & Export Pack", "脱敏打包 / 导出")}</span>
          </Button>
          {publishCapability.mode === "developer_role_required" ? (
            <Button
              size="xs"
              variant="outline"
              data-bot-store-publish-locked=""
              onClick={() => openPublishDialog()}
            >
              <LockIcon className="size-3.5 text-amber-500" />
              <span>{t("Certified Developers Only", "申请认证开发者上架")}</span>
            </Button>
          ) : (
            <Button
              size="xs"
              data-bot-store-publish-btn=""
              onClick={() => {
                if (!accountState?.connected) {
                  void navigate({ to: "/settings/botvis-account" as never });
                  return;
                }
                openPublishDialog();
              }}
            >
              <CloudUploadIcon className="size-3.5" />
              <span>
                {!accountState?.connected
                  ? t("Sign in to Publish", "登录后上架 Bot")
                  : publishCapability.mode === "official_direct"
                    ? t("Publish Official Bot", "免审上架 👑 官方包")
                    : t("Submit Bot for Review", "提交上架审核")}
              </span>
            </Button>
          )}
          <Button
            size="xs"
            variant="outline"
            disabled={loading}
            onClick={() => void loadTemplates()}
          >
            <RefreshCwIcon className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>{t("Refresh", "刷新")}</span>
          </Button>
        </div>
      </section>

      {/* C3 · Role Status & My Publications Review Tracking */}
      {accountState?.connected && publishCapability.mode === "developer_role_required" ? (
        <section
          data-store-user-role-banner=""
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/8 px-4 py-3 text-xs"
        >
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2 font-semibold text-foreground">
              <LockIcon className="size-3.5 text-amber-600 dark:text-amber-400" />
              <span>
                {t(
                  "Standard User · Local .botpack Export Enabled, Store Publishing Locked",
                  "当前身份：普通用户（可自由导出/导入本地 .botpack 分享；上架官方商城需认证开发者）",
                )}
              </span>
              {publishCapability.developerApplication?.status === "pending" ? (
                <Badge variant="warning" size="sm">
                  {t("Application Pending", "开发者认证审核中")}
                </Badge>
              ) : publishCapability.developerApplication?.status === "rejected" ? (
                <Badge variant="error" size="sm">
                  {t("Application Rejected", "认证申请已驳回")}
                </Badge>
              ) : null}
            </div>
            {publishCapability.developerApplication?.status === "rejected" &&
            publishCapability.developerApplication.reviewNote ? (
              <p className="text-[11px] text-destructive-foreground">
                {t("Rejection note: ", "驳回理由：")}
                {publishCapability.developerApplication.reviewNote}
              </p>
            ) : null}
          </div>
          <a
            href={publishCapability.applyUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-500/40 bg-background px-2.5 text-xs font-medium text-foreground hover:bg-accent"
          >
            <span>{t("Apply at /account", "前往官网 /account 申请认证开发者")}</span>
            <ExternalLinkIcon className="size-3" />
          </a>
        </section>
      ) : null}

      {accountState?.connected && myPublishedListings.length > 0 ? (
        <section
          data-my-publications-section=""
          className="space-y-2.5 rounded-xl border border-border bg-card p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
              <CloudUploadIcon className="size-4 text-primary" />
              <span>
                {t(
                  `My Publications (${myPublishedListings.length})`,
                  `我的发布与审核状态（${myPublishedListings.length}）`,
                )}
              </span>
              <Badge variant={publishCapability.role === "admin" ? "default" : "info"} size="sm">
                {publishCapability.role === "admin"
                  ? t("👑 Admin · Direct Official Publish", "👑 管理员 · 免审直发官方出品")
                  : t(
                      "🟦 Certified Developer · Reviewed Publish",
                      "🟦 认证开发者 · 提交后进入审核",
                    )}
              </Badge>
            </div>
          </div>
          <div className="grid gap-2.5 md:grid-cols-2">
            {myPublishedListings.map((listing) => {
              const review = resolveListingReviewDisplay(listing);
              const isOfficial = listing.publisherType === "official";
              return (
                <div
                  key={listing.id}
                  data-my-publication-card={listing.slug}
                  className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border/80 bg-background/60 px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-foreground">{listing.name}</span>
                      <Badge variant="outline" size="sm">
                        v{listing.latestVersion}
                      </Badge>
                      <Badge variant={isOfficial ? "default" : "info"} size="sm">
                        {isOfficial
                          ? t("👑 Official", "👑 官方出品")
                          : t("🟦 Developer", "🟦 认证开发者")}
                      </Badge>
                      {review.status === "pending_review" ? (
                        <Badge variant="warning" size="sm">
                          {t("Pending Review", "待审核")}
                        </Badge>
                      ) : review.status === "rejected" ? (
                        <Badge variant="error" size="sm">
                          {t("Rejected", "已驳回")}
                        </Badge>
                      ) : review.status === "published" ? (
                        <Badge variant="success" size="sm">
                          {t("Published", "已上架")}
                        </Badge>
                      ) : (
                        <Badge variant="secondary" size="sm">
                          {listing.status}
                        </Badge>
                      )}
                      {review.hasPendingUpdate && review.pendingVersion ? (
                        <Badge variant="warning" size="sm">
                          {t(
                            `v${review.pendingVersion} under review`,
                            `新版 v${review.pendingVersion} 待审核（旧版不受影响）`,
                          )}
                        </Badge>
                      ) : null}
                    </div>
                    {review.status === "rejected" && review.reviewNote ? (
                      <div className="text-[11px] text-destructive-foreground">
                        {t("Rejection reason: ", "驳回理由：")}
                        {review.reviewNote}
                      </div>
                    ) : null}
                  </div>
                  <Button size="xs" variant="outline" onClick={() => openUpdateDialog(listing)}>
                    <ArrowUpCircleIcon className="size-3" />
                    <span>{t("Submit Update", "发新版")}</span>
                  </Button>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* B1/B2/B3 · Installed Bot Packs Management Bar */}
      {installedPacks.length > 0 ? (
        <section
          data-installed-bot-packs=""
          className="space-y-2.5 rounded-xl border border-border bg-card p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
              <BoxesIcon className="size-4 text-primary" />
              <span>
                {t(
                  `Installed Bot Packs (${installedPacks.length})`,
                  `已安装的 Bot Pack 实例（${installedPacks.length}）`,
                )}
              </span>
            </div>
            <span className="text-[11px] text-muted-foreground">
              {t(
                "Supports 3-way semantic updates, 1-second rollback, smoke test, and ref-counted clean uninstall.",
                "支持三路语义合并升级、1 秒快照回滚、1 分钟冒烟试跑与引用计数一键干净卸载",
              )}
            </span>
          </div>
          <div className="grid gap-2.5 md:grid-cols-2">
            {installedPacks.map((pack) => {
              const memberCount = Object.keys(pack.memberMap).length;
              const isBusy = packBusyId === pack.packInstanceId;
              return (
                <div
                  key={pack.packInstanceId}
                  data-installed-pack-card={pack.packInstanceId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-background/60 px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-foreground">{pack.name}</span>
                      <Badge variant="outline" size="sm">
                        v{pack.version}
                      </Badge>
                      <Badge variant="secondary" size="sm">
                        {t(`${memberCount} Bot(s)`, `${memberCount} 个成员`)}
                      </Badge>
                      {pack.protectionMode === "store_protected" ? (
                        <Badge variant="warning" size="sm">
                          <LockIcon className="mr-1 size-2.5" />
                          {pack.publisherType === "official"
                            ? t("👑 Protected", "👑 加密受保护")
                            : t("🟦 Protected", "🟦 加密受保护")}
                        </Badge>
                      ) : null}
                      {pack.detached ? (
                        <Badge variant="warning" size="sm">
                          <UnlinkIcon className="mr-1 size-2.5" />
                          {t("Detached", "已脱离上游")}
                        </Badge>
                      ) : null}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                      {pack.dataDir}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => void handleSmokeTestPack(pack)}
                    >
                      <PlayIcon className="size-3" />
                      <span>{t("Smoke Test", "冒烟试跑")}</span>
                    </Button>
                    {!pack.detached && pack.source === "cloud" ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void handleOpenUpdateMerge(pack)}
                      >
                        <ArrowUpCircleIcon className="size-3" />
                        <span>{t("Smart Update", "语义升级")}</span>
                      </Button>
                    ) : null}
                    {pack.rollbackSnapshots.length > 0 ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void handleRollbackPack(pack)}
                      >
                        <RotateCcwIcon className="size-3" />
                        <span>{t("Rollback", "回滚")}</span>
                      </Button>
                    ) : null}
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={isBusy}
                      onClick={() => void handleOpenUninstallPlan(pack)}
                    >
                      <Trash2Icon className="size-3 text-destructive" />
                      <span>{t("Uninstall", "卸载")}</span>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-card p-1 text-xs">
            {(
              [
                { value: "all", en: "All Templates", zh: "全部模板" },
                {
                  value: "community",
                  en: `Cloud Store (${cloudListings.length})`,
                  zh: `云端上架 (${cloudListings.length})`,
                },
                { value: "clusters", en: "Bot Clusters", zh: "协同集群" },
                { value: "ecommerce", en: "E-Commerce Starter", zh: "国内电商实战" },
                { value: "engineering", en: "Dev & Ops", zh: "研发与运维" },
                { value: "general", en: "General", zh: "通用助手" },
              ] as const
            ).map((item) => (
              <button
                key={item.value}
                type="button"
                onClick={() => setCategory(item.value)}
                className={`cursor-pointer rounded-md px-2.5 py-1 transition-colors ${
                  category === item.value
                    ? "bg-primary font-medium text-primary-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground"
                }`}
              >
                {t(item.en, item.zh)}
              </button>
            ))}
          </div>

          <div
            data-bot-store-publisher-filter=""
            className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-card p-1 text-xs"
          >
            {(
              [
                { value: "all", en: "All Sources", zh: "全部来源" },
                { value: "official", en: "👑 Official", zh: "👑 官方出品" },
                { value: "developer", en: "🟦 Certified Dev", zh: "🟦 认证开发者" },
              ] as const
            ).map((item) => (
              <button
                key={item.value}
                type="button"
                data-publisher-filter-btn={item.value}
                onClick={() => setPublisherFilter(item.value)}
                className={`cursor-pointer rounded-md px-2 py-1 transition-colors ${
                  publisherFilter === item.value
                    ? "bg-primary font-medium text-primary-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground"
                }`}
              >
                {t(item.en, item.zh)}
              </button>
            ))}
          </div>
        </div>

        <div className="relative w-full max-w-xs">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 z-10 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            size="sm"
            className="pl-7"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("Search Bot templates...", "搜索 Bot、集群、能力或依赖...")}
          />
        </div>
      </div>

      {notice ? (
        <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      ) : null}

      {cloudStoreError ? (
        <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-300">
          {t(
            `Cloud Bot Store unavailable (${cloudStoreError}); showing built-in templates.`,
            `云端 Bot 商城暂不可达（${cloudStoreError}），当前展示内置模板。`,
          )}
        </div>
      ) : null}

      {error ? (
        <div className="rounded-lg border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive-foreground">
          {error}
        </div>
      ) : null}

      {/* Template Grid */}
      {loading && templates.length === 0 ? (
        <div className="py-16 text-center text-xs text-muted-foreground">
          {t("Loading Bot Store...", "正在加载 Bot 商城...")}
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-16 text-center text-xs text-muted-foreground">
          {t("No matching Bot templates found.", "未找到匹配的 Bot 模板。")}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((tpl) => {
            const zh = locale === "zh" ? TEMPLATE_ZH_FALLBACK[tpl.id] : undefined;
            const title = zh?.name ?? tpl.name;
            const roleLabel = zh?.role ?? tpl.customRoleLabel;
            const description = zh?.description ?? tpl.description;
            const isCluster = tpl.kind === "cluster";
            const isCloud = tpl.source === "cloud";
            const publisherType = resolveTemplatePublisherType(tpl);
            const isProtectedStoreTpl = resolveTemplateProtectionMode(tpl) === "store_protected";
            const cloudListing = isCloud
              ? cloudListings.find((item) => item.slug === tpl.storeSlug)
              : undefined;
            const matchingActivePack = findMatchingInstalledPack(tpl, installedPacks);
            const installedCloudLink =
              isCloud && tpl.storeSlug ? installedLinkBySlug.get(tpl.storeSlug) : undefined;
            const installedVersion =
              matchingActivePack?.version ?? installedCloudLink?.version ?? null;
            const hasCloudUpdate = Boolean(
              isCloud &&
              tpl.version &&
              installedVersion &&
              installedVersion !== tpl.version &&
              (matchingActivePack || installedCloudLink),
            );
            const isEcommerce = resolveTemplateCategory(tpl) === "ecommerce";
            const clusterMembers = tpl.clusterMembers ?? [];
            const installedBotId = !isCluster
              ? (Object.values(matchingActivePack?.memberMap ?? {})[0]?.botId ??
                installedCloudLink?.botId ??
                existingBotByName.get(title.trim().toLowerCase()) ??
                null)
              : null;
            const depCount = tpl.dependencies?.length ?? 0;
            const isPackUpdating =
              matchingActivePack !== null && packBusyId === matchingActivePack.packInstanceId;

            return (
              <div
                key={tpl.id}
                data-bot-store-card={tpl.id}
                className={`flex flex-col justify-between gap-4 rounded-xl border bg-card p-4 transition-colors hover:border-primary/45 ${
                  isCluster
                    ? "border-primary/30 bg-gradient-to-b from-primary/[0.03] to-card"
                    : "border-border"
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      {isCluster && clusterMembers.length > 0 ? (
                        <div className="flex shrink-0 -space-x-2">
                          {clusterMembers.slice(0, 3).map((member) => (
                            <div key={member.templateId} className="rounded-lg ring-2 ring-card">
                              <BotvisBotAvatar
                                avatar={member.avatar}
                                botId={member.templateId}
                                state="idle"
                                size={30}
                                decorative
                              />
                            </div>
                          ))}
                        </div>
                      ) : (
                        <BotvisBotAvatar
                          avatar={tpl.avatar}
                          botId={tpl.id}
                          state="idle"
                          size={36}
                          decorative
                        />
                      )}
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => setSelectedTemplateId(tpl.id)}
                          className="block max-w-full cursor-pointer truncate text-left text-sm font-semibold text-foreground hover:text-primary"
                        >
                          {title}
                        </button>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <Badge
                            data-card-publisher-badge={publisherType}
                            variant={publisherType === "official" ? "default" : "info"}
                            size="sm"
                          >
                            {publisherType === "official"
                              ? t("👑 Official", "👑 官方出品")
                              : t("🟦 Certified Dev", "🟦 认证开发者")}
                          </Badge>
                          <Badge
                            variant={isCluster || isEcommerce ? "default" : "secondary"}
                            size="sm"
                          >
                            {isCluster ? (
                              <BoxesIcon className="mr-1 size-3" />
                            ) : isEcommerce ? (
                              <ShoppingBagIcon className="mr-1 size-3" />
                            ) : (
                              <CpuIcon className="mr-1 size-3" />
                            )}
                            {isCluster
                              ? t(
                                  `${clusterMembers.length} Bots`,
                                  `集群 · ${clusterMembers.length} 角色`,
                                )
                              : roleLabel}
                          </Badge>
                          {isCloud ? (
                            <Badge variant="outline" size="sm">
                              <CloudIcon className="mr-1 size-3" />v{tpl.version ?? "1.0.0"}
                              {typeof tpl.installCount === "number" ? ` · ${tpl.installCount}` : ""}
                            </Badge>
                          ) : null}
                          {isProtectedStoreTpl ? (
                            <Badge variant="outline" size="sm">
                              <LockIcon className="mr-1 size-2.5 text-amber-500" />
                              {t("Protected", "受保护")}
                            </Badge>
                          ) : null}
                          {hasCloudUpdate ? (
                            <Badge variant="warning" size="sm">
                              <ArrowUpCircleIcon className="mr-1 size-3" />
                              {t("Update available", "有新版本")}
                            </Badge>
                          ) : installedBotId ? (
                            <Badge variant="success" size="sm">
                              <CheckCircle2Icon className="mr-1 size-3" />
                              {t("Enabled", "已启用")}
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </div>

                  <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>

                  {/* Cluster pipeline preview */}
                  {isCluster && clusterMembers.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border/70 bg-background/70 px-2.5 py-2 text-[11px]">
                      {clusterMembers.map((member, idx) => (
                        <span key={member.templateId} className="inline-flex items-center gap-1">
                          <span className="rounded bg-primary/10 px-1.5 py-0.5 font-medium text-foreground">
                            {member.roleLabel}
                          </span>
                          {idx < clusterMembers.length - 1 ? (
                            <ArrowRightIcon className="size-3 text-muted-foreground" />
                          ) : null}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {/* Capability & Dependency Badges */}
                  <div className="flex flex-wrap items-center gap-1">
                    {(tpl.linkedCapabilities ?? []).map((cap) => {
                      const meta = CAPABILITY_META[cap];
                      return (
                        <span
                          key={cap}
                          className="rounded-md border border-border/70 bg-muted/40 px-1.5 py-0.5 text-[11px] text-muted-foreground"
                        >
                          {meta ? t(meta.en, meta.zh) : cap}
                        </span>
                      );
                    })}
                    {depCount > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        <WrenchIcon className="size-2.5" />
                        {t(`${depCount} Deps`, `${depCount} 项依赖检测`)}
                      </span>
                    ) : null}
                    {tpl.demoVideo ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        <PlayCircleIcon className="size-2.5 text-primary" />
                        {t("Demo", "含演示")}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="flex items-center gap-2 border-t border-border/60 pt-3">
                  <Button
                    size="xs"
                    variant="outline"
                    className="flex-1"
                    onClick={() => setSelectedTemplateId(tpl.id)}
                  >
                    <EyeIcon className="size-3" />
                    <span>{t("Details & Deps", "查看详情")}</span>
                  </Button>
                  {cloudListing && cloudListing.isOwner ? (
                    <Button
                      size="xs"
                      variant="outline"
                      data-bot-store-update-btn={cloudListing.slug}
                      onClick={() => openUpdateDialog(cloudListing)}
                    >
                      <ArrowUpCircleIcon className="size-3.5" />
                      <span>{t("Update", "发新版")}</span>
                    </Button>
                  ) : null}
                  <Button
                    size="xs"
                    className="flex-1"
                    disabled={installingId !== null || isPackUpdating}
                    onClick={() => {
                      const action = resolveBotStoreCardAction(tpl, installedPacks);
                      if (action.kind === "open_update_merge") {
                        void handleOpenUpdateMerge(action.pack);
                        return;
                      }
                      setSelectedTemplateId(tpl.id);
                    }}
                  >
                    <PlusIcon className="size-3.5" />
                    <span>
                      {installingId === tpl.id
                        ? t("Deploying...", "拉取中...")
                        : isPackUpdating
                          ? t("Checking update...", "检测更新中...")
                          : hasCloudUpdate
                            ? t(`Update to v${tpl.version}`, `更新至 v${tpl.version}`)
                            : isCloud
                              ? installedBotId || matchingActivePack
                                ? t("Re-pull Latest", "重新拉取")
                                : t("Pull & Install", "拉取安装")
                              : isCluster
                                ? t("Deploy Cluster", "一键部署")
                                : installedBotId
                                  ? t("Create Copy", "再建一个")
                                  : t("Enable Now", "一键启用")}
                    </span>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selectedTemplate ? (
        <BotStoreDetailModal
          key={selectedTemplate.id}
          template={selectedTemplate}
          existingBotByName={existingBotByName}
          accountState={accountState}
          capabilityConfigs={capabilityConfigs}
          installingId={installingId}
          onClose={() => setSelectedTemplateId(null)}
          onDeploy={handleDeployTemplate}
          onOpenBot={handleOpenBot}
          onOpenGatewaySettings={() => {
            setSelectedTemplateId(null);
            void navigate({ to: "/settings/botvis-account" as never });
          }}
        />
      ) : null}

      {publishDialogOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          data-bot-store-publish-dialog=""
        >
          <div className="flex w-full max-w-lg flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CloudUploadIcon className="size-4 text-primary" />
                <h3 className="text-sm font-semibold text-foreground">
                  {updatingListing
                    ? t(
                        `Update "${updatingListing.name}"`,
                        `更新云端 Bot「${updatingListing.name}」`,
                      )
                    : t("Publish Bot to Cloud Bot Store", "上架我的 Bot 到云端商城")}
                </h3>
              </div>
              <Button
                size="icon-xs"
                variant="ghost"
                onClick={() => {
                  setPublishDialogOpen(false);
                  setUpdatingListing(null);
                }}
              >
                <XIcon className="size-4" />
              </Button>
            </div>

            <div className="space-y-3 text-xs">
              {publishCapability.mode === "developer_role_required" ? (
                <div
                  data-publish-dialog-role-locked=""
                  className="space-y-2.5 rounded-xl border border-amber-500/35 bg-amber-500/8 p-3.5"
                >
                  <div className="flex items-center gap-2 font-semibold text-foreground">
                    <LockIcon className="size-4 text-amber-600 dark:text-amber-400" />
                    <span>
                      {t(
                        "Store Publishing Requires Certified Developer Role",
                        "仅认证开发者可上架到 Botvis 官方商城",
                      )}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    {t(
                      "As a standard user, you can still freely export and share your own local Bots as offline .botpack files. To list on Botvis Store, submit a developer certification application on /account.",
                      "普通用户可继续使用「脱敏打包 / 导出」功能导出本地自建 Bot 的 .botpack 文件离线分享给他人；如需上架到官方商城，请先前往官网 /account 申请认证开发者。",
                    )}
                  </p>
                  {publishCapability.developerApplication?.status === "pending" ? (
                    <Badge variant="warning" size="sm">
                      {t(
                        "Current Application: Pending Admin Review",
                        "当前状态：开发者认证申请审核中",
                      )}
                    </Badge>
                  ) : publishCapability.developerApplication?.status === "rejected" ? (
                    <div className="text-[11px] text-destructive-foreground">
                      {t("Previous application rejected: ", "上次申请已驳回：")}
                      {publishCapability.developerApplication.reviewNote || "-"}
                    </div>
                  ) : null}
                  <div className="pt-1">
                    <a
                      href={publishCapability.applyUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90"
                    >
                      <span>
                        {t("Go to /account to Apply", "前往官网 /account 申请认证开发者")}
                      </span>
                      <ExternalLinkIcon className="size-3.5" />
                    </a>
                  </div>
                </div>
              ) : (
                <>
                  {publishCapability.mode === "review_required" ? (
                    <div className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-[11px] text-muted-foreground">
                      {t(
                        "🟦 Certified Developer: Submissions enter admin review before publication. Existing live versions remain unaffected during review.",
                        "🟦 认证开发者：提交后将进入管理员审核（审核期间线上旧版不受影响），可在「我的发布」查看审核状态。",
                      )}
                    </div>
                  ) : publishCapability.mode === "official_direct" ? (
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/8 px-3 py-2 text-[11px] text-emerald-700 dark:text-emerald-300">
                      {t(
                        "👑 Official Admin: Publishes directly without review as Botvis Official.",
                        "👑 管理员免审通道：提交后直接以「👑 官方出品」身份生效上架。",
                      )}
                    </div>
                  ) : null}

                  <div>
                    <label className="mb-1 block font-medium text-foreground">
                      {t("Source Local Bot", "选择本地自建 Bot（受保护商城包禁止二次上架）")}
                    </label>
                    <select
                      value={publishBotId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setPublishBotId(nextId);
                        const picked = exportableBots.find((b) => b.id === nextId);
                        if (picked && !updatingListing && !publishDescription.trim()) {
                          setPublishDescription(picked.description ?? "");
                        }
                      }}
                      className="w-full rounded-lg border border-border bg-background px-2.5 py-2 text-xs text-foreground"
                    >
                      {exportableBots.map((bot) => (
                        <option key={bot.id} value={bot.id}>
                          {bot.name} ({bot.id})
                        </option>
                      ))}
                      {protectedBots.map((bot) => (
                        <option key={bot.id} value={bot.id} disabled>
                          🔒 {bot.name} ({t("Protected · Non-Exportable", "受保护包 · 不可再发布")})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block font-medium text-foreground">
                        {t("Store Slug", "唯一标识 Slug")}
                      </label>
                      <Input
                        size="sm"
                        disabled={Boolean(updatingListing)}
                        value={publishSlug}
                        onChange={(e) => setPublishSlug(e.target.value)}
                        placeholder="e.g. demo-growth-bot"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-foreground">
                        {t("Version (SemVer)", "版本号 (SemVer)")}
                      </label>
                      <Input
                        size="sm"
                        value={publishVersion}
                        onChange={(e) => setPublishVersion(e.target.value)}
                        placeholder="1.0.0"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block font-medium text-foreground">
                      {t("Category", "分类")}
                    </label>
                    <select
                      value={publishCategory}
                      onChange={(e) => setPublishCategory(e.target.value)}
                      className="w-full rounded-lg border border-border bg-background px-2.5 py-2 text-xs text-foreground"
                    >
                      <option value="general">{t("General", "通用助手")}</option>
                      <option value="ecommerce">{t("E-Commerce", "国内电商实战")}</option>
                      <option value="engineering">{t("Dev & Ops", "研发与运维")}</option>
                      <option value="media">{t("Media & Content", "自媒体与内容")}</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block font-medium text-foreground">
                      {t("Summary Description", "简介说明")}
                    </label>
                    <Textarea
                      rows={2}
                      value={publishDescription}
                      onChange={(e) => setPublishDescription(e.target.value)}
                      placeholder={t(
                        "Describe what this Bot does and who it helps...",
                        "简述这个 Bot 的核心能力与适用场景...",
                      )}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block font-medium text-foreground">
                      {t("Release Changelog", "版本更新日志")}
                    </label>
                    <Input
                      size="sm"
                      value={publishChangelog}
                      onChange={(e) => setPublishChangelog(e.target.value)}
                      placeholder={t(
                        "What changed in this version?",
                        "本次上架或升级的变更说明...",
                      )}
                    />
                  </div>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-border/60 pt-3">
              <Button
                size="xs"
                variant="outline"
                disabled={publishing}
                onClick={() => {
                  setPublishDialogOpen(false);
                  setUpdatingListing(null);
                }}
              >
                {t("Cancel", "取消")}
              </Button>
              {publishCapability.canPublish ? (
                <Button
                  size="xs"
                  disabled={publishing || (!updatingListing && !publishBotId)}
                  data-bot-store-publish-submit=""
                  onClick={() => void handleSubmitPublishOrUpdate()}
                >
                  <CloudUploadIcon className="size-3.5" />
                  <span>
                    {publishing
                      ? t("Submitting...", "提交中...")
                      : publishCapability.mode === "official_direct"
                        ? updatingListing
                          ? t("Publish Official Update", "免审发布官方新版")
                          : t("Publish Official Pack", "免审上架 👑 官方出品")
                        : updatingListing
                          ? t("Submit Update for Review", "提交新版审核")
                          : t("Submit for Review", "提交上架审核")}
                  </span>
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {exportWizardOpen ? (
        <BotPackExportPublishModal
          bots={bots}
          canPublishCloud={publishCapability.canPublish}
          accountState={accountState}
          onClose={() => setExportWizardOpen(false)}
          onPublished={async (msg) => {
            setNotice(msg);
            await loadTemplates();
          }}
        />
      ) : null}

      {activeUpdateModal ? (
        <BotPackUpdateMergeModal
          pack={activeUpdateModal.pack}
          plan={activeUpdateModal.plan}
          onClose={() => setActiveUpdateModal(null)}
          onApplied={async () => {
            bumpBotvisEventVersion();
            await loadTemplates();
            setNotice(
              t(
                `Updated "${activeUpdateModal.pack.name}" with 3-way semantic merge & rollback snapshot.`,
                `已完成「${activeUpdateModal.pack.name}」的三路语义合并升级，并自动生成一键回滚快照。`,
              ),
            );
          }}
          onRolledBack={async () => {
            bumpBotvisEventVersion();
            await loadTemplates();
            setNotice(
              t(
                `Rolled back "${activeUpdateModal.pack.name}" successfully.`,
                `已一键回滚「${activeUpdateModal.pack.name}」。`,
              ),
            );
          }}
          onDetached={async () => {
            bumpBotvisEventVersion();
            await loadTemplates();
            setNotice(
              t(
                `Detached "${activeUpdateModal.pack.name}" from upstream.`,
                `已将「${activeUpdateModal.pack.name}」脱离上游转为纯本地维护。`,
              ),
            );
          }}
        />
      ) : null}

      {activeSmokeModal ? (
        <BotPackSmokeTestModal
          packName={activeSmokeModal.packName}
          result={activeSmokeModal.result}
          onClose={() => setActiveSmokeModal(null)}
        />
      ) : null}

      {activeUninstallPlan ? (
        <BotPackUninstallModal
          plan={activeUninstallPlan}
          onClose={() => setActiveUninstallPlan(null)}
          onUninstalled={async () => {
            bumpBotvisEventVersion();
            await loadTemplates();
            setNotice(
              t(
                `Cleanly uninstalled "${activeUninstallPlan.packName}".`,
                `已完成「${activeUninstallPlan.packName}」的引用计数干净卸载。`,
              ),
            );
          }}
        />
      ) : null}
    </div>
  );
}

export default function BotvisBotStoreView() {
  const t = useBotvisText();
  return (
    <BotvisShell section="bot-store" title={t("Bot Store", "Bot 商城")}>
      <BotvisBotStoreContent />
    </BotvisShell>
  );
}
