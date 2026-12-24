import { useEffect, useEffectEvent, useRef, useState } from "react";
import { RefreshCwIcon, SparklesIcon, XIcon } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { getBotvisStoreSnapshot, subscribeBotvisStore } from "../context/BotvisContext.tsx";
import { useBotvisText } from "../i18n.ts";
import { BotvisBrandMark } from "./BotvisBrandMark.tsx";
import {
  canAutoReloadFrontendVersion,
  consumePendingFrontendUpdateAnnouncement,
  dismissUiBundleBanner,
  formatFrontendUpdateVersionLabel,
  FRONTEND_HOT_UPDATE_IME_MAX_WAIT_MS,
  FRONTEND_HOT_UPDATE_RELOAD_FLASH_MS,
  getVisibleUiBundleVersion,
  INITIAL_UI_BUNDLE_BANNER_STATE,
  markFrontendHotReloadInProgress,
  recordFrontendAutoReload,
  reduceFrontendHotUpdateVersion,
  reduceUiBundleBannerEvent,
  resolveDesktopWebOtaUpdateVersion,
  type UiBundleBannerState,
} from "./UiBundleUpdateBanner.logic.ts";

const POST_RELOAD_TOAST_VISIBLE_MS = 5_000;

export interface UiBundleUpdateBannerProps {
  readonly reloadPage?: () => void;
}

/**
 * Auto-reloads frontend-only updates (`ui.bundle_updated` SSE and Desktop Web OTA)
 * with a brief loading flash and post-reload toast, falling back to a manual banner if loop-guarded.
 */
export function UiBundleUpdateBanner({ reloadPage }: UiBundleUpdateBannerProps = {}) {
  const t = useBotvisText();
  const [bannerState, setBannerState] = useState<UiBundleBannerState>(() =>
    reduceUiBundleBannerEvent(INITIAL_UI_BUNDLE_BANNER_STATE, getBotvisStoreSnapshot().lastEvent),
  );
  const [reloadingVersion, setReloadingVersion] = useState<string | null>(null);
  const [nativeInstalling, setNativeInstalling] = useState(false);

  const isComposingRef = useRef(false);
  const pendingAfterCompositionRef = useRef<(() => void) | null>(null);
  const scheduledVersionRef = useRef<string | null>(null);
  const announcedOnBootRef = useRef(false);
  const triggerReload = useEffectEvent(() => {
    if (reloadPage) {
      reloadPage();
    } else {
      window.location.reload();
    }
  });

  // Show a crisp confirmation toast right after an automatic frontend hot-reload completes.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- consumes one-shot sessionStorage announcement once on mount after reload
  useEffect(() => {
    if (announcedOnBootRef.current) return;
    announcedOnBootRef.current = true;
    const pending = consumePendingFrontendUpdateAnnouncement();
    if (!pending) return;
    const label = formatFrontendUpdateVersionLabel(pending.version);
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: t(`Updated to ${label}`, `已自动更新至 ${label}`),
        description: t(
          "The interface has been updated. Active sessions continued uninterrupted.",
          "界面已自动更新完成，正在执行的会话未受影响。",
        ),
        timeout: 0,
        data: {
          dismissAfterVisibleMs: POST_RELOAD_TOAST_VISIBLE_MS,
          hideCopyButton: true,
        },
      }),
    );
  }, [t]);

  // Track active IME composition so we never cut off mid-character CJK input during an auto-reload.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to DOM IME composition events to defer auto-reload until composition ends
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleCompositionStart = () => {
      isComposingRef.current = true;
    };
    const handleCompositionEnd = () => {
      isComposingRef.current = false;
      const resume = pendingAfterCompositionRef.current;
      pendingAfterCompositionRef.current = null;
      resume?.();
    };
    window.addEventListener("compositionstart", handleCompositionStart, true);
    window.addEventListener("compositionend", handleCompositionEnd, true);
    return () => {
      window.removeEventListener("compositionstart", handleCompositionStart, true);
      window.removeEventListener("compositionend", handleCompositionEnd, true);
    };
  }, []);

  // Channel 1: Subscribe to Core Server `ui.bundle_updated` SSE events.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to external Botvis SSE store for ui.bundle_updated events
  useEffect(() => {
    return subscribeBotvisStore(() => {
      const ev = getBotvisStoreSnapshot().lastEvent;
      if (!ev || ev.type !== "ui.bundle_updated") return;
      setBannerState((prev) => reduceUiBundleBannerEvent(prev, ev));
    });
  }, []);

  // Channel 2: Subscribe to Desktop Web OTA hot-swap notifications from the Wails desktop shell.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to desktopBridge update state stream to detect live-swapped Web OTA bundles
  useEffect(() => {
    const bridge = typeof window !== "undefined" ? window.desktopBridge : undefined;
    if (!bridge || typeof bridge.onUpdateState !== "function") {
      return;
    }
    const loadedWebBundleVersion = bridge.getWebBundleVersion?.() ?? null;
    let active = true;

    const handleDesktopUpdateState = (
      state: Parameters<Parameters<typeof bridge.onUpdateState>[0]>[0],
    ) => {
      if (!active) return;
      const isInstallingNative = Boolean(state?.installing);
      setNativeInstalling(isInstallingNative);
      if (isInstallingNative) {
        setReloadingVersion(null);
        return;
      }
      const nextVersion = resolveDesktopWebOtaUpdateVersion({
        state,
        loadedWebBundleVersion,
      });
      if (!nextVersion) return;
      setBannerState((prev) => reduceFrontendHotUpdateVersion(prev, nextVersion));
    };

    const unsubscribe = bridge.onUpdateState(handleDesktopUpdateState);
    if (typeof bridge.getUpdateState === "function") {
      void bridge
        .getUpdateState()
        .then(handleDesktopUpdateState)
        .catch(() => undefined);
    }

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const availableVersion = nativeInstalling ? null : getVisibleUiBundleVersion(bannerState);
  const canAutoReload = availableVersion !== null && canAutoReloadFrontendVersion(availableVersion);

  // Trigger seamless auto-reload flash when a new frontend-only version is ready.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- coordinates timed loading overlay and browser reload when a new frontend version arrives
  useEffect(() => {
    if (!availableVersion || !canAutoReload) return;
    if (scheduledVersionRef.current === availableVersion) return;

    scheduledVersionRef.current = availableVersion;
    let cancelled = false;
    let startTimer: number | null = null;
    let reloadTimer: number | null = null;
    let imeFallbackTimer: number | null = null;

    const beginReloadFlash = () => {
      if (cancelled) return;
      if (imeFallbackTimer !== null) {
        window.clearTimeout(imeFallbackTimer);
        imeFallbackTimer = null;
      }
      pendingAfterCompositionRef.current = null;
      setReloadingVersion(availableVersion);
      reloadTimer = window.setTimeout(() => {
        if (cancelled) return;
        recordFrontendAutoReload(availableVersion);
        markFrontendHotReloadInProgress(true);
        triggerReload();
      }, FRONTEND_HOT_UPDATE_RELOAD_FLASH_MS);
    };

    if (isComposingRef.current) {
      pendingAfterCompositionRef.current = beginReloadFlash;
      imeFallbackTimer = window.setTimeout(beginReloadFlash, FRONTEND_HOT_UPDATE_IME_MAX_WAIT_MS);
    } else {
      startTimer = window.setTimeout(beginReloadFlash, 0);
    }

    return () => {
      cancelled = true;
      if (pendingAfterCompositionRef.current === beginReloadFlash) {
        pendingAfterCompositionRef.current = null;
      }
      if (startTimer !== null) {
        window.clearTimeout(startTimer);
      }
      if (reloadTimer !== null) {
        window.clearTimeout(reloadTimer);
      }
      if (imeFallbackTimer !== null) {
        window.clearTimeout(imeFallbackTimer);
      }
      if (scheduledVersionRef.current === availableVersion) {
        scheduledVersionRef.current = null;
      }
    };
  }, [availableVersion, canAutoReload]);

  if (reloadingVersion) {
    const versionLabel = formatFrontendUpdateVersionLabel(reloadingVersion);
    return (
      <div
        className="fixed inset-0 z-[100] flex items-center justify-center bg-background/75 px-4 backdrop-blur-md animate-in fade-in duration-200"
        role="status"
        aria-live="polite"
        aria-busy="true"
        data-botvis-frontend-reload-overlay={reloadingVersion}
      >
        <div className="w-full max-w-sm overflow-hidden rounded-2xl border border-border/80 bg-card/95 shadow-2xl">
          <div className="flex flex-col items-center px-6 pt-6 pb-5 text-center">
            <div className="relative mb-3.5 flex size-14 items-center justify-center rounded-2xl border border-primary/20 bg-primary/8 shadow-xs">
              <BotvisBrandMark running size="lg" />
              <span className="absolute -right-1.5 -bottom-1.5 flex size-6 items-center justify-center rounded-full border border-border bg-card shadow-xs">
                <RefreshCwIcon className="size-3.5 animate-spin text-primary" />
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold tracking-tight text-foreground">
                {t("Updating interface…", "正在更新界面…")}
              </span>
              {versionLabel ? (
                <Badge variant="secondary" size="sm" className="font-mono text-[11px]">
                  {versionLabel}
                </Badge>
              ) : null}
            </div>

            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              {t(
                "Loading the latest interface update. Active sessions will not be interrupted.",
                "正在自动加载最新版本，正在执行的会话不会中断。",
              )}
            </p>
          </div>

          <div className="h-1 w-full overflow-hidden bg-muted/60">
            <div className="h-full w-2/3 animate-pulse rounded-full bg-primary/85" />
          </div>
        </div>
      </div>
    );
  }

  if (!availableVersion || canAutoReload) {
    return null;
  }

  const versionLabel = formatFrontendUpdateVersionLabel(availableVersion);

  return (
    <div
      className="fixed right-4 bottom-4 z-50 flex max-w-sm items-center gap-2.5 rounded-lg border border-primary/40 bg-card px-3.5 py-2.5 text-xs shadow-lg"
      role="status"
      data-botvis-ui-bundle-banner={availableVersion}
    >
      <SparklesIcon className="size-4 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-foreground">
          {t(`Update ${versionLabel} ready`, `新版本 ${versionLabel} 已就绪`)}
        </div>
        <div className="text-[11px] text-muted-foreground">
          {t(
            "Refresh safely: active sessions will not be interrupted.",
            "刷新即可生效，正在执行的会话不会中断。",
          )}
        </div>
      </div>
      <Button
        type="button"
        size="xs"
        variant="default"
        onClick={() => {
          recordFrontendAutoReload(availableVersion);
          markFrontendHotReloadInProgress(true);
          triggerReload();
        }}
      >
        <RefreshCwIcon className="size-3" />
        {t("Refresh", "立即刷新")}
      </Button>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        aria-label={t("Dismiss", "稍后")}
        onClick={() => setBannerState((prev) => dismissUiBundleBanner(prev))}
      >
        <XIcon className="size-3" />
      </Button>
    </div>
  );
}
