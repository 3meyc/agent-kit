// `worktree-flow adopt` and `deps`: move a fresh worktree onto the branch it should start from, and
// reinstall dependencies when that move, or a merge of the base, changed them.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitOut, gitResult as git } from "../lib/git.mjs";
import { inLedger, readKit } from "../lib/kit-config.mjs";
import { BASE_KEY } from "./session-role.mjs";
import { countRange, fail, kitOf, parseStatusZ, resolveRef, thisWorktree, usage } from "./worktree-facts.mjs";
import { adoptInstallPlan, installAfterAdopt } from "./worktree-install.mjs";

/**
 * What `adopt` does with each uncommitted path before `git checkout -B`. A fresh worktree is not
 * empty: the SessionStart hooks may write `.codegraph/` and the ledger's `INDEX.md`, which one
 * branch neither tracks nor ignores while another tracks `.codegraph/.gitignore` byte for byte. So
 * an untracked file the target lacks is carried along untouched (checkout leaves it alone), one
 * identical to the target's copy is dropped (checkout writes it back), and anything else — a
 * tracked edit, or an untracked file the target holds differently — is the session's own work.
 * Ledger paths (`kit.json` `paths.ledger`) are never in the way.
 * @param {{ code: string, path: string, target: "absent" | "same" | "differs" | null }[]} entries
 *   `target` compares an untracked path with the target's tree; null for a tracked change
 * @param {string} [ledger] the ledger folder, repo-relative
 * @returns {{ drop: string[], blockers: string[] }}
 */
export function adoptPlan(entries, ledger = ".claude/ledger") {
  const drop = [];
  const blockers = [];
  const kit = { paths: { ledger } };
  for (const { code, path, target } of entries) {
    if (inLedger(path, kit)) continue;
    if (code !== "??") blockers.push(path);
    else if (target === "same") drop.push(path);
    else if (target !== "absent") blockers.push(path);
  }
  return { drop, blockers };
}

function compareWithTarget(path, target, cwd) {
  const theirs = gitOut(["rev-parse", "--verify", "--quiet", `${target}:${path}`], cwd);
  if (!theirs) return "absent";
  return gitOut(["hash-object", "--", path], cwd) === theirs ? "same" : "differs";
}

/**
 * The commits of `<target>..HEAD` that no other branch holds, local or on a remote (this branch's
 * own remote copy aside): the ones only this session has. The rest it inherited from the branch the
 * desktop app cut it from, and moving the branch off them loses nothing.
 * @param {string} target @param {string} branch @param {string} cwd
 */
function ownCommits(target, branch, cwd) {
  const out = gitOut(["rev-list", "HEAD", "--not", target, `--exclude=${branch}`, "--branches", `--exclude=*/${branch}`, "--remotes"], cwd);
  return out === null ? null : out.split("\n").filter(Boolean);
}

/**
 * The other branches that hold the newest commit of `<target>..HEAD` that is not the session's
 * own, for naming where the inherited commits live. @param {string} target @param {string} branch
 * @param {string[]} own @param {string} cwd
 */
function holdersOfInherited(target, branch, own, cwd) {
  const mine = new Set(own);
  const inherited = (gitOut(["rev-list", `${target}..HEAD`], cwd) ?? "").split("\n").find((sha) => sha && !mine.has(sha));
  if (!inherited) return [];
  const refs = (gitOut(["for-each-ref", "--contains", inherited, "--format=%(refname)", "refs/heads", "refs/remotes"], cwd) ?? "").split("\n");
  return refs
    .filter((ref) => ref && ref !== `refs/heads/${branch}` && !/^refs\/remotes\/[^/]+\/HEAD$/.test(ref) && !(ref.startsWith("refs/remotes/") && ref.endsWith(`/${branch}`)))
    .map((ref) => ref.replace(/^refs\/(heads|remotes)\//, ""));
}

/**
 * What `adopt` may do with the commits a worktree has that `<target>` lacks. Pure.
 * @param {{ branch: string, target: string, ahead: number, own: number, holders: string[], reset: boolean, ref: string }} f
 *   `ahead` commits in `<target>..HEAD`; `own` those no other branch holds; `ref` the name the
 *   caller passed, for the command to repeat
 * @returns {{ ok: true, note?: string } | { ok: false, message: string }}
 */
export function adoptVerdict({ branch, target, ahead, own, holders, reset, ref }) {
  if (ahead === 0) return { ok: true };
  const where = holders.length ? holders.join(", ") : "other branches";
  if (own === ahead) return { ok: false, message: `${branch} has ${own} commit(s) not in ${target}; merge ${target} in instead of adopting` };
  if (own > 0) {
    return {
      ok: false,
      message: `${branch} has ${own} commit(s) of its own and ${ahead - own} not in ${target} that it inherited from ${where}; adopting would drop its own, and merging ${target} in would land the inherited ones: cherry-pick its own onto ${target} instead`,
    };
  }
  if (!reset) {
    return {
      ok: false,
      message: `${branch} was cut from ${where}: its ${ahead} commit(s) not in ${target} are held there too, none is this session's own, and they stay there. \`worktree-flow adopt ${ref} --reset-inherited\` moves ${branch} onto ${target}; do not merge ${target} in, or landing would carry them`,
    };
  }
  return { ok: true, note: `left ${ahead} inherited commit(s) to ${where}` };
}

export function cmdAdopt({ args, flags, cwd }) {
  usage(args, "adopt <APP-123 | branch> [--reset-inherited]");
  const me = thisWorktree(cwd);
  if (me.main) fail("adopt only re-points a linked worktree, never the main checkout");
  const target = resolveRef(args[0], cwd, { track: true });
  const ahead = countRange(`${target}..HEAD`, cwd) ?? 0;
  // A failed git call counts every commit as the session's own: the old, safe refusal.
  const own = ahead > 0 ? ownCommits(target, me.branch, cwd) : [];
  const verdict = adoptVerdict({
    branch: me.branch,
    target,
    ahead,
    own: own === null ? ahead : own.length,
    holders: ahead > 0 && own !== null ? holdersOfInherited(target, me.branch, own, cwd) : [],
    reset: flags.has("--reset-inherited"),
    ref: args[0],
  });
  if (!verdict.ok) fail(verdict.message);
  // Porcelain paths are relative to the worktree root, and `git()` trims the leading space of " M".
  const top = me.path;
  const status = spawnSync("git", ["status", "--porcelain=v1", "-z", "--untracked-files=all"], {
    cwd: top,
    encoding: "utf8",
  });
  const entries = parseStatusZ(status.stdout ?? "").map((entry) => ({
    ...entry,
    target: entry.code === "??" ? compareWithTarget(entry.path, target, top) : null,
  }));
  const ledger = kitOf(top).paths.ledger;
  const { drop, blockers } = adoptPlan(entries, ledger);
  if (blockers.length > 0) {
    fail(`${blockers.length} uncommitted file(s) outside ${ledger}/: ${blockers.join(", ")}; commit or move them first`);
  }
  const saved = drop.map((path) => ({ path, bytes: readFileSync(join(top, path)) }));
  for (const { path } of saved) unlinkSync(join(top, path));
  const before = gitOut(["rev-parse", "HEAD"], top);
  const moved = git(["checkout", "-B", me.branch, target], top);
  if (!moved.ok) {
    for (const { path, bytes } of saved) writeFileSync(join(top, path), bytes);
    fail(moved.err);
  }
  git(["config", BASE_KEY(me.branch), target], cwd);
  console.log(
    `${me.branch} now starts at ${target} (${gitOut(["rev-parse", "--short", "HEAD"], cwd)}); base recorded${verdict.note ? `; ${verdict.note}` : ""}`,
  );
  // The SessionStart setup installed dependencies for the old commit; the new one may need others.
  const changed = (gitOut(["diff", "--name-only", before, "HEAD"], top) ?? "").split("\n").filter(Boolean);
  const nodeModulesMissing = existsSync(join(top, "package.json")) && !existsSync(join(top, "node_modules"));
  // Read afresh: the target's kit.json, not the one cached before the checkout.
  installAfterAdopt(adoptInstallPlan({ changed, nodeModulesMissing, install: readKit(top).commands.install }), top);
}

/**
 * After a merge of the base (or any move of HEAD), reinstall dependencies when a lockfile or
 * manifest differs between `<from>` and HEAD, or `node_modules` is missing: the same rule `adopt`
 * applies. `<from>` defaults to `ORIG_HEAD`, which git sets before a merge, reset or rebase.
 */
export function cmdDeps({ args, cwd }) {
  const top = thisWorktree(cwd).path;
  const from = args[0] ?? "ORIG_HEAD";
  if (!gitOut(["rev-parse", "--verify", "--quiet", `${from}^{commit}`], top)) fail(`no commit ${from} to compare with; pass one`);
  const changed = (gitOut(["diff", "--name-only", from, "HEAD"], top) ?? "").split("\n").filter(Boolean);
  const nodeModulesMissing = existsSync(join(top, "package.json")) && !existsSync(join(top, "node_modules"));
  const plan = adoptInstallPlan({ changed, nodeModulesMissing, install: readKit(top).commands.install });
  if (plan.action === "none") return console.log(`worktree-flow: no dependency file changed since ${from}; nothing to install`);
  installAfterAdopt(plan, top);
  return undefined;
}
