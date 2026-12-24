import { pullRequestFilterProjects } from "@t3tools/client-runtime/pull-request-project-filter";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { HeldIssuePage } from "@t3tools/client-runtime/issue-list";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  ISSUE_LIST_MAX_EXCLUDED_PROJECTS,
  type EnvironmentId,
  type IssueListInput,
  type ProjectId,
} from "@t3tools/contracts";

import type { IssueListTarget } from "@t3tools/client-runtime/state/issues";

import type { IssuesSearch } from "./IssuesPage";

// The router reads a bare `key=42` as a number.
const bounded = (value: unknown): string | undefined => {
  const text = typeof value === "number" ? String(value) : value;
  return typeof text === "string" && text.trim() ? text.trim().slice(0, 200) : undefined;
};

const labels = (raw: unknown): ReadonlyArray<string> | undefined => {
  const names = (Array.isArray(raw) ? raw : [raw]).flatMap((name) => bounded(name) ?? []);
  return names.length === 0 ? undefined : names.slice(0, 20);
};

const projectPairs = (raw: unknown): IssuesSearch["hideProjects"] => {
  const pairs = (Array.isArray(raw) ? raw : []).flatMap((pair) => {
    const environmentId = Array.isArray(pair) ? bounded(pair[0]) : undefined;
    const projectId = Array.isArray(pair) ? bounded(pair[1]) : undefined;
    return environmentId && projectId
      ? [[environmentId as EnvironmentId, projectId as ProjectId] as const]
      : [];
  });
  return pairs.length === 0 ? undefined : pairs.slice(0, ISSUE_LIST_MAX_EXCLUDED_PROJECTS);
};

// Every optional key is an own key, even when undefined: the router lays these over the parent
// route's unvalidated search, where a key left out would keep its raw value.
export const issuesSearchFromUrl = (raw: Record<string, unknown>): IssuesSearch => ({
  who:
    raw.who === "assigned" || raw.who === "authored" || raw.who === "mentioned" ? raw.who : "all",
  status: raw.status === "closed" || raw.status === "all" ? raw.status : "open",
  hideProjects: projectPairs(raw.hideProjects),
  host: bounded(raw.host),
  q: bounded(raw.q),
  label: labels(raw.label),
  assignee: bounded(raw.assignee),
  order: raw.order === "created" ? "created" : undefined,
  selectedEnvironmentId: bounded(raw.selectedEnvironmentId) as EnvironmentId | undefined,
  selectedProjectId: bounded(raw.selectedProjectId) as ProjectId | undefined,
  selectedHost: bounded(raw.selectedHost),
  tracker: bounded(raw.tracker),
  scope: bounded(raw.scope),
  key: bounded(raw.key),
});

/**
 * One choice per project: projects on one repository can read different Linear teams. Scratch
 * projects stay, since Settings can bind one to a Linear team.
 */
export const issueFilterProjects = (
  projects: ReadonlyArray<EnvironmentProject>,
  environmentLabels: ReadonlyMap<EnvironmentId, string>,
) =>
  pullRequestFilterProjects(
    projects.map((project) => ({ ...project, repositoryIdentity: null })),
    environmentLabels,
  );

/** The same key as `pullRequestProjectKey`. */
const projectKey = (project: { readonly id: ProjectId; readonly environmentId: EnvironmentId }) =>
  JSON.stringify([project.environmentId, project.id]);

export const issueProjectKeys = (pairs: IssuesSearch["hideProjects"]): ReadonlySet<string> =>
  new Set((pairs ?? []).map((pair) => JSON.stringify(pair)));

/**
 * Each environment leaves out its hidden projects, named from the saved pairs so a listing sent
 * before the project list loads still leaves them out. One with every project hidden is not read.
 * Rows past the request limit are hidden on the client.
 */
export function issueListTargets(
  environmentIds: ReadonlyArray<EnvironmentId>,
  projects: ReadonlyArray<{ readonly id: ProjectId; readonly environmentId: EnvironmentId }>,
  hidden: IssuesSearch["hideProjects"],
  input: IssueListInput,
): ReadonlyArray<IssueListTarget> {
  const keys = issueProjectKeys(hidden);
  return environmentIds.flatMap((environmentId) => {
    const own = projects.filter((project) => project.environmentId === environmentId);
    if (own.length > 0 && own.every((project) => keys.has(projectKey(project)))) return [];
    const excludeProjectIds = (
      own.length > 0
        ? own.filter((project) => keys.has(projectKey(project))).map((project) => project.id)
        : (hidden ?? [])
            .filter(([environment]) => environment === environmentId)
            .map(([, projectId]) => projectId)
    ).slice(0, ISSUE_LIST_MAX_EXCLUDED_PROJECTS);
    return [
      {
        environmentId,
        input: excludeProjectIds.length ? { ...input, excludeProjectIds } : input,
      },
    ];
  });
}

export interface IssueProjectChipItem<Project> {
  readonly key: string;
  readonly project: Project;
  readonly rowCount: number;
  readonly visible: boolean;
}

/**
 * Projects that participate in issue tracking: those with a supported git-host binding,
 * or that answered scopes/entries/errors from the server (such as Linear-bound projects).
 */
export function issueTrackerProjectChips<
  Project extends { readonly id: ProjectId; readonly environmentId: EnvironmentId },
>(
  filterProjects: ReadonlyArray<Project>,
  rawProjectsByKey: ReadonlyMap<string, EnvironmentProject>,
  held: ReadonlyMap<EnvironmentId, HeldIssuePage>,
  hiddenKeys: ReadonlySet<string>,
): ReadonlyArray<IssueProjectChipItem<Project>> {
  const answeredKeys = new Set<string>();
  const rowCounts = new Map<string, number>();

  for (const [environmentId, page] of held) {
    for (const scope of page.answer.scopes ?? []) {
      answeredKeys.add(projectKey({ environmentId, id: scope.projectId }));
    }
    for (const entry of page.entries) {
      const key = projectKey({ environmentId, id: entry.projectId });
      answeredKeys.add(key);
      rowCounts.set(key, (rowCounts.get(key) ?? 0) + 1);
    }
    for (const error of page.errors) {
      answeredKeys.add(projectKey({ environmentId, id: error.projectId }));
    }
  }

  return filterProjects.flatMap((project) => {
    const key = projectKey(project);
    const raw = rawProjectsByKey.get(key);
    const hasGitBinding =
      raw !== undefined && sourceControlClients.issueBindings(raw.repositoryIdentity).length > 0;
    if (!hasGitBinding && !answeredKeys.has(key)) return [];
    return [
      {
        key,
        project,
        rowCount: rowCounts.get(key) ?? 0,
        visible: !hiddenKeys.has(key),
      },
    ];
  });
}

/**
 * Clicking a project chip focuses just that project; clicking the already solo-focused
 * project clears the filter back to all projects.
 */
export function toggleSoloIssueProjectFilter(
  filterProjects: ReadonlyArray<{ readonly id: ProjectId; readonly environmentId: EnvironmentId }>,
  hiddenKeys: ReadonlySet<string>,
  targetKey: string,
): IssuesSearch["hideProjects"] {
  const shown = filterProjects.filter((project) => !hiddenKeys.has(projectKey(project)));
  if (shown.length === 1 && projectKey(shown[0]!) === targetKey) {
    return undefined;
  }
  const hidden = filterProjects
    .filter((project) => projectKey(project) !== targetKey)
    .map((project) => [project.environmentId, project.id] as const)
    .slice(0, ISSUE_LIST_MAX_EXCLUDED_PROJECTS);
  return hidden.length > 0 ? hidden : undefined;
}

export function resolveIssueRowProjectMeta(
  entry: { readonly projectTitle: string; readonly scope: string },
  projectTitleOverride?: string | undefined,
): { readonly projectTitle: string; readonly showRepoScope: boolean } {
  const projectTitle = projectTitleOverride?.trim() || entry.projectTitle;
  const scope = entry.scope.trim();
  const showRepoScope =
    scope.length > 0 && scope.toLowerCase() !== projectTitle.trim().toLowerCase();
  return { projectTitle, showRepoScope };
}
