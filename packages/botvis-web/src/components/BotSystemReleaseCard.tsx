import { useState } from "react";
import {
  CheckCircle2Icon,
  FileDiffIcon,
  GitBranchIcon,
  RocketIcon,
  RotateCcwIcon,
} from "lucide-react";
import type { BotSystemReleaseCard, ManagedSystemRepoDiff } from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { bumpBotvisEventVersion, useBotvisApi } from "../context/BotvisContext.tsx";
import { useBotvisText } from "../i18n.ts";

export function extractMessageSystemReleaseCard(
  meta: Record<string, unknown> | undefined,
): BotSystemReleaseCard | null {
  if (!meta) return null;
  const raw = meta.systemReleaseCard;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (!Array.isArray(rec.systems) || rec.systems.length === 0) return null;
  return rec as unknown as BotSystemReleaseCard;
}

export interface BotSystemReleaseCardViewProps {
  readonly card: BotSystemReleaseCard;
  readonly onChanged?: (() => void | Promise<void>) | undefined;
}

/**
 * Deterministic release card attached by the server at turn end whenever any owned
 * Managed System's `repo/` has unreleased edits vs `releases/current/`.
 */
export function BotSystemReleaseCardView({ card, onChanged }: BotSystemReleaseCardViewProps) {
  const t = useBotvisText();
  const api = useBotvisApi();

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmRevertId, setConfirmRevertId] = useState<string | null>(null);
  const [diffBySystem, setDiffBySystem] = useState<Readonly<Record<string, ManagedSystemRepoDiff>>>(
    {},
  );
  const [openDiffId, setOpenDiffId] = useState<string | null>(null);
  const [statusBySystem, setStatusBySystem] = useState<
    Readonly<Record<string, { readonly kind: "ok" | "error"; readonly text: string }>>
  >({});

  const handleRelease = async (systemId: string, name: string) => {
    setBusyKey(`release:${systemId}`);
    try {
      const res = await api.releaseManagedSystem(systemId);
      setStatusBySystem((prev) => ({
        ...prev,
        [systemId]: {
          kind: "ok",
          text: t(
            `Published ${res.release.releaseId} (${res.commitSha.slice(0, 7)}), health check passed.`,
            `已发布 ${name} 新版本 ${res.release.releaseId}（${res.commitSha.slice(0, 7)}），探活通过并已热切换。`,
          ),
        },
      }));
      setOpenDiffId((cur) => (cur === systemId ? null : cur));
      bumpBotvisEventVersion();
      await onChanged?.();
    } catch (err) {
      setStatusBySystem((prev) => ({
        ...prev,
        [systemId]: {
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      setBusyKey(null);
    }
  };

  const handleViewDiff = async (systemId: string) => {
    if (openDiffId === systemId) {
      setOpenDiffId(null);
      return;
    }
    setBusyKey(`diff:${systemId}`);
    try {
      const diff = await api.getManagedSystemDiff(systemId);
      setDiffBySystem((prev) => ({ ...prev, [systemId]: diff }));
      setOpenDiffId(systemId);
    } catch (err) {
      setStatusBySystem((prev) => ({
        ...prev,
        [systemId]: {
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRevert = async (systemId: string, name: string) => {
    setBusyKey(`revert:${systemId}`);
    try {
      await api.revertManagedSystemRepo(systemId);
      setConfirmRevertId(null);
      setOpenDiffId((cur) => (cur === systemId ? null : cur));
      setStatusBySystem((prev) => ({
        ...prev,
        [systemId]: {
          kind: "ok",
          text: t(
            `Reverted unreleased changes in ${name} repo/.`,
            `已撤销「${name}」repo/ 中未发布的修改。`,
          ),
        },
      }));
      bumpBotvisEventVersion();
      await onChanged?.();
    } catch (err) {
      setStatusBySystem((prev) => ({
        ...prev,
        [systemId]: {
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div
      className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/6 p-3 text-xs"
      data-botvis-system-release-card={card.id}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <GitBranchIcon className="size-3.5 text-amber-600 dark:text-amber-400" />
          <span>
            {t("Unreleased Managed System Changes Detected", "检测到关联系统源码有未发布改动")}
          </span>
          <Badge variant="outline" size="sm">
            {t(`${card.systems.length} system(s)`, `${card.systems.length} 个系统`)}
          </Badge>
        </div>
        <span className="text-[11px] text-muted-foreground">
          {t(
            "Running releases/current/ stays isolated until you publish.",
            "线上 releases/current/ 已物理隔离，测试通过后才会原子切流。",
          )}
        </span>
      </div>

      <div className="space-y-2">
        {card.systems.map((sys) => {
          const outcome = statusBySystem[sys.systemId];
          const diff = diffBySystem[sys.systemId];
          const isBusy = busyKey !== null && busyKey.endsWith(`:${sys.systemId}`);
          const isReleasedOrReverted = outcome?.kind === "ok";

          return (
            <div
              key={sys.systemId}
              className="space-y-2 rounded-md border border-border/70 bg-background/80 p-2.5"
              data-botvis-release-card-system={sys.slug}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-foreground">{sys.name}</span>
                    <Badge variant="secondary" size="sm">
                      {sys.slug}
                    </Badge>
                    <Badge variant="outline" size="sm">
                      {t(
                        `${sys.changedFiles.length || 1} file(s)`,
                        `${sys.changedFiles.length || 1} 个文件改动`,
                      )}
                    </Badge>
                  </div>
                  {sys.changedFiles.length > 0 ? (
                    <div className="mt-1 truncate font-mono text-[10px] text-muted-foreground">
                      {sys.changedFiles.slice(0, 5).join(", ")}
                      {sys.changedFiles.length > 5 ? ` +${sys.changedFiles.length - 5}` : ""}
                    </div>
                  ) : null}
                </div>

                {!isReleasedOrReverted ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="default"
                      disabled={isBusy}
                      onClick={() => void handleRelease(sys.systemId, sys.name)}
                    >
                      <RocketIcon className="size-3" />
                      {busyKey === `release:${sys.systemId}`
                        ? t("Testing & publishing...", "测试发布中...")
                        : t("Test & Release", "测试并发布新版")}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => void handleViewDiff(sys.systemId)}
                    >
                      <FileDiffIcon className="size-3" />
                      {openDiffId === sys.systemId
                        ? t("Hide Diff", "收起改动")
                        : t("View Diff", "查看改动")}
                    </Button>
                    {confirmRevertId === sys.systemId ? (
                      <>
                        <Button
                          type="button"
                          size="xs"
                          variant="destructive"
                          disabled={isBusy}
                          onClick={() => void handleRevert(sys.systemId, sys.name)}
                        >
                          {t("Confirm Revert", "确认撤销")}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          disabled={isBusy}
                          onClick={() => setConfirmRevertId(null)}
                        >
                          {t("Cancel", "取消")}
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        disabled={isBusy}
                        onClick={() => setConfirmRevertId(sys.systemId)}
                      >
                        <RotateCcwIcon className="size-3" />
                        {t("Revert", "撤销修改")}
                      </Button>
                    )}
                  </div>
                ) : null}
              </div>

              {outcome ? (
                <div
                  className={
                    outcome.kind === "ok"
                      ? "flex items-center gap-1.5 rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-700 dark:text-emerald-300"
                      : "rounded border border-destructive/40 bg-destructive/10 px-2 py-1 text-[11px] text-destructive"
                  }
                >
                  {outcome.kind === "ok" ? (
                    <CheckCircle2Icon className="size-3.5 shrink-0" />
                  ) : null}
                  <span>{outcome.text}</span>
                </div>
              ) : null}

              {openDiffId === sys.systemId && diff ? (
                <pre className="max-h-56 overflow-auto rounded border border-border/70 bg-muted/40 p-2 font-mono text-[10px] leading-relaxed text-foreground">
                  {diff.diffText || diff.statText || t("No text diff available.", "暂无文本差异。")}
                </pre>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
