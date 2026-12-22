// GENERATED from shared/git-branch-context.mjs by scripts/vendor-shared.mjs. Edit shared/git-branch-context.mjs and run `npm run vendor`.
/**
 * `git-branch-context`: the branch facts as one JSON object, for PR and commit prep. Core's
 * `bin/git-branch-context` is the command on the Bash PATH; session's `/git` reads the same JSON
 * through its own `scripts/git-branch-context.mjs`, which its `!` preprocessing reaches by path.
 * One shape for every reader, so a plugin enabled beside another never gets a field short:
 *
 * - `branch`, `upstream`: the current branch and its upstream (null without one).
 * - `baseBranch`, `baseLocal`, `baseOnOrigin`: `kit.json` `baseBranch` (default `dev`) and whether
 *   it exists locally or on `origin` (`/git`, `git-ops`).
 * - `defaultBase`: the base to diff from: `kit.json` `baseBranch` when set, else `dev` when the
 *   repo has it, else `origin/HEAD`, else `main` or `master` (`core:change-review`).
 * - `kitBaseBranch`, `hasMain`, `hasMaster`: `baseBranch` as `kit.json` spells it (null when unset)
 *   and whether `main` or `master` exists locally or on `origin`.
 * - `itemPrefix`, `commitSubject`: the work-item prefix and the commit subject form (null for
 *   Conventional Commits) from `kit.json`.
 * - `linkedWorktree`: this checkout is a linked worktree.
 * - `kitJson`: `found`, `missing`, or the error reading it.
 *
 * Refs go to git as argv, so `@{upstream}` needs no quoting on any shell.
 */
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { kitDefaultsLine, readKit, rootFor } from "./kit-config.mjs";

/** @param {string[]} args @returns {string | null} */
function git(...args) {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch {
    return null;
  }
}

const refExists = (ref) => git("rev-parse", "--verify", "--quiet", ref) !== null;

/** The branch facts of the checkout the process runs in, or null outside a repository. */
export function branchContext() {
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  if (!branch) return null;
  const kit = readKit(rootFor(process.cwd()));
  // stdout stays one JSON object (`kitJson` holds the error); the line goes to stderr (#119).
  if (kit.error) console.error(kitDefaultsLine("git-branch-context", kit, "baseBranch, itemPrefix and commitSubject below are guesses, not the project's"));
  const base = kit.baseBranch;
  const spelled = kit.raw?.baseBranch;
  const kitBaseBranch = typeof spelled === "string" && spelled ? spelled : null;
  const hasMain = refExists("refs/remotes/origin/main") || refExists("refs/heads/main");
  const hasMaster = refExists("refs/remotes/origin/master") || refExists("refs/heads/master");
  const hasDev = refExists("refs/heads/dev") || refExists("refs/remotes/origin/dev");
  const remoteHead = git("symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD");
  let defaultBase = null;
  if (kitBaseBranch) defaultBase = kitBaseBranch;
  else if (hasDev) defaultBase = "dev";
  else if (remoteHead) defaultBase = remoteHead.replace(/^origin\//, "");
  else if (hasMain) defaultBase = "main";
  else if (hasMaster) defaultBase = "master";
  const gitDir = git("rev-parse", "--path-format=absolute", "--git-dir");
  const commonDir = git("rev-parse", "--path-format=absolute", "--git-common-dir");
  return {
    branch,
    upstream: git("rev-parse", "--abbrev-ref", "@{upstream}"),
    baseBranch: base,
    baseLocal: refExists(`refs/heads/${base}`),
    baseOnOrigin: refExists(`refs/remotes/origin/${base}`),
    defaultBase,
    kitBaseBranch,
    hasMain,
    hasMaster,
    itemPrefix: kit.itemPrefix,
    commitSubject: kit.commitSubject,
    linkedWorktree: Boolean(gitDir && commonDir && resolve(gitDir) !== resolve(commonDir)),
    kitJson: kit.found ? "found" : (kit.error ?? "missing"),
  };
}

/** Prints the facts and returns the exit code: 1 outside a repository. */
export function printBranchContext() {
  const context = branchContext();
  if (!context) {
    console.error("git-branch-context: not a git repository or git is unavailable.");
    return 1;
  }
  console.log(JSON.stringify(context, null, 2));
  return 0;
}
