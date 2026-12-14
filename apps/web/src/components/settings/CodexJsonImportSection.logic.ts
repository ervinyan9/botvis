import type {
  CodexAccountImportEntryInput,
  DiscoveredLocalProviderAccount,
  ProviderInstanceConfigMap,
  ProviderInstanceId,
  ServerProvider,
} from "@t3tools/contracts";
import {
  parseCodexAccountImportSources,
  type CodexAccountImportParseErrorCode,
  type CodexAccountImportRawSource,
  type ParsedCodexAccountCredentials,
} from "@t3tools/shared/codexAccountImport";

export interface ExistingCodexProviderSummary {
  readonly instanceId: ProviderInstanceId;
  readonly displayName: string;
  readonly email?: string;
}

export interface CodexJsonImportPreviewValidItem {
  readonly kind: "valid";
  readonly rowId: string;
  readonly account: ParsedCodexAccountCredentials;
  readonly existingMatch?: ExistingCodexProviderSummary;
  readonly duplicateInBatch: boolean;
}

export interface CodexJsonImportPreviewInvalidItem {
  readonly kind: "invalid";
  readonly rowId: string;
  readonly code: CodexAccountImportParseErrorCode;
  readonly message: string;
  readonly sourceName?: string;
  readonly email?: string;
  readonly accountId?: string;
}

export type CodexJsonImportPreviewItem =
  | CodexJsonImportPreviewValidItem
  | CodexJsonImportPreviewInvalidItem;

function extractEmailFromText(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const match = /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/.exec(value);
  return match?.[1];
}

export function collectExistingCodexSummaries(input: {
  readonly serverProviders?: ReadonlyArray<ServerProvider>;
  readonly providerInstances?: ProviderInstanceConfigMap;
  readonly localAccounts?: ReadonlyArray<DiscoveredLocalProviderAccount>;
}): ReadonlyArray<ExistingCodexProviderSummary> {
  const byId = new Map<string, ExistingCodexProviderSummary>();

  for (const [rawId, entry] of Object.entries(input.providerInstances ?? {})) {
    if (entry.driver !== "codex") continue;
    const displayName = entry.displayName?.trim() || rawId;
    const email = extractEmailFromText(entry.displayName);
    byId.set(rawId, {
      instanceId: rawId as ProviderInstanceId,
      displayName,
      ...(email ? { email } : {}),
    });
  }

  for (const provider of input.serverProviders ?? []) {
    if (provider.driver !== "codex") continue;
    const prev = byId.get(provider.instanceId);
    const email =
      provider.auth.email?.trim() || prev?.email || extractEmailFromText(provider.displayName);
    byId.set(provider.instanceId, {
      instanceId: provider.instanceId,
      displayName: provider.displayName?.trim() || prev?.displayName || provider.instanceId,
      ...(email ? { email } : {}),
    });
  }

  for (const local of input.localAccounts ?? []) {
    if (local.driver !== "codex" || !local.alreadyConfigured || !local.existingInstanceId) continue;
    const prev = byId.get(local.existingInstanceId);
    const email = local.accountEmail?.trim() || prev?.email;
    byId.set(local.existingInstanceId, {
      instanceId: local.existingInstanceId,
      displayName: prev?.displayName || local.suggestedLabel,
      ...(email ? { email } : {}),
    });
  }

  return [...byId.values()];
}

export function buildCodexJsonImportPreview(input: {
  readonly files: ReadonlyArray<CodexAccountImportRawSource>;
  readonly pastedText: string;
  readonly existingCodexProviders: ReadonlyArray<ExistingCodexProviderSummary>;
  readonly nowMs: number;
}): ReadonlyArray<CodexJsonImportPreviewItem> {
  const sources: CodexAccountImportRawSource[] = [...input.files];
  if (input.pastedText.trim().length > 0) {
    sources.push({ name: "Pasted JSON", content: input.pastedText });
  }
  if (sources.length === 0) return [];

  const parsed = parseCodexAccountImportSources(sources, {
    nowMs: input.nowMs,
  });

  const existingByEmail = new Map<string, ExistingCodexProviderSummary>();
  for (const provider of input.existingCodexProviders) {
    if (provider.email) {
      existingByEmail.set(provider.email.toLowerCase(), provider);
    }
  }

  const seenBatchAccountIds = new Set<string>();
  const seenBatchEmails = new Set<string>();

  return parsed.map((item, index): CodexJsonImportPreviewItem => {
    const rowId = `row-${index}`;
    if (!item.ok) {
      return {
        kind: "invalid",
        rowId,
        code: item.code,
        message: item.message,
        ...(item.sourceName ? { sourceName: item.sourceName } : {}),
        ...(item.email ? { email: item.email } : {}),
        ...(item.accountId ? { accountId: item.accountId } : {}),
      };
    }

    const emailKey = item.account.email?.toLowerCase();
    const accountIdKey = item.account.accountId?.toLowerCase();
    const existingMatch = emailKey ? existingByEmail.get(emailKey) : undefined;
    const duplicateInBatch =
      (accountIdKey !== undefined && seenBatchAccountIds.has(accountIdKey)) ||
      (emailKey !== undefined && seenBatchEmails.has(emailKey));

    if (accountIdKey) seenBatchAccountIds.add(accountIdKey);
    if (emailKey) seenBatchEmails.add(emailKey);

    return {
      kind: "valid",
      rowId,
      account: item.account,
      ...(existingMatch ? { existingMatch } : {}),
      duplicateInBatch,
    };
  });
}

export function defaultSelectedPreviewRowIds(
  items: ReadonlyArray<CodexJsonImportPreviewItem>,
): ReadonlySet<string> {
  const selected = new Set<string>();
  for (const item of items) {
    if (item.kind === "valid" && !item.duplicateInBatch) {
      selected.add(item.rowId);
    }
  }
  return selected;
}

export function toCodexImportEntryInput(
  account: ParsedCodexAccountCredentials,
): CodexAccountImportEntryInput {
  return {
    ...(account.sourceName ? { sourceName: account.sourceName } : {}),
    ...(account.email ? { email: account.email } : {}),
    ...(account.accountId ? { accountId: account.accountId } : {}),
    ...(account.planType ? { planType: account.planType } : {}),
    accessToken: account.accessToken,
    ...(account.refreshToken ? { refreshToken: account.refreshToken } : {}),
    ...(account.idToken ? { idToken: account.idToken } : {}),
    ...(account.clientId ? { clientId: account.clientId } : {}),
    ...(account.issuer ? { issuer: account.issuer } : {}),
    ...(account.lastRefresh ? { lastRefresh: account.lastRefresh } : {}),
    ...(account.expiresAtMs !== undefined ? { expiresAtMs: account.expiresAtMs } : {}),
  };
}
