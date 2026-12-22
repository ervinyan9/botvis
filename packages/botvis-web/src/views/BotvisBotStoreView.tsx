import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  BoxesIcon,
  CheckCircle2Icon,
  CpuIcon,
  DownloadIcon,
  ExternalLinkIcon,
  EyeIcon,
  PlayCircleIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  Settings2Icon,
  ShoppingBagIcon,
  StoreIcon,
  TerminalIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import type {
  BotTemplate,
  BotTemplateDependencyCheckResult,
  BotTemplateDependencyInstallResult,
  BotvisAccountState,
  BotvisCapabilityConfigMap,
} from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";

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

type StoreCategoryFilter = "all" | "clusters" | "ecommerce" | "engineering" | "general";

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
  readonly onDeploy: (tpl: BotTemplate) => Promise<void>;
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
  const [checkingDeps, setCheckingDeps] = useState(true);
  const [installingDepId, setInstallingDepId] = useState<string | null>(null);
  const [installingAllDeps, setInstallingAllDeps] = useState(false);
  const [depInstallLogs, setDepInstallLogs] = useState<
    Record<string, BotTemplateDependencyInstallResult>
  >({});

  const zh = locale === "zh" ? TEMPLATE_ZH_FALLBACK[template.id] : undefined;
  const title = zh?.name ?? template.name;
  const roleLabel = zh?.role ?? template.customRoleLabel;
  const description = zh?.description ?? template.description;
  const isCluster = template.kind === "cluster";
  const chapters = template.demoVideo?.chapters ?? [];
  const activeChapter = chapters[activeChapterIdx] ?? chapters[0] ?? null;

  const runDependencyCheck = useCallback(async () => {
    setCheckingDeps(true);
    try {
      const result = await api.checkBotTemplateDependencies(template.id);
      setDepCheck(result);
    } catch {
      setDepCheck(null);
    } finally {
      setCheckingDeps(false);
    }
  }, [api, template.id]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads live dependency diagnostics whenever the inspected template opens
  useEffect(() => {
    let cancelled = false;
    void api
      .checkBotTemplateDependencies(template.id)
      .then((result) => {
        if (!cancelled) setDepCheck(result);
      })
      .catch(() => {
        if (!cancelled) setDepCheck(null);
      })
      .finally(() => {
        if (!cancelled) setCheckingDeps(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, template.id]);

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
        </div>

        {/* Sticky Modal Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/25 px-5 py-3">
          <div className="text-xs text-muted-foreground">
            {depCheck && !depCheck.allRequiredSatisfied ? (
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
              disabled={installingId !== null}
              onClick={() => void onDeploy(template)}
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
  const [accountState, setAccountState] = useState<BotvisAccountState | null>(null);
  const [capabilityConfigs, setCapabilityConfigs] = useState<BotvisCapabilityConfigMap | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [category, setCategory] = useState<StoreCategoryFilter>("all");
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(
    initialDetailTemplateId,
  );

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, accountRes, routingRes] = await Promise.all([
        api.listBotTemplates(),
        api.getAccountState?.().catch(() => null) ?? Promise.resolve(null),
        api.getCapabilitiesConfig?.().catch(() => null) ?? Promise.resolve(null),
      ]);
      setTemplates(list);
      if (accountRes) setAccountState(accountRes);
      if (routingRes) setCapabilityConfigs(routingRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useBotvisRefreshEffect(loadTemplates);

  const existingBotByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const bot of bots) {
      map.set(bot.name.trim().toLowerCase(), bot.id);
    }
    return map;
  }, [bots]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return templates.filter((tpl) => {
      if (category === "clusters") {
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
        zh?.name ?? "",
        zh?.role ?? "",
        zh?.description ?? "",
        ...(tpl.suggestedTags ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [templates, category, query]);

  const selectedTemplate = useMemo(
    () => templates.find((tpl) => tpl.id === selectedTemplateId) ?? null,
    [templates, selectedTemplateId],
  );

  const handleOpenBot = (botId: string) => {
    selectBotvisBot(botId);
    setBotvisSettingsOpen(false);
    setBotvisWorkspaceMode("bot");
    void navigate({ to: "/$", params: { _splat: "botvis" } });
  };

  const handleDeployTemplate = async (tpl: BotTemplate) => {
    setInstallingId(tpl.id);
    setError(null);
    try {
      if (typeof api.installBotTemplate === "function") {
        const installed = await api.installBotTemplate(tpl.id, {
          locale: locale === "zh" ? "zh" : "en",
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
        <Button size="xs" variant="outline" disabled={loading} onClick={() => void loadTemplates()}>
          <RefreshCwIcon className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>{t("Refresh", "刷新")}</span>
        </Button>
      </section>

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-card p-1 text-xs">
          {(
            [
              { value: "all", en: "All Templates", zh: "全部模板" },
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
            const isEcommerce = resolveTemplateCategory(tpl) === "ecommerce";
            const clusterMembers = tpl.clusterMembers ?? [];
            const installedBotId = !isCluster
              ? (existingBotByName.get(title.trim().toLowerCase()) ?? null)
              : null;
            const depCount = tpl.dependencies?.length ?? 0;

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
                          {installedBotId ? (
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
                  <Button
                    size="xs"
                    className="flex-1"
                    disabled={installingId !== null}
                    onClick={() => void handleDeployTemplate(tpl)}
                  >
                    <PlusIcon className="size-3.5" />
                    <span>
                      {installingId === tpl.id
                        ? t("Deploying...", "部署中...")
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
