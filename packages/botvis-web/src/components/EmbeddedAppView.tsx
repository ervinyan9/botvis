import { useEffect, useRef, useState } from "react";
import { ArrowLeftIcon, ExternalLinkIcon, RefreshCwIcon, SparklesIcon } from "lucide-react";
import type { ManagedSystem } from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { useBotvisText } from "../i18n.ts";
import {
  buildEmbeddedAppRefreshMessage,
  formatEmbeddedAppSendToAiPrompt,
  parseEmbeddedAppSendToAiMessage,
} from "./EmbeddedAppView.logic.ts";

export interface EmbeddedAppViewProps {
  readonly system: ManagedSystem;
  readonly refreshSignal?: { readonly seq: number; readonly toolName?: string | undefined } | null;
  readonly onBack: () => void;
  readonly onSendToAi?: ((prompt: string, autoSend: boolean) => void) | undefined;
}

export function EmbeddedAppView({
  system,
  refreshSignal,
  onBack,
  onSendToAi,
}: EmbeddedAppViewProps) {
  const t = useBotvisText();
  const isZh = t("en", "zh") === "zh";
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [lastBridgeNotice, setLastBridgeNotice] = useState<string | null>(null);

  const iframeSrc = `${system.proxyBasePath}/${reloadNonce > 0 ? `?r=${reloadNonce}` : ""}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to same-origin window postMessage events from the mounted iframe
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (iframeRef.current?.contentWindow && event.source !== iframeRef.current.contentWindow) {
        return;
      }
      const parsed = parseEmbeddedAppSendToAiMessage({
        eventOrigin: event.origin,
        expectedOrigin: window.location.origin,
        data: event.data,
        expectedAppSlug: system.slug,
      });
      if (!parsed) return;
      const prompt = formatEmbeddedAppSendToAiPrompt(parsed, isZh);
      onSendToAi?.(prompt, Boolean(parsed.autoSend));
      setLastBridgeNotice(
        isZh
          ? `已将 ${parsed.records?.length ?? 0} 条记录发送到左侧 AI 对话`
          : `Sent ${parsed.records?.length ?? 0} record(s) to Bot chat`,
      );
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [isZh, onSendToAi, system.slug]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dispatches imperative refresh postMessage to the mounted same-origin iframe
  useEffect(() => {
    if (!refreshSignal || refreshSignal.seq <= 0) return;
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const msg = buildEmbeddedAppRefreshMessage(system.slug, {
      toolName: refreshSignal.toolName,
      reason: "mcp_mutation",
    });
    win.postMessage(msg, window.location.origin);
  }, [refreshSignal, system.slug]);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col bg-background"
      data-botvis-embedded-app-view={system.slug}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={t("Back to systems", "返回关联系统列表")}
            onClick={onBack}
          >
            <ArrowLeftIcon className="size-3.5" />
          </Button>
          <span className="truncate text-xs font-semibold text-foreground">{system.name}</span>
          <Badge variant="outline" size="sm">
            {system.schemaName}
          </Badge>
          {system.discoveredTools.length > 0 ? (
            <Badge variant="secondary" size="sm">
              MCP · {system.discoveredTools.length}
            </Badge>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            title={t("Reload embedded view", "刷新内嵌界面")}
            onClick={() => {
              const win = iframeRef.current?.contentWindow;
              if (win) {
                win.postMessage(
                  buildEmbeddedAppRefreshMessage(system.slug, { reason: "manual_reload" }),
                  window.location.origin,
                );
              }
              setReloadNonce((n) => n + 1);
            }}
          >
            <RefreshCwIcon className="size-3.5" />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            title={t("Open in browser tab", "在新标签页打开")}
            onClick={() => window.open(`${system.proxyBasePath}/`, "_blank", "noopener,noreferrer")}
          >
            <ExternalLinkIcon className="size-3.5" />
          </Button>
        </div>
      </div>

      {lastBridgeNotice ? (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border/60 bg-primary/6 px-3 py-1 text-[11px] text-primary">
          <SparklesIcon className="size-3 shrink-0" />
          <span className="truncate">{lastBridgeNotice}</span>
        </div>
      ) : null}

      {system.status !== "running" ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
          <p className="font-medium text-foreground">
            {t("System is not running", "该关联系统尚未运行")}
          </p>
          <p>
            {t(
              "Start the system first to open its embedded management UI.",
              "请先启动该系统后再打开内嵌管理界面。",
            )}
          </p>
        </div>
      ) : (
        <iframe
          ref={iframeRef}
          title={system.name}
          src={iframeSrc}
          // oxlint-disable-next-line react/iframe-missing-sandbox -- same-origin reverse-proxied Golden App requires both scripts and same-origin fetch/postMessage
          sandbox="allow-same-origin allow-scripts allow-forms allow-downloads allow-popups"
          className="min-h-0 w-full flex-1 border-0 bg-background"
          data-botvis-embedded-app-iframe={system.slug}
        />
      )}
    </div>
  );
}
