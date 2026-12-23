import {
  CommandId,
  MessageId,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type ProviderInstanceId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { selectAutoSwitchSiblingAccount } from "@t3tools/shared/providerAccountSwitch";
import {
  antigravityQuotaPool,
  differentAntigravityQuotaPools,
  resolveUsageLimitModelSlug,
  type AntigravityQuotaPool,
} from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AccountAutoSwitchProbe from "./AccountAutoSwitchProbe.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

export const DEFAULT_AUTO_SWITCH_COOLDOWN_MS = 5 * 60 * 1000;
const CAPACITY_COOLDOWN_MS = 30 * 60 * 1000;
const VERIFICATION_COOLDOWN_MS = 60 * 60 * 1000;
const MAX_AUTO_SWITCH_COOLDOWN_MS = 24 * 60 * 60 * 1000;

function latestRootErrorItem(
  run: Pick<OrchestrationV2Run, "id" | "rootNodeId">,
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
): Extract<OrchestrationV2TurnItem, { readonly type: "error" }> | undefined {
  let latest: Extract<OrchestrationV2TurnItem, { readonly type: "error" }> | undefined;
  for (const item of turnItems) {
    if (
      item.type !== "error" ||
      item.runId !== run.id ||
      (run.rootNodeId !== null && item.nodeId !== run.rootNodeId)
    ) {
      continue;
    }
    if (
      latest === undefined ||
      DateTime.toEpochMillis(item.updatedAt) > DateTime.toEpochMillis(latest.updatedAt) ||
      (DateTime.toEpochMillis(item.updatedAt) === DateTime.toEpochMillis(latest.updatedAt) &&
        item.ordinal > latest.ordinal)
    ) {
      latest = item;
    }
  }
  return latest;
}

function collectTriedInstancesInChain(
  latestRun: OrchestrationV2Run,
  runs: ReadonlyArray<OrchestrationV2Run>,
  antigravityModel?: string,
): ReadonlySet<ProviderInstanceId> {
  const excluded = new Set<ProviderInstanceId>([latestRun.providerInstanceId]);
  const ordered = runs
    .filter((run) => run.status !== "rolled_back" && run.ordinal < latestRun.ordinal)
    .toSorted((a, b) => b.ordinal - a.ordinal);
  for (const run of ordered) {
    if (run.status !== "failed") break;
    if (!differentAntigravityQuotaPools(antigravityModel, run.modelSelection.model)) {
      excluded.add(run.providerInstanceId);
    }
  }
  return excluded;
}

function resolveCooldownUntilMs(resetAt: string | null | undefined, nowMs: number): number {
  if (resetAt) {
    const parsed = Date.parse(resetAt);
    if (Number.isFinite(parsed) && parsed > nowMs) {
      return Math.min(parsed, nowMs + MAX_AUTO_SWITCH_COOLDOWN_MS);
    }
  }
  return nowMs + DEFAULT_AUTO_SWITCH_COOLDOWN_MS;
}

/**
 * Automatically switches to another healthy account of the same provider when a run
 * fails with `usage_limit` or a Codex capacity error, continuing the thread via
 * cross-instance context handoff.
 */
export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const probe = yield* Effect.serviceOption(AccountAutoSwitchProbe.AccountAutoSwitchProbe);
  const cooldownRef = yield* Ref.make<ReadonlyMap<ProviderInstanceId, number>>(new Map());

  const hasEligibleSiblingAccount = Effect.fn("AccountAutoSwitchService.hasEligibleSiblingAccount")(
    function* (query: AccountAutoSwitchProbe.AccountAutoSwitchCandidateQuery) {
      const currentSettings = yield* settings.getSettings;
      if (!currentSettings.autoSwitchProviderAccounts) return false;

      const records = yield* projections.getThreadRecords(
        query.threadId,
        ["runs", "runtimeRequests"],
        {
          runtimeRequestStatuses: ["pending"],
        },
      );
      const { thread, runs, runtimeRequests } = records;
      if (
        thread.archivedAt !== null ||
        thread.deletedAt !== null ||
        thread.settledOverride === "settled" ||
        runtimeRequests.length > 0
      ) {
        return false;
      }

      const activeRuns = runs.filter((candidate) => candidate.status !== "rolled_back");
      const latestRun = activeRuns.reduce<OrchestrationV2Run | undefined>(
        (latest, candidate) =>
          latest === undefined || candidate.ordinal > latest.ordinal ? candidate : latest,
        undefined,
      );
      if (query.runId !== null && latestRun?.id !== query.runId) return false;

      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const cooldownUntilByInstance = yield* Ref.get(cooldownRef);
      const providers = yield* providerRegistry.getProviders;
      const current = providers.find((provider) => provider.instanceId === query.currentInstanceId);
      const excludedInstanceIds =
        latestRun &&
        collectTriedInstancesInChain(
          latestRun,
          activeRuns,
          current?.driver === "antigravity" ? query.model : undefined,
        );
      const match = selectAutoSwitchSiblingAccount({
        currentInstanceId: query.currentInstanceId,
        model: query.model,
        providers,
        now: nowMs,
        settings: currentSettings,
        projectId: thread.projectId,
        excludedInstanceIds,
        cooldownUntilByInstance,
      });
      return match !== null;
    },
    (effect) => effect.pipe(Effect.orElseSucceed(() => false)),
  );

  if (Option.isSome(probe)) {
    yield* probe.value.register(hasEligibleSiblingAccount);
  }

  const recordProviderRateLimit = (
    instanceId: ProviderInstanceId,
    untilMs: number | null,
    pool?: AntigravityQuotaPool,
  ) =>
    Effect.suspend(() => {
      const setter = providerRegistry.setProviderRateLimitedUntil;
      if (typeof setter !== "function") return Effect.void;
      return setter({
        instanceId,
        ...(pool ? { pool } : {}),
        rateLimitedUntil:
          untilMs === null ? null : DateTime.formatIso(DateTime.makeUnsafe(untilMs)),
      }).pipe(Effect.asVoid);
    }).pipe(Effect.ignoreCause);

  const handleCompletedRun = Effect.fn("AccountAutoSwitchService.handleCompletedRun")(function* (
    providerInstanceId: ProviderInstanceId,
    model?: string,
  ) {
    const hadCooldown = yield* Ref.modify(cooldownRef, (previous) => {
      if (!previous.has(providerInstanceId)) return [false, previous] as const;
      const next = new Map(previous);
      next.delete(providerInstanceId);
      return [true, next] as const;
    });
    const providers = yield* providerRegistry.getProviders;
    const provider = providers.find((candidate) => candidate.instanceId === providerInstanceId);
    if (hadCooldown || provider?.rateLimitedUntil) {
      yield* recordProviderRateLimit(providerInstanceId, null);
    }
    const pool =
      provider?.driver === "antigravity" &&
      antigravityQuotaPool(resolveUsageLimitModelSlug(provider, model));
    if (pool && provider?.rateLimitedUntilByPool?.[pool]) {
      yield* recordProviderRateLimit(providerInstanceId, null, pool);
    }
  });

  const handleFailedRun = Effect.fn("AccountAutoSwitchService.handleFailedRun")(
    function* (threadId: ThreadId, failedRunId: RunId) {
      const currentSettings = yield* settings.getSettings;

      const records = yield* projections.getThreadRecords(
        threadId,
        ["runs", "turnItems", "runtimeRequests"],
        {
          turnItemTypes: ["error"],
          runtimeRequestStatuses: ["pending"],
        },
      );
      const { thread, runs, turnItems, runtimeRequests } = records;
      const latestRun = runs
        .filter((candidate) => candidate.status !== "rolled_back")
        .reduce<OrchestrationV2Run | undefined>(
          (latest, candidate) =>
            latest === undefined || candidate.ordinal > latest.ordinal ? candidate : latest,
          undefined,
        );
      if (latestRun?.id !== failedRunId || latestRun.status !== "failed") return;

      const errorItem = latestRootErrorItem(latestRun, turnItems);
      if (!errorItem) return;
      const { failure } = errorItem;
      const atCapacity = AccountAutoSwitchProbe.isCodexCapacityErrorText({
        code: failure.code,
        texts: [failure.message, failure.detail],
      });
      const verificationRequired = failure.code === "VALIDATION_REQUIRED";
      if (!atCapacity && !verificationRequired && failure.class !== "usage_limit") return;

      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const cooldownUntil = verificationRequired
        ? nowMs + VERIFICATION_COOLDOWN_MS
        : atCapacity
          ? nowMs + CAPACITY_COOLDOWN_MS
          : resolveCooldownUntilMs(failure.resetAt, nowMs);
      const providers = yield* providerRegistry.getProviders;
      const current = providers.find(
        (provider) => provider.instanceId === latestRun.providerInstanceId,
      );
      const antigravityModel =
        current?.driver === "antigravity"
          ? resolveUsageLimitModelSlug(current, latestRun.modelSelection.model)
          : undefined;
      // Account verification blocks every model on the account, not just one quota pool.
      const pool = verificationRequired ? undefined : antigravityQuotaPool(antigravityModel);
      const cooldownUntilByInstance = yield* Ref.updateAndGet(cooldownRef, (previous) => {
        if (pool) return previous;
        const next = new Map<ProviderInstanceId, number>();
        for (const [instanceId, until] of previous) {
          if (until > nowMs) next.set(instanceId, until);
        }
        next.set(
          latestRun.providerInstanceId,
          Math.max(cooldownUntil, previous.get(latestRun.providerInstanceId) ?? 0),
        );
        return next;
      });

      // Publish the runtime rate-limit cooldown on the provider snapshot so clients and
      // pre-dispatch routing immediately avoid this account even before CLI quota polling completes.
      yield* recordProviderRateLimit(latestRun.providerInstanceId, cooldownUntil, pool);

      // Refresh the exhausted instance in the background so UI quota bars stay current.
      yield* providerRegistry
        .refreshInstance(latestRun.providerInstanceId)
        .pipe(Effect.ignore, Effect.forkDetach);

      if (!currentSettings.autoSwitchProviderAccounts) return;
      if (
        thread.archivedAt !== null ||
        thread.deletedAt !== null ||
        thread.settledOverride === "settled" ||
        runtimeRequests.length > 0
      ) {
        return;
      }

      const excludedInstanceIds = collectTriedInstancesInChain(latestRun, runs, antigravityModel);
      const match = selectAutoSwitchSiblingAccount({
        currentInstanceId: latestRun.providerInstanceId,
        model: latestRun.modelSelection.model,
        providers,
        now: nowMs,
        settings: currentSettings,
        projectId: thread.projectId,
        excludedInstanceIds,
        cooldownUntilByInstance,
      });

      if (match === null) {
        yield* Effect.logDebug("account auto-switch found no eligible sibling", {
          threadId,
          failedRunId,
          failedInstanceId: latestRun.providerInstanceId,
        });
        return;
      }

      yield* Effect.logInfo("account auto-switch switching provider instance", {
        threadId,
        failedRunId,
        fromInstanceId: latestRun.providerInstanceId,
        toInstanceId: match.instanceId,
        model: match.model,
      });

      // Omit manualContinuationOfRunId: switching accounts starts a new provider session with
      // context handoff, and ACP providers like Antigravity do not implement native session.resumeTurn.
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(
          `server:account-auto-switch:${threadId}:${failedRunId}:${match.instanceId}`,
        ),
        messageId: MessageId.make(
          `account-auto-switch:${threadId}:${failedRunId}:${match.instanceId}`,
        ),
        threadId,
        modelSelection: {
          ...latestRun.modelSelection,
          instanceId: match.instanceId,
          model: match.model,
        },
        text: "Continue and complete the previous request.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "agent",
        creationSource: "server",
      });
    },
    (effect, threadId, failedRunId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("account auto-switch skipped", { threadId, failedRunId, cause }),
        ),
      ),
  );

  const start = Effect.fn("AccountAutoSwitchService.start")(function* () {
    const handlers = yield* FiberMap.make<ThreadId>();
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) => {
        if (event.type !== "run.updated") return Effect.void;
        if (event.payload.status === "failed") {
          return FiberMap.run(
            handlers,
            event.threadId,
            handleFailedRun(event.threadId, event.payload.id),
          );
        }
        if (event.payload.status === "completed") {
          return handleCompletedRun(
            event.payload.providerInstanceId,
            event.payload.modelSelection.model,
          ).pipe(Effect.ignoreCause);
        }
        return Effect.void;
      }),
    );
  });

  return { start, handleFailedRun, handleCompletedRun, hasEligibleSiblingAccount };
});
