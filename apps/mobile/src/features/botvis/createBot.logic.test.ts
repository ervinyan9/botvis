import { describe, expect, it } from "vite-plus/test";
import type { ProviderInstanceId } from "@t3tools/contracts";

import { EMPTY_BOT_SIDEBAR_LAYOUT } from "./botsList.logic";
import {
  applyCreatedBotGroupSelection,
  buildCreateBotInput,
  flattenBotGroupOptions,
  normalizeBotvisProviderDriver,
} from "./createBot.logic";

describe("createBot.logic", () => {
  it("maps claudeAgent driver to claude and preserves other drivers", () => {
    expect(normalizeBotvisProviderDriver("claudeAgent")).toBe("claude");
    expect(normalizeBotvisProviderDriver("codex")).toBe("codex");
    expect(normalizeBotvisProviderDriver("  ")).toBeUndefined();
  });

  it("builds a quick-create payload with avatar, model selection, and onboarding defaults", () => {
    const payload = buildCreateBotInput({
      name: "  SEO Strategist  ",
      shape: "star",
      color: "blue",
      roleLabel: "  Growth ",
      description: "",
      instructions: "Focus on search traffic",
      scopeMode: "explicit",
      selectedProjectIds: ["proj-1", "proj-2"],
      modelSelection: {
        instanceId: "inst-claude-1" as ProviderInstanceId,
        model: "claude-sonnet-4-6",
        options: [{ id: "effort", value: "high" }],
      },
      providerDriver: "claudeAgent",
      locale: "zh",
    });

    expect(payload).toEqual({
      name: "SEO Strategist",
      avatar: "star:blue",
      customRoleLabel: "Growth",
      description: undefined,
      instructions: "Focus on search traffic",
      projectScope: { mode: "explicit", projectIds: ["proj-1", "proj-2"] },
      defaultInstanceId: "inst-claude-1",
      defaultProvider: "claude",
      defaultModel: "claude-sonnet-4-6",
      defaultModelOptions: [{ id: "effort", value: "high" }],
      autoOnboard: true,
      locale: "zh",
    });
  });

  it("omits model override fields when following the system default agent", () => {
    const payload = buildCreateBotInput({
      name: "Release Helper",
      shape: "cloud",
      color: "red",
      scopeMode: "all",
      selectedProjectIds: [],
      modelSelection: null,
      providerDriver: null,
      locale: "en",
    });

    expect(payload).toEqual({
      name: "Release Helper",
      avatar: "cloud:red",
      customRoleLabel: undefined,
      description: undefined,
      instructions: undefined,
      projectScope: { mode: "all" },
      autoOnboard: true,
      locale: "en",
    });
  });

  it("flattens 1-level and 2-level groups in hierarchy order", () => {
    const options = flattenBotGroupOptions([
      { id: "g1", name: "Engineering", parentId: null, collapsed: false },
      { id: "g2", name: "Growth", parentId: null, collapsed: false },
      { id: "g1-a", name: "Mobile", parentId: "g1", collapsed: false },
      { id: "g1-b", name: "Backend", parentId: "g1", collapsed: false },
    ]);

    expect(options).toEqual([
      { id: "g1", name: "Engineering", depth: 1, parentId: null, parentName: null },
      { id: "g1-a", name: "Mobile", depth: 2, parentId: "g1", parentName: "Engineering" },
      { id: "g1-b", name: "Backend", depth: 2, parentId: "g1", parentName: "Engineering" },
      { id: "g2", name: "Growth", depth: 1, parentId: null, parentName: null },
    ]);
  });

  it("assigns a newly created bot to an existing group or creates a new group", () => {
    const baseLayout = {
      ...EMPTY_BOT_SIDEBAR_LAYOUT,
      groups: [{ id: "g1", name: "Ops", parentId: null, collapsed: false }],
    };

    const assignedExisting = applyCreatedBotGroupSelection(
      baseLayout,
      "bot-new",
      { kind: "existing", groupId: "g1" },
      () => "grp-unused",
    );
    expect(assignedExisting?.botGroupById["bot-new"]).toBe("g1");

    const assignedNew = applyCreatedBotGroupSelection(
      baseLayout,
      "bot-new-2",
      { kind: "new", name: "Content", parentId: "g1" },
      () => "grp-content",
    );
    expect(assignedNew?.groups.map((g) => `${g.id}:${g.parentId ?? "root"}`)).toEqual([
      "g1:root",
      "grp-content:g1",
    ]);
    expect(assignedNew?.botGroupById["bot-new-2"]).toBe("grp-content");

    expect(
      applyCreatedBotGroupSelection(baseLayout, "bot-x", { kind: "none" }, () => "grp-x"),
    ).toBeNull();
  });
});
