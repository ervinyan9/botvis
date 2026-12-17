import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { resolveUsageAccess } from "@t3tools/client-runtime/state/usage-access";
import {
  AuthOrchestrationOperateScope,
  type ServerLogCategory,
  type ServerLogEntry,
  type ServerLogExportFormat,
  type ServerLogLevel,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { T, useGT, useMessages } from "gt-react";
import {
  AlertTriangleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  FolderOpenIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useOpenInPreferredEditor } from "../../editorPreferences";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import { m as resolveMessage } from "../../i18n/messages";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { environmentSession, readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { RefreshIcon } from "../ui/refresh-icon";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  buildSystemLogsExportInput,
  buildSystemLogsQueryInput,
  DEFAULT_SYSTEM_LOGS_FILTERS,
  formatLogEntryForClipboard,
  formatLogTimestamp,
  SYSTEM_LOG_CATEGORIES,
  type LogCategoryFilter,
  type LogLevelFilter,
  type LogTimeWindow,
  type SystemLogsFilterState,
} from "./SystemLogsSettings.logic";

const NUMBER_FORMAT = new Intl.NumberFormat();
const AUTO_REFRESH_INTERVAL_MS = 5_000;

function formatCount(value: number): string {
  return NUMBER_FORMAT.format(value);
}

function triggerFileDownload(fileName: string, mimeType: string, content: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function levelBadgeClass(level: ServerLogLevel): string {
  switch (level) {
    case "Error":
    case "Fatal":
      return "bg-destructive/12 text-destructive border-destructive/25";
    case "Warning":
      return "bg-warning/15 text-warning-foreground border-warning/30";
    case "Info":
      return "bg-primary/10 text-primary border-primary/20";
    case "Debug":
    case "Trace":
      return "bg-muted text-muted-foreground border-border/70";
  }
}

function assignStableEntryKeys(
  entries: ReadonlyArray<ServerLogEntry>,
): ReadonlyArray<{ readonly key: string; readonly entry: ServerLogEntry }> {
  const seen = new Map<string, number>();
  return entries.map((entry) => {
    const base = `${entry.timestamp}|${entry.level}|${entry.category}|${entry.message}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return { key: `${base}#${count}`, entry };
  });
}

function LogLastChecked({ checkedAt }: { readonly checkedAt: DateTime.Utc | null }) {
  const gt = useGT();
  const relative = useRelativeTimeState(checkedAt ? DateTime.formatIso(checkedAt) : null);
  if (!checkedAt || relative.status !== "relative") return null;
  return (
    <span className="text-2xs tabular-nums text-muted-foreground/75">
      {gt("Updated {time}", { time: relative.label })}
    </span>
  );
}

function LogEntryRow({
  entry,
  categoryLabel,
  levelLabel,
}: {
  readonly entry: ServerLogEntry;
  readonly categoryLabel: string;
  readonly levelLabel: string;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const { copyToClipboard } = useCopyToClipboard({
    onCopy: () =>
      toastManager.add({
        type: "success",
        title: gt("Copied log entry"),
      }),
  });
  const hasDetails = Boolean(
    entry.cause || entry.span || (entry.data && Object.keys(entry.data).length > 0),
  );

  return (
    <div className="border-b border-border/50 last:border-b-0">
      <div className="flex items-start gap-2.5 px-4 py-2.5 text-xs transition-colors hover:bg-muted/35 sm:px-5">
        <button
          type="button"
          className={cn(
            "mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground",
            hasDetails ? "cursor-pointer hover:text-foreground" : "pointer-events-none opacity-25",
          )}
          aria-expanded={expanded}
          aria-label={expanded ? gt("Collapse log details") : gt("Expand log details")}
          onClick={() => hasDetails && setExpanded((value) => !value)}
        >
          {expanded ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )}
        </button>

        <span className="w-[126px] shrink-0 font-mono text-2xs leading-5 tabular-nums text-muted-foreground">
          {formatLogTimestamp(entry.timestamp)}
        </span>

        <span
          className={cn(
            "inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-3xs leading-3.5 font-medium uppercase",
            levelBadgeClass(entry.level),
          )}
        >
          {levelLabel}
        </span>

        <span className="inline-flex shrink-0 items-center rounded bg-muted/80 px-1.5 py-0.5 text-2xs leading-4 text-muted-foreground">
          {categoryLabel}
        </span>

        <button
          type="button"
          className={cn(
            "min-w-0 flex-1 text-left font-mono text-xs leading-5 break-words text-foreground",
            hasDetails && "cursor-pointer",
          )}
          onClick={() => hasDetails && setExpanded((value) => !value)}
        >
          {entry.message}
        </button>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                onClick={() => copyToClipboard(formatLogEntryForClipboard(entry))}
                aria-label={gt("Copy log entry")}
              >
                <CopyIcon className="size-3" />
              </Button>
            }
          />
          <TooltipPopup side="top">
            <T>Copy log entry</T>
          </TooltipPopup>
        </Tooltip>
      </div>

      {expanded && hasDetails ? (
        <div className="space-y-2 border-t border-border/40 bg-muted/25 px-4 py-3 pl-10 text-xs sm:px-5 sm:pl-12">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-2xs text-muted-foreground">
            <span>
              <T>Timestamp</T>: {entry.timestamp}
            </span>
            {entry.span ? (
              <span>
                <T>Span</T>: {entry.span}
              </span>
            ) : null}
          </div>
          {entry.data && Object.keys(entry.data).length > 0 ? (
            <pre className="max-h-64 overflow-auto rounded-md border border-border/60 bg-background/80 p-2.5 font-mono text-2xs leading-4.5 text-foreground">
              {JSON.stringify(entry.data, null, 2)}
            </pre>
          ) : null}
          {entry.cause ? (
            <pre className="max-h-64 overflow-auto rounded-md border border-destructive/30 bg-destructive/6 p-2.5 font-mono text-2xs leading-4.5 whitespace-pre-wrap text-destructive">
              {entry.cause}
            </pre>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function SystemLogsSettingsPanel() {
  const gt = useGT();
  const m = useMessages();
  const { environment } = useSettingsScope();
  const environmentId = environment?.environmentId ?? null;
  const observability = environment?.serverConfig?.observability;
  const availableEditors = environment?.serverConfig?.availableEditors;
  const canOpenHostEditor = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const session = useEnvironmentQuery(
    environmentId === null ? null : environmentSession.sessionStateAtom(environmentId),
    m,
  );
  const diagnosticsAccess = resolveUsageAccess(
    {
      connectionPhase: environment?.connection.phase ?? "available",
      session: session.data,
      hasSessionError: session.error !== null,
    },
    m,
  );
  const canReadDiagnostics = diagnosticsAccess.canReadDiagnostics;

  const [filters, setFilters] = useState<SystemLogsFilterState>(DEFAULT_SYSTEM_LOGS_FILTERS);
  const [searchDraft, setSearchDraft] = useState("");
  const searchTimerRef = useRef<number | null>(null);
  const [windowAnchorMs, setWindowAnchorMs] = useState(() => Date.now());
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<ServerLogExportFormat | null>(null);
  const [isOpeningLogsDirectory, setIsOpeningLogsDirectory] = useState(false);

  const openInEditor = useOpenInPreferredEditor(environmentId, availableEditors ?? []);
  const exportLogsCommand = useAtomCommand(serverEnvironment.exportSystemLogs, {
    reportFailure: false,
  });

  const handleSearchChange = (nextValue: string) => {
    setSearchDraft(nextValue);
    if (searchTimerRef.current !== null) {
      window.clearTimeout(searchTimerRef.current);
    }
    searchTimerRef.current = window.setTimeout(() => {
      searchTimerRef.current = null;
      setFilters((current) =>
        current.query === nextValue ? current : { ...current, query: nextValue },
      );
    }, 220);
  };

  const queryInput = buildSystemLogsQueryInput(filters, windowAnchorMs);

  const { data, error, isPending, refresh } = useEnvironmentQuery(
    environmentId === null || !canReadDiagnostics
      ? null
      : serverEnvironment.systemLogs({ environmentId, input: queryInput }),
    m,
  );

  const handleRefresh = () => {
    setWindowAnchorMs(Date.now());
    refresh();
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- periodic polling timer while auto-refresh is enabled
  useEffect(() => {
    if (!autoRefresh || environmentId === null || !canReadDiagnostics) return;
    const timer = window.setInterval(() => {
      setWindowAnchorMs(Date.now());
      refresh();
    }, AUTO_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [autoRefresh, canReadDiagnostics, environmentId, refresh]);

  const categoryLabels: Readonly<Record<ServerLogCategory, string>> = {
    session: gt("Sessions"),
    config: gt("Configuration"),
    schedule: gt("Schedules"),
    update: gt("Updates"),
    provider: gt("Providers"),
    auth: gt("Auth & Relay"),
    system: gt("System"),
  };

  const levelLabels: Readonly<Record<ServerLogLevel, string>> = {
    Fatal: gt("Fatal"),
    Error: gt("Error"),
    Warning: gt("Warning"),
    Info: gt("Info"),
    Debug: gt("Debug"),
    Trace: gt("Trace"),
  };

  const handleExport = async (format: ServerLogExportFormat) => {
    if (environmentId === null || exportingFormat !== null) return;
    setExportingFormat(format);
    const result = await exportLogsCommand({
      environmentId,
      input: buildSystemLogsExportInput(filters, format, Date.now()),
    });
    setExportingFormat(null);
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      const failure = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("Failed to export logs"),
        description:
          failure instanceof Error
            ? (thrownErrorMessage(failure, resolveMessage) ?? failure.message)
            : gt("Unable to export logs."),
      });
      return;
    }
    triggerFileDownload(result.value.fileName, result.value.mimeType, result.value.content);
    toastManager.add({
      type: "success",
      title: gt("Exported {count} log entries", { count: result.value.entryCount }),
      description: result.value.fileName,
    });
  };

  const openLogsDirectory = () => {
    const logsDirectoryPath = observability?.logsDirectoryPath ?? null;
    if (
      !logsDirectoryPath ||
      environmentId === null ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setIsOpeningLogsDirectory(true);
    void (async () => {
      const result = await openInEditor(logsDirectoryPath);
      setIsOpeningLogsDirectory(false);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const failure = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt("Unable to open logs folder."),
          description:
            failure instanceof Error
              ? (thrownErrorMessage(failure, resolveMessage) ?? failure.message)
              : undefined,
        });
      }
    })();
  };

  if (!canReadDiagnostics) {
    return (
      <SettingsPageContainer>
        <SettingsSection title={gt("System Logs")}>
          <div className="px-4 py-6 text-xs text-muted-foreground sm:px-5">
            {diagnosticsAccess.error ?? gt("System logs are unavailable for this environment.")}
          </div>
        </SettingsSection>
      </SettingsPageContainer>
    );
  }

  const errorCount = (data?.levelCounts.Error ?? 0) + (data?.levelCounts.Fatal ?? 0);
  const warningCount = data?.levelCounts.Warning ?? 0;
  const infoCount = data?.levelCounts.Info ?? 0;
  const debugCount = (data?.levelCounts.Debug ?? 0) + (data?.levelCounts.Trace ?? 0);
  const readError = data ? Option.getOrNull(data.error) : null;
  const keyedEntries = data ? assignStableEntryKeys(data.entries) : [];

  return (
    <SettingsPageContainer>
      <SettingsSection
        title={gt("System Logs")}
        headerAction={
          <div className="flex flex-wrap items-center gap-1.5">
            <LogLastChecked checkedAt={data?.readAt ?? null} />
            <Button
              size="xs"
              variant={autoRefresh ? "secondary" : "ghost"}
              onClick={() => setAutoRefresh((value) => !value)}
            >
              {autoRefresh ? <T>Auto-refresh on</T> : <T>Auto-refresh</T>}
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={exportingFormat !== null}
              onClick={() => void handleExport("text")}
            >
              <DownloadIcon className="size-3.5" />
              <T>Export .log</T>
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={exportingFormat !== null}
              onClick={() => void handleExport("ndjson")}
            >
              <DownloadIcon className="size-3.5" />
              <T>Export .ndjson</T>
            </Button>
            {canOpenHostEditor && observability?.logsDirectoryPath ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      disabled={isOpeningLogsDirectory}
                      onClick={openLogsDirectory}
                      aria-label={gt("Open logs folder")}
                    >
                      <FolderOpenIcon />
                    </Button>
                  }
                />
                <TooltipPopup side="top">
                  <T>Open logs folder</T>
                </TooltipPopup>
              </Tooltip>
            ) : null}
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled={isPending}
              onClick={handleRefresh}
              aria-label={gt("Refresh logs")}
            >
              <RefreshIcon refreshing={isPending} />
            </Button>
          </div>
        }
      >
        {/* Summary bar */}
        <div className="grid grid-cols-2 border-b border-border/60 sm:grid-cols-4">
          <div className="border-r border-border/60 px-4 py-3 sm:px-5">
            <div className="text-2xs font-medium uppercase tracking-widest text-muted-foreground/70">
              <T>Matched</T>
            </div>
            <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
              {data ? formatCount(data.totalMatched) : "..."}
            </div>
          </div>
          <div className="border-border/60 px-4 py-3 sm:border-r sm:px-5">
            <div className="text-2xs font-medium uppercase tracking-widest text-muted-foreground/70">
              <T>Errors</T>
            </div>
            <div
              className={cn(
                "mt-1 font-mono text-lg font-semibold tabular-nums",
                errorCount > 0 ? "text-destructive" : "text-foreground",
              )}
            >
              {data ? formatCount(errorCount) : "..."}
            </div>
          </div>
          <div className="border-t border-r border-border/60 px-4 py-3 sm:border-t-0 sm:px-5">
            <div className="text-2xs font-medium uppercase tracking-widest text-muted-foreground/70">
              <T>Warnings</T>
            </div>
            <div
              className={cn(
                "mt-1 font-mono text-lg font-semibold tabular-nums",
                warningCount > 0 ? "text-warning-foreground" : "text-foreground",
              )}
            >
              {data ? formatCount(warningCount) : "..."}
            </div>
          </div>
          <div className="border-t border-border/60 px-4 py-3 sm:border-t-0 sm:px-5">
            <div className="text-2xs font-medium uppercase tracking-widest text-muted-foreground/70">
              <T>Log Files</T>
            </div>
            <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
              {data ? formatCount(data.scannedFilePaths.length) : "..."}
            </div>
          </div>
        </div>

        {/* Filters */}
        <div className="space-y-3 border-b border-border/60 px-4 py-3.5 sm:px-5">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="min-w-[220px] flex-1">
              <InputGroup>
                <InputGroupAddon>
                  <SearchIcon aria-hidden />
                </InputGroupAddon>
                <InputGroupInput
                  value={searchDraft}
                  onChange={(event) => handleSearchChange(event.currentTarget.value)}
                  placeholder={gt("Search message, provider, thread ID, error...")}
                  size="sm"
                />
                {searchDraft.length > 0 ? (
                  <InputGroupAddon align="inline-end">
                    <button
                      type="button"
                      onClick={() => handleSearchChange("")}
                      aria-label={gt("Clear search")}
                      className="cursor-pointer text-muted-foreground hover:text-foreground"
                    >
                      <XIcon className="size-3.5" />
                    </button>
                  </InputGroupAddon>
                ) : null}
              </InputGroup>
            </div>

            <ToggleGroup
              value={[filters.timeWindow]}
              onValueChange={(values) => {
                const next = values[0] as LogTimeWindow | undefined;
                if (!next) return;
                setWindowAnchorMs(Date.now());
                setFilters((current) => ({ ...current, timeWindow: next }));
              }}
              size="xs"
            >
              <Toggle value="1h">{gt("1h")}</Toggle>
              <Toggle value="24h">{gt("24h")}</Toggle>
              <Toggle value="7d">{gt("7d")}</Toggle>
              <Toggle value="all">{gt("All time")}</Toggle>
            </ToggleGroup>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: "all", label: gt("All levels"), count: null },
                { key: "error", label: gt("Errors"), count: errorCount },
                { key: "warning", label: gt("Warnings"), count: warningCount },
                { key: "info", label: gt("Info"), count: infoCount },
                { key: "debug", label: gt("Debug"), count: debugCount },
              ] as ReadonlyArray<{
                readonly key: LogLevelFilter;
                readonly label: string;
                readonly count: number | null;
              }>
            ).map((item) => (
              <Button
                key={item.key}
                size="micro"
                variant={filters.level === item.key ? "secondary" : "ghost"}
                onClick={() => setFilters((current) => ({ ...current, level: item.key }))}
              >
                <span>{item.label}</span>
                {item.count !== null && item.count > 0 ? (
                  <span className="ml-1 font-mono text-3xs opacity-75">
                    {formatCount(item.count)}
                  </span>
                ) : null}
              </Button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="micro"
              variant={filters.category === "all" ? "secondary" : "ghost"}
              onClick={() => setFilters((current) => ({ ...current, category: "all" }))}
            >
              <T>All modules</T>
            </Button>
            {SYSTEM_LOG_CATEGORIES.map((category) => {
              const count = data?.categoryCounts[category] ?? 0;
              return (
                <Button
                  key={category}
                  size="micro"
                  variant={filters.category === category ? "secondary" : "ghost"}
                  onClick={() =>
                    setFilters((current) => ({
                      ...current,
                      category: category as LogCategoryFilter,
                    }))
                  }
                >
                  <span>{categoryLabels[category]}</span>
                  {count > 0 ? (
                    <span className="ml-1 font-mono text-3xs opacity-75">{formatCount(count)}</span>
                  ) : null}
                </Button>
              );
            })}
          </div>
        </div>

        {/* Error notices */}
        {error || readError ? (
          <div className="space-y-1.5 border-b border-border/60 bg-destructive/5 px-4 py-3 text-xs text-destructive sm:px-5">
            {error ? (
              <div className="flex items-start gap-2">
                <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            ) : null}
            {readError ? (
              <div className="flex items-start gap-2">
                <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                <span>{readError}</span>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Entries */}
        <div className="max-h-[560px] overflow-y-auto">
          {isPending && !data ? (
            <div className="px-4 py-8 text-center text-xs text-muted-foreground sm:px-5">
              <T>Loading system logs...</T>
            </div>
          ) : keyedEntries.length > 0 && data ? (
            <>
              {keyedEntries.map(({ key, entry }) => (
                <LogEntryRow
                  key={key}
                  entry={entry}
                  categoryLabel={categoryLabels[entry.category]}
                  levelLabel={levelLabels[entry.level]}
                />
              ))}
              {data.truncated ? (
                <div className="flex items-center justify-between border-t border-border/60 bg-muted/20 px-4 py-2.5 text-2xs text-muted-foreground sm:px-5">
                  <span>
                    {gt("Showing latest {shown} of {total} matching entries.", {
                      shown: formatCount(data.entries.length),
                      total: formatCount(data.totalMatched),
                    })}
                  </span>
                  {filters.limit < 2_000 ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() =>
                        setFilters((current) => ({
                          ...current,
                          limit: Math.min(2_000, current.limit + 500),
                        }))
                      }
                    >
                      <T>Load more</T>
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : (
            <div className="px-4 py-8 text-center text-xs text-muted-foreground sm:px-5">
              <T>No log entries match the current filters.</T>
            </div>
          )}
        </div>

        {data?.logFilePath ? (
          <div className="border-t border-border/60 bg-muted/15 px-4 py-2 font-mono text-2xs text-muted-foreground/80 sm:px-5">
            {data.logFilePath}
          </div>
        ) : null}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
