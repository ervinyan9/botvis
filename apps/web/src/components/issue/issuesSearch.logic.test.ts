import { describe, expect, it } from "vite-plus/test";

import type { HeldIssuePage } from "@t3tools/client-runtime/issue-list";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, IssueTrackerKind, ProjectId } from "@t3tools/contracts";

import {
  issueFilterProjects,
  issueListTargets,
  issuesSearchFromUrl,
  issueTrackerProjectChips,
  resolveIssueRowProjectMeta,
  toggleSoloIssueProjectFilter,
} from "./issuesSearch.logic";

describe("issuesSearchFromUrl", () => {
  it("replaces a malformed filter instead of letting the raw value through", () => {
    // The router lays the validated keys over the raw search, so a key left out keeps its raw value.
    const raw = { label: true, order: "oldest", assignee: "   ", host: true };
    const search = { ...raw, ...issuesSearchFromUrl(raw) };
    expect(search.host).toBeUndefined();
    expect(search.label).toBeUndefined();
    expect(search.assignee).toBeUndefined();
    expect(search.order).toBeUndefined();
    expect(issuesSearchFromUrl({ label: "bug" }).label).toEqual(["bug"]);
    expect(issuesSearchFromUrl({ label: ["bug", " ui "], order: "created" })).toMatchObject({
      label: ["bug", "ui"],
      order: "created",
    });
    expect(
      issuesSearchFromUrl({ hideProjects: [["env", "web"], ["env"], "api", ["env", 3]] })
        .hideProjects,
    ).toEqual([
      ["env", "web"],
      ["env", "3"],
    ]);
  });
});

describe("issueListTargets", () => {
  it("leaves hidden projects out and skips an environment with every project hidden", () => {
    const laptop = EnvironmentId.make("laptop");
    const vps = EnvironmentId.make("vps");
    const projects = [
      { environmentId: laptop, id: ProjectId.make("web") },
      { environmentId: laptop, id: ProjectId.make("api") },
      { environmentId: vps, id: ProjectId.make("docs") },
    ];
    const input = { state: "open" } as const;
    const hidden = [
      [laptop, ProjectId.make("api")],
      [laptop, ProjectId.make("removed")],
      [vps, ProjectId.make("docs")],
    ] as const;
    expect(issueListTargets([laptop, vps], projects, hidden, input)).toEqual([
      { environmentId: laptop, input: { state: "open", excludeProjectIds: ["api"] } },
    ]);
    // Before the project list loads, the saved choice still leaves its projects out.
    expect(issueListTargets([laptop, vps], [], hidden, input)).toEqual([
      { environmentId: laptop, input: { state: "open", excludeProjectIds: ["api", "removed"] } },
      { environmentId: vps, input: { state: "open", excludeProjectIds: ["docs"] } },
    ]);
    expect(issueListTargets([laptop, vps], projects, undefined, input)).toEqual([
      { environmentId: laptop, input },
      { environmentId: vps, input },
    ]);
  });
});

describe("issueFilterProjects", () => {
  it("keeps every project, scratch ones too, as its own choice", () => {
    const environmentId = EnvironmentId.make("env");
    const project = (id: string, isScratch = false) =>
      ({
        id: ProjectId.make(id),
        environmentId,
        title: "t3code",
        workspaceRoot: `/work/${id}`,
        repositoryIdentity: { canonicalKey: "github.com/pingdotgg/t3code" },
        isScratch,
      }) as unknown as EnvironmentProject;
    const choices = issueFilterProjects(
      [project("main"), project("worktree"), project("scratch", true)],
      new Map([[environmentId, "laptop"]]),
    );
    expect(choices.map((choice) => [choice.id, choice.title])).toEqual([
      ["main", "t3code · laptop · /work/main"],
      ["scratch", "t3code · laptop · /work/scratch"],
      ["worktree", "t3code · laptop · /work/worktree"],
    ]);
  });
});

describe("issueTrackerProjectChips", () => {
  it("lists projects with git-host bindings or server answers along with row counts", () => {
    const env = EnvironmentId.make("env");
    const sub2apiId = ProjectId.make("sub2api");
    const linearId = ProjectId.make("linear-proj");
    const scratchId = ProjectId.make("scratch");
    const rawProjects = [
      {
        id: sub2apiId,
        environmentId: env,
        title: "sub2api",
        workspaceRoot: "/work/sub2api",
        repositoryIdentity: {
          canonicalKey: "github.com/wei-shaw/sub2api",
          provider: "github",
          host: "github.com",
          owner: "Wei-Shaw",
          name: "sub2api",
          displayName: "Wei-Shaw/sub2api",
        },
      },
      {
        id: linearId,
        environmentId: env,
        title: "Product",
        workspaceRoot: "/work/product",
        repositoryIdentity: null,
      },
      {
        id: scratchId,
        environmentId: env,
        title: "Scratch",
        workspaceRoot: "/work/scratch",
        repositoryIdentity: null,
      },
    ] as unknown as ReadonlyArray<EnvironmentProject>;

    const filterProjects = issueFilterProjects(rawProjects, new Map([[env, "MacBook"]]));
    const rawByKey = new Map(
      rawProjects.map((project) => [JSON.stringify([project.environmentId, project.id]), project]),
    );
    const held = new Map<EnvironmentId, HeldIssuePage>([
      [
        env,
        {
          answer: {
            viewers: {},
            trackers: [],
            scopes: [
              {
                projectId: linearId,
                tracker: IssueTrackerKind.make("linear"),
                host: "linear.app",
                scope: "ENG",
              },
            ],
            entries: [],
            errors: [],
            nextCursors: {},
          },
          entries: [
            {
              projectId: sub2apiId,
              projectTitle: "sub2api",
              tracker: IssueTrackerKind.make("github"),
              host: "github.com",
              scope: "Wei-Shaw/sub2api",
              key: "1",
              displayKey: "#1",
              title: "Issue 1",
              url: "https://github.com/Wei-Shaw/sub2api/issues/1",
              author: null,
              state: { category: "open", name: "open" },
              createdAt: "2026-01-01T00:00:00.000Z",
              updatedAt: "2026-01-01T00:00:00.000Z",
              closedAt: null,
              assignees: [],
              labels: [],
              commentCount: 0,
            },
          ],
          errors: [],
          moreErrors: [],
          nextCursors: {},
          moreFailure: null,
        },
      ],
    ]);

    const chips = issueTrackerProjectChips(
      filterProjects,
      rawByKey,
      held,
      new Set([JSON.stringify([env, linearId])]),
    );
    expect(
      chips.map((chip) => ({
        id: chip.project.id,
        rowCount: chip.rowCount,
        visible: chip.visible,
      })),
    ).toEqual([
      { id: linearId, rowCount: 0, visible: false },
      { id: sub2apiId, rowCount: 1, visible: true },
    ]);
  });
});

describe("toggleSoloIssueProjectFilter", () => {
  it("focuses one project and restores all projects on second click", () => {
    const env = EnvironmentId.make("env");
    const projects = [
      { environmentId: env, id: ProjectId.make("a") },
      { environmentId: env, id: ProjectId.make("b") },
      { environmentId: env, id: ProjectId.make("c") },
    ];
    const keyA = JSON.stringify([env, "a"]);
    const focused = toggleSoloIssueProjectFilter(projects, new Set(), keyA);
    expect(focused).toEqual([
      [env, "b"],
      [env, "c"],
    ]);
    const hiddenSet = new Set(focused!.map((pair) => JSON.stringify(pair)));
    expect(toggleSoloIssueProjectFilter(projects, hiddenSet, keyA)).toBeUndefined();
  });
});

describe("resolveIssueRowProjectMeta", () => {
  it("prefers local project title and keeps repo scope when distinct", () => {
    expect(
      resolveIssueRowProjectMeta(
        { projectTitle: "sub2api", scope: "Wei-Shaw/sub2api" },
        "sub2api-prod",
      ),
    ).toEqual({ projectTitle: "sub2api-prod", showRepoScope: true });
    expect(resolveIssueRowProjectMeta({ projectTitle: "ENG", scope: "ENG" })).toEqual({
      projectTitle: "ENG",
      showRepoScope: false,
    });
  });
});
