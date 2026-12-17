import { swarmVerifiedResult, type OrchestrationV2Subagent } from "@t3tools/contracts";
import type { useGT } from "gt-react";

export type FleetMember = OrchestrationV2Subagent & {
  swarm: NonNullable<OrchestrationV2Subagent["swarm"]>;
};

export type SwarmPhase = "working" | "waiting" | "queued" | "done" | "merged" | "blocked";

export function swarmPhase(task: FleetMember): SwarmPhase {
  if (task.swarm.outcome) return task.swarm.outcome.status;
  switch (task.status) {
    case "failed":
    case "interrupted":
    case "cancelled":
      return "blocked";
    case "completed":
      if (!swarmVerifiedResult(task)) return "blocked";
      return task.swarm.role === "integration" ? "waiting" : "done";
    case "running":
      return "working";
    default:
      return "waiting";
  }
}

export const swarmColors: Record<SwarmPhase, string> = {
  working: "text-info",
  waiting: "text-warning",
  queued: "text-muted-foreground",
  done: "text-success",
  merged: "text-success",
  blocked: "text-destructive",
};

export function swarmLabels(gt: ReturnType<typeof useGT>): Record<SwarmPhase, string> {
  return {
    working: gt("Working"),
    waiting: gt("Waiting"),
    queued: gt("Queued"),
    done: gt("Completed"),
    merged: gt("Merged"),
    blocked: gt("Blocked"),
  };
}

export function formatFleetSlot(index: number): string {
  return String(index + 1).padStart(2, "0");
}

export function isFleetTaskStoppable(task: FleetMember): boolean {
  return task.status === "running" || task.status === "pending" || task.status === "waiting";
}

export function swarmBatches(tasks: readonly OrchestrationV2Subagent[]) {
  const groups = new Map<string, FleetMember[]>();
  for (const task of tasks) {
    if (!task.swarm) continue;
    const group = groups.get(task.swarm.id) ?? [];
    group.push({ ...task, swarm: task.swarm });
    groups.set(task.swarm.id, group);
  }
  return Array.from(groups, ([id, members]) => {
    const firstSwarm = members[0]!.swarm;
    const { goal, count } = firstSwarm;

    const latestIntegrations = new Map<string, FleetMember>();
    const latestWorkers = new Map<number, FleetMember>();
    const attemptsByIndex = new Map<number, number>();

    for (const member of members) {
      if (member.swarm.role === "integration") {
        const prev = latestIntegrations.get(member.swarm.projectId);
        if (!prev || (member.swarm.attempt ?? 0) >= (prev.swarm.attempt ?? 0)) {
          latestIntegrations.set(member.swarm.projectId, member);
        }
        continue;
      }
      attemptsByIndex.set(member.swarm.index, (attemptsByIndex.get(member.swarm.index) ?? 0) + 1);
      const prev = latestWorkers.get(member.swarm.index);
      if (!prev || (member.swarm.attempt ?? 0) >= (prev.swarm.attempt ?? 0)) {
        latestWorkers.set(member.swarm.index, member);
      }
    }

    const integrations = Array.from(latestIntegrations.values());
    const workers = Array.from(latestWorkers.values()).sort(
      (a, b) => a.swarm.index - b.swarm.index,
    );

    for (const task of workers) {
      if (
        task.swarm.outcome?.status === "blocked" &&
        integrations.some((m) => m.swarm.projectId === task.swarm.projectId)
      ) {
        const { outcome: _outcome, ...assignment } = task.swarm;
        task.swarm = assignment;
      }
    }

    const latestMembers = [...workers, ...integrations];
    const projects = new Set(
      workers.filter((m) => m.swarm.role === "worker").map((m) => m.swarm.projectId),
    );
    const queuedIndices = Array.from({ length: count }, (_, index) => index).filter(
      (index) => !latestWorkers.has(index),
    );
    const working = workers.filter((m) => swarmPhase(m) === "working").length;
    const done = workers.filter((m) => {
      const p = swarmPhase(m);
      return p === "done" || p === "merged";
    }).length;
    const blocked = workers.filter((m) => swarmPhase(m) === "blocked").length;
    const failedIndices = workers
      .filter((m) => swarmPhase(m) === "blocked")
      .map((m) => m.swarm.index);
    const runningTasks = latestMembers.filter(isFleetTaskStoppable);
    const mergedProjectIds = new Set<string>();
    for (const integration of integrations) {
      if (swarmPhase(integration) === "merged") {
        mergedProjectIds.add(integration.swarm.projectId);
      }
    }
    for (const projectId of projects) {
      const projectWorkers = workers.filter(
        (m) => m.swarm.role === "worker" && m.swarm.projectId === projectId,
      );
      if (projectWorkers.length > 0 && projectWorkers.every((m) => swarmPhase(m) === "merged")) {
        mergedProjectIds.add(projectId);
      }
    }
    const merged = mergedProjectIds.size;
    const queued = queuedIndices.length;
    const maxConcurrency = workers[0]?.swarm.maxConcurrency ?? firstSwarm.maxConcurrency;
    const depth = workers[0]?.swarm.depth ?? firstSwarm.depth ?? 1;

    const phase: SwarmPhase = latestMembers.some((m) => swarmPhase(m) === "working")
      ? "working"
      : latestMembers.some((m) => swarmPhase(m) === "blocked")
        ? "blocked"
        : done !== count || merged !== projects.size
          ? "waiting"
          : merged > 0
            ? "merged"
            : "done";

    return {
      id,
      goal,
      workers,
      integrations,
      attemptsByIndex,
      queuedIndices,
      queued,
      working,
      blocked,
      failedIndices,
      runningTasks,
      count,
      done,
      merged,
      projects,
      maxConcurrency,
      depth,
      phase,
    } as const;
  }).reverse();
}
