import type { ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

const CODEX_CAPACITY_ERROR_PATTERN = /\bselected model is at capacity\b/iu;

export function isCodexCapacityErrorText(input: {
  readonly code: string | null | undefined;
  readonly isUsageLimit?: boolean;
  readonly texts: ReadonlyArray<string | null | undefined>;
  readonly isManagedError?: (text: string) => boolean;
}): boolean {
  if (input.code === "serverOverloaded") {
    return true;
  }
  if (input.isUsageLimit === true) {
    return false;
  }
  if (
    input.code !== "responseStreamDisconnected" &&
    input.code !== "responseTooManyFailedAttempts" &&
    input.code !== "other" &&
    input.code != null
  ) {
    return false;
  }
  return input.texts.some(
    (text) =>
      typeof text === "string" &&
      input.isManagedError?.(text) !== true &&
      CODEX_CAPACITY_ERROR_PATTERN.test(text),
  );
}

export interface AccountAutoSwitchCandidateQuery {
  readonly threadId: ThreadId;
  readonly runId: RunId | null;
  readonly currentInstanceId: ProviderInstanceId;
  readonly model: string;
}

export type AccountAutoSwitchCandidateCheck = (
  query: AccountAutoSwitchCandidateQuery,
) => Effect.Effect<boolean>;

/**
 * Bridges provider adapters (below hydration) with AccountAutoSwitchService (above the
 * orchestrator) so Codex can hand off capacity failures immediately to another healthy
 * account when auto-switch is enabled, and fall back to in-place retries otherwise.
 */
export class AccountAutoSwitchProbe extends Context.Service<
  AccountAutoSwitchProbe,
  {
    readonly hasEligibleSiblingAccount: AccountAutoSwitchCandidateCheck;
    readonly register: (check: AccountAutoSwitchCandidateCheck) => Effect.Effect<void>;
  }
>()("t3/orchestration-v2/AccountAutoSwitchProbe") {}

export const layer = Layer.effect(
  AccountAutoSwitchProbe,
  Effect.gen(function* () {
    const checkRef = yield* Ref.make<AccountAutoSwitchCandidateCheck | null>(null);
    const hasEligibleSiblingAccount = Effect.fn("AccountAutoSwitchProbe.hasEligibleSiblingAccount")(
      function* (query: AccountAutoSwitchCandidateQuery) {
        const check = yield* Ref.get(checkRef);
        if (check === null) return false;
        return yield* check(query);
      },
    );
    const register = Effect.fn("AccountAutoSwitchProbe.register")(function* (
      next: AccountAutoSwitchCandidateCheck,
    ) {
      yield* Ref.set(checkRef, next);
    });
    return AccountAutoSwitchProbe.of({
      hasEligibleSiblingAccount,
      register,
    });
  }),
);
