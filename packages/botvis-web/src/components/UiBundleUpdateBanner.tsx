import { useEffect, useState } from "react";
import { RefreshCwIcon, SparklesIcon, XIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { getBotvisStoreSnapshot, subscribeBotvisStore } from "../context/BotvisContext.tsx";
import { useBotvisText } from "../i18n.ts";
import {
  dismissUiBundleBanner,
  getVisibleUiBundleVersion,
  INITIAL_UI_BUNDLE_BANNER_STATE,
  reduceUiBundleBannerEvent,
  type UiBundleBannerState,
} from "./UiBundleUpdateBanner.logic.ts";

/**
 * Listens for `ui.bundle_updated` SSE events pushed by Core Server when a new Web UI
 * bundle is activated and locks the version in persistent state so unrelated subsequent
 * SSE events never clear the banner.
 */
export function UiBundleUpdateBanner() {
  const t = useBotvisText();
  const [bannerState, setBannerState] = useState<UiBundleBannerState>(() =>
    reduceUiBundleBannerEvent(INITIAL_UI_BUNDLE_BANNER_STATE, getBotvisStoreSnapshot().lastEvent),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to external Botvis SSE store to latch ui.bundle_updated events persistently
  useEffect(() => {
    return subscribeBotvisStore(() => {
      const ev = getBotvisStoreSnapshot().lastEvent;
      if (!ev || ev.type !== "ui.bundle_updated") return;
      setBannerState((prev) => reduceUiBundleBannerEvent(prev, ev));
    });
  }, []);

  const availableVersion = getVisibleUiBundleVersion(bannerState);
  if (!availableVersion) {
    return null;
  }

  return (
    <div
      className="fixed right-4 bottom-4 z-50 flex max-w-sm items-center gap-2.5 rounded-lg border border-primary/40 bg-card px-3.5 py-2.5 text-xs shadow-lg"
      role="status"
      data-botvis-ui-bundle-banner={availableVersion}
    >
      <SparklesIcon className="size-4 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-foreground">
          {t(`UI bundle ${availableVersion} ready`, `网页端新版本 ${availableVersion} 已就绪`)}
        </div>
        <div className="text-[11px] text-muted-foreground">
          {t(
            "Refresh safely: running tasks and managed systems stay uninterrupted.",
            "无感刷新即可生效，正在运行的任务与关联系统不会中断。",
          )}
        </div>
      </div>
      <Button type="button" size="xs" variant="default" onClick={() => window.location.reload()}>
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
