import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
  type ServerConfig,
  type ServerProvider,
} from "@t3tools/contracts";
import { getProviderOptionDescriptors } from "@t3tools/shared/model";

import type { ModelOption } from "../../lib/modelOptions";
import { appAtomRegistry } from "../../state/atom-registry";
import { modelOptionMemoryAtom } from "../../state/use-composer-drafts";
import {
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../state/use-model-option-memory";
import {
  FAVORITES_AGENT_KEY,
  agentSupportsAutoSwitch,
  canCommitPendingModel,
  findMatchingModelInAccount,
  groupProviderGroupsByAgent,
  pendingModelAfterPress,
  resolveActiveAccountForAgent,
  resolveActiveAgentKey,
  resolveAutoSwitchAccountForAgent,
} from "./thread-settings-sheet-state";

function modelOption(
  model: string,
  options: ReadonlyArray<ProviderOptionSelection> = [],
): ModelOption {
  return {
    key: `codex:${model}`,
    label: model,
    subtitle: "",
    providerKey: "codex",
    providerLabel: "Codex",
    providerDriver: "codex",
    isDefault: false,
    isLegacy: false,
    capabilities: {
      optionDescriptors: [
        {
          id: "effort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
          ],
          currentValue: "medium",
        },
        {
          id: "serviceTier",
          label: "Service Tier",
          type: "select",
          options: [
            { id: "default", label: "Standard", isDefault: true },
            { id: "priority", label: "Fast" },
          ],
          currentValue: "default",
        },
      ],
    },
    selection: {
      instanceId: ProviderInstanceId.make("codex"),
      model,
      options,
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  appAtomRegistry.set(modelOptionMemoryAtom, {});
});

describe("thread settings sheet state", () => {
  it("preserves in-progress edits when the staged model is pressed again", () => {
    rememberModelOptions("codex", "gpt-next", [{ id: "effort", value: "medium" }]);
    const pending = modelOption("gpt-next", [{ id: "effort", value: "high" }]);

    expect(
      pendingModelAfterPress({
        current: pending,
        pressed: modelOption("gpt-next"),
        pressedIsApplied: false,
        restoreSelection: withRememberedModelOptions,
      })?.selection.options,
    ).toEqual([{ id: "effort", value: "high" }]);
  });

  it("previews remembered options before Save when switching models", () => {
    const remembered = [
      { id: "effort", value: "high" },
      { id: "serviceTier", value: "priority" },
    ];
    rememberModelOptions("codex", "gpt-other", remembered);
    const pressed = modelOption("gpt-other");

    const pending = pendingModelAfterPress({
      current: modelOption("gpt-next"),
      pressed,
      pressedIsApplied: false,
      restoreSelection: withRememberedModelOptions,
    });

    expect(pending?.selection).toEqual({ ...pressed.selection, options: remembered });
    const preview = getProviderOptionDescriptors({
      caps: pressed.capabilities!,
      selections: pending?.selection.options,
    });
    expect(preview.map(({ id, currentValue }) => ({ id, value: currentValue }))).toEqual(
      remembered,
    );
    expect(pending?.selection).toEqual(withRememberedModelOptions(pressed.selection));
  });

  it("keeps catalog defaults for scheduled-task picks even when options are remembered", () => {
    rememberModelOptions("codex", "gpt-other", [
      { id: "effort", value: "high" },
      { id: "serviceTier", value: "priority" },
    ]);
    const pressed = modelOption("gpt-other");

    const pending = pendingModelAfterPress({
      current: modelOption("gpt-next"),
      pressed,
      pressedIsApplied: false,
    });

    expect(pending?.selection).toEqual(pressed.selection);
    const preview = getProviderOptionDescriptors({
      caps: pressed.capabilities!,
      selections: pending?.selection.options,
    });
    expect(preview.map(({ id, currentValue }) => ({ id, value: currentValue }))).toEqual([
      { id: "effort", value: "medium" },
      { id: "serviceTier", value: "default" },
    ]);
  });

  // regression: #16816 sync model favorites and visibility across clients
  it("cannot select a hidden model exposed only for visibility management", () => {
    const pending = modelOption("gpt-next");
    expect(
      canCommitPendingModel(pending, [
        { providerKey: "codex", providerLabel: "Codex", models: [{ ...pending, isHidden: true }] },
      ]),
    ).toBe(false);
  });

  it("cannot save a staged model after sign-out removes it from the catalog", () => {
    const pending = modelOption("gemini-native");
    const group = { providerKey: "codex", providerLabel: "Codex", models: [pending] };

    expect(canCommitPendingModel(pending, [group])).toBe(true);
    expect(canCommitPendingModel(pending, [])).toBe(false);
    expect(
      canCommitPendingModel(pending, [
        {
          ...group,
          models: [{ ...pending, isUnavailable: true }],
        },
      ]),
    ).toBe(false);
  });

  it("groups multiple accounts of the same driver under one agent while keeping custom endpoints separate", () => {
    const codexDefault = modelOption("gpt-6-astra");
    const codexGetToken: ModelOption = {
      ...codexDefault,
      key: "codex-gettoken:gpt-6-astra",
      providerKey: "codex-gettoken",
      providerLabel: "GetToken",
      providerDriver: "codex",
      selection: {
        instanceId: ProviderInstanceId.make("codex-gettoken"),
        model: "gpt-6-astra",
      },
    };
    const claudeModel: ModelOption = {
      ...codexDefault,
      key: "claudeAgent:claude-opus",
      label: "Claude Opus",
      providerKey: "claudeAgent",
      providerLabel: "Claude",
      providerDriver: "claudeAgent",
      selection: {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-opus",
      },
    };
    const customEndpointA: ModelOption = {
      ...codexDefault,
      key: "openai-a:deepseek",
      label: "DeepSeek",
      providerKey: "openai-a",
      providerLabel: "DeepSeek API",
      providerDriver: "openaiCompatible",
      selection: {
        instanceId: ProviderInstanceId.make("openai-a"),
        model: "deepseek",
      },
    };
    const customEndpointB: ModelOption = {
      ...codexDefault,
      key: "openai-b:qwen",
      label: "Qwen",
      providerKey: "openai-b",
      providerLabel: "Qwen API",
      providerDriver: "openaiCompatible",
      selection: {
        instanceId: ProviderInstanceId.make("openai-b"),
        model: "qwen",
      },
    };

    const agents = groupProviderGroupsByAgent([
      { providerKey: "codex", providerLabel: "Codex", models: [codexDefault] },
      { providerKey: "codex-gettoken", providerLabel: "GetToken", models: [codexGetToken] },
      { providerKey: "claudeAgent", providerLabel: "Claude", models: [claudeModel] },
      { providerKey: "openai-a", providerLabel: "DeepSeek API", models: [customEndpointA] },
      { providerKey: "openai-b", providerLabel: "Qwen API", models: [customEndpointB] },
    ]);

    expect(
      agents.map((agent) => ({ key: agent.key, label: agent.label, count: agent.accounts.length })),
    ).toEqual([
      { key: "driver:codex", label: "Codex", count: 2 },
      { key: "driver:claudeAgent", label: "Claude", count: 1 },
      { key: "instance:openai-a", label: "DeepSeek API", count: 1 },
      { key: "instance:openai-b", label: "Qwen API", count: 1 },
    ]);
    expect(agents[0]?.accounts.map((account) => account.shortLabel)).toEqual(["Codex", "GetToken"]);
  });

  it("resolves active agent, account, and matching model across account switches", () => {
    const codexDefault = modelOption("gpt-6-astra");
    const codexGetToken: ModelOption = {
      ...codexDefault,
      key: "codex-gettoken:gpt-6-astra",
      providerKey: "codex-gettoken",
      providerLabel: "GetToken",
      providerDriver: "codex",
      selection: {
        instanceId: ProviderInstanceId.make("codex-gettoken"),
        model: "gpt-6-astra",
      },
    };
    const claudeModel: ModelOption = {
      ...codexDefault,
      key: "claudeAgent:claude-opus",
      label: "Claude Opus",
      providerKey: "claudeAgent",
      providerLabel: "Claude",
      providerDriver: "claudeAgent",
      selection: {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-opus",
      },
    };
    const agents = groupProviderGroupsByAgent([
      { providerKey: "codex", providerLabel: "Codex", models: [codexDefault] },
      { providerKey: "codex-gettoken", providerLabel: "GetToken", models: [codexGetToken] },
      { providerKey: "claudeAgent", providerLabel: "Claude", models: [claudeModel] },
    ]);

    expect(
      resolveActiveAgentKey({
        agentGroups: agents,
        selectedAgentKey: null,
        displayedModelSelection: codexGetToken.selection,
      }),
    ).toBe("driver:codex");

    expect(
      resolveActiveAgentKey({
        agentGroups: agents,
        selectedAgentKey: FAVORITES_AGENT_KEY,
        displayedModelSelection: codexGetToken.selection,
      }),
    ).toBe(FAVORITES_AGENT_KEY);

    const codexAgent = agents[0]!;
    expect(
      resolveActiveAccountForAgent({
        agent: codexAgent,
        displayedModelSelection: codexGetToken.selection,
      })?.providerKey,
    ).toBe("codex-gettoken");

    expect(
      resolveActiveAccountForAgent({
        agent: codexAgent,
        preferredProviderKey: "codex",
        displayedModelSelection: codexGetToken.selection,
      })?.providerKey,
    ).toBe("codex");

    expect(findMatchingModelInAccount(codexAgent.accounts[1]!, codexDefault.selection)?.key).toBe(
      "codex-gettoken:gpt-6-astra",
    );
    expect(agentSupportsAutoSwitch(codexAgent)).toBe(true);
    expect(agentSupportsAutoSwitch(agents[1]!)).toBe(false);

    const exhaustedCodexAgent = {
      ...codexAgent,
      accounts: [
        { ...codexAgent.accounts[0]!, quotaExhausted: true },
        { ...codexAgent.accounts[1]!, quotaExhausted: false },
      ],
    };
    expect(
      resolveAutoSwitchAccountForAgent({
        agent: exhaustedCodexAgent,
        currentAccount: exhaustedCodexAgent.accounts[0]!,
      })?.providerKey,
    ).toBe("codex-gettoken");
    expect(
      resolveAutoSwitchAccountForAgent({
        agent: exhaustedCodexAgent,
        currentAccount: exhaustedCodexAgent.accounts[1]!,
      })?.providerKey,
    ).toBe("codex-gettoken");
  });

  it("exposes both 5h and 7d remaining quotas, exhausted reset countdowns, and cooldown state per account", () => {
    const nowIso = "2026-12-18T12:00:00.000Z";
    const now = Date.parse(nowIso);
    const makeProvider = (
      overrides: Partial<ServerProvider> & Pick<ServerProvider, "instanceId" | "displayName">,
    ): ServerProvider => ({
      driver: ProviderDriverKind.make("antigravity"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated", label: "Google account" },
      checkedAt: nowIso,
      models: [{ slug: "gemini-3", name: "Gemini 3", isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
      ...overrides,
    });

    const providers: ReadonlyArray<ServerProvider> = [
      makeProvider({
        instanceId: ProviderInstanceId.make("antigravity_weekly_hit"),
        displayName: "Antigravity - weekly@example.com",
        auth: { status: "authenticated", email: "weekly@example.com", label: "Google account" },
        usageLimits: {
          checkedAt: nowIso,
          windows: [
            {
              id: "gemini-5h",
              kind: "session",
              label: "Gemini · 5-hour",
              usedPercent: 0,
              windowDurationMins: 300,
              resetsAt: "2026-12-18T17:00:00.000Z",
            },
            {
              id: "gemini-weekly",
              kind: "weekly",
              label: "Gemini · Weekly",
              usedPercent: 100,
              windowDurationMins: 10080,
              resetsAt: "2026-12-21T16:00:00.000Z",
            },
          ],
        },
      }),
      makeProvider({
        instanceId: ProviderInstanceId.make("antigravity_low_weekly"),
        displayName: "Antigravity - low@example.com",
        auth: { status: "authenticated", email: "low@example.com", label: "Google account" },
        usageLimits: {
          checkedAt: nowIso,
          windows: [
            {
              id: "gemini-5h",
              kind: "session",
              label: "Gemini · 5-hour",
              usedPercent: 21,
              windowDurationMins: 300,
              resetsAt: "2026-12-18T15:00:00.000Z",
            },
            {
              id: "gemini-weekly",
              kind: "weekly",
              label: "Gemini · Weekly",
              usedPercent: 97,
              windowDurationMins: 10080,
              resetsAt: "2026-12-23T12:00:00.000Z",
            },
          ],
        },
      }),
      makeProvider({
        instanceId: ProviderInstanceId.make("antigravity_cooldown"),
        displayName: "Antigravity - cooldown@example.com",
        auth: { status: "authenticated", email: "cooldown@example.com", label: "Google account" },
        rateLimitedUntil: "2026-12-18T12:25:00.000Z",
        usageLimits: {
          checkedAt: nowIso,
          windows: [
            {
              id: "gemini-5h",
              kind: "session",
              label: "Gemini · 5-hour",
              usedPercent: 10,
              windowDurationMins: 300,
            },
            {
              id: "gemini-weekly",
              kind: "weekly",
              label: "Gemini · Weekly",
              usedPercent: 30,
              windowDurationMins: 10080,
            },
          ],
        },
      }),
    ];

    const groups = providers.map((provider) => ({
      providerKey: String(provider.instanceId),
      providerLabel: provider.displayName ?? String(provider.instanceId),
      models: [
        {
          ...modelOption("gemini-3"),
          key: `${provider.instanceId}:gemini-3`,
          providerKey: String(provider.instanceId),
          providerLabel: provider.displayName ?? String(provider.instanceId),
          providerDriver: "antigravity",
          selection: { instanceId: provider.instanceId, model: "gemini-3" },
        },
      ],
    }));

    const agents = groupProviderGroupsByAgent(
      groups,
      { providers } as unknown as ServerConfig,
      now,
    );
    expect(agents).toHaveLength(1);
    const [weeklyHit, lowWeekly, cooldown] = agents[0]!.accounts;

    expect(weeklyHit?.quotaExhausted).toBe(true);
    expect(
      weeklyHit?.quota.windows.map((w) => ({
        tag: w.tag,
        remainingPercent: w.remainingPercent,
        exhausted: w.exhausted,
        low: w.low,
        compactReset: w.compactReset,
      })),
    ).toEqual([
      { tag: "5h", remainingPercent: 100, exhausted: false, low: false, compactReset: null },
      { tag: "7d", remainingPercent: 0, exhausted: true, low: true, compactReset: "↻ 3d 4h" },
    ]);

    expect(lowWeekly?.quotaExhausted).toBe(false);
    expect(
      lowWeekly?.quota.windows.map((w) => ({
        tag: w.tag,
        remainingPercent: w.remainingPercent,
        low: w.low,
      })),
    ).toEqual([
      { tag: "5h", remainingPercent: 79, low: false },
      { tag: "7d", remainingPercent: 3, low: true },
    ]);

    expect(cooldown?.quotaExhausted).toBe(true);
    expect(cooldown?.quota.rateLimited).toBe(true);
    expect(cooldown?.quota.rateLimitedCompactReset).toBe("↻ 25m");
    expect(cooldown?.quota.windows.map((w) => `${w.tag} ${w.remainingPercent}%`)).toEqual([
      "5h 90%",
      "7d 70%",
    ]);
  });
});
