import type { ModelSelection } from "@t3tools/contracts";

import { createBotGroup, moveBotToGroup } from "./botsList.logic";
import type { CreateBotInput } from "./api";
import type { BotMobileColor, BotMobileShape } from "./BotvisMobileBotAvatar";
import type { BotProjectScope, BotSidebarGroup, BotSidebarLayout } from "./types";

export type CreateBotScopeMode = "all" | "explicit";

export type CreateBotGroupSelection =
  | { readonly kind: "none" }
  | { readonly kind: "existing"; readonly groupId: string }
  | {
      readonly kind: "new";
      readonly name: string;
      readonly parentId: string | null;
    };

export interface FlattenedBotGroupOption {
  readonly id: string;
  readonly name: string;
  readonly depth: 1 | 2;
  readonly parentId: string | null;
  readonly parentName: string | null;
}

export function normalizeBotvisProviderDriver(
  driver: string | null | undefined,
): string | undefined {
  const trimmed = driver?.trim();
  if (!trimmed) return undefined;
  return trimmed === "claudeAgent" ? "claude" : trimmed;
}

export function flattenBotGroupOptions(
  groups: ReadonlyArray<BotSidebarGroup>,
): FlattenedBotGroupOption[] {
  const groupById = new Map(groups.map((group) => [group.id, group] as const));
  const level1 = groups.filter((group) => !group.parentId || !groupById.has(group.parentId));
  const childrenByParent = new Map<string, BotSidebarGroup[]>();

  for (const group of groups) {
    if (!group.parentId || !groupById.has(group.parentId)) continue;
    const parent = groupById.get(group.parentId);
    // Only 2 levels are supported.
    if (parent?.parentId && groupById.has(parent.parentId)) continue;
    const bucket = childrenByParent.get(group.parentId);
    if (bucket) bucket.push(group);
    else childrenByParent.set(group.parentId, [group]);
  }

  const flattened: FlattenedBotGroupOption[] = [];
  for (const parent of level1) {
    flattened.push({
      id: parent.id,
      name: parent.name,
      depth: 1,
      parentId: null,
      parentName: null,
    });
    for (const child of childrenByParent.get(parent.id) ?? []) {
      flattened.push({
        id: child.id,
        name: child.name,
        depth: 2,
        parentId: parent.id,
        parentName: parent.name,
      });
    }
  }
  return flattened;
}

export function applyCreatedBotGroupSelection(
  layout: BotSidebarLayout,
  botId: string,
  selection: CreateBotGroupSelection,
  createGroupId: () => string,
): BotSidebarLayout | null {
  if (selection.kind === "none") {
    return null;
  }
  if (selection.kind === "existing") {
    const exists = layout.groups.some((group) => group.id === selection.groupId);
    if (!exists) return null;
    return moveBotToGroup(layout, botId, selection.groupId);
  }
  const trimmedName = selection.name.trim();
  if (!trimmedName) {
    return null;
  }
  const newGroupId = createGroupId();
  const withGroup = createBotGroup(layout, {
    id: newGroupId,
    name: trimmedName,
    parentId: selection.parentId,
  });
  return moveBotToGroup(withGroup, botId, newGroupId);
}

export function buildCreateBotInput(input: {
  readonly name: string;
  readonly shape: BotMobileShape;
  readonly color: BotMobileColor;
  readonly roleLabel?: string | undefined;
  readonly description?: string | undefined;
  readonly instructions?: string | undefined;
  readonly scopeMode: CreateBotScopeMode;
  readonly selectedProjectIds: ReadonlyArray<string>;
  readonly modelSelection?: ModelSelection | null | undefined;
  readonly providerDriver?: string | null | undefined;
  readonly locale: "zh" | "en";
}): CreateBotInput {
  const projectScope: BotProjectScope =
    input.scopeMode === "explicit"
      ? { mode: "explicit", projectIds: [...input.selectedProjectIds] }
      : { mode: "all" };
  const defaultProvider = normalizeBotvisProviderDriver(input.providerDriver);
  const defaultInstanceId = input.modelSelection?.instanceId
    ? String(input.modelSelection.instanceId).trim() || undefined
    : undefined;
  const defaultModel = input.modelSelection?.model.trim() || undefined;
  const defaultModelOptions =
    input.modelSelection?.options && input.modelSelection.options.length > 0
      ? input.modelSelection.options.map((opt) => ({ id: opt.id, value: opt.value }))
      : undefined;

  return {
    name: input.name.trim(),
    avatar: `${input.shape}:${input.color}`,
    customRoleLabel: input.roleLabel?.trim() || undefined,
    description: input.description?.trim() || undefined,
    instructions: input.instructions?.trim() || undefined,
    projectScope,
    ...(defaultInstanceId ? { defaultInstanceId } : {}),
    ...(defaultProvider ? { defaultProvider } : {}),
    ...(defaultModel ? { defaultModel } : {}),
    ...(defaultModelOptions ? { defaultModelOptions } : {}),
    autoOnboard: true,
    locale: input.locale,
  };
}
