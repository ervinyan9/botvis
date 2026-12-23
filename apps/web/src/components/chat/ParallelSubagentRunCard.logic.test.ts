import {
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import {
  isParallelBranchExpanded,
  resolveBranchOutcome,
  resolveParallelBranch,
  summarizeParallelRun,
  type ParallelBranchModel,
} from "./ParallelSubagentRunCard.logic";

const T0 = DateTime.makeUnsafe("2026-12-23T12:00:00.000Z");
const T1 = DateTime.makeUnsafe("2026-12-23T12:00:05.000Z");

function makeBranch(overrides: Partial<ParallelBranchModel> = {}): ParallelBranchModel {
  return {
    id: "item-1",
    subagentId: NodeId.make("sub-1"),
    threadId: ThreadId.make("parent-1"),
    childThreadId: ThreadId.make("child-1"),
    providerInstanceId: ProviderInstanceId.make("claude-default"),
    driver: ProviderDriverKind.make("claudeAgent"),
    title: "Compare motor torque on climbs",
    status: "running",
    startedAt: T0,
    completedAt: null,
    result: null,
    ...overrides,
  };
}

describe("ParallelSubagentRunCard.logic", () => {
  it("strips SWARM_OK sentinel lines when deriving branch outcome summary", () => {
    const branch = makeBranch({
      status: "completed",
      completedAt: T1,
      result: "3 bikes over 80 Nm\nSWARM_OK 0123456789abcdef0123456789abcdef01234567",
    });
    expect(resolveBranchOutcome(branch)).toBe("3 bikes over 80 Nm");
  });

  it("prioritizes approval > working > failed > done in header state and aggregates metrics", () => {
    const branches = [
      makeBranch({
        id: "b1",
        subagentId: NodeId.make("s1"),
        status: "completed",
        completedAt: T1,
        result: "3 bikes over 80 Nm",
        toolCallCount: 4,
        totalTokens: 5200,
      }),
      makeBranch({
        id: "b2",
        subagentId: NodeId.make("s2"),
        status: "running",
        progress: "Rate limited, retrying",
      }),
      makeBranch({
        id: "b3",
        subagentId: NodeId.make("s3"),
        status: "running",
      }),
    ];

    const live = new Map([
      [
        "b3",
        {
          steps: [
            {
              id: "req-1",
              kind: "approval" as const,
              label: "Waiting for approval",
              status: "running" as const,
            },
          ],
          toolCallCount: 3,
          totalTokens: 4100,
          hasPendingApproval: true,
        },
      ],
    ]);

    const summary = summarizeParallelRun(branches, live);
    expect(summary.headerState).toEqual({ kind: "approval", count: 1 });
    expect(summary.activeCount).toBe(2);
    expect(summary.doneCount).toBe(1);
    expect(summary.branches[1]?.phase).toBe("retrying");
    expect(summary.branches[2]?.phase).toBe("approval");
    expect(summary.totalActions).toBe(7);
    expect(summary.totalTokens).toBe(9300);
  });

  it("auto-expands up to 3 active branches, collapses done branches, and honors user overrides", () => {
    const active = resolveParallelBranch(makeBranch({ id: "a", status: "running" }));
    const done = resolveParallelBranch(
      makeBranch({ id: "d", status: "completed", completedAt: T1, result: "All done" }),
    );
    const overrides = new Map<string, boolean>([["d", true]]);

    expect(
      isParallelBranchExpanded({
        branchId: "a",
        resolved: active,
        activeRank: 2,
        userOverrides: overrides,
      }),
    ).toBe(true);
    expect(
      isParallelBranchExpanded({
        branchId: "a",
        resolved: active,
        activeRank: 3,
        userOverrides: overrides,
      }),
    ).toBe(false);
    expect(
      isParallelBranchExpanded({
        branchId: "d",
        resolved: done,
        activeRank: -1,
        userOverrides: new Map(),
      }),
    ).toBe(false);
    expect(
      isParallelBranchExpanded({
        branchId: "d",
        resolved: done,
        activeRank: -1,
        userOverrides: overrides,
      }),
    ).toBe(true);
  });

  it("surfaces Fleet batch goal and queued count", () => {
    const fleetBranch = makeBranch({
      id: "f1",
      swarm: {
        id: "batch-1",
        goal: "Audit all OAuth providers",
        count: 5,
        index: 0,
        projectId: ProjectId.make("proj-1"),
        projectName: "botvis",
        role: "research",
        base: "main",
        branch: "main",
        checkoutKey: "root",
      },
    });
    const fleetBranch2 = makeBranch({
      id: "f2",
      subagentId: NodeId.make("sub-2"),
      swarm: {
        ...fleetBranch.swarm!,
        index: 1,
      },
    });
    const summary = summarizeParallelRun([fleetBranch, fleetBranch2]);
    expect(summary.hasFleet).toBe(true);
    expect(summary.fleetGoal).toBe("Audit all OAuth providers");
    expect(summary.fleetQueuedCount).toBe(3);
  });
});
