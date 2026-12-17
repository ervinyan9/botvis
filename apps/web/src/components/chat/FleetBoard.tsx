import { Link } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ChevronRightIcon,
  ClockIcon,
  CombineIcon,
  GitBranchIcon,
  NetworkIcon,
  RotateCcwIcon,
  ScanSearchIcon,
  SquareIcon,
} from "lucide-react";
import { useState } from "react";
import { cn, newMessageId } from "~/lib/utils";
import { useQuietThreadProjection, useQuietThreadShells } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { toastManager } from "../ui/toast";
import {
  type FleetMember,
  formatFleetSlot,
  isFleetTaskStoppable,
  swarmBatches,
  swarmColors,
  swarmLabels,
  swarmPhase,
} from "./fleet";

type Batch = ReturnType<typeof swarmBatches>[number];

function RoutingGraph({ batch }: { batch: Batch }) {
  const rowStep = batch.count <= 6 ? Math.min(26, 78 / Math.max(1, batch.count - 1)) : 14;
  const height = Math.max(100, (batch.count - 1) * rowStep + 28);
  const mid = height / 2;
  const pillHeight = batch.count <= 6 ? 12 : 10;
  const fontSize = batch.count <= 6 ? 9 : 7.5;
  const svgClass = batch.count <= 6 ? "mx-auto h-28 max-w-full" : "mx-auto max-h-52 w-full";
  return (
    <svg aria-hidden="true" viewBox={`0 0 320 ${height}`} className={svgClass}>
      {Array.from({ length: batch.count }, (_, index) => {
        const task = batch.workers.find((m) => m.swarm.index === index);
        const y = mid + (index - (batch.count - 1) / 2) * rowStep;
        const merged =
          task && batch.integrations.find((m) => m.swarm.projectId === task.swarm.projectId);
        const phase = task ? swarmPhase(task) : "queued";
        return (
          <g key={index} className={swarmColors[phase]}>
            <path
              d={`M26 ${mid} C78 ${mid} 80 ${y} 134 ${y}`}
              fill="none"
              stroke="currentColor"
              opacity={task ? ".55" : ".35"}
              strokeDasharray={task ? undefined : "3 4"}
            />
            <path
              d={`M186 ${y} C240 ${y} 242 ${mid} 294 ${mid}`}
              fill="none"
              stroke="currentColor"
              className={merged ? swarmColors[swarmPhase(merged)] : undefined}
              opacity={phase === "done" || phase === "merged" ? ".65" : ".22"}
              strokeDasharray={
                phase === "merged" ||
                merged?.swarm.outcome?.status === "merged" ||
                task?.swarm.role === "research"
                  ? undefined
                  : "3 4"
              }
            />
            <rect
              x="134"
              y={y - pillHeight / 2}
              width="52"
              height={pillHeight}
              rx={pillHeight / 2}
              fill="currentColor"
              fillOpacity=".12"
              stroke="currentColor"
              strokeOpacity=".5"
            />
            <circle cx="143" cy={y} r={batch.count <= 6 ? 2.5 : 2} fill="currentColor" />
            <text
              x="163"
              y={y + fontSize / 3}
              textAnchor="middle"
              fontSize={fontSize}
              fontFamily="monospace"
              fill="currentColor"
            >
              {formatFleetSlot(index)}
            </text>
          </g>
        );
      })}
      {[24, 296].map((x) => (
        <g key={x} className={x === 24 ? "text-update" : swarmColors[batch.phase]}>
          <circle cx={x} cy={mid} r="17" fill="currentColor" fillOpacity=".12" />
          <circle cx={x} cy={mid} r="11" stroke="currentColor" className="fill-background" />
          <path d={`M${x} ${mid - 6} l6 6 -6 6 -6 -6Z`} fill="currentColor" />
        </g>
      ))}
    </svg>
  );
}

function NestedSubBatches({
  childBatches,
  environmentId,
  labels,
  stoppingId,
  onStopTask,
}: {
  readonly childBatches: readonly Batch[];
  readonly environmentId: EnvironmentId;
  readonly labels: ReturnType<typeof swarmLabels>;
  readonly stoppingId: string | null;
  readonly onStopTask?: ((task: FleetMember) => void) | undefined;
}) {
  const gt = useGT();
  if (childBatches.length === 0) return null;
  return (
    <div className="space-y-2 border-l-2 border-update/30 pl-2.5">
      {childBatches.map((sub) => (
        <div
          key={sub.id}
          className="space-y-1.5 rounded-lg border border-border/60 bg-muted/20 p-2"
        >
          <div className="flex flex-wrap items-center gap-1.5 text-2xs">
            <span className="rounded bg-update/12 px-1 py-0.5 font-mono text-update">L2</span>
            <span className="min-w-0 flex-1 truncate font-medium text-foreground">{sub.goal}</span>
            <span className={cn("shrink-0 font-mono tabular-nums", swarmColors[sub.phase])}>
              {labels[sub.phase]} · {sub.done}/{sub.count}
              {sub.queued > 0 ? ` · ${gt("{count} queued", { count: sub.queued })}` : ""}
            </span>
          </div>
          <div className="space-y-1">
            {sub.workers.map((child) => {
              const childPhase = swarmPhase(child);
              const attempt = child.swarm.attempt ?? 0;
              return (
                <div
                  key={child.id}
                  className="flex items-center gap-1.5 rounded-md border border-border/50 bg-background/70 px-2 py-1.5 text-2xs"
                >
                  <span
                    className={cn(
                      "shrink-0 rounded px-1 py-0.5 font-mono bg-current/10",
                      swarmColors[childPhase],
                    )}
                  >
                    {formatFleetSlot(child.swarm.index)}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                    {child.title}
                  </span>
                  {attempt > 0 && (
                    <span className="shrink-0 rounded bg-warning/15 px-1 py-0.5 font-mono text-warning">
                      #{attempt + 1}
                    </span>
                  )}
                  <span className={cn("shrink-0", swarmColors[childPhase])}>
                    {labels[childPhase]}
                  </span>
                  {onStopTask && isFleetTaskStoppable(child) && (
                    <button
                      type="button"
                      disabled={stoppingId === child.id}
                      onClick={() => onStopTask(child)}
                      className="inline-flex shrink-0 items-center gap-0.5 rounded border border-border/70 px-1.5 py-0.5 text-muted-foreground hover:border-destructive/60 hover:text-destructive disabled:opacity-50"
                      aria-label={gt("Stop")}
                    >
                      <SquareIcon className="size-2.5" />
                    </button>
                  )}
                  {child.childThreadId && (
                    <Link
                      className="shrink-0 text-info hover:underline"
                      to="/$environmentId/$threadId"
                      params={buildThreadRouteParams(
                        scopeThreadRef(environmentId, child.childThreadId),
                      )}
                    >
                      {gt("Open")}
                    </Link>
                  )}
                </div>
              );
            })}
            {sub.queued > 0 && (
              <div className="flex items-center gap-1.5 px-1 text-2xs text-muted-foreground">
                <ClockIcon className="size-3 shrink-0" />
                <span>{gt("{count} queued", { count: sub.queued })}</span>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function LiveChildBatchLoader({
  environmentId,
  childThreadId,
  labels,
  stoppingId,
  onStopTask,
}: {
  readonly environmentId: EnvironmentId;
  readonly childThreadId: ThreadId;
  readonly labels: ReturnType<typeof swarmLabels>;
  readonly stoppingId: string | null;
  readonly onStopTask?: ((task: FleetMember) => void) | undefined;
}) {
  const childProjection = useQuietThreadProjection(scopeThreadRef(environmentId, childThreadId));
  const childBatches = swarmBatches(childProjection?.projection.subagents ?? []);
  return (
    <NestedSubBatches
      childBatches={childBatches}
      environmentId={environmentId}
      labels={labels}
      stoppingId={stoppingId}
      onStopTask={onStopTask}
    />
  );
}

export function FleetBoard({
  batches,
  environmentId,
  childBatchesByThreadId,
  threadsWithNestedChildren,
  stoppingId = null,
  retryingBatchId = null,
  onStopTask,
  onStopBatch,
  onRetryTasks,
}: {
  batches: Batch[];
  environmentId: EnvironmentId;
  childBatchesByThreadId?: ReadonlyMap<ThreadId, readonly Batch[]> | undefined;
  threadsWithNestedChildren?: ReadonlySet<ThreadId> | undefined;
  stoppingId?: string | null | undefined;
  retryingBatchId?: string | null | undefined;
  onStopTask?: ((task: FleetMember) => void) | undefined;
  onStopBatch?: ((batch: Batch) => void) | undefined;
  onRetryTasks?: ((batchId: string, indices: readonly number[]) => void) | undefined;
}) {
  const gt = useGT();
  const [selected, setSelected] = useState<string>();
  const batch = batches.find((b) => b.id === selected) ?? batches[0]!;
  const labels = swarmLabels(gt);
  const canRetryBatch =
    onRetryTasks !== undefined &&
    batch.failedIndices.length > 0 &&
    batch.runningTasks.length === 0 &&
    retryingBatchId !== batch.id;
  const canStopBatch = onStopBatch !== undefined && batch.runningTasks.length > 0;

  return (
    <section className="h-full overflow-y-auto p-3 text-xs">
      <div className="overflow-hidden rounded-2xl border border-update/25 bg-linear-to-br from-update/10 via-transparent to-info/10 p-4">
        <div className="flex items-center gap-2 font-medium">
          <NetworkIcon className="size-4 shrink-0 text-update" />
          <span className="truncate">{gt("Fleet Board")}</span>
          <span role="status" className={cn("ml-auto shrink-0", swarmColors[batch.phase])}>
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
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 font-mono text-2xs tabular-nums">
          <span>
            {gt("Agents")} {batch.done}/{batch.count}
          </span>
          {batch.working > 0 && (
            <span className="text-info">{gt("{count} working", { count: batch.working })}</span>
          )}
          {batch.queued > 0 && (
            <span className="text-muted-foreground">
              {gt("{count} queued", { count: batch.queued })}
            </span>
          )}
          {batch.blocked > 0 && (
            <span className="text-destructive">
              {gt("{count} blocked", { count: batch.blocked })}
            </span>
          )}
          {batch.maxConcurrency !== undefined && batch.count > batch.maxConcurrency && (
            <span className="text-muted-foreground">
              {gt("Max {count}", { count: batch.maxConcurrency })}
            </span>
          )}
          {batch.projects.size > 0 && (
            <span>
              {gt("Merged")} {batch.merged}/{batch.projects.size}
            </span>
          )}
        </div>
        {(canStopBatch || canRetryBatch) && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/50 pt-2.5">
            {canStopBatch && (
              <button
                type="button"
                disabled={stoppingId === batch.id}
                onClick={() => onStopBatch(batch)}
                className="inline-flex items-center gap-1 rounded-lg border border-destructive/40 bg-destructive/8 px-2 py-1 text-2xs font-medium text-destructive hover:bg-destructive/15 disabled:opacity-50"
              >
                <SquareIcon className="size-3" />
                {gt("Stop batch")}
              </button>
            )}
            {canRetryBatch && (
              <button
                type="button"
                onClick={() => onRetryTasks(batch.id, batch.failedIndices)}
                className="inline-flex items-center gap-1 rounded-lg border border-update/40 bg-update/10 px-2 py-1 text-2xs font-medium text-update hover:bg-update/20"
              >
                <RotateCcwIcon className="size-3" />
                {gt("Retry failed")}
              </button>
            )}
          </div>
        )}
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
                const attempt = task.swarm.attempt ?? 0;
                const staticChildren =
                  task.childThreadId !== null
                    ? childBatchesByThreadId?.get(task.childThreadId)
                    : undefined;
                const hasLiveChildren =
                  staticChildren === undefined &&
                  task.childThreadId !== null &&
                  (threadsWithNestedChildren?.has(task.childThreadId) ?? false);
                const nestedChildCount = staticChildren
                  ? staticChildren.reduce((sum, sub) => sum + sub.count, 0)
                  : 0;
                const Icon =
                  task.swarm.role === "research" ? ScanSearchIcon : i ? CombineIcon : GitBranchIcon;
                const canRetryWorker =
                  !i &&
                  onRetryTasks !== undefined &&
                  phase === "blocked" &&
                  batch.runningTasks.length === 0 &&
                  retryingBatchId !== batch.id;
                const canStopWorker = onStopTask !== undefined && isFleetTaskStoppable(task);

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
                          <span className="font-mono">{formatFleetSlot(task.swarm.index)}</span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium wrap-anywhere">{task.title}</span>
                          {attempt > 0 && (
                            <span className="shrink-0 rounded bg-warning/15 px-1 py-0.5 font-mono text-2xs text-warning">
                              #{attempt + 1}
                            </span>
                          )}
                          {(nestedChildCount > 0 || hasLiveChildren) && (
                            <span className="shrink-0 rounded bg-update/12 px-1 py-0.5 font-mono text-2xs text-update">
                              {nestedChildCount > 0 ? `L2 · ${nestedChildCount}` : "L2"}
                            </span>
                          )}
                        </div>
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
                      {staticChildren && staticChildren.length > 0 && (
                        <NestedSubBatches
                          childBatches={staticChildren}
                          environmentId={environmentId}
                          labels={labels}
                          stoppingId={stoppingId}
                          onStopTask={onStopTask}
                        />
                      )}
                      {hasLiveChildren && task.childThreadId && (
                        <LiveChildBatchLoader
                          environmentId={environmentId}
                          childThreadId={task.childThreadId}
                          labels={labels}
                          stoppingId={stoppingId}
                          onStopTask={onStopTask}
                        />
                      )}
                      <div className="flex flex-wrap items-center gap-3 pt-1">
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
                        {canStopWorker && (
                          <button
                            type="button"
                            disabled={stoppingId === task.id}
                            onClick={() => onStopTask(task)}
                            className="inline-flex items-center gap-1 rounded border border-destructive/40 px-2 py-0.5 text-2xs text-destructive hover:bg-destructive/10 disabled:opacity-50"
                          >
                            <SquareIcon className="size-2.5" />
                            {gt("Stop")}
                          </button>
                        )}
                        {canRetryWorker && (
                          <button
                            type="button"
                            onClick={() => onRetryTasks(batch.id, [task.swarm.index])}
                            className="inline-flex items-center gap-1 rounded border border-update/40 px-2 py-0.5 text-2xs text-update hover:bg-update/10"
                          >
                            <RotateCcwIcon className="size-2.5" />
                            {gt("Retry")}
                          </button>
                        )}
                      </div>
                    </div>
                  </details>
                );
              })}
            </div>
          </div>
        ) : null,
      )}

      {batch.queued > 0 && (
        <div>
          <h3 className="my-3 px-1 font-medium tracking-wide text-muted-foreground">
            {gt("Queued")} ({batch.queued})
          </h3>
          <div className="rounded-xl border border-dashed border-border/70 bg-card/30 p-3">
            <div className="flex flex-wrap gap-1.5">
              {batch.queuedIndices.map((index) => (
                <span
                  key={index}
                  className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-background/70 px-2 py-1 font-mono text-2xs text-muted-foreground"
                >
                  <ClockIcon className="size-2.5" />
                  {formatFleetSlot(index)}
                </span>
              ))}
            </div>
            <p className="mt-2 text-2xs text-muted-foreground">
              {gt("Waiting for a concurrency slot to open.")}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

export function FleetBoardPanel({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const threadProjection = useQuietThreadProjection(threadRef)?.projection;
  const tasks = threadProjection?.subagents;
  const batches = swarmBatches(tasks ?? []);
  const shells = useQuietThreadShells();
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const startTurn = useAtomCommand(threadEnvironment.startTurn);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [retryingBatchId, setRetryingBatchId] = useState<string | null>(null);

  const threadsWithNestedChildren = (() => {
    const childIds = new Set<ThreadId>();
    for (const batch of batches) {
      for (const worker of batch.workers) {
        if (worker.childThreadId !== null) childIds.add(worker.childThreadId);
      }
    }
    const parentsWithChildren = new Set<ThreadId>();
    if (childIds.size === 0) return parentsWithChildren;
    for (const shell of shells) {
      if (
        shell.environmentId === threadRef.environmentId &&
        shell.lineage.relationshipToParent === "subagent" &&
        shell.lineage.parentThreadId !== null &&
        childIds.has(shell.lineage.parentThreadId)
      ) {
        parentsWithChildren.add(shell.lineage.parentThreadId);
      }
    }
    return parentsWithChildren;
  })();

  const stopTask = async (task: FleetMember) => {
    if (stoppingId !== null) return;
    setStoppingId(task.id);
    const result = await interruptTurn({
      environmentId: threadRef.environmentId,
      input: { threadId: task.threadId, subagentId: task.id },
    });
    setStoppingId(null);
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: gt("Could not stop subagent") });
    }
  };

  const stopBatch = async (batch: Batch) => {
    if (stoppingId !== null || batch.runningTasks.length === 0) return;
    setStoppingId(batch.id);
    const results = await Promise.all(
      batch.runningTasks.map((task) =>
        interruptTurn({
          environmentId: threadRef.environmentId,
          input: { threadId: task.threadId, subagentId: task.id },
        }),
      ),
    );
    setStoppingId(null);
    if (results.some((result) => result._tag === "Failure")) {
      toastManager.add({ type: "error", title: gt("Could not stop subagent") });
    }
  };

  const retryTasks = async (batchId: string, indices: readonly number[]) => {
    if (retryingBatchId !== null || !threadProjection || indices.length === 0) return;
    setRetryingBatchId(batchId);
    const indexList = indices.join(", ");
    const result = await startTurn({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: gt(
            "Retry failed Fleet tasks in batch {batchId} (botvis_swarm retryIndices=[{indices}]).",
            { batchId, indices: indexList },
          ),
          attachments: [],
        },
        ...(threadProjection.thread.modelSelection
          ? { modelSelection: threadProjection.thread.modelSelection }
          : {}),
        runtimeMode: threadProjection.thread.runtimeMode,
        interactionMode: threadProjection.thread.interactionMode,
      },
    });
    setRetryingBatchId(null);
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: gt("Could not retry Fleet tasks") });
    }
  };

  return batches.length ? (
    <FleetBoard
      environmentId={threadRef.environmentId}
      batches={batches}
      threadsWithNestedChildren={threadsWithNestedChildren}
      stoppingId={stoppingId}
      retryingBatchId={retryingBatchId}
      onStopTask={(task) => void stopTask(task)}
      onStopBatch={(batch) => void stopBatch(batch)}
      onRetryTasks={(batchId, indices) => void retryTasks(batchId, indices)}
    />
  ) : (
    <p className="p-5 text-sm text-muted-foreground">
      {gt("Enter /fleet and a goal to start a batch.")}
    </p>
  );
}
