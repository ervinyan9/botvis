import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2Icon,
  CoinsIcon,
  ExternalLinkIcon,
  GiftIcon,
  KeyRoundIcon,
  LogInIcon,
  LogOutIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SparklesIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import {
  BOTVIS_CAPABILITY_CODES,
  type BotvisAccountState,
  type BotvisByokAuthType,
  type BotvisCapabilityCatalog,
  type BotvisCapabilityChannelMode,
  type BotvisCapabilityCode,
  type BotvisCapabilityConfigMap,
  type BotvisCapabilitySlotConfig,
  type FeishuConnectorConfig,
} from "@botvis/contracts";

import { BotvisAccountQuickStartCard } from "~/components/onboarding/BotvisAccountQuickStartCard";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "~/state/environments";

import {
  openBotvisCreditTopupModal,
  openBotvisWelcomeOnboarding,
  syncBotvisAccountSummary,
  useBotvisApi,
  useBotvisRefreshEffect,
} from "../context/BotvisContext.tsx";
import { CreditPricingGuideCard } from "../components/CreditPricingGuideCard.tsx";
import { CreditTopupPanel } from "../components/CreditTopupPanel.tsx";
import { computeDaysUntilExpiry, isExpiringSoon } from "../components/CreditTopupPanel.logic.ts";
import { OfficialCodexStatusCard } from "../components/OfficialCodexStatusCard.tsx";
import { useBotvisText } from "../i18n.ts";
import { resolveEffectiveUserRole } from "./botStoreRoles.logic.ts";

const CAPABILITY_META: Readonly<
  Record<
    BotvisCapabilityCode,
    {
      readonly titleEn: string;
      readonly titleZh: string;
      readonly descEn: string;
      readonly descZh: string;
      readonly toolName: string;
    }
  >
> = {
  "image.generate": {
    titleEn: "Image Generation",
    titleZh: "图片生成",
    descEn: "Product hero shots, marketing visuals, and posters.",
    descZh: "商品主图、场景图、电商详情视觉与海报生成。",
    toolName: "botvis_generate_image",
  },
  "video.generate": {
    titleEn: "Video Generation",
    titleZh: "视频生成",
    descEn: "Text-to-video and image-to-video short clips.",
    descZh: "文生视频与商品图转带货短视频。",
    toolName: "botvis_generate_video",
  },
  "video.parse": {
    titleEn: "Douyin & YouTube Video Parse",
    titleZh: "抖音 / YouTube 视频解析",
    descEn: "Extract metadata, download URLs, and spoken copy.",
    descZh: "解析爆款视频信息、无水印地址与口播逐字稿。",
    toolName: "botvis_parse_video",
  },
  "audio.vocal_separate": {
    titleEn: "Vocal Separation",
    titleZh: "人声分离",
    descEn: "Separate clean vocals and BGM accompaniment stems.",
    descZh: "分离纯净口播人声与背景音乐伴奏轨道。",
    toolName: "botvis_vocal_separate",
  },
  "audio.tts": {
    titleEn: "Text to Speech (MiniMax / AI Voice)",
    titleZh: "文本转语音（AI 配音）",
    descEn: "Natural voiceover narration via MiniMax Speech-02 or official audio channels.",
    descZh: "使用 MiniMax 等官方语音通道，一键生成自然流畅的口播配音。",
    toolName: "botvis_text_to_speech",
  },
  "audio.voice_clone": {
    titleEn: "Voice Cloning (MiniMax)",
    titleZh: "声音克隆（音色复刻）",
    descEn: "Clone a custom voice from a short clean vocal sample for brand narration.",
    descZh: "上传 10 秒~5 分钟人声样本即可复刻专属主播音色，供配音持续复用。",
    toolName: "botvis_voice_clone",
  },
  "audio.asr": {
    titleEn: "Speech to Text",
    titleZh: "语音转文字",
    descEn: "Transcribe audio recordings or voice clips into clean editable text.",
    descZh: "将口播录音、会议或短视频音频一键转为可编辑文字稿。",
    toolName: "botvis_speech_to_text",
  },
  "model.standard": {
    titleEn: "Standard Model Capability",
    titleZh: "标准模型能力",
    descEn: "General text/multimodal capability channel.",
    descZh: "通用文本与多模态能力通道。",
    toolName: "model.standard",
  },
  "ecommerce.white_background": {
    titleEn: "E-Commerce White Background",
    titleZh: "电商白底图生成",
    descEn: "Clean studio white-background product cutouts.",
    descZh: "商品一键抠图与高质感棚拍白底主图生成。",
    toolName: "ecommerce.white_background",
  },
  "ecommerce.pose_change": {
    titleEn: "E-Commerce Model Pose Change",
    titleZh: "电商模特换姿",
    descEn: "Swap product/apparel model poses while preserving garment details.",
    descZh: "保持服装与商品细节一致的模特多姿势生成。",
    toolName: "ecommerce.pose_change",
  },
};

interface SlotDraftState {
  mode: BotvisCapabilityChannelMode;
  gatewayModel: string;
  gatewayResolution: string;
  gatewayDuration: string;
  byokBaseUrl: string;
  byokModel: string;
  byokEndpointPath: string;
  byokAuthType: BotvisByokAuthType;
  byokAuthHeaderName: string;
  byokApiKeyInput: string;
  byokDefaultResolution: string;
  byokDefaultDuration: string;
}

function slotToDraft(slot: BotvisCapabilitySlotConfig): SlotDraftState {
  return {
    mode: slot.mode,
    gatewayModel: slot.gatewayModel ?? "",
    gatewayResolution: slot.gatewayResolution ?? "",
    gatewayDuration:
      slot.gatewayDuration !== null && slot.gatewayDuration !== undefined
        ? String(slot.gatewayDuration)
        : "",
    byokBaseUrl: slot.byok.baseUrl,
    byokModel: slot.byok.model,
    byokEndpointPath: slot.byok.endpointPath ?? "",
    byokAuthType: slot.byok.authType,
    byokAuthHeaderName: slot.byok.authHeaderName ?? "",
    byokApiKeyInput: "",
    byokDefaultResolution: slot.byok.defaultResolution ?? "",
    byokDefaultDuration:
      slot.byok.defaultDuration !== null && slot.byok.defaultDuration !== undefined
        ? String(slot.byok.defaultDuration)
        : "",
  };
}

export function BotvisAccountGatewaySettingsPage() {
  const api = useBotvisApi();
  const t = useBotvisText();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const providersByEnvironment = useEnvironmentProviders();
  const serverConfigs = useServerConfigs();
  const primaryProviders =
    primaryEnvironmentId !== null ? providersByEnvironment.get(primaryEnvironmentId) : undefined;
  const primaryServerConfig =
    primaryEnvironmentId !== null ? (serverConfigs.get(primaryEnvironmentId) ?? null) : null;

  const [account, setAccount] = useState<BotvisAccountState | null>(null);
  const [catalog, setCatalog] = useState<BotvisCapabilityCatalog | null>(null);
  const [config, setConfig] = useState<BotvisCapabilityConfigMap | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<BotvisCapabilityCode, SlotDraftState>>>({});
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  // OAuth & API Key connect inputs
  const [pendingOAuthState, setPendingOAuthState] = useState<string | null>(null);
  const [manualCallbackUrl, setManualCallbackUrl] = useState("");
  const [personalApiKey, setPersonalApiKey] = useState("");
  const [showApiKeyBox, setShowApiKeyBox] = useState(false);

  // B6: Feishu Open API Connector settings
  const [feishuCfg, setFeishuCfg] = useState<FeishuConnectorConfig | null>(null);
  const [feishuAuthMode, setFeishuAuthMode] = useState<"app_credentials" | "oauth">(
    "app_credentials",
  );
  const [feishuAppId, setFeishuAppId] = useState("");
  const [feishuAppSecret, setFeishuAppSecret] = useState("");
  const [feishuTargetType, setFeishuTargetType] = useState<"bitable" | "docx">("bitable");
  const [feishuAppToken, setFeishuAppToken] = useState("");
  const [feishuTableId, setFeishuTableId] = useState("");
  const [feishuDocToken, setFeishuDocToken] = useState("");
  const [feishuOAuthCallback, setFeishuOAuthCallback] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [acct, catRes, feishuRes] = await Promise.all([
        api.getAccountState(),
        api.getCapabilitiesCatalog(),
        api.getFeishuConnectorConfig?.().catch(() => null) ?? Promise.resolve(null),
      ]);
      if (feishuRes) {
        setFeishuCfg(feishuRes);
        setFeishuAuthMode(feishuRes.authMode);
        setFeishuAppId(feishuRes.appId);
        setFeishuTargetType(feishuRes.targetType);
        setFeishuAppToken(feishuRes.appToken);
        setFeishuTableId(feishuRes.tableId);
        setFeishuDocToken(feishuRes.docToken);
      }
      setAccount(acct);
      syncBotvisAccountSummary(acct);
      setCatalog(catRes.catalog);
      setConfig(catRes.config);
      const nextDrafts: Partial<Record<BotvisCapabilityCode, SlotDraftState>> = {};
      for (const code of BOTVIS_CAPABILITY_CODES) {
        nextDrafts[code] = slotToDraft(catRes.config.slots[code]);
      }
      setDrafts(nextDrafts);
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLoading(false);
    }
  }, [api]);

  useBotvisRefreshEffect(loadAll);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls local loopback OAuth completion until browser callback finishes
  useEffect(() => {
    if (!pendingOAuthState) return;
    const timer = window.setInterval(() => {
      void api
        .getAccountState()
        .then((fresh) => {
          if (fresh.connected) {
            setAccount(fresh);
            syncBotvisAccountSummary(fresh);
            setPendingOAuthState(null);
            setNotice({
              kind: "ok",
              text: t(
                "Signed in to Botvis! Your 500 free credits are synced and your official smart engine is getting ready.",
                "登录成功！500 体验积分已同步，正在为您自动配置官方默认智能引擎...",
              ),
            });
            void api.setupOfficialCodex({ autoInstall: true, setAsDefault: true }).catch(() => {});
          }
        })
        .catch(() => {});
    }, 2000);
    return () => window.clearInterval(timer);
  }, [api, pendingOAuthState, t]);

  const handleStartOAuth = async () => {
    setBusyAction("oauth-start");
    setNotice(null);
    try {
      const started = await api.startDesktopOAuth();
      setPendingOAuthState(started.state);
      window.open(started.authorizeUrl, "_blank", "noopener,noreferrer");
      setNotice({
        kind: "ok",
        text: t(
          "Browser opened for Botvis OAuth + PKCE login. Complete sign-in in browser and return here.",
          "已拉起浏览器前往 Botvis 官网完成 OAuth + PKCE 授权，完成后会自动同步登录状态。",
        ),
      });
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveFeishuConfig = async () => {
    setBusyAction("feishu-save");
    setNotice(null);
    try {
      const next = await api.updateFeishuConnectorConfig({
        authMode: feishuAuthMode,
        appId: feishuAppId,
        ...(feishuAppSecret.trim() ? { appSecret: feishuAppSecret.trim() } : {}),
        targetType: feishuTargetType,
        appToken: feishuAppToken,
        tableId: feishuTableId,
        docToken: feishuDocToken,
      });
      setFeishuCfg(next);
      setFeishuAppSecret("");
      setNotice({
        kind: "ok",
        text: t(
          "Saved Feishu connector config (credentials encrypted in Secret Vault).",
          "已保存飞书连接器配置（App Secret 已加密存入 Secret Vault）。",
        ),
      });
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartFeishuOAuth = async () => {
    setBusyAction("feishu-oauth");
    setNotice(null);
    try {
      const res = await api.startFeishuOAuth();
      window.open(res.authorizeUrl, "_blank", "noopener,noreferrer");
      setNotice({
        kind: "ok",
        text: t(
          "Opened Feishu OAuth relay in browser. Paste callback URL below if it did not auto-return.",
          "已在浏览器打开飞书 OAuth 授权中转页，授权完成后可粘贴回调链接完成绑定。",
        ),
      });
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCompleteFeishuOAuth = async () => {
    if (!feishuOAuthCallback.trim()) return;
    setBusyAction("feishu-oauth-complete");
    setNotice(null);
    try {
      const next = await api.completeFeishuOAuth({ callbackUrl: feishuOAuthCallback.trim() });
      setFeishuCfg(next);
      setFeishuOAuthCallback("");
      setNotice({
        kind: "ok",
        text: t(
          "Feishu OAuth token saved to Secret Vault.",
          "飞书 OAuth Token 已加密保存至 Secret Vault。",
        ),
      });
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCompleteManualCallback = async () => {
    if (!manualCallbackUrl.trim()) return;
    setBusyAction("oauth-complete");
    setNotice(null);
    try {
      const next = await api.completeDesktopOAuth({ callbackUrl: manualCallbackUrl.trim() });
      setAccount(next);
      syncBotvisAccountSummary(next);
      setPendingOAuthState(null);
      setManualCallbackUrl("");
      setNotice({
        kind: "ok",
        text: t(
          "Signed in successfully! Your 500 trial credits are synced and the official engine is ready.",
          "登录成功！您的账号凭证已加密保存，500 体验积分已同步并正在开启官方智能引擎。",
        ),
      });
      void api.setupOfficialCodex({ autoInstall: true, setAsDefault: true }).catch(() => {});
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnectApiKey = async () => {
    if (!personalApiKey.trim()) return;
    setBusyAction("api-key");
    setNotice(null);
    try {
      const next = await api.connectAccountApiKey(personalApiKey.trim());
      setAccount(next);
      setPersonalApiKey("");
      setShowApiKeyBox(false);
      setNotice({
        kind: "ok",
        text: t("Connected with personal API key.", "已使用个人 API Key 成功连接官方连接器。"),
      });
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefreshWallet = async () => {
    setBusyAction("refresh-wallet");
    setNotice(null);
    try {
      const next = await api.refreshAccountWallet();
      setAccount(next);
      syncBotvisAccountSummary(next);
      setNotice({
        kind: "ok",
        text: t("Wallet balance synced.", "积分余额已同步。"),
      });
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleLogout = async () => {
    setBusyAction("logout");
    setNotice(null);
    try {
      const next = await api.logoutAccount();
      setAccount(next);
      syncBotvisAccountSummary(next);
      setNotice({
        kind: "ok",
        text: t(
          "Signed out and purged local connector tokens.",
          "已安全退出并清除本地连接器令牌。",
        ),
      });
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveSlot = async (capability: BotvisCapabilityCode, clearApiKey = false) => {
    const draft = drafts[capability];
    if (!draft) return;
    setBusyAction(`save-${capability}`);
    setNotice(null);
    try {
      const nextConfig = await api.updateCapabilitySlotConfig({
        capability,
        mode: draft.mode,
        gatewayModel: draft.gatewayModel || null,
        gatewayResolution: draft.gatewayResolution || null,
        gatewayDuration: draft.gatewayDuration ? Number(draft.gatewayDuration) : null,
        byok: {
          baseUrl: draft.byokBaseUrl,
          model: draft.byokModel,
          endpointPath: draft.byokEndpointPath || null,
          authType: draft.byokAuthType,
          authHeaderName: draft.byokAuthHeaderName || null,
          defaultResolution: draft.byokDefaultResolution || null,
          defaultDuration: draft.byokDefaultDuration ? Number(draft.byokDefaultDuration) : null,
          ...(draft.byokApiKeyInput.trim() ? { apiKey: draft.byokApiKeyInput.trim() } : {}),
          ...(clearApiKey ? { clearApiKey: true } : {}),
        },
      });
      setConfig(nextConfig);
      setDrafts((prev) => ({
        ...prev,
        [capability]: slotToDraft(nextConfig.slots[capability]),
      }));
      setNotice({
        kind: "ok",
        text: t(
          `Saved ${CAPABILITY_META[capability].titleEn} channel settings.`,
          `已保存「${CAPABILITY_META[capability].titleZh}」通道配置。`,
        ),
      });
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const updateDraft = (capability: BotvisCapabilityCode, patch: Partial<SlotDraftState>) => {
    setDrafts((prev) => {
      const base = prev[capability] ?? (config ? slotToDraft(config.slots[capability]) : undefined);
      if (!base) return prev;
      return { ...prev, [capability]: { ...base, ...patch } };
    });
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-6 py-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold tracking-tight text-foreground">
            {t("Account", "账号")}
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {t(
              "Manage your Botvis account, credit balance, and top-up packages. Sign in once to use AI chat, product visuals, video analysis, and vocal separation out of the box.",
              "管理您的 Botvis 账号、可用积分与充值套餐。登录后即可开箱使用智能对话、商品主图/白底图、模特换姿与视频解析。",
            )}
          </p>
        </div>
        <Button size="xs" variant="outline" disabled={loading} onClick={() => void loadAll()}>
          <RefreshCwIcon className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>{t("Refresh", "刷新数据")}</span>
        </Button>
      </div>

      {notice ? (
        <div
          className={`rounded-lg border px-3.5 py-2.5 text-xs ${
            notice.kind === "error"
              ? "border-destructive/35 bg-destructive/10 text-destructive-foreground"
              : "border-emerald-500/30 bg-emerald-500/10 text-foreground"
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {/* 1. Botvis Unified Account Card */}
      <section className="workspace-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            {account?.connected && account.user?.avatarUrl ? (
              <img
                src={account.user.avatarUrl}
                alt={account.user.name}
                className="size-10 rounded-full border border-border object-cover"
              />
            ) : (
              <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <SparklesIcon className="size-5" />
              </div>
            )}
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-foreground">
                  {account?.connected
                    ? (account.user?.name ?? t("Botvis Account", "Botvis 账号"))
                    : t("Sign in to Botvis", "登录 Botvis 官方账号")}
                </h2>
                <Badge variant={account?.connected ? "success" : "secondary"} size="sm">
                  {account?.connected
                    ? account.authType === "personal_api_key"
                      ? t("API Key Connected", "API Key 已连接")
                      : t("OAuth Connected", "已登录")
                    : t("Not signed in", "未登录")}
                </Badge>
                {account?.connected ? (
                  <Badge
                    data-account-role-badge=""
                    variant={
                      resolveEffectiveUserRole(account) === "admin"
                        ? "default"
                        : resolveEffectiveUserRole(account) === "developer"
                          ? "info"
                          : "outline"
                    }
                    size="sm"
                  >
                    {resolveEffectiveUserRole(account) === "admin"
                      ? t("👑 Official Admin", "👑 官方管理员")
                      : resolveEffectiveUserRole(account) === "developer"
                        ? t("🟦 Certified Developer", "🟦 认证开发者")
                        : t("Standard User", "普通用户")}
                  </Badge>
                ) : null}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {account?.connected
                  ? (account.user?.email ??
                    t("Botvis official cloud connected", "已连接 Botvis 官方云端服务"))
                  : t(
                      "Sign in safely via your browser to claim 500 free trial credits and sync across devices.",
                      "通过官网安全快捷登录，即享 500 体验积分并实时同步您的账户余额。",
                    )}
              </p>
              {account?.connected && resolveEffectiveUserRole(account) === "user" ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                  {account.developerApplication?.status === "pending" ? (
                    <Badge variant="warning" size="sm">
                      {t("Developer Application: Pending Review", "认证开发者申请：审核中")}
                    </Badge>
                  ) : account.developerApplication?.status === "rejected" ? (
                    <Badge variant="error" size="sm">
                      {t(
                        `Developer Application Rejected${account.developerApplication.reviewNote ? `: ${account.developerApplication.reviewNote}` : ""}`,
                        `认证开发者申请已驳回${account.developerApplication.reviewNote ? `：${account.developerApplication.reviewNote}` : ""}`,
                      )}
                    </Badge>
                  ) : null}
                  <a
                    href={account.developerApplyUrl || `${account.webUrl}/account`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    <span>
                      {t(
                        "Apply to become a Certified Developer on /account",
                        "前往官网 /account 申请认证开发者（解锁商城上架权限）",
                      )}
                    </span>
                    <ExternalLinkIcon className="size-3" />
                  </a>
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {account?.connected ? (
              <>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busyAction !== null}
                  onClick={() => void handleRefreshWallet()}
                >
                  <RefreshCwIcon
                    className={`size-3.5 ${busyAction === "refresh-wallet" ? "animate-spin" : ""}`}
                  />
                  <span>{t("Refresh Balance", "刷新余额")}</span>
                </Button>
                <Button size="xs" onClick={() => openBotvisCreditTopupModal()}>
                  <CoinsIcon className="size-3.5" />
                  <span>{t("Top up Credits", "立即充值积分")}</span>
                </Button>
                <a
                  href={account.rechargeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs text-foreground hover:bg-accent"
                >
                  <span>{t("Web /credits", "官网积分页")}</span>
                  <ExternalLinkIcon className="size-3" />
                </a>
                <a
                  href={account.sessionsManageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs text-foreground hover:bg-accent"
                >
                  <span>{t("Manage Devices", "管理设备")}</span>
                  <ExternalLinkIcon className="size-3" />
                </a>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busyAction !== null}
                  onClick={() => void handleLogout()}
                >
                  <LogOutIcon className="size-3.5" />
                  <span>{t("Sign Out", "退出登录")}</span>
                </Button>
              </>
            ) : (
              <>
                <Button size="sm" onClick={() => openBotvisWelcomeOnboarding()} className="gap-1.5">
                  <GiftIcon className="size-4" />
                  <span>{t("Sign in · Get 500 Credits (¥5)", "登录领 500 积分（¥5）")}</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyAction !== null}
                  onClick={() => void handleStartOAuth()}
                >
                  <LogInIcon className="size-4" />
                  <span>{t("Browser OAuth", "官网授权登录")}</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShowApiKeyBox((prev) => !prev)}
                >
                  <KeyRoundIcon className="size-3.5" />
                  <span>{t("Use Personal API Key", "使用个人 API Key")}</span>
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Wallet stats (single source of truth on Account page) */}
        {account?.connected && account.wallet ? (
          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border/70 pt-4 sm:grid-cols-4">
            <div className="rounded-lg border border-border/60 bg-background/70 p-3">
              <div className="text-[11px] text-muted-foreground">
                {t("Available Credits", "当前可用积分")}
              </div>
              <div
                data-testid="account-wallet-balance"
                className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground"
              >
                {account.wallet.balanceCredits.toLocaleString()}
              </div>
            </div>
            <div className="rounded-lg border border-border/60 bg-background/70 p-3">
              <div className="text-[11px] text-muted-foreground">
                {t("Frozen (In Flight)", "冻结中积分")}
              </div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
                {account.wallet.frozenCredits.toLocaleString()}
              </div>
            </div>
            <div className="rounded-lg border border-border/60 bg-background/70 p-3">
              <div className="text-[11px] text-muted-foreground">
                {t("Spent Today", "今日已消耗")}
              </div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
                {account.wallet.spentTodayCredits.toLocaleString()}
              </div>
            </div>
            <div className="rounded-lg border border-border/60 bg-background/70 p-3">
              <div className="text-[11px] text-muted-foreground">
                {account.wallet.nextExpiring
                  ? t("Next Expiring", "最近即将到期")
                  : t("Balance Validity", "余额有效期")}
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                {account.wallet.nextExpiring ? (
                  <span
                    className={
                      isExpiringSoon(account.wallet.nextExpiring.expiresAt)
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-foreground"
                    }
                  >
                    {account.wallet.nextExpiring.credits.toLocaleString()} {t("pts", "积分")} ·{" "}
                    {computeDaysUntilExpiry(account.wallet.nextExpiring.expiresAt)}
                    {t("d", "天")}
                  </span>
                ) : (
                  <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    {t("Unified · Never expires", "统一余额 · 长期有效")}
                  </span>
                )}
              </div>
            </div>
          </div>
        ) : null}

        {/* Manual OAuth callback paste fallback */}
        {pendingOAuthState ? (
          <div className="mt-4 space-y-2 rounded-lg border border-primary/25 bg-primary/5 p-3">
            <div className="text-xs font-medium text-foreground">
              {t(
                "Waiting for browser callback... If your browser returned a botvis:// URL, paste it below:",
                "正在等待浏览器自动回调... 若浏览器未自动回跳，可粘贴 botvis:// 回调链接手动完成：",
              )}
            </div>
            <div className="flex gap-2">
              <Input
                size="sm"
                font="mono"
                value={manualCallbackUrl}
                onChange={(e) => setManualCallbackUrl(e.target.value)}
                placeholder="botvis://auth/callback?code=...&state=..."
              />
              <Button
                size="sm"
                disabled={!manualCallbackUrl.trim() || busyAction !== null}
                onClick={() => void handleCompleteManualCallback()}
              >
                {t("Complete", "完成授权")}
              </Button>
            </div>
          </div>
        ) : null}

        {/* Personal API Key quick connect */}
        {!account?.connected && showApiKeyBox ? (
          <div className="mt-4 space-y-2 rounded-lg border border-border bg-muted/30 p-3">
            <div className="text-xs font-medium text-foreground">
              {t(
                "Connect with Botvis Personal API Key (sk-... or bvk_live_...)",
                "使用 Botvis 个人 API Key（sk-... 或 bvk_live_...）连接",
              )}
            </div>
            <div className="flex gap-2">
              <Input
                size="sm"
                type="password"
                font="mono"
                value={personalApiKey}
                onChange={(e) => setPersonalApiKey(e.target.value)}
                placeholder="sk-... / bvk_live_..."
              />
              <Button
                size="sm"
                disabled={!personalApiKey.trim() || busyAction !== null}
                onClick={() => void handleConnectApiKey()}
              >
                {t("Connect", "连接")}
              </Button>
            </div>
          </div>
        ) : null}

        {/* Security isolation statement */}
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-[11px] text-muted-foreground">
          <ShieldCheckIcon className="size-4 shrink-0 text-emerald-500" />
          <span>
            {t(
              "Privacy & Security: Your account credentials and keys are encrypted on your device and never shared with chat history or third-party tools.",
              "隐私安全保护：您的账号凭证与自定义密钥仅加密保存在您的本机，绝不会泄露给聊天内容或第三方工具，安心使用。",
            )}
          </span>
        </div>
      </section>

      {/* 1.5. In-App Credit Packages (Top) & Credit Batch Expiry Details (Below) */}
      <section className="rounded-xl border border-border bg-card p-5">
        <CreditTopupPanel
          account={account}
          showWalletSummary={false}
          onAccountUpdated={(next) => {
            setAccount(next);
            syncBotvisAccountSummary(next);
          }}
        />
      </section>

      {/* 1.6. Built-in 4-Category Credit Usage & Pricing Guide */}
      <CreditPricingGuideCard catalog={catalog} />

      {/* 1.8. Official Default Codex CLI Auto-Detection & Isolated Setup */}
      <OfficialCodexStatusCard account={account} />

      {/* 2. Coding Agents (Codex & Claude Code) with isolated sessions */}
      {account?.connected && primaryEnvironmentId !== null ? (
        <BotvisAccountQuickStartCard
          environmentId={primaryEnvironmentId}
          providers={primaryProviders}
          serverConfig={primaryServerConfig}
          compact
        />
      ) : null}

      {/* 3. Capability Channels & BYOK Dual-Mode Configurator */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SlidersHorizontalIcon className="size-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold text-foreground">
              {t("Connectors & BYOK Routing", "连接器与 BYOK 双模式配置")}
            </h2>
          </div>
          <div className="text-[11px] text-muted-foreground">
            {catalog?.error
              ? t(
                  `Connector catalog notice: ${catalog.error}`,
                  `连接器目录同步提示：${catalog.error}`,
                )
              : t(
                  `Official Connector: ${catalog?.gatewayUrl ?? account?.gatewayUrl ?? "https://tokenapi.youidian.com"} · 1 CNY = ${catalog?.baseCreditsPerCny ?? 100} credits`,
                  `官方连接器：${catalog?.gatewayUrl ?? account?.gatewayUrl ?? "https://tokenapi.youidian.com"} · 1 元 = ${catalog?.baseCreditsPerCny ?? 100} 积分`,
                )}
          </div>
        </div>

        <div className="grid gap-3">
          {BOTVIS_CAPABILITY_CODES.map((capability) => {
            const meta = CAPABILITY_META[capability];
            const slot = config?.slots[capability];
            const draft = drafts[capability];
            if (!slot || !draft) return null;

            const catalogItem = catalog?.capabilities.find((c) => c.code === capability) ?? null;
            const selectedModelInfo =
              catalogItem?.models.find(
                (m) => m.code === (draft.gatewayModel || catalogItem.defaultModelCode),
              ) ?? catalogItem?.models[0];

            return (
              <div key={capability} className="workspace-card p-4 transition-colors">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">
                        {t(meta.titleEn, meta.titleZh)}
                      </span>
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                        {meta.toolName}
                      </code>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {t(meta.descEn, meta.descZh)}
                    </p>
                  </div>

                  {/* Mode Switcher */}
                  <div className="inline-flex rounded-lg border border-border bg-background p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => updateDraft(capability, { mode: "gateway" })}
                      className={`cursor-pointer rounded-md px-2.5 py-1 transition-colors ${
                        draft.mode === "gateway"
                          ? "bg-primary font-medium text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {t("Official Connector", "官方积分连接器")}
                    </button>
                    <button
                      type="button"
                      onClick={() => updateDraft(capability, { mode: "byok" })}
                      className={`cursor-pointer rounded-md px-2.5 py-1 transition-colors ${
                        draft.mode === "byok"
                          ? "bg-primary font-medium text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {t("Custom API Key (BYOK)", "自定义 BYOK")}
                    </button>
                  </div>
                </div>

                {draft.mode === "gateway" ? (
                  <div className="mt-4 grid gap-3 border-t border-border/60 pt-3 sm:grid-cols-3">
                    <div className="grid gap-1">
                      <label className="text-[11px] font-medium text-muted-foreground">
                        {t("Model", "默认模型")}
                      </label>
                      {catalogItem && catalogItem.models.length > 0 ? (
                        <Select
                          value={draft.gatewayModel || "__default__"}
                          onValueChange={(val) =>
                            updateDraft(capability, {
                              gatewayModel: val === "__default__" || !val ? "" : val,
                            })
                          }
                        >
                          <SelectTrigger size="sm">
                            <SelectValue>
                              {draft.gatewayModel
                                ? (catalogItem.models.find((m) => m.code === draft.gatewayModel)
                                    ?.displayName ?? draft.gatewayModel)
                                : t(
                                    `Connector default (${catalogItem.defaultModelCode ?? "auto"})`,
                                    `跟随连接器默认（${catalogItem.defaultModelCode ?? "自动"}）`,
                                  )}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectPopup align="start">
                            <SelectItem value="__default__">
                              {t("Connector default", "跟随连接器默认")}
                            </SelectItem>
                            {catalogItem.models.map((m) => (
                              <SelectItem key={m.code} value={m.code}>
                                {m.displayName} ({m.estimatedCredits} {t("credits", "积分")})
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                      ) : (
                        <Input
                          size="sm"
                          value={draft.gatewayModel}
                          onChange={(e) =>
                            updateDraft(capability, { gatewayModel: e.target.value })
                          }
                          placeholder={t("Auto (connector default)", "留空使用连接器默认")}
                        />
                      )}
                    </div>

                    <div className="grid gap-1">
                      <label className="text-[11px] font-medium text-muted-foreground">
                        {t("Default Resolution", "默认分辨率")}
                      </label>
                      {selectedModelInfo && selectedModelInfo.supportedResolutions.length > 0 ? (
                        <Select
                          value={draft.gatewayResolution || "__default__"}
                          onValueChange={(val) =>
                            updateDraft(capability, {
                              gatewayResolution: val === "__default__" || !val ? "" : val,
                            })
                          }
                        >
                          <SelectTrigger size="sm">
                            <SelectValue>
                              {draft.gatewayResolution ||
                                t(
                                  `Default (${selectedModelInfo.defaultResolution ?? "auto"})`,
                                  `默认（${selectedModelInfo.defaultResolution ?? "自动"}）`,
                                )}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectPopup align="start">
                            <SelectItem value="__default__">
                              {t("Model default", "跟随模型默认")}
                            </SelectItem>
                            {selectedModelInfo.supportedResolutions.map((res) => (
                              <SelectItem key={res} value={res}>
                                {res}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                      ) : (
                        <Input
                          size="sm"
                          value={draft.gatewayResolution}
                          onChange={(e) =>
                            updateDraft(capability, { gatewayResolution: e.target.value })
                          }
                          placeholder={selectedModelInfo?.defaultResolution ?? "1024x1024 / 1080p"}
                        />
                      )}
                    </div>

                    <div className="flex flex-col justify-between gap-1">
                      <div className="text-[11px] font-medium text-muted-foreground">
                        {t("Estimated Cost", "预估扣积分")}
                      </div>
                      <div className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs">
                        <span className="font-mono font-semibold tabular-nums text-foreground">
                          {selectedModelInfo
                            ? `${selectedModelInfo.estimatedCredits} ${t("credits/call", "积分/次")}`
                            : t("Synced on connect", "连接后同步")}
                        </span>
                        <Button
                          size="xs"
                          disabled={busyAction !== null}
                          onClick={() => void handleSaveSlot(capability)}
                        >
                          {t("Save", "保存")}
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 space-y-3 border-t border-border/60 pt-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="grid gap-1">
                        <label className="text-[11px] font-medium text-muted-foreground">
                          {t(
                            "Base URL (never routes via official connector)",
                            "Base URL（直连不走官方连接器）",
                          )}
                        </label>
                        <Input
                          size="sm"
                          font="mono"
                          value={draft.byokBaseUrl}
                          onChange={(e) => updateDraft(capability, { byokBaseUrl: e.target.value })}
                          placeholder="https://api.example.com"
                        />
                      </div>
                      <div className="grid gap-1">
                        <label className="text-[11px] font-medium text-muted-foreground">
                          {t("Model Name", "模型名称")}
                        </label>
                        <Input
                          size="sm"
                          font="mono"
                          value={draft.byokModel}
                          onChange={(e) => updateDraft(capability, { byokModel: e.target.value })}
                          placeholder="gpt-image-1 / flux-pro / kling-v2"
                        />
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="grid gap-1 sm:col-span-2">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-medium text-muted-foreground">
                            {t(
                              "API Key (stored encrypted in Vault)",
                              "API Key（加密存入本地密钥库）",
                            )}
                          </label>
                          {slot.byok.hasApiKey ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-500">
                              <CheckCircle2Icon className="size-3" />
                              {t("Saved in Vault", "已加密保存")}
                            </span>
                          ) : null}
                        </div>
                        <Input
                          size="sm"
                          type="password"
                          font="mono"
                          value={draft.byokApiKeyInput}
                          onChange={(e) =>
                            updateDraft(capability, { byokApiKeyInput: e.target.value })
                          }
                          placeholder={
                            slot.byok.hasApiKey
                              ? t("Leave blank to keep existing key", "留空保持已保存的密钥")
                              : "sk-..."
                          }
                        />
                      </div>

                      <div className="grid gap-1">
                        <label className="text-[11px] font-medium text-muted-foreground">
                          {t("Auth Mode", "鉴权方式")}
                        </label>
                        <Select
                          value={draft.byokAuthType}
                          onValueChange={(val) => {
                            if (
                              val === "bearer" ||
                              val === "header" ||
                              val === "query" ||
                              val === "none"
                            ) {
                              updateDraft(capability, { byokAuthType: val });
                            }
                          }}
                        >
                          <SelectTrigger size="sm">
                            <SelectValue>{draft.byokAuthType}</SelectValue>
                          </SelectTrigger>
                          <SelectPopup align="start">
                            <SelectItem value="bearer">Bearer Token</SelectItem>
                            <SelectItem value="header">Custom Header</SelectItem>
                            <SelectItem value="query">Query Param</SelectItem>
                            <SelectItem value="none">None</SelectItem>
                          </SelectPopup>
                        </Select>
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="grid gap-1">
                        <label className="text-[11px] font-medium text-muted-foreground">
                          {t("Endpoint Path (optional)", "接口路径（可选）")}
                        </label>
                        <Input
                          size="sm"
                          font="mono"
                          value={draft.byokEndpointPath}
                          onChange={(e) =>
                            updateDraft(capability, { byokEndpointPath: e.target.value })
                          }
                          placeholder="/v1/images/generations"
                        />
                      </div>
                      <div className="grid gap-1">
                        <label className="text-[11px] font-medium text-muted-foreground">
                          {t("Default Resolution", "默认分辨率")}
                        </label>
                        <Input
                          size="sm"
                          value={draft.byokDefaultResolution}
                          onChange={(e) =>
                            updateDraft(capability, { byokDefaultResolution: e.target.value })
                          }
                          placeholder="1024x1024"
                        />
                      </div>
                      <div className="flex items-end justify-end gap-2">
                        {slot.byok.hasApiKey ? (
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={busyAction !== null}
                            onClick={() => void handleSaveSlot(capability, true)}
                          >
                            {t("Clear Key", "清除密钥")}
                          </Button>
                        ) : null}
                        <Button
                          size="xs"
                          disabled={busyAction !== null}
                          onClick={() => void handleSaveSlot(capability)}
                        >
                          {t("Save BYOK", "保存 BYOK 配置")}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* B6 · Feishu Real Open API Sync Connector */}
      <section
        data-feishu-connector-settings=""
        className="space-y-4 rounded-xl border border-border bg-card p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-foreground">
                {t(
                  "Feishu Bitable / Cloud Doc Sync Connector",
                  "飞书多维表格 / 云文档真实同步连接器",
                )}
              </h3>
              <Badge variant={feishuCfg?.configured ? "success" : "secondary"} size="sm">
                {feishuCfg?.configured ? t("Configured", "已就绪") : t("Not Configured", "待配置")}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t(
                "Sync Asset Hub images, videos, and copy directly to Feishu Bitable or Cloud Docs via Feishu Open API. Secrets are encrypted in Botvis Secret Vault.",
                "通过飞书 Open API 将资产中心的图片、视频与文案真实上传并写入飞书多维表格或云文档，凭据全程加密存储在 Botvis Secret Vault。",
              )}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant={feishuAuthMode === "app_credentials" ? "default" : "outline"}
              onClick={() => setFeishuAuthMode("app_credentials")}
            >
              {t("App ID / Secret", "自建应用凭据")}
            </Button>
            <Button
              size="xs"
              variant={feishuAuthMode === "oauth" ? "default" : "outline"}
              onClick={() => setFeishuAuthMode("oauth")}
            >
              {t("Official OAuth", "官方 OAuth 授权")}
            </Button>
          </div>
        </div>

        {feishuAuthMode === "app_credentials" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                {t("Feishu App ID", "飞书 App ID")}
              </label>
              <Input
                size="sm"
                font="mono"
                value={feishuAppId}
                onChange={(e) => setFeishuAppId(e.target.value)}
                placeholder="cli_a1b2c3d4e5f6..."
              />
            </div>
            <div className="grid gap-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                {t("Feishu App Secret (Secret Vault)", "飞书 App Secret（加密入库）")}
                {feishuCfg?.hasAppSecret ? (
                  <span className="ml-1.5 text-emerald-600 dark:text-emerald-400">
                    {t("Saved", "已保存")}
                  </span>
                ) : null}
              </label>
              <Input
                size="sm"
                type="password"
                font="mono"
                value={feishuAppSecret}
                onChange={(e) => setFeishuAppSecret(e.target.value)}
                placeholder={
                  feishuCfg?.hasAppSecret
                    ? t("Leave blank to keep saved secret", "留空保持已保存密钥")
                    : t("Enter Feishu App Secret", "输入飞书 App Secret")
                }
              />
            </div>
          </div>
        ) : (
          <div className="space-y-2 rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {feishuCfg?.hasOAuthToken
                  ? t(
                      "OAuth token is stored securely in Secret Vault.",
                      "已保存飞书 OAuth 授权令牌。",
                    )
                  : t(
                      "Authorize via botvis.dev OAuth relay without storing business data in cloud.",
                      "通过 botvis.dev 轻量 OAuth 中转完成飞书授权，云端不落库任何业务数据。",
                    )}
              </span>
              <Button
                size="xs"
                variant="outline"
                disabled={busyAction !== null}
                onClick={() => void handleStartFeishuOAuth()}
              >
                <ExternalLinkIcon className="size-3" />
                <span>{t("Connect Feishu OAuth", "发起飞书 OAuth 授权")}</span>
              </Button>
            </div>
            <div className="flex gap-2">
              <Input
                size="sm"
                font="mono"
                value={feishuOAuthCallback}
                onChange={(e) => setFeishuOAuthCallback(e.target.value)}
                placeholder="botvis://connectors/feishu/callback?access_token=..."
              />
              <Button
                size="xs"
                disabled={!feishuOAuthCallback.trim() || busyAction !== null}
                onClick={() => void handleCompleteFeishuOAuth()}
              >
                {t("Bind Token", "绑定令牌")}
              </Button>
            </div>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="grid gap-1">
            <label className="text-[11px] font-medium text-muted-foreground">
              {t("Sync Target", "同步目标类型")}
            </label>
            <Select
              value={feishuTargetType}
              onValueChange={(v) => {
                if (v === "bitable" || v === "docx") setFeishuTargetType(v);
              }}
            >
              <SelectTrigger size="sm">
                <SelectValue>
                  {feishuTargetType === "bitable"
                    ? t("Bitable Table", "飞书多维表格")
                    : t("Cloud Doc", "飞书云文档")}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="start">
                <SelectItem value="bitable">{t("Bitable Table", "飞书多维表格")}</SelectItem>
                <SelectItem value="docx">{t("Cloud Doc", "飞书云文档")}</SelectItem>
              </SelectPopup>
            </Select>
          </div>
          {feishuTargetType === "bitable" ? (
            <>
              <div className="grid gap-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  {t("Bitable appToken", "多维表格 appToken")}
                </label>
                <Input
                  size="sm"
                  font="mono"
                  value={feishuAppToken}
                  onChange={(e) => setFeishuAppToken(e.target.value)}
                  placeholder="bascnXXXXXXXXXXXX"
                />
              </div>
              <div className="grid gap-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  {t("Table ID (tableId)", "数据表 tableId")}
                </label>
                <Input
                  size="sm"
                  font="mono"
                  value={feishuTableId}
                  onChange={(e) => setFeishuTableId(e.target.value)}
                  placeholder="tblXXXXXXXXXXXX"
                />
              </div>
            </>
          ) : (
            <div className="grid gap-1 sm:col-span-2">
              <label className="text-[11px] font-medium text-muted-foreground">
                {t("Cloud Doc Token (docToken)", "云文档 docToken")}
              </label>
              <Input
                size="sm"
                font="mono"
                value={feishuDocToken}
                onChange={(e) => setFeishuDocToken(e.target.value)}
                placeholder="doxcnXXXXXXXXXXXX"
              />
            </div>
          )}
        </div>

        <div className="flex justify-end">
          <Button
            size="xs"
            disabled={busyAction !== null}
            onClick={() => void handleSaveFeishuConfig()}
          >
            {t("Save Feishu Config", "保存飞书同步配置")}
          </Button>
        </div>
      </section>
    </div>
  );
}
