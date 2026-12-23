import type { BotDeclarativeStyleCardOption, BotDeclarativeWorkbenchTab } from "@botvis/contracts";

export function buildInitialTabValues(tab: BotDeclarativeWorkbenchTab): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of tab.fields) {
    if (field.defaultValue !== undefined) {
      out[field.name] = field.defaultValue;
    } else if (field.type === "select" && field.options && field.options.length > 0) {
      out[field.name] = field.options[0]!.value;
    } else if (field.type === "toggle") {
      out[field.name] = false;
    } else {
      out[field.name] = "";
    }
  }
  return out;
}

export function estimateWorkbenchTabCredits(
  tab: BotDeclarativeWorkbenchTab,
  values: Record<string, unknown>,
): number {
  const modelKey = typeof values.model === "string" ? values.model : "";
  const resolutionKey = typeof values.resolution === "string" ? values.resolution : "";
  const durationNum =
    typeof values.duration === "number"
      ? values.duration
      : typeof values.duration === "string" && Number.isFinite(Number(values.duration))
        ? Number(values.duration)
        : 5;

  let base =
    (modelKey && tab.modelCreditsMap && typeof tab.modelCreditsMap[modelKey] === "number"
      ? tab.modelCreditsMap[modelKey]!
      : tab.estimatedCredits) ?? 10;

  if (
    resolutionKey &&
    tab.resolutionCreditsMap &&
    typeof tab.resolutionCreditsMap[resolutionKey] === "number"
  ) {
    base += tab.resolutionCreditsMap[resolutionKey]!;
  }

  if (tab.capabilityCode === "video.generate" && durationNum > 5) {
    base = Math.round(base * (durationNum / 5));
  }

  return Math.max(1, Math.round(base));
}

export function buildWorkbenchExecutionPrompt(
  tab: BotDeclarativeWorkbenchTab,
  values: Record<string, unknown>,
  selectedStyle: BotDeclarativeStyleCardOption | null,
): string {
  const rawPrompt = typeof values.prompt === "string" ? values.prompt.trim() : "";
  const parts: string[] = [];
  if (rawPrompt) parts.push(rawPrompt);
  if (selectedStyle?.promptFragment) {
    parts.push(`风格要求：${selectedStyle.promptFragment}`);
  }
  if (parts.length === 0) {
    parts.push(`${tab.label}：${JSON.stringify(values)}`);
  }
  return parts.join("；");
}
