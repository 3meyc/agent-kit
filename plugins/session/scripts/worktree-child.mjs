// `worktree-flow role`, `allow` and `process-gate`: a session and the sub-sessions it starts. Whether
// this one is a sub-session, which parent-owned paths it may edit, and whether the checkout its
// sub-sessions read already has this branch's process change.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { gitOut, gitResult as git } from "../lib/git.mjs";
import { isProcessPath, parseWorktrees } from "../lib/hook-utils.mjs";
import { describeSettingsDiff, outerCheckout, settingsDiff, tildePath } from "../lib/worktree-settings.mjs";
import { ALLOW_KEY, allowedParentGlobs, ROLE_KEY, sessionRole } from "./session-role.mjs";
import { fail, thisWorktree } from "./worktree-facts.mjs";

export function cmdRole({ args, cwd }) {
  const me = thisWorktree(cwd);
  if (args[0]) {
    if (args[0] !== "child" && args[0] !== "main") fail(`usage: role [child | main], not ${args[0]}`);
    // The way out the parent-files guard names: it must not claim a role git did not record (N5).
    const recorded = git(["config", ROLE_KEY(me.branch), args[0]], cwd);
    if (!recorded.ok) fail(`could not record the role: ${recorded.err || `git config exit ${recorded.status}`}`);
    return console.log(`${me.branch} → ${args[0]} session (recorded)`);
  }
  const { role, source } = sessionRole(cwd);
  const why = { recorded: "recorded", base: "its base is another session's branch", default: "nothing recorded" }[source];
  return console.log(`${role} (${why})`);
}

/**
 * `allow [<path or glob>...]`: record, on the user's word, parent-owned paths (`kit.json`
 * `parentFiles`, top-level `<paths.sdlc>/*.md`) this branch's sub-session may edit and commit; the
 * `parent-files-guard` hook and `git-commit-session` read the list (#90). With none, list them;
 * `--clear` forgets them all. Advisory: nothing stops a session from running it itself (K5).
 */
export function cmdAllow({ args, flags, cwd }) {
  const me = thisWorktree(cwd);
  if (flags.has("--clear")) {
    if (args.length) fail("allow --clear takes no paths");
    const cleared = git(["config", "--unset-all", ALLOW_KEY(me.branch)], cwd);
    // Exit 5 from git: the key was not set, so there was nothing to clear.
    if (!cleared.ok && cleared.status !== 5) fail(`could not clear the list: ${cleared.err}`);
    return console.log(`${me.branch}: no parent-owned path allowed any more`);
  }
  const held = allowedParentGlobs(cwd, me.branch);
  if (args.length === 0) {
    if (held.length === 0) return console.log(`${me.branch}: no parent-owned path allowed`);
    return console.log(`${me.branch} may edit, on the user's word: ${held.join(", ")}`);
  }
  for (const glob of args.filter((arg) => !held.includes(arg))) {
    const added = git(["config", "--add", ALLOW_KEY(me.branch), glob], cwd);
    if (!added.ok) fail(`could not record ${glob}: ${added.err}`);
  }
  return console.log(`${me.branch} may now edit, on the user's word: ${[...new Set([...held, ...args])].join(", ")} (recorded)`);
}

/**
 * The process files this branch holds that the checkout at `outer` lacks: each of `paths` (repo
 * relative) that `isProcessPath` matches and whose bytes differ between the two working trees, or
 * that one side has and the other not. `.claude/settings.json` is compared as JSON and named by
 * what it turns on and off. Pure but for the file reads.
 * @param {string[]} paths @param {string} inner @param {string} outer
 * @returns {{ path: string, detail: string }[]}
 */
export function unlandedProcessFiles(paths, inner, outer) {
  const read = (file) => (existsSync(file) ? readFileSync(file) : null);
  return [...new Set(paths)]
    .filter((path) => isProcessPath(path))
    .sort()
    .flatMap((path) => {
      if (path === ".claude/settings.json") {
        const diff = settingsDiff(outer, inner);
        return diff ? [{ path, detail: describeSettingsDiff(diff) }] : [];
      }
      const [mine, theirs] = [read(join(inner, path)), read(join(outer, path))];
      if (mine === null && theirs === null) return [];
      if (mine !== null && theirs !== null && mine.equals(theirs)) return [];
      return [{ path, detail: mine === null ? "deleted on this branch" : theirs === null ? "new on this branch" : "differs" }];
    });
}

/**
 * The checkout a sub-session started into a worktree reads its `.claude/` from: the one this
 * worktree sits in (`<outer>/.claude/worktrees/<name>`), else the repository's main checkout,
 * where the desktop app puts its worktrees. Null when that is this checkout itself.
 * @param {string} self this checkout's top level @param {string} cwd
 */
function subSessionCheckout(self, cwd) {
  const main = parseWorktrees(gitOut(["worktree", "list", "--porcelain"], cwd) ?? "").find((tree) => tree.main && !tree.bare);
  const outer = outerCheckout(self) ?? (main ? resolve(main.path) : null);
  return outer && realOf(outer) !== realOf(self) ? outer : null;
}

const realOf = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

/**
 * `process-gate`: before a session starts sub-sessions into worktrees, whether its process change
 * (the files that flag a ledger record `process-change`: settings, skills, agents, commands,
 * rules, MCP config, CLAUDE.md, kit.json) is on the checkout those sub-sessions read. They read
 * that checkout's `.claude/`, not this branch's (`kit doctor` § 2), so until the change lands
 * there they run the old process. Compares working trees, so an uncommitted change counts on
 * either side. Exit 1, naming the files, when a change is missing there.
 */
export function cmdProcessGate({ cwd }) {
  const top = gitOut(["rev-parse", "--show-toplevel"], cwd);
  if (!top) fail("not in a git checkout");
  const self = resolve(top);
  const outer = subSessionCheckout(self, cwd);
  if (!outer) {
    console.log("process-gate: ok — sub-sessions started into worktrees read this checkout itself");
    return;
  }
  // What this branch has that the outer checkout's HEAD lacks: the diff from their merge base,
  // working tree included, plus untracked files. With no common history, every tracked file.
  const outerHead = gitOut(["rev-parse", "--verify", "--quiet", "HEAD"], outer);
  const base = outerHead && gitOut(["merge-base", "HEAD", outerHead], self);
  const listed = base ? git(["diff", "--name-only", "-z", base], self) : git(["ls-files", "-z"], self);
  if (!listed.ok) fail(listed.err);
  const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"], self);
  const paths = [...listed.out.split("\0"), ...(untracked.ok ? untracked.out.split("\0") : [])].filter(Boolean);
  const missing = unlandedProcessFiles(paths, self, outer);
  const where = tildePath(outer);
  if (missing.length === 0) {
    console.log(`process-gate: ok — ${where} has this branch's process files, which sub-sessions read`);
    return;
  }
  const branch = gitOut(["symbolic-ref", "--quiet", "--short", "HEAD"], outer);
  console.log(`process-gate: ⚠︎ this branch's process change is not on ${where} yet, and sub-sessions started into worktrees read that checkout's .claude/, not this branch's:`);
  missing.forEach(({ path, detail }, i) => console.log(`  ${i + 1}. ${path}: ${detail}`));
  console.log(
    `Land the change there first (${branch ? `land this branch on ${branch}, the branch ${where} has checked out` : `${where} is on a detached HEAD: check out the base there and land this branch on it`}), then start them; or start them outside the checkout (use_worktree: false shares this one). Until then they run the old process.`,
  );
  process.exitCode = 1;
}
