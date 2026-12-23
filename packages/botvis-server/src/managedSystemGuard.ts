// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";
import type { ManagedSystemGuardDecision } from "@botvis/contracts";

const RELEASE_MUTATION_CMD_RE =
  /(?:^|[\s;&|()])(?:rm|mv|cp|chmod|chown|touch|truncate|ln|mkdir|rmdir|tee|sed\s+-i|perl\s+-i|install)\b|>{1,2}\s*[^\s]*releases(?:[/\\]|$)|open\([^)]*releases(?:[/\\]|$)[^)]*["'][wa+]/i;

const RELEASES_PATH_TOKEN_RE = /(?:^|[\s"'`=:/\\])releases(?:[/\\]|$|["'\s;&|])/i;

const BARE_PROCESS_BYPASS_RE =
  /(?:^|[\s;&|()])(?:(?:nohup|setsid)\s+|pm2\s+start\b|screen\s+-[^\s]*d|tmux\s+new-session\b|(?:node|tsx|bun)\s+(?:[^\s]*\/)?(?:runtime\/boot\.mjs|dist\/[^\s]+|src\/server\.ts)\b|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:start|dev|serve|preview)\b|vite(?:\s+preview|\s+dev)?\b|hono\b)/i;

const BACKGROUND_AMPERSAND_RE = /(?:^|[^&>])&\s*(?:$|#)/;

function normalizePath(value: string): string {
  return NodePath.resolve(value).replace(/\\/g, "/");
}

function isInsideDir(candidate: string, baseDir: string): boolean {
  const normCandidate = normalizePath(candidate);
  const normBase = normalizePath(baseDir).replace(/\/+$/, "");
  return normCandidate === normBase || normCandidate.startsWith(`${normBase}/`);
}

function findMatchedSystemRoot(
  targetPath: string,
  appsBaseDir: string,
  systemRootDirs?: ReadonlyArray<string>,
): string | null {
  const normTarget = normalizePath(targetPath);
  for (const root of systemRootDirs ?? []) {
    if (isInsideDir(normTarget, root)) return normalizePath(root);
  }
  const normAppsBase = normalizePath(appsBaseDir).replace(/\/+$/, "");
  if (normTarget.startsWith(`${normAppsBase}/`)) {
    const rest = normTarget.slice(normAppsBase.length + 1);
    const slug = rest.split("/")[0];
    if (slug) return `${normAppsBase}/${slug}`;
  }
  return null;
}

function makeReadOnlyReleaseBlock(detail?: string): ManagedSystemGuardDecision {
  const reasonZh =
    "禁止直接修改 managed-apps/<slug>/releases/ 只读发布槽。请仅在 repo/ 目录修改源码，并调用 botvis_app_release 执行构建、探活与蓝绿发布。";
  const reasonEn =
    "Direct modification of read-only managed-apps/<slug>/releases/ slots is blocked. Edit source code only inside repo/ and call botvis_app_release to verify, health-check, and publish.";
  return {
    allowed: false,
    code: "managed_system_releases_readonly",
    reasonZh,
    reasonEn,
    message: detail ? `${reasonZh} (${reasonEn}) [${detail}]` : `${reasonZh} (${reasonEn})`,
  };
}

function makeSupervisorBypassBlock(detail?: string): ManagedSystemGuardDecision {
  const reasonZh =
    "禁止在关联系统目录内绕过 Supervisor 裸起常驻进程（如 node runtime/boot.mjs、npm start/dev、nohup/&）。请调用 botvis_app_release 或通过关联系统管理接口启动。";
  const reasonEn =
    "Bypassing the Managed System Supervisor to spawn raw/daemon processes inside managed-apps/<slug> is blocked. Call botvis_app_release to test and publish cleanly.";
  return {
    allowed: false,
    code: "managed_system_supervisor_bypass",
    reasonZh,
    reasonEn,
    message: detail ? `${reasonZh} (${reasonEn}) [${detail}]` : `${reasonZh} (${reasonEn})`,
  };
}

/**
 * Deterministic file-write guardrail:
 * Blocks any direct write/edit into `managed-apps/<slug>/releases/` read-only release slots.
 */
export function checkManagedSystemWriteGuard(input: {
  readonly targetPath: string;
  readonly appsBaseDir: string;
  readonly systemRootDirs?: ReadonlyArray<string> | undefined;
}): ManagedSystemGuardDecision {
  const trimmed = input.targetPath.trim();
  if (!trimmed) return { allowed: true };

  const normTarget = normalizePath(trimmed);
  const matchedRoot = findMatchedSystemRoot(normTarget, input.appsBaseDir, input.systemRootDirs);
  if (matchedRoot) {
    const releasesDir = `${matchedRoot.replace(/\/+$/, "")}/releases`;
    if (isInsideDir(normTarget, releasesDir)) {
      return makeReadOnlyReleaseBlock(normTarget);
    }
  }
  if (/\/managed-apps\/[^/]+\/releases(?:\/|$)/i.test(normTarget)) {
    return makeReadOnlyReleaseBlock(normTarget);
  }
  return { allowed: true };
}

/**
 * Deterministic command-execution guardrail:
 * 1) Blocks commands that mutate `managed-apps/<slug>/releases/` (read-only slots).
 * 2) Blocks commands that bypass Supervisor to start bare/daemon processes inside a Managed System directory.
 */
export function checkManagedSystemCommandGuard(input: {
  readonly command: string;
  readonly cwd?: string | null | undefined;
  readonly appsBaseDir: string;
  readonly systemRootDirs?: ReadonlyArray<string> | undefined;
}): ManagedSystemGuardDecision {
  const command = input.command.trim();
  if (!command) return { allowed: true };

  const normCwd = input.cwd?.trim() ? normalizePath(input.cwd.trim()) : null;
  const cwdSystemRoot = normCwd
    ? findMatchedSystemRoot(normCwd, input.appsBaseDir, input.systemRootDirs)
    : null;
  const cwdInReleases =
    Boolean(cwdSystemRoot && normCwd && isInsideDir(normCwd, `${cwdSystemRoot}/releases`)) ||
    Boolean(normCwd && /\/managed-apps\/[^/]+\/releases(?:\/|$)/i.test(normCwd));

  const commandMentionsReleasesPath =
    /managed-apps\/[^/\s"'`]+\/releases(?:\/|$|\s|["'`])/i.test(command) ||
    (input.systemRootDirs ?? []).some((root) => {
      const relPrefix = `${normalizePath(root).replace(/\/+$/, "")}/releases`;
      return command.includes(relPrefix);
    });

  // 1. Block direct writes/mutations to releases/
  if (cwdInReleases && RELEASE_MUTATION_CMD_RE.test(command)) {
    return makeReadOnlyReleaseBlock(`cwd=${normCwd}`);
  }
  if (
    (commandMentionsReleasesPath ||
      (Boolean(cwdSystemRoot) && RELEASES_PATH_TOKEN_RE.test(command))) &&
    RELEASE_MUTATION_CMD_RE.test(command)
  ) {
    return makeReadOnlyReleaseBlock(command.slice(0, 120));
  }

  // 2. Block bypassing Supervisor to spawn bare/daemon processes for Managed Systems
  const commandMentionsManagedApp =
    /managed-apps\/[^/\s"'`]+/i.test(command) ||
    (input.systemRootDirs ?? []).some((root) => command.includes(normalizePath(root)));
  const inManagedAppContext = Boolean(cwdSystemRoot) || commandMentionsManagedApp;

  if (inManagedAppContext) {
    // Allow read-only syntax check (`node --check ...`) and test runners (`vitest`, `tsc --noEmit`)
    const isSyntaxCheckOnly = /^\s*node\s+--check\s+[^\s;&|]+$/i.test(command);
    if (!isSyntaxCheckOnly) {
      if (BARE_PROCESS_BYPASS_RE.test(command)) {
        return makeSupervisorBypassBlock(command.slice(0, 120));
      }
      if (
        BACKGROUND_AMPERSAND_RE.test(command) &&
        /\b(?:node|tsx|bun|npm|pnpm|yarn|vite|python|python3|sh|bash)\b/i.test(command)
      ) {
        return makeSupervisorBypassBlock(command.slice(0, 120));
      }
    }
  }

  return { allowed: true };
}
