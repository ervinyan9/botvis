import { useState } from "react";
import {
  AlertTriangleIcon,
  ArrowUpCircleIcon,
  CheckCircle2Icon,
  CloudUploadIcon,
  DownloadIcon,
  PlayIcon,
  RotateCcwIcon,
  ShieldAlertIcon,
  Trash2Icon,
  UnlinkIcon,
  XIcon,
} from "lucide-react";
import type {
  BotPackLockRecord,
  BotPackMergeConflictResolution,
  BotPackMergeResolutionChoice,
  BotPackSanitizePreviewResult,
  BotPackSmokeTestResult,
  BotPackUninstallPlan,
  BotPackUpdatePlan,
} from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";

import type { BotRosterItem } from "../api.ts";
import { useBotvisApi } from "../context/BotvisContext.tsx";
import { useBotvisText } from "../i18n.ts";

// B2 · 3-Way Semantic Merge Conflict Decision Card & Rollback / Detach Modal

export function BotPackUpdateMergeModal({
  pack,
  plan,
  onClose,
  onApplied,
  onRolledBack,
  onDetached,
}: {
  readonly pack: BotPackLockRecord;
  readonly plan: BotPackUpdatePlan;
  readonly onClose: () => void;
  readonly onApplied: () => Promise<void>;
  readonly onRolledBack: () => Promise<void>;
  readonly onDetached: () => Promise<void>;
}) {
  const api = useBotvisApi();
  const t = useBotvisText();

  const [choices, setChoices] = useState<Record<string, BotPackMergeConflictResolution>>(() => {
    const init: Record<string, BotPackMergeConflictResolution> = {};
    for (const c of plan.conflicts) init[c.id] = "merge_both";
    return init;
  });
  const [customTexts, setCustomTexts] = useState<Record<string, string>>({});
  const [confirmStructural, setConfirmStructural] = useState(
    !plan.structuralChanges.requiresExplicitConfirm,
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleApply = async () => {
    setBusy("apply");
    setError(null);
    try {
      const resolutions: BotPackMergeResolutionChoice[] = plan.conflicts.map((c) => ({
        conflictId: c.id,
        resolution: choices[c.id] ?? "keep_local",
        customText: choices[c.id] === "custom" ? customTexts[c.id] : undefined,
      }));
      await api.applyBotPackUpdate(pack.packInstanceId, {
        targetManifest: plan.targetManifest,
        resolutions,
        confirmStructuralChanges: confirmStructural,
      });
      await onApplied();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleRollback = async () => {
    setBusy("rollback");
    setError(null);
    try {
      await api.rollbackBotPackUpdate(pack.packInstanceId);
      await onRolledBack();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleDetach = async () => {
    setBusy("detach");
    setError(null);
    try {
      await api.detachBotPack(pack.packInstanceId);
      await onDetached();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-bot-pack-update-dialog=""
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-2">
            <ArrowUpCircleIcon className="size-4 text-primary" />
            <h3 className="text-sm font-semibold text-foreground">
              {t(
                `3-Way Semantic Update · ${pack.name} (v${plan.currentVersion} → v${plan.targetVersion})`,
                `四层智能更新与三路语义合并 · ${pack.name}（v${plan.currentVersion} → v${plan.targetVersion}）`,
              )}
            </h3>
          </div>
          <Button size="icon-xs" variant="ghost" onClick={onClose}>
            <XIcon className="size-4" />
          </Button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {error ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-destructive-foreground">
              {error}
            </div>
          ) : null}

          {/* Layer 1: User-Private Protection */}
          <section className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
            <div className="font-semibold text-emerald-700 dark:text-emerald-300">
              {t(
                "Layer 1 · User-Private Zone (100% Skipped & Protected)",
                "第一层 · 用户私有保护区（100% 跳过不覆盖）",
              )}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {plan.userPrivateProtected.map((item) => (
                <Badge key={item} variant="success" size="sm">
                  {item}
                </Badge>
              ))}
            </div>
          </section>

          {/* Layer 2 & 3 Summary */}
          <section className="rounded-xl border border-border bg-background/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground">
                {t(
                  `Layer 2 & 3 · Auto-merged ${plan.autoMergedSectionsCount} sections · ${plan.conflicts.length} conflict(s)`,
                  `第二/三层 · 已无冲突自动融合 ${plan.autoMergedSectionsCount} 个段落，检出 ${plan.conflicts.length} 处互斥冲突`,
                )}
              </span>
              <Badge variant="outline" size="sm">
                {plan.mergeEngine === "llm_semantic" ? "AI Semantic Merge" : "Section 3-Way Merge"}
              </Badge>
            </div>
          </section>

          {/* Structured Conflict Decision Cards */}
          {plan.conflicts.length > 0 ? (
            <section className="space-y-3" data-bot-pack-conflicts="">
              {plan.conflicts.map((conflict) => {
                const selected = choices[conflict.id] ?? "keep_local";
                return (
                  <div
                    key={conflict.id}
                    data-conflict-card={conflict.id}
                    className="space-y-2.5 rounded-xl border border-amber-500/40 bg-card p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-foreground">
                          {conflict.botName} · {conflict.sectionHeading}
                        </span>
                        <span className="ml-2 text-[11px] text-muted-foreground">
                          ({conflict.field} / {conflict.itemKey})
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {(
                          [
                            { value: "keep_local", label: t("Keep Local", "保留本地") },
                            { value: "use_upstream", label: t("Use Upstream", "采用上游") },
                            { value: "merge_both", label: t("Merge Both", "合并两者") },
                            { value: "custom", label: t("Custom", "自定义") },
                          ] as const
                        ).map((opt) => (
                          <Button
                            key={opt.value}
                            size="xs"
                            variant={selected === opt.value ? "default" : "outline"}
                            onClick={() =>
                              setChoices((prev) => ({ ...prev, [conflict.id]: opt.value }))
                            }
                          >
                            {opt.label}
                          </Button>
                        ))}
                      </div>
                    </div>

                    <p className="text-[11px] text-muted-foreground">{conflict.reason}</p>

                    <div className="grid gap-2 md:grid-cols-2">
                      <div className="rounded-lg border border-border bg-muted/30 p-2">
                        <div className="mb-1 text-[10px] font-semibold text-muted-foreground">
                          {t("Local Version", "你的本地版本")}
                        </div>
                        <pre className="max-h-36 overflow-auto whitespace-pre-wrap font-mono text-[11px]">
                          {conflict.localText || "(empty)"}
                        </pre>
                      </div>
                      <div className="rounded-lg border border-border bg-primary/5 p-2">
                        <div className="mb-1 text-[10px] font-semibold text-primary">
                          {t("Upstream Version", "上游新版内容")}
                        </div>
                        <pre className="max-h-36 overflow-auto whitespace-pre-wrap font-mono text-[11px]">
                          {conflict.upstreamText || "(empty)"}
                        </pre>
                      </div>
                    </div>

                    {selected === "custom" ? (
                      <Textarea
                        rows={4}
                        value={customTexts[conflict.id] ?? conflict.suggestedMergeText}
                        onChange={(e) =>
                          setCustomTexts((prev) => ({ ...prev, [conflict.id]: e.target.value }))
                        }
                      />
                    ) : null}
                  </div>
                );
              })}
            </section>
          ) : null}

          {/* Layer 4: Structural & Permission Changes */}
          {plan.structuralChanges.requiresExplicitConfirm ? (
            <section className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/8 p-3.5">
              <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
                <ShieldAlertIcon className="size-4" />
                <span>
                  {t("Layer 4 · Structural & Permission Changes", "第四层 · 结构与权限变更确认")}
                </span>
              </div>
              {plan.structuralChanges.addedRequiredConnectors.length > 0 ? (
                <div>
                  {t("Added required connectors: ", "新增必选连接器：")}
                  {plan.structuralChanges.addedRequiredConnectors.join(", ")}
                </div>
              ) : null}
              {plan.structuralChanges.addedPermissions.length > 0 ? (
                <div>
                  {t("Permission changes: ", "新增权限声明：")}
                  {plan.structuralChanges.addedPermissions.join(", ")}
                </div>
              ) : null}
              {plan.structuralChanges.upstreamRemovedMembers.length > 0 ? (
                <div>
                  {t(
                    "Upstream removed members (will NOT be deleted locally; marked as archived suggestion): ",
                    "上游已移除以下成员（绝不会自动删除你的本地 Bot，仅标记「上游已移除/建议归档」）：",
                  )}
                  {plan.structuralChanges.upstreamRemovedMembers.map((m) => m.name).join("、")}
                </div>
              ) : null}
              <label className="mt-2 flex items-center gap-2 font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={confirmStructural}
                  onChange={(e) => setConfirmStructural(e.target.checked)}
                />
                <span>
                  {t(
                    "I have reviewed and confirm these structural changes",
                    "我已核对并确认以上结构/权限变更",
                  )}
                </span>
              </label>
            </section>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/25 px-5 py-3">
          <div className="flex items-center gap-2">
            {pack.rollbackSnapshots.length > 0 ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy !== null}
                onClick={() => void handleRollback()}
              >
                <RotateCcwIcon className="size-3.5" />
                <span>{t("1-Click Rollback", "一键回滚上一版")}</span>
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="ghost"
              disabled={busy !== null}
              onClick={() => void handleDetach()}
            >
              <UnlinkIcon className="size-3.5" />
              <span>{t("Detach from Upstream", "脱离上游转本地维护")}</span>
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <Button size="xs" variant="outline" onClick={onClose}>
              {t("Cancel", "取消")}
            </Button>
            <Button
              size="xs"
              disabled={
                busy !== null ||
                (plan.structuralChanges.requiresExplicitConfirm && !confirmStructural)
              }
              onClick={() => void handleApply()}
            >
              <ArrowUpCircleIcon className="size-3.5" />
              <span>
                {busy === "apply"
                  ? t("Applying & Snapshotting...", "正在备份并应用更新...")
                  : t("Snapshot & Apply Update", "打回滚快照并应用更新")}
              </span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

// B3 · Reference-Counted Clean Uninstall Modal

export function BotPackUninstallModal({
  plan,
  onClose,
  onUninstalled,
}: {
  readonly plan: BotPackUninstallPlan;
  readonly onClose: () => void;
  readonly onUninstalled: () => Promise<void>;
}) {
  const api = useBotvisApi();
  const t = useBotvisText();
  const [dataDisposition, setDataDisposition] = useState<"backup" | "purge">("backup");
  const [memoryDisposition, setMemoryDisposition] = useState<"backup" | "purge">("backup");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.uninstallBotPack(plan.packInstanceId, { dataDisposition, memoryDisposition });
      await onUninstalled();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-bot-pack-uninstall-dialog=""
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
    >
      <div className="flex w-full max-w-lg flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-2xl text-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trash2Icon className="size-4 text-destructive" />
            <h3 className="text-sm font-semibold text-foreground">
              {t(`Clean Uninstall · ${plan.packName}`, `引用计数干净卸载 · ${plan.packName}`)}
            </h3>
          </div>
          <Button size="icon-xs" variant="ghost" onClick={onClose}>
            <XIcon className="size-4" />
          </Button>
        </div>

        {error ? (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-destructive-foreground">
            {error}
          </div>
        ) : null}

        <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3">
          <div>{t("Will remove exclusive resources:", "将自动清理该 Pack 专属资源：")}</div>
          <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
            <li>
              {t(`Bots (${plan.botNames.length}): `, `专属 Bot（${plan.botNames.length} 个）：`)}
              {plan.botNames.join("、")}
            </li>
            <li>
              {t(
                `Schedules: ${plan.scheduleCount}, Quick Commands: ${plan.quickCommandCount}, Webhooks: ${plan.webhookCount}`,
                `定时任务 ${plan.scheduleCount} 个、快捷命令 ${plan.quickCommandCount} 个、Webhook ${plan.webhookCount} 个`,
              )}
            </li>
          </ul>
        </div>

        {plan.connectors.length > 0 ? (
          <div className="space-y-1.5 rounded-lg border border-border bg-background/60 p-3">
            <div className="font-medium text-foreground">
              {t("Connector Reference Count Check", "连接器引用计数判定")}
            </div>
            {plan.connectors.map((c) => (
              <div key={c.connectorRef} className="flex items-center justify-between gap-2">
                <span className="font-mono">{c.connectorRef}</span>
                <Badge variant={c.action === "keep_shared" ? "success" : "secondary"} size="sm">
                  {c.action === "keep_shared"
                    ? t(`Keep (shared x${c.totalRefCount})`, `共用保留（引用 ${c.totalRefCount}）`)
                    : t("Remove (exclusive)", "独占清理")}
                </Badge>
              </div>
            ))}
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 rounded-lg border border-border p-2.5">
            <div className="font-medium text-foreground">
              {t("Isolated Business Data", "隔离业务数据目录")}
            </div>
            <label className="flex items-center gap-1.5">
              <input
                type="radio"
                checked={dataDisposition === "backup"}
                onChange={() => setDataDisposition("backup")}
              />
              <span>{t("Keep backup", "保留备份")}</span>
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="radio"
                checked={dataDisposition === "purge"}
                onChange={() => setDataDisposition("purge")}
              />
              <span>{t("Purge completely", "彻底清空")}</span>
            </label>
          </div>
          <div className="space-y-1.5 rounded-lg border border-border p-2.5">
            <div className="font-medium text-foreground">
              {t(`Bot Memories (${plan.memoryCount})`, `Bot 专属记忆（${plan.memoryCount} 条）`)}
            </div>
            <label className="flex items-center gap-1.5">
              <input
                type="radio"
                checked={memoryDisposition === "backup"}
                onChange={() => setMemoryDisposition("backup")}
              />
              <span>{t("Keep backup", "保留备份")}</span>
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="radio"
                checked={memoryDisposition === "purge"}
                onChange={() => setMemoryDisposition("purge")}
              />
              <span>{t("Purge completely", "彻底清空")}</span>
            </label>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <Button size="xs" variant="outline" onClick={onClose}>
            {t("Cancel", "取消")}
          </Button>
          <Button
            size="xs"
            variant="destructive"
            disabled={busy}
            onClick={() => void handleConfirm()}
          >
            <Trash2Icon className="size-3.5" />
            <span>
              {busy
                ? t("Uninstalling...", "正在卸载...")
                : t("Confirm Clean Uninstall", "确认一键卸载")}
            </span>
          </Button>
        </div>
      </div>
    </div>
  );
}

// B3 · 1-Minute Smoke Test Modal

export function BotPackSmokeTestModal({
  packName,
  result,
  onClose,
}: {
  readonly packName: string;
  readonly result: BotPackSmokeTestResult;
  readonly onClose: () => void;
}) {
  const t = useBotvisText();
  return (
    <div
      role="dialog"
      aria-modal="true"
      data-bot-pack-smoke-dialog=""
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
    >
      <div className="flex w-full max-w-lg flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-2xl text-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <PlayIcon className="size-4 text-primary" />
            <h3 className="text-sm font-semibold text-foreground">
              {t(`Smoke Test · ${packName}`, `1 分钟冒烟试跑报告 · ${packName}`)}
            </h3>
            <Badge variant={result.ok ? "success" : "error"} size="sm">
              {result.ok ? t("PASSED", "全部通过") : t("ISSUES FOUND", "存在异常")}
            </Badge>
          </div>
          <Button size="icon-xs" variant="ghost" onClick={onClose}>
            <XIcon className="size-4" />
          </Button>
        </div>

        <div className="space-y-2">
          {result.steps.map((step) => (
            <div
              key={step.id}
              className="flex items-start justify-between gap-2 rounded-lg border border-border bg-background/60 p-2.5"
            >
              <div>
                <div className="font-medium text-foreground">{step.label}</div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">{step.detail}</div>
              </div>
              <Badge
                variant={
                  step.status === "pass" ? "success" : step.status === "warn" ? "warning" : "error"
                }
                size="sm"
              >
                {step.status === "pass" ? (
                  <CheckCircle2Icon className="size-3" />
                ) : (
                  <AlertTriangleIcon className="size-3" />
                )}
              </Badge>
            </div>
          ))}
        </div>

        <div className="flex justify-end">
          <Button size="xs" onClick={onClose}>
            {t("Done", "关闭")}
          </Button>
        </div>
      </div>
    </div>
  );
}

// B4 · Packager & Sanitizer + .botpack Export / Cloud Publish Wizard Modal

export function BotPackExportPublishModal({
  bots,
  canPublishCloud,
  onClose,
  onPublished,
}: {
  readonly bots: ReadonlyArray<BotRosterItem>;
  readonly canPublishCloud: boolean;
  readonly onClose: () => void;
  readonly onPublished: (message: string) => Promise<void>;
}) {
  const api = useBotvisApi();
  const t = useBotvisText();

  const [selectedBotIds, setSelectedBotIds] = useState<string[]>(() => {
    const first = bots.find((b) => b.id !== "bot-default") ?? bots[0];
    return first ? [first.id] : [];
  });
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [version, setVersion] = useState("1.0.0");
  const category = "general";
  const [description, setDescription] = useState("");
  const [changelog, setChangelog] = useState("Initial release");
  const [preview, setPreview] = useState<BotPackSanitizePreviewResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const toggleBot = (botId: string) => {
    setSelectedBotIds((prev) =>
      prev.includes(botId) ? prev.filter((id) => id !== botId) : [...prev, botId],
    );
    setPreview(null);
  };

  const handleRunSanitize = async () => {
    if (selectedBotIds.length === 0) {
      setError(t("Select at least one Bot.", "请至少选择一个 Bot。"));
      return;
    }
    setBusy("sanitize");
    setError(null);
    try {
      const res = await api.previewSanitizedBotPack({
        botIds: selectedBotIds,
        name: name.trim() || undefined,
        slug: slug.trim() || undefined,
        version: version.trim() || "1.0.0",
        category,
        description: description.trim() || undefined,
        changelog: changelog.trim() || undefined,
      });
      setPreview(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleDownloadBotpack = async () => {
    setBusy("export");
    setError(null);
    try {
      const res = await api.exportBotPackBundle(
        preview ? { manifest: preview.manifest } : { botIds: selectedBotIds },
      );
      const blob = new Blob([JSON.stringify(res.bundle, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      await onPublished(
        t(`Exported ${res.filename} successfully.`, `已脱敏并导出离线包 ${res.filename}。`),
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handlePublishCloud = async () => {
    setBusy("publish");
    setError(null);
    try {
      const res = await api.publishBotPackToCloudStore(
        preview ? { manifest: preview.manifest } : { botIds: selectedBotIds },
      );
      await onPublished(
        t(
          `Published Bot Pack "${res.listing.name}" (v${res.listing.latestVersion}) to Cloud Store.`,
          `已将脱敏后的 Bot Pack「${res.listing.name}」（v${res.listing.latestVersion}）上架至云端商城。`,
        ),
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-bot-pack-export-dialog=""
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl text-xs">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-2">
            <CloudUploadIcon className="size-4 text-primary" />
            <h3 className="text-sm font-semibold text-foreground">
              {t(
                "Packager & Sanitizer · Export .botpack or Publish to Store",
                "一键脱敏打包器 · 导出 .botpack 离线分享 / 上架云端商城",
              )}
            </h3>
          </div>
          <Button size="icon-xs" variant="ghost" onClick={onClose}>
            <XIcon className="size-4" />
          </Button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-destructive-foreground">
              {error}
            </div>
          ) : null}

          <div className="space-y-1.5">
            <div className="font-medium text-foreground">
              {t(
                `Select Bots to Package (${selectedBotIds.length} selected, choose 2+ for Multi-Bot Cluster)`,
                `选择要打包的 Bot（已选 ${selectedBotIds.length} 个；多选自动打包为多 Bot 协同集群）`,
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {bots.map((bot) => {
                const active = selectedBotIds.includes(bot.id);
                return (
                  <Button
                    key={bot.id}
                    size="xs"
                    variant={active ? "default" : "outline"}
                    onClick={() => toggleBot(bot.id)}
                  >
                    {bot.name}
                  </Button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-3">
            <Input
              size="sm"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("Pack Name (optional)", "包名称（留空沿用主 Bot）")}
            />
            <Input
              size="sm"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder={t("Slug (e.g. ecom-pack)", "Slug（如 ecom-pack）")}
            />
            <Input
              size="sm"
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              placeholder="1.0.0"
            />
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <Input
              size="sm"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("Description", "简要介绍")}
            />
            <Input
              size="sm"
              value={changelog}
              onChange={(e) => setChangelog(e.target.value)}
              placeholder={t("Changelog", "更新日志")}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border bg-muted/30 p-3">
            <div>
              <div className="font-medium text-foreground">
                {t(
                  "Step 1 · Run Privacy Sanitizer & Diff Preview",
                  "第一步 · 扫描私人路径、密钥、内部地址并生成脱敏预览",
                )}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {t(
                  "Abstracts author model to model tier and converts secrets/paths into portable slots.",
                  "自动脱敏 /Users 路径、私有项目名、邮箱、密钥，并将作者特定模型抽象为建议档位。",
                )}
              </div>
            </div>
            <Button size="xs" disabled={busy !== null} onClick={() => void handleRunSanitize()}>
              {busy === "sanitize"
                ? t("Scanning...", "扫描中...")
                : t("Preview Sanitize Diff", "执行脱敏扫描")}
            </Button>
          </div>

          {preview ? (
            <section className="space-y-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-foreground">
                  {t(
                    `Sanitized Manifest v2 Ready (${preview.manifest.kind}, ${preview.manifest.bots.length} Bot(s), model tier: ${preview.abstractedModelTier})`,
                    `脱敏清单就绪（${preview.manifest.kind === "cluster" ? "多 Bot 集群" : "单 Bot"} · ${preview.manifest.bots.length} 成员 · 建议档位 ${preview.abstractedModelTier}）`,
                  )}
                </div>
                <Badge variant="success" size="sm">
                  {t(
                    `${preview.findings.length} sanitized items`,
                    `已脱敏 ${preview.findings.length} 处敏感项`,
                  )}
                </Badge>
              </div>
              {preview.findings.length > 0 ? (
                <div className="max-h-44 space-y-1.5 overflow-auto">
                  {preview.findings.map((f) => (
                    <div
                      key={f.id}
                      className="rounded-md border border-border/70 bg-card px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-foreground">
                          [{f.category}] {f.memberLogicalKey}.{f.field}
                        </span>
                        <span className="text-muted-foreground">{f.reason}</span>
                      </div>
                      <div className="mt-1 font-mono text-[10px]">
                        <span className="text-destructive line-through">{f.original}</span>
                        {" → "}
                        <span className="text-emerald-600 dark:text-emerald-400">
                          {f.replacement}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-muted-foreground">
                  {t(
                    "No private paths or raw secrets detected.",
                    "未检出明文密钥或个人路径，可直接导出/发布。",
                  )}
                </div>
              )}
            </section>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/25 px-5 py-3">
          <Button size="xs" variant="outline" onClick={onClose}>
            {t("Cancel", "取消")}
          </Button>
          <div className="flex items-center gap-2">
            <Button
              size="xs"
              variant="outline"
              disabled={busy !== null || selectedBotIds.length === 0}
              onClick={() => void handleDownloadBotpack()}
            >
              <DownloadIcon className="size-3.5" />
              <span>{t("Export .botpack File", "导出 .botpack 离线包")}</span>
            </Button>
            <Button
              size="xs"
              disabled={busy !== null || selectedBotIds.length === 0 || !canPublishCloud}
              onClick={() => void handlePublishCloud()}
            >
              <CloudUploadIcon className="size-3.5" />
              <span>
                {canPublishCloud
                  ? t("Publish Pack to Cloud Store", "上架完整 Pack 到云端商城")
                  : t("Sign in to Publish", "登录后可上架云端")}
              </span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
