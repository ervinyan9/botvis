import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  checkPrimaryFallbackConflict,
  resolvePrimaryThenFallbackScheduleSelection,
  resolveScheduleFallbackRetrySelection,
} from "./fallbackModelConflict.ts";
import { applyServerSettingsPatch } from "./serverSettings.ts";

function makeProvider(
  instanceId: string,
  driver: string,
  models: ReadonlyArray<{ slug: string; name: string }>,
  overrides?: Partial<ServerProvider>,
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    displayName: instanceId,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: models.map((m) => ({
      slug: m.slug,
      name: m.name,
      isCustom: false,
      isDefault: false,
      capabilities: null,
    })),
    ...overrides,
  } as unknown as ServerProvider;
}

describe("fallbackModelConflict", () => {
  const codexA = makeProvider("codex_a", "codex", [{ slug: "gpt-5.4", name: "GPT-5.4" }]);
  const codexB = makeProvider("codex_b", "codex", [{ slug: "gpt-5.4", name: "GPT-5.4" }]);
  const claude = makeProvider("claudeAgent", "claudeAgent", [
    { slug: "claude-opus-4-6", name: "Claude Opus 4.6" },
  ]);
  const openaiA = makeProvider("openai_a", "openaiCompatible", [{ slug: "m1", name: "M1" }]);
  const openaiB = makeProvider("openai_b", "openaiCompatible", [{ slug: "m2", name: "M2" }]);
  const providers = [codexA, codexB, claude, openaiA, openaiB];

  it("enforces primary/fallback conflict rules across providers and account modes", () => {
    // Different drivers never conflict, even when both use auto-switch.
    expect(
      checkPrimaryFallbackConflict({
        primary: { selection: { instanceId: codexA.instanceId }, accountMode: "auto" },
        fallback: { selection: { instanceId: claude.instanceId }, accountMode: "auto" },
        providers,
      }),
    ).toBeNull();

    // Same driver with both auto-switch conflicts.
    expect(
      checkPrimaryFallbackConflict({
        primary: { selection: { instanceId: codexA.instanceId }, accountMode: "auto" },
        fallback: { selection: { instanceId: codexB.instanceId }, accountMode: "auto" },
        providers,
      }),
    ).toBe("same_driver_both_auto");

    // Same driver with one auto and one manual conflicts because auto already covers all accounts.
    expect(
      checkPrimaryFallbackConflict({
        primary: { selection: { instanceId: codexA.instanceId }, accountMode: "auto" },
        fallback: { selection: { instanceId: codexB.instanceId }, accountMode: "manual" },
        providers,
      }),
    ).toBe("same_driver_auto_covers_manual");
    expect(
      checkPrimaryFallbackConflict({
        primary: { selection: { instanceId: codexA.instanceId }, accountMode: "manual" },
        fallback: { selection: { instanceId: codexB.instanceId }, accountMode: "auto" },
        providers,
      }),
    ).toBe("same_driver_auto_covers_manual");

    // Same driver with both manual: same account conflicts, different accounts are allowed.
    expect(
      checkPrimaryFallbackConflict({
        primary: { selection: { instanceId: codexA.instanceId }, accountMode: "manual" },
        fallback: { selection: { instanceId: codexA.instanceId }, accountMode: "manual" },
        providers,
      }),
    ).toBe("same_account");
    expect(
      checkPrimaryFallbackConflict({
        primary: { selection: { instanceId: codexA.instanceId }, accountMode: "manual" },
        fallback: { selection: { instanceId: codexB.instanceId }, accountMode: "manual" },
        providers,
      }),
    ).toBeNull();

    // Non-auto-switchable drivers treat distinct instances as independent accounts.
    expect(
      checkPrimaryFallbackConflict({
        primary: { selection: { instanceId: openaiA.instanceId }, accountMode: "auto" },
        fallback: { selection: { instanceId: openaiB.instanceId }, accountMode: "auto" },
        providers,
      }),
    ).toBeNull();
    expect(
      checkPrimaryFallbackConflict({
        primary: { selection: { instanceId: openaiA.instanceId }, accountMode: "auto" },
        fallback: { selection: { instanceId: openaiA.instanceId }, accountMode: "auto" },
        providers,
      }),
    ).toBe("same_account");
  });

  it("prevents persisting conflicting primary/fallback pairs via applyServerSettingsPatch", () => {
    const base = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      providerInstances: {
        [codexA.instanceId]: { driver: ProviderDriverKind.make("codex"), config: {} },
        [codexB.instanceId]: { driver: ProviderDriverKind.make("codex"), config: {} },
        [claude.instanceId]: { driver: ProviderDriverKind.make("claudeAgent"), config: {} },
      },
      defaultModelSelection: { instanceId: codexA.instanceId, model: "gpt-5.4" },
      defaultModelAccountMode: "auto",
      fallbackModelSelection: { instanceId: claude.instanceId, model: "claude-opus-4-6" },
      fallbackModelAccountMode: "auto",
    });
    expect(base.fallbackModelSelection).toEqual({
      instanceId: claude.instanceId,
      model: "claude-opus-4-6",
    });

    // Attempting to set a conflicting fallback (same driver, both auto) keeps the previous fallback.
    const rejectedFallback = applyServerSettingsPatch(base, {
      fallbackModelSelection: { instanceId: codexB.instanceId, model: "gpt-5.4" },
      fallbackModelAccountMode: "auto",
    });
    expect(rejectedFallback.fallbackModelSelection).toEqual(base.fallbackModelSelection);

    // Changing primary into a conflict with the existing fallback clears the fallback.
    const clearedFallback = applyServerSettingsPatch(base, {
      defaultModelSelection: { instanceId: claude.instanceId, model: "claude-opus-4-6" },
      defaultModelAccountMode: "auto",
    });
    expect(clearedFallback.fallbackModelSelection).toBeNull();

    // Same driver with two distinct manual accounts is accepted.
    const manualDistinct = applyServerSettingsPatch(base, {
      defaultModelSelection: { instanceId: codexA.instanceId, model: "gpt-5.4" },
      defaultModelAccountMode: "manual",
      fallbackModelSelection: { instanceId: codexB.instanceId, model: "gpt-5.4" },
      fallbackModelAccountMode: "manual",
    });
    expect(manualDistinct.fallbackModelSelection).toEqual({
      instanceId: codexB.instanceId,
      model: "gpt-5.4",
    });
    expect(manualDistinct.defaultModelAccountMode).toBe("manual");
    expect(manualDistinct.fallbackModelAccountMode).toBe("manual");
  });

  it("resolves primary with account mode and falls back pre-dispatch and on retry", () => {
    const nowMs = Date.parse("2026-12-19T02:00:00.000Z");
    const providerInstances = {
      [codexA.instanceId]: { driver: ProviderDriverKind.make("codex"), config: {} },
      [codexB.instanceId]: { driver: ProviderDriverKind.make("codex"), config: {} },
      [claude.instanceId]: { driver: ProviderDriverKind.make("claudeAgent"), config: {} },
    };
    const exhaustedCodexA = makeProvider(
      "codex_a",
      "codex",
      [{ slug: "gpt-5.4", name: "GPT-5.4" }],
      {
        usageLimits: {
          checkedAt: "2026-12-19T01:55:00.000Z",
          windows: [{ id: "primary", kind: "session", label: "5h", usedPercent: 100 }],
        },
      },
    );
    const exhaustedCodexB = makeProvider(
      "codex_b",
      "codex",
      [{ slug: "gpt-5.4", name: "GPT-5.4" }],
      {
        usageLimits: {
          checkedAt: "2026-12-19T01:55:00.000Z",
          windows: [{ id: "primary", kind: "session", label: "5h", usedPercent: 100 }],
        },
      },
    );

    // Manual primary (exhausted codexA) falls back immediately to manual secondary (codexB).
    const manualFallback = resolvePrimaryThenFallbackScheduleSelection({
      primarySelection: { instanceId: codexA.instanceId, model: "gpt-5.4" },
      primaryAccountMode: "manual",
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances,
        fallbackModelSelection: { instanceId: codexB.instanceId, model: "gpt-5.4" },
        fallbackModelAccountMode: "manual",
      },
      providers: [exhaustedCodexA, codexB, claude],
      nowMs,
    });
    expect(manualFallback?.tier).toBe("fallback");
    expect(manualFallback?.selection.instanceId).toBe(codexB.instanceId);

    // Auto primary rotates to sibling codexB before needing fallback claude.
    const autoPrimarySibling = resolvePrimaryThenFallbackScheduleSelection({
      primarySelection: { instanceId: codexA.instanceId, model: "gpt-5.4" },
      primaryAccountMode: "auto",
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances,
        fallbackModelSelection: { instanceId: claude.instanceId, model: "claude-opus-4-6" },
        fallbackModelAccountMode: "auto",
      },
      providers: [exhaustedCodexA, codexB, claude],
      nowMs,
    });
    expect(autoPrimarySibling?.tier).toBe("primary");
    expect(autoPrimarySibling?.selection.instanceId).toBe(codexB.instanceId);

    // When all accounts of auto primary are exhausted, falls back to secondary claude.
    const autoFallback = resolvePrimaryThenFallbackScheduleSelection({
      primarySelection: { instanceId: codexA.instanceId, model: "gpt-5.4" },
      primaryAccountMode: "auto",
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances,
        fallbackModelSelection: { instanceId: claude.instanceId, model: "claude-opus-4-6" },
        fallbackModelAccountMode: "auto",
      },
      providers: [exhaustedCodexA, exhaustedCodexB, claude],
      nowMs,
    });
    expect(autoFallback?.tier).toBe("fallback");
    expect(autoFallback?.selection.instanceId).toBe(claude.instanceId);

    // Retry resolution skips already-tried instanceIds.
    const retry = resolveScheduleFallbackRetrySelection({
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances,
        fallbackModelSelection: { instanceId: claude.instanceId, model: "claude-opus-4-6" },
        fallbackModelAccountMode: "auto",
      },
      providers: [codexA, claude],
      nowMs,
      excludedInstanceIds: new Set([codexA.instanceId]),
    });
    expect(retry?.selection).toEqual({
      instanceId: claude.instanceId,
      model: "claude-opus-4-6",
    });
  });
});
