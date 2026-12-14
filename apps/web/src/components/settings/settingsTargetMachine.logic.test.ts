import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildSettingsTargetMachineItems,
  isLocalSettingsEnvironment,
  isRemoteSettingsEnvironment,
  isSingleEnvironmentSettingsPath,
  resolveInitialSettingsScopeSearch,
} from "./settingsTargetMachine.logic";

const localId = EnvironmentId.make("env-local");
const remoteMacId = EnvironmentId.make("env-remote-mac");
const remoteLinuxId = EnvironmentId.make("env-remote-linux");

function makeEnv(input: {
  environmentId: EnvironmentId;
  label: string;
  isPrimary?: boolean;
  enabled?: boolean;
  phase?: "connected" | "connecting" | "offline" | "error" | "unsupported";
  displayUrl?: string | null;
}) {
  return {
    environmentId: input.environmentId,
    label: input.label,
    displayUrl: input.displayUrl ?? null,
    entry: {
      enabled: input.enabled ?? true,
      target: {
        _tag: input.isPrimary ? "PrimaryConnectionTarget" : "DirectConnectionTarget",
      },
    },
    connection: {
      phase: input.phase ?? "connected",
    },
    serverConfig: null,
  } as const;
}

describe("resolveInitialSettingsScopeSearch", () => {
  const twoEnvs = [
    makeEnv({ environmentId: localId, label: "MacBook", isPrimary: true }),
    makeEnv({ environmentId: remoteMacId, label: "Mac mini" }),
  ];

  it("defaults to the active remote host when opening Settings with empty search and multiple machines", () => {
    expect(
      resolveInitialSettingsScopeSearch({
        rawSearch: {},
        activeHostEnvironmentId: remoteMacId,
        availableEnvironments: twoEnvs,
        explicitAllMachine: false,
      }),
    ).toEqual({ machine: remoteMacId });
  });

  it("defaults to local host when local is the active host and multiple machines exist", () => {
    expect(
      resolveInitialSettingsScopeSearch({
        rawSearch: {},
        activeHostEnvironmentId: localId,
        availableEnvironments: twoEnvs,
        explicitAllMachine: false,
      }),
    ).toEqual({ machine: localId });
  });

  it("preserves explicit machine, project, or checkout search params", () => {
    expect(
      resolveInitialSettingsScopeSearch({
        rawSearch: { machine: localId },
        activeHostEnvironmentId: remoteMacId,
        availableEnvironments: twoEnvs,
        explicitAllMachine: false,
      }),
    ).toEqual({ machine: localId });

    expect(
      resolveInitialSettingsScopeSearch({
        rawSearch: { project: "repo:botvis" },
        activeHostEnvironmentId: remoteMacId,
        availableEnvironments: twoEnvs,
        explicitAllMachine: false,
      }),
    ).toEqual({ project: "repo:botvis" });
  });

  it("respects explicit all-environments selection inside Settings", () => {
    expect(
      resolveInitialSettingsScopeSearch({
        rawSearch: {},
        activeHostEnvironmentId: remoteMacId,
        availableEnvironments: twoEnvs,
        explicitAllMachine: true,
      }),
    ).toEqual({});
  });

  it("leaves search untouched when only one environment exists", () => {
    expect(
      resolveInitialSettingsScopeSearch({
        rawSearch: {},
        activeHostEnvironmentId: localId,
        availableEnvironments: [twoEnvs[0]!],
        explicitAllMachine: false,
      }),
    ).toEqual({});
  });

  it("leaves search untouched when active host is not in available environments", () => {
    expect(
      resolveInitialSettingsScopeSearch({
        rawSearch: {},
        activeHostEnvironmentId: remoteLinuxId,
        availableEnvironments: twoEnvs,
        explicitAllMachine: false,
      }),
    ).toEqual({});
  });
});

describe("isLocalSettingsEnvironment / isRemoteSettingsEnvironment", () => {
  const localEnv = makeEnv({ environmentId: localId, label: "MacBook", isPrimary: true });
  const remoteEnv = makeEnv({ environmentId: remoteMacId, label: "Mac mini" });

  it("identifies local vs remote environments accurately", () => {
    expect(
      isLocalSettingsEnvironment({
        environment: localEnv,
        localEnvironmentId: localId,
        primaryEnvironmentId: localId,
      }),
    ).toBe(true);
    expect(
      isRemoteSettingsEnvironment({
        environment: localEnv,
        localEnvironmentId: localId,
        primaryEnvironmentId: localId,
      }),
    ).toBe(false);
    expect(
      isRemoteSettingsEnvironment({
        environment: remoteEnv,
        localEnvironmentId: localId,
        primaryEnvironmentId: localId,
      }),
    ).toBe(true);
    expect(
      isRemoteSettingsEnvironment({
        environment: null,
        localEnvironmentId: localId,
        primaryEnvironmentId: localId,
      }),
    ).toBe(false);
  });
});

describe("buildSettingsTargetMachineItems", () => {
  it("lists local first, then online remotes, then offline remotes, keeping selected disabled ones", () => {
    const envs = [
      makeEnv({
        environmentId: remoteLinuxId,
        label: "Linux VPS",
        phase: "offline",
        enabled: false,
      }),
      makeEnv({ environmentId: remoteMacId, label: "Mac mini", phase: "connected" }),
      makeEnv({ environmentId: localId, label: "MacBook", isPrimary: true, phase: "connected" }),
    ];

    const items = buildSettingsTargetMachineItems({
      environments: envs,
      selectedEnvironmentId: remoteLinuxId,
      localEnvironmentId: localId,
      primaryEnvironmentId: localId,
    });

    expect(items.map((item) => [item.environmentId, item.isLocal, item.active])).toEqual([
      [localId, true, false],
      [remoteMacId, false, false],
      [remoteLinuxId, false, true],
    ]);
  });
});

describe("isSingleEnvironmentSettingsPath", () => {
  it("recognizes single-environment routes and Botvis scheduled-tasks", () => {
    expect(isSingleEnvironmentSettingsPath("/settings/providers")).toBe(true);
    expect(isSingleEnvironmentSettingsPath("/settings/access")).toBe(true);
    expect(isSingleEnvironmentSettingsPath("/settings/botvis")).toBe(true);
    expect(isSingleEnvironmentSettingsPath("/settings/computer-use")).toBe(true);
    expect(
      isSingleEnvironmentSettingsPath("/settings/scheduled-tasks", { hasBotvisFeature: true }),
    ).toBe(true);
    expect(
      isSingleEnvironmentSettingsPath("/settings/scheduled-tasks", { hasBotvisFeature: false }),
    ).toBe(false);
    expect(isSingleEnvironmentSettingsPath("/settings/threads")).toBe(false);
  });
});
