import { type OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

function toEpochMs(value: DateTime.Utc | string): number {
  return typeof value === "string" ? Date.parse(value) : DateTime.toEpochMillis(value);
}

export function subagentGroupTiming(
  agents: ReadonlyArray<{
    status: OrchestrationV2TurnItem["status"];
    startedAt: DateTime.Utc | string | null;
    completedAt: DateTime.Utc | string | null;
  }>,
) {
  let startMs: number | null = null;
  let endMs: number | null = null;
  let endUnknown = false;
  for (const agent of agents) {
    if (agent.startedAt) {
      const ms = toEpochMs(agent.startedAt);
      if (!Number.isNaN(ms)) {
        startMs = startMs === null ? ms : Math.min(startMs, ms);
      }
    }
    if (agent.completedAt) {
      const ms = toEpochMs(agent.completedAt);
      if (!Number.isNaN(ms)) {
        endMs = endMs === null ? ms : Math.max(endMs, ms);
      }
    } else {
      endUnknown = true;
    }
  }
  const live = agents.some(
    ({ status }) => status === "pending" || status === "running" || status === "waiting",
  );
  return {
    status: live ? ("running" as const) : ("completed" as const),
    startedAt: startMs === null ? null : new Date(startMs).toISOString(),
    completedAt: live || endUnknown || endMs === null ? null : new Date(endMs).toISOString(),
  };
}
