import type { OrchestrationV2Subagent } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { formatFleetSlot, swarmBatches } from "./fleet";

function makeTask(
  overrides: Partial<OrchestrationV2Subagent> & {
    readonly index: number;
    readonly count: number;
    readonly attempt?: number;
    readonly role?: "research" | "worker" | "integration";
    readonly maxConcurrency?: number;
    readonly depth?: number;
  },
): OrchestrationV2Subagent {
  const { index, count, attempt, role = "research", maxConcurrency, depth, ...rest } = overrides;
  return {
    id: `task-${index}-a${attempt ?? 0}`,
    title: `Task ${index + 1}`,
    prompt: `Run task ${index + 1}`,
    status: "completed",
    result: "ok\nSWARM_OK",
    childThreadId: null,
    swarm: {
      id: "batch-1",
      goal: "Process shards",
      count,
      index,
      projectId: "proj-1",
      projectName: "demo",
      role,
      base: "",
      branch: "",
      checkoutKey: "ck",
      ...(attempt !== undefined ? { attempt } : {}),
      ...(maxConcurrency !== undefined ? { maxConcurrency } : {}),
      ...(depth !== undefined ? { depth } : {}),
    },
    ...rest,
  } as OrchestrationV2Subagent;
}

describe("fleet batch projection logic", () => {
  it("deduplicates retried attempts per slot and computes queued/failed/working counts", () => {
    const tasks: OrchestrationV2Subagent[] = [
      makeTask({
        index: 0,
        count: 4,
        status: "completed",
        result: "ok\nSWARM_OK",
        maxConcurrency: 2,
      }),
      makeTask({
        index: 1,
        count: 4,
        attempt: 0,
        status: "failed",
        result: "429",
        maxConcurrency: 2,
      }),
      makeTask({
        index: 1,
        count: 4,
        attempt: 1,
        status: "completed",
        result: "ok\nSWARM_OK",
        maxConcurrency: 2,
      }),
    ];

    const [batch] = swarmBatches(tasks);
    expect(batch).toBeDefined();
    expect(batch!.workers).toHaveLength(2);
    expect(batch!.done).toBe(2);
    expect(batch!.blocked).toBe(0);
    expect(batch!.queued).toBe(2);
    expect(batch!.queuedIndices).toEqual([2, 3]);
    expect(batch!.attemptsByIndex.get(1)).toBe(2);
    expect(batch!.maxConcurrency).toBe(2);
    expect(batch!.phase).toBe("waiting");
  });

  it("reports failed slot indices when latest attempts are blocked", () => {
    const tasks: OrchestrationV2Subagent[] = [
      makeTask({ index: 0, count: 2, status: "completed", result: "ok\nSWARM_OK" }),
      makeTask({ index: 1, count: 2, attempt: 0, status: "failed", result: "boom" }),
    ];
    const [batch] = swarmBatches(tasks);
    expect(batch!.phase).toBe("blocked");
    expect(batch!.blocked).toBe(1);
    expect(batch!.failedIndices).toEqual([1]);
    expect(formatFleetSlot(0)).toBe("01");
    expect(formatFleetSlot(9)).toBe("10");
  });

  it("marks a batch merged when fast-path workers record merged outcome without an integration agent", () => {
    const baseA = makeTask({ index: 0, count: 2, role: "worker" });
    const baseB = makeTask({ index: 1, count: 2, role: "worker" });
    const tasks: OrchestrationV2Subagent[] = [
      { ...baseA, swarm: { ...baseA.swarm!, outcome: { status: "merged", detail: "abc123" } } },
      { ...baseB, swarm: { ...baseB.swarm!, outcome: { status: "merged", detail: "abc123" } } },
    ];
    const [batch] = swarmBatches(tasks);
    expect(batch!.done).toBe(2);
    expect(batch!.merged).toBe(1);
    expect(batch!.phase).toBe("merged");
  });
});
