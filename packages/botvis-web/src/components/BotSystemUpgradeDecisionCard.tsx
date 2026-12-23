import { useState } from "react";
import { GitBranchIcon, ShieldCheckIcon, SparklesIcon, UnlinkIcon } from "lucide-react";
import type {
  ManagedSystemUpgradeDecisionChoice,
  ManagedSystemUpgradeSession,
} from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { useBotvisText } from "../i18n.ts";

export interface BotSystemUpgradeDecisionCardProps {
  readonly session: ManagedSystemUpgradeSession;
  readonly busy?: boolean | undefined;
  readonly onResolve: (input: {
    readonly choice: ManagedSystemUpgradeDecisionChoice;
    readonly resolutions?: Record<string, string> | undefined;
    readonly detach?: boolean | undefined;
  }) => Promise<void> | void;
}

export function BotSystemUpgradeDecisionCard({
  session,
  busy = false,
  onResolve,
}: BotSystemUpgradeDecisionCardProps) {
  const t = useBotvisText();
  const conflictFiles = Array.from(new Set(session.conflicts.map((c) => c.file)));
  const [selectedSideByFile, setSelectedSideByFile] = useState<Record<string, "ours" | "theirs">>(
    () => Object.fromEntries(conflictFiles.map((f) => [f, "theirs"])),
  );
  const [showManualDiff, setShowManualDiff] = useState(false);

  return (
    <div
      className="space-y-2.5 rounded-xl border border-amber-500/45 bg-amber-500/8 p-3 text-xs"
      data-botvis-upgrade-decision-card={session.id}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <GitBranchIcon className="size-3.5 text-amber-600 dark:text-amber-400" />
          <span>
            {t(
              `Upstream Upgrade Conflict (${session.fromVersion ?? "local"} → v${session.targetVersion})`,
              `上游更新冲突待裁决（${session.fromVersion ?? "本地"} → v${session.targetVersion}）`,
            )}
          </span>
        </div>
        <Badge variant="outline" size="sm">
          {conflictFiles.length} {t("conflict file(s)", "个冲突文件")}
        </Badge>
      </div>

      <p className="text-[11px] leading-relaxed text-muted-foreground">
        {t(
          "Your running system is completely untouched and a pre-upgrade Schema backup was saved. Choose how to resolve this shadow 3-way merge:",
          "当前运行中的旧版服务纹丝不动，且已自动完成升级前 Schema 备份。请在以下 3 选 1 方案中裁决：",
        )}
      </p>

      {session.preUpgradeBackupId ? (
        <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400">
          <ShieldCheckIcon className="size-3.5 shrink-0" />
          <span>
            {t(
              `Pre-upgrade Schema backup locked: ${session.preUpgradeBackupId}`,
              `升级前 Schema 快照已备份：${session.preUpgradeBackupId}`,
            )}
          </span>
        </div>
      ) : null}

      <div className="space-y-1.5">
        {session.conflicts.map((conflict) => (
          <div
            key={`${conflict.file}:${conflict.ours.slice(0, 32)}:${conflict.theirs.slice(0, 32)}`}
            className="rounded border border-border/70 bg-background/80 p-2 text-[11px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono font-medium text-foreground">{conflict.file}</span>
              {showManualDiff ? (
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant={selectedSideByFile[conflict.file] === "ours" ? "default" : "outline"}
                    onClick={() =>
                      setSelectedSideByFile((prev) => ({ ...prev, [conflict.file]: "ours" }))
                    }
                  >
                    {t("Keep Local (ours)", "保留本地")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={selectedSideByFile[conflict.file] === "theirs" ? "default" : "outline"}
                    onClick={() =>
                      setSelectedSideByFile((prev) => ({ ...prev, [conflict.file]: "theirs" }))
                    }
                  >
                    {t("Use Upstream (theirs)", "采用上游")}
                  </Button>
                </div>
              ) : null}
            </div>
            <pre className="mt-1.5 max-h-28 overflow-auto rounded bg-muted/40 p-1.5 font-mono text-[10px] leading-snug text-foreground">
              {conflict.rawConflictText}
            </pre>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="xs"
          variant="default"
          disabled={busy}
          onClick={() => void onResolve({ choice: "ai_intent_replay" })}
        >
          <SparklesIcon className="size-3" />
          {t("A. AI Intent Replay", "A. AI 意图重放")}
        </Button>

        {showManualDiff ? (
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={busy}
            onClick={() =>
              void onResolve({
                choice: "manual_diff_resolve",
                resolutions: selectedSideByFile,
              })
            }
          >
            {t("Apply Selected Diffs & Run Gates", "应用所选裁决并执行门禁")}
          </Button>
        ) : (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => setShowManualDiff(true)}
          >
            {t("B. Resolve Conflict Diffs", "B. 冲突 Diff 逐项裁决")}
          </Button>
        )}

        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy}
          onClick={() => void onResolve({ choice: "defer_or_detach", detach: false })}
        >
          {t("C. Defer Upgrade", "C. 暂缓升级")}
        </Button>

        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy}
          onClick={() => void onResolve({ choice: "defer_or_detach", detach: true })}
        >
          <UnlinkIcon className="size-3" />
          {t("Detach Upstream", "解除上游关联")}
        </Button>
      </div>
    </div>
  );
}
