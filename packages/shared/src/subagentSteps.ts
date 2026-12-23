import type {
  OrchestrationV2ProviderTurn,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2Subagent,
  OrchestrationV2SubagentStep,
  OrchestrationV2SubagentStepKind,
  OrchestrationV2SubagentStepStatus,
  OrchestrationV2TurnItem,
  OrchestrationV2TurnItemStatus,
} from "@t3tools/contracts";
import { fileBasename } from "./path.ts";

export const MAX_SUBAGENT_RECENT_STEPS = 6;

const MAX_STEP_LABEL_LENGTH = 120;

const TERMINAL_STATUSES = new Set<OrchestrationV2TurnItemStatus>([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);

function isActiveStatus(status: OrchestrationV2TurnItemStatus): boolean {
  return status === "pending" || status === "running" || status === "waiting";
}

function normalizeStepLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\s+/gu, " ").trim();
  if (cleaned.length === 0) return null;
  if (cleaned.length <= MAX_STEP_LABEL_LENGTH) return cleaned;
  let end = MAX_STEP_LABEL_LENGTH - 1;
  const prev = cleaned.charCodeAt(end - 1);
  const next = cleaned.charCodeAt(end);
  if (prev >= 0xd800 && prev <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
    end -= 1;
  }
  return `${cleaned.slice(0, end).trimEnd()}…`;
}

export function classifySubagentStepKind(text: string): OrchestrationV2SubagentStepKind {
  const lower = text.toLowerCase();
  if (/\b(rate[- ]?limit\w*|retr\w+|backoff|429)\b/u.test(lower) || /限流|重试/u.test(text)) {
    return "retry";
  }
  if (
    /\b(approv\w*|permission\w*|confirm\w*|waiting for user)\b/u.test(lower) ||
    /审批|授权|等待确认/u.test(text)
  ) {
    return "approval";
  }
  if (/\b(web|http|https|fetch\w*|brows\w*|url|curl)\b/u.test(lower) || /网页|抓取/u.test(text)) {
    return "web";
  }
  if (
    /\b(search\w*|grep|glob|find\w*|rg|quer\w+|lookup|scan\w*)\b/u.test(lower) ||
    /搜索|查找|检索/u.test(text)
  ) {
    return "search";
  }
  if (
    /\b(read\w*|inspect\w*|view\w*|open\w*|cat|head|tail|review\w*)\b/u.test(lower) ||
    /读取|查看|阅读/u.test(text)
  ) {
    return "read";
  }
  if (
    /\b(edit\w*|writ\w*|patch\w*|appl\w+|updat\w*|creat\w*|delet\w*|modif\w*|format\w*|refactor\w*)\b/u.test(
      lower,
    ) ||
    /修改|编辑|写入|创建/u.test(text)
  ) {
    return "edit";
  }
  if (
    /\b(run\w*|exec\w*|bash|shell|cmd|command\w*|test\w*|build\w*|lint\w*|typecheck|git|npm|pnpm|bun|vp)\b/u.test(
      lower,
    ) ||
    /执行|运行|测试|构建/u.test(text)
  ) {
    return "command";
  }
  if (
    /\b(plan\w*|think\w*|analy\w+|compar\w*|estimat\w*)\b/u.test(lower) ||
    /思考|规划|分析/u.test(text)
  ) {
    return "thinking";
  }
  return "tool";
}

function settlePreviousSteps(
  steps: ReadonlyArray<OrchestrationV2SubagentStep>,
  terminalStatus?: OrchestrationV2TurnItemStatus,
): Array<OrchestrationV2SubagentStep> {
  return steps.map((step) => {
    if (step.status !== "running" && step.status !== "retrying") return step;
    if (terminalStatus === "failed") {
      return { ...step, status: "failed" };
    }
    return { ...step, status: "completed" };
  });
}

/**
 * Accumulates compact `recentSteps` and telemetry across sequential `subagent.updated` frames,
 * primarily for provider-native subagents that report single-line `progress` strings.
 */
export function mergeSubagentProgressStep(
  previous: OrchestrationV2Subagent | undefined,
  next: OrchestrationV2Subagent,
): OrchestrationV2Subagent {
  const existingSteps = previous?.recentSteps ?? [];
  const nextExplicitSteps = next.recentSteps;

  let mergedSteps: ReadonlyArray<OrchestrationV2SubagentStep> | undefined =
    nextExplicitSteps ?? (existingSteps.length > 0 ? existingSteps : undefined);
  let toolCallCount = next.toolCallCount ?? previous?.toolCallCount;
  const totalTokens = next.totalTokens ?? next.workflow?.totalTokens ?? previous?.totalTokens;

  if (nextExplicitSteps === undefined) {
    const label = normalizeStepLabel(next.progress);
    const isTerminal = TERMINAL_STATUSES.has(next.status);
    if (label !== null && (!isTerminal || existingSteps.length === 0)) {
      const last = existingSteps.at(-1);
      const kind = classifySubagentStepKind(label);
      const stepStatus: OrchestrationV2SubagentStepStatus = isTerminal
        ? next.status === "failed"
          ? "failed"
          : "completed"
        : kind === "retry"
          ? "retrying"
          : isActiveStatus(next.status)
            ? "running"
            : "completed";
      if (last?.label === label) {
        const updated = [...existingSteps];
        updated[updated.length - 1] = { ...last, status: stepStatus };
        mergedSteps = updated;
      } else {
        const settled = settlePreviousSteps(existingSteps);
        const stepId = `progress:${settled.length + 1}:${label.slice(0, 24)}`;
        const appended = [...settled, { id: stepId, kind, label, status: stepStatus }].slice(
          -MAX_SUBAGENT_RECENT_STEPS,
        );
        mergedSteps = appended;
        if (kind !== "retry" && kind !== "thinking" && next.toolCallCount === undefined) {
          toolCallCount = (toolCallCount ?? 0) + 1;
        }
      }
    } else if (isTerminal && existingSteps.length > 0) {
      mergedSteps = settlePreviousSteps(existingSteps, next.status);
    }
  }

  const effectiveToolCalls =
    next.workflow?.toolCalls !== undefined
      ? Math.max(toolCallCount ?? 0, next.workflow.toolCalls)
      : toolCallCount;

  if (
    mergedSteps === next.recentSteps &&
    effectiveToolCalls === next.toolCallCount &&
    totalTokens === next.totalTokens
  ) {
    return next;
  }

  return {
    ...next,
    ...(mergedSteps !== undefined && mergedSteps.length > 0 ? { recentSteps: mergedSteps } : {}),
    ...(effectiveToolCalls !== undefined && effectiveToolCalls > 0
      ? { toolCallCount: Math.floor(effectiveToolCalls) }
      : {}),
    ...(totalTokens !== undefined && totalTokens > 0
      ? { totalTokens: Math.floor(totalTokens) }
      : {}),
  };
}

type MinimalTurnItem = {
  readonly id: string;
  readonly type: OrchestrationV2TurnItem["type"];
  readonly status: OrchestrationV2TurnItemStatus;
  readonly title?: unknown;
  readonly fileName?: unknown;
  readonly input?: unknown;
  readonly pattern?: unknown;
  readonly patterns?: unknown;
  readonly toolName?: unknown;
  readonly prompt?: unknown;
  readonly reason?: unknown;
  readonly failure?: unknown;
  readonly retry?: unknown;
};

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asFirstString(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  return typeof value[0] === "string" ? value[0] : undefined;
}

function asFailureMessage(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const message = (value as { readonly message?: unknown }).message;
  return typeof message === "string" ? message : undefined;
}

type MinimalProviderTurn = Pick<OrchestrationV2ProviderTurn, "tokenUsage" | "turnTokenUsage">;

type MinimalRuntimeRequest = Pick<OrchestrationV2RuntimeRequest, "id" | "status" | "kind">;

export interface ExtractedSubagentActivity {
  readonly steps: ReadonlyArray<OrchestrationV2SubagentStep>;
  readonly toolCallCount: number;
  readonly totalTokens: number;
  readonly hasPendingApproval: boolean;
}

function stepStatusFromTurnItem(
  itemStatus: OrchestrationV2TurnItemStatus,
  subagentTerminal: boolean,
): OrchestrationV2SubagentStepStatus {
  if (itemStatus === "failed") return "failed";
  if (!subagentTerminal && isActiveStatus(itemStatus)) return "running";
  return "completed";
}

function summarizeCommandInput(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const firstLine = input.trim().split(/\r?\n/u)[0]?.trim() ?? "";
  return normalizeStepLabel(firstLine);
}

function summarizeDynamicTool(item: MinimalTurnItem): {
  kind: OrchestrationV2SubagentStepKind;
  label: string;
} {
  const title = normalizeStepLabel(asString(item.title));
  const toolName = normalizeStepLabel(asString(item.toolName));
  const raw = title ?? toolName ?? "Tool call";
  const kind = classifySubagentStepKind(`${toolName ?? ""} ${title ?? ""}`);
  return { kind, label: raw };
}

/**
 * Extracts compact recent activity steps, action count, pending approval signal, and token usage
 * from a child thread's projection or lightweight `ThreadStructure`.
 */
export function extractSubagentActivityFromThread(input: {
  readonly turnItems: ReadonlyArray<MinimalTurnItem>;
  readonly providerTurns?: ReadonlyArray<MinimalProviderTurn> | undefined;
  readonly runtimeRequests?: ReadonlyArray<MinimalRuntimeRequest> | undefined;
  readonly subagentStatus: OrchestrationV2TurnItemStatus;
}): ExtractedSubagentActivity {
  const subagentTerminal = TERMINAL_STATUSES.has(input.subagentStatus);
  const steps: Array<OrchestrationV2SubagentStep> = [];
  let toolCallCount = 0;

  for (const item of input.turnItems) {
    switch (item.type) {
      case "file_search": {
        toolCallCount += 1;
        const pattern = asString(item.pattern);
        const label =
          normalizeStepLabel(asString(item.title)) ??
          normalizeStepLabel(pattern ? `Searching ${pattern}` : "Searching files") ??
          "Searching files";
        steps.push({
          id: item.id,
          kind: "search",
          label,
          status: stepStatusFromTurnItem(item.status, subagentTerminal),
        });
        break;
      }
      case "web_search": {
        toolCallCount += 1;
        const firstPattern = asFirstString(item.patterns);
        const label =
          normalizeStepLabel(asString(item.title)) ??
          normalizeStepLabel(firstPattern ? `Searching ${firstPattern}` : "Searching web") ??
          "Searching web";
        steps.push({
          id: item.id,
          kind: "web",
          label,
          status: stepStatusFromTurnItem(item.status, subagentTerminal),
        });
        break;
      }
      case "file_change": {
        toolCallCount += 1;
        const fileName = asString(item.fileName);
        const name = fileName ? fileBasename(fileName) : null;
        const label =
          normalizeStepLabel(asString(item.title)) ??
          normalizeStepLabel(name ? `Editing ${name}` : "Editing file") ??
          "Editing file";
        steps.push({
          id: item.id,
          kind: "edit",
          label,
          status: stepStatusFromTurnItem(item.status, subagentTerminal),
        });
        break;
      }
      case "command_execution": {
        toolCallCount += 1;
        const label =
          normalizeStepLabel(asString(item.title)) ??
          summarizeCommandInput(item.input) ??
          "Running command";
        steps.push({
          id: item.id,
          kind: "command",
          label,
          status: stepStatusFromTurnItem(item.status, subagentTerminal),
        });
        break;
      }
      case "dynamic_tool": {
        toolCallCount += 1;
        const { kind, label } = summarizeDynamicTool(item);
        steps.push({
          id: item.id,
          kind,
          label,
          status: stepStatusFromTurnItem(item.status, subagentTerminal),
        });
        break;
      }
      case "error": {
        const message =
          normalizeStepLabel(asFailureMessage(item.failure)) ??
          normalizeStepLabel(asString(item.title)) ??
          "Retrying after error";
        const isRetry = item.retry !== undefined || classifySubagentStepKind(message) === "retry";
        steps.push({
          id: item.id,
          kind: "retry",
          label: message,
          status: isRetry && !subagentTerminal ? "retrying" : "failed",
        });
        break;
      }
      case "approval_request": {
        const label =
          normalizeStepLabel(
            asString(item.prompt) ?? asString(item.reason) ?? asString(item.title),
          ) ?? "Waiting for approval";
        steps.push({
          id: item.id,
          kind: "approval",
          label,
          status: stepStatusFromTurnItem(item.status, subagentTerminal),
        });
        break;
      }
      default:
        break;
    }
  }

  // If a retry error was followed by newer work, mark the retry as recovered (completed).
  for (let index = 0; index < steps.length - 1; index += 1) {
    const step = steps[index]!;
    if (step.status === "retrying") {
      steps[index] = { ...step, status: "completed" };
    }
  }

  const pendingApprovals = (input.runtimeRequests ?? []).filter(
    (request) => request.status === "pending",
  );
  const hasPendingApproval = pendingApprovals.length > 0;
  if (hasPendingApproval && !subagentTerminal) {
    const pending = pendingApprovals.at(-1)!;
    const alreadyShown = steps.some(
      (step) => step.kind === "approval" && step.status === "running",
    );
    if (!alreadyShown) {
      steps.push({
        id: `request:${pending.id}`,
        kind: "approval",
        label: pending.kind === "user_input" ? "Waiting for input" : "Waiting for approval",
        status: "running",
      });
    }
  }

  let totalTokens = 0;
  for (const turn of input.providerTurns ?? []) {
    const turnUsage = turn.turnTokenUsage;
    if (
      turnUsage &&
      (turnUsage.inputTokens !== undefined || turnUsage.outputTokens !== undefined)
    ) {
      totalTokens += (turnUsage.inputTokens ?? 0) + (turnUsage.outputTokens ?? 0);
    } else if (turn.tokenUsage?.usedTokens) {
      totalTokens = Math.max(totalTokens, turn.tokenUsage.usedTokens);
    }
  }

  return {
    steps: steps.slice(-MAX_SUBAGENT_RECENT_STEPS),
    toolCallCount,
    totalTokens: Math.max(0, Math.floor(totalTokens)),
    hasPendingApproval,
  };
}

export function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return `${millions >= 10 ? Math.round(millions) : millions.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    const thousands = tokens / 1_000;
    return `${thousands >= 100 ? Math.round(thousands) : thousands.toFixed(1)}k`;
  }
  return String(Math.floor(tokens));
}
