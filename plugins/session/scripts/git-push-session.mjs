/**
 * `git-push-session`: push a branch, never forced. `/git` pre-approves this command instead of
 * `git push`: a permission rule's `*` matches any text, so no rule can allow
 * `git push -u origin <branch>` without also allowing `--force` or a `+` refspec. This command
 * guards its own arguments: at most one, and only the name of an existing local branch, so
 * `--force`, `+main` or a refspec is refused before git runs. Whether the permission matcher also
 * stops a second command chained after it is unverified (docs/spikes.md S12).
 *
 *   git-push-session            # push the current branch to its upstream, or set one on origin
 *   git-push-session <branch>   # the same for a local branch, checked out or not
 *   git-push-session --help
 *
 * It always pushes one explicit refspec without a `+` (`refs/heads/<branch>:refs/heads/<name>`),
 * which also overrides a forcing `remote.<name>.push` in the config. A rejected push is reported
 * and never retried. Exit 0: pushed, or nothing to push; 1: git failed or the remote rejected the
 * push; 2: refused (more than one argument, one that is not a local branch, a detached HEAD with
 * none, a mirror remote, an upstream of another name, no `origin` to set one on).
 */
import { spawnSync } from "node:child_process";
import { isDirectRun } from "../lib/hook-utils.mjs";

const USAGE = `git-push-session — push a branch, never forced

  git-push-session            push the current branch to its upstream; with none, to origin,
                              setting it as the upstream
  git-push-session <branch>   the same for a local branch, checked out or not
  git-push-session --help

Takes no other argument: no flags, no remote, no refspec. Exit codes:
  0  pushed, or nothing to push
  1  git failed, or the remote rejected the push (never forced, never retried)
  2  refused: more than one argument, one that is not a local branch, a detached HEAD with none,
     a mirror remote, an upstream of another name, no origin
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
  if (args.length > 1) return refuse(`takes one argument at most, a local branch name (got ${args.join(" ")}); never forced`);

  const branch = args.length ? args[0] : gitValue(["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (!branch) return refuse("HEAD is detached; check out the branch to push, or name it");
  // A flag, a `+` refspec or `src:dst` is never a local branch: it stops here, before git runs.
  const isBranch =
    !branch.startsWith("-") &&
    git(["check-ref-format", "--branch", branch]).status === 0 &&
    gitValue(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]) !== null;
  if (!isBranch) return refuse(`"${branch}" is not a local branch; it takes one local branch name, never a flag or refspec`);

  const configuredRemote = gitValue(["config", `branch.${branch}.remote`]);
  const merge = gitValue(["config", `branch.${branch}.merge`]);
  const remote = configuredRemote ?? "origin";
  const tracked = configuredRemote !== null && merge !== null;
  const name = tracked ? merge.replace(/^refs\/heads\//, "") : branch;
  // Git's own push would follow `pushRemote` or `remote.pushDefault`; this command pushes to the
  // remote it names, so any setting that points elsewhere than origin is refused, not overridden.
  const pushRemote = gitValue(["config", `branch.${branch}.pushRemote`]) ?? gitValue(["config", "remote.pushDefault"]);
  // A tracked local branch (`remote = .`) is refused just below, with its own message.
  const settings = [[`branch.${branch}.remote`, configuredRemote === "." ? null : configuredRemote], ["the push remote", pushRemote]];
  for (const [setting, value] of settings) {
    if (value !== null && value !== "origin") {
      return refuse(`pushes to origin only, and ${setting} is "${value}"; push it by hand`);
    }
  }
  if (tracked && (remote === "." || name !== branch)) {
    return refuse(`${branch} tracks ${remote === "." ? "a local branch" : `${remote}/${name}`}, not ${remote}/${branch}; push it by hand`);
  }
  if (gitValue(["remote", "get-url", remote]) === null) return refuse(`no remote "${remote}" to push to`);
  if (gitValue(["config", "--bool", `remote.${remote}.mirror`]) === "true") {
    return refuse(`remote "${remote}" is a mirror, whose pushes force; push it by hand`);
  }

  // Setting an upstream on a name origin already has would fast-forward that branch, which may be
  // someone else's: ask origin itself, since the local copy of its branches may predate a push.
  if (!tracked) {
    const asked = git(["ls-remote", "--exit-code", "--heads", remote, `refs/heads/${name}`]);
    if (asked.status === 0) {
      return refuse(`${remote} already has a branch ${name}; set ${branch}'s upstream by hand if it is this branch's`);
    }
    if (asked.status !== 2) {
      return refuse(`could not ask ${remote} whether ${name} exists (${asked.stderr.trim() || `exit ${asked.status}`}); nothing pushed`);
    }
  }

  const trackingRef = `refs/remotes/${remote}/${name}`;
  const known = tracked && gitValue(["rev-parse", "--verify", "--quiet", trackingRef]) !== null;
  const ahead = known ? Number(gitValue(["rev-list", "--count", `${trackingRef}..refs/heads/${branch}`]) ?? "0") : null;
  if (ahead === 0) {
    const behind = Number(gitValue(["rev-list", "--count", `refs/heads/${branch}..${trackingRef}`]) ?? "0");
    console.log(
      behind > 0
        ? `nothing to push: ${branch} is ${behind} commit(s) behind ${remote}/${name}`
        : `nothing to push: ${branch} matches ${remote}/${name}`,
    );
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
