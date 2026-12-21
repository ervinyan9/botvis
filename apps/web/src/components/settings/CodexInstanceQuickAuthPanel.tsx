import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthProvidersManageScope,
  ProviderDriverKind,
  type DiscoveredLocalProviderAccount,
  type EnvironmentId,
  type ProviderImportCodexAccountsResult,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import {
  CheckIcon,
  FolderSearchIcon,
  GlobeIcon,
  KeyRoundIcon,
  MailIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { T, useGT } from "gt-react";

import { usePersistEnvironmentProviderInstanceMutation } from "../../hooks/useSettings";
import { m as resolveMessage } from "../../i18n/messages";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { CodexJsonImportSection, type LoadedJsonFile } from "./CodexJsonImportSection";
import {
  buildCodexJsonImportPreview,
  toCodexImportEntryInput,
} from "./CodexJsonImportSection.logic";

const CODEX_DRIVER = ProviderDriverKind.make("codex");

export type CodexInstanceQuickAuthMode = "local" | "json";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizePathText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().replace(/[\\/]+$/, "");
  return trimmed.length > 0 ? trimmed : undefined;
}

function isAccountBoundToCurrentInstance(
  account: DiscoveredLocalProviderAccount,
  instanceId: ProviderInstanceId,
  settings: ServerSettings,
): boolean {
  const entry = settings.providerInstances?.[instanceId];
  const config = isRecord(entry?.config) ? entry.config : undefined;
  const accountConfig = isRecord(account.instanceConfig.config)
    ? account.instanceConfig.config
    : undefined;
  const migratedApiBaseUrl = normalizePathText(accountConfig?.apiBaseUrl);
  if (migratedApiBaseUrl) {
    const currentApiBaseUrl = normalizePathText(config?.apiBaseUrl);
    return (
      currentApiBaseUrl !== undefined &&
      currentApiBaseUrl.toLowerCase() === migratedApiBaseUrl.toLowerCase()
    );
  }
  const shadowHome = normalizePathText(config?.shadowHomePath);
  const homePath = normalizePathText(config?.homePath);
  const accountDisplay = normalizePathText(account.displayPath);
  const accountFull = normalizePathText(account.homePath);

  if (shadowHome) {
    return shadowHome === accountDisplay || shadowHome === accountFull;
  }
  if (homePath) {
    return homePath === accountDisplay || homePath === accountFull;
  }
  return instanceId === "codex" && account.isDefaultHome;
}

function formatCodexAuthKind(
  authKind: string | undefined,
  plan: string | undefined,
  gt: ReturnType<typeof useGT>,
): string | null {
  if (!authKind) return null;
  const base =
    authKind === "chatgpt"
      ? "ChatGPT"
      : authKind === "keyring"
        ? gt("Keychain")
        : authKind === "apiKey"
          ? gt("API key")
          : authKind;
  return plan ? `${base} · ${plan}` : base;
}

function buildBoundCodexInstanceConfig(
  account: DiscoveredLocalProviderAccount,
  existingInstance: ProviderInstanceConfig | undefined,
  provider: ServerProvider | undefined,
): ProviderInstanceConfig {
  const existingConfig = isRecord(existingInstance?.config) ? existingInstance.config : {};
  const accountConfig = isRecord(account.instanceConfig.config)
    ? account.instanceConfig.config
    : undefined;
  const migratedApiBaseUrl = normalizePathText(accountConfig?.apiBaseUrl);
  const nextConfig: Record<string, unknown> = { ...existingConfig };
  // Clear any stale shadowHomePath so Codex CLI reads auth directly from the bound/isolated home.
  delete nextConfig.shadowHomePath;
  nextConfig.enabled = true;
  nextConfig.setupMode = "existing";

  const displayName =
    existingInstance?.displayName?.trim() ||
    provider?.displayName?.trim() ||
    account.suggestedLabel;

  if (migratedApiBaseUrl) {
    nextConfig.apiBaseUrl = migratedApiBaseUrl;
    const incomingEnv = account.instanceConfig.environment ?? [];
    const incomingNames = new Set(incomingEnv.map((variable) => variable.name));
    const mergedEnv = [
      ...(existingInstance?.environment ?? []).filter(
        (variable) => !incomingNames.has(variable.name),
      ),
      ...incomingEnv,
    ];
    return {
      ...(existingInstance ?? { driver: CODEX_DRIVER }),
      driver: CODEX_DRIVER,
      displayName,
      enabled: true,
      config: nextConfig,
      ...(mergedEnv.length > 0 ? { environment: mergedEnv } : {}),
    };
  }

  nextConfig.homePath = account.displayPath;

  return {
    ...(existingInstance ?? { driver: CODEX_DRIVER }),
    driver: CODEX_DRIVER,
    displayName,
    enabled: true,
    config: nextConfig,
  };
}

export function CodexInstanceQuickAuthPanel({
  mode,
  environmentId,
  instanceId,
  provider,
  settings,
  onClose,
}: {
  readonly mode: CodexInstanceQuickAuthMode;
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly provider: ServerProvider | undefined;
  readonly settings: ServerSettings;
  readonly onClose: () => void;
}) {
  if (mode === "local") {
    return (
      <CodexInstanceLocalScanPanel
        environmentId={environmentId}
        instanceId={instanceId}
        provider={provider}
        settings={settings}
        onClose={onClose}
      />
    );
  }

  return (
    <CodexInstanceJsonImportPanel
      environmentId={environmentId}
      instanceId={instanceId}
      onClose={onClose}
    />
  );
}

function CodexInstanceLocalScanPanel({
  environmentId,
  instanceId,
  provider,
  settings,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly provider: ServerProvider | undefined;
  readonly settings: ServerSettings;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const discoverLocalAccounts = useAtomCommand(serverEnvironment.discoverLocalProviderAccounts, {
    reportFailure: false,
  });
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const persistProviderInstance = usePersistEnvironmentProviderInstanceMutation(environmentId);

  const [accounts, setAccounts] = useState<ReadonlyArray<DiscoveredLocalProviderAccount>>([]);
  const [scanRevision, setScanRevision] = useState(0);
  const [completedScanKey, setCompletedScanKey] = useState("");
  const [applyingPath, setApplyingPath] = useState<string | null>(null);
  const currentScanKey = `${environmentId}:${scanRevision}`;
  const isScanning = canManageProviders && completedScanKey !== currentScanKey;
  const isAuthenticated = provider?.auth.status === "authenticated";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches host-side Codex local accounts over RPC when opened or rescanned
  useEffect(() => {
    if (!canManageProviders) return;
    let cancelled = false;
    const scanKey = `${environmentId}:${scanRevision}`;
    void Promise.resolve(
      discoverLocalAccounts({ environmentId, input: { driver: CODEX_DRIVER } }),
    ).then((result) => {
      if (cancelled) return;
      setCompletedScanKey(scanKey);
      if (result?._tag !== "Success") return;
      setAccounts(result.value.accounts.filter((item) => item.driver === CODEX_DRIVER));
    });
    return () => {
      cancelled = true;
    };
  }, [canManageProviders, discoverLocalAccounts, environmentId, scanRevision]);

  const handleRescan = () => {
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    setScanRevision((value) => value + 1);
  };

  const handleApplyAccount = async (account: DiscoveredLocalProviderAccount) => {
    if (applyingPath !== null || !canManageProviders) return;
    setApplyingPath(account.homePath);
    const existingInstance = settings.providerInstances?.[instanceId];
    const nextInstance = buildBoundCodexInstanceConfig(account, existingInstance, provider);
    const result = await persistProviderInstance({
      operation: "upsert",
      instanceId,
      instance: nextInstance,
    });
    setApplyingPath(null);

    if (result._tag !== "Success") {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("Failed to apply local Codex account"),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, resolveMessage) ?? error.message)
            : gt("The settings update failed."),
      });
      return;
    }

    void refreshProviders({ environmentId, input: { instanceId } });
    toastManager.add({
      type: "success",
      title: gt("Connected local Codex account"),
      description: gt("Bound this account to {path} and refreshed status.", {
        path: account.displayPath,
      }),
    });
    onClose();
  };

  return (
    <div className="grid min-w-0 gap-2.5 rounded-lg border border-border/70 bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <FolderSearchIcon aria-hidden className="size-3.5" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-medium text-foreground">
              <T>Local Codex accounts</T>
            </div>
            <p className="text-2xs text-muted-foreground">
              <T>Reuse an existing Codex App or CLI sign-in detected on this device.</T>
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            disabled={isScanning || applyingPath !== null}
            onClick={handleRescan}
          >
            <RefreshCwIcon aria-hidden className={cn("size-3.5", isScanning && "animate-spin")} />
            {isScanning ? gt("Scanning…") : gt("Rescan")}
          </Button>
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            aria-label={gt("Close local account scan")}
            onClick={onClose}
          >
            <XIcon aria-hidden className="size-3.5" />
          </Button>
        </div>
      </div>

      {isScanning && accounts.length === 0 ? (
        <div className="flex items-center gap-2 rounded-md border border-border/60 bg-background/60 px-3 py-4 text-xs text-muted-foreground">
          <Spinner size="sm" />
          <T>Scanning local Codex accounts…</T>
        </div>
      ) : accounts.length === 0 ? (
        <div className="rounded-md border border-dashed border-border/70 bg-background/50 px-3 py-3 text-xs text-muted-foreground">
          <T>
            No signed-in Codex App or CLI accounts were found on this device. Sign in to Codex App
            or CLI first, or import JSON credentials instead.
          </T>
        </div>
      ) : (
        <div className="grid max-h-60 min-w-0 gap-1.5 overflow-x-hidden overflow-y-auto pr-0.5">
          {accounts.map((account) => {
            const isCurrent = isAccountBoundToCurrentInstance(account, instanceId, settings);
            const authLabel = formatCodexAuthKind(account.authKind, account.plan, gt);
            const isApplying = applyingPath === account.homePath;
            const title = account.accountEmail ?? account.suggestedLabel;
            return (
              <div
                key={account.homePath}
                className="flex min-w-0 items-center justify-between gap-3 rounded-md border border-border/60 bg-background/80 px-2.5 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex min-w-0 items-center gap-1 truncate text-xs font-medium text-foreground">
                      {account.accountEmail ? (
                        <MailIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
                      ) : null}
                      <span className="truncate">{title}</span>
                    </span>
                    {account.isDefaultHome ? (
                      <Badge variant="info" size="sm">
                        <T>Codex App / CLI</T>
                      </Badge>
                    ) : null}
                    {account.source ? (
                      <Badge variant="secondary" size="sm">
                        {account.source}
                      </Badge>
                    ) : null}
                    {authLabel ? (
                      <Badge variant="outline" size="sm">
                        {authLabel}
                      </Badge>
                    ) : null}
                    {isCurrent ? (
                      <Badge variant="success" size="sm">
                        <T>Current</T>
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-2xs text-muted-foreground">
                    <span className="truncate font-mono">{account.displayPath}</span>
                    {account.apiBaseUrl ? (
                      <span className="inline-flex min-w-0 items-center gap-1 truncate">
                        <GlobeIcon aria-hidden className="size-2.5 shrink-0" />
                        <span className="truncate">{account.apiBaseUrl}</span>
                      </span>
                    ) : null}
                    {account.maskedCredential ? (
                      <span className="inline-flex items-center gap-1 font-mono">
                        <KeyRoundIcon aria-hidden className="size-2.5 shrink-0" />
                        {account.maskedCredential}
                      </span>
                    ) : null}
                  </div>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant={isCurrent && isAuthenticated ? "ghost-muted" : "outline"}
                  disabled={
                    !canManageProviders || applyingPath !== null || (isCurrent && isAuthenticated)
                  }
                  onClick={() => void handleApplyAccount(account)}
                >
                  {isApplying ? (
                    <Spinner size="sm" />
                  ) : isCurrent && isAuthenticated ? (
                    <CheckIcon aria-hidden className="size-3.5" />
                  ) : null}
                  {isCurrent && isAuthenticated ? gt("Connected") : gt("Use this account")}
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function CodexInstanceJsonImportPanel({
  environmentId,
  instanceId,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const importCodexAccounts = useAtomCommand(serverEnvironment.importCodexAccounts, {
    reportFailure: false,
  });
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });

  const [files, setFiles] = useState<ReadonlyArray<LoadedJsonFile>>([]);
  const [pastedText, setPastedText] = useState("");
  const [selectedRowIdOverride, setSelectedRowIdOverride] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [result, setResult] = useState<ProviderImportCodexAccountsResult | null>(null);
  const [nowMs] = useState(() => Date.now());

  const previewItems = buildCodexJsonImportPreview({
    files,
    pastedText,
    existingCodexProviders: [],
    nowMs,
  });

  const validItems = previewItems.filter((item) => item.kind === "valid");

  const selectedItem =
    (selectedRowIdOverride !== null
      ? validItems.find((item) => item.rowId === selectedRowIdOverride)
      : undefined) ??
    validItems[0] ??
    null;

  const selectedRowIds = new Set(selectedItem ? [selectedItem.rowId] : []);

  const resetForm = () => {
    setFiles([]);
    setPastedText("");
    setSelectedRowIdOverride(null);
    setResult(null);
  };

  const handleImport = async () => {
    if (!selectedItem || isImporting || !canManageProviders) return;
    setIsImporting(true);
    const response = await importCodexAccounts({
      environmentId,
      input: {
        targetInstanceId: instanceId,
        accounts: [toCodexImportEntryInput(selectedItem.account)],
      },
    });
    setIsImporting(false);

    if (response._tag !== "Success") {
      const error = squashAtomCommandFailure(response);
      toastManager.add({
        type: "error",
        title: gt("Failed to import Codex credentials"),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, resolveMessage) ?? error.message)
            : gt("The import request failed."),
      });
      return;
    }

    const summary = response.value;
    setResult(summary);
    void refreshProviders({ environmentId, input: { instanceId } });

    if (summary.failed === 0 && (summary.updated > 0 || summary.created > 0)) {
      toastManager.add({
        type: "success",
        title: gt("Codex credentials imported"),
        description: gt("Updated this account and refreshed its status."),
      });
    } else if (summary.failed > 0) {
      toastManager.add({
        type: "error",
        title: gt("Failed to import Codex credentials"),
        description: summary.items[0]?.error ?? gt("Check the JSON format and try again."),
      });
    }
  };

  return (
    <div className="grid min-w-0 gap-2.5">
      <CodexJsonImportSection
        files={files}
        pastedText={pastedText}
        previewItems={previewItems}
        selectedRowIds={selectedRowIds}
        selectionMode="single"
        isImporting={isImporting}
        result={result}
        onAddFiles={(loaded) => {
          setResult(null);
          setSelectedRowIdOverride(null);
          setFiles((previous) => [...previous, ...loaded]);
        }}
        onRemoveFile={(id) => {
          setResult(null);
          setSelectedRowIdOverride(null);
          setFiles((previous) => previous.filter((file) => file.id !== id));
        }}
        onPastedTextChange={(value) => {
          setResult(null);
          setSelectedRowIdOverride(null);
          setPastedText(value);
        }}
        onToggleRow={(rowId, checked) => {
          if (checked) {
            setSelectedRowIdOverride(rowId);
          }
        }}
        onClearAll={resetForm}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <span className="text-2xs text-muted-foreground">
          <T>Writes auth.json directly for this account with owner-only permissions.</T>
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {result !== null ? (
            <>
              <Button type="button" variant="outline" size="xs" onClick={resetForm}>
                <T>Import another</T>
              </Button>
              <Button type="button" size="xs" onClick={onClose}>
                <T>Done</T>
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="ghost-muted"
                size="xs"
                disabled={isImporting}
                onClick={onClose}
              >
                <T>Cancel</T>
              </Button>
              <Button
                type="button"
                size="xs"
                disabled={!selectedItem || isImporting || !canManageProviders}
                onClick={() => void handleImport()}
              >
                {isImporting ? gt("Importing…") : gt("Apply to this account")}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
