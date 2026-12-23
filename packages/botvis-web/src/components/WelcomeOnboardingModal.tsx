import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  CoinsIcon,
  DownloadCloudIcon,
  GiftIcon,
  GlobeIcon,
  Loader2Icon,
  MessageSquareIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  SparklesIcon,
  TerminalIcon,
} from "lucide-react";
import type { BotvisAccountState, BotvisOfficialCodexStatus } from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Dialog, DialogPopup } from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";

import {
  bumpBotvisEventVersion,
  closeBotvisWelcomeOnboarding,
  openBotvisWelcomeOnboarding,
  syncBotvisAccountSummary,
  syncBotvisOnboardingState,
  useBotvisApi,
  useBotvisRefreshEffect,
  useBotvisStore,
} from "../context/BotvisContext.tsx";
import { useBotvisLocale, useBotvisText } from "../i18n.ts";
import { BotvisBrandMark } from "./BotvisBrandMark.tsx";
import {
  computeCodexInstallProgressPercent,
  formatByteProgress,
  isCodexInstallInProgress,
  readLocalOnboardingSkipped,
  resolveOnboardingStep,
  resolveZeroSdkLoginMethods,
  shouldAutoOpenWelcomeOnboarding,
  writeLocalOnboardingSkipped,
  type ZeroSdkLoginMethodId,
} from "./WelcomeOnboardingModal.logic.ts";

export function WelcomeOnboardingModal() {
  const api = useBotvisApi();
  const navigate = useNavigate();
  const locale = useBotvisLocale();
  const t = useBotvisText();
  const { welcomeOnboardingOpen, accountSummary, onboardingState } = useBotvisStore();

  const [dismissedInSession, setDismissedInSession] = useState(false);
  const [authorizingMethod, setAuthorizingMethod] = useState<ZeroSdkLoginMethodId | null>(null);
  const [pendingOAuthState, setPendingOAuthState] = useState<string | null>(null);
  const [manualCallbackUrl, setManualCallbackUrl] = useState("");
  const [showSuccessStep, setShowSuccessStep] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [codexStatus, setCodexStatus] = useState<BotvisOfficialCodexStatus | null>(null);
  const [codexSetupMessage, setCodexSetupMessage] = useState<string | null>(null);
  const autoSetupTriggeredRef = useRef(false);

  const loadAccountAndOnboarding = useCallback(async () => {
    try {
      const [acct, ob] = await Promise.all([
        api.getAccountState(),
        api.getOnboardingState().catch(() => null),
      ]);
      syncBotvisAccountSummary(acct);
      if (ob) {
        syncBotvisOnboardingState(ob);
      }
      if (
        shouldAutoOpenWelcomeOnboarding({
          account: acct,
          onboarding: ob,
          dismissedInSession,
          skippedInLocalStorage: readLocalOnboardingSkipped(),
        })
      ) {
        openBotvisWelcomeOnboarding();
      }
    } catch {
      // Ignore while server is still booting.
    }
  }, [api, dismissedInSession]);

  useBotvisRefreshEffect(loadAccountAndOnboarding);

  const runCodexAutoSetup = useCallback(
    async (options?: { readonly autoInstall?: boolean }) => {
      setBusyAction("codex-setup");
      setErrorText(null);
      try {
        const res = await api.setupOfficialCodex({
          autoInstall: options?.autoInstall ?? true,
          setAsDefault: true,
        });
        setCodexStatus(res.status);
        setCodexSetupMessage(res.message);
        if (res.status.officialInstanceConfigured) {
          const updatedOb = await api
            .updateOnboardingState({ status: "completed", codexAutoSetupDone: true })
            .catch(() => null);
          if (updatedOb) syncBotvisOnboardingState(updatedOb);
        }
      } catch (err) {
        setErrorText(err instanceof Error ? err.message : String(err));
      } finally {
        setBusyAction(null);
      }
    },
    [api],
  );

  // Poll local loopback OAuth completion while authorizing
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls local loopback OAuth completion until browser sign-in finishes
  useEffect(() => {
    if (!welcomeOnboardingOpen || !pendingOAuthState) return;
    const timer = window.setInterval(() => {
      void api
        .getAccountState()
        .then(async (fresh) => {
          if (!fresh.connected) return;
          syncBotvisAccountSummary(fresh);
          writeLocalOnboardingSkipped(false);
          setPendingOAuthState(null);
          setAuthorizingMethod(null);
          setShowSuccessStep(true);
          bumpBotvisEventVersion();
          const ob = await api.getOnboardingState().catch(() => null);
          if (ob) syncBotvisOnboardingState(ob);
          if (!autoSetupTriggeredRef.current) {
            autoSetupTriggeredRef.current = true;
            void runCodexAutoSetup({ autoInstall: true });
          }
        })
        .catch(() => {});
    }, 1500);
    return () => window.clearInterval(timer);
  }, [api, pendingOAuthState, runCodexAutoSetup, welcomeOnboardingOpen]);

  // Poll Codex CLI installation progress while installing, then finalize codex_botvis_official automatically
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls CodexInstallation progress while download/extract/verify runs
  useEffect(() => {
    if (!welcomeOnboardingOpen || !isCodexInstallInProgress(codexStatus)) return;
    const timer = window.setInterval(() => {
      void api
        .getOfficialCodexStatus()
        .then((nextStatus) => {
          setCodexStatus(nextStatus);
          if (
            nextStatus.installPhase === "succeeded" ||
            (nextStatus.codexCliInstalled && !nextStatus.officialInstanceConfigured)
          ) {
            void runCodexAutoSetup({ autoInstall: false });
          }
        })
        .catch(() => {});
    }, 1200);
    return () => window.clearInterval(timer);
  }, [api, codexStatus, runCodexAutoSetup, welcomeOnboardingOpen]);

  const handleStartLogin = async (method: ZeroSdkLoginMethodId) => {
    setBusyAction(`login-${method}`);
    setErrorText(null);
    try {
      const started = await api.startDesktopOAuth({
        locale: locale === "zh" ? "zh-CN" : "en-US",
        preferredMethod: method,
      });
      setAuthorizingMethod(method);
      setPendingOAuthState(started.state);
      window.open(started.authorizeUrl, "_blank", "noopener,noreferrer");
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleManualCallbackComplete = async () => {
    if (!manualCallbackUrl.trim()) return;
    setBusyAction("oauth-manual");
    setErrorText(null);
    try {
      const account: BotvisAccountState = await api.completeDesktopOAuth({
        callbackUrl: manualCallbackUrl.trim(),
      });
      syncBotvisAccountSummary(account);
      writeLocalOnboardingSkipped(false);
      setPendingOAuthState(null);
      setAuthorizingMethod(null);
      setManualCallbackUrl("");
      setShowSuccessStep(true);
      bumpBotvisEventVersion();
      if (!autoSetupTriggeredRef.current) {
        autoSetupTriggeredRef.current = true;
        void runCodexAutoSetup({ autoInstall: true });
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSkipForNow = async () => {
    setDismissedInSession(true);
    writeLocalOnboardingSkipped(true);
    setPendingOAuthState(null);
    setAuthorizingMethod(null);
    closeBotvisWelcomeOnboarding();
    try {
      const updated = await api.updateOnboardingState({ status: "skipped" });
      syncBotvisOnboardingState(updated);
    } catch {
      // Local storage mirror already prevents repeated interruption.
    }
  };

  const handleStartChatting = () => {
    setDismissedInSession(true);
    closeBotvisWelcomeOnboarding();
    void navigate({ to: "/$", params: { _splat: "botvis" } });
  };

  const step = resolveOnboardingStep({
    accountConnected: Boolean(accountSummary?.connected),
    authorizing: pendingOAuthState !== null,
    showSuccessStep,
  });

  const loginMethods = resolveZeroSdkLoginMethods(locale);
  const primaryMethods = loginMethods.filter((m) => m.primary);
  const secondaryMethods = loginMethods.filter((m) => !m.primary);
  const trialCredits = onboardingState?.trialBonusCredits ?? 500;
  const trialDays = onboardingState?.trialBonusValidityDays ?? 30;
  const currentBalance = accountSummary?.wallet?.balanceCredits ?? trialCredits;
  const installPercent = codexStatus
    ? computeCodexInstallProgressPercent(
        codexStatus.installDownloadedBytes,
        codexStatus.installTotalBytes,
      )
    : null;
  const isInstalling = isCodexInstallInProgress(codexStatus);

  const renderMethodIcon = (id: ZeroSdkLoginMethodId) => {
    switch (id) {
      case "wechat":
        return <MessageSquareIcon className="size-4" />;
      case "phone":
        return <SmartphoneIcon className="size-4" />;
      case "google":
        return <GlobeIcon className="size-4" />;
    }
  };

  return (
    <Dialog
      open={welcomeOnboardingOpen}
      onOpenChange={(open) => {
        if (!open) {
          if (step === "success_setup") {
            setDismissedInSession(true);
            closeBotvisWelcomeOnboarding();
          } else {
            void handleSkipForNow();
          }
        }
      }}
    >
      <DialogPopup
        className="max-w-xl overflow-hidden border-border/80 p-0 shadow-2xl"
        data-testid="botvis-welcome-onboarding-modal"
      >
        {/* Top Hero Banner */}
        <div className="relative overflow-hidden border-b border-border/70 bg-gradient-to-br from-amber-500/12 via-primary/8 to-emerald-500/10 px-6 pt-6 pb-5 pr-12">
          <div className="flex items-center gap-2.5">
            <BotvisBrandMark size="sm" />
            <Badge
              variant="outline"
              size="sm"
              className="border-amber-500/40 bg-amber-500/15 font-medium text-amber-700 dark:text-amber-300"
            >
              <GiftIcon className="mr-1 size-3" />
              {t(
                `Free ${trialCredits} Credits (¥5 value · ${trialDays}d)`,
                `登录即赠 ${trialCredits} 体验积分（价值 ¥5 · ${trialDays} 天有效）`,
              )}
            </Badge>
          </div>

          <h2 className="mt-3 text-lg font-semibold tracking-tight text-foreground">
            {step === "success_setup"
              ? t(
                  `Welcome, ${accountSummary?.user?.name ?? "Creator"}! Your ${trialCredits} credits are ready`,
                  `欢迎回来，${accountSummary?.user?.name ?? "创造者"}！已到账 ${currentBalance.toLocaleString()} 积分`,
                )
              : t(
                  "Start with 500 Free Credits & Zero-Config Codex",
                  "登录 Botvis，免费领取 500 体验积分直接开聊",
                )}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {step === "success_setup"
              ? t(
                  `Your account synced with botvis.dev (${trialCredits} trial credits valid for ${trialDays} days). We are finishing your isolated official Codex environment.`,
                  `已与官网账号实时同步（体验积分 ${trialDays} 天有效，遵循先到期先扣）。正在为你确认隔离版官方默认 Codex 环境。`,
                )
              : t(
                  "Sign in is optional: enjoy zero-config official models & media tools right away, or continue locally with your own BYOK keys and CLIs.",
                  "无需折腾终端与 API Key，登录即享官方默认模型与多模态工具；也完全支持暂不登录，仅使用本地 BYOK 与自有 CLI。",
                )}
          </p>
        </div>

        <div className="space-y-4 px-6 py-5">
          {errorText ? (
            <div className="rounded-lg border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive-foreground">
              {errorText}
            </div>
          ) : null}

          {step === "welcome" ? (
            <>
              {/* 3 Core Benefit Cards */}
              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.05] p-3">
                  <div className="flex size-7 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
                    <CoinsIcon className="size-4" />
                  </div>
                  <div className="mt-2 text-xs font-semibold text-foreground">
                    {t("500 Free Trial Credits", "免费赠 500 体验积分")}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {t(
                      "Worth ¥5, valid 30 days. Use for default LLM chat, image/white-bg/pose tools & video parsing.",
                      "价值 ¥5（30 天有效），开箱畅用官方默认对话、AI 生图/白底图/换姿与音视频解析。",
                    )}
                  </p>
                </div>

                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.05] p-3">
                  <div className="flex size-7 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                    <TerminalIcon className="size-4" />
                  </div>
                  <div className="mt-2 text-xs font-semibold text-foreground">
                    {t("Auto-Ready Official Codex", "免配 Key · 自动备好 Codex")}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {t(
                      "Installs via fast mirror if missing, isolates codex_botvis_official & never overwrites ~/.codex.",
                      "缺失时走国内镜像自动装好；已有 CLI 则创建隔离实例，绝不覆写 ~/.codex 配置。",
                    )}
                  </p>
                </div>

                <div className="rounded-xl border border-sky-500/25 bg-sky-500/[0.05] p-3">
                  <div className="flex size-7 items-center justify-center rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-400">
                    <SparklesIcon className="size-4" />
                  </div>
                  <div className="mt-2 text-xs font-semibold text-foreground">
                    {t("Desktop & Web Synced", "客户端与网页同一账号")}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {t(
                      "Unified credit wallet, FEFO expiry ledger, and instant in-app top-up synced with botvis.dev.",
                      "与 botvis.dev 网页 /credits 实时共享积分余额、到期批次，支持客户端内直接充值。",
                    )}
                  </p>
                </div>
              </div>

              {/* Zero-SDK Login CTAs */}
              <div className="space-y-2.5 pt-1">
                <div
                  className={`grid gap-2 ${primaryMethods.length > 1 ? "sm:grid-cols-2" : "grid-cols-1"}`}
                >
                  {primaryMethods.map((method, index) => (
                    <Button
                      key={method.id}
                      type="button"
                      size="default"
                      variant={index === 0 ? "default" : "outline"}
                      disabled={busyAction !== null}
                      data-testid={`onboarding-login-${method.id}`}
                      onClick={() => void handleStartLogin(method.id)}
                      className="h-11 justify-between px-3.5 text-left"
                    >
                      <span className="flex items-center gap-2.5">
                        {busyAction === `login-${method.id}` ? (
                          <Loader2Icon className="size-4 animate-spin" />
                        ) : (
                          renderMethodIcon(method.id)
                        )}
                        <span className="flex flex-col leading-tight">
                          <span className="text-xs font-semibold">
                            {t(method.labelEn, method.labelZh)}
                          </span>
                          <span
                            className={`text-[10.5px] ${
                              index === 0 ? "text-primary-foreground/80" : "text-muted-foreground"
                            }`}
                          >
                            {t(method.sublabelEn, method.sublabelZh)}
                          </span>
                        </span>
                      </span>
                      <ArrowRightIcon className="size-3.5 shrink-0 opacity-75" />
                    </Button>
                  ))}
                </div>

                {secondaryMethods.length > 0 ? (
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                    <span className="text-[11px] text-muted-foreground">
                      {t("Or sign in with:", "其他登录方式：")}
                    </span>
                    {secondaryMethods.map((method) => (
                      <Button
                        key={method.id}
                        type="button"
                        size="xs"
                        variant="ghost"
                        disabled={busyAction !== null}
                        data-testid={`onboarding-login-${method.id}`}
                        onClick={() => void handleStartLogin(method.id)}
                        className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                      >
                        {renderMethodIcon(method.id)}
                        <span>{t(method.labelEn, method.labelZh)}</span>
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* Non-blocking dignified skip button */}
              <div className="flex flex-col items-center gap-2 border-t border-border/70 pt-3.5">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  data-testid="onboarding-skip-local-byok"
                  onClick={() => void handleSkipForNow()}
                  className="w-full text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                >
                  {t(
                    "Skip for now, continue with local BYOK / own CLI",
                    "暂不登录，仅用本地 BYOK / 自有 CLI 继续",
                  )}
                </Button>
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <ShieldCheckIcon className="size-3.5 text-emerald-500" />
                  <span>
                    {t(
                      "OAuth 2.0 + PKCE loopback · Tokens stay encrypted in local Secret Vault.",
                      "Zero-SDK 本机回环授权 · 令牌仅加密存入本地密钥库，绝不暴露给第三方 Skill。",
                    )}
                  </span>
                </div>
              </div>
            </>
          ) : null}

          {step === "authorizing" ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-xl border border-primary/25 bg-primary/5 p-4">
                <Loader2Icon className="mt-0.5 size-5 shrink-0 animate-spin text-primary" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-foreground">
                    {t(
                      "Waiting for browser sign-in to complete...",
                      `正在等待浏览器完成${
                        authorizingMethod === "wechat"
                          ? "微信扫码"
                          : authorizingMethod === "phone"
                            ? "手机号短信"
                            : authorizingMethod === "google"
                              ? " Google "
                              : ""
                      }授权登录...`,
                    )}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {t(
                      "Finish signing in on botvis.dev. Your 500 trial credits and isolated Codex official channel will sync automatically via loopback callback.",
                      "请在弹出的官网页面完成登录，完成后本机回环 / botvis:// 回调将自动同步 500 体验积分并配置官方默认 Codex 通道。",
                    )}
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-muted-foreground">
                  {t(
                    "If the browser did not redirect automatically, paste the botvis:// callback link:",
                    "若浏览器未自动回跳，可粘贴 botvis:// 回调链接手动完成：",
                  )}
                </label>
                <div className="flex gap-2">
                  <Input
                    size="sm"
                    font="mono"
                    value={manualCallbackUrl}
                    onChange={(e) => setManualCallbackUrl(e.target.value)}
                    placeholder="botvis://auth/callback?code=...&state=..."
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={!manualCallbackUrl.trim() || busyAction !== null}
                    onClick={() => void handleManualCallbackComplete()}
                  >
                    {t("Complete", "完成登录")}
                  </Button>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-border/70 pt-3">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setPendingOAuthState(null);
                    setAuthorizingMethod(null);
                  }}
                >
                  {t("Back to login methods", "返回切换登录方式")}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => void handleSkipForNow()}
                >
                  {t("Skip for now", "暂不登录")}
                </Button>
              </div>
            </div>
          ) : null}

          {step === "success_setup" ? (
            <div className="space-y-4">
              {/* 500 Trial Credits Credited Feedback */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3">
                <div className="flex items-center gap-3">
                  <CheckCircle2Icon className="size-5 shrink-0 text-emerald-500" />
                  <div>
                    <div className="text-xs font-semibold text-foreground">
                      {t(
                        `Credited ${trialCredits} Trial Credits (${trialDays} days valid)`,
                        `已到账 ${trialCredits} 积分（${trialDays} 天有效）`,
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      {t(
                        `Current available balance: ${currentBalance.toLocaleString()} credits · Synced with botvis.dev`,
                        `当前账户总可用余额：${currentBalance.toLocaleString()} 积分 · 与网页 /credits 实时互通`,
                      )}
                    </div>
                  </div>
                </div>
                <Badge variant="success" size="sm" className="font-mono tabular-nums">
                  {currentBalance.toLocaleString()} {t("pts", "积分")}
                </Badge>
              </div>

              {/* Automatic Official Codex CLI Detection & Isolated Assembly */}
              <div className="space-y-2.5 rounded-xl border border-border bg-card p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TerminalIcon className="size-4 text-primary" />
                    <span className="text-xs font-semibold text-foreground">
                      {t("Official Default Codex Environment", "官方默认 Codex CLI 隔离装配")}
                    </span>
                  </div>
                  {codexStatus?.officialInstanceConfigured ? (
                    <Badge variant="success" size="sm">
                      {t("Ready · Default", "已就绪 · 默认推荐")}
                    </Badge>
                  ) : isInstalling ? (
                    <Badge variant="secondary" size="sm">
                      <DownloadCloudIcon className="mr-1 size-3" />
                      {t("Installing via Mirror", "镜像自动安装中")}
                    </Badge>
                  ) : codexStatus?.installPhase === "failed" ? (
                    <Badge variant="destructive" size="sm">
                      {t("Install Failed", "安装失败")}
                    </Badge>
                  ) : (
                    <Badge variant="outline" size="sm">
                      {t("Checking CLI...", "检测中...")}
                    </Badge>
                  )}
                </div>

                <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                  {codexSetupMessage ??
                    t(
                      "Checking your local Codex CLI and registering isolated instance codex_botvis_official → https://gateway.botvis.dev/v1/llm.",
                      "正在自动检测本机 Codex CLI，并注册隔离实例 codex_botvis_official 指向 https://gateway.botvis.dev/v1/llm（绝不覆写 ~/.codex/auth.json 与 config.toml）。",
                    )}
                </p>

                {isInstalling && codexStatus ? (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>
                        {codexStatus.installPhase === "extracting"
                          ? t("Extracting Codex CLI...", "正在解压 Codex CLI...")
                          : codexStatus.installPhase === "verifying"
                            ? t("Verifying binary...", "正在校验可执行文件...")
                            : t(
                                `Downloading via ${codexStatus.cliMirrorBaseUrl ?? "official release"}`,
                                `正通过国内加速镜像（${codexStatus.cliMirrorBaseUrl ?? "官方源"}）下载`,
                              )}
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatByteProgress(
                          codexStatus.installDownloadedBytes,
                          codexStatus.installTotalBytes,
                        )}
                        {installPercent !== null ? ` (${installPercent}%)` : ""}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-[width] duration-300"
                        style={{ width: `${installPercent ?? 18}%` }}
                      />
                    </div>
                  </div>
                ) : null}

                {codexStatus?.installPhase === "failed" ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-[11px] text-destructive-foreground">
                    <span>{codexStatus.installMessage ?? t("Download failed.", "安装失败。")}</span>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={busyAction !== null}
                      onClick={() => void runCodexAutoSetup({ autoInstall: true })}
                    >
                      <RefreshCwIcon className="size-3" />
                      {t("Retry Install", "重试安装")}
                    </Button>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                  <span>
                    {t("Instance:", "隔离实例：")}
                    <code className="ml-1 rounded bg-muted px-1 py-0.5 font-mono text-[10.5px]">
                      codex_botvis_official
                    </code>
                  </span>
                  <span>
                    {t("Gateway:", "官方网关：")}
                    <code className="ml-1 rounded bg-muted px-1 py-0.5 font-mono text-[10.5px]">
                      {codexStatus?.officialGatewayUrl ?? "https://gateway.botvis.dev/v1/llm"}
                    </code>
                  </span>
                  <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                    <ShieldCheckIcon className="size-3" />
                    {t("~/.codex untouched", "本地 ~/.codex 零覆写保护")}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                {!codexStatus?.officialInstanceConfigured && !isInstalling ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyAction !== null}
                    onClick={() => void runCodexAutoSetup({ autoInstall: true })}
                  >
                    <RefreshCwIcon
                      className={`size-3.5 ${busyAction === "codex-setup" ? "animate-spin" : ""}`}
                    />
                    {t("Retry Auto-Setup", "重新检测装配")}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  data-testid="onboarding-start-chatting"
                  onClick={handleStartChatting}
                >
                  <span>{t("Start Chatting Now", "立即开始对话")}</span>
                  <ArrowRightIcon className="size-3.5" />
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
