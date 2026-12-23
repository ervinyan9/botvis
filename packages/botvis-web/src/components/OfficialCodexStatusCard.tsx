import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2Icon,
  DownloadCloudIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TerminalIcon,
} from "lucide-react";
import type {
  BotvisAccountState,
  BotvisOfficialClaudeStatus,
  BotvisOfficialCodexStatus,
} from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";

import { openBotvisWelcomeOnboarding, useBotvisApi } from "../context/BotvisContext.tsx";
import { useBotvisText } from "../i18n.ts";
import {
  computeCodexInstallProgressPercent,
  formatByteProgress,
  isClaudeInstallInProgress,
  isCodexInstallInProgress,
} from "./WelcomeOnboardingModal.logic.ts";

export interface OfficialCodexStatusCardProps {
  readonly account: BotvisAccountState | null;
}

export function OfficialCodexStatusCard({ account }: OfficialCodexStatusCardProps) {
  const api = useBotvisApi();
  const t = useBotvisText();

  const [status, setStatus] = useState<BotvisOfficialCodexStatus | null>(null);
  const [claudeStatus, setClaudeStatus] = useState<BotvisOfficialClaudeStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const connected = Boolean(account?.connected);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads official Codex & Claude status on mount and when login status changes
  useEffect(() => {
    let cancelled = false;
    const load = async (_connected: boolean) => {
      const [nextCodex, nextClaude] = await Promise.all([
        api.getOfficialCodexStatus().catch(() => null),
        api.getOfficialClaudeStatus().catch(() => null),
      ]);
      if (cancelled) return;
      if (nextCodex) setStatus(nextCodex);
      if (nextClaude) setClaudeStatus(nextClaude);
    };
    void load(connected);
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
        const [codexRes, claudeRes] = await Promise.all([
          api.setupOfficialCodex({ autoInstall, setAsDefault: true }),
          api.setupOfficialClaude({ autoInstall }).catch(() => null),
        ]);
        setStatus(codexRes.status);
        if (claudeRes) setClaudeStatus(claudeRes.status);
        setMessage(
          claudeRes && claudeRes.message && claudeRes.message !== codexRes.message
            ? `${codexRes.message} ${claudeRes.message}`
            : codexRes.message,
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [account?.connected, api],
  );

  // Poll install progress while downloading/extracting/verifying
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls Codex & Claude CLI installation progress until complete
  useEffect(() => {
    const codexInProgress = isCodexInstallInProgress(status);
    const claudeInProgress = isClaudeInstallInProgress(claudeStatus);
    if (!codexInProgress && !claudeInProgress) return;
    const timer = window.setInterval(() => {
      if (codexInProgress) {
        void api
          .getOfficialCodexStatus()
          .then((next) => {
            setStatus(next);
            if (
              next.installPhase === "succeeded" ||
              (next.codexCliInstalled && !next.officialInstanceConfigured)
            ) {
              void api
                .setupOfficialCodex({ autoInstall: false, setAsDefault: true })
                .then((res) => setStatus(res.status))
                .catch(() => {});
            }
          })
          .catch(() => {});
      }
      if (claudeInProgress) {
        void api
          .getOfficialClaudeStatus()
          .then((next) => {
            setClaudeStatus(next);
            if (
              next.installPhase === "succeeded" ||
              (next.claudeCliInstalled && !next.officialInstanceConfigured)
            ) {
              void api
                .setupOfficialClaude({ autoInstall: false })
                .then((res) => setClaudeStatus(res.status))
                .catch(() => {});
            }
          })
          .catch(() => {});
      }
    }, 1200);
    return () => window.clearInterval(timer);
  }, [api, claudeStatus, status]);

  const installing = isCodexInstallInProgress(status) || isClaudeInstallInProgress(claudeStatus);
  const percent = status
    ? computeCodexInstallProgressPercent(status.installDownloadedBytes, status.installTotalBytes)
    : null;
  const claudePercent = claudeStatus
    ? computeCodexInstallProgressPercent(
        claudeStatus.installDownloadedBytes,
        claudeStatus.installTotalBytes,
      )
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
                {t("Official Built-in Smart Engine", "官方默认智能引擎")}
              </h2>
              {status?.officialInstanceConfigured ? (
                <Badge variant="success" size="sm">
                  <CheckCircle2Icon className="mr-1 size-3" />
                  {status.officialInstanceIsDefault
                    ? t("Ready · Default", "已就绪 · 默认使用")
                    : t("Ready", "已就绪")}
                </Badge>
              ) : installing ? (
                <Badge variant="secondary" size="sm">
                  <DownloadCloudIcon className="mr-1 size-3" />
                  {t("Installing...", "高速下载中")}
                </Badge>
              ) : (
                <Badge variant="outline" size="sm">
                  {status?.codexCliInstalled
                    ? t("Engine Ready", "运行组件已就绪")
                    : t("Not Installed Yet", "待自动安装")}
                </Badge>
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t(
                "Automatically prepares the built-in official chat engine after sign-in, with zero manual setup and full isolation from your existing settings.",
                "登录后自动为您备好官方默认对话引擎，无需手动填密钥或折腾环境，且与您电脑上原有的软件设置完全隔离、互不干扰。",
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
              ? t("Re-sync Engine", "重新同步官方通道")
              : status?.codexCliInstalled
                ? t("Enable Official Channel", "一键自动配置")
                : t("Auto-Install & Enable", "一键安装并开启")}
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

      {isCodexInstallInProgress(status) && status ? (
        <div className="space-y-1.5 rounded-lg border border-border/70 bg-background/70 p-3">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>
              Codex:{" "}
              {status.installPhase === "extracting"
                ? t("Installing components...", "正在安装运行组件...")
                : status.installPhase === "verifying"
                  ? t("Verifying environment...", "正在完成最后检查...")
                  : t(
                      "Downloading via fast acceleration channel...",
                      "正在通过国内高速通道自动下载...",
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

      {isClaudeInstallInProgress(claudeStatus) && claudeStatus ? (
        <div className="space-y-1.5 rounded-lg border border-border/70 bg-background/70 p-3">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>
              Claude Code:{" "}
              {claudeStatus.installPhase === "extracting"
                ? t("Installing components...", "正在安装运行组件...")
                : claudeStatus.installPhase === "verifying"
                  ? t("Verifying environment...", "正在校验运行状态...")
                  : t(
                      "Downloading via fast acceleration channel...",
                      "正在通过国内高速通道自动下载...",
                    )}
            </span>
            <span className="font-mono tabular-nums">
              {formatByteProgress(
                claudeStatus.installDownloadedBytes,
                claudeStatus.installTotalBytes,
              )}
              {claudePercent !== null ? ` (${claudePercent}%)` : ""}
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-300"
              style={{ width: `${claudePercent ?? 18}%` }}
            />
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
        <span>
          Codex:
          <strong className="ml-1 font-medium text-foreground">
            {status?.codexCliInstalled
              ? t(
                  `Installed (v${status.codexCliVersion ?? "latest"})`,
                  `已就绪（v${status.codexCliVersion ?? "最新"}）`,
                )
              : t("Not installed yet", "待自动安装")}
          </strong>
        </span>
        <span>
          Claude Code:
          <strong className="ml-1 font-medium text-foreground">
            {claudeStatus?.claudeCliInstalled
              ? t(
                  `Installed (v${claudeStatus.claudeCliVersion ?? "latest"})`,
                  `已就绪（v${claudeStatus.claudeCliVersion ?? "最新"}）`,
                )
              : t("Not installed yet", "待自动安装")}
          </strong>
        </span>
        <span>
          {t("Channel:", "服务通道：")}
          <strong className="ml-1 font-medium text-foreground">
            {t("Botvis Official Cloud", "Botvis 官方默认通道")}
          </strong>
        </span>
        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
          <ShieldCheckIcon className="size-3.5" />
          {t("Existing local settings protected", "本机原有配置独立保护")}
        </span>
      </div>
    </section>
  );
}
