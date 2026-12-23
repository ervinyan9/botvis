import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  CoinsIcon,
  DownloadCloudIcon,
  GiftIcon,
  Loader2Icon,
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

function WeChatGlyph({ className = "size-4" }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M9.5 4C5.36 4 2 6.82 2 10.3c0 1.97 1.07 3.73 2.75 4.88l-.69 2.34 2.48-1.29c.93.26 1.93.4 2.96.4.27 0 .54-.01.8-.04a5.5 5.5 0 0 1-.3-1.79c0-3.32 3.13-6 7-6 .33 0 .66.02.98.06C17.27 6.08 13.73 4 9.5 4Zm-2.65 4.7a1.05 1.05 0 1 1 0 2.1 1.05 1.05 0 0 1 0-2.1Zm5.2 0a1.05 1.05 0 1 1 0 2.1 1.05 1.05 0 0 1 0-2.1Z" />
      <path d="M16.5 9.8c-3.31 0-6 2.24-6 5s2.69 5 6 5c.85 0 1.66-.15 2.4-.41l2.03 1.05-.56-1.91C21.67 17.6 22.5 16.29 22.5 14.8c0-2.76-2.69-5-6-5Zm-2.1 3.75a.85.85 0 1 1 0 1.7.85.85 0 0 1 0-1.7Zm4.2 0a.85.85 0 1 1 0 1.7.85.85 0 0 1 0-1.7Z" />
    </svg>
  );
}

function GoogleGlyph({ className = "size-4" }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path
        fill="#4285F4"
        d="M21.805 12.23c0-.7-.063-1.37-.18-2.015H12v3.815h5.5a4.7 4.7 0 0 1-2.04 3.085v2.56h3.305c1.93-1.78 3.04-4.4 3.04-7.445Z"
      />
      <path
        fill="#34A853"
        d="M12 22c2.76 0 5.075-.915 6.765-2.475l-3.305-2.56c-.915.615-2.085.98-3.46.98-2.66 0-4.915-1.795-5.72-4.21H2.865v2.64A10.22 10.22 0 0 0 12 22Z"
      />
      <path
        fill="#FBBC05"
        d="M6.28 13.735a6.13 6.13 0 0 1 0-3.47v-2.64H2.865a10.22 10.22 0 0 0 0 8.75l3.415-2.64Z"
      />
      <path
        fill="#EA4335"
        d="M12 6.055c1.5 0 2.85.515 3.91 1.53l2.935-2.935C17.07 2.995 14.755 2 12 2a10.22 10.22 0 0 0-9.135 5.625l3.415 2.64c.805-2.415 3.06-4.21 5.72-4.21Z"
      />
    </svg>
  );
}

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
  const featuredMethod = loginMethods[0]!;
  const otherMethods = loginMethods.slice(1);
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

  const renderMethodIcon = (id: ZeroSdkLoginMethodId, featured = false) => {
    switch (id) {
      case "wechat":
        return (
          <WeChatGlyph className={featured ? "size-4.5 text-white" : "size-4 text-[#07C160]"} />
        );
      case "phone":
        return <SmartphoneIcon className="size-4 text-muted-foreground" />;
      case "google":
        return <GoogleGlyph className="size-4" />;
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
        <div className="relative overflow-hidden border-b border-border/70 bg-gradient-to-b from-muted/55 via-muted/25 to-background px-6 pt-6 pb-5 pr-12">
          <div className="flex items-center gap-2.5">
            <BotvisBrandMark size="sm" />
            <Badge
              variant="outline"
              size="sm"
              className="border-amber-500/35 bg-amber-500/10 font-medium text-amber-700 dark:text-amber-300"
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
                  "Sign in to Claim 500 Free Credits & Start Instantly",
                  "登录 Botvis，免费领 500 体验积分直接开始",
                )}
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            {step === "success_setup"
              ? t(
                  `Your account is synced (${trialCredits} trial credits valid for ${trialDays} days, earliest-expiring used first). Finishing your ready-to-use workspace.`,
                  `账号积分已实时同步（体验积分 ${trialDays} 天有效，快过期的优先扣减）。正在为您准备开箱即用的智能体环境。`,
                )
              : t(
                  "Write copy, generate product visuals & model poses, and analyze videos out of the box. You can also explore without signing in.",
                  "打开就能用：写爆款文案、AI 做商品图与模特换姿、分析视频一站搞定；暂不登录也可以先体验基础功能。",
                )}
          </p>
        </div>

        <div className="space-y-5 px-6 py-5">
          {errorText ? (
            <div className="rounded-lg border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive-foreground">
              {errorText}
            </div>
          ) : null}

          {step === "welcome" ? (
            <>
              {/* 3 Core Benefit Cards - unified, calm, editorial styling */}
              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="rounded-xl border border-border/75 bg-muted/25 p-3.5">
                  <div className="flex size-7 items-center justify-center rounded-lg bg-amber-500/12 text-amber-600 dark:text-amber-400">
                    <CoinsIcon className="size-3.5" />
                  </div>
                  <div className="mt-2.5 text-xs font-semibold text-foreground">
                    {t("500 Free Trial Credits", "赠 500 体验积分")}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {t(
                      "Worth ¥5 (30 days). Use for AI chat, product photos, model pose swaps & video analysis.",
                      "价值 ¥5（30 天有效），直接畅用智能对话、商品主图/白底图、模特换姿与视频解析。",
                    )}
                  </p>
                </div>

                <div className="rounded-xl border border-border/75 bg-muted/25 p-3.5">
                  <div className="flex size-7 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                    <TerminalIcon className="size-3.5" />
                  </div>
                  <div className="mt-2.5 text-xs font-semibold text-foreground">
                    {t("Zero Setup, Ready Now", "零配置 · 打开即用")}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {t(
                      "No manual keys or setup needed. Automatically prepares the official engine for you.",
                      "无需填写复杂密钥或折腾环境，登录后自动为您备好官方智能引擎，秒进对话。",
                    )}
                  </p>
                </div>

                <div className="rounded-xl border border-border/75 bg-muted/25 p-3.5">
                  <div className="flex size-7 items-center justify-center rounded-lg bg-sky-500/12 text-sky-600 dark:text-sky-400">
                    <SparklesIcon className="size-3.5" />
                  </div>
                  <div className="mt-2.5 text-xs font-semibold text-foreground">
                    {t("App & Web Synced", "电脑与网页通用")}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {t(
                      "One account syncs your balance across desktop and web, with instant in-app top-up.",
                      "一个账号实时同步积分余额与有效期，软件内就能直接充值，随用随充。",
                    )}
                  </p>
                </div>
              </div>

              {/* Zero-SDK Login CTAs - crisp single-line hero CTA + balanced 2-col secondary row */}
              <div className="space-y-3">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  data-testid={`onboarding-login-${featuredMethod.id}`}
                  onClick={() => void handleStartLogin(featuredMethod.id)}
                  className={
                    featuredMethod.id === "wechat"
                      ? "group flex h-11 w-full cursor-pointer items-center justify-between rounded-xl bg-[#07C160] px-4 text-white shadow-sm transition-all hover:bg-[#06AD56] active:scale-[0.99] disabled:pointer-events-none disabled:opacity-60"
                      : "group flex h-11 w-full cursor-pointer items-center justify-between rounded-xl border border-border bg-foreground px-4 text-background shadow-sm transition-all hover:opacity-92 active:scale-[0.99] disabled:pointer-events-none disabled:opacity-60"
                  }
                >
                  <span className="flex items-center gap-2.5">
                    {busyAction === `login-${featuredMethod.id}` ? (
                      <Loader2Icon className="size-4 animate-spin" />
                    ) : (
                      renderMethodIcon(featuredMethod.id, true)
                    )}
                    <span className="text-[13px] font-semibold tracking-tight">
                      {t(featuredMethod.labelEn, featuredMethod.labelZh)}
                    </span>
                    <span
                      className={
                        featuredMethod.id === "wechat"
                          ? "rounded-full bg-white/18 px-2 py-0.5 text-[10.5px] font-medium text-white"
                          : "rounded-full bg-background/15 px-2 py-0.5 text-[10.5px] font-medium text-background"
                      }
                    >
                      {t("Recommended · +500 pts", "推荐 · 领 500 积分")}
                    </span>
                  </span>
                  <ArrowRightIcon className="size-4 shrink-0 opacity-85 transition-transform group-hover:translate-x-0.5" />
                </button>

                <div className="relative flex items-center py-0.5">
                  <div className="h-px flex-1 bg-border/75" />
                  <span className="px-3 text-[11px] text-muted-foreground">
                    {t("Or continue with", "或使用其他方式登录")}
                  </span>
                  <div className="h-px flex-1 bg-border/75" />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  {otherMethods.map((method) => (
                    <button
                      key={method.id}
                      type="button"
                      disabled={busyAction !== null}
                      data-testid={`onboarding-login-${method.id}`}
                      onClick={() => void handleStartLogin(method.id)}
                      className="flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-border/85 bg-background px-3 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all hover:border-border hover:bg-muted/55 active:scale-[0.99] disabled:pointer-events-none disabled:opacity-60"
                    >
                      {busyAction === `login-${method.id}` ? (
                        <Loader2Icon className="size-3.5 animate-spin text-muted-foreground" />
                      ) : (
                        renderMethodIcon(method.id, false)
                      )}
                      <span>
                        {method.id === "phone"
                          ? t("Phone SMS", "手机号验证码")
                          : method.id === "google"
                            ? t("Google Account", "Google 账号")
                            : t("WeChat QR", "微信扫码")}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Non-blocking dignified skip button */}
              <div className="flex flex-col items-center gap-2 border-t border-border/70 pt-3.5">
                <button
                  type="button"
                  data-testid="onboarding-skip-local-byok"
                  onClick={() => void handleSkipForNow()}
                  className="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                >
                  {t("Skip for now, explore basic features first", "暂不登录，先体验基础功能")}
                </button>
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground/85">
                  <ShieldCheckIcon className="size-3.5 shrink-0 text-emerald-500" />
                  <span>
                    {t(
                      "Encrypted sign-in · Your account credentials stay safely stored on your device.",
                      "官方加密安全登录 · 账号与登录凭证仅加密保存在您的本机，安全放心。",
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
                            ? "手机号验证"
                            : authorizingMethod === "google"
                              ? " Google "
                              : ""
                      }登录...`,
                    )}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {t(
                      "Finish signing in on the opened page. Your 500 trial credits and workspace will sync automatically.",
                      "请在打开的网页完成登录，完成后 500 体验积分与官方默认引擎将自动为您同步就绪。",
                    )}
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-muted-foreground">
                  {t(
                    "If the browser did not return automatically, paste the login callback link here:",
                    "若浏览器未自动跳回客户端，可复制页面上的登录回调链接粘贴到此处：",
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

              {/* Automatic Official Engine Detection & Isolated Assembly */}
              <div className="space-y-2.5 rounded-xl border border-border bg-card p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TerminalIcon className="size-4 text-primary" />
                    <span className="text-xs font-semibold text-foreground">
                      {t("Official Smart Engine Setup", "官方智能引擎自动准备")}
                    </span>
                  </div>
                  {codexStatus?.officialInstanceConfigured ? (
                    <Badge variant="success" size="sm">
                      {t("Ready to Use", "已就绪 · 可直接对话")}
                    </Badge>
                  ) : isInstalling ? (
                    <Badge variant="secondary" size="sm">
                      <DownloadCloudIcon className="mr-1 size-3" />
                      {t("Downloading...", "高速下载安装中")}
                    </Badge>
                  ) : codexStatus?.installPhase === "failed" ? (
                    <Badge variant="destructive" size="sm">
                      {t("Setup Failed", "准备失败")}
                    </Badge>
                  ) : (
                    <Badge variant="outline" size="sm">
                      {t("Checking...", "正在检测环境...")}
                    </Badge>
                  )}
                </div>

                <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                  {codexSetupMessage ??
                    t(
                      "Preparing your built-in official AI engine automatically. Your existing local settings remain completely untouched.",
                      "正在自动为您准备官方内置智能引擎，配置完成后即可直接开始对话，绝不影响您电脑上原有的软件设置。",
                    )}
                </p>

                {isInstalling && codexStatus ? (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>
                        {codexStatus.installPhase === "extracting"
                          ? t("Installing components...", "正在安装运行组件...")
                          : codexStatus.installPhase === "verifying"
                            ? t("Verifying environment...", "正在完成最后检查...")
                            : t(
                                "Downloading via fast acceleration channel...",
                                "正在通过国内高速通道自动下载...",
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
                    <span>
                      {codexStatus.installMessage ??
                        t("Download failed.", "下载失败，请点击重试。")}
                    </span>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={busyAction !== null}
                      onClick={() => void runCodexAutoSetup({ autoInstall: true })}
                    >
                      <RefreshCwIcon className="size-3" />
                      {t("Retry", "重试")}
                    </Button>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <SparklesIcon className="size-3 text-primary" />
                    {t("Official Default Channel", "Botvis 官方默认通道")}
                  </span>
                  <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                    <ShieldCheckIcon className="size-3" />
                    {t("Existing local settings untouched", "独立隔离 · 不影响本机原有配置")}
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
