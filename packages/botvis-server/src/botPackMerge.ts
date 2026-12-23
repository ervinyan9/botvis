// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import type {
  BotPackMergeConflict,
  BotPackMergeResolutionChoice,
  BotStarterPrompt,
} from "@botvis/contracts";

export function sha256Text(text: string): string {
  return NodeCrypto.createHash("sha256").update(text, "utf8").digest("hex");
}

export interface MarkdownSection {
  readonly key: string;
  readonly heading: string;
  readonly body: string;
}

function normalizeSectionKey(heading: string, index: number): string {
  const cleaned = heading
    .replace(/^#+\s*/u, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/gu, " ");
  return cleaned || `__intro_${index}`;
}

/**
 * Splits Markdown text into stable heading-anchored sections (or paragraph chunks when no headings exist)
 * so 3-way semantic merging operates at logical section granularity instead of blind full-file overwrite.
 */
export function splitMarkdownSections(text: string): MarkdownSection[] {
  const normalized = text.replace(/\r\n/gu, "\n").trim();
  if (!normalized) return [];

  const lines = normalized.split("\n");
  const hasHeadings = lines.some((line) => /^#{1,6}\s+\S/u.test(line));

  if (!hasHeadings) {
    const paragraphs = normalized
      .split(/\n{2,}/u)
      .map((p) => p.trim())
      .filter(Boolean);
    return paragraphs.map((p, idx) => ({
      key: `paragraph:${idx}`,
      heading: paragraphs.length === 1 ? "Main Instructions" : `Paragraph ${idx + 1}`,
      body: p,
    }));
  }

  const sections: MarkdownSection[] = [];
  let currentHeading = "";
  let currentLines: string[] = [];
  let introCount = 0;

  const flush = () => {
    const body = currentLines.join("\n").trim();
    if (!currentHeading && !body) return;
    const key = currentHeading
      ? normalizeSectionKey(currentHeading, sections.length)
      : `__intro_${introCount++}`;
    sections.push({
      key,
      heading: currentHeading || "Overview",
      body,
    });
  };

  for (const line of lines) {
    if (/^#{1,6}\s+\S/u.test(line)) {
      flush();
      currentHeading = line.trim();
      currentLines = [];
    } else {
      currentLines.push(line);
    }
  }
  flush();
  return sections;
}

export function renderMarkdownSections(sections: ReadonlyArray<MarkdownSection>): string {
  const blocks: string[] = [];
  for (const sec of sections) {
    const isSyntheticHeading = sec.key.startsWith("paragraph:") || sec.key.startsWith("__intro_");
    if (isSyntheticHeading) {
      if (sec.body.trim()) blocks.push(sec.body.trim());
    } else {
      const part = [sec.heading.trim(), sec.body.trim()].filter(Boolean).join("\n");
      if (part) blocks.push(part);
    }
  }
  return blocks.join("\n\n").trim();
}

export type SemanticSectionLlmMerger = (input: {
  readonly heading: string;
  readonly baseText: string;
  readonly localText: string;
  readonly upstreamText: string;
}) => Promise<{
  readonly mergedText: string;
  readonly conflict: boolean;
  readonly reason?: string;
}>;

export interface ThreeWayMergeMarkdownInput {
  readonly memberLogicalKey: string;
  readonly botId: string;
  readonly botName: string;
  readonly field: BotPackMergeConflict["field"];
  readonly itemKey: string;
  readonly baseText: string;
  readonly localText: string;
  readonly upstreamText: string;
  readonly llmMerger?: SemanticSectionLlmMerger | undefined;
}

export interface ThreeWayMergeMarkdownResult {
  readonly mergedText: string;
  readonly autoMergedSectionsCount: number;
  readonly conflicts: ReadonlyArray<BotPackMergeConflict>;
  readonly engine: "llm_semantic" | "deterministic_section_3way";
}

function makeConflictId(
  memberLogicalKey: string,
  field: string,
  itemKey: string,
  sectionKey: string,
): string {
  const hash = sha256Text(`${memberLogicalKey}:${field}:${itemKey}:${sectionKey}`).slice(0, 12);
  return `conflict_${hash}`;
}

function buildSuggestedCombinedSection(localText: string, upstreamText: string): string {
  if (!localText.trim()) return upstreamText.trim();
  if (!upstreamText.trim()) return localText.trim();
  if (localText.trim() === upstreamText.trim()) return localText.trim();
  return `${upstreamText.trim()}\n\n<!-- Local additions preserved -->\n${localText.trim()}`;
}

/**
 * Performs 3-way semantic merge (base vs local vs upstream) at Markdown heading/paragraph granularity.
 * - Non-overlapping changes auto-merge silently.
 * - When both local and upstream modify the same section differently, tries optional LLM semantic fusion,
 *   and if conflicting (or LLM unavailable), emits a structured BotPackMergeConflict for user decision.
 */
export async function threeWayMergeMarkdown(
  input: ThreeWayMergeMarkdownInput,
): Promise<ThreeWayMergeMarkdownResult> {
  const baseNorm = input.baseText.replace(/\r\n/gu, "\n").trim();
  const localNorm = input.localText.replace(/\r\n/gu, "\n").trim();
  const upstreamNorm = input.upstreamText.replace(/\r\n/gu, "\n").trim();

  // Fast paths when one side is unchanged or both converged
  if (localNorm === baseNorm) {
    return {
      mergedText: upstreamNorm,
      autoMergedSectionsCount: upstreamNorm === baseNorm ? 0 : 1,
      conflicts: [],
      engine: "deterministic_section_3way",
    };
  }
  if (upstreamNorm === baseNorm) {
    return {
      mergedText: localNorm,
      autoMergedSectionsCount: 0,
      conflicts: [],
      engine: "deterministic_section_3way",
    };
  }
  if (localNorm === upstreamNorm) {
    return {
      mergedText: localNorm,
      autoMergedSectionsCount: 0,
      conflicts: [],
      engine: "deterministic_section_3way",
    };
  }

  const baseSections = splitMarkdownSections(baseNorm);
  const localSections = splitMarkdownSections(localNorm);
  const upstreamSections = splitMarkdownSections(upstreamNorm);

  const baseByKey = new Map(baseSections.map((s) => [s.key, s]));
  const localByKey = new Map(localSections.map((s) => [s.key, s]));
  const upstreamByKey = new Map(upstreamSections.map((s) => [s.key, s]));

  // Ordered union of keys: upstream order first, then any local-only sections preserved in relative order.
  const orderedKeys: string[] = [];
  const seen = new Set<string>();
  for (const s of upstreamSections) {
    if (!seen.has(s.key)) {
      seen.add(s.key);
      orderedKeys.push(s.key);
    }
  }
  for (const s of localSections) {
    if (!seen.has(s.key)) {
      seen.add(s.key);
      orderedKeys.push(s.key);
    }
  }
  for (const s of baseSections) {
    if (!seen.has(s.key)) {
      seen.add(s.key);
      orderedKeys.push(s.key);
    }
  }

  const mergedSections: MarkdownSection[] = [];
  const conflicts: BotPackMergeConflict[] = [];
  let autoMergedSectionsCount = 0;
  let usedLlm = false;

  for (const key of orderedKeys) {
    const baseSec = baseByKey.get(key);
    const localSec = localByKey.get(key);
    const upSec = upstreamByKey.get(key);

    const bBody = baseSec?.body.trim() ?? "";
    const lBody = localSec?.body.trim() ?? "";
    const uBody = upSec?.body.trim() ?? "";
    const heading = upSec?.heading ?? localSec?.heading ?? baseSec?.heading ?? key;

    // 1. Both deleted or empty
    if (!lBody && !uBody) continue;

    // 2. Local matches base -> take upstream (could be edit, add, or delete)
    if (lBody === bBody) {
      if (uBody) {
        mergedSections.push({ key, heading, body: uBody });
        if (uBody !== bBody) autoMergedSectionsCount += 1;
      } else if (bBody) {
        // Upstream deleted untouched section
        autoMergedSectionsCount += 1;
      }
      continue;
    }

    // 3. Upstream matches base -> keep local edit/addition
    if (uBody === bBody) {
      if (lBody) {
        mergedSections.push({ key, heading, body: lBody });
        autoMergedSectionsCount += 1;
      }
      continue;
    }

    // 4. Both converged to the exact same text
    if (lBody === uBody) {
      mergedSections.push({ key, heading, body: lBody });
      autoMergedSectionsCount += 1;
      continue;
    }

    // 5. Pure local addition while upstream never had this section -> preserve local!
    if (!baseSec && localSec && !upSec) {
      mergedSections.push({ key, heading, body: lBody });
      autoMergedSectionsCount += 1;
      continue;
    }

    // 6. Pure upstream addition while local never had this section -> accept upstream!
    if (!baseSec && upSec && !localSec) {
      mergedSections.push({ key, heading, body: uBody });
      autoMergedSectionsCount += 1;
      continue;
    }

    // 7. True 3-way conflict: both local and upstream diverged from base on the same section.
    let suggested = buildSuggestedCombinedSection(lBody, uBody);
    let resolvedByLlm = false;
    let reason = "本地与上游同时修改了该章节，需要你确认保留策略。";

    if (input.llmMerger) {
      try {
        const llmRes = await input.llmMerger({
          heading,
          baseText: bBody,
          localText: lBody,
          upstreamText: uBody,
        });
        usedLlm = true;
        if (llmRes.mergedText.trim()) {
          suggested = llmRes.mergedText.trim();
        }
        if (!llmRes.conflict && llmRes.mergedText.trim()) {
          mergedSections.push({ key, heading, body: llmRes.mergedText.trim() });
          autoMergedSectionsCount += 1;
          resolvedByLlm = true;
        } else if (llmRes.reason) {
          reason = llmRes.reason;
        }
      } catch {
        // Gracefully degrade to deterministic 3-way conflict card.
      }
    }

    if (!resolvedByLlm) {
      // Keep local in preview by default until user resolves, and emit structured conflict card.
      const conflictId = makeConflictId(input.memberLogicalKey, input.field, input.itemKey, key);
      mergedSections.push({
        key,
        heading,
        body: `<!-- BOTVIS_CONFLICT:${conflictId} -->\n${lBody || uBody}`,
      });
      conflicts.push({
        id: conflictId,
        memberLogicalKey: input.memberLogicalKey,
        botId: input.botId,
        botName: input.botName,
        field: input.field,
        itemKey: input.itemKey,
        sectionHeading: heading,
        baseText: bBody,
        localText: lBody,
        upstreamText: uBody,
        suggestedMergeText: suggested,
        reason,
      });
    }
  }

  return {
    mergedText: renderMarkdownSections(mergedSections),
    autoMergedSectionsCount,
    conflicts,
    engine: usedLlm ? "llm_semantic" : "deterministic_section_3way",
  };
}

/**
 * Applies user decisions to any embedded conflict placeholders in a merged Markdown document.
 */
export function applyMarkdownConflictResolutions(
  mergedPreview: string,
  conflicts: ReadonlyArray<BotPackMergeConflict>,
  resolutions: ReadonlyArray<BotPackMergeResolutionChoice>,
): string {
  if (!mergedPreview.includes("<!-- BOTVIS_CONFLICT:")) return mergedPreview;
  const byId = new Map(resolutions.map((r) => [r.conflictId, r]));
  const sections = splitMarkdownSections(mergedPreview);
  if (sections.length === 0) return mergedPreview;

  const updatedSections: MarkdownSection[] = [];
  for (const sec of sections) {
    const markerMatch = sec.body.match(/^<!-- BOTVIS_CONFLICT:([a-zA-Z0-9_-]+) -->\n?/u);
    if (!markerMatch?.[1]) {
      updatedSections.push(sec);
      continue;
    }
    const conflictId = markerMatch[1];
    const conflict = conflicts.find((c) => c.id === conflictId);
    const choice = byId.get(conflictId);
    if (!conflict) {
      updatedSections.push({
        ...sec,
        body: sec.body.replace(/^<!-- BOTVIS_CONFLICT:[a-zA-Z0-9_-]+ -->\n?/u, "").trim(),
      });
      continue;
    }
    let nextBody = conflict.localText;
    const resolution = choice?.resolution ?? "keep_local";
    if (resolution === "use_upstream") {
      nextBody = conflict.upstreamText;
    } else if (resolution === "merge_both") {
      nextBody = conflict.suggestedMergeText;
    } else if (resolution === "custom" && typeof choice?.customText === "string") {
      nextBody = choice.customText.trim();
    }
    if (nextBody.trim()) {
      updatedSections.push({ ...sec, body: nextBody.trim() });
    }
  }
  return renderMarkdownSections(updatedSections);
}

/**
 * 3-way merges starter prompts keyed by label.
 */
export function threeWayMergeStarterPrompts(input: {
  readonly memberLogicalKey: string;
  readonly botId: string;
  readonly botName: string;
  readonly base: ReadonlyArray<BotStarterPrompt>;
  readonly local: ReadonlyArray<BotStarterPrompt>;
  readonly upstream: ReadonlyArray<BotStarterPrompt>;
}): {
  readonly merged: BotStarterPrompt[];
  readonly autoMergedCount: number;
  readonly conflicts: BotPackMergeConflict[];
} {
  const baseMap = new Map(input.base.map((p) => [p.label.trim(), p.prompt.trim()]));
  const localMap = new Map(input.local.map((p) => [p.label.trim(), p.prompt.trim()]));
  const upMap = new Map(input.upstream.map((p) => [p.label.trim(), p.prompt.trim()]));

  const labels: string[] = [];
  const seen = new Set<string>();
  for (const list of [input.upstream, input.local, input.base]) {
    for (const item of list) {
      const lbl = item.label.trim();
      if (lbl && !seen.has(lbl)) {
        seen.add(lbl);
        labels.push(lbl);
      }
    }
  }

  const merged: BotStarterPrompt[] = [];
  const conflicts: BotPackMergeConflict[] = [];
  let autoMergedCount = 0;

  for (const label of labels) {
    const b = baseMap.get(label) ?? "";
    const l = localMap.get(label) ?? "";
    const u = upMap.get(label) ?? "";
    if (!l && !u) continue;
    if (l === b) {
      if (u) {
        merged.push({ label, prompt: u });
        if (u !== b) autoMergedCount += 1;
      }
      continue;
    }
    if (u === b) {
      if (l) {
        merged.push({ label, prompt: l });
        autoMergedCount += 1;
      }
      continue;
    }
    if (l === u) {
      merged.push({ label, prompt: l });
      continue;
    }
    if (!b && l && !u) {
      merged.push({ label, prompt: l });
      autoMergedCount += 1;
      continue;
    }
    if (!b && u && !l) {
      merged.push({ label, prompt: u });
      autoMergedCount += 1;
      continue;
    }

    // Conflict on starter prompt with same label
    const conflictId = makeConflictId(input.memberLogicalKey, "starter_prompts", label, label);
    merged.push({ label, prompt: l || u });
    conflicts.push({
      id: conflictId,
      memberLogicalKey: input.memberLogicalKey,
      botId: input.botId,
      botName: input.botName,
      field: "starter_prompts",
      itemKey: label,
      sectionHeading: `Starter Prompt: ${label}`,
      baseText: b,
      localText: l,
      upstreamText: u,
      suggestedMergeText: `${u}\n\n${l}`.trim(),
      reason: `快捷开场白「${label}」在本地与上游均被修改。`,
    });
  }

  return { merged: merged.slice(0, 8), autoMergedCount, conflicts };
}

export function applyStarterPromptConflictResolutions(
  merged: ReadonlyArray<BotStarterPrompt>,
  conflicts: ReadonlyArray<BotPackMergeConflict>,
  resolutions: ReadonlyArray<BotPackMergeResolutionChoice>,
): BotStarterPrompt[] {
  const byId = new Map(resolutions.map((r) => [r.conflictId, r]));
  const promptConflicts = conflicts.filter((c) => c.field === "starter_prompts");
  if (promptConflicts.length === 0) return [...merged];

  return merged
    .map((item) => {
      const conflict = promptConflicts.find((c) => c.itemKey === item.label);
      if (!conflict) return item;
      const choice = byId.get(conflict.id);
      const resolution = choice?.resolution ?? "keep_local";
      if (resolution === "use_upstream") {
        return { label: item.label, prompt: conflict.upstreamText };
      }
      if (resolution === "merge_both") {
        return { label: item.label, prompt: conflict.suggestedMergeText };
      }
      if (resolution === "custom" && choice?.customText?.trim()) {
        return { label: item.label, prompt: choice.customText.trim() };
      }
      return { label: item.label, prompt: conflict.localText };
    })
    .filter((item) => item.prompt.trim().length > 0);
}
