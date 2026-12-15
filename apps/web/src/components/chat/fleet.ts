import { swarmVerifiedResult, type OrchestrationV2Subagent } from "@t3tools/contracts";
import type { useGT } from "gt-react";

type Member = OrchestrationV2Subagent & { swarm: NonNullable<OrchestrationV2Subagent["swarm"]> };

export function swarmPhase(task: Member) {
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

export const swarmColors = {
  working: "text-info",
  waiting: "text-warning",
  done: "text-success",
  merged: "text-success",
  blocked: "text-destructive",
};

export function swarmLabels(gt: ReturnType<typeof useGT>) {
  return {
    working: gt("Working"),
    waiting: gt("Waiting"),
    done: gt("Completed"),
    merged: gt("Merged"),
    blocked: gt("Blocked"),
  };
}

export function swarmBatches(tasks: readonly OrchestrationV2Subagent[]) {
  const groups = new Map<string, Member[]>();
  for (const task of tasks) {
    if (!task.swarm) continue;
    const group = groups.get(task.swarm.id) ?? [];
    group.push({ ...task, swarm: task.swarm });
    groups.set(task.swarm.id, group);
  }
  return Array.from(groups, ([id, members]) => {
    const { goal, count } = members[0]!.swarm;
    const integrations = members.filter((m) => m.swarm.role === "integration");
    const workers = members
      .filter((m) => m.swarm.role !== "integration")
      .sort((a, b) => a.swarm.index - b.swarm.index);
    for (const task of workers) {
      if (
        task.swarm.outcome?.status === "blocked" &&
        integrations.some((m) => m.swarm.projectId === task.swarm.projectId)
      ) {
        const { outcome: _outcome, ...assignment } = task.swarm;
        task.swarm = assignment;
      }
    }
    const projects = new Set(
      workers.filter((m) => m.swarm.role === "worker").map((m) => m.swarm.projectId),
    );
    const done = workers.filter((m) => swarmPhase(m) === "done").length;
    const merged = integrations.filter((m) => swarmPhase(m) === "merged").length;
    const phase = members.some((m) => swarmPhase(m) === "blocked")
      ? "blocked"
      : members.some((m) => swarmPhase(m) === "working")
        ? "working"
        : done !== count || merged !== projects.size
          ? "waiting"
          : merged > 0
            ? "merged"
            : "done";
    return { id, goal, workers, integrations, count, done, merged, projects, phase } as const;
  }).reverse();
}
