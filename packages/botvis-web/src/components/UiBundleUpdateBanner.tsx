import { useState } from "react";
import { RefreshCwIcon, SparklesIcon, XIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { useBotvisStore } from "../context/BotvisContext.tsx";
import { useBotvisText } from "../i18n.ts";

/**
 * Listens for `ui.bundle_updated` SSE events pushed by Core Server when a new Web UI
 * bundle is activated and offers a one-click refresh without interrupting running tasks.
 */
export function UiBundleUpdateBanner() {
  const t = useBotvisText();
  const { lastEvent } = useBotvisStore();
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);

  const availableVersion =
    lastEvent?.type === "ui.bundle_updated" && typeof lastEvent.payload.activeVersion === "string"
      ? lastEvent.payload.activeVersion
      : null;

  if (!availableVersion || availableVersion === dismissedVersion) {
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
        onClick={() => setDismissedVersion(availableVersion)}
      >
        <XIcon className="size-3" />
      </Button>
    </div>
  );
}
