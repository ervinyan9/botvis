import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { McpSchema, McpServer } from "effect/ai";
import {
  McpInvocationContext,
  type McpInvocationScope,
} from "../../../apps/server/src/mcp/McpInvocationContext.ts";
import { OrchestratorMcpService } from "../../../apps/server/src/mcp/OrchestratorMcpService.ts";
import { ThreadManagementService } from "../../../apps/server/src/orchestration-v2/ThreadManagementService.ts";
import { ProjectService } from "../../../apps/server/src/project/ProjectService.ts";
import { runSwarm } from "./swarm.ts";
import { BotvisMcpToolsLive, resolveCallerContext } from "./mcpTools.ts";
import { BotvisControlPlane, BotvisControlPlaneService } from "./runtime.ts";
import { fastForward, readBase } from "./swarmGit.ts";

const git = (cwd: string, ...args: string[]) =>
  NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
const commit = (cwd: string, text: string) => {
  NodeFS.writeFileSync(NodePath.join(cwd, "feature"), text + "\n");
  git(cwd, "add", "feature");
  git(cwd, "commit", "-m", text);
  return git(cwd, "rev-parse", "HEAD");
};
const init = (dir: string) => {
  git(dir, "init", "--initial-branch=main", "--template=");
  git(dir, "config", "user.email", "swarm@example.com");
  git(dir, "config", "user.name", "Swarm");
  return commit(dir, "base");
};

describe("Botvis Fleet", () => {
  it.live("dispatches research only inside a resolved Bot's managed projects", () =>
    Effect.gen(function* () {
      const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fleet-bot-"));
      const cp = new BotvisControlPlane({ dataDir: NodePath.join(tmp, "state") });
      try {
        cp.syncWorkspaceProjects(
          ["web", "api", "other"].map((name) => {
            const path = NodePath.join(tmp, name);
            NodeFS.mkdirSync(path);
            return { name, path };
          }),
        );
        const projects = cp.store.listProjects();
        const managed = projects.filter((p) => p.name !== "other");
        const threadId = ThreadId.make("host-thread:fleet");
        const providerInstanceId = ProviderInstanceId.make("codex");
        const scope: McpInvocationScope = {
          thread: { threadId, providerSessionId: "bot", providerInstanceId },
          client: undefined,
          environmentId: EnvironmentId.make("local"),
          capabilities: new Set(["orchestration"]),
          issuedAt: 1,
          requestNamespace: "bot",
        };
        const tasks: OrchestrationV2Subagent[] = [];
        const fixture = Layer.mergeAll(
          Layer.mock(ProjectService)({
            getById: () =>
              Effect.succeedSome({ id: "botvis-chat-project", workspaceRoot: tmp } as never),
            bootstrap: (input) =>
              Effect.succeed({ project: { ...input, id: input.projectId } } as never),
          }),
          Layer.mock(ThreadManagementService)({
            getThreadRecords: () =>
              Effect.succeed({
                thread: {
                  projectId: "botvis-chat-project",
                  lineage: {},
                  runtimeMode: "approval-required",
                },
                runs: [{ id: "bot-run", status: "running", providerInstanceId }],
                subagents: [...tasks],
              } as never),
          }),
          Layer.mock(OrchestratorMcpService)({
            delegateTask: (_, input, swarm) =>
              Effect.sync(() => {
                expect(input.isolation).toBe("shared");
                tasks.push({
                  swarm,
                  id: NodeId.make(input.title!),
                  status: "completed",
                  result: "SWARM_OK",
                } as OrchestrationV2Subagent);
                return { taskId: input.title } as never;
              }),
          }),
        );
        const call = (input: unknown) =>
          resolveCallerContext(cp, threadId).pipe(
            Effect.flatMap((caller) => runSwarm(cp, scope, caller, input)),
            Effect.provide(fixture),
          );
        const plan = (targets: typeof projects) => ({
          goal: "Inspect projects",
          tasks: targets.map((p) => ({
            title: p.name,
            task: "Inspect " + p.name,
            projectId: p.id,
            research: true,
          })),
        });
        expect((yield* Effect.flip(call(plan(managed)))).message).toContain("Bot");
        cp.createBot({
          name: "Fleet",
          tags: [threadId],
          autoOnboard: false,
          projectScope: { mode: "explicit", projectIds: managed.map((p) => p.id) },
        });
        expect((yield* Effect.flip(call(plan(projects)))).message).toContain("out-of-scope");
        expect(tasks).toHaveLength(0);
        yield* call(plan(managed));
        expect(tasks.map((t) => t.swarm?.projectName).sort()).toEqual(["api", "web"]);
        expect(yield* call({ swarmId: tasks[0]!.swarm!.id })).toMatchObject({ complete: true });
      } finally {
        cp.close();
        NodeFS.rmSync(tmp, { recursive: true, force: true });
      }
    }),
  );

  it.live(
    "integrates verified workers into the project thread's branch without overwriting edits or changing the main checkout",
    () =>
      Effect.gen(function* () {
        const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "swarm-"));
        const cp = new BotvisControlPlane({ dataDir: NodePath.join(tmp, "state") });
        try {
          const root = NodePath.join(tmp, "source");
          NodeFS.mkdirSync(root);
          const main = init(root);
          const cwd = NodePath.join(tmp, "parent");
          git(root, "worktree", "add", "-b", "topic", cwd);
          const base = commit(cwd, "thread change");
          const projectId = ProjectId.make("project");
          const providerInstanceId = ProviderInstanceId.make("codex");
          const scope: McpInvocationScope = {
            thread: {
              threadId: ThreadId.make("parent"),
              providerSessionId: "session",
              providerInstanceId,
            },
            client: undefined,
            environmentId: EnvironmentId.make("local"),
            capabilities: new Set(["orchestration", "worktree"]),
            issuedAt: 1,
            requestNamespace: "test",
          };
          const tasks: OrchestrationV2Subagent[] = [];
          const fixture = Layer.mergeAll(
            Layer.mock(ProjectService)({
              getById: () =>
                Effect.succeedSome({ id: projectId, title: "demo", workspaceRoot: root } as never),
            }),
            Layer.mock(ThreadManagementService)({
              getThreadRecords: () =>
                Effect.succeed({
                  thread: {
                    projectId,
                    worktreePath: cwd,
                    lineage: {},
                    runtimeMode: "full-access",
                  },
                  runs: [{ id: "run", status: "running", providerInstanceId }],
                  subagents: [...tasks],
                } as never),
              getThreadShell: (id) =>
                Effect.succeed({
                  projectId,
                  worktreePath: NodePath.join(tmp, id),
                  activeRunId: id === scope.thread?.threadId ? "run" : null,
                  archivedAt: null,
                  deletedAt: null,
                  providerInstanceId,
                  runtimeMode: "full-access",
                  interactionMode: "default",
                } as never),
              dispatch: (command) =>
                Effect.sync(() => {
                  if (command.type !== "swarm.outcome") throw new Error("Unexpected command");
                  const index = tasks.findIndex((t) => t.id === command.taskId);
                  const task = tasks[index]!;
                  tasks[index] = { ...task, swarm: { ...task.swarm!, outcome: command.outcome } };
                  return {} as never;
                }),
            }),
            Layer.mock(OrchestratorMcpService)({
              delegateTask: (_, input, swarm) =>
                Effect.sync(() => {
                  expect(input.isolation).toBe("worktree");
                  expect(swarm?.projectId).toBe(projectId);
                  expect(swarm?.branch).toBe("refs/heads/topic");
                  expect(swarm?.base).toBe(base);
                  const id = NodeId.make("worker-" + tasks.length);
                  const childThreadId = ThreadId.make(id);
                  git(cwd, "worktree", "add", "--detach", NodePath.join(tmp, id), base);
                  tasks.push({
                    id,
                    childThreadId,
                    title: input.title,
                    swarm,
                    status: "running",
                  } as OrchestrationV2Subagent);
                  return { taskId: id } as never;
                }),
            }),
          );
          const info = { name: "swarm-test", version: "1" };
          const protocolVersion = "2025-06-18";
          const client = McpSchema.McpServerClient.of({
            clientId: 1,
            clientInfo: info,
            protocolVersion,
            clientCapabilities: {},
            initializePayload: { protocolVersion, capabilities: {}, clientInfo: info },
            getClient: Effect.die("unused"),
          });
          const layer = BotvisMcpToolsLive.pipe(
            Layer.provideMerge(McpServer.McpServer.layer),
            Layer.provide(Layer.succeed(BotvisControlPlaneService, cp)),
            Layer.provide(fixture),
          );
          const call = (input: Record<string, unknown>) =>
            Effect.gen(function* () {
              const server = yield* McpServer.McpServer;
              const result = yield* server.callTool({ name: "botvis_swarm", arguments: input });
              const content = result.content[0];
              if (content?.type !== "text" || result.isError)
                throw new Error(JSON.stringify(content));
              return JSON.parse(content.text) as unknown;
            }).pipe(
              Effect.provideService(McpInvocationContext, scope),
              Effect.provideService(McpSchema.McpServerClient, client),
              Effect.provide(layer),
            );
          const plan = {
            goal: "combine",
            tasks: [
              { title: "one", task: "first" },
              { title: "two", task: "second", projectId },
            ],
          };
          yield* call(plan);
          yield* call(plan);
          expect(tasks).toHaveLength(2);
          const advance = call({ swarmId: tasks[0]!.swarm!.id });
          const finish = (n: number) => {
            tasks[n] = {
              ...tasks[n]!,
              status: "completed",
              result: "checks passed\nSWARM_OK " + git(tree(n), "rev-parse", "HEAD"),
            };
          };
          const tree = (n: number) => NodePath.join(tmp, tasks[n]!.id);
          const one = commit(tree(0), "one");
          finish(0);
          expect(yield* advance).toMatchObject({ pending: ["two"] });
          expect(tasks).toHaveLength(2);
          const two = commit(tree(1), "two");
          finish(1);
          yield* advance;
          expect(tasks[2]?.swarm?.role).toBe("integration");
          git(tree(2), "merge", "--ff-only", one);
          finish(2);
          expect(yield* advance).toMatchObject({ complete: false });
          expect(git(cwd, "rev-parse", "HEAD")).toBe(base);
          expect(() => git(tree(2), "merge", "--no-edit", two)).toThrow();
          const combined = commit(tree(2), "one and two");
          expect(yield* advance).toMatchObject({ complete: false });
          finish(2);
          NodeFS.writeFileSync(NodePath.join(cwd, "feature"), "local");
          expect(yield* advance).toMatchObject({ complete: false });
          expect(NodeFS.readFileSync(NodePath.join(cwd, "feature"), "utf8")).toBe("local");
          git(cwd, "restore", "feature");
          expect(yield* advance).toMatchObject({ complete: true });
          expect(yield* advance).toMatchObject({ complete: true });
          expect(git(cwd, "rev-parse", "HEAD")).toBe(combined);
          expect(git(root, "rev-parse", "HEAD")).toBe(main);
          expect(git(root, "status", "--porcelain")).toBe("");
          expect(tasks).toHaveLength(3);
          const expected = yield* readBase(cwd);
          git(cwd, "switch", "-c", "another");
          expect(yield* Effect.flip(fastForward(cwd, expected, combined))).toMatchObject({
            message: expect.stringContaining("branch changed"),
          });
        } finally {
          cp.close();
          NodeFS.rmSync(tmp, { recursive: true, force: true });
        }
      }),
  );

  it.live(
    "fast-merges disjoint zero-conflict worker commits directly without launching an integration agent",
    () =>
      Effect.gen(function* () {
        const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "swarm-fast-"));
        const cp = new BotvisControlPlane({ dataDir: NodePath.join(tmp, "state") });
        try {
          const root = NodePath.join(tmp, "source");
          NodeFS.mkdirSync(root);
          const main = init(root);
          const cwd = NodePath.join(tmp, "parent");
          git(root, "worktree", "add", "-b", "topic", cwd);
          const base = commit(cwd, "base topic");
          const projectId = ProjectId.make("project-fast");
          const providerInstanceId = ProviderInstanceId.make("codex");
          const scope: McpInvocationScope = {
            thread: {
              threadId: ThreadId.make("parent-fast"),
              providerSessionId: "session-fast",
              providerInstanceId,
            },
            client: undefined,
            environmentId: EnvironmentId.make("local"),
            capabilities: new Set(["orchestration", "worktree"]),
            issuedAt: 1,
            requestNamespace: "fast",
          };
          const tasks: OrchestrationV2Subagent[] = [];
          const fixture = Layer.mergeAll(
            Layer.mock(ProjectService)({
              getById: () =>
                Effect.succeedSome({ id: projectId, title: "demo", workspaceRoot: root } as never),
            }),
            Layer.mock(ThreadManagementService)({
              getThreadRecords: () =>
                Effect.succeed({
                  thread: {
                    projectId,
                    worktreePath: cwd,
                    lineage: {},
                    runtimeMode: "full-access",
                  },
                  runs: [{ id: "run-fast", status: "running", providerInstanceId }],
                  subagents: [...tasks],
                } as never),
              getThreadShell: (id) =>
                Effect.succeed({
                  projectId,
                  worktreePath: NodePath.join(tmp, id),
                  activeRunId: id === scope.thread?.threadId ? "run-fast" : null,
                  archivedAt: null,
                  deletedAt: null,
                  providerInstanceId,
                  runtimeMode: "full-access",
                  interactionMode: "default",
                } as never),
              dispatch: (command) =>
                Effect.sync(() => {
                  if (command.type !== "swarm.outcome") throw new Error("Unexpected command");
                  const index = tasks.findIndex((t) => t.id === command.taskId);
                  const task = tasks[index]!;
                  tasks[index] = { ...task, swarm: { ...task.swarm!, outcome: command.outcome } };
                  return {} as never;
                }),
            }),
            Layer.mock(OrchestratorMcpService)({
              delegateTask: (_, input, swarm) =>
                Effect.sync(() => {
                  const id = NodeId.make("fast-worker-" + tasks.length);
                  const childThreadId = ThreadId.make(id);
                  git(cwd, "worktree", "add", "--detach", NodePath.join(tmp, id), base);
                  tasks.push({
                    id,
                    childThreadId,
                    title: input.title,
                    swarm,
                    status: "running",
                  } as OrchestrationV2Subagent);
                  return { taskId: id } as never;
                }),
            }),
          );
          const caller = {
            threadId: scope.thread!.threadId,
            botId: null,
            conversationId: null,
            parentTaskId: null,
            projectId,
            workspaceRoot: cwd,
            isProjectThread: true,
          };
          const call = (input: unknown) =>
            runSwarm(cp, scope, caller, input).pipe(Effect.provide(fixture));

          const launched = (yield* call({
            goal: "Disjoint parallel fixes",
            tasks: [
              { title: "Add alpha", task: "Create alpha.txt" },
              { title: "Add beta", task: "Create beta.txt" },
            ],
          })) as Record<string, unknown>;
          const swarmId = String(launched.swarmId);
          expect(tasks).toHaveLength(2);

          const commitFile = (treeDir: string, fileName: string, body: string) => {
            NodeFS.writeFileSync(NodePath.join(treeDir, fileName), body + "\n");
            git(treeDir, "add", fileName);
            git(treeDir, "commit", "-m", `add ${fileName}`);
            return git(treeDir, "rev-parse", "HEAD");
          };
          const commitA = commitFile(NodePath.join(tmp, tasks[0]!.id), "alpha.txt", "alpha");
          const commitB = commitFile(NodePath.join(tmp, tasks[1]!.id), "beta.txt", "beta");
          tasks[0] = { ...tasks[0]!, status: "completed", result: `ok\nSWARM_OK ${commitA}` };
          tasks[1] = { ...tasks[1]!, status: "completed", result: `ok\nSWARM_OK ${commitB}` };

          const result = (yield* call({ swarmId })) as {
            readonly complete?: boolean;
            readonly projects?: ReadonlyArray<{
              readonly fastMerged?: boolean;
              readonly merged?: string;
            }>;
          };
          expect(result.complete).toBe(true);
          expect(result.projects?.[0]?.fastMerged).toBe(true);
          // No 3rd integration agent was spawned.
          expect(tasks).toHaveLength(2);
          expect(tasks.every((t) => t.swarm?.outcome?.status === "merged")).toBe(true);
          expect(NodeFS.readFileSync(NodePath.join(cwd, "alpha.txt"), "utf8").trim()).toBe("alpha");
          expect(NodeFS.readFileSync(NodePath.join(cwd, "beta.txt"), "utf8").trim()).toBe("beta");
          const mergedHead = git(cwd, "rev-parse", "HEAD");
          expect(mergedHead).toBe(result.projects?.[0]?.merged);
          // Both worker commits are ancestors of the fast-merged HEAD; main checkout untouched.
          git(cwd, "merge-base", "--is-ancestor", commitA, mergedHead);
          git(cwd, "merge-base", "--is-ancestor", commitB, mergedHead);
          expect(git(root, "rev-parse", "HEAD")).toBe(main);

          // Idempotent repeat advance stays complete without spawning integration.
          const repeat = (yield* call({ swarmId })) as { readonly complete?: boolean };
          expect(repeat.complete).toBe(true);
          expect(tasks).toHaveLength(2);
        } finally {
          cp.close();
          NodeFS.rmSync(tmp, { recursive: true, force: true });
        }
      }),
  );

  it.live("queues overflow tasks by maxConcurrency and promotes slots as workers finish", () =>
    Effect.gen(function* () {
      const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fleet-queue-"));
      const cp = new BotvisControlPlane({ dataDir: NodePath.join(tmp, "state") });
      try {
        const projectId = ProjectId.make("project-queue");
        const threadId = ThreadId.make("parent-queue");
        const providerInstanceId = ProviderInstanceId.make("codex");
        const scope: McpInvocationScope = {
          thread: { threadId, providerSessionId: "s1", providerInstanceId },
          client: undefined,
          environmentId: EnvironmentId.make("local"),
          capabilities: new Set(["orchestration"]),
          issuedAt: 1,
          requestNamespace: "queue",
        };
        const tasks: OrchestrationV2Subagent[] = [];
        const fixture = Layer.mergeAll(
          Layer.mock(ProjectService)({
            getById: () =>
              Effect.succeedSome({ id: projectId, title: "demo", workspaceRoot: tmp } as never),
          }),
          Layer.mock(ThreadManagementService)({
            getThreadRecords: () =>
              Effect.succeed({
                thread: {
                  projectId,
                  lineage: {},
                  runtimeMode: "full-access",
                },
                runs: [{ id: "run-q", status: "running", providerInstanceId }],
                subagents: [...tasks],
              } as never),
          }),
          Layer.mock(OrchestratorMcpService)({
            delegateTask: (_, input, swarm) =>
              Effect.sync(() => {
                const id = NodeId.make(`q-${swarm!.index}-r${swarm!.attempt ?? 0}`);
                tasks.push({
                  id,
                  childThreadId: ThreadId.make(id),
                  title: input.title,
                  prompt: input.task,
                  swarm,
                  status: "running",
                  result: null,
                } as OrchestrationV2Subagent);
                return { taskId: id } as never;
              }),
          }),
        );
        const caller = {
          threadId,
          botId: null,
          conversationId: null,
          parentTaskId: null,
          projectId,
          workspaceRoot: tmp,
          isProjectThread: true,
        };
        const call = (input: unknown) =>
          runSwarm(cp, scope, caller, input).pipe(Effect.provide(fixture));

        const launched = (yield* call({
          goal: "Audit 5 shards",
          maxConcurrency: 2,
          tasks: Array.from({ length: 5 }, (_, i) => ({
            title: `Shard ${i + 1}`,
            task: `Inspect shard ${i + 1}`,
            research: true,
          })),
        })) as Record<string, unknown>;

        expect(tasks).toHaveLength(2);
        expect(launched).toMatchObject({ depth: 1, maxConcurrency: 2, queuedCount: 3 });
        const swarmId = String(launched.swarmId);

        // Finish shard 0 -> promotes shard 2
        tasks[0] = { ...tasks[0]!, status: "completed", result: "ok\nSWARM_OK" };
        const step1 = (yield* call({ swarmId })) as Record<string, unknown>;
        expect(tasks).toHaveLength(3);
        expect(tasks[2]?.swarm?.index).toBe(2);
        expect(step1).toMatchObject({ queuedCount: 2 });

        // Finish shards 1 and 2 -> promotes shards 3 and 4
        tasks[1] = { ...tasks[1]!, status: "completed", result: "ok\nSWARM_OK" };
        tasks[2] = { ...tasks[2]!, status: "completed", result: "ok\nSWARM_OK" };
        const step2 = (yield* call({ swarmId })) as Record<string, unknown>;
        expect(tasks).toHaveLength(5);
        expect(step2.queuedCount).toBeUndefined();

        // Finish shards 3 and 4 -> complete
        tasks[3] = { ...tasks[3]!, status: "completed", result: "ok\nSWARM_OK" };
        tasks[4] = { ...tasks[4]!, status: "completed", result: "ok\nSWARM_OK" };
        expect(yield* call({ swarmId })).toMatchObject({ complete: true });
      } finally {
        cp.close();
        NodeFS.rmSync(tmp, { recursive: true, force: true });
      }
    }),
  );

  it.live("auto-retries transient failures once, then supports targeted manual retries", () =>
    Effect.gen(function* () {
      const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fleet-retry-"));
      const cp = new BotvisControlPlane({ dataDir: NodePath.join(tmp, "state") });
      try {
        const projectId = ProjectId.make("project-retry");
        const threadId = ThreadId.make("parent-retry");
        const providerInstanceId = ProviderInstanceId.make("codex");
        const scope: McpInvocationScope = {
          thread: { threadId, providerSessionId: "s1", providerInstanceId },
          client: undefined,
          environmentId: EnvironmentId.make("local"),
          capabilities: new Set(["orchestration"]),
          issuedAt: 1,
          requestNamespace: "retry",
        };
        const tasks: OrchestrationV2Subagent[] = [];
        const requestIds: string[] = [];
        const fixture = Layer.mergeAll(
          Layer.mock(ProjectService)({
            getById: () =>
              Effect.succeedSome({ id: projectId, title: "demo", workspaceRoot: tmp } as never),
          }),
          Layer.mock(ThreadManagementService)({
            getThreadRecords: () =>
              Effect.succeed({
                thread: {
                  projectId,
                  lineage: {},
                  runtimeMode: "full-access",
                },
                runs: [{ id: "run-r", status: "running", providerInstanceId }],
                subagents: [...tasks],
              } as never),
            dispatch: (command) =>
              Effect.sync(() => {
                if (command.type === "swarm.outcome") {
                  const idx = tasks.findIndex((t) => t.id === command.taskId);
                  if (idx >= 0) {
                    tasks[idx] = {
                      ...tasks[idx]!,
                      swarm: { ...tasks[idx]!.swarm!, outcome: command.outcome },
                    };
                  }
                }
                return {} as never;
              }),
          }),
          Layer.mock(OrchestratorMcpService)({
            delegateTask: (_, input, swarm) =>
              Effect.sync(() => {
                requestIds.push(input.clientRequestId ?? "");
                const id = NodeId.make(`r-${swarm!.index}-a${swarm!.attempt ?? 0}`);
                tasks.push({
                  id,
                  childThreadId: ThreadId.make(id),
                  title: input.title,
                  prompt: input.task,
                  swarm,
                  status: "running",
                  result: null,
                } as OrchestrationV2Subagent);
                return { taskId: id } as never;
              }),
          }),
        );
        const caller = {
          threadId,
          botId: null,
          conversationId: null,
          parentTaskId: null,
          projectId,
          workspaceRoot: tmp,
          isProjectThread: true,
        };
        const call = (input: unknown) =>
          runSwarm(cp, scope, caller, input).pipe(Effect.provide(fixture));

        const launched = (yield* call({
          goal: "Process items",
          tasks: [
            { title: "Batch A", task: "Run A", research: true },
            { title: "Batch B", task: "Run B", research: true },
          ],
        })) as Record<string, unknown>;
        const swarmId = String(launched.swarmId);

        // Slot 0 completes, slot 1 crashes transiently
        tasks[0] = { ...tasks[0]!, status: "completed", result: "done\nSWARM_OK" };
        tasks[1] = { ...tasks[1]!, status: "failed", result: "rate limit 429" };

        // Advance triggers automatic retry #1 for slot 1
        const autoStep = (yield* call({ swarmId })) as Record<string, unknown>;
        expect(autoStep).toMatchObject({
          autoRetried: [{ index: 1, title: "Batch B", attempt: 1 }],
        });
        expect(tasks).toHaveLength(3);
        expect(tasks[2]?.swarm?.attempt).toBe(1);
        expect(requestIds[2]).toContain("-r1");

        // Attempt 1 also fails -> returns blocked with retryableIndices instead of infinite loop
        tasks[2] = { ...tasks[2]!, status: "failed", result: "timeout" };
        const blocked = (yield* call({ swarmId })) as Record<string, unknown>;
        expect(blocked).toMatchObject({ retryableIndices: [1] });

        // Manual retry of slot 1 -> dispatches attempt 2
        const manualStep = (yield* call({ swarmId, retryIndices: [1] })) as Record<string, unknown>;
        expect(tasks).toHaveLength(4);
        expect(tasks[3]?.swarm?.attempt).toBe(2);
        expect(requestIds[3]).toContain("-r2");
        expect(manualStep).toMatchObject({ pending: ["Batch B"] });

        // Attempt 2 succeeds -> batch completes
        tasks[3] = { ...tasks[3]!, status: "completed", result: "recovered\nSWARM_OK" };
        expect(yield* call({ swarmId })).toMatchObject({ complete: true });
      } finally {
        cp.close();
        NodeFS.rmSync(tmp, { recursive: true, force: true });
      }
    }),
  );

  it.live(
    "allows one-level research fission from L1 subagents and blocks depth-2 or worktree fission",
    () =>
      Effect.gen(function* () {
        const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fleet-depth-"));
        const cp = new BotvisControlPlane({ dataDir: NodePath.join(tmp, "state") });
        try {
          const projectId = ProjectId.make("project-depth");
          const rootThreadId = ThreadId.make("root-thread");
          const l1ThreadId = ThreadId.make("l1-thread");
          const l2ThreadId = ThreadId.make("l2-thread");
          const providerInstanceId = ProviderInstanceId.make("codex");

          const l2Tasks: OrchestrationV2Subagent[] = [];
          const l1Record: OrchestrationV2Subagent = {
            id: NodeId.make("l1-node"),
            childThreadId: l1ThreadId,
            title: "L1 Shard",
            status: "running",
            swarm: {
              id: "root-swarm",
              goal: "Root audit",
              count: 2,
              index: 0,
              projectId,
              projectName: "demo",
              role: "research",
              base: "",
              branch: "",
              checkoutKey: "ck",
              depth: 1,
            },
          } as OrchestrationV2Subagent;

          const fixture = Layer.mergeAll(
            Layer.mock(ProjectService)({
              getById: () =>
                Effect.succeedSome({ id: projectId, title: "demo", workspaceRoot: tmp } as never),
            }),
            Layer.mock(ThreadManagementService)({
              getThreadRecords: (tid) => {
                if (tid === rootThreadId) {
                  return Effect.succeed({
                    thread: {
                      projectId,
                      lineage: { rootThreadId, parentThreadId: null, relationshipToParent: null },
                      runtimeMode: "full-access",
                    },
                    runs: [{ id: "root-run", status: "running", providerInstanceId }],
                    subagents: [l1Record],
                  } as never);
                }
                if (tid === l1ThreadId) {
                  return Effect.succeed({
                    thread: {
                      projectId,
                      lineage: {
                        rootThreadId,
                        parentThreadId: rootThreadId,
                        relationshipToParent: "subagent",
                      },
                      runtimeMode: "full-access",
                    },
                    runs: [{ id: "l1-run", status: "running", providerInstanceId }],
                    subagents: [...l2Tasks],
                  } as never);
                }
                return Effect.succeed({
                  thread: {
                    projectId,
                    lineage: {
                      rootThreadId,
                      parentThreadId: l1ThreadId,
                      relationshipToParent: "subagent",
                    },
                    runtimeMode: "full-access",
                  },
                  runs: [{ id: "l2-run", status: "running", providerInstanceId }],
                  subagents: [],
                } as never);
              },
            }),
            Layer.mock(OrchestratorMcpService)({
              delegateTask: (_, input, swarm) =>
                Effect.sync(() => {
                  const id = NodeId.make(`l2-${swarm!.index}`);
                  l2Tasks.push({
                    id,
                    childThreadId: swarm!.index === 0 ? l2ThreadId : ThreadId.make(id),
                    title: input.title,
                    prompt: input.task,
                    swarm,
                    status: "completed",
                    result: "SWARM_OK",
                  } as OrchestrationV2Subagent);
                  return { taskId: id } as never;
                }),
            }),
          );

          const makeScope = (tid: ThreadId, subagent: boolean): McpInvocationScope => ({
            thread: { threadId: tid, providerSessionId: tid, providerInstanceId, subagent },
            client: undefined,
            environmentId: EnvironmentId.make("local"),
            capabilities: new Set(["orchestration", "worktree"]),
            issuedAt: 1,
            requestNamespace: tid,
          });
          const callerFor = (tid: ThreadId) => ({
            threadId: tid,
            botId: null,
            conversationId: null,
            parentTaskId: null,
            projectId,
            workspaceRoot: tmp,
            isProjectThread: true,
          });

          // L1 attempting file-editing worktree fission is rejected
          const editErr = yield* Effect.flip(
            runSwarm(cp, makeScope(l1ThreadId, true), callerFor(l1ThreadId), {
              goal: "Edit files from L1",
              tasks: [
                { title: "Edit A", task: "Change A", research: false },
                { title: "Edit B", task: "Change B", research: false },
              ],
            }).pipe(Effect.provide(fixture)),
          );
          expect(editErr.message).toContain("research: true");

          // L1 spawning research L2 batch succeeds with depth 2 and parentSwarmId
          const l2Launch = (yield* runSwarm(
            cp,
            makeScope(l1ThreadId, true),
            callerFor(l1ThreadId),
            {
              goal: "Fan out sub-batches",
              tasks: [
                { title: "Sub 1", task: "Check sub 1", research: true },
                { title: "Sub 2", task: "Check sub 2", research: true },
              ],
            },
          ).pipe(Effect.provide(fixture))) as Record<string, unknown>;
          expect(l2Launch).toMatchObject({ depth: 2 });
          expect(l2Tasks).toHaveLength(2);
          expect(l2Tasks[0]?.swarm?.depth).toBe(2);
          expect(l2Tasks[0]?.swarm?.parentSwarmId).toBe("root-swarm");
          expect(l2Tasks[0]?.prompt).toContain("Do not delegate");

          // L2 attempting to spawn L3 is hard rejected
          const depthErr = yield* Effect.flip(
            runSwarm(cp, makeScope(l2ThreadId, true), callerFor(l2ThreadId), {
              goal: "Illegal L3",
              tasks: [
                { title: "L3 A", task: "A", research: true },
                { title: "L3 B", task: "B", research: true },
              ],
            }).pipe(Effect.provide(fixture)),
          );
          expect(depthErr.message).toContain("nesting limit");
        } finally {
          cp.close();
          NodeFS.rmSync(tmp, { recursive: true, force: true });
        }
      }),
  );
});
