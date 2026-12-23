import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2Icon,
  DownloadCloudIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TerminalIcon,
} from "lucide-react";
import type { BotvisAccountState, BotvisOfficialCodexStatus } from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";

import { openBotvisWelcomeOnboarding, useBotvisApi } from "../context/BotvisContext.tsx";
import { useBotvisText } from "../i18n.ts";
import {
  computeCodexInstallProgressPercent,
  formatByteProgress,
  isCodexInstallInProgress,
} from "./WelcomeOnboardingModal.logic.ts";

export interface OfficialCodexStatusCardProps {
  readonly account: BotvisAccountState | null;
}

export function OfficialCodexStatusCard({ account }: OfficialCodexStatusCardProps) {
  const api = useBotvisApi();
  const t = useBotvisText();

  const [status, setStatus] = useState<BotvisOfficialCodexStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const connected = Boolean(account?.connected);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads official Codex status on mount and when login status changes
  useEffect(() => {
    let cancelled = false;
    const shouldRefresh = connected || !connected;
    if (!shouldRefresh) return;
    void api
      .getOfficialCodexStatus()
      .then((next) => {
        if (!cancelled) setStatus(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [api, connected]);

  const handleAutoSetup = useCallback(
    async (autoInstall = true) => {
      if (!account?.connected) {
        openBotvisWelcomeOnboarding();
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const res = await api.setupOfficialCodex({ autoInstall, setAsDefault: true });
        setStatus(res.status);
        setMessage(res.message);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [account?.connected, api],
  );

  // Poll install progress while downloading/extracting/verifying
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls Codex CLI managed installation progress until complete
  useEffect(() => {
    if (!isCodexInstallInProgress(status)) return;
    const timer = window.setInterval(() => {
      void api
        .getOfficialCodexStatus()
        .then((next) => {
          setStatus(next);
          if (
            next.installPhase === "succeeded" ||
            (next.codexCliInstalled && !next.officialInstanceConfigured)
          ) {
            void handleAutoSetup(false);
          }
        })
        .catch(() => {});
    }, 1200);
    return () => window.clearInterval(timer);
  }, [api, handleAutoSetup, status]);

  const installing = isCodexInstallInProgress(status);
  const percent = status
    ? computeCodexInstallProgressPercent(status.installDownloadedBytes, status.installTotalBytes)
    : null;

  return (
    <section
      data-testid="botvis-official-codex-card"
      className="rounded-xl border border-border bg-card p-5 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
            <TerminalIcon className="size-4.5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-foreground">
                {t("Official Default Codex CLI (Isolated)", "Codex CLI 自动装配与官方默认通道")}
              </h2>
              {status?.officialInstanceConfigured ? (
                <Badge variant="success" size="sm">
                  <CheckCircle2Icon className="mr-1 size-3" />
                  {status.officialInstanceIsDefault
                    ? t("Configured · Default", "已装配 · 默认推荐")
                    : t("Configured", "已装配")}
                </Badge>
              ) : installing ? (
                <Badge variant="secondary" size="sm">
                  <DownloadCloudIcon className="mr-1 size-3" />
                  {t("Installing...", "镜像安装中")}
                </Badge>
              ) : (
                <Badge variant="outline" size="sm">
                  {status?.codexCliInstalled
                    ? t(
                        `CLI v${status.codexCliVersion ?? ""} detected`,
                        `检测到本地 CLI v${status.codexCliVersion ?? ""}`,
                      )
                    : t("CLI Not Installed", "未安装 CLI")}
                </Badge>
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t(
                "Registers isolated instance codex_botvis_official pointing to https://gateway.botvis.dev/v1/llm. Tokens are injected securely without modifying ~/.codex/auth.json or config.toml.",
                "自动注册隔离实例 codex_botvis_official 指向 https://gateway.botvis.dev/v1/llm，令牌由本地密钥库安全注入，绝不覆写您原有的 ~/.codex/auth.json 或 config.toml。",
              )}
            </p>
          </div>
        </div>

        <Button
          type="button"
          size="xs"
          variant={status?.officialInstanceConfigured ? "outline" : "default"}
          disabled={busy || installing}
          onClick={() => void handleAutoSetup(true)}
        >
          {busy ? (
            <RefreshCwIcon className="size-3.5 animate-spin" />
          ) : (
            <SparklesIcon className="size-3.5" />
          )}
          <span>
            {status?.officialInstanceConfigured
              ? t("Re-sync Official Codex", "重新同步官方通道")
              : status?.codexCliInstalled
                ? t("Configure Official Codex", "一键隔离装配")
                : t("Install & Configure Codex", "镜像自动安装并装配")}
          </span>
        </Button>
      </div>

      {message ? (
        <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-foreground">
          {message}
        </div>
      ) : null}

      {error ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive-foreground">
          {error}
        </div>
      ) : null}

      {installing && status ? (
        <div className="space-y-1.5 rounded-lg border border-border/70 bg-background/70 p-3">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>
              {status.installPhase === "extracting"
                ? t("Extracting Codex CLI...", "正在解压 Codex CLI...")
                : status.installPhase === "verifying"
                  ? t("Verifying Codex CLI...", "正在校验 Codex CLI...")
                  : t(
                      `Downloading from ${status.cliMirrorBaseUrl ?? "upstream"}...`,
                      `正通过国内加速镜像（${status.cliMirrorBaseUrl ?? "官方源"}）下载...`,
                    )}
            </span>
            <span className="font-mono tabular-nums">
              {formatByteProgress(status.installDownloadedBytes, status.installTotalBytes)}
              {percent !== null ? ` (${percent}%)` : ""}
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-300"
              style={{ width: `${percent ?? 18}%` }}
            />
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
        <span>
          {t("CLI Status:", "CLI 检测：")}
          <strong className="ml-1 font-medium text-foreground">
            {status?.codexCliInstalled
              ? `${status.codexCliSource === "managed" ? t("Managed", "托管版") : t("Local", "本机")} v${status.codexCliVersion ?? "unknown"}`
              : t("Not detected (auto-install available)", "未安装（支持一键镜像自动安装）")}
          </strong>
        </span>
        <span>
          {t("Endpoint:", "官方端点：")}
          <code className="ml-1 rounded bg-muted px-1 py-0.5 font-mono text-[10.5px]">
            {status?.officialGatewayUrl ?? "https://gateway.botvis.dev/v1/llm"}
          </code>
        </span>
        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
          <ShieldCheckIcon className="size-3.5" />
          {t("~/.codex/auth.json & config.toml protected", "本地 ~/.codex 隔离保护")}
        </span>
      </div>
    </section>
  );
}
