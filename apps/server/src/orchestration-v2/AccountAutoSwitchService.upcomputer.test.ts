import { assert, describe, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type ServerProvider,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AccountAutoSwitchProbe from "./AccountAutoSwitchProbe.ts";
import * as AccountAutoSwitchService from "./AccountAutoSwitchService.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const NOW_ISO = "2026-12-04T12:00:00.000Z";
const NOW = DateTime.makeUnsafe(NOW_ISO);
const THREAD_ID = ThreadId.make("thread:auto-switch");
const PROJECT_ID = ProjectId.make("project:auto-switch");
const ROOT_NODE_ID = NodeId.make("node:root");

function makeProvider(
  overrides: Omit<Partial<ServerProvider>, "instanceId"> & { instanceId: string },
): ServerProvider {
  const { instanceId, ...rest } = overrides;
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: NOW_ISO,
    models: [
      { slug: "gpt-5.4", name: "GPT-5.4", isCustom: false, isDefault: true, capabilities: {} },
    ],
    slashCommands: [],
    skills: [],
    ...rest,
  };
}

function makeFailedRun(input: {
  id: string;
  ordinal: number;
  instanceId: string;
  manualContinuationOfRunId?: RunId;
}): OrchestrationV2Run {
  return {
    id: RunId.make(input.id),
    threadId: THREAD_ID,
    ordinal: input.ordinal,
    providerInstanceId: ProviderInstanceId.make(input.instanceId),
    modelSelection: {
      instanceId: ProviderInstanceId.make(input.instanceId),
      model: "gpt-5.4",
    },
    providerThreadId: null,
    userMessageId: MessageId.make(`msg:${input.id}`),
    rootNodeId: ROOT_NODE_ID,
    activeAttemptId: null,
    status: "failed",
    requestedAt: NOW,
    startedAt: NOW,
    completedAt: NOW,
    checkpointId: null,
    contextHandoffId: null,
    ...(input.manualContinuationOfRunId !== undefined
      ? { manualContinuationOfRunId: input.manualContinuationOfRunId }
      : {}),
  };
}

function makeErrorItem(
  runId: RunId,
  failureClass: "usage_limit" | "provider_error" | "transport_error" | "permission_error",
  overrides?: {
    readonly code?: string | null;
    readonly message?: string;
    readonly detail?: string;
    readonly resetAt?: string | null;
  },
): OrchestrationV2TurnItem {
  return {
    id: TurnItemId.make(`err:${runId}`),
    threadId: THREAD_ID,
    runId,
    nodeId: ROOT_NODE_ID,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    type: "error",
    title: "Limit reached",
    status: "failed",
    startedAt: NOW,
    completedAt: NOW,
    updatedAt: NOW,
    failure: {
      class: failureClass,
      code: overrides?.code ?? null,
      message: overrides?.message ?? "Usage limit reached",
      ...(overrides?.detail === undefined ? {} : { detail: overrides.detail }),
      retryable: true,
      resetAt: overrides?.resetAt !== undefined ? overrides.resetAt : "2026-12-04T15:00:00.000Z",
    },
  };
}

describe("AccountAutoSwitchService", () => {
  it.effect(
    "dispatches continuation on the healthiest sibling account after a usage_limit failure",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse(NOW_ISO));
        const dispatched: Array<OrchestrationV2ServerCommand> = [];
        const run1 = makeFailedRun({ id: "run:1", ordinal: 1, instanceId: "codex" });
        const providers = [
          makeProvider({ instanceId: "codex" }),
          makeProvider({
            instanceId: "codex_b",
            usageLimits: {
              checkedAt: NOW_ISO,
              windows: [
                {
                  id: "primary",
                  kind: "session",
                  label: "5h",
                  usedPercent: 75,
                  resetsAt: "2026-12-04T15:00:00.000Z",
                },
              ],
            },
          }),
          makeProvider({
            instanceId: "codex_c",
            usageLimits: {
              checkedAt: NOW_ISO,
              windows: [
                {
                  id: "primary",
                  kind: "session",
                  label: "5h",
                  usedPercent: 10,
                  resetsAt: "2026-12-04T15:00:00.000Z",
                },
              ],
            },
          }),
        ];

        const layer = Layer.mergeAll(
          Layer.mock(Orchestrator.OrchestratorV2)({
            streamDomainEvents: Stream.empty,
            dispatch: (command) => {
              dispatched.push(command);
              return Effect.succeed({} as never);
            },
          }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getThreadRecords: () =>
              Effect.succeed({
                thread: {
                  id: THREAD_ID,
                  projectId: PROJECT_ID,
                  archivedAt: null,
                  deletedAt: null,
                  settledOverride: null,
                  modelSelection: run1.modelSelection,
                },
                runs: [run1],
                turnItems: [makeErrorItem(run1.id, "usage_limit")],
                runtimeRequests: [],
              } as never),
          }),
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.succeed({
              ...DEFAULT_SERVER_SETTINGS,
              autoSwitchProviderAccounts: true,
              providerInstances: {
                [ProviderInstanceId.make("codex_b")]: {
                  driver: ProviderDriverKind.make("codex"),
                  enabled: true,
                },
                [ProviderInstanceId.make("codex_c")]: {
                  driver: ProviderDriverKind.make("codex"),
                  enabled: true,
                },
              },
            }),
            streamChanges: Stream.never,
          }),
          Layer.mock(ProviderRegistry.ProviderRegistry)({
            getProviders: Effect.succeed(providers),
            refreshInstance: () => Effect.succeed(providers),
          }),
        );

        yield* Effect.gen(function* () {
          const service = yield* AccountAutoSwitchService.make;
          yield* service.handleFailedRun(THREAD_ID, run1.id);
        }).pipe(Effect.provide(layer));

        assert.equal(dispatched.length, 1);
        const command = dispatched[0];
        assert.equal(command?.type, "message.dispatch");
        if (command?.type === "message.dispatch") {
          assert.equal(command.manualContinuationOfRunId, undefined);
          assert.equal(command.modelSelection?.instanceId, ProviderInstanceId.make("codex_c"));
          assert.equal(command.modelSelection?.model, "gpt-5.4");
        }
      }),
  );

  it.effect("does not loop back to already-failed accounts in the continuation chain", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse(NOW_ISO));
      const dispatched: Array<OrchestrationV2ServerCommand> = [];
      const run1 = makeFailedRun({ id: "run:1", ordinal: 1, instanceId: "codex" });
      const run2 = makeFailedRun({
        id: "run:2",
        ordinal: 2,
        instanceId: "codex_b",
        manualContinuationOfRunId: run1.id,
      });
      const providers = [
        makeProvider({ instanceId: "codex" }),
        makeProvider({ instanceId: "codex_b" }),
      ];

      const layer = Layer.mergeAll(
        Layer.mock(Orchestrator.OrchestratorV2)({
          streamDomainEvents: Stream.empty,
          dispatch: (command) => {
            dispatched.push(command);
            return Effect.succeed({} as never);
          },
        }),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThreadRecords: () =>
            Effect.succeed({
              thread: {
                id: THREAD_ID,
                projectId: PROJECT_ID,
                archivedAt: null,
                deletedAt: null,
                settledOverride: null,
                modelSelection: run2.modelSelection,
              },
              runs: [run1, run2],
              turnItems: [
                makeErrorItem(run1.id, "usage_limit"),
                makeErrorItem(run2.id, "usage_limit"),
              ],
              runtimeRequests: [],
            } as never),
        }),
        Layer.mock(ServerSettings.ServerSettingsService)({
          getSettings: Effect.succeed({
            ...DEFAULT_SERVER_SETTINGS,
            autoSwitchProviderAccounts: true,
            providerInstances: {
              [ProviderInstanceId.make("codex_b")]: {
                driver: ProviderDriverKind.make("codex"),
                enabled: true,
              },
            },
          }),
          streamChanges: Stream.never,
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.succeed(providers),
          refreshInstance: () => Effect.succeed(providers),
        }),
      );

      yield* Effect.gen(function* () {
        const service = yield* AccountAutoSwitchService.make;
        yield* service.handleFailedRun(THREAD_ID, run2.id);
      }).pipe(Effect.provide(layer));

      assert.equal(dispatched.length, 0);
    }),
  );

  it.effect(
    "does nothing when autoSwitchProviderAccounts is disabled or error is not usage_limit",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse(NOW_ISO));
        const dispatched: Array<OrchestrationV2ServerCommand> = [];
        const run1 = makeFailedRun({ id: "run:1", ordinal: 1, instanceId: "codex" });
        const providers = [
          makeProvider({ instanceId: "codex" }),
          makeProvider({ instanceId: "codex_b" }),
        ];

        const runCase = (autoSwitch: boolean, failureClass: "usage_limit" | "provider_error") =>
          Effect.gen(function* () {
            const service = yield* AccountAutoSwitchService.make;
            yield* service.handleFailedRun(THREAD_ID, run1.id);
          }).pipe(
            Effect.provide(
              Layer.mergeAll(
                Layer.mock(Orchestrator.OrchestratorV2)({
                  streamDomainEvents: Stream.empty,
                  dispatch: (command) => {
                    dispatched.push(command);
                    return Effect.succeed({} as never);
                  },
                }),
                Layer.mock(ProjectionStore.ProjectionStoreV2)({
                  getThreadRecords: () =>
                    Effect.succeed({
                      thread: {
                        id: THREAD_ID,
                        projectId: PROJECT_ID,
                        archivedAt: null,
                        deletedAt: null,
                        settledOverride: null,
                        modelSelection: run1.modelSelection,
                      },
                      runs: [run1],
                      turnItems: [makeErrorItem(run1.id, failureClass)],
                      runtimeRequests: [],
                    } as never),
                }),
                Layer.mock(ServerSettings.ServerSettingsService)({
                  getSettings: Effect.succeed({
                    ...DEFAULT_SERVER_SETTINGS,
                    autoSwitchProviderAccounts: autoSwitch,
                    providerInstances: {
                      [ProviderInstanceId.make("codex_b")]: {
                        driver: ProviderDriverKind.make("codex"),
                        enabled: true,
                      },
                    },
                  }),
                  streamChanges: Stream.never,
                }),
                Layer.mock(ProviderRegistry.ProviderRegistry)({
                  getProviders: Effect.succeed(providers),
                  refreshInstance: () => Effect.succeed(providers),
                }),
              ),
            ),
          );

        yield* runCase(false, "usage_limit");
        yield* runCase(true, "provider_error");
        assert.equal(dispatched.length, 0);
      }),
  );

  it.effect.each([
    {
      name: "responseStreamDisconnected capacity error",
      failureClass: "transport_error" as const,
      code: "responseStreamDisconnected",
      message:
        "Codex reported an error: selected model is at capacity. Please try a different model.. Send the message again.",
      detail: "Selected model is at capacity. Please try a different model.",
      shouldSwitch: true,
    },
    {
      name: "serverOverloaded capacity error",
      failureClass: "provider_error" as const,
      code: "serverOverloaded",
      message: "Selected model is at capacity. Please try a different model.",
      detail: undefined,
      shouldSwitch: true,
    },
    {
      name: "non-capacity responseStreamDisconnected error",
      failureClass: "transport_error" as const,
      code: "responseStreamDisconnected",
      message: "Codex reported an error: connection lost. Send the message again.",
      detail: "Connection lost.",
      shouldSwitch: false,
    },
  ])("handles $name for auto-switch", (scenario) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse(NOW_ISO));
      const dispatched: Array<OrchestrationV2ServerCommand> = [];
      let currentRun = makeFailedRun({ id: "run:1", ordinal: 1, instanceId: "codex" });
      const providers = [
        makeProvider({ instanceId: "codex" }),
        makeProvider({ instanceId: "codex_b" }),
      ];

      const layer = Layer.mergeAll(
        Layer.mock(Orchestrator.OrchestratorV2)({
          streamDomainEvents: Stream.empty,
          dispatch: (command) => {
            dispatched.push(command);
            return Effect.succeed({} as never);
          },
        }),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThreadRecords: () =>
            Effect.succeed({
              thread: {
                id: THREAD_ID,
                projectId: PROJECT_ID,
                archivedAt: null,
                deletedAt: null,
                settledOverride: null,
                modelSelection: currentRun.modelSelection,
              },
              runs: [currentRun],
              turnItems: [
                makeErrorItem(currentRun.id, scenario.failureClass, {
                  code: scenario.code,
                  message: scenario.message,
                  ...(scenario.detail === undefined ? {} : { detail: scenario.detail }),
                  resetAt: null,
                }),
              ],
              runtimeRequests: [],
            } as never),
        }),
        Layer.mock(ServerSettings.ServerSettingsService)({
          getSettings: Effect.succeed({
            ...DEFAULT_SERVER_SETTINGS,
            autoSwitchProviderAccounts: true,
            providerInstances: {
              [ProviderInstanceId.make("codex_b")]: {
                driver: ProviderDriverKind.make("codex"),
                enabled: true,
              },
            },
          }),
          streamChanges: Stream.never,
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.succeed(providers),
          refreshInstance: () => Effect.succeed(providers),
        }),
      );

      yield* Effect.gen(function* () {
        const service = yield* AccountAutoSwitchService.make;
        yield* service.handleFailedRun(THREAD_ID, currentRun.id);
        if (scenario.shouldSwitch) {
          currentRun = makeFailedRun({ id: "run:2", ordinal: 2, instanceId: "codex_b" });
          yield* TestClock.adjust("29 minutes");
          yield* service.handleFailedRun(THREAD_ID, currentRun.id);
          assert.equal(dispatched.length, 1);
          yield* TestClock.adjust("1 minute");
          currentRun = makeFailedRun({ id: "run:3", ordinal: 3, instanceId: "codex_b" });
          yield* service.handleFailedRun(THREAD_ID, currentRun.id);
          assert.equal(dispatched.length, 2);
        }
      }).pipe(Effect.provide(layer));

      assert.equal(dispatched.length, scenario.shouldSwitch ? 2 : 0);
      if (scenario.shouldSwitch) {
        const command = dispatched[0];
        assert.equal(command?.type, "message.dispatch");
        if (command?.type === "message.dispatch") {
          assert.equal(command.modelSelection?.instanceId, ProviderInstanceId.make("codex_b"));
          assert.equal(command.modelSelection?.model, "gpt-5.4");
        }
      }
    }),
  );

  it.effect(
    "exposes live sibling availability on AccountAutoSwitchProbe and falls back on the last account",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse(NOW_ISO));
        const run1 = {
          ...makeFailedRun({ id: "run:1", ordinal: 1, instanceId: "codex" }),
          status: "running" as const,
        };
        const run2 = {
          ...makeFailedRun({ id: "run:2", ordinal: 2, instanceId: "codex_b" }),
          status: "running" as const,
        };
        const providers = [
          makeProvider({ instanceId: "codex" }),
          makeProvider({ instanceId: "codex_b" }),
        ];

        const probeAvailability = (input: {
          readonly autoSwitch: boolean;
          readonly runs: ReadonlyArray<OrchestrationV2Run>;
          readonly currentInstanceId: string;
          readonly runId: RunId;
        }) =>
          Effect.gen(function* () {
            yield* AccountAutoSwitchService.make;
            const probe = yield* AccountAutoSwitchProbe.AccountAutoSwitchProbe;
            return yield* probe.hasEligibleSiblingAccount({
              threadId: THREAD_ID,
              runId: input.runId,
              currentInstanceId: ProviderInstanceId.make(input.currentInstanceId),
              model: "gpt-5.4",
            });
          }).pipe(
            Effect.provide(
              Layer.mergeAll(
                AccountAutoSwitchProbe.layer,
                Layer.mock(Orchestrator.OrchestratorV2)({
                  streamDomainEvents: Stream.empty,
                  dispatch: () => Effect.succeed({} as never),
                }),
                Layer.mock(ProjectionStore.ProjectionStoreV2)({
                  getThreadRecords: () =>
                    Effect.succeed({
                      thread: {
                        id: THREAD_ID,
                        projectId: PROJECT_ID,
                        archivedAt: null,
                        deletedAt: null,
                        settledOverride: null,
                        modelSelection: run1.modelSelection,
                      },
                      runs: input.runs,
                      turnItems: [],
                      runtimeRequests: [],
                    } as never),
                }),
                Layer.mock(ServerSettings.ServerSettingsService)({
                  getSettings: Effect.succeed({
                    ...DEFAULT_SERVER_SETTINGS,
                    autoSwitchProviderAccounts: input.autoSwitch,
                    providerInstances: {
                      [ProviderInstanceId.make("codex_b")]: {
                        driver: ProviderDriverKind.make("codex"),
                        enabled: true,
                      },
                    },
                  }),
                  streamChanges: Stream.never,
                }),
                Layer.mock(ProviderRegistry.ProviderRegistry)({
                  getProviders: Effect.succeed(providers),
                  refreshInstance: () => Effect.succeed(providers),
                }),
              ),
            ),
          );

        assert.isTrue(
          yield* probeAvailability({
            autoSwitch: true,
            runs: [run1],
            currentInstanceId: "codex",
            runId: run1.id,
          }),
        );
        assert.isFalse(
          yield* probeAvailability({
            autoSwitch: false,
            runs: [run1],
            currentInstanceId: "codex",
            runId: run1.id,
          }),
        );
        assert.isFalse(
          yield* probeAvailability({
            autoSwitch: true,
            runs: [{ ...run1, status: "failed" }, run2],
            currentInstanceId: "codex_b",
            runId: run2.id,
          }),
        );
      }),
  );

  it.effect(
    "publishes rateLimitedUntil on ProviderRegistry after usage_limit and clears it on completed run",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse(NOW_ISO));
        const rateLimitUpdates: Array<{
          readonly instanceId: ProviderInstanceId;
          readonly rateLimitedUntil: string | null;
          readonly pool?: string | undefined;
        }> = [];
        const agy = makeProvider({
          instanceId: "agy",
          driver: ProviderDriverKind.make("antigravity"),
        });
        const run1 = makeFailedRun({ id: "run:1", ordinal: 1, instanceId: "codex" });
        const agyRun = {
          ...makeFailedRun({ id: "run:2", ordinal: 2, instanceId: "agy" }),
          modelSelection: { instanceId: agy.instanceId, model: "claude-opus-5-5" },
        };
        let current = run1;
        const providers = [makeProvider({ instanceId: "codex" }), agy];

        const layer = Layer.mergeAll(
          Layer.mock(Orchestrator.OrchestratorV2)({
            streamDomainEvents: Stream.empty,
            dispatch: () => Effect.succeed({} as never),
          }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getThreadRecords: () =>
              Effect.succeed({
                thread: {
                  id: THREAD_ID,
                  projectId: PROJECT_ID,
                  archivedAt: null,
                  deletedAt: null,
                  settledOverride: null,
                  modelSelection: current.modelSelection,
                },
                runs: [current],
                turnItems: [makeErrorItem(current.id, "usage_limit")],
                runtimeRequests: [],
              } as never),
          }),
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.succeed({
              ...DEFAULT_SERVER_SETTINGS,
              autoSwitchProviderAccounts: false,
            }),
            streamChanges: Stream.never,
          }),
          Layer.mock(ProviderRegistry.ProviderRegistry)({
            getProviders: Effect.succeed(providers),
            refreshInstance: () => Effect.succeed(providers),
            setProviderRateLimitedUntil: (input) => {
              rateLimitUpdates.push(input);
              return Effect.succeed(providers);
            },
          }),
        );

        yield* Effect.gen(function* () {
          const service = yield* AccountAutoSwitchService.make;
          yield* service.handleFailedRun(THREAD_ID, run1.id);
          yield* service.handleCompletedRun(ProviderInstanceId.make("codex"));
          current = agyRun;
          yield* service.handleFailedRun(THREAD_ID, agyRun.id);
        }).pipe(Effect.provide(layer));

        assert.deepEqual(rateLimitUpdates, [
          {
            instanceId: ProviderInstanceId.make("codex"),
            rateLimitedUntil: "2026-12-04T15:00:00.000Z",
          },
          {
            instanceId: ProviderInstanceId.make("codex"),
            rateLimitedUntil: null,
          },
          {
            instanceId: agy.instanceId,
            pool: "3p",
            rateLimitedUntil: "2026-12-04T15:00:00.000Z",
          },
        ]);
      }),
  );

  it.effect(
    "auto-switches to another Antigravity account and applies account-wide cooldown on VALIDATION_REQUIRED",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse(NOW_ISO));
        const dispatched: Array<OrchestrationV2ServerCommand> = [];
        const rateLimitUpdates: Array<{
          readonly instanceId: ProviderInstanceId;
          readonly rateLimitedUntil: string | null;
          readonly pool?: string | undefined;
        }> = [];
        const refreshed: Array<ProviderInstanceId> = [];
        const agyModels = [
          {
            slug: "gemini-4-neon",
            name: "Gemini Neon",
            isCustom: false,
            isDefault: true,
            capabilities: {},
          },
        ];
        const gated = makeProvider({
          instanceId: "agy_gated",
          driver: ProviderDriverKind.make("antigravity"),
          models: agyModels,
        });
        const healthy = makeProvider({
          instanceId: "agy_healthy",
          driver: ProviderDriverKind.make("antigravity"),
          models: agyModels,
        });
        const run1 = {
          ...makeFailedRun({ id: "run:agy-verify", ordinal: 1, instanceId: "agy_gated" }),
          modelSelection: { instanceId: gated.instanceId, model: "gemini-4-neon" },
        };
        const providers = [gated, healthy];

        const layer = Layer.mergeAll(
          Layer.mock(Orchestrator.OrchestratorV2)({
            streamDomainEvents: Stream.empty,
            dispatch: (command) => {
              dispatched.push(command);
              return Effect.succeed({} as never);
            },
          }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getThreadRecords: () =>
              Effect.succeed({
                thread: {
                  id: THREAD_ID,
                  projectId: PROJECT_ID,
                  archivedAt: null,
                  deletedAt: null,
                  settledOverride: null,
                  modelSelection: run1.modelSelection,
                },
                runs: [run1],
                turnItems: [
                  makeErrorItem(run1.id, "permission_error", {
                    code: "VALIDATION_REQUIRED",
                    message: "Verify your account to continue.",
                    resetAt: null,
                  }),
                ],
                runtimeRequests: [],
              } as never),
          }),
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.succeed({
              ...DEFAULT_SERVER_SETTINGS,
              autoSwitchProviderAccounts: true,
              providerInstances: {
                [gated.instanceId]: {
                  driver: ProviderDriverKind.make("antigravity"),
                  enabled: true,
                },
                [healthy.instanceId]: {
                  driver: ProviderDriverKind.make("antigravity"),
                  enabled: true,
                },
              },
            }),
            streamChanges: Stream.never,
          }),
          Layer.mock(ProviderRegistry.ProviderRegistry)({
            getProviders: Effect.succeed(providers),
            refreshInstance: (instanceId) => {
              refreshed.push(instanceId);
              return Effect.succeed(providers);
            },
            setProviderRateLimitedUntil: (input) => {
              rateLimitUpdates.push(input);
              return Effect.succeed(providers);
            },
          }),
        );

        yield* Effect.gen(function* () {
          const service = yield* AccountAutoSwitchService.make;
          yield* service.handleFailedRun(THREAD_ID, run1.id);
        }).pipe(Effect.provide(layer));

        assert.equal(dispatched.length, 1);
        const command = dispatched[0];
        assert.equal(command?.type, "message.dispatch");
        if (command?.type === "message.dispatch") {
          assert.equal(command.modelSelection?.instanceId, healthy.instanceId);
          assert.equal(command.modelSelection?.model, "gemini-4-neon");
        }
        assert.deepEqual(rateLimitUpdates, [
          {
            instanceId: gated.instanceId,
            rateLimitedUntil: "2026-12-04T13:00:00.000Z",
          },
        ]);
        assert.deepEqual(refreshed, [gated.instanceId]);
      }),
  );
});
