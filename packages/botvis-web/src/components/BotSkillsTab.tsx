import { BotSettingsList } from "./BotSettingsList.tsx";
import { useCallback, useRef, useState } from "react";
import { Edit3Icon, KeyRoundIcon, LockIcon, PlusIcon, Trash2Icon, WrenchIcon } from "lucide-react";
import type { BotSkill } from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Switch } from "~/components/ui/switch";
import { BotSettingsPreview, BotSettingsTextField } from "./BotSettingsText.tsx";

import {
  bumpBotvisEventVersion,
  useBotvisApi,
  useBotvisRefreshEffect,
} from "../context/BotvisContext.tsx";
import { useBotvisText } from "../i18n.ts";
import { formatShortTimestamp, parseCsvTokens } from "../sorting.ts";

export interface BotSkillsTabProps {
  readonly botId: string;
}

export function BotSkillsTab({ botId }: BotSkillsTabProps) {
  const api = useBotvisApi();
  const t = useBotvisText();

  const [skills, setSkills] = useState<BotSkill[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [version, setVersion] = useState("1.0.0");
  const [triggersCsv, setTriggersCsv] = useState("");
  const [secretRefsCsv, setSecretRefsCsv] = useState("");
  const [content, setContent] = useState("");
  const [enabled, setEnabled] = useState(true);

  const loadSkills = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.listBotSkills(botId);
      setSkills(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Failed to load skills", "加载技能失败"));
    } finally {
      setLoading(false);
    }
  }, [api, botId, t]);

  useBotvisRefreshEffect(loadSkills);

  const formRef = useRef<HTMLFormElement>(null);
  const resetForm = () => {
    setEditingSkillId(null);
    setName("");
    setDescription("");
    setVersion("1.0.0");
    setTriggersCsv("");
    setSecretRefsCsv("");
    setContent("");
    setEnabled(true);
    setShowForm(false);
  };

  const openEdit = (skill: BotSkill) => {
    setEditingSkillId(skill.id);
    setName(skill.name);
    setDescription(skill.description);
    setVersion(skill.version);
    setTriggersCsv(skill.triggers.join(", "));
    setSecretRefsCsv((skill.secretRefs ?? []).join(", "));
    setContent(skill.content);
    setEnabled(skill.enabled);
    setShowForm(true);
    formRef.current?.scrollIntoView({ block: "start" });
  };

  const handleSaveSkill = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !content.trim()) return;
    setBusyKey("save");
    setError(null);
    const payload = {
      name: name.trim(),
      description: description.trim(),
      version: version.trim() || "1.0.0",
      triggers: parseCsvTokens(triggersCsv),
      secretRefs: parseCsvTokens(secretRefsCsv),
      content: content.trim(),
      enabled,
    };
    try {
      if (editingSkillId) {
        await api.updateBotSkill(botId, editingSkillId, payload);
      } else {
        await api.createBotSkill(botId, payload);
      }
      resetForm();
      bumpBotvisEventVersion();
      await loadSkills();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Failed to save skill", "保存技能失败"));
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleEnabled = async (skill: BotSkill) => {
    setBusyKey(`toggle:${skill.id}`);
    setError(null);
    try {
      await api.updateBotSkill(botId, skill.id, { enabled: !skill.enabled });
      bumpBotvisEventVersion();
      await loadSkills();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("Failed to toggle skill", "切换技能状态失败"),
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteSkill = async (skillId: string) => {
    setBusyKey(`delete:${skillId}`);
    setError(null);
    try {
      await api.deleteBotSkill(botId, skillId);
      bumpBotvisEventVersion();
      await loadSkills();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Failed to delete skill", "删除技能失败"));
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-4 text-xs wrap-anywhere">
      {error ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-destructive-foreground">
          {error}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background p-3 shadow-xs">
        <p className="min-w-48 flex-1 leading-relaxed text-muted-foreground">
          {t(
            "Skills define reusable step-by-step SOPs loaded on demand. Use secret:// references instead of plaintext keys.",
            "Skill 用于沉淀可复用的标准操作流程（SOP）并按需加载。请使用 secret:// 引用而非明文密钥。",
          )}
        </p>
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            if (showForm && !editingSkillId) {
              resetForm();
            } else {
              resetForm();
              setShowForm(true);
            }
          }}
        >
          <PlusIcon className="size-3.5" />
          {t("New Skill", "新建 Skill")}
        </Button>
      </div>

      {showForm ? (
        <form
          ref={formRef}
          onSubmit={(e) => void handleSaveSkill(e)}
          className="scroll-mt-3 grid grid-cols-1 gap-3 rounded-xl border border-border bg-background p-3.5 [&>*]:min-w-0 @xl:grid-cols-2"
        >
          <label className="space-y-1">
            <span className="font-medium text-foreground">{t("Skill Name", "Skill 名称")}</span>
            <Input
              size="sm"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("e.g. Deploy Health Check SOP", "例如 站点发布健康检查 SOP")}
            />
          </label>

          <label className="space-y-1">
            <span className="font-medium text-foreground">{t("Version", "版本")}</span>
            <Input
              size="sm"
              font="mono"
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              placeholder="1.0.0"
            />
          </label>

          <label className="space-y-1 @xl:col-span-2">
            <span className="font-medium text-foreground">{t("Description", "描述")}</span>
            <Input
              size="sm"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t(
                "When this skill applies and what outcome it guarantees",
                "说明触发场景和执行目标",
              )}
            />
          </label>

          <label className="space-y-1">
            <span className="font-medium text-foreground">
              {t("Trigger Keywords (CSV)", "触发关键词（逗号分隔）")}
            </span>
            <Input
              size="sm"
              value={triggersCsv}
              onChange={(e) => setTriggersCsv(e.target.value)}
              placeholder="deploy, healthcheck, ssl"
            />
          </label>

          <label className="space-y-1">
            <span className="font-medium text-foreground">
              {t("Secret References (CSV)", "所需密钥引用（逗号分隔）")}
            </span>
            <Input
              size="sm"
              font="mono"
              value={secretRefsCsv}
              onChange={(e) => setSecretRefsCsv(e.target.value)}
              placeholder="secret://cloudflare/api-token"
            />
          </label>

          <div className="space-y-1 @xl:col-span-2">
            <BotSettingsTextField
              label={t("Playbook / SOP Content", "流程步骤内容")}
              required
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={t(
                "1. Inspect status\n2. Run verification checks\n3. Report findings",
                "1. 检查状态\n2. 运行验证检查\n3. 汇总结果与风险",
              )}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 @xl:col-span-2">
            <div className="flex items-center gap-2">
              <Switch size="sm" checked={enabled} onCheckedChange={setEnabled} />
              <span className="text-muted-foreground">{t("Enabled", "启用该技能")}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Button type="button" size="xs" variant="ghost" onClick={resetForm}>
                {t("Cancel", "取消")}
              </Button>
              <Button type="submit" size="xs" disabled={busyKey === "save"}>
                {busyKey === "save"
                  ? t("Saving...", "保存中...")
                  : editingSkillId
                    ? t("Update Skill", "更新技能")
                    : t("Create Skill", "创建技能")}
              </Button>
            </div>
          </div>
        </form>
      ) : null}

      {loading && skills.length === 0 ? (
        <div className="py-10 text-center text-muted-foreground">
          {t("Loading skills...", "正在加载技能...")}
        </div>
      ) : showForm && skills.length === 0 ? null : skills.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border bg-background px-5 py-12 text-center leading-relaxed text-muted-foreground">
          <WrenchIcon className="size-10 rounded-xl bg-teal-500/10 p-2.5 text-teal-700 dark:text-teal-300" />
          <p>
            {t(
              "No skills configured for this Bot yet. Create one or promote lessons from memory proposals.",
              "该 Bot 暂无 Skill。你可以手动创建，或通过记忆提案将跨项目经验沉淀为 Skill。",
            )}
          </p>
        </div>
      ) : (
        <BotSettingsList
          items={skills}
          className="grid items-start gap-3 @3xl:grid-cols-2 [&>*:only-child]:col-span-full"
        >
          {(skill) => (
            <div
              key={skill.id}
              className="min-w-0 space-y-3 rounded-xl border border-border bg-background p-4 shadow-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="line-clamp-2 text-sm font-semibold text-foreground">
                      {skill.name}
                    </span>
                    <Badge size="sm" variant="outline">
                      v{skill.version}
                    </Badge>
                    <Badge size="sm" variant={skill.enabled ? "success" : "secondary"}>
                      {skill.enabled ? t("Enabled", "已启用") : t("Disabled", "已停用")}
                    </Badge>
                    {skill.protected ? (
                      <Badge size="sm" variant="warning">
                        <LockIcon className="mr-1 size-2.5" />
                        {t("Protected Store Skill", "受保护内置技能")}
                      </Badge>
                    ) : null}
                  </div>
                  {skill.description ? (
                    <div className="text-muted-foreground">
                      <BotSettingsPreview title={skill.name} text={skill.description} />
                    </div>
                  ) : null}
                </div>

                {!skill.protected ? (
                  <div className="flex items-center gap-2">
                    <Switch
                      size="sm"
                      checked={skill.enabled}
                      disabled={busyKey !== null}
                      onCheckedChange={() => void handleToggleEnabled(skill)}
                    />
                    <Button size="xs" variant="ghost" onClick={() => openEdit(skill)}>
                      <Edit3Icon className="size-3" />
                      {t("Edit", "编辑")}
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost-destructive"
                      disabled={busyKey !== null}
                      onClick={() => void handleDeleteSkill(skill.id)}
                    >
                      <Trash2Icon className="size-3" />
                      {t("Delete", "删除")}
                    </Button>
                  </div>
                ) : null}
              </div>

              {skill.triggers.length > 0 || (skill.secretRefs && skill.secretRefs.length > 0) ? (
                <div className="flex max-h-24 flex-wrap items-center gap-1.5 overflow-y-auto">
                  {skill.triggers.map((trigger) => (
                    <Badge key={trigger} size="sm" variant="secondary">
                      <span className="max-w-48 truncate">#{trigger}</span>
                    </Badge>
                  ))}
                  {(skill.secretRefs ?? []).map((ref) => (
                    <Badge key={ref} size="sm" variant="info">
                      <KeyRoundIcon className="size-3" />
                      <span className="max-w-48 truncate">{ref}</span>
                    </Badge>
                  ))}
                </div>
              ) : null}

              {skill.protected ? (
                <div className="rounded-md border border-amber-500/25 bg-amber-500/5 px-2.5 py-2 text-[11px] text-muted-foreground">
                  {t(
                    "Encrypted store blueprint skill (source hidden; decrypted in memory at runtime). You may create your own custom skills above.",
                    "商城受保护内置技能（原文已加密不可见，仅运行态内存加载）。你可以在上方自由新增个人自定义 Skill。",
                  )}
                </div>
              ) : (
                <div className="rounded-lg bg-muted/60 p-3 font-mono text-xs leading-relaxed text-foreground">
                  <BotSettingsPreview title={skill.name} text={skill.content} />
                </div>
              )}

              <div className="text-[11px] text-muted-foreground">
                {t("Updated", "更新于")} {formatShortTimestamp(skill.updatedAt)}
              </div>
            </div>
          )}
        </BotSettingsList>
      )}
    </div>
  );
}
