// `worktree-flow regenerate` and `integrate`: merges that touch computed files. `regenerate` settles a
// conflicted backlog, generated file or ledger index during a merge; `integrate` merges the
// sub-sessions' tips in a throwaway tree, so the checks can run on them together.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gitOut, gitResult as git } from "../lib/git.mjs";
import { matchesAny } from "../lib/globs.mjs";
import { inLedger, readKit } from "../lib/kit-config.mjs";
import { backlogPath, mergeBacklog } from "./backlog-merge.mjs";
import { countRange, current, fail, kitOf, SESSION_LEDGER, thisWorktree } from "./worktree-facts.mjs";
import { adoptInstallPlan, installAfterAdopt } from "./worktree-install.mjs";

/**
 * Which conflicted paths each `kit.json` `regenerate` rule rebuilds, and the ones no rule takes.
 * Pure. @param {string[]} unmerged @param {Array<{ match: string[], command: string }>} rules
 */
export function regeneratePlan(unmerged, rules) {
  const taken = new Set();
  const steps = [];
  for (const rule of rules) {
    const paths = unmerged.filter((path) => !taken.has(path) && matchesAny(path, rule.match));
    if (paths.length === 0) continue;
    for (const path of paths) taken.add(path);
    steps.push({ command: rule.command, paths });
  }
  return { steps, left: unmerged.filter((path) => !taken.has(path)) };
}

/**
 * Merge a conflicted `<paths.sdlc>/backlog.md` by its rows from git's three stages, write and
 * stage it; a refusal leaves it conflicted and says why. `--dry-run` reports which of the two.
 * @param {string} top @param {string} path @param {boolean} dryRun
 */
function regenerateBacklog(top, path, dryRun) {
  // Untrimmed, and null for a stage git lacks (no base in add/add, no side in modify/delete).
  const stage = (n) => {
    const shown = spawnSync("git", ["show", `:${n}:${path}`], { cwd: top, encoding: "utf8" });
    return shown.status === 0 ? shown.stdout : null;
  };
  const merged = mergeBacklog({ base: stage(1), ours: stage(2), theirs: stage(3) });
  if ("refused" in merged) {
    // Exit 1 whenever regenerate leaves a file conflicted, so a caller reading only the exit knows (N6).
    process.exitCode = 1;
    return console.log(`${dryRun ? `would leave ${path}` : `${path} left`} conflicted: ${merged.refused}`);
  }
  if (dryRun) return console.log(`would merge ${path} by its rows`);
  writeFileSync(join(top, ...path.split("/")), merged.text);
  const added = git(["add", "--", path], top);
  if (!added.ok) fail(added.err);
  return console.log(`merged ${path} by its rows; staged`);
}

export function cmdRegenerate({ flags, cwd }) {
  const top = thisWorktree(cwd).path;
  // NUL-separated, so a path git would quote (non-ASCII) compares as written.
  const conflicted = (gitOut(["diff", "--name-only", "--diff-filter=U", "-z"], top) ?? "").split("\0").filter(Boolean);
  if (conflicted.length === 0) return console.log("no conflicted files");
  const kit = kitOf(top);
  const backlog = backlogPath(kit.paths.sdlc);
  // A refused backlog stays conflicted: no kit.json rule may take it over (C4).
  if (conflicted.includes(backlog)) regenerateBacklog(top, backlog, flags.has("--dry-run"));
  const index = `${kit.paths.ledger}/INDEX.md`;
  const unmerged = conflicted.filter((path) => path !== backlog && path !== index);
  // Last, so a kit.json rule has settled its files first. Records rarely conflict (one per
  // session), but a record edited on both sides must be resolved before the index is built from it.
  const records = conflictedRecords(conflicted, kit);
  const rebuildIndex = () => {
    if (!conflicted.includes(index)) return;
    if (records.length) {
      // Exit 1: the merge cannot be concluded yet, and a caller reading only the exit must know (K8).
      process.exitCode = 1;
      return console.log(`${index} left conflicted: resolve the conflicted record(s) first, then run regenerate again: ${records.join(", ")}`);
    }
    const error = regenerateLedgerIndex(top, index, flags.has("--dry-run"));
    if (error) fail(error);
  };
  if (unmerged.length === 0) return void rebuildIndex();
  const { steps, left } = regeneratePlan(unmerged, kit.regenerate);
  if (steps.length === 0) {
    rebuildIndex();
    process.exitCode = 1;
    return console.log(`no kit.json regenerate rule matches the conflicted files: ${unmerged.join(", ")}`);
  }
  for (const step of steps) {
    if (flags.has("--dry-run")) {
      console.log(`would regenerate ${step.paths.join(", ")} with \`${step.command}\``);
      continue;
    }
    const ours = git(["checkout", "--ours", "--", ...step.paths], top);
    if (!ours.ok) fail(`could not take this branch's side of ${step.paths.join(", ")}: ${ours.err}`);
    const run = spawnSync(step.command, { cwd: top, shell: true, stdio: "inherit" });
    if (run.status !== 0) fail(`\`${step.command}\` failed (exit ${run.status ?? run.error?.message}); ${step.paths.join(", ")} hold this branch's side, unstaged`);
    const added = git(["add", "--", ...step.paths], top);
    if (!added.ok) fail(added.err);
    console.log(`regenerated ${step.paths.join(", ")} with \`${step.command}\`; staged`);
  }
  rebuildIndex();
  if (left.length) {
    process.exitCode = 1;
    console.log(`still conflicted (no regenerate rule): ${left.join(", ")}`);
  }
  return undefined;
}

/** The file `integrate` leaves in its tree's private git folder, so `--clean` removes only a tree it made. */
const INTEGRATE_MARK = "agent-kit-integrate";

/**
 * The branches `integrate` merges, in order: the ones named, else every other worktree's branch
 * whose base is this branch and that has commits of its own (this session's sub-sessions). Pure.
 * @param {{ branch: string }} me @param {Array<{ self: boolean, main: boolean, branch: string | null, base: string | null, ahead: number | null }>} all
 * @param {string[]} named
 */
function integrateBranches(me, all, named) {
  if (named.length) return named;
  return all.filter((t) => !t.self && !t.main && t.branch && t.base === me.branch && (t.ahead ?? 0) > 0).map((t) => t.branch);
}

/**
 * Merge one branch into the integration tree with a merge commit on its detached HEAD, so no ref
 * moves. A conflict only on files the kit's hooks write (the ledger index) is rebuilt and the
 * merge concluded; any other is aborted and the branch left out, naming the files.
 * @returns {{ ok: true, commits: number } | { ok: false, why: string }}
 */
function integrateOne(dir, branch, kit, quiet) {
  const commits = countRange(`HEAD..${branch}`, dir) ?? 0;
  const env = { ...process.env, GIT_MERGE_AUTOEDIT: "no", GIT_TERMINAL_PROMPT: "0" };
  const options = { cwd: dir, encoding: /** @type {const} */ ("utf8"), env, timeout: INTEGRATE_GIT_TIMEOUT_MS };
  // These merge commits live only in the throwaway tree: nothing pushes them, no branch points at
  // them, and `--clean` deletes them. The project's commit hooks and signing guard commits that
  // will be shared, so skipping them here bypasses no guard; a commit-msg hook that rejects
  // "integrate <branch>" would otherwise leave every branch out (J6). `quiet`: `noHooks`.
  const merged = spawnSync("git", [...quiet, "merge", "--no-verify", "--no-ff", "--no-edit", "-m", `integrate ${branch}`, branch], options);
  if (merged.status === 0) return { ok: true, commits };
  const conflicted = (gitOut(["diff", "--name-only", "--diff-filter=U", "-z"], dir) ?? "").split("\0").filter(Boolean);
  let why = conflicted.length
    ? `conflicts with what was merged before it: ${conflicted.join(", ")}`
    : `merge failed: ${(merged.stderr || merged.stdout || merged.error?.message || "").trim().split("\n")[0]}`;
  if (conflicted.length && conflicted.every((path) => path === `${kit.paths.ledger}/INDEX.md`)) {
    const error = regenerateLedgerIndex(dir, conflicted[0], false, quiet);
    const concluded = error ? null : spawnSync("git", [...quiet, "commit", "--no-verify", "--no-edit"], options);
    if (concluded?.status === 0) return { ok: true, commits };
    why = error ? `the ledger index could not be rebuilt: ${error}` : `the merge could not be concluded: ${(concluded?.stderr || "").trim().split("\n")[0]}`;
  }
  spawnSync("git", [...quiet, "merge", "--abort"], options);
  return { ok: false, why };
}

/**
 * Git options for every step in the integration tree: no hook runs there, post-checkout and
 * post-merge included, since the tree is never worked in or shared (K8); hooks are looked up in
 * `missing`, a folder nobody makes, so git finds none on any OS and nothing is left behind when
 * the run is interrupted (N7, #121). Without signing, for the same reason. @param {string} missing
 */
function noHooks(missing) {
  return ["-c", `core.hooksPath=${missing}`, "-c", "commit.gpgsign=false"];
}

/** How long one git merge or commit in the integration tree may take. */
const INTEGRATE_GIT_TIMEOUT_MS = 120_000;

/**
 * A mid-flight integration run (#91): the sub-sessions' current tips merged into a throwaway,
 * detached worktree outside the repository, so the checks can run on them together before any of
 * them lands. No branch, base or working tree of a session is touched; nothing is forced, reset or
 * stashed. `--clean <path>` deletes that tree and prunes git's record of it.
 */
export function cmdIntegrate({ args, values, cwd }) {
  if (values["--clean"]) return cleanIntegration(resolve(cwd, values["--clean"]), cwd);
  const { me, all } = current(cwd);
  const onto = values["--onto"] ?? me.branch;
  const start = gitOut(["rev-parse", "--verify", "--quiet", `${onto}^{commit}`], cwd);
  if (!start) fail(`no commit ${onto} to integrate onto`);
  const branches = integrateBranches(me, all, args);
  if (branches.length === 0) fail(`no worktree branch has ${me.branch} as its base and commits of its own; name the branches to integrate`);
  const missing = branches.filter((branch) => !gitOut(["rev-parse", "--verify", "--quiet", `${branch}^{commit}`], cwd));
  if (missing.length) fail(`no branch or commit ${missing.join(", ")}`);
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "agent-kit-integrate-")));
  const quiet = noHooks(join(tmpdir(), `agent-kit-no-hooks-${randomUUID()}`));
  const added = git([...quiet, "worktree", "add", "--detach", dir, start], cwd);
  if (!added.ok) {
    rmSync(dir, { recursive: true, force: true });
    fail(`could not make the integration tree: ${added.err}`);
  }
  const left = [];
  // Until the "next:" line the tree is half made: any failure removes it, never leaving one that
  // holds a merge in progress or that `--clean` would refuse for want of its mark (J7).
  let ready = false;
  let failure = "";
  try {
    const gitDir = gitOut(["rev-parse", "--path-format=absolute", "--git-dir"], dir);
    if (!gitDir) throw new Error(`no git folder for ${dir}`);
    writeFileSync(join(gitDir, INTEGRATE_MARK), `${onto}\n`);
    console.log(`integrate: a throwaway tree at ${dir}, detached at ${onto} (${start.slice(0, 7)}); no branch is moved`);
    const kit = kitOf(dir);
    for (const branch of branches) {
      const result = integrateOne(dir, branch, kit, quiet);
      if (result.ok) console.log(`✓ ${branch} merged (${result.commits} commit(s))`);
      else {
        left.push(branch);
        console.log(`✗ ${branch} left out: ${result.why}`);
      }
    }
    // A fresh tree has no dependencies; the checks need them.
    const nodeModulesMissing = existsSync(join(dir, "package.json")) && !existsSync(join(dir, "node_modules"));
    installAfterAdopt(adoptInstallPlan({ changed: [], nodeModulesMissing, install: readKit(dir).commands.install }), dir);
    ready = true;
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  } finally {
    if (!ready) {
      rmSync(dir, { recursive: true, force: true });
      git(["worktree", "prune"], cwd);
    }
  }
  if (!ready) fail(`integrate stopped (${failure}); its tree at ${dir} is removed and no branch moved`);
  console.log(
    `next: run the project's checks in ${dir} through the check runner (it runs from the folder its caller names), then \`worktree-flow integrate --clean ${dir}\``,
  );
  if (left.length) process.exitCode = 1;
  return undefined;
}

/**
 * Delete a tree `integrate` made and prune git's record of it. The path must resolve to that tree's
 * own top level (not a folder inside it) and carry the mark; a symlink is followed to the tree it
 * names, which is what gets deleted (J8). Anything else is refused.
 */
function cleanIntegration(dir, cwd) {
  const refuse = () => fail(`${dir} is not a tree worktree-flow integrate made; nothing removed`);
  if (!existsSync(dir)) refuse();
  const real = realpathSync.native(dir);
  const top = gitOut(["rev-parse", "--show-toplevel"], real);
  const gitDir = gitOut(["rev-parse", "--path-format=absolute", "--git-dir"], real);
  if (!top || !gitDir || realpathSync.native(top) !== real || !existsSync(join(gitDir, INTEGRATE_MARK))) refuse();
  // Our own temporary folder, build output and all: deleted as a folder, then git forgets it.
  rmSync(real, { recursive: true, force: true });
  const pruned = git(["worktree", "prune"], cwd);
  if (!pruned.ok) fail(`removed ${real}, but git worktree prune failed: ${pruned.err}`);
  console.log(`integrate: removed ${real}; no branch was moved`);
}

/**
 * A conflicted ledger `INDEX.md`: the `ledger-stop` hook computes it from the records, so it is
 * rebuilt from the merged ones (`session-ledger --index`) and staged, never merged by hand (#93).
 * Returns the error, or "". @param {string} top @param {string} path @param {boolean} dryRun
 * @param {string[]} [gitOptions] put before each git command (`integrate`'s: no hooks)
 */
function regenerateLedgerIndex(top, path, dryRun, gitOptions = []) {
  if (dryRun) return (console.log(`would rebuild ${path} from the merged records`), "");
  const ours = git([...gitOptions, "checkout", "--ours", "--", path], top);
  if (!ours.ok) return `could not take this branch's side of ${path}: ${ours.err}`;
  const run = spawnSync(process.execPath, [SESSION_LEDGER, "--index"], { cwd: top, encoding: "utf8" });
  if (run.status !== 0) return `session-ledger --index failed (${(run.stderr || run.stdout || `exit ${run.status}`).trim()}); ${path} holds this branch's side, unstaged`;
  const added = git(["add", "--", path], top);
  if (!added.ok) return added.err;
  return (console.log(`rebuilt ${path} from the merged records; staged`), "");
}

/**
 * The conflicted ledger records among `conflicted`, the index apart: while one is left, a rebuilt
 * index would carry its conflict markers into a row (J10). Pure.
 * @param {string[]} conflicted @param {{ paths: { ledger: string } }} kit
 */
function conflictedRecords(conflicted, kit) {
  return conflicted.filter((path) => path !== `${kit.paths.ledger}/INDEX.md` && inLedger(path, kit));
}
