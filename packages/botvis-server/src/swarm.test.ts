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
});
