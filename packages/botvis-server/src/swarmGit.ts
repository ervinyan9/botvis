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
