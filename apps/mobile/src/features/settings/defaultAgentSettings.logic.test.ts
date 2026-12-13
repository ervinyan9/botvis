import {
  DEFAULT_SERVER_SETTINGS,
  ProviderInstanceId,
  type ModelSelection,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  formatDefaultModelSummaryLabel,
  isSameModelSelection,
  resolveMobileDefaultModelSummary,
} from "./defaultAgentSettings.logic";

const codexSelection: ModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
  options: [{ id: "reasoningEffort", value: "high" }],
};

const claudeSelection: ModelSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-sonnet-4-6",
};

describe("defaultAgentSettings.logic", () => {
  it("compares model selections including normalized option ordering", () => {
    expect(isSameModelSelection(null, null)).toBe(true);
    expect(isSameModelSelection(codexSelection, null)).toBe(false);
    expect(
      isSameModelSelection(
        {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5.4",
          options: [
            { id: "fastMode", value: true },
            { id: "reasoningEffort", value: "high" },
          ],
        },
        {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5.4",
          options: [
            { id: "reasoningEffort", value: "high" },
            { id: "fastMode", value: true },
          ],
        },
      ),
    ).toBe(true);
  });

  it("summarizes empty, automatic, uniform explicit, and mixed target defaults", () => {
    expect(resolveMobileDefaultModelSummary([])).toEqual({ kind: "none", selection: null });

    expect(
      resolveMobileDefaultModelSummary([
        { settings: { ...DEFAULT_SERVER_SETTINGS, defaultModelSelection: null } },
      ]),
    ).toEqual({ kind: "automatic", selection: null });

    expect(
      resolveMobileDefaultModelSummary([
        { settings: { ...DEFAULT_SERVER_SETTINGS, defaultModelSelection: codexSelection } },
        { settings: { ...DEFAULT_SERVER_SETTINGS, defaultModelSelection: codexSelection } },
      ]),
    ).toEqual({ kind: "explicit", selection: codexSelection });

    expect(
      resolveMobileDefaultModelSummary([
        { settings: { ...DEFAULT_SERVER_SETTINGS, defaultModelSelection: codexSelection } },
        { settings: { ...DEFAULT_SERVER_SETTINGS, defaultModelSelection: claudeSelection } },
      ]),
    ).toEqual({ kind: "mixed", selection: null });
  });

  it("formats summary labels cleanly across states", () => {
    const labels = { automatic: "Automatic", mixed: "Mixed" };
    expect(
      formatDefaultModelSummaryLabel({
        summary: { kind: "none", selection: null },
        config: null,
        projectId: null,
        labels,
      }),
    ).toBeUndefined();
    expect(
      formatDefaultModelSummaryLabel({
        summary: { kind: "automatic", selection: null },
        config: null,
        projectId: null,
        labels,
      }),
    ).toBe("Automatic");
    expect(
      formatDefaultModelSummaryLabel({
        summary: { kind: "mixed", selection: null },
        config: null,
        projectId: null,
        labels,
      }),
    ).toBe("Mixed");
    expect(
      formatDefaultModelSummaryLabel({
        summary: { kind: "explicit", selection: claudeSelection },
        config: null,
        projectId: null,
        labels,
      }),
    ).toBe("claude-sonnet-4-6");
  });
});
