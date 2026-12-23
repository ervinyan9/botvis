import { useState } from "react";
import {
  DatabaseIcon,
  LockIcon,
  PackageCheckIcon,
  ServerIcon,
  ShieldAlertIcon,
} from "lucide-react";
import type { BotPackPreviewResult } from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { useBotvisText } from "../i18n.ts";

export interface BotPackInstallConfirmCardProps {
  readonly preview: BotPackPreviewResult;
  readonly installing?: boolean | undefined;
  readonly onConfirmInstall: () => Promise<void> | void;
  readonly onCancel: () => void;
}

export function BotPackInstallConfirmCard({
  preview,
  installing = false,
  onConfirmInstall,
  onCancel,
}: BotPackInstallConfirmCardProps) {
  const t = useBotvisText();
  const [acknowledged, setAcknowledged] = useState(false);

  return (
    <div
      className="space-y-3 rounded-xl border border-amber-500/45 bg-amber-500/8 p-3 text-xs"
      data-botvis-pack-install-confirm-card=""
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <div className="font-semibold text-foreground">
              {t(
                `Confirm Permissions before Installing "${preview.manifest.name}"`,
                `安装前权限与资源确认：「${preview.manifest.name}」`,
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {t(
                `Pack v${preview.manifest.version} includes ${preview.permissionSummary.systems.length} managed system(s). Review local runtime permissions below before running the 5-step install pipeline.`,
                `该 Bot Pack (v${preview.manifest.version}) 内嵌 ${preview.permissionSummary.systems.length} 个关联系统，确认后将执行 5 步即运行流水线。`,
              )}
            </p>
          </div>
        </div>
        <Badge variant="outline" size="sm">
          v{preview.manifest.version}
        </Badge>
      </div>

      <div className="space-y-1.5 rounded-lg border border-border/70 bg-background/80 p-2.5 text-[11px]">
        <div className="flex items-center gap-1.5 font-medium text-foreground">
          <ServerIcon className="size-3.5 text-primary" />
          <span>
            {t(
              "Will start local detached daemon service(s) on auto-allocated localhost port(s)",
              "将启动本地常驻服务进程（自动分配内部空闲端口）",
            )}
          </span>
        </div>
        <div className="flex items-center gap-1.5 font-medium text-foreground">
          <DatabaseIcon className="size-3.5 text-primary" />
          <span>
            {t(
              `Will allocate isolated database Schema(s): ${preview.permissionSummary.allocatesDatabaseSchemas.join(", ")}`,
              `将分配独立数据库 Schema：${preview.permissionSummary.allocatesDatabaseSchemas.join("、")}`,
            )}
          </span>
        </div>
        <div className="flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
          <LockIcon className="size-3.5" />
          <span>
            {t(
              "Localhost-only by default (LAN exposure disabled: lanExposed = false)",
              "默认仅本机可访问，局域网访问默认关闭（lanExposed = false）",
            )}
          </span>
        </div>
      </div>

      <div className="space-y-1">
        {preview.permissionSummary.systems.map((sys) => (
          <div
            key={sys.slug}
            className="flex flex-wrap items-center justify-between gap-1.5 rounded border border-border/60 bg-background/70 px-2 py-1 text-[11px]"
          >
            <div className="flex items-center gap-1.5">
              <span className="font-medium text-foreground">{sys.name}</span>
              <Badge variant="outline" size="sm">
                {sys.permissions.schemaName}
              </Badge>
            </div>
            <Badge variant="secondary" size="sm">
              {sys.distributionMode === "forkable_source"
                ? t("Dual-Artifact (dist + Git repo)", "双交付物 (dist + 本地 Git 源码)")
                : t("Prebuilt Only (managed_prebuilt)", "闭源预编译 (仅 dist)")}
            </Badge>
          </div>
        ))}
      </div>

      <label className="flex cursor-pointer items-center gap-2 text-[11px] text-foreground">
        <input
          type="checkbox"
          checked={acknowledged}
          onChange={(e) => setAcknowledged(e.target.checked)}
        />
        <span>
          {t(
            "I confirm starting local service(s) and creating isolated database Schema(s).",
            "我已确认以上权限与资源声明，允许启动本地服务并初始化独立 Schema。",
          )}
        </span>
      </label>

      <div className="flex items-center justify-end gap-1.5">
        <Button type="button" size="xs" variant="ghost" disabled={installing} onClick={onCancel}>
          {t("Cancel", "取消")}
        </Button>
        <Button
          type="button"
          size="xs"
          variant="default"
          disabled={!acknowledged || installing}
          onClick={() => void onConfirmInstall()}
        >
          <PackageCheckIcon className="size-3.5" />
          {installing
            ? t("Installing & Starting...", "安装并启动中...")
            : t("Confirm & Run 5-Step Install", "确认并一键安装运行")}
        </Button>
      </div>
    </div>
  );
}
