// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";
import { ValidationError } from "./errors.ts";
import * as Effect from "effect/Effect";

const execute = NodeUtil.promisify(NodeChildProcess.execFile);
const git = Effect.fn("Swarm.git")(function* (cwd: string, ...args: string[]) {
  const result = yield* Effect.tryPromise({
    try: (signal) =>
      execute("git", args, {
        cwd,
        signal,
        timeout: 60_000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      }),
    catch: (error) =>
      new ValidationError(`Git ${args[0]} failed in ${cwd}: ${String(error).slice(0, 500)}`),
  });
  return result.stdout.trim();
});

export const readBase = Effect.fn("Swarm.readBase")(function* (cwd: string) {
  const branch = yield* git(cwd, "symbolic-ref", "HEAD");
  const base = yield* git(cwd, "rev-parse", "--verify", "HEAD");
  return { base, branch };
});

const requireClean = Effect.fn("Swarm.requireClean")(function* (cwd: string) {
  if (yield* git(cwd, "status", "--porcelain=v1", "--untracked-files=normal")) {
    return yield* Effect.fail(
      new ValidationError(`Uncommitted changes in ${cwd}. Preserved the checkout.`),
    );
  }
});

export const readContribution = Effect.fn("Swarm.readContribution")(function* (
  cwd: string,
  base: string,
  required: readonly string[] = [],
) {
  yield* requireClean(cwd);
  const head = yield* git(cwd, "rev-parse", "--verify", "HEAD");
  if (head === base)
    return yield* Effect.fail(new ValidationError(`No committed changes in ${cwd}.`));
  for (const commit of [base, ...required]) {
    yield* git(cwd, "merge-base", "--is-ancestor", commit, head);
  }
  yield* git(cwd, "diff", "--check", base, head);
  return head;
});

export type FastMergeResult =
  | {
      readonly ok: true;
      readonly head: string;
      readonly strategy: "single_commit" | "disjoint_merge_tree";
    }
  | {
      readonly ok: false;
      readonly reason: "overlapping_files" | "merge_conflict";
      readonly overlappingFiles?: readonly string[];
    };

/** Pure-Git fast path for strictly disjoint, zero-conflict Fleet commits; falls back on overlap/conflict. */
export const tryFastMerge = Effect.fn("Swarm.tryFastMerge")(function* (
  cwd: string,
  base: string,
  commits: readonly string[],
  goal: string,
): Effect.fn.Return<FastMergeResult> {
  if (commits.length === 0) {
    return { ok: false, reason: "merge_conflict" } as const;
  }

  const seenFiles = new Set<string>();
  const overlapping = new Set<string>();
  for (const commit of commits) {
    const diffNames = yield* git(cwd, "diff", "--name-only", `${base}..${commit}`).pipe(
      Effect.orElseSucceed(() => null),
    );
    if (diffNames === null) {
      return { ok: false, reason: "merge_conflict" } as const;
    }
    const files = diffNames
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    for (const file of files) {
      if (seenFiles.has(file)) {
        overlapping.add(file);
      } else {
        seenFiles.add(file);
      }
    }
  }

  if (overlapping.size > 0) {
    return {
      ok: false,
      reason: "overlapping_files",
      overlappingFiles: Array.from(overlapping).sort(),
    } as const;
  }

  if (commits.length === 1) {
    const singleHead = commits[0]!;
    const checkOk = yield* git(cwd, "diff", "--check", base, singleHead).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    if (!checkOk) {
      return { ok: false, reason: "merge_conflict" } as const;
    }
    return { ok: true, head: singleHead, strategy: "single_commit" } as const;
  }

  const safeGoal = goal.replace(/\s+/g, " ").trim().slice(0, 120);
  let currentHead = commits[0]!;
  for (const nextCommit of commits.slice(1)) {
    const treeOut = yield* git(
      cwd,
      "merge-tree",
      "--write-tree",
      "--no-messages",
      currentHead,
      nextCommit,
    ).pipe(Effect.orElseSucceed(() => null));
    if (!treeOut) {
      return { ok: false, reason: "merge_conflict" } as const;
    }
    const treeHash = treeOut.split(/\r?\n/)[0]?.trim() ?? "";
    if (!/^[0-9a-f]{40,64}$/i.test(treeHash)) {
      return { ok: false, reason: "merge_conflict" } as const;
    }
    const mergeCommit = yield* git(
      cwd,
      "commit-tree",
      treeHash,
      "-p",
      currentHead,
      "-p",
      nextCommit,
      "-m",
      `Merge Fleet worker ${nextCommit.slice(0, 10)} (${safeGoal})`,
    ).pipe(Effect.orElseSucceed(() => null));
    if (!mergeCommit || !/^[0-9a-f]{40,64}$/i.test(mergeCommit)) {
      return { ok: false, reason: "merge_conflict" } as const;
    }
    currentHead = mergeCommit;
  }

  const verified = yield* Effect.gen(function* () {
    for (const commit of [base, ...commits]) {
      yield* git(cwd, "merge-base", "--is-ancestor", commit, currentHead);
    }
    yield* git(cwd, "diff", "--check", base, currentHead);
    return true;
  }).pipe(Effect.orElseSucceed(() => false));

  if (!verified) {
    return { ok: false, reason: "merge_conflict" } as const;
  }

  return { ok: true, head: currentHead, strategy: "disjoint_merge_tree" } as const;
});

export const fastForward = Effect.fn("Swarm.fastForward")(function* (
  cwd: string,
  expected: { branch: string; base: string },
  head: string,
) {
  yield* requireClean(cwd);
  const { base, branch } = yield* readBase(cwd);
  if (branch !== expected.branch || (base !== expected.base && base !== head)) {
    return yield* Effect.fail(
      new ValidationError(`Target branch changed in ${cwd}. Review before merging ${head}.`),
    );
  }
  if (base !== head) {
    yield* git(cwd, "merge", "--ff-only", "--no-overwrite-ignore", head);
  }
  const actual = yield* readBase(cwd);
  if (actual.branch !== branch || actual.base !== head) {
    return yield* Effect.fail(new ValidationError(`Could not confirm merge in ${cwd}.`));
  }
  return head;
});
