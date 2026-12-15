// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import {
  swarmVerifiedResult,
  TrimmedNonEmptyString,
  CommandId,
  ProjectId,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import { ValidationError } from "./errors.ts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { McpInvocationScope } from "../../../apps/server/src/mcp/McpInvocationContext.ts";
import { OrchestratorMcpService } from "../../../apps/server/src/mcp/OrchestratorMcpService.ts";
import {
  ThreadManagementService,
  latestActiveRun,
} from "../../../apps/server/src/orchestration-v2/ThreadManagementService.ts";
import { ProjectService } from "../../../apps/server/src/project/ProjectService.ts";
import type { BotvisCallerContext } from "./mcpTools.ts";
import type { BotvisControlPlane } from "./runtime.ts";
import { fastForward, readBase, readContribution } from "./swarmGit.ts";

type Assignment = NonNullable<OrchestrationV2Subagent["swarm"]>;
type Member = OrchestrationV2Subagent & { readonly swarm: Assignment };
const label = TrimmedNonEmptyString.check(Schema.isMaxLength(160));
export const SwarmInput = Schema.Struct({
  swarmId: Schema.optionalKey(label),
  goal: Schema.optionalKey(label),
  tasks: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        title: label,
        task: TrimmedNonEmptyString.check(Schema.isMaxLength(12000)),
        projectId: Schema.optionalKey(label),
        research: Schema.optionalKey(Schema.Boolean),
      }),
    ).check(Schema.isMinLength(2), Schema.isMaxLength(6)),
  ),
});

const decodeSwarm = Schema.decodeUnknownEffect(SwarmInput);
const digest = (value: string) =>
  NodeCrypto.createHash("sha256").update(value).digest("hex").slice(0, 24);
const fail = (message: string) => Effect.fail(new ValidationError(message));
const next =
  "Completion wakes this thread. On each wake call botvis_swarm with only swarmId. Do not poll or report success until complete.";

export const runSwarm = Effect.fn("Botvis.runSwarm")(function* (
  cp: BotvisControlPlane,
  scope: McpInvocationScope,
  caller: BotvisCallerContext,
  raw: unknown,
) {
  const input = yield* decodeSwarm(raw);
  if (!scope.thread || scope.thread.subagent || !scope.capabilities.has("orchestration")) {
    return yield* fail("Fleet requires an orchestration-enabled parent thread.");
  }
  const parentThreadId = scope.thread.threadId;
  const threads = yield* ThreadManagementService;
  const projects = yield* ProjectService;
  const orchestrator = yield* OrchestratorMcpService;
  const records = yield* threads.getThreadRecords(parentThreadId, ["runs", "subagents"]);
  const parent = records.thread;
  const run = latestActiveRun(records);
  if (
    !run ||
    run.providerInstanceId !== scope.thread.providerInstanceId ||
    parent.lineage.relationshipToParent === "subagent" ||
    parent.interactionMode === "plan"
  ) {
    return yield* fail("Start Fleet from an active parent in execution mode.");
  }
  const bot = caller.botId ? cp.store.getBot(caller.botId) : null;
  if (
    caller.botId
      ? !bot?.enabled
      : !caller.isProjectThread || parent.projectId === "botvis-chat-project"
  ) {
    return yield* fail("Fleet requires an enabled Bot or an active project thread.");
  }
  const allowed = bot
    ? cp.store.resolveBotManagedProjects(bot).filter((p) => p.status === "active")
    : null;
  const current = yield* projects.getById(parent.projectId);
  if (Option.isNone(current)) return yield* fail("Current project unavailable.");
  const rootOf = (project: { id: ProjectId; workspaceRoot: string }) =>
    project.id === parent.projectId
      ? (parent.worktreePath ?? project.workspaceRoot)
      : project.workspaceRoot;
  const swarmId = input.swarmId ?? digest(parentThreadId + ":" + run.id);
  const members = records.subagents.filter((task): task is Member => task.swarm?.id === swarmId);
  const modifiesFiles =
    input.tasks?.some((item) => !item.research) || members.some((m) => m.swarm.role !== "research");
  if (
    modifiesFiles &&
    (!scope.capabilities.has("worktree") || parent.runtimeMode !== "full-access")
  ) {
    return yield* fail(
      "Automatic worktree integration requires worktree access and a full-access parent. No permissions were changed.",
    );
  }
  const dispatch = Effect.fn("Swarm.dispatch")(function* (
    assignment: Assignment,
    title: string,
    task: string,
  ) {
    return yield* orchestrator.delegateTask(
      scope,
      {
        clientRequestId: `swarm-${assignment.id}-${assignment.role}-${assignment.index}`,
        mode: "async",
        isolation: assignment.role === "research" ? "shared" : "worktree",
        title,
        task,
      },
      assignment,
    );
  });

  if (!input.swarmId) {
    const { goal, tasks } = input;
    if (!goal || !tasks) return yield* fail("Provide goal and 2-6 independent tasks.");
    if (members.length) return { swarmId, next, existing: members.map((m) => m.id) };
    const targets = new Map<string, typeof current.value>();
    if (!bot) {
      targets.set("", current.value);
      targets.set(parent.projectId, current.value);
      if (caller.projectId) targets.set(caller.projectId, current.value);
    }
    const seen = new Set<string>();
    const bases = new Map<ProjectId, { base: string; branch: string }>();
    const plan = [];
    for (const [index, item] of tasks.entries()) {
      const id = item.projectId ?? "";
      let project = targets.get(id);
      if (!project) {
        if (!id) return yield* fail("Select a managed projectId for every Bot task.");
        const target = allowed ? allowed.find((p) => p.id === id) : cp.store.getProject(id);
        if (!target || target.status !== "active")
          return yield* fail(`Unknown or out-of-scope project ${id}. Use botvis_list_projects.`);
        project = (yield* projects.bootstrap({
          commandId: CommandId.make(`botvis:task-project:${target.id}`),
          projectId: ProjectId.make(`botvis-proj-${target.id}`),
          title: target.name,
          workspaceRoot: target.realPath,
        })).project;
        targets.set(id, project);
      }
      const key = JSON.stringify([project.id, item.task]);
      if (seen.has(key)) return yield* fail("Duplicate task.");
      seen.add(key);
      if (!item.research && !bases.has(project.id))
        bases.set(project.id, yield* readBase(rootOf(project)));
      const assignment: Assignment = {
        id: swarmId,
        goal,
        index,
        count: tasks.length,
        projectId: project.id,
        projectName: project.title,
        checkoutKey: digest(rootOf(project)),
        role: item.research ? "research" : "worker",
        ...(bases.get(project.id) ?? { base: "", branch: "" }),
      };
      const instructions = item.research
        ? "Research only. Do not change any files or state."
        : "Edit only your isolated checkout. Run focused tests and commit your own changes locally. Do not merge or push.";
      plan.push({
        assignment,
        title: item.title,
        task: `Fleet assignment. Do not delegate. ${instructions} Report evidence. End with ${item.research ? "SWARM_OK" : "SWARM_OK <full HEAD commit hash from git rev-parse HEAD>"} on a separate line only if fully successful, otherwise report the blocker.\n\n${item.task}`,
      });
    }
    const children = yield* Effect.forEach(
      plan,
      (item) =>
        dispatch(item.assignment, item.title, item.task).pipe(
          Effect.catch((error) => Effect.succeed({ error: error.message, title: item.title })),
        ),
      { concurrency: 6 },
    );
    if (children.every((child) => "error" in child)) {
      return yield* fail(children.map((child) => child.error).join("\n"));
    }
    return { swarmId, children, next };
  }

  if (input.tasks || input.goal || !members.length)
    return yield* fail("Pass only a known swarmId for this thread.");
  const workers = members
    .filter((m) => m.swarm.role !== "integration")
    .sort((a, b) => a.swarm.index - b.swarm.index);
  const first = workers[0];
  const pending = members.filter((m) =>
    ["pending", "running", "waiting", "idle"].includes(m.status),
  );
  if (pending.length) return { swarmId, pending: pending.map((m) => m.title), next };
  const record = Effect.fn("Swarm.record")(function* (
    member: Member,
    status: "merged" | "blocked",
    detail: string,
  ) {
    if (member.swarm.outcome?.status === status && member.swarm.outcome.detail === detail) return;
    yield* threads.dispatch({
      type: "swarm.outcome",
      parentThreadId,
      taskId: member.id,
      commandId: CommandId.make(`swarm:${member.id}:${digest(status + detail)}`),
      outcome: { status, detail },
    });
  });
  if (!first || workers.length !== first.swarm.count) {
    const detail = "Incomplete dispatch. No integration allowed. Review the launch errors.";
    if (first) yield* record(first, "blocked", detail);
    return yield* fail(detail);
  }
  const unsuccessful = members.filter((m) => !swarmVerifiedResult(m));
  if (unsuccessful.length) {
    for (const task of unsuccessful)
      yield* record(task, "blocked", "Missing successful completion or verification.");
    return {
      swarmId,
      blocked: unsuccessful.map((m) => ({ taskId: m.id, status: m.status, result: m.result })),
    };
  }
  const contribution = Effect.fn("Swarm.contribution")(function* (
    member: Member,
    required: string[] = [],
  ) {
    const child = member.childThreadId ? yield* threads.getThreadShell(member.childThreadId) : null;
    if (!child?.worktreePath || child.projectId !== member.swarm.projectId || child.activeRunId) {
      return yield* fail(`Missing or busy worktree for ${member.title}.`);
    }
    const head = yield* readContribution(child.worktreePath, member.swarm.base, required);
    if (head !== swarmVerifiedResult(member))
      return yield* fail("Worktree changed since verification.");
    return head;
  });
  const groups = Map.groupBy(
    workers.filter((m) => m.swarm.role === "worker"),
    (m) => m.swarm.projectId,
  );
  const results = [];
  for (const [projectId, group] of groups) {
    const lead = group[0]!;
    const integration = members.find(
      (m) => m.swarm.projectId === projectId && m.swarm.role === "integration",
    );
    if (integration?.swarm.outcome?.status === "merged") {
      results.push({ projectId, merged: integration.swarm.outcome.detail });
      continue;
    }
    const result = yield* Effect.gen(function* () {
      const project = yield* projects.getById(projectId);
      if (
        Option.isNone(project) ||
        (allowed && !allowed.some((p) => p.realPath === project.value.workspaceRoot))
      ) {
        return yield* fail("Target project unavailable or outside Bot scope.");
      }
      if (digest(rootOf(project.value)) !== lead.swarm.checkoutKey)
        return yield* fail("Target checkout changed since dispatch.");
      const commits = yield* Effect.forEach(group, (m) => contribution(m));
      if (!integration) {
        const { outcome: _outcome, ...assignment } = lead.swarm;
        const task = yield* dispatch(
          { ...assignment, role: "integration" },
          `Merge · ${lead.swarm.projectName}`,
          `Fleet integration for ${lead.swarm.goal}. Work only in this isolated checkout. Do not delegate, push or change another checkout. Merge each of these commits in order with git merge --no-edit: ${commits.join(", ")}. Resolve conflicts preserving all intended changes, stage only resolved files and finish each merge. If ambiguous, stop and explain. Review the combined diff, run relevant tests, fix regressions and commit fixes. Report evidence. End with SWARM_OK <full HEAD commit hash from git rev-parse HEAD> on its own line only if all merges and verification passed.`,
        );
        return { projectId, integrating: task.taskId };
      }
      const head = yield* contribution(integration, commits);
      const merged = yield* fastForward(rootOf(project.value), lead.swarm, head);
      yield* record(integration, "merged", merged);
      return { projectId, merged };
    }).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          yield* record(integration ?? lead, "blocked", error.message);
          return { projectId, blocked: error.message };
        }),
      ),
    );
    results.push(result);
  }
  return {
    swarmId,
    projects: results,
    ...(results.some((r) => "integrating" in r)
      ? { next }
      : { complete: results.every((r) => "merged" in r) }),
  };
});
