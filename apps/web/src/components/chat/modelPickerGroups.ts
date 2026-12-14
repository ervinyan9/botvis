import {
  PROVIDER_DISPLAY_NAMES,
  type ProviderDriverKind,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import {
  isAutoSwitchableDriver,
  summarizeProviderAccountQuota,
  type ProviderAccountQuotaSummary,
} from "@t3tools/shared/providerAccountSwitch";

import { isProviderInstancePickerReady, type ProviderInstanceEntry } from "../../providerInstances";

export interface ModelPickerProviderGroup {
  readonly key: string;
  readonly driverKind: ProviderDriverKind;
  readonly label: string;
  readonly representative: ProviderInstanceEntry;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
}

/**
 * Groups provider instances that represent accounts of the same agent under one icon.
 * Distinct ACP Registry agents and custom OpenAI-compatible endpoints stay separate.
 */
export function modelPickerGroupKey(entry: ProviderInstanceEntry): string {
  if (entry.driverKind === "acpRegistry") {
    return entry.acpRegistryAgentId
      ? `acp:${entry.acpRegistryAgentId}`
      : `instance:${entry.instanceId}`;
  }
  if (entry.driverKind === "openaiCompatible") {
    return `instance:${entry.instanceId}`;
  }
  return `driver:${entry.driverKind}`;
}

export function groupModelPickerInstances(
  entries: ReadonlyArray<ProviderInstanceEntry>,
): ReadonlyArray<ModelPickerProviderGroup> {
  const buckets = new Map<string, ProviderInstanceEntry[]>();
  for (const entry of entries) {
    const key = modelPickerGroupKey(entry);
    const list = buckets.get(key);
    if (list) {
      list.push(entry);
    } else {
      buckets.set(key, [entry]);
    }
  }

  const groups: ModelPickerProviderGroup[] = [];
  for (const [key, groupEntries] of buckets) {
    const representative =
      groupEntries.find((entry) => entry.isDefault && isProviderInstancePickerReady(entry)) ??
      groupEntries.find(isProviderInstancePickerReady) ??
      groupEntries.find((entry) => entry.isDefault) ??
      groupEntries[0]!;
    const driverLabel =
      representative.driverKind !== "acpRegistry" &&
      representative.driverKind !== "openaiCompatible"
        ? PROVIDER_DISPLAY_NAMES[representative.driverKind]
        : undefined;
    const label = groupEntries.length > 1 && driverLabel ? driverLabel : representative.displayName;
    groups.push({
      key,
      driverKind: representative.driverKind,
      label,
      representative,
      entries: groupEntries,
    });
  }
  return groups;
}

export function isModelPickerEntrySelectable(
  entry: ProviderInstanceEntry,
  disabledInstanceIds?: ReadonlySet<ProviderInstanceId>,
  selectableUnavailableInstanceIds?: ReadonlySet<ProviderInstanceId>,
): boolean {
  if (disabledInstanceIds?.has(entry.instanceId)) return false;
  return (
    isProviderInstancePickerReady(entry) ||
    (selectableUnavailableInstanceIds?.has(entry.instanceId) ?? false)
  );
}

export function isModelPickerGroupSelectable(
  group: ModelPickerProviderGroup,
  disabledInstanceIds?: ReadonlySet<ProviderInstanceId>,
  selectableUnavailableInstanceIds?: ReadonlySet<ProviderInstanceId>,
): boolean {
  return group.entries.some((entry) =>
    isModelPickerEntrySelectable(entry, disabledInstanceIds, selectableUnavailableInstanceIds),
  );
}

export function resolveGroupSelectedInstance(
  group: ModelPickerProviderGroup,
  input: {
    readonly preferredInstanceId?: ProviderInstanceId | undefined;
    readonly activeInstanceId?: ProviderInstanceId | undefined;
    readonly disabledInstanceIds?: ReadonlySet<ProviderInstanceId> | undefined;
    readonly selectableUnavailableInstanceIds?: ReadonlySet<ProviderInstanceId> | undefined;
    readonly now?: number | undefined;
  } = {},
): ProviderInstanceId {
  const canPick = (entry: ProviderInstanceEntry) =>
    isModelPickerEntrySelectable(
      entry,
      input.disabledInstanceIds,
      input.selectableUnavailableInstanceIds,
    );

  if (input.preferredInstanceId !== undefined) {
    const preferred = group.entries.find(
      (entry) => entry.instanceId === input.preferredInstanceId && canPick(entry),
    );
    if (preferred) return preferred.instanceId;
  }

  if (input.activeInstanceId !== undefined) {
    const active = group.entries.find(
      (entry) => entry.instanceId === input.activeInstanceId && canPick(entry),
    );
    if (active) return active.instanceId;
  }

  const now = input.now ?? Date.now();
  const readyNonExhausted = group.entries
    .map((entry, order) => {
      const quota = summarizeProviderAccountQuota(entry.snapshot, now);
      return {
        entry,
        order,
        exhausted: quota?.exhausted === true,
        remainingScore: quota ? quota.remainingPercent : 50,
      };
    })
    .filter(
      (candidate) =>
        canPick(candidate.entry) &&
        isProviderInstancePickerReady(candidate.entry) &&
        !candidate.exhausted,
    )
    .toSorted(
      (left, right) =>
        right.remainingScore - left.remainingScore ||
        Number(right.entry.isDefault) - Number(left.entry.isDefault) ||
        left.order - right.order,
    );
  if (readyNonExhausted[0]) return readyNonExhausted[0].entry.instanceId;

  const anyReady = group.entries.find(
    (entry) => canPick(entry) && isProviderInstancePickerReady(entry),
  );
  if (anyReady) return anyReady.instanceId;

  const anySelectable = group.entries.find(canPick);
  if (anySelectable) return anySelectable.instanceId;

  return group.entries[0]!.instanceId;
}

export function resolveAutoSwitchAccountInstance(
  group: ModelPickerProviderGroup,
  input: {
    readonly currentInstanceId: ProviderInstanceId;
    readonly disabledInstanceIds?: ReadonlySet<ProviderInstanceId> | undefined;
    readonly selectableUnavailableInstanceIds?: ReadonlySet<ProviderInstanceId> | undefined;
    readonly now?: number | undefined;
  },
): ProviderInstanceId {
  const now = input.now ?? Date.now();
  const canPick = (entry: ProviderInstanceEntry) =>
    isModelPickerEntrySelectable(
      entry,
      input.disabledInstanceIds,
      input.selectableUnavailableInstanceIds,
    );
  const current = group.entries.find((entry) => entry.instanceId === input.currentInstanceId);
  if (
    current &&
    canPick(current) &&
    isProviderInstancePickerReady(current) &&
    summarizeProviderAccountQuota(current.snapshot, now)?.exhausted !== true
  ) {
    return current.instanceId;
  }
  return resolveGroupSelectedInstance(group, {
    disabledInstanceIds: input.disabledInstanceIds,
    selectableUnavailableInstanceIds: input.selectableUnavailableInstanceIds,
    now,
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Strips the redundant provider prefix (e.g. "Codex - ") when the user is already
 * inside that provider's account switcher, falling back to email or displayName.
 */
export function formatAccountShortLabel(entry: ProviderInstanceEntry, groupLabel: string): string {
  const rawName = entry.displayName.trim();
  const email = entry.snapshot.auth.email?.trim();
  const normalizedGroup = groupLabel.trim();

  if (rawName.toLowerCase() === normalizedGroup.toLowerCase()) {
    return email || rawName;
  }

  if (
    email &&
    normalizedGroup.length > 0 &&
    new RegExp(`^${escapeRegExp(normalizedGroup)}\\s*\\(\\.[^)]+\\)$`, "i").test(rawName)
  ) {
    return email;
  }

  if (normalizedGroup.length > 0) {
    const prefixPattern = new RegExp(
      `^${escapeRegExp(normalizedGroup)}\\s*[-·:\\u2013\\u2014]\\s*`,
      "i",
    );
    const stripped = rawName.replace(prefixPattern, "").trim();
    if (stripped.length > 0) {
      return stripped;
    }
  }

  return rawName || email || String(entry.instanceId);
}

export function formatAccountSecondaryLabel(
  entry: ProviderInstanceEntry,
  primaryLabel: string,
): string | null {
  const parts: string[] = [];
  const normalizedPrimary = primaryLabel.toLowerCase();
  const email = entry.snapshot.auth.email?.trim();
  if (email && !normalizedPrimary.includes(email.toLowerCase())) {
    parts.push(email);
  }
  if (entry.snapshot.auth.type === "apiKey") {
    parts.push("API key");
  }
  const endpoint = entry.snapshot.auth.endpoint?.trim();
  if (endpoint && parts.length === 0) {
    try {
      const host = new URL(endpoint).host;
      if (host && !normalizedPrimary.includes(host.toLowerCase())) {
        parts.push(host);
      }
    } catch {
      // Ignore malformed endpoint URLs in display hints.
    }
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export type ModelPickerAccountSelectionMode = "auto" | "manual";

export interface ModelPickerAccountDisplay {
  readonly mode: ModelPickerAccountSelectionMode;
  readonly accountLabel: string;
}

/**
 * Resolves the compact account indicator for a selected provider entry.
 * Returns `null` when the provider only has a single account in its group.
 */
export function resolveModelPickerAccountDisplay(input: {
  readonly activeEntry: ProviderInstanceEntry | null;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly accountSelectionMode?: ModelPickerAccountSelectionMode | undefined;
  readonly environmentAutoSwitch?: boolean | undefined;
  readonly hasEnvironment?: boolean | undefined;
}): ModelPickerAccountDisplay | null {
  const { activeEntry, entries } = input;
  if (!activeEntry) return null;

  const groupKey = modelPickerGroupKey(activeEntry);
  let groupCount = 0;
  for (const candidate of entries) {
    if (modelPickerGroupKey(candidate) === groupKey) {
      groupCount += 1;
      if (groupCount > 1) break;
    }
  }
  if (groupCount <= 1) return null;

  const driverLabel =
    activeEntry.driverKind !== "acpRegistry" && activeEntry.driverKind !== "openaiCompatible"
      ? PROVIDER_DISPLAY_NAMES[activeEntry.driverKind]
      : undefined;
  const groupLabel = driverLabel ?? activeEntry.displayName;
  const accountLabel = formatAccountShortLabel(activeEntry, groupLabel);

  const supportsAutoSwitch = isAutoSwitchableDriver(activeEntry.driverKind);
  const isAuto =
    input.accountSelectionMode !== undefined
      ? supportsAutoSwitch && input.accountSelectionMode === "auto"
      : supportsAutoSwitch &&
        input.hasEnvironment !== false &&
        input.environmentAutoSwitch === true;

  return {
    mode: isAuto ? "auto" : "manual",
    accountLabel,
  };
}

export function formatQuotaWindowTag(quota: ProviderAccountQuotaSummary): string {
  const mins = quota.windowDurationMins;
  if (mins !== undefined && mins > 0) {
    if (mins % 1440 === 0) return `${mins / 1440}d`;
    if (mins % 60 === 0) return `${mins / 60}h`;
    return `${mins}m`;
  }
  switch (quota.windowKind) {
    case "session":
      return "5h";
    case "weekly":
      return "7d";
    case "monthly":
      return "30d";
    default:
      return quota.windowLabel;
  }
}
