import type {
  ModelSelection,
  ProjectId,
  ProviderOptionSelection,
  ServerConfig,
} from "@t3tools/contracts";

import { buildModelOptions } from "../../lib/modelOptions";
import type { ScopedMobileSettingsTarget } from "./settings-scoped-server";

export type DefaultModelSummary =
  | { readonly kind: "none"; readonly selection: null }
  | { readonly kind: "mixed"; readonly selection: null }
  | { readonly kind: "automatic"; readonly selection: null }
  | { readonly kind: "explicit"; readonly selection: ModelSelection };

function normalizeOptionSignature(
  options: ReadonlyArray<ProviderOptionSelection> | undefined,
): string {
  if (!options || options.length === 0) return "";
  return [...options]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((entry) => `${entry.id}=${String(entry.value)}`)
    .join("&");
}

export function isSameModelSelection(
  left: ModelSelection | null | undefined,
  right: ModelSelection | null | undefined,
): boolean {
  if (left == null && right == null) return true;
  if (left == null || right == null) return false;
  return (
    left.instanceId === right.instanceId &&
    left.model === right.model &&
    normalizeOptionSignature(left.options) === normalizeOptionSignature(right.options)
  );
}

export function resolveMobileDefaultModelSummary(
  targets: readonly Pick<ScopedMobileSettingsTarget, "settings">[],
): DefaultModelSummary {
  const reference = targets[0];
  if (!reference) {
    return { kind: "none", selection: null };
  }
  const firstSelection = reference.settings.defaultModelSelection ?? null;
  const allEqual = targets.every((target) =>
    isSameModelSelection(target.settings.defaultModelSelection ?? null, firstSelection),
  );
  if (!allEqual) {
    return { kind: "mixed", selection: null };
  }
  if (firstSelection === null) {
    return { kind: "automatic", selection: null };
  }
  return { kind: "explicit", selection: firstSelection };
}

export function formatDefaultModelSummaryLabel(input: {
  readonly summary: DefaultModelSummary;
  readonly config: ServerConfig | null;
  readonly projectId: ProjectId | null;
  readonly labels: {
    readonly automatic: string;
    readonly mixed: string;
  };
}): string | undefined {
  const { summary, config, projectId, labels } = input;
  if (summary.kind === "none") return undefined;
  if (summary.kind === "mixed") return labels.mixed;
  if (summary.kind === "automatic") return labels.automatic;

  const { selection } = summary;
  const options = buildModelOptions(config, selection, undefined, projectId);
  const matched = options.find(
    (option) =>
      option.selection.instanceId === selection.instanceId &&
      option.selection.model === selection.model,
  );
  if (matched) {
    return matched.shortName ?? matched.label;
  }
  return selection.model;
}
