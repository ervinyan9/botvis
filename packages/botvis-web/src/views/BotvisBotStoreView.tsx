import { useCallback, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  CheckCircle2Icon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  ShoppingBagIcon,
  SparklesIcon,
  StoreIcon,
} from "lucide-react";
import type { BotTemplate } from "@botvis/contracts";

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

type StoreCategoryFilter = "all" | "ecommerce" | "engineering" | "general";

const CAPABILITY_BADGE_LABELS: Readonly<Record<string, readonly [string, string]>> = {
  "image.generate": ["Image Gen", "官方生图"],
  "video.generate": ["Video Gen", "官方生视频"],
  "video.parse": ["Video Parse", "抖音/YT解析"],
  "audio.vocal_separate": ["Vocal Separate", "人声分离"],
  "model.standard": ["Copy & LLM", "文案推理"],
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

function resolveTemplateCategory(tpl: BotTemplate): Exclude<StoreCategoryFilter, "all"> {
  if (tpl.category === "ecommerce" || tpl.id.startsWith("tpl-ecom-")) return "ecommerce";
  if (tpl.id === "tpl-general-assistant") return "general";
  return "engineering";
}

export function BotvisBotStoreContent() {
  const api = useBotvisApi();
  const navigate = useNavigate();
  const locale = useBotvisLocale();
  const t = useBotvisText();
  const { bots } = useBotvisStore();

  const [templates, setTemplates] = useState<BotTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [category, setCategory] = useState<StoreCategoryFilter>("all");
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.listBotTemplates();
      setTemplates(list);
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
      const cat = resolveTemplateCategory(tpl);
      if (category !== "all" && cat !== category) return false;
      if (!q) return true;
      const zh = TEMPLATE_ZH_FALLBACK[tpl.id];
      const hay = [
        tpl.name,
        tpl.customRoleLabel,
        tpl.description,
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

  const handleInstallTemplate = async (tpl: BotTemplate) => {
    setInstallingId(tpl.id);
    setError(null);
    try {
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
                {t(`${templates.length} Ready-to-Use`, `${templates.length} 款开箱即用`)}
              </Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {t(
                "One-click install curated Bots pre-wired with Botvis official capabilities (image/video/parse/vocal separation) and Asset Hub workflows.",
                "一键启用预置专职 Bot，开箱联动官方生图、生视频、抖音/YouTube 解析、人声分离与资产中心跨 Bot 接力。",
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
            placeholder={t("Search Bot templates...", "搜索 Bot 模板、场景或标签...")}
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
            const isEcommerce = resolveTemplateCategory(tpl) === "ecommerce";
            const installedBotId = existingBotByName.get(title.trim().toLowerCase()) ?? null;

            return (
              <div
                key={tpl.id}
                className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/40"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <BotvisBotAvatar
                        avatar={tpl.avatar}
                        botId={tpl.id}
                        state="idle"
                        size={36}
                        decorative
                      />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-foreground">
                          {title}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <Badge variant={isEcommerce ? "default" : "secondary"} size="sm">
                            {isEcommerce ? (
                              <ShoppingBagIcon className="mr-1 size-3" />
                            ) : (
                              <SparklesIcon className="mr-1 size-3" />
                            )}
                            {roleLabel}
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

                  {tpl.linkedCapabilities && tpl.linkedCapabilities.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {tpl.linkedCapabilities.map((cap) => {
                        const label = CAPABILITY_BADGE_LABELS[cap];
                        return (
                          <span
                            key={cap}
                            className="rounded-md border border-border/70 bg-muted/40 px-1.5 py-0.5 text-[11px] text-muted-foreground"
                          >
                            {label ? t(label[0], label[1]) : cap}
                          </span>
                        );
                      })}
                    </div>
                  ) : null}

                  {tpl.starterPrompts && tpl.starterPrompts.length > 0 ? (
                    <div className="space-y-1 rounded-lg border border-border/60 bg-background/60 p-2.5">
                      <div className="text-[10px] font-medium text-muted-foreground">
                        {t("Starter scenarios", "开箱即用场景")}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {tpl.starterPrompts.map((item) => (
                          <span
                            key={item.label}
                            className="rounded bg-accent/60 px-1.5 py-0.5 text-[11px] text-foreground"
                          >
                            {item.label}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>

                <div className="flex items-center gap-2 border-t border-border/60 pt-3">
                  {installedBotId ? (
                    <Button
                      size="xs"
                      variant="outline"
                      className="flex-1"
                      onClick={() => {
                        selectBotvisBot(installedBotId);
                        setBotvisSettingsOpen(false);
                        setBotvisWorkspaceMode("bot");
                        void navigate({ to: "/$", params: { _splat: "botvis" } });
                      }}
                    >
                      {t("Open Bot", "打开对话")}
                    </Button>
                  ) : null}
                  <Button
                    size="xs"
                    className="flex-1"
                    disabled={installingId !== null}
                    onClick={() => void handleInstallTemplate(tpl)}
                  >
                    <PlusIcon className="size-3.5" />
                    <span>
                      {installingId === tpl.id
                        ? t("Enabling...", "启用中...")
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
