import { BotSettingsList } from "../components/BotSettingsList.tsx";
import { useCallback, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  CheckCircle2Icon,
  CloudUploadIcon,
  Columns2Icon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FileAudioIcon,
  FileTextIcon,
  FileVideoIcon,
  ImageIcon,
  MessageSquareShareIcon,
  PackageIcon,
  RefreshCwIcon,
  SearchIcon,
  SendIcon,
  SparklesIcon,
  StarIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import type { BotAssetKind, BotAssetRecord, BotAssetStatus, Conversation } from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Textarea } from "~/components/ui/textarea";

import type { BotRosterItem } from "../api.ts";
import { BotvisShell } from "../components/BotvisShell.tsx";
import {
  locateBotvisAssetConversation,
  quoteBotvisAssetInComposer,
  selectBotvisBot,
  selectBotvisConversation,
  setBotvisDraftConversation,
  setBotvisSettingsOpen,
  setBotvisWorkspaceMode,
  useBotvisApi,
  useBotvisRefreshEffect,
  useBotvisStore,
} from "../context/BotvisContext.tsx";
import { useBotvisText } from "../i18n.ts";
import { formatShortTimestamp } from "../sorting.ts";

const KIND_FILTERS: ReadonlyArray<{
  readonly value: "all" | BotAssetKind;
  readonly en: string;
  readonly zh: string;
}> = [
  { value: "all", en: "All", zh: "全部类型" },
  { value: "image", en: "Images", zh: "图片" },
  { value: "video", en: "Videos", zh: "视频" },
  { value: "audio", en: "Audio", zh: "音频" },
  { value: "copy", en: "Copy", zh: "卖点文案" },
  { value: "markdown", en: "Markdown", zh: "文档" },
];

const STATUS_FILTERS: ReadonlyArray<{
  readonly value: "all" | BotAssetStatus;
  readonly en: string;
  readonly zh: string;
}> = [
  { value: "all", en: "All Status", zh: "全部状态" },
  { value: "draft", en: "Draft", zh: "草稿" },
  { value: "starred", en: "Starred", zh: "已标星" },
  { value: "approved", en: "Approved", zh: "已定稿" },
];

function kindIcon(kind: BotAssetKind) {
  switch (kind) {
    case "image":
      return ImageIcon;
    case "video":
      return FileVideoIcon;
    case "audio":
      return FileAudioIcon;
    default:
      return FileTextIcon;
  }
}

export interface BotvisAssetsContentProps {
  readonly embedded?: boolean | undefined;
  readonly lockedBotId?: string | null | undefined;
  readonly bots?: ReadonlyArray<BotRosterItem> | undefined;
  readonly conversations?: ReadonlyArray<Conversation> | undefined;
}

export function BotvisAssetsContent({
  embedded = false,
  lockedBotId = null,
  bots: botsProp,
  conversations: conversationsProp,
}: BotvisAssetsContentProps) {
  const api = useBotvisApi();
  const navigate = useNavigate();
  const t = useBotvisText();
  const store = useBotvisStore();

  const bots = botsProp ?? store.bots;
  const conversations = conversationsProp ?? store.conversations;

  const [assets, setAssets] = useState<BotAssetRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [botFilter, setBotFilter] = useState<string>(lockedBotId ?? "all");
  const [convFilter, setConvFilter] = useState<string>("all");
  const [kindFilter, setKindFilter] = useState<"all" | BotAssetKind>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | BotAssetStatus>("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Selection, Lightbox, Compare, Relay modals
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [previewAsset, setPreviewAsset] = useState<BotAssetRecord | null>(null);
  const [relayAsset, setRelayAsset] = useState<BotAssetRecord | null>(null);
  const [relayTargetBotId, setRelayTargetBotId] = useState<string>("");
  const [relayPrompt, setRelayPrompt] = useState<string>("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const effectiveBotId = lockedBotId ?? (botFilter === "all" ? undefined : botFilter);

  const loadAssets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const items = await api.listAssets({
        botId: effectiveBotId,
        conversationId: convFilter === "all" ? undefined : convFilter,
        kind: kindFilter === "all" ? undefined : kindFilter,
        status: statusFilter === "all" ? undefined : statusFilter,
        q: searchQuery.trim() || undefined,
        limit: 200,
      });
      setAssets(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [api, effectiveBotId, convFilter, kindFilter, statusFilter, searchQuery]);

  useBotvisRefreshEffect(loadAssets);

  const botNameById = useMemo(() => new Map(bots.map((b) => [b.id, b.name] as const)), [bots]);

  const visibleConversations = useMemo(
    () =>
      effectiveBotId ? conversations.filter((c) => c.botId === effectiveBotId) : conversations,
    [conversations, effectiveBotId],
  );

  const compareAssets = useMemo(
    () =>
      compareIds
        .map((id) => assets.find((a) => a.id === id))
        .filter((a): a is BotAssetRecord => Boolean(a)),
    [compareIds, assets],
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleCompare = (asset: BotAssetRecord) => {
    if (asset.kind !== "image") return;
    setCompareIds((prev) => {
      if (prev.includes(asset.id)) {
        return prev.filter((id) => id !== asset.id);
      }
      const next = [...prev.slice(-1), asset.id];
      if (next.length === 2) {
        setCompareOpen(true);
      }
      return next;
    });
  };

  const handleStatusChange = async (asset: BotAssetRecord, nextStatus: BotAssetStatus) => {
    setBusyId(asset.id);
    try {
      const updated = await api.updateAsset(asset.id, { status: nextStatus });
      setAssets((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      if (previewAsset?.id === updated.id) setPreviewAsset(updated);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (asset: BotAssetRecord) => {
    setBusyId(asset.id);
    try {
      await api.deleteAsset(asset.id);
      setAssets((prev) => prev.filter((a) => a.id !== asset.id));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(asset.id);
        return next;
      });
      if (previewAsset?.id === asset.id) setPreviewAsset(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleBatchDownload = async () => {
    if (selectedIds.size === 0) return;
    setBusyId("batch-download");
    setNotice(null);
    try {
      const blob = await api.downloadAssetsBundle([...selectedIds]);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `botvis-assets-${selectedIds.size}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice(
        t(
          `Downloaded ZIP bundle (${selectedIds.size} assets).`,
          `已打包下载 ${selectedIds.size} 个资产。`,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleLocateSource = (asset: BotAssetRecord) => {
    const targetBotId = asset.botId ?? bots[0]?.id ?? null;
    if (!targetBotId) return;
    locateBotvisAssetConversation({
      botId: targetBotId,
      conversationId: asset.conversationId,
      messageId: asset.messageId,
      assetId: asset.id,
      assetTitle: asset.title,
    });
    if (!embedded) {
      void navigate({ to: "/$", params: { _splat: "botvis" } });
    }
  };

  const handleQuoteAndRefine = (asset: BotAssetRecord) => {
    const targetBotId = asset.botId ?? bots[0]?.id ?? null;
    if (!targetBotId) return;
    const draftPrompt = [
      `[引用资产 #${asset.id} · ${asset.title}]`,
      ...(asset.localPath ? [`路径：${asset.localPath}`] : []),
      ...(asset.sourceUrl ? [`链接：${asset.sourceUrl}`] : []),
      `请基于该资产进行二次精修微调（parentAssetId: ${asset.id}）：`,
    ].join("\n");
    quoteBotvisAssetInComposer({
      botId: targetBotId,
      conversationId: asset.conversationId,
      assetId: asset.id,
      draftText: draftPrompt,
    });
    if (!embedded) {
      void navigate({ to: "/$", params: { _splat: "botvis" } });
    }
  };

  const handleConfirmRelay = async () => {
    if (!relayAsset || !relayTargetBotId) return;
    setBusyId(`relay-${relayAsset.id}`);
    setNotice(null);
    try {
      const result = await api.relayAssetToBot(relayAsset.id, {
        targetBotId: relayTargetBotId,
        prompt: relayPrompt.trim() || undefined,
      });
      setRelayAsset(null);
      setRelayPrompt("");
      selectBotvisBot(result.targetBotId);
      setBotvisDraftConversation(result.targetBotId, false);
      selectBotvisConversation(result.targetBotId, result.conversation.id);
      setBotvisSettingsOpen(false);
      setBotvisWorkspaceMode("bot");
      if (!embedded) {
        void navigate({ to: "/$", params: { _splat: "botvis" } });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleFeishuSync = async (asset: BotAssetRecord) => {
    setBusyId(`feishu-${asset.id}`);
    try {
      const updated = await api.requestAssetFeishuSync(asset.id);
      setAssets((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      setNotice(
        updated.feishuSync.note ??
          t("Queued for Feishu sync.", "已标记飞书同步（预留入口已就绪）。"),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className={
        embedded
          ? "flex min-w-0 flex-col gap-4"
          : "mx-auto flex w-full max-w-[1360px] flex-col gap-4 p-4 sm:p-5"
      }
    >
      {/* Header & Bulk Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">
            {t("Asset Hub", "资产中心")}
            <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">
              {assets.length}
            </span>
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t(
              "Auto-collected images, videos, audio stems, copywriting, and Markdown deliverables with full lineage, side-by-side compare, and cross-Bot relay.",
              "自动归集 Bot 产出的图片、视频、音频、卖点文案与 Markdown 文档，支持并排对比、溯源定位、二次精修与跨 Bot 接力。",
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {compareAssets.length > 0 ? (
            <Button
              size="xs"
              variant="outline"
              disabled={compareAssets.length < 2}
              onClick={() => setCompareOpen(true)}
            >
              <Columns2Icon className="size-3.5" />
              <span>
                {t(`Compare (${compareAssets.length}/2)`, `并排对比 (${compareAssets.length}/2)`)}
              </span>
            </Button>
          ) : null}

          {selectedIds.size > 0 ? (
            <Button
              size="xs"
              disabled={busyId === "batch-download"}
              onClick={() => void handleBatchDownload()}
            >
              <PackageIcon className="size-3.5" />
              <span>
                {t(`Download ZIP (${selectedIds.size})`, `批量打包下载 (${selectedIds.size})`)}
              </span>
            </Button>
          ) : null}

          <Button size="xs" variant="outline" disabled={loading} onClick={() => void loadAssets()}>
            <RefreshCwIcon className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>{t("Refresh", "刷新")}</span>
          </Button>
        </div>
      </div>

      {/* Multi-dimensional Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 workspace-card p-3">
        <div className="relative min-w-[180px] flex-1">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            size="sm"
            className="pl-8"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("Search title, tags, model...", "搜索资产标题、标签、模型...")}
          />
        </div>

        {!lockedBotId ? (
          <Select value={botFilter} onValueChange={(v) => setBotFilter(v ?? "all")}>
            <SelectTrigger size="sm" className="w-36">
              <SelectValue>
                {botFilter === "all"
                  ? t("All Bots", "全部 Bot")
                  : (botNameById.get(botFilter) ?? botFilter)}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="start">
              <SelectItem value="all">{t("All Bots", "全部 Bot")}</SelectItem>
              {bots.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : null}

        <Select value={convFilter} onValueChange={(v) => setConvFilter(v ?? "all")}>
          <SelectTrigger size="sm" className="w-40">
            <SelectValue>
              {convFilter === "all"
                ? t("All Conversations", "全部会话")
                : (visibleConversations.find((c) => c.id === convFilter)?.title ?? convFilter)}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="start">
            <SelectItem value="all">{t("All Conversations", "全部会话")}</SelectItem>
            {visibleConversations.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.title}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>

        <div className="flex flex-wrap items-center gap-1">
          {KIND_FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              onClick={() => setKindFilter(item.value)}
              className={`cursor-pointer rounded-md px-2 py-1 text-xs transition-colors ${
                kindFilter === item.value
                  ? "bg-primary font-medium text-primary-foreground"
                  : "bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              {t(item.en, item.zh)}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1 border-l border-border pl-2">
          {STATUS_FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              onClick={() => setStatusFilter(item.value)}
              className={`cursor-pointer rounded-md px-2 py-1 text-xs transition-colors ${
                statusFilter === item.value
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
              }`}
            >
              {t(item.en, item.zh)}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive-foreground">
          {error}
        </div>
      ) : null}

      {notice ? (
        <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-foreground">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
            <XIcon className="size-3.5" />
          </button>
        </div>
      ) : null}

      {/* Asset Grid */}
      {loading && assets.length === 0 ? (
        <div className="py-16 text-center text-xs text-muted-foreground">
          {t("Loading assets...", "正在加载资产中心...")}
        </div>
      ) : assets.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-card/50 py-16 text-center">
          <SparklesIcon className="size-8 text-muted-foreground/50" />
          <div className="text-sm font-medium text-foreground">
            {t("No assets yet", "暂无归集资产")}
          </div>
          <p className="max-w-md text-xs text-muted-foreground">
            {t(
              "Images, videos, audio stems, and e-commerce copywriting generated by your Bots will automatically appear here.",
              "Bot 在对话中通过生图、生视频、视频解析、人声分离或输出结构化电商文案时，会自动登记并展示在这里。",
            )}
          </p>
        </div>
      ) : (
        <BotSettingsList
          items={assets}
          key={JSON.stringify([effectiveBotId, convFilter, kindFilter, statusFilter, searchQuery])}
          className={
            embedded
              ? "grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-4"
              : "grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
          }
        >
          {(asset) => {
            const Icon = kindIcon(asset.kind);
            const isSelected = selectedIds.has(asset.id);
            const isCompared = compareIds.includes(asset.id);
            const mediaSrc = asset.localPath
              ? api.assetContentUrl(asset.id)
              : (asset.sourceUrl ?? null);

            return (
              <div
                key={asset.id}
                className={`flex flex-col overflow-hidden rounded-xl border bg-card transition-colors ${
                  isSelected ? "border-primary ring-1 ring-primary/40" : "border-border"
                }`}
              >
                {/* Preview Surface */}
                <div className="relative flex h-44 items-center justify-center overflow-hidden bg-muted/40">
                  <label className="absolute top-2 left-2 z-10 inline-flex cursor-pointer items-center gap-1 rounded bg-background/85 px-1.5 py-0.5 text-[10px] backdrop-blur-xs">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelect(asset.id)}
                      aria-label={t("Select asset", "选择资产")}
                    />
                    <span>{asset.kind}</span>
                  </label>

                  <div className="absolute top-2 right-2 z-10 flex items-center gap-1">
                    {asset.status === "approved" ? (
                      <Badge variant="success" size="sm">
                        {t("Approved", "已定稿")}
                      </Badge>
                    ) : asset.status === "starred" ? (
                      <Badge variant="warning" size="sm">
                        {t("Starred", "标星")}
                      </Badge>
                    ) : (
                      <Badge variant="secondary" size="sm">
                        {t("Draft", "草稿")}
                      </Badge>
                    )}
                  </div>

                  {asset.kind === "image" && mediaSrc ? (
                    <button
                      type="button"
                      onClick={() => setPreviewAsset(asset)}
                      className="size-full cursor-pointer"
                    >
                      <img
                        src={mediaSrc}
                        alt={asset.title}
                        className="size-full object-cover"
                        loading="lazy"
                      />
                    </button>
                  ) : asset.kind === "video" && mediaSrc ? (
                    <video
                      src={mediaSrc}
                      controls
                      className="size-full object-cover"
                      preload="metadata"
                    />
                  ) : asset.kind === "audio" && mediaSrc ? (
                    <div className="flex w-full flex-col items-center gap-2 px-4">
                      <FileAudioIcon className="size-8 text-primary/70" />
                      <audio src={mediaSrc} controls className="w-full" />
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPreviewAsset(asset)}
                      className="flex size-full cursor-pointer flex-col justify-start p-4 pt-9 text-left hover:bg-muted/60"
                    >
                      <Icon className="mb-1.5 size-4 text-muted-foreground" />
                      <p className="line-clamp-5 wrap-anywhere whitespace-pre-wrap text-[11px] leading-relaxed text-muted-foreground">
                        {asset.contentText ?? asset.previewText ?? asset.title}
                      </p>
                    </button>
                  )}
                </div>

                {/* Metadata & Actions */}
                <div className="flex flex-1 flex-col gap-2 p-3">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-foreground">
                      {asset.title}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                      <span>
                        {asset.botId ? (botNameById.get(asset.botId) ?? asset.botId) : "Botvis"}
                      </span>
                      {asset.modelCode ? <span>· {asset.modelCode}</span> : null}
                      {asset.parentAssetId ? (
                        <span className="text-primary">· {t("Refined", "二创血缘")}</span>
                      ) : null}
                      <span>· {formatShortTimestamp(asset.createdAt)}</span>
                    </div>
                  </div>

                  {/* Quick State Bar */}
                  <div className="mt-auto flex flex-wrap items-center gap-1 border-t border-border/60 pt-2">
                    <Button
                      size="xs"
                      variant={asset.status === "starred" ? "secondary" : "ghost"}
                      disabled={busyId === asset.id}
                      onClick={() =>
                        void handleStatusChange(
                          asset,
                          asset.status === "starred" ? "draft" : "starred",
                        )
                      }
                      aria-label={t("Star", "标星")}
                    >
                      <StarIcon className="size-3" />
                    </Button>
                    <Button
                      size="xs"
                      variant={asset.status === "approved" ? "secondary" : "ghost"}
                      disabled={busyId === asset.id}
                      onClick={() =>
                        void handleStatusChange(
                          asset,
                          asset.status === "approved" ? "draft" : "approved",
                        )
                      }
                      aria-label={t("Approve final", "定稿")}
                    >
                      <CheckCircle2Icon className="size-3" />
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setPreviewAsset(asset)}
                      aria-label={t("Preview", "预览")}
                    >
                      <EyeIcon className="size-3" />
                    </Button>
                    {asset.kind === "image" ? (
                      <Button
                        size="xs"
                        variant={isCompared ? "secondary" : "ghost"}
                        onClick={() => toggleCompare(asset)}
                        aria-label={t("Compare side by side", "加入并排对比")}
                      >
                        <Columns2Icon className="size-3" />
                      </Button>
                    ) : null}
                    <a
                      href={api.assetContentUrl(asset.id, true)}
                      download
                      className="inline-flex h-6 items-center rounded px-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                      aria-label={t("Download", "下载")}
                    >
                      <DownloadIcon className="size-3" />
                    </a>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={busyId === `feishu-${asset.id}`}
                      onClick={() => void handleFeishuSync(asset)}
                      aria-label={
                        asset.feishuSync.status === "pending"
                          ? t("Queued for Feishu sync", "飞书同步已排队")
                          : t("Sync to Feishu (reserved)", "同步飞书（预留入口）")
                      }
                    >
                      <CloudUploadIcon className="size-3" />
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      className="ml-auto text-muted-foreground hover:text-destructive"
                      disabled={busyId === asset.id}
                      onClick={() => void handleDelete(asset)}
                      aria-label={t("Delete", "删除")}
                    >
                      <Trash2Icon className="size-3" />
                    </Button>
                  </div>

                  {/* Lineage & Cross-Bot Relay Bar */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {asset.conversationId ? (
                      <Button
                        size="xs"
                        variant="outline"
                        className="flex-1 text-[11px]"
                        onClick={() => handleLocateSource(asset)}
                      >
                        <MessageSquareShareIcon className="size-3" />
                        <span>{t("Locate Chat", "定位原对话")}</span>
                      </Button>
                    ) : null}
                    <Button
                      size="xs"
                      variant="outline"
                      className="flex-1 text-[11px]"
                      onClick={() => handleQuoteAndRefine(asset)}
                    >
                      <SparklesIcon className="size-3" />
                      <span>{t("Refine", "引用微调")}</span>
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      className="flex-1 text-[11px]"
                      onClick={() => {
                        setRelayAsset(asset);
                        const defaultTarget =
                          bots.find((b) => b.id !== asset.botId)?.id ?? bots[0]?.id ?? "";
                        setRelayTargetBotId(defaultTarget);
                        setRelayPrompt("");
                      }}
                    >
                      <SendIcon className="size-3" />
                      <span>{t("Relay Bot", "发给其他 Bot")}</span>
                    </Button>
                  </div>
                </div>
              </div>
            );
          }}
        </BotSettingsList>
      )}

      {/* Lightbox / Markdown Reader Dialog */}
      <Dialog open={previewAsset !== null} onOpenChange={(open) => !open && setPreviewAsset(null)}>
        <DialogPopup className="max-w-4xl">
          {previewAsset ? (
            <>
              <DialogHeader>
                <DialogTitle>{previewAsset.title}</DialogTitle>
                <DialogDescription>
                  {previewAsset.kind} · {previewAsset.mimeType}
                  {previewAsset.modelCode ? ` · ${previewAsset.modelCode}` : ""}
                  {previewAsset.parentAssetId ? ` · parent: ${previewAsset.parentAssetId}` : ""}
                </DialogDescription>
              </DialogHeader>
              <DialogPanel className="max-h-[65vh] overflow-y-auto scrollbar-gutter-both">
                {previewAsset.kind === "image" ? (
                  <img
                    src={
                      previewAsset.localPath
                        ? api.assetContentUrl(previewAsset.id)
                        : (previewAsset.sourceUrl ?? "")
                    }
                    alt={previewAsset.title}
                    className="mx-auto max-h-[58vh] rounded-lg object-contain"
                  />
                ) : previewAsset.kind === "video" ? (
                  <video
                    src={
                      previewAsset.localPath
                        ? api.assetContentUrl(previewAsset.id)
                        : (previewAsset.sourceUrl ?? "")
                    }
                    controls
                    className="mx-auto max-h-[58vh] w-full rounded-lg"
                  />
                ) : previewAsset.kind === "audio" ? (
                  <audio
                    src={
                      previewAsset.localPath
                        ? api.assetContentUrl(previewAsset.id)
                        : (previewAsset.sourceUrl ?? "")
                    }
                    controls
                    className="w-full"
                  />
                ) : (
                  <pre className="whitespace-pre-wrap wrap-anywhere rounded-lg border border-border bg-muted/40 p-4 font-sans text-xs leading-relaxed text-foreground">
                    {previewAsset.contentText ?? previewAsset.previewText ?? ""}
                  </pre>
                )}
              </DialogPanel>
              <DialogFooter>
                {previewAsset.contentText ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void navigator.clipboard?.writeText(previewAsset.contentText ?? "");
                      setNotice(t("Copied content to clipboard.", "已复制文案内容到剪贴板。"));
                    }}
                  >
                    <CopyIcon className="size-3.5" />
                    <span>{t("Copy Text", "复制全文")}</span>
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleQuoteAndRefine(previewAsset)}
                >
                  <SparklesIcon className="size-3.5" />
                  <span>{t("Quote & Refine", "引用并二次调整")}</span>
                </Button>
                <a
                  href={api.assetContentUrl(previewAsset.id, true)}
                  download
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"
                >
                  <DownloadIcon className="size-3.5" />
                  <span>{t("Download", "下载")}</span>
                </a>
              </DialogFooter>
            </>
          ) : null}
        </DialogPopup>
      </Dialog>

      {/* Side-by-Side Image Compare Dialog */}
      <Dialog open={compareOpen && compareAssets.length >= 2} onOpenChange={setCompareOpen}>
        <DialogPopup className="max-w-5xl">
          <DialogHeader>
            <DialogTitle>{t("Side-by-Side Image Comparison", "图片并排对比")}</DialogTitle>
            <DialogDescription>
              {t(
                "Compare two generated images and approve the winning variant.",
                "对比两张视觉成品，一键定稿胜出版本。",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-4 sm:grid-cols-2">
              {compareAssets.slice(0, 2).map((item) => (
                <div key={item.id} className="space-y-2 rounded-xl border border-border p-3">
                  <img
                    src={item.localPath ? api.assetContentUrl(item.id) : (item.sourceUrl ?? "")}
                    alt={item.title}
                    className="h-72 w-full rounded-lg bg-muted/30 object-contain"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-foreground">
                        {item.title}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {item.modelCode ?? item.kind}
                      </div>
                    </div>
                    <Button
                      size="xs"
                      variant={item.status === "approved" ? "secondary" : "default"}
                      onClick={() => void handleStatusChange(item, "approved")}
                    >
                      <CheckCircle2Icon className="size-3" />
                      <span>{t("Approve", "定稿选它")}</span>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setCompareIds([]);
                setCompareOpen(false);
              }}
            >
              {t("Clear Compare", "清空对比")}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      {/* Cross-Bot Relay Dialog */}
      <Dialog open={relayAsset !== null} onOpenChange={(open) => !open && setRelayAsset(null)}>
        <DialogPopup className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("Relay Asset to Another Bot", "跨 Bot 接力发送资产")}</DialogTitle>
            <DialogDescription>
              {t(
                "Send this asset (for example, a hero product image) to another Bot (such as the E-Commerce Short Video Bot) to continue production with lineage preserved.",
                "将该资产（例如商品视觉主图）接力发送给其他专职 Bot（如带货音视频加工 Bot），保留血缘并继续下游加工。",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-3">
            <div className="grid gap-1">
              <label className="text-xs font-medium text-foreground">
                {t("Target Bot", "目标 Bot")}
              </label>
              <Select value={relayTargetBotId} onValueChange={(v) => setRelayTargetBotId(v ?? "")}>
                <SelectTrigger size="sm">
                  <SelectValue>
                    {botNameById.get(relayTargetBotId) ?? t("Choose Bot", "选择接收 Bot")}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="start">
                  {bots.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <div className="grid gap-1">
              <label className="text-xs font-medium text-foreground">
                {t("Handoff Instruction (optional)", "接力指令（可选）")}
              </label>
              <Textarea
                rows={5}
                value={relayPrompt}
                onChange={(e) => setRelayPrompt(e.target.value)}
                placeholder={t(
                  "e.g. Turn this product hero image into a 5-second 1080p showcase short video with a 15s script.",
                  "例如：基于这张商品主图生成一段 5 秒 1080p 展示短视频，并配一段 15 秒带货口播脚本。",
                )}
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button size="sm" variant="ghost" onClick={() => setRelayAsset(null)}>
              {t("Cancel", "取消")}
            </Button>
            <Button
              size="sm"
              disabled={!relayTargetBotId || busyId !== null}
              onClick={() => void handleConfirmRelay()}
            >
              <SendIcon className="size-3.5" />
              <span>{t("Send & Open Target Bot", "发送并跳转到目标 Bot")}</span>
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}

export default function BotvisAssetsView() {
  const t = useBotvisText();
  return (
    <BotvisShell section="assets" title={t("Asset Hub", "资产中心")}>
      <BotvisAssetsContent />
    </BotvisShell>
  );
}
