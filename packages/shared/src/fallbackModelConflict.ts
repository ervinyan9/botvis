import {
  ProviderDriverKind,
  isProviderAvailable,
  resolveProjectProviderInstanceEnabled,
  type ModelAccountSelectionMode,
  type ModelSelection,
  type ProjectId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";

import { isAutoSwitchableDriver, selectAutoSwitchSiblingAccount } from "./providerAccountSwitch.ts";
import { exhaustedUsageWindow } from "./usageLimits.ts";

export type PrimaryFallbackConflictReason =
  | "same_driver_both_auto"
  | "same_driver_auto_covers_manual"
  | "same_account";

const KNOWN_BUILTIN_DRIVERS = new Set<string>([
  "codex",
  "claudeAgent",
  "cursor",
  "grok",
  "opencode",
  "pi",
  "antigravity",
  "kiro",
  "museCode",
  "fx",
  "acpRegistry",
  "openaiCompatible",
]);

function resolveDriverForModelSelection(
  instanceId: ProviderInstanceId | string | null | undefined,
  context?: {
    readonly providers?: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver">> | undefined;
    readonly providerInstances?: ServerSettings["providerInstances"] | undefined;
  },
): ProviderDriverKind | null {
  if (!instanceId) return null;
  const fromLive = context?.providers?.find((provider) => provider.instanceId === instanceId);
  if (fromLive) return fromLive.driver;
  const fromConfig = context?.providerInstances?.[instanceId as ProviderInstanceId];
  if (fromConfig?.driver) return fromConfig.driver;
  if (KNOWN_BUILTIN_DRIVERS.has(String(instanceId))) {
    return ProviderDriverKind.make(String(instanceId));
  }
  return null;
}

export interface ModelSlotConfig {
  readonly selection: Pick<ModelSelection, "instanceId"> | null | undefined;
  readonly accountMode?: ModelAccountSelectionMode | undefined;
  readonly driver?: ProviderDriverKind | null | undefined;
}

/**
 * Returns a conflict reason if primary and fallback overlap on the same provider
 * (both auto, auto + manual, or same pinned account); returns null when valid.
 */
export function checkPrimaryFallbackConflict(input: {
  readonly primary: ModelSlotConfig;
  readonly fallback: ModelSlotConfig;
  readonly providers?: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver">> | undefined;
  readonly providerInstances?: ServerSettings["providerInstances"] | undefined;
}): PrimaryFallbackConflictReason | null {
  const primarySelection = input.primary.selection;
  const fallbackSelection = input.fallback.selection;
  if (!primarySelection || !fallbackSelection) return null;

  const lookupCtx = {
    providers: input.providers,
    providerInstances: input.providerInstances,
  };
  const primaryDriver =
    input.primary.driver ?? resolveDriverForModelSelection(primarySelection.instanceId, lookupCtx);
  const fallbackDriver =
    input.fallback.driver ??
    resolveDriverForModelSelection(fallbackSelection.instanceId, lookupCtx);

  if (primaryDriver && fallbackDriver && primaryDriver !== fallbackDriver) {
    return null;
  }

  if (!primaryDriver || !fallbackDriver) {
    return primarySelection.instanceId === fallbackSelection.instanceId ? "same_account" : null;
  }

  // Non-auto-switchable drivers (e.g. distinct ACP Registry agents or custom OpenAI-compatible
  // endpoints) are independent accounts per instanceId.
  const canAutoSwitch = isAutoSwitchableDriver(primaryDriver);
  const primaryMode: ModelAccountSelectionMode = canAutoSwitch
    ? (input.primary.accountMode ?? "auto")
    : "manual";
  const fallbackMode: ModelAccountSelectionMode = canAutoSwitch
    ? (input.fallback.accountMode ?? "auto")
    : "manual";

  if (primaryMode === "auto" && fallbackMode === "auto") {
    return "same_driver_both_auto";
  }
  if (primaryMode === "auto" || fallbackMode === "auto") {
    return "same_driver_auto_covers_manual";
  }
  return primarySelection.instanceId === fallbackSelection.instanceId ? "same_account" : null;
}

function isScheduleProviderUsable(
  provider: ServerProvider,
  model: string,
  nowMs: number,
  settings?: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides"> | null,
  projectId?: ProjectId | null,
  excludedInstanceIds?: ReadonlySet<ProviderInstanceId>,
): boolean {
  if (excludedInstanceIds?.has(provider.instanceId)) return false;
  if (
    !provider.enabled ||
    !provider.installed ||
    !isProviderAvailable(provider) ||
    provider.status === "disabled" ||
    provider.status === "error" ||
    provider.auth?.status === "unauthenticated"
  ) {
    return false;
  }
  if (
    settings &&
    projectId &&
    !resolveProjectProviderInstanceEnabled(settings, projectId, provider.instanceId)
  ) {
    return false;
  }
  if (exhaustedUsageWindow(provider, nowMs, model) !== undefined) {
    return false;
  }
  return true;
}

function resolveModelForProvider(provider: ServerProvider, requestedModel: string): string {
  const trimmed = requestedModel.trim();
  if (trimmed.length > 0) {
    return trimmed;
  }
  return provider.models[0]?.slug ?? trimmed;
}

export interface ResolvedScheduleSlot {
  readonly selection: ModelSelection;
  readonly provider: ServerProvider;
}

function resolveScheduleSlotSelection(input: {
  readonly selection: ModelSelection;
  readonly accountMode: ModelAccountSelectionMode;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings?:
    | Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">
    | null
    | undefined;
  readonly projectId?: ProjectId | null | undefined;
  readonly nowMs: number;
  readonly excludedInstanceIds?: ReadonlySet<ProviderInstanceId> | undefined;
}): ResolvedScheduleSlot | null {
  const { selection, accountMode, providers, settings, projectId, nowMs, excludedInstanceIds } =
    input;
  const current = providers.find((provider) => provider.instanceId === selection.instanceId);

  if (
    current &&
    isScheduleProviderUsable(
      current,
      selection.model,
      nowMs,
      settings,
      projectId,
      excludedInstanceIds,
    )
  ) {
    return {
      selection: {
        ...selection,
        model: resolveModelForProvider(current, selection.model),
      },
      provider: current,
    };
  }

  if (accountMode !== "auto") {
    return null;
  }

  const driver =
    current?.driver ??
    resolveDriverForModelSelection(selection.instanceId, {
      providers,
      providerInstances: settings?.providerInstances,
    });
  if (!driver || !isAutoSwitchableDriver(driver)) {
    return null;
  }

  if (current) {
    const sibling = selectAutoSwitchSiblingAccount({
      currentInstanceId: current.instanceId,
      model: selection.model,
      providers,
      now: nowMs,
      settings: settings ?? undefined,
      projectId: projectId ?? null,
      excludedInstanceIds,
    });
    if (sibling) {
      return {
        selection: {
          ...selection,
          instanceId: sibling.instanceId,
          model: sibling.model,
        },
        provider: sibling.provider,
      };
    }
    return null;
  }

  // Stored primary/fallback instance was removed; find any healthy non-exhausted sibling of the same driver.
  const firstUsable = providers.find(
    (candidate) =>
      candidate.driver === driver &&
      isScheduleProviderUsable(
        candidate,
        selection.model,
        nowMs,
        settings,
        projectId,
        excludedInstanceIds,
      ),
  );
  if (!firstUsable) return null;
  return {
    selection: {
      ...selection,
      instanceId: firstUsable.instanceId,
      model: resolveModelForProvider(firstUsable, selection.model),
    },
    provider: firstUsable,
  };
}

export function resolveScheduleFallbackRetrySelection(input: {
  readonly settings:
    | Pick<
        ServerSettings,
        | "fallbackModelSelection"
        | "fallbackModelAccountMode"
        | "providerInstances"
        | "projectSettingsOverrides"
      >
    | null
    | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly projectId?: ProjectId | null | undefined;
  readonly nowMs: number;
  readonly excludedInstanceIds?: ReadonlySet<ProviderInstanceId> | undefined;
}): ResolvedScheduleSlot | null {
  const fallback = input.settings?.fallbackModelSelection ?? null;
  if (!fallback) return null;
  return resolveScheduleSlotSelection({
    selection: fallback,
    accountMode: input.settings?.fallbackModelAccountMode ?? "auto",
    providers: input.providers,
    settings: input.settings,
    projectId: input.projectId,
    nowMs: input.nowMs,
    excludedInstanceIds: input.excludedInstanceIds,
  });
}

export function resolvePrimaryThenFallbackScheduleSelection(input: {
  readonly primarySelection: ModelSelection | null;
  readonly primaryAccountMode: ModelAccountSelectionMode;
  readonly settings:
    | Pick<
        ServerSettings,
        | "fallbackModelSelection"
        | "fallbackModelAccountMode"
        | "providerInstances"
        | "projectSettingsOverrides"
      >
    | null
    | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly projectId?: ProjectId | null | undefined;
  readonly nowMs: number;
  readonly excludedInstanceIds?: ReadonlySet<ProviderInstanceId> | undefined;
}):
  | (ResolvedScheduleSlot & {
      readonly tier: "primary";
    })
  | (ResolvedScheduleSlot & {
      readonly tier: "fallback";
      readonly fallbackReason: "primary_unavailable";
    })
  | null {
  if (input.primarySelection) {
    const primaryResolved = resolveScheduleSlotSelection({
      selection: input.primarySelection,
      accountMode: input.primaryAccountMode,
      providers: input.providers,
      settings: input.settings,
      projectId: input.projectId,
      nowMs: input.nowMs,
      excludedInstanceIds: input.excludedInstanceIds,
    });
    if (primaryResolved) {
      return { ...primaryResolved, tier: "primary" };
    }
  }

  const fallbackResolved = resolveScheduleFallbackRetrySelection({
    settings: input.settings,
    providers: input.providers,
    projectId: input.projectId,
    nowMs: input.nowMs,
    excludedInstanceIds: input.excludedInstanceIds,
  });
  if (fallbackResolved) {
    return {
      ...fallbackResolved,
      tier: "fallback",
      fallbackReason: "primary_unavailable",
    };
  }
  return null;
}
