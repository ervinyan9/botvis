import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import {
  AuthProvidersManageScope,
  DEFAULT_MODEL_BY_PROVIDER,
  defaultInstanceIdForDriver,
  type EnvironmentId,
  type ModelAccountSelectionMode,
  type ModelSelection,
  type ProjectId,
  type ProjectSettingsOverrides,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type RuntimeMode,
  sessionGrantsScope,
  type ServerProvider,
  type ServerSettings,
  type SessionGrantInput,
} from "@t3tools/contracts";
import {
  checkPrimaryFallbackConflict,
  type PrimaryFallbackConflictReason,
} from "@t3tools/shared/fallbackModelConflict";
import { isAutoSwitchableDriver } from "@t3tools/shared/providerAccountSwitch";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";

import {
  getDefaultProviderInstanceModel,
  isProviderInstanceHealthy,
  isProviderInstanceRunnable,
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
} from "../../providerInstances";

export interface ProviderEnvironmentOptionLike {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

export function isProviderSettingsEnvironmentAvailable(input: {
  readonly connectionPhase: EnvironmentConnectionPhase;
  readonly hasServerConfig: boolean;
}): boolean {
  return input.connectionPhase === "connected" && input.hasServerConfig;
}

export function buildProviderEnvironmentOptions<T extends ProviderEnvironmentOptionLike>(
  environments: ReadonlyArray<T>,
  primaryEnvironmentId: EnvironmentId | null,
  environmentIds?: readonly EnvironmentId[],
): ReadonlyArray<T> {
  const allowed = environmentIds ? new Set(environmentIds) : null;
  return environments
    .filter((environment) => !allowed || allowed.has(environment.environmentId))
    .toSorted((left, right) => {
      const leftIsPrimary = left.environmentId === primaryEnvironmentId;
      const rightIsPrimary = right.environmentId === primaryEnvironmentId;
      if (leftIsPrimary !== rightIsPrimary) {
        return leftIsPrimary ? -1 : 1;
      }
      return (
        left.label.localeCompare(right.label) ||
        String(left.environmentId).localeCompare(String(right.environmentId))
      );
    });
}

export function resolveSelectedProviderEnvironmentId(
  environments: ReadonlyArray<ProviderEnvironmentOptionLike>,
  selectedEnvironmentId: EnvironmentId | null,
  primaryEnvironmentId: EnvironmentId | null,
): EnvironmentId | null {
  if (
    selectedEnvironmentId !== null &&
    environments.some((environment) => environment.environmentId === selectedEnvironmentId)
  ) {
    return selectedEnvironmentId;
  }
  if (
    primaryEnvironmentId !== null &&
    environments.some((environment) => environment.environmentId === primaryEnvironmentId)
  ) {
    return primaryEnvironmentId;
  }
  return environments[0]?.environmentId ?? null;
}

export type ProviderEnvironmentAccess =
  | { readonly kind: "editable" }
  | { readonly kind: "loading"; readonly reason: "config" | "permissions" }
  | { readonly kind: "read-only" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "error" };

export type ProviderOperateAccess = "granted" | "denied" | "pending";

export function resolveRemoteOperateAccess(input: {
  readonly session: SessionGrantInput | null;
  readonly isPending: boolean;
  readonly hasError: boolean;
}): ProviderOperateAccess {
  if (input.hasError) return "denied";
  if (input.session === null) return input.isPending ? "pending" : "denied";
  return sessionGrantsScope(input.session, AuthProvidersManageScope) ? "granted" : "denied";
}

/** Send providerInstances even when empty; omission preserves the stored map for older clients. */

export function buildProviderInstanceOverridePatch(
  settings: Pick<ServerSettings, "projectSettingsOverrides">,
  projectIds: readonly ProjectId[],
  instanceId: ProviderInstanceId,
  value: boolean | undefined,
): Record<ProjectId, ProjectSettingsOverrides | null> {
  const patch: Record<ProjectId, ProjectSettingsOverrides | null> = {};
  for (const projectId of projectIds) {
    const current = settings.projectSettingsOverrides[projectId];
    const instances = { ...current?.providerInstances };
    const instance = { ...instances[instanceId] };
    if (value === undefined) delete instance.enabled;
    else instance.enabled = value;
    if (Object.keys(instance).length > 0) instances[instanceId] = instance;
    else delete instances[instanceId];

    const { providerInstances: _omit, ...rest } = current ?? {};
    const nextEntry: ProjectSettingsOverrides = { ...rest, providerInstances: instances };
    patch[projectId] =
      Object.keys(rest).length === 0 && Object.keys(instances).length === 0 ? null : nextEntry;
  }
  return patch;
}

export function classifyProviderEnvironmentAccess(input: {
  readonly connectionPhase: EnvironmentConnectionPhase;
  readonly hasServerConfig: boolean;
  readonly operateAccess: ProviderOperateAccess;
}): ProviderEnvironmentAccess {
  if (input.connectionPhase === "error") {
    return { kind: "error" };
  }
  if (input.connectionPhase !== "connected") {
    return { kind: "unavailable" };
  }
  if (!input.hasServerConfig) {
    return { kind: "loading", reason: "config" };
  }
  if (input.operateAccess === "pending") {
    return { kind: "loading", reason: "permissions" };
  }
  if (input.operateAccess === "denied") {
    return { kind: "read-only" };
  }
  return { kind: "editable" };
}

export interface EffectiveDefaultAgentDriver {
  readonly driver: ProviderDriverKind | null;
  readonly isExplicit: boolean;
  readonly selection: ModelSelection | null;
}

function resolveDriverForInstanceId(
  instanceId: ProviderInstanceId,
  settings: Pick<ServerSettings, "providerInstances">,
  serverProviders: ReadonlyArray<ServerProvider>,
  candidateDrivers: ReadonlyArray<ProviderDriverKind>,
): ProviderDriverKind | null {
  const fromLive = serverProviders.find((provider) => provider.instanceId === instanceId);
  if (fromLive) return fromLive.driver;
  const fromSettings = settings.providerInstances?.[instanceId];
  if (fromSettings) return fromSettings.driver;
  for (const driver of candidateDrivers) {
    if (defaultInstanceIdForDriver(driver) === instanceId) {
      return driver;
    }
  }
  return null;
}

export function resolveEffectiveDefaultAgentDriver(input: {
  readonly settings: ServerSettings;
  readonly serverProviders: ReadonlyArray<ServerProvider>;
  readonly projectId: ProjectId | null;
  readonly candidateDrivers: ReadonlyArray<ProviderDriverKind>;
}): EffectiveDefaultAgentDriver {
  const isExplicit =
    input.projectId !== null
      ? input.settings.projectSettingsOverrides[input.projectId]?.defaultModelSelection !==
        undefined
      : input.settings.defaultModelSelection !== null;
  const configured = resolveProjectSettings(input.settings, input.projectId).settings
    .defaultModelSelection;
  if (configured !== null) {
    return {
      driver: resolveDriverForInstanceId(
        configured.instanceId,
        input.settings,
        input.serverProviders,
        input.candidateDrivers,
      ),
      isExplicit,
      selection: configured,
    };
  }
  const automatic = resolveProjectDefaultProviderModelSelection(
    input.serverProviders,
    input.settings,
    input.projectId,
  );
  return {
    driver: automatic
      ? resolveDriverForInstanceId(
          automatic.instanceId,
          input.settings,
          input.serverProviders,
          input.candidateDrivers,
        )
      : null,
    isExplicit,
    selection: automatic,
  };
}

export function buildDefaultAgentModelSelectionForDriver(input: {
  readonly driver: ProviderDriverKind;
  readonly settings: ServerSettings;
  readonly serverProviders: ReadonlyArray<ServerProvider>;
  readonly projectId: ProjectId | null;
}): ModelSelection {
  const entries = providerInstanceEntriesFor(
    input.serverProviders,
    input.settings,
    input.projectId,
  ).filter((entry) => entry.driverKind === input.driver);

  const currentSelection = resolveProjectSettings(input.settings, input.projectId).settings
    .defaultModelSelection;
  if (currentSelection !== null) {
    const matchingCurrent = entries.find(
      (entry) =>
        entry.instanceId === currentSelection.instanceId && entry.enabled && entry.isAvailable,
    );
    if (matchingCurrent) {
      return currentSelection;
    }
  }

  const chosen =
    entries.find(isProviderInstanceHealthy) ??
    entries.find(isProviderInstanceRunnable) ??
    entries.find((entry) => entry.enabled && entry.isAvailable) ??
    entries.find((entry) => entry.enabled) ??
    entries[0];

  const instanceId = chosen?.instanceId ?? defaultInstanceIdForDriver(input.driver);
  const model =
    getDefaultProviderInstanceModel(input.serverProviders, instanceId) ??
    DEFAULT_MODEL_BY_PROVIDER[input.driver] ??
    "";

  return { instanceId, model };
}

export function buildDefaultAgentModelSelectionForInstance(input: {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly settings: ServerSettings;
  readonly serverProviders: ReadonlyArray<ServerProvider>;
  readonly projectId: ProjectId | null;
}): ModelSelection {
  const currentSelection = resolveProjectSettings(input.settings, input.projectId).settings
    .defaultModelSelection;
  const targetProvider = input.serverProviders.find(
    (provider) => provider.instanceId === input.instanceId,
  );
  if (
    currentSelection !== null &&
    targetProvider?.models.some((model) => model.slug === currentSelection.model)
  ) {
    return {
      instanceId: input.instanceId,
      model: currentSelection.model,
      ...(currentSelection.options && currentSelection.options.length > 0
        ? { options: currentSelection.options }
        : {}),
    };
  }
  const model =
    getDefaultProviderInstanceModel(input.serverProviders, input.instanceId) ??
    DEFAULT_MODEL_BY_PROVIDER[input.driver] ??
    "";
  return { instanceId: input.instanceId, model };
}

export interface EffectiveFallbackAgentSelection {
  readonly driver: ProviderDriverKind | null;
  readonly selection: ModelSelection | null;
  readonly accountMode: ModelAccountSelectionMode;
}

export function resolveEffectiveFallbackAgent(input: {
  readonly settings: ServerSettings;
  readonly serverProviders: ReadonlyArray<ServerProvider>;
  readonly candidateDrivers: ReadonlyArray<ProviderDriverKind>;
}): EffectiveFallbackAgentSelection {
  const configured = input.settings.fallbackModelSelection;
  if (configured === null) {
    return {
      driver: null,
      selection: null,
      accountMode: input.settings.fallbackModelAccountMode,
    };
  }
  const driver = resolveDriverForInstanceId(
    configured.instanceId,
    input.settings,
    input.serverProviders,
    input.candidateDrivers,
  );
  return {
    driver,
    selection: configured,
    accountMode:
      driver && !isAutoSwitchableDriver(driver)
        ? "manual"
        : input.settings.fallbackModelAccountMode,
  };
}

export function checkFallbackOptionConflict(input: {
  readonly primarySelection: ModelSelection | null;
  readonly primaryDriver: ProviderDriverKind | null;
  readonly primaryAccountMode: ModelAccountSelectionMode;
  readonly candidateDriver: ProviderDriverKind;
  readonly candidateInstanceId: ProviderInstanceId;
  readonly candidateAccountMode: ModelAccountSelectionMode;
  readonly settings: ServerSettings;
  readonly serverProviders: ReadonlyArray<ServerProvider>;
}): PrimaryFallbackConflictReason | null {
  return checkPrimaryFallbackConflict({
    primary: {
      selection: input.primarySelection,
      driver: input.primaryDriver,
      accountMode: input.primaryAccountMode,
    },
    fallback: {
      selection: { instanceId: input.candidateInstanceId },
      driver: input.candidateDriver,
      accountMode: input.candidateAccountMode,
    },
    providers: input.serverProviders,
    providerInstances: input.settings.providerInstances,
  });
}

export function buildFallbackAgentSelectionForDriver(input: {
  readonly driver: ProviderDriverKind;
  readonly primarySelection: ModelSelection | null;
  readonly primaryDriver: ProviderDriverKind | null;
  readonly primaryAccountMode: ModelAccountSelectionMode;
  readonly settings: ServerSettings;
  readonly serverProviders: ReadonlyArray<ServerProvider>;
}): {
  readonly selection: ModelSelection;
  readonly accountMode: ModelAccountSelectionMode;
} | null {
  const entries = providerInstanceEntriesFor(input.serverProviders, input.settings, null).filter(
    (entry) => entry.driverKind === input.driver && entry.enabled,
  );
  if (entries.length === 0) return null;

  const canAuto = isAutoSwitchableDriver(input.driver);
  const pickBestEntry = (candidates: typeof entries) =>
    candidates.find(isProviderInstanceHealthy) ??
    candidates.find(isProviderInstanceRunnable) ??
    candidates.find((entry) => entry.isAvailable) ??
    candidates[0];

  const makeModelSelection = (instanceId: ProviderInstanceId): ModelSelection => {
    const currentFallback = input.settings.fallbackModelSelection;
    const targetProvider = input.serverProviders.find((p) => p.instanceId === instanceId);
    if (
      currentFallback !== null &&
      targetProvider?.models.some((model) => model.slug === currentFallback.model)
    ) {
      return {
        instanceId,
        model: currentFallback.model,
        ...(currentFallback.options && currentFallback.options.length > 0
          ? { options: currentFallback.options }
          : {}),
      };
    }
    const model =
      getDefaultProviderInstanceModel(input.serverProviders, instanceId) ??
      DEFAULT_MODEL_BY_PROVIDER[input.driver] ??
      "";
    return { instanceId, model };
  };

  if (canAuto) {
    const best = pickBestEntry(entries);
    if (
      best &&
      checkFallbackOptionConflict({
        primarySelection: input.primarySelection,
        primaryDriver: input.primaryDriver,
        primaryAccountMode: input.primaryAccountMode,
        candidateDriver: input.driver,
        candidateInstanceId: best.instanceId,
        candidateAccountMode: "auto",
        settings: input.settings,
        serverProviders: input.serverProviders,
      }) === null
    ) {
      return {
        selection: makeModelSelection(best.instanceId),
        accountMode: "auto",
      };
    }
  }

  // Otherwise try manual selection on any non-conflicting enabled account of this driver.
  const validManualEntries = entries.filter(
    (entry) =>
      checkFallbackOptionConflict({
        primarySelection: input.primarySelection,
        primaryDriver: input.primaryDriver,
        primaryAccountMode: input.primaryAccountMode,
        candidateDriver: input.driver,
        candidateInstanceId: entry.instanceId,
        candidateAccountMode: "manual",
        settings: input.settings,
        serverProviders: input.serverProviders,
      }) === null,
  );
  const chosenManual = pickBestEntry(validManualEntries);
  if (!chosenManual) return null;
  return {
    selection: makeModelSelection(chosenManual.instanceId),
    accountMode: "manual",
  };
}

export function buildDefaultModelSelectionOverridePatch(
  settings: Pick<ServerSettings, "projectSettingsOverrides">,
  projectIds: readonly ProjectId[],
  value: ModelSelection | undefined,
): Record<ProjectId, ProjectSettingsOverrides | null> {
  const patch: Record<ProjectId, ProjectSettingsOverrides | null> = {};
  for (const projectId of projectIds) {
    const current = settings.projectSettingsOverrides[projectId];
    const { defaultModelSelection: _omit, ...rest } = current ?? {};
    if (value === undefined) {
      patch[projectId] = Object.keys(rest).length === 0 ? null : rest;
    } else {
      patch[projectId] = { ...rest, defaultModelSelection: value };
    }
  }
  return patch;
}

export function buildDefaultRuntimeModeOverridePatch(
  settings: Pick<ServerSettings, "projectSettingsOverrides">,
  projectIds: readonly ProjectId[],
  value: RuntimeMode | undefined,
): Record<ProjectId, ProjectSettingsOverrides | null> {
  const patch: Record<ProjectId, ProjectSettingsOverrides | null> = {};
  for (const projectId of projectIds) {
    const current = settings.projectSettingsOverrides[projectId];
    const { defaultRuntimeMode: _omit, ...rest } = current ?? {};
    if (value === undefined) {
      patch[projectId] = Object.keys(rest).length === 0 ? null : rest;
    } else {
      patch[projectId] = { ...rest, defaultRuntimeMode: value };
    }
  }
  return patch;
}
