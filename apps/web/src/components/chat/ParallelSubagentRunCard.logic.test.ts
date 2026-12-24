import {
  EnvironmentId,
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
  resolveBranchDialogLiveState,
  resolveBranchEmbeddedTarget,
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

  it("resolves embedded chat target from remote child or local childThreadId + environmentId", () => {
    const localEnv = EnvironmentId.make("env-local");
    const remoteEnv = EnvironmentId.make("env-remote");
    const localBranch = makeBranch({ childThreadId: ThreadId.make("child-1") });
    const remoteBranch = makeBranch({
      childThreadId: null,
      remote: {
        environmentId: remoteEnv,
        label: "build-box",
        threadId: ThreadId.make("remote-child-1"),
      },
    });
    const nativeBranch = makeBranch({ childThreadId: null });

    expect(resolveBranchEmbeddedTarget(localBranch, localEnv)).toEqual({
      environmentId: localEnv,
      threadId: ThreadId.make("child-1"),
    });
    expect(resolveBranchEmbeddedTarget(localBranch, undefined)).toBeNull();
    expect(resolveBranchEmbeddedTarget(remoteBranch, undefined)).toEqual({
      environmentId: remoteEnv,
      threadId: ThreadId.make("remote-child-1"),
    });
    expect(resolveBranchEmbeddedTarget(nativeBranch, localEnv)).toBeNull();
  });

  it("merges live thread run state and activity into dialog header metrics on follow-up turns", () => {
    const T2 = DateTime.makeUnsafe("2026-12-23T12:05:00.000Z");
    const doneResolved = resolveParallelBranch(
      makeBranch({
        status: "completed",
        startedAt: T0,
        completedAt: T1,
        toolCallCount: 0,
      }),
    );
    expect(doneResolved.phase).toBe("done");
    expect(doneResolved.actionCount).toBe(0);

    // Hydrated projection reveals true completed action/token counts
    const hydrated = resolveBranchDialogLiveState({
      resolved: doneResolved,
      latestRunStatus: "completed",
      latestRunStartedAt: T0,
      latestRunCompletedAt: T1,
      liveActivity: {
        steps: [],
        toolCallCount: 12,
        totalTokens: 18400,
        hasPendingApproval: false,
      },
    });
    expect(hydrated.phase).toBe("done");
    expect(hydrated.actionCount).toBe(12);
    expect(hydrated.tokenCount).toBe(18400);

    // Sending a follow-up message transitions header phase to working with fresh timing
    const followUp = resolveBranchDialogLiveState({
      resolved: doneResolved,
      latestRunStatus: "running",
      latestRunStartedAt: T2,
      latestRunCompletedAt: null,
      liveActivity: {
        steps: [],
        toolCallCount: 13,
        totalTokens: 19200,
        hasPendingApproval: false,
      },
    });
    expect(followUp.phase).toBe("working");
    expect(followUp.timing).toEqual({
      status: "running",
      startedAt: DateTime.formatIso(T2),
      completedAt: null,
    });
    expect(followUp.actionCount).toBe(13);
    expect(followUp.tokenCount).toBe(19200);
  });
});
