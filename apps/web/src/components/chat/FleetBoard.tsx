import { Link } from "@tanstack/react-router";
import { useQuietThreadProjection } from "../../state/entities";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useGT } from "gt-react";
import {
  CombineIcon,
  GitBranchIcon,
  ScanSearchIcon,
  NetworkIcon,
  ChevronRightIcon,
} from "lucide-react";
import { useState } from "react";
import { cn } from "~/lib/utils";
import { swarmColors, swarmLabels, swarmPhase, swarmBatches } from "./fleet";

type Batch = ReturnType<typeof swarmBatches>[number];

function RoutingGraph({ batch }: { batch: Batch }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 320 100" className="mx-auto h-28 max-w-full">
      {Array.from({ length: batch.count }, (_, index) => {
        const task = batch.workers.find((m) => m.swarm.index === index);
        const y = 50 + (index - (batch.count - 1) / 2) * Math.min(26, 78 / (batch.count - 1));
        const merged =
          task && batch.integrations.find((m) => m.swarm.projectId === task.swarm.projectId);
        const phase = task ? swarmPhase(task) : "waiting";
        return (
          <g key={index} className={swarmColors[phase]}>
            <path
              d={`M26 50 C78 50 80 ${y} 134 ${y}`}
              fill="none"
              stroke="currentColor"
              opacity=".55"
              strokeDasharray={task ? undefined : "3 4"}
            />
            <path
              d={`M186 ${y} C240 ${y} 242 50 294 50`}
              fill="none"
              stroke="currentColor"
              className={merged ? swarmColors[swarmPhase(merged)] : undefined}
              opacity={phase === "done" ? ".65" : ".22"}
              strokeDasharray={
                merged?.swarm.outcome?.status === "merged" || task?.swarm.role === "research"
                  ? undefined
                  : "3 4"
              }
            />
            <rect
              x="134"
              y={y - 6}
              width="52"
              height="12"
              rx="6"
              fill="currentColor"
              fillOpacity=".12"
              stroke="currentColor"
              strokeOpacity=".5"
            />
            <circle cx="143" cy={y} r="2.5" fill="currentColor" />
            <text
              x="163"
              y={y + 3}
              textAnchor="middle"
              fontSize="9"
              fontFamily="monospace"
              fill="currentColor"
            >
              0{index + 1}
            </text>
          </g>
        );
      })}
      {[24, 296].map((x) => (
        <g key={x} className={x === 24 ? "text-update" : swarmColors[batch.phase]}>
          <circle cx={x} cy="50" r="17" fill="currentColor" fillOpacity=".12" />
          <circle cx={x} cy="50" r="11" stroke="currentColor" className="fill-background" />
          <path d={`M${x} 44 l6 6 -6 6 -6 -6Z`} fill="currentColor" />
        </g>
      ))}
    </svg>
  );
}

export function FleetBoard({
  batches,
  environmentId,
}: {
  batches: Batch[];
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const [selected, setSelected] = useState<string>();
  const batch = batches.find((b) => b.id === selected) ?? batches[0]!;
  const labels = swarmLabels(gt);
  return (
    <section className="h-full overflow-y-auto p-3 text-xs">
      <div className="overflow-hidden rounded-2xl border border-update/25 bg-linear-to-br from-update/10 via-transparent to-info/10 p-4">
        <div className="flex items-center gap-2 font-medium">
          <NetworkIcon className="size-4 text-update" />
          {gt("Fleet Board")}
          <span role="status" className={cn("ml-auto", swarmColors[batch.phase])}>
            {labels[batch.phase]}
          </span>
        </div>
        {batches.length > 1 ? (
          <select
            aria-label={gt("Fleet Board")}
            className="mt-3 w-full rounded-lg border bg-background p-2"
            value={batch.id}
            onChange={(e) => setSelected(e.target.value)}
          >
            {batches.map((b) => (
              <option value={b.id} key={b.id}>
                {b.goal} · {b.id.slice(0, 6)}
              </option>
            ))}
          </select>
        ) : (
          <h2 className="mt-3 text-sm font-semibold wrap-anywhere">{batch.goal}</h2>
        )}
        <RoutingGraph batch={batch} />
        <div className="flex flex-wrap justify-between gap-2 font-mono tabular-nums">
          <span>
            {gt("Agents")} {batch.done}/{batch.count}
          </span>
          {batch.projects.size > 0 && (
            <span>
              {gt("Merged")} {batch.merged}/{batch.projects.size}
            </span>
          )}
        </div>
      </div>
      {[batch.workers, batch.integrations].map((tasks, i) =>
        tasks.length ? (
          <div key={i ? "integration" : "workers"}>
            <h3 className="my-3 px-1 font-medium tracking-wide text-muted-foreground">
              {i ? gt("Integration") : gt("Agents")}
            </h3>
            <div className="space-y-2">
              {tasks.map((task) => {
                const phase = swarmPhase(task);
                const Icon =
                  task.swarm.role === "research" ? ScanSearchIcon : i ? CombineIcon : GitBranchIcon;
                return (
                  <details
                    key={task.id}
                    className="group rounded-xl border border-border/70 bg-card/50 open:bg-card"
                  >
                    <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl p-3 hover:bg-accent/40">
                      <div
                        className={cn(
                          "grid size-8 shrink-0 place-items-center rounded-lg bg-current/8",
                          swarmColors[phase],
                        )}
                      >
                        {i ? (
                          <Icon className="size-4" />
                        ) : (
                          <span className="font-mono">0{task.swarm.index + 1}</span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium wrap-anywhere">{task.title}</div>
                        <div className="mt-1 flex items-center gap-1 text-2xs text-muted-foreground">
                          <Icon className="size-3 shrink-0" />
                          <span className="truncate">
                            {task.swarm.projectName} · {task.model ?? task.driver}
                          </span>
                        </div>
                        {task.progress && phase === "working" && (
                          <p className="mt-1 truncate text-muted-foreground">{task.progress}</p>
                        )}
                      </div>
                      <span className={cn("shrink-0 text-2xs", swarmColors[phase])}>
                        {labels[phase]}
                      </span>
                      <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground group-open:rotate-90" />
                    </summary>
                    <div className="space-y-2 border-t p-3 leading-relaxed whitespace-pre-wrap wrap-anywhere">
                      {task.swarm.branch && (
                        <div className="font-mono text-2xs text-muted-foreground">
                          {task.swarm.branch.replace(/^refs\/heads\//, "")} ·{" "}
                          {task.swarm.base.slice(0, 8)}
                        </div>
                      )}
                      {task.swarm.outcome && (
                        <p className={swarmColors[phase]}>{task.swarm.outcome.detail}</p>
                      )}
                      <p>
                        {task.result?.replace(/\n?SWARM_OK(?: [a-f0-9]+)?\s*$/u, "").trim() ||
                          task.prompt}
                      </p>
                      {task.childThreadId && (
                        <Link
                          className="inline-flex py-1 text-info hover:underline"
                          to="/$environmentId/$threadId"
                          params={buildThreadRouteParams(
                            scopeThreadRef(environmentId, task.childThreadId),
                          )}
                        >
                          {gt("Open subagent")}
                        </Link>
                      )}
                    </div>
                  </details>
                );
              })}
            </div>
          </div>
        ) : null,
      )}
    </section>
  );
}

export function FleetBoardPanel({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const tasks = useQuietThreadProjection(threadRef)?.projection.subagents;
  const batches = swarmBatches(tasks ?? []);
  return batches.length ? (
    <FleetBoard environmentId={threadRef.environmentId} batches={batches} />
  ) : (
    <p className="p-5 text-sm text-muted-foreground">
      {gt("Enter /fleet and a goal to start a batch.")}
    </p>
  );
}
