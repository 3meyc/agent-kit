/**
 * `git-branch-session`: create or rename a branch, never forced, never deleting, never switching.
 * `/git` pre-approves this command instead of `git branch`: a permission rule's `*` matches any
 * text, so `Bash(git branch -m *)` also passes `--force` and `Bash(git branch * origin/*)` passes
 * `git branch -D x origin/y`. This command refuses any argument of its own it does not expect
 * before git runs; whether the permission matcher also stops a second command chained after it is
 * unverified (docs/spikes.md S12).
 *
 *   git-branch-session create <name> <start>   # a new branch at <start>, without switching to it
 *   git-branch-session rename <name>           # rename the current branch
 *   git-branch-session --help
 *
 * `<name>` must be a valid branch name that exists neither here nor on `origin`; `<start>` an
 * existing local branch or remote-tracking branch (`origin/dev`). Neither may begin with `-`.
 * The new branch has no upstream, and a rename drops an upstream of another name (the base it was
 * cut from), so the first `git-push-session` sets the branch's own upstream on `origin`.
 * Exit 0: done; 1: git failed; 2: refused.
 */
import { spawnSync } from "node:child_process";
import { isDirectRun } from "../lib/hook-utils.mjs";

const USAGE = `git-branch-session — create or rename a branch, never forced

  git-branch-session create <name> <start>   a new branch at <start> (a local branch or
                                             origin/<branch>), without switching to it
  git-branch-session rename <name>           rename the current branch
  git-branch-session --help

<name> must be a valid branch name that exists neither here nor on origin. The new or renamed
branch has no upstream of another name, so the first git-push-session sets its own.
Never deletes, never forces, never switches. Exit codes:
  0  done
  1  git failed
  2  refused: another operation, a flag, a wrong number of arguments, an invalid or taken name,
     a missing start point, a detached HEAD for rename
`;

/** @param {string[]} args */
const git = (args) => spawnSync("git", args, { encoding: "utf8" });

/** Trimmed stdout, or null when git fails or prints nothing. */
function gitValue(args) {
  const result = git(args);
  return result.status === 0 && result.stdout.trim() ? result.stdout.trim() : null;
}

const refExists = (ref) => gitValue(["rev-parse", "--verify", "--quiet", ref]) !== null;

/** @returns {number} */
function refuse(message) {
  console.error(`git-branch-session: ${message}`);
  return 2;
}

/** @returns {number} */
function gitFailed(result, what) {
  process.stderr.write(result.stderr);
  console.error(`git-branch-session: ${what} failed`);
  return 1;
}

/**
 * Why `name` cannot be the new branch's name, or null when it can. Origin is asked itself: the
 * local copy of its branches may predate a push, and the first push would then fast-forward that
 * branch. No `origin` remote, nothing to collide with; one that cannot be reached, refused.
 */
function nameProblem(name) {
  if (name.startsWith("-")) return `"${name}" is a flag, not a branch name`;
  if (git(["check-ref-format", "--branch", name]).status !== 0) return `"${name}" is not a valid branch name`;
  if (refExists(`refs/heads/${name}`)) return `branch ${name} already exists`;
  if (refExists(`refs/remotes/origin/${name}`)) return `origin already has a branch ${name}`;
  if (gitValue(["remote", "get-url", "origin"]) === null) return null;
  const asked = git(["ls-remote", "--exit-code", "--heads", "origin", `refs/heads/${name}`]);
  if (asked.status === 0) return `origin already has a branch ${name}`;
  if (asked.status !== 2) return `could not ask origin whether ${name} exists (${asked.stderr.trim() || `exit ${asked.status}`}); nothing done`;
  return null;
}

/** @param {string} name @param {string} start */
function create(name, start) {
  const problem = nameProblem(name);
  if (problem) return refuse(problem);
  if (start.startsWith("-")) return refuse(`"${start}" is a flag, not a start point`);
  const ref = [`refs/heads/${start}`, `refs/remotes/${start}`].find(refExists);
  if (!ref) return refuse(`start point "${start}" is neither a local branch nor a remote-tracking branch`);
  // `--no-track`: a branch cut from origin/dev would otherwise track dev, and its first push go there.
  const result = git(["branch", "--no-track", name, ref]);
  if (result.status !== 0) return gitFailed(result, `creating ${name}`);
  console.log(`created ${name} at ${start}`);
  return 0;
}

/** @param {string} name */
function rename(name) {
  const old = gitValue(["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (!old) return refuse("HEAD is detached; there is no current branch to rename");
  const problem = nameProblem(name);
  if (problem) return refuse(problem);
  const remote = gitValue(["config", `branch.${old}.remote`]);
  const merge = gitValue(["config", `branch.${old}.merge`]);
  // No `-M`, no `--force`: git refuses to overwrite a branch, and the name was checked above.
  const result = git(["branch", "-m", old, name]);
  if (result.status !== 0) return gitFailed(result, `renaming ${old}`);
  const upstream = remote && merge ? merge.replace(/^refs\/heads\//, "") : null;
  if (upstream !== null && upstream !== name) {
    const unset = git(["branch", "--unset-upstream", name]);
    if (unset.status !== 0) return gitFailed(unset, `dropping ${name}'s upstream`);
    console.log(`renamed ${old} to ${name}; dropped its upstream ${remote}/${upstream}`);
    return 0;
  }
  console.log(`renamed ${old} to ${name}`);
  return 0;
}

/** @param {string[]} args @returns {number} the exit code */
export function main(args) {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    console.log(USAGE);
    return 0;
  }
  const [operation, ...rest] = args;
  if (operation === "create" && rest.length === 2) return create(rest[0], rest[1]);
  if (operation === "rename" && rest.length === 1) return rename(rest[0]);
  return refuse(`takes "create <name> <start>" or "rename <name>" (got ${args.join(" ") || "nothing"}); never deletes or forces`);
}

if (isDirectRun(import.meta.url)) process.exitCode = main(process.argv.slice(2));
