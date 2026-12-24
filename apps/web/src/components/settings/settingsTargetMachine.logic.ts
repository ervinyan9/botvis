import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import {
  resolveEnvironmentMachineKind,
  type EnvironmentId,
  type EnvironmentMachineKind,
} from "@t3tools/contracts";

import type { EnvironmentPresentation } from "../../state/environments";
import type { SettingsScopeSearch } from "./settingsScope";
import { settingsScopeEnvironmentLabels } from "./settingsScopeAxis";

const SINGLE_ENVIRONMENT_SETTINGS_PATHS: ReadonlySet<string> = new Set([
  "/settings/providers",
  "/settings/secrets",
  "/settings/access",
  "/settings/diagnostics",
  "/settings/logs",
  "/settings/botvis",
  "/settings/botvis-connectors",
  "/settings/botvis-vault",
  "/settings/computer-use",
  "/settings/browser-use",
]);

/** Settings routes whose controls operate on one machine at a time. */
export function isSingleEnvironmentSettingsPath(
  pathname: string,
  options?: { readonly hasBotvisFeature?: boolean },
): boolean {
  if (SINGLE_ENVIRONMENT_SETTINGS_PATHS.has(pathname)) return true;
  if (options?.hasBotvisFeature && pathname === "/settings/scheduled-tasks") return true;
  return false;
}

/**
 * Resolves the effective settings scope search when opening Settings.
 * When multiple environments are present and no explicit scope was requested
 * (nor explicitly cleared to "all" in this Settings session), defaults to the
 * user's currently selected active host machine.
 */
export function resolveInitialSettingsScopeSearch(input: {
  readonly rawSearch: SettingsScopeSearch;
  readonly activeHostEnvironmentId: EnvironmentId | null;
  readonly availableEnvironments: ReadonlyArray<Pick<EnvironmentPresentation, "environmentId">>;
  readonly explicitAllMachine: boolean;
}): SettingsScopeSearch {
  const { rawSearch, activeHostEnvironmentId, availableEnvironments, explicitAllMachine } = input;
  if (
    rawSearch.machine !== undefined ||
    rawSearch.project !== undefined ||
    rawSearch.checkout !== undefined
  ) {
    return rawSearch;
  }
  if (explicitAllMachine || activeHostEnvironmentId === null) {
    return rawSearch;
  }
  if (availableEnvironments.length <= 1) {
    return rawSearch;
  }
  const hasActiveHost = availableEnvironments.some(
    (environment) => environment.environmentId === activeHostEnvironmentId,
  );
  if (!hasActiveHost) {
    return rawSearch;
  }
  return {
    ...rawSearch,
    machine: activeHostEnvironmentId,
  };
}

interface SettingsEnvironmentEntryLike {
  readonly enabled: boolean;
}

export function isLocalSettingsEnvironment(input: {
  readonly environment: {
    readonly environmentId: EnvironmentId;
  } | null;
  readonly localEnvironmentId: EnvironmentId | null;
  readonly primaryEnvironmentId: EnvironmentId | null;
}): boolean {
  const { environment, localEnvironmentId, primaryEnvironmentId } = input;
  if (environment === null) return false;
  if (localEnvironmentId !== null) {
    return environment.environmentId === localEnvironmentId;
  }
  return primaryEnvironmentId !== null && environment.environmentId === primaryEnvironmentId;
}

export function isRemoteSettingsEnvironment(input: {
  readonly environment: {
    readonly environmentId: EnvironmentId;
  } | null;
  readonly localEnvironmentId: EnvironmentId | null;
  readonly primaryEnvironmentId: EnvironmentId | null;
}): boolean {
  if (input.environment === null) return false;
  return !isLocalSettingsEnvironment(input);
}

export interface SettingsTargetMachineItem {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly secondary: string;
  readonly isLocal: boolean;
  readonly enabled: boolean;
  readonly phase: EnvironmentConnectionPhase;
  readonly machineKind: EnvironmentMachineKind;
  readonly active: boolean;
}

export function buildSettingsTargetMachineItems(input: {
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly displayUrl: string | null;
    readonly entry: SettingsEnvironmentEntryLike;
    readonly connection: { readonly phase: EnvironmentConnectionPhase };
    readonly serverConfig: EnvironmentPresentation["serverConfig"];
  }>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly localEnvironmentId: EnvironmentId | null;
  readonly primaryEnvironmentId: EnvironmentId | null;
}): ReadonlyArray<SettingsTargetMachineItem> {
  const { environments, selectedEnvironmentId, localEnvironmentId, primaryEnvironmentId } = input;
  const visible = environments.filter(
    (environment) =>
      environment.entry.enabled || environment.environmentId === selectedEnvironmentId,
  );
  return visible
    .map((environment): SettingsTargetMachineItem => {
      const { primary, secondary } = settingsScopeEnvironmentLabels(environment, visible);
      const isLocal = isLocalSettingsEnvironment({
        environment,
        localEnvironmentId,
        primaryEnvironmentId,
      });
      return {
        environmentId: environment.environmentId,
        label: primary,
        secondary,
        isLocal,
        enabled: environment.entry.enabled,
        phase: environment.connection.phase,
        machineKind: environment.serverConfig
          ? resolveEnvironmentMachineKind(environment.serverConfig)
          : "desktop",
        active: environment.environmentId === selectedEnvironmentId,
      };
    })
    .toSorted((left, right) => {
      if (left.isLocal !== right.isLocal) return left.isLocal ? -1 : 1;
      const leftOnline = left.phase === "connected";
      const rightOnline = right.phase === "connected";
      if (leftOnline !== rightOnline) return leftOnline ? -1 : 1;
      return (
        left.label.localeCompare(right.label) ||
        String(left.environmentId).localeCompare(String(right.environmentId))
      );
    });
}
