import {
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import {
  MAX_SUBAGENT_RECENT_STEPS,
  classifySubagentStepKind,
  extractSubagentActivityFromThread,
  formatCompactTokens,
  mergeSubagentProgressStep,
} from "./subagentSteps.ts";

const NOW = DateTime.makeUnsafe("2026-12-23T12:00:00.000Z");

function makeSubagent(overrides: Partial<OrchestrationV2Subagent> = {}): OrchestrationV2Subagent {
  return {
    id: NodeId.make("subagent-1"),
    threadId: ThreadId.make("thread-parent"),
    runId: null,
    parentNodeId: NodeId.make("node-root"),
    origin: "provider_native",
    createdBy: "agent",
    driver: ProviderDriverKind.make("claudeAgent"),
    providerInstanceId: ProviderInstanceId.make("claude-default"),
    providerThreadId: null,
    childThreadId: null,
    nativeTaskRef: null,
    prompt: "Compare motor torque on climbs",
    title: "Compare motor torque on climbs",
    model: "claude-sonnet-4-6",
    status: "running",
    result: null,
    startedAt: NOW,
    completedAt: null,
    updatedAt: NOW,
    ...overrides,
  };
}

describe("subagentSteps", () => {
  it("classifies common step labels into semantic kinds", () => {
    expect(classifySubagentStepKind("Searching mid-drive torque tests")).toBe("search");
    expect(classifySubagentStepKind("Reading 6 reviews")).toBe("read");
    expect(classifySubagentStepKind("Rate limited, retrying")).toBe("retry");
    expect(classifySubagentStepKind("Editing ChatView.tsx")).toBe("edit");
    expect(classifySubagentStepKind("Running vp test")).toBe("command");
    expect(classifySubagentStepKind("Waiting for approval")).toBe("approval");
  });

  it("accumulates progress steps, marks retries recovered, and settles on completion", () => {
    const s1 = mergeSubagentProgressStep(
      undefined,
      makeSubagent({ progress: "Searching owner range reports" }),
    );
    expect(s1.recentSteps).toHaveLength(1);
    expect(s1.recentSteps?.[0]).toMatchObject({
      kind: "search",
      label: "Searching owner range reports",
      status: "running",
    });
    expect(s1.toolCallCount).toBe(1);

    const s2 = mergeSubagentProgressStep(s1, makeSubagent({ progress: "Rate limited, retrying" }));
    expect(s2.recentSteps?.map((step) => [step.kind, step.status])).toEqual([
      ["search", "completed"],
      ["retry", "retrying"],
    ]);
    // Retry frames do not inflate toolCallCount.
    expect(s2.toolCallCount).toBe(1);

    const s3 = mergeSubagentProgressStep(
      s2,
      makeSubagent({ progress: "Reading 4 long-term tests" }),
    );
    expect(s3.recentSteps?.map((step) => [step.kind, step.status])).toEqual([
      ["search", "completed"],
      ["retry", "completed"],
      ["read", "running"],
    ]);
    expect(s3.toolCallCount).toBe(2);

    const done = mergeSubagentProgressStep(
      s3,
      makeSubagent({
        status: "completed",
        result: "All 3 cover 30 km on one charge",
        completedAt: NOW,
      }),
    );
    expect(done.recentSteps?.every((step) => step.status === "completed")).toBe(true);
    expect(done.toolCallCount).toBe(2);
  });

  it("caps accumulated recentSteps at MAX_SUBAGENT_RECENT_STEPS", () => {
    let current: OrchestrationV2Subagent | undefined;
    for (let i = 1; i <= MAX_SUBAGENT_RECENT_STEPS + 3; i += 1) {
      current = mergeSubagentProgressStep(
        current,
        makeSubagent({ progress: `Reading file-${i}.ts` }),
      );
    }
    expect(current?.recentSteps).toHaveLength(MAX_SUBAGENT_RECENT_STEPS);
    expect(current?.recentSteps?.[0]?.label).toBe("Reading file-4.ts");
    expect(current?.recentSteps?.at(-1)?.label).toBe(
      `Reading file-${MAX_SUBAGENT_RECENT_STEPS + 3}.ts`,
    );
  });

  it("extracts steps, pending approval, tool count, and tokens from a child thread", () => {
    const activity = extractSubagentActivityFromThread({
      subagentStatus: "running",
      turnItems: [
        {
          id: TurnItemId.make("item-1"),
          type: "file_search",
          status: "completed",
          title: null,
          pattern: "*.tsx",
        },
        {
          id: TurnItemId.make("item-2"),
          type: "error",
          status: "failed",
          title: null,
          failure: { message: "Rate limited, retrying" },
          retry: { attempt: 1 },
        },
        {
          id: TurnItemId.make("item-3"),
          type: "command_execution",
          status: "running",
          title: null,
          input: "vp test run src/foo.test.ts\nsecond line",
        },
      ],
      runtimeRequests: [
        {
          id: RuntimeRequestId.make("req-1"),
          status: "pending",
          kind: "command",
        },
      ],
      providerTurns: [
        {
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            hasSubagents: false,
            inputTokens: 12_400,
            outputTokens: 3_200,
          },
        },
      ],
    });

    expect(activity.toolCallCount).toBe(2);
    expect(activity.totalTokens).toBe(15_600);
    expect(activity.hasPendingApproval).toBe(true);
    expect(activity.steps.map((step) => [step.kind, step.label, step.status])).toEqual([
      ["search", "Searching *.tsx", "completed"],
      ["retry", "Rate limited, retrying", "completed"],
      ["command", "vp test run src/foo.test.ts", "running"],
      ["approval", "Waiting for approval", "running"],
    ]);
  });

  it("formats compact token numbers cleanly", () => {
    expect(formatCompactTokens(0)).toBe("0");
    expect(formatCompactTokens(925)).toBe("925");
    expect(formatCompactTokens(17_620)).toBe("17.6k");
    expect(formatCompactTokens(1_250_000)).toBe("1.3M");
  });
});
