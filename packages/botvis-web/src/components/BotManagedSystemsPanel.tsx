import { useCallback, useMemo, useState } from "react";
import {
  AppWindowIcon,
  DatabaseBackupIcon,
  GlobeIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  ScrollTextIcon,
  ServerIcon,
  SquareIcon,
  Trash2Icon,
  WrenchIcon,
} from "lucide-react";
import type {
  BusinessDatabaseStatus,
  ManagedSystem,
  ManagedSystemLogEntry,
  ManagedSystemMcpAccessPolicy,
  ManagedSystemStack,
} from "@botvis/contracts";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useBotvisApi, useBotvisRefreshEffect, useBotvisStore } from "../context/BotvisContext.tsx";
import { useBotvisText } from "../i18n.ts";
import { EmbeddedAppView } from "./EmbeddedAppView.tsx";

export interface BotManagedSystemsPanelProps {
  readonly botId: string;
  readonly onSendPrompt?: ((text: string) => void) | undefined;
  readonly onInsertPrompt?: ((text: string) => void) | undefined;
}

const CUSTOM_STACK_WARNING_ZH =
  "自定义技术栈可能无法自动内嵌管理界面、自动适配反代路径或自动注册 /mcp 工具。";
const CUSTOM_STACK_WARNING_EN =
  "Custom stacks may not support automatic same-origin iframe embedding, proxy base path routing, or automatic /mcp tool discovery.";

export function BotManagedSystemsPanel({
  botId,
  onSendPrompt,
  onInsertPrompt,
}: BotManagedSystemsPanelProps) {
  const t = useBotvisText();
  const api = useBotvisApi();
  const { lastEvent } = useBotvisStore();

  const [systems, setSystems] = useState<ManagedSystem[]>([]);
  const [dbStatus, setDbStatus] = useState<BusinessDatabaseStatus | null>(null);
  const [scopeFilter, setScopeFilter] = useState<"bot" | "all">("bot");
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Embedded App View state
  const [embeddedSystemId, setEmbeddedSystemId] = useState<string | null>(null);

  // Logs drawer state
  const [logsSystemId, setLogsSystemId] = useState<string | null>(null);
  const [logs, setLogs] = useState<ManagedSystemLogEntry[]>([]);

  // Create form state
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newStack, setNewStack] = useState<ManagedSystemStack>("botvis-golden-v1");
  const [confirmCustomStack, setConfirmCustomStack] = useState(false);
  const [newAutoStart, setNewAutoStart] = useState(true);
  const [newLanExposed, setNewLanExposed] = useState(false);
  const [newLanPasscode, setNewLanPasscode] = useState("");
  const [newMcpPolicy, setNewMcpPolicy] = useState<ManagedSystemMcpAccessPolicy>("workspace");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [list, db] = await Promise.all([
        api.listManagedSystems(scopeFilter === "bot" ? botId : undefined),
        api.getBusinessDbStatus().catch(() => null),
      ]);
      setSystems(list);
      setDbStatus(db);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [api, botId, scopeFilter]);

  useBotvisRefreshEffect(loadData);

  const embeddedSystem = useMemo(
    () => (embeddedSystemId ? (systems.find((s) => s.id === embeddedSystemId) ?? null) : null),
    [embeddedSystemId, systems],
  );

  const activeRefreshSignal = useMemo(() => {
    if (!embeddedSystem || !lastEvent || lastEvent.type !== "managed_system.data_changed") {
      return null;
    }
    const appSlug = typeof lastEvent.payload.appSlug === "string" ? lastEvent.payload.appSlug : "";
    if (appSlug !== embeddedSystem.slug) return null;
    const toolName =
      typeof lastEvent.payload.toolName === "string" ? lastEvent.payload.toolName : undefined;
    return { seq: lastEvent.globalSeq ?? lastEvent.sequence ?? 1, toolName };
  }, [embeddedSystem, lastEvent]);

  const handleCreate = async () => {
    if (!newName.trim() || !newSlug.trim()) {
      setErrorMsg(t("Name and slug are required", "请填写系统名称与英文标识 (slug)"));
      return;
    }
    if (newStack === "custom" && !confirmCustomStack) {
      setErrorMsg(t(CUSTOM_STACK_WARNING_EN, CUSTOM_STACK_WARNING_ZH));
      return;
    }
    setBusyId("create");
    setErrorMsg(null);
    try {
      await api.createManagedSystem({
        botId,
        name: newName.trim(),
        slug: newSlug.trim(),
        description: newDesc.trim() || null,
        stack: newStack,
        confirmCustomStack: newStack === "custom" ? confirmCustomStack : undefined,
        autoStart: newAutoStart,
        lanExposed: newLanExposed,
        lanPasscode: newLanPasscode.trim() || null,
        mcpAccessPolicy: newMcpPolicy,
        autoStartNow: newStack === "botvis-golden-v1",
      });
      setCreateOpen(false);
      setNewName("");
      setNewSlug("");
      setNewDesc("");
      setNewStack("botvis-golden-v1");
      setConfirmCustomStack(false);
      setNewLanPasscode("");
      setNoticeMsg(t("Managed system created", "关联系统已创建并完成初始化"));
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleAction = async (
    systemId: string,
    action: "start" | "stop" | "restart" | "delete",
  ) => {
    setBusyId(systemId);
    setErrorMsg(null);
    try {
      if (action === "start") await api.startManagedSystem(systemId);
      else if (action === "stop") await api.stopManagedSystem(systemId);
      else if (action === "restart") await api.restartManagedSystem(systemId);
      else if (action === "delete") {
        await api.deleteManagedSystem(systemId, false);
        if (embeddedSystemId === systemId) setEmbeddedSystemId(null);
      }
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleLan = async (sys: ManagedSystem) => {
    setBusyId(sys.id);
    setErrorMsg(null);
    try {
      await api.updateManagedSystem(sys.id, { lanExposed: !sys.lanExposed });
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleBackupSchema = async (slug?: string) => {
    setBusyId(slug ? `backup:${slug}` : "backup:full");
    setErrorMsg(null);
    try {
      const backup = await api.createBusinessDbBackup(
        slug ? { scope: "schema", slug } : { scope: "full" },
      );
      setNoticeMsg(t(`Backup saved: ${backup.fileName}`, `数据库备份已归档：${backup.fileName}`));
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenLogs = async (systemId: string) => {
    if (logsSystemId === systemId) {
      setLogsSystemId(null);
      return;
    }
    setLogsSystemId(systemId);
    try {
      const entries = await api.getManagedSystemLogs(systemId, 200);
      setLogs(entries);
    } catch {
      setLogs([]);
    }
  };

  if (embeddedSystem) {
    return (
      <EmbeddedAppView
        system={embeddedSystem}
        refreshSignal={activeRefreshSignal}
        onBack={() => setEmbeddedSystemId(null)}
        onSendToAi={(prompt, autoSend) => {
          if (autoSend && onSendPrompt) onSendPrompt(prompt);
          else if (onInsertPrompt) onInsertPrompt(prompt);
          else onSendPrompt?.(prompt);
        }}
      />
    );
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col bg-background text-xs"
      data-botvis-bot-systems-pane=""
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5 font-semibold text-foreground">
          <ServerIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{t("Managed Systems", "关联系统")}</span>
          <Badge variant="secondary" size="sm">
            {systems.length}
          </Badge>
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant={scopeFilter === "bot" ? "secondary" : "ghost"}
            onClick={() => setScopeFilter("bot")}
          >
            {t("This Bot", "当前 Bot")}
          </Button>
          <Button
            type="button"
            size="xs"
            variant={scopeFilter === "all" ? "secondary" : "ghost"}
            onClick={() => setScopeFilter("all")}
          >
            {t("Workspace", "全工作区")}
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            title={t("Refresh", "刷新")}
            onClick={() => void loadData()}
          >
            <RefreshCwIcon className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={t("Add managed system", "新建/关联业务系统")}
            data-botvis-systems-add=""
            onClick={() => setCreateOpen((v) => !v)}
          >
            <PlusIcon className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
        {errorMsg ? (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-destructive">
            {errorMsg}
          </div>
        ) : null}
        {noticeMsg ? (
          <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-emerald-700 dark:text-emerald-300">
            {noticeMsg}
          </div>
        ) : null}

        {createOpen ? (
          <div
            className="space-y-2 rounded-lg border border-border bg-card/70 p-3"
            data-botvis-systems-create-form=""
          >
            <div className="font-semibold text-foreground">
              {t("Create Managed System", "创建/关联业务系统")}
            </div>
            <Input
              size="sm"
              placeholder={t("System name (e.g. Sales CRM)", "系统名称（如：客户跟进 CRM）")}
              value={newName}
              onChange={(e) => {
                setNewName(e.target.value);
                if (!newSlug) {
                  const auto = e.target.value
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, "-")
                    .replace(/^-+|-+$/g, "")
                    .slice(0, 24);
                  if (auto.length >= 2) setNewSlug(auto);
                }
              }}
            />
            <Input
              size="sm"
              placeholder={t("Slug (e.g. sales-crm)", "英文标识 slug（如：sales-crm）")}
              value={newSlug}
              onChange={(e) => setNewSlug(e.target.value)}
            />
            <Input
              size="sm"
              placeholder={t("Short description (optional)", "系统简介（可选）")}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
            />
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                {t("App Stack Chassis", "技术底盘")}
              </label>
              <select
                value={newStack}
                onChange={(e) => {
                  setNewStack(e.target.value as ManagedSystemStack);
                  setConfirmCustomStack(false);
                }}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
              >
                <option value="botvis-golden-v1">
                  {t(
                    "Botvis Golden Stack (Hono + React/Vite + PG + /mcp, Recommended)",
                    "Botvis 黄金栈（Hono + React/Vite + 多 Schema 库 + 内置 /mcp，推荐）",
                  )}
                </option>
                <option value="custom">
                  {t("Custom Stack (Advanced)", "自定义技术栈（高级）")}
                </option>
              </select>
            </div>

            {newStack === "custom" ? (
              <label className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-800 dark:text-amber-300">
                <input
                  type="checkbox"
                  checked={confirmCustomStack}
                  onChange={(e) => setConfirmCustomStack(e.target.checked)}
                />
                <span>{t(CUSTOM_STACK_WARNING_EN, CUSTOM_STACK_WARNING_ZH)}</span>
              </label>
            ) : null}

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                {t("Cross-Bot MCP Access", "跨 Bot MCP 调用权限")}
              </label>
              <select
                value={newMcpPolicy}
                onChange={(e) => setNewMcpPolicy(e.target.value as ManagedSystemMcpAccessPolicy)}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
              >
                <option value="workspace">
                  {t("All Bots in Workspace (Default)", "工作区内所有 Bot 可调用（默认）")}
                </option>
                <option value="owner_only">{t("Only Owner Bot", "仅当前创建 Bot 可调用")}</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px]">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={newAutoStart}
                  onChange={(e) => setNewAutoStart(e.target.checked)}
                />
                <span>{t("Auto-start", "开机自启")}</span>
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={newLanExposed}
                  onChange={(e) => setNewLanExposed(e.target.checked)}
                />
                <span>{t("Expose to LAN", "允许局域网访问")}</span>
              </label>
            </div>

            {newLanExposed ? (
              <Input
                size="sm"
                type="password"
                placeholder={t("Optional LAN passcode", "局域网访问口令（可选）")}
                value={newLanPasscode}
                onChange={(e) => setNewLanPasscode(e.target.value)}
              />
            ) : null}

            <div className="flex justify-end gap-1.5 pt-1">
              <Button type="button" size="xs" variant="ghost" onClick={() => setCreateOpen(false)}>
                {t("Cancel", "取消")}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="default"
                disabled={busyId === "create"}
                onClick={() => void handleCreate()}
              >
                {busyId === "create"
                  ? t("Creating...", "创建中...")
                  : t("Create & Start", "创建并启动")}
              </Button>
            </div>
          </div>
        ) : null}

        {systems.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border/80 p-5 text-center text-muted-foreground">
            <p className="font-medium text-foreground">
              {t("No managed systems yet", "暂无关联业务系统")}
            </p>
            <p className="mt-1 leading-relaxed">
              {t(
                "Create a Golden Stack app with built-in Multi-Schema DB, /mcp tools, and embedded UI.",
                "点击右上角 + 一键创建黄金栈业务系统，自动分配端口、独立数据库 Schema、内置 /mcp 工具与内嵌管理界面。",
              )}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {systems.map((sys) => {
              const isBusy = busyId === sys.id;
              return (
                <div
                  key={sys.id}
                  className="space-y-2 rounded-lg border border-border/80 bg-card/60 p-2.5"
                  data-botvis-managed-system={sys.slug}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-semibold text-foreground">{sys.name}</span>
                        <Badge variant={sys.status === "running" ? "default" : "outline"} size="sm">
                          {sys.status}
                          {sys.reattached ? " (reattached)" : ""}
                        </Badge>
                        {sys.port ? (
                          <Badge variant="secondary" size="sm">
                            :{sys.port}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span>{sys.schemaName}</span>
                        <span>·</span>
                        <span>{sys.stack}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-0.5">
                          <WrenchIcon className="size-3" />
                          {sys.discoveredTools.length} MCP
                        </span>
                      </div>
                    </div>
                  </div>

                  {sys.lastError ? (
                    <div className="rounded border border-destructive/30 bg-destructive/8 px-2 py-1 text-[11px] text-destructive">
                      {sys.lastError}
                    </div>
                  ) : null}

                  {sys.lanExposed && sys.lanUrls.length > 0 ? (
                    <div className="rounded border border-border/60 bg-muted/30 px-2 py-1 text-[11px]">
                      <div className="flex items-center gap-1 font-medium text-foreground">
                        <GlobeIcon className="size-3 text-primary" />
                        <span>
                          {t("LAN URL", "局域网访问地址")}
                          {sys.lanPasscodeEnabled
                            ? t(" (Passcode protected)", "（已启用口令保护）")
                            : ""}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                        {sys.lanUrls[0]}
                      </div>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-1">
                    {sys.embeddable ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="default"
                        disabled={sys.status !== "running"}
                        onClick={() => setEmbeddedSystemId(sys.id)}
                      >
                        <AppWindowIcon className="size-3" />
                        {t("Open UI", "打开内嵌界面")}
                      </Button>
                    ) : null}

                    {sys.status === "running" ? (
                      <>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => void handleAction(sys.id, "restart")}
                        >
                          <RotateCcwIcon className="size-3" />
                          {t("Restart", "重启")}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => void handleAction(sys.id, "stop")}
                        >
                          <SquareIcon className="size-3" />
                          {t("Stop", "停止")}
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void handleAction(sys.id, "start")}
                      >
                        <PlayIcon className="size-3" />
                        {t("Start", "启动")}
                      </Button>
                    )}

                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() => void handleOpenLogs(sys.id)}
                    >
                      <ScrollTextIcon className="size-3" />
                      {t("Logs", "日志")}
                    </Button>

                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={isBusy}
                      onClick={() => void handleToggleLan(sys)}
                    >
                      <GlobeIcon className="size-3" />
                      {sys.lanExposed ? t("LAN On", "局域网开") : t("LAN Off", "局域网关")}
                    </Button>

                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={busyId === `backup:${sys.slug}`}
                      onClick={() => void handleBackupSchema(sys.slug)}
                    >
                      <DatabaseBackupIcon className="size-3" />
                      {t("Backup", "备份库")}
                    </Button>

                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      title={t("Delete system", "删除关联系统")}
                      disabled={isBusy}
                      onClick={() => void handleAction(sys.id, "delete")}
                    >
                      <Trash2Icon className="size-3 text-destructive" />
                    </Button>
                  </div>

                  {logsSystemId === sys.id ? (
                    <pre className="max-h-36 overflow-auto rounded border border-border/60 bg-muted/40 p-2 font-mono text-[10px] leading-relaxed text-foreground">
                      {logs.length > 0
                        ? logs.map((l) => l.line).join("\n")
                        : t("No logs yet.", "暂无日志输出。")}
                    </pre>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}

        {dbStatus ? (
          <div className="space-y-1.5 rounded-lg border border-border/70 bg-muted/20 p-2.5 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-foreground">
                {t("Shared Business DB", "共享业务数据库")} ({dbStatus.driver})
              </span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={busyId === "backup:full"}
                onClick={() => void handleBackupSchema()}
              >
                <DatabaseBackupIcon className="size-3" />
                {t("Backup All", "全库备份")}
              </Button>
            </div>
            <div className="text-muted-foreground">
              {t(
                `${dbStatus.schemas.length} isolated schema(s) · ${dbStatus.recentBackups.length} backup(s)`,
                `${dbStatus.schemas.length} 个独立隔离 Schema · ${dbStatus.recentBackups.length} 份归档备份`,
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
