/**
 * `git-push-session`: push the current branch, never forced. `/git` pre-approves this command
 * instead of `git push`: a permission rule's `*` matches any text, so no rule can allow
 * `git push -u origin <branch>` without also allowing `--force` or a `+` refspec, while a command
 * that takes no arguments can be named exactly.
 *
 *   git-push-session          # push the current branch to its upstream, or set one on origin
 *   git-push-session --help
 *
 * It always pushes one explicit refspec without a `+` (`refs/heads/<branch>:refs/heads/<name>`),
 * which also overrides a forcing `remote.<name>.push` in the config. A rejected push is reported
 * and never retried. Exit 0: pushed, or nothing to push; 1: git failed or the remote rejected the
 * push; 2: refused (an argument, a detached HEAD, a mirror remote, an upstream of another name, no
 * `origin` to set one on).
 */
import { spawnSync } from "node:child_process";
import { isDirectRun } from "../lib/hook-utils.mjs";

const USAGE = `git-push-session — push the current branch, never forced

  git-push-session          push to its upstream; with none, to origin, setting it as the upstream
  git-push-session --help

Takes no other argument. Exit codes:
  0  pushed, or nothing to push
  1  git failed, or the remote rejected the push (never forced, never retried)
  2  refused: an argument, a detached HEAD, a mirror remote, an upstream of another name, no origin
`;

/** @param {string[]} args */
function git(args) {
  return spawnSync("git", args, { encoding: "utf8" });
}

/** Trimmed stdout, or null when git fails or prints nothing. */
function gitValue(args) {
  const result = git(args);
  return result.status === 0 && result.stdout.trim() ? result.stdout.trim() : null;
}

/** @returns {number} the exit code */
function refuse(message) {
  console.error(`git-push-session: ${message}`);
  return 2;
}

/** @param {string[]} args @returns {number} the exit code */
export function main(args) {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    console.log(USAGE);
    return 0;
  }
  if (args.length) return refuse(`takes no arguments (got ${args.join(" ")}); it pushes the current branch, never forced`);

  const branch = gitValue(["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (!branch) return refuse("HEAD is detached; check out the branch to push");

  const configuredRemote = gitValue(["config", `branch.${branch}.remote`]);
  const merge = gitValue(["config", `branch.${branch}.merge`]);
  const remote = configuredRemote ?? "origin";
  const tracked = configuredRemote !== null && merge !== null;
  const name = tracked ? merge.replace(/^refs\/heads\//, "") : branch;
  if (tracked && (remote === "." || name !== branch)) {
    return refuse(`${branch} tracks ${remote === "." ? "a local branch" : `${remote}/${name}`}, not ${remote}/${branch}; push it by hand`);
  }
  if (gitValue(["remote", "get-url", remote]) === null) return refuse(`no remote "${remote}" to push to`);
  if (gitValue(["config", "--bool", `remote.${remote}.mirror`]) === "true") {
    return refuse(`remote "${remote}" is a mirror, whose pushes force; push it by hand`);
  }

  const trackingRef = `refs/remotes/${remote}/${name}`;
  const known = tracked && gitValue(["rev-parse", "--verify", "--quiet", trackingRef]) !== null;
  const ahead = known ? Number(gitValue(["rev-list", "--count", `${trackingRef}..HEAD`]) ?? "0") : null;
  if (ahead === 0) {
    console.log(`nothing to push: ${branch} matches ${remote}/${name}`);
    return 0;
  }

  // No `+`, no `--force`: git refuses anything but a fast-forward of the remote branch.
  const refspec = `refs/heads/${branch}:refs/heads/${name}`;
  const pushed = git(["push", "--porcelain", ...(tracked ? [] : ["--set-upstream"]), remote, refspec]);
  if (pushed.status !== 0) {
    process.stderr.write(pushed.stderr);
    process.stderr.write(pushed.stdout);
    console.error(`git-push-session: the push to ${remote}/${name} failed; never forced, nothing retried`);
    return 1;
  }
  console.log(
    tracked
      ? `pushed ${ahead ?? "?"} commit(s) to ${remote}/${name}`
      : `pushed ${branch} to ${remote}/${name}, now its upstream`,
  );
  return 0;
}

if (isDirectRun(import.meta.url)) process.exitCode = main(process.argv.slice(2));
