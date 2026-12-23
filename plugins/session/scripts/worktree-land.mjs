// `worktree-flow land` and `merge`: move a branch forward to finished work. `land` only ever
// fast-forwards the base; `merge` writes a merge commit into a branch no worktree has checked out.
// Neither pushes.
import { spawnSync } from "node:child_process";
import { gitOut, gitResult as git } from "../lib/git.mjs";
import { parseWorktrees } from "../lib/hook-utils.mjs";
import { readKit } from "../lib/kit-config.mjs";
import { countRange, current, fail, parseMergeTree, uncommittedNote, upstreamAhead } from "./worktree-facts.mjs";
import { installDrift, landInstallHint, staleInstallLine } from "./worktree-install.mjs";

/** Why this worktree cannot land yet ("" when it can): it must be committed and already contain its base. */
function landRefusal(me, cwd) {
  if (me.main) return "land runs in the worktree being landed, not in the main checkout";
  if (!me.base) return "no base found; record one with `base <ref>`";
  if (me.dirty > 0 || me.dirtyLedger > 0) return `commit everything first, the ledger record included: ${uncommittedNote(me)}`;
  if (countRange(`HEAD..${me.base}`, cwd) > 0) {
    return `${me.base} has commits this branch lacks: merge it in here first (app: sync_with_base_branch, or git merge ${me.base}), resolve, run the checks, then land again`;
  }
  return "";
}

/**
 * A base checked out elsewhere is moved by that checkout's own merge, so its index and files
 * follow, and git refuses there if a neighbour's uncommitted edit would be overwritten. A base
 * checked out nowhere is moved by compare-and-swap on the ref.
 */
function fastForward(me, holder, cwd) {
  if (holder) return git(["-C", holder.path, "merge", "--ff-only", me.branch], cwd);
  const head = gitOut(["rev-parse", "HEAD"], cwd);
  return git(["update-ref", `refs/heads/${me.base}`, head, gitOut(["rev-parse", me.base], cwd)], cwd);
}

export function cmdLand({ flags, cwd }) {
  const { me, all } = current(cwd);
  // `--report` is a dry run for /close-out's preload, which must load in exactly the states `land`
  // refuses (base ahead, files uncommitted): Claude Code drops the whole command on a non-zero exit.
  const report = flags.has("--report");
  const refusal = landRefusal(me, cwd);
  if (refusal) return report ? console.log(`cannot land yet: ${refusal}`) : fail(refusal);
  const ahead = countRange(`${me.base}..HEAD`, cwd);
  if (ahead === 0) return console.log(`${me.base} already contains ${me.branch}; nothing to land`);
  const holder = all.find((tree) => tree.branch === me.base);
  if (report || flags.has("--dry-run")) {
    const plan = holder
      ? `git -C ${holder.path} merge --ff-only ${me.branch}`
      : `git update-ref refs/heads/${me.base} ${me.branch}`;
    return console.log(`would fast-forward ${me.base} by ${ahead} commit(s): ${plan}`);
  }
  const before = gitOut(["rev-parse", me.base], cwd);
  const result = fastForward(me, holder, cwd);
  if (!result.ok) fail(`fast-forward of ${me.base} refused: ${result.err.split("\n")[0]}`);
  const unpushed = upstreamAhead(me.base, cwd);
  const push = unpushed ? `; ${me.base} is ${unpushed} ahead of its upstream — push it when ready` : "";
  console.log(`landed ${ahead} commit(s) on ${me.base}${push}`);
  // The checkout holding the base keeps the node_modules of its old commit (#126): say so, never install there.
  if (holder) {
    const changed = (gitOut(["diff", "--name-only", before, "HEAD"], cwd) ?? "").split("\n").filter(Boolean);
    const install = readKit(holder.path).commands.install;
    const hint = landInstallHint({ changed, base: me.base, holderPath: holder.path, install });
    if (hint) console.log(hint);
    // A checkout already behind before this landing (F27): what its package manager installed
    // there against its lockfile.
    else {
      const drift = installDrift(holder.path);
      if (drift) console.log(staleInstallLine({ drift, base: me.base, holderPath: holder.path, install }));
    }
  }
  return undefined;
}

/**
 * What `merge <from> into <branch>` does, from its facts. Pure, so the safety rules are tested.
 * A branch checked out somewhere is merged there, where its index and files follow and a conflict
 * can be resolved; one checked out nowhere is merged without a checkout, which can only take a
 * merge that needs no resolving.
 * @param {{ branch: string, from: string, holder: string | null, upToDate: boolean, fastForward: boolean, conflicts: string[] | null }} f
 *   `holder`: the worktree path that has `branch` checked out; `conflicts`: null before prediction
 * @returns {{ action: "refuse" | "none" | "fast-forward" | "merge", message: string }}
 */
export function mergeIntoVerdict({ branch, from, holder, upToDate, fastForward, conflicts }) {
  if (holder) {
    return {
      action: "refuse",
      message: `${branch} is checked out at ${holder}: merge there (git merge ${from}), where a conflict can be resolved`,
    };
  }
  if (upToDate) return { action: "none", message: `${branch} already contains ${from}; nothing to merge` };
  if (fastForward) return { action: "fast-forward", message: `${branch} has no commits ${from} lacks` };
  if (conflicts && conflicts.length > 0) {
    return {
      action: "refuse",
      message: `merging ${from} into ${branch} conflicts in ${conflicts.join(", ")}; resolve it in a worktree on ${branch} (worktree-flow adopt ${branch} in a fresh one), never here`,
    };
  }
  return { action: "merge", message: "" };
}

/**
 * The merge commit's message, worded as `git merge` words it, plus trailers.
 * @param {string} from as the caller named it @param {string | null} full its full ref name, if any
 * @param {string} branch @param {string[]} trailers
 */
export function mergeMessage(from, full, branch, trailers) {
  const kind = full?.startsWith("refs/heads/")
    ? "branch"
    : full?.startsWith("refs/remotes/")
      ? "remote-tracking branch"
      : full?.startsWith("refs/tags/")
        ? "tag"
        : "commit";
  const subject = `Merge ${kind} '${from}' into ${branch}`;
  return trailers.length ? `${subject}\n\n${trailers.join("\n")}\n` : `${subject}\n`;
}

/**
 * `merge <from> into <branch>`: merge into a branch no worktree has checked out (#69), which `/git`
 * cannot reach since it commits in the current tree. The literal `into` keeps the two refs from
 * being swapped. Conflicts are predicted with `merge-tree` and refuse the merge; otherwise
 * `commit-tree` builds the commit from the merged tree and `update-ref` moves the branch only from
 * the tip it was read at, so a concurrent move fails instead of being lost. The commit carries the
 * calling session's `Session-Id` trailer, which is how its ledger record lists it.
 */
export function cmdMerge({ args, flags, values, cwd }) {
  if (args.length !== 3 || args[1] !== "into") fail("usage: merge <from> into <branch> [--dry-run] [--trailer <text>]");
  const [from, , branch] = args;
  const old = gitOut(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], cwd);
  if (!old) fail(`no local branch ${branch}`);
  const theirs = gitOut(["rev-parse", "--verify", "--quiet", `${from}^{commit}`], cwd);
  if (!theirs) fail(`${from} names no commit`);
  const trees = parseWorktrees(gitOut(["worktree", "list", "--porcelain"], cwd) ?? "");
  const holder = trees.find((tree) => tree.branch === branch)?.path ?? null;
  const ancestor = (a, b) => git(["merge-base", "--is-ancestor", a, b], cwd).status === 0;
  const facts = {
    branch,
    from,
    holder,
    upToDate: ancestor(theirs, old),
    fastForward: ancestor(old, theirs),
    conflicts: null,
  };
  let tree = null;
  if (!facts.holder && !facts.upToDate && !facts.fastForward) {
    const result = git(["merge-tree", "--write-tree", "--name-only", old, theirs], cwd);
    if (result.status !== 0 && result.status !== 1) fail(`merge-tree failed: ${result.err.split("\n")[0]}`);
    facts.conflicts = result.status === 1 ? parseMergeTree(result.out) : [];
    tree = result.out.split(/\r?\n/)[0];
  }
  const verdict = mergeIntoVerdict(facts);
  if (verdict.action === "refuse") fail(verdict.message);
  if (verdict.action === "none") return console.log(verdict.message);
  const count = countRange(`${old}..${theirs}`, cwd);
  const dryRun = flags.has("--dry-run");
  let target = theirs;
  if (verdict.action === "fast-forward") {
    if (dryRun) return console.log(`would fast-forward ${branch} by ${count} commit(s) to ${from}; no merge commit`);
  } else {
    if (dryRun) return console.log(`would merge ${from} (${count} commit(s)) into ${branch}: no conflicts`);
    const trailers = [
      process.env.CLAUDE_CODE_SESSION_ID && `Session-Id: ${process.env.CLAUDE_CODE_SESSION_ID}`,
      values["--trailer"],
    ].filter(Boolean);
    const full = gitOut(["rev-parse", "--symbolic-full-name", from], cwd) || null;
    const message = mergeMessage(from, full, branch, trailers);
    const made = spawnSync("git", ["commit-tree", tree, "-p", old, "-p", theirs, "-F", "-"], {
      cwd,
      encoding: "utf8",
      input: message,
    });
    if (made.status !== 0) fail(`commit-tree failed: ${(made.stderr ?? "").trim().split("\n")[0]}`);
    target = made.stdout.trim();
  }
  const moved = git(["update-ref", `refs/heads/${branch}`, target, old], cwd);
  if (!moved.ok) fail(`${branch} moved while merging, so it was left as it is: ${moved.err.split("\n")[0]}`);
  if (verdict.action === "fast-forward") {
    return console.log(`fast-forwarded ${branch} by ${count} commit(s) to ${from}; no merge commit, so nothing for the ledger`);
  }
  const recorded = process.env.CLAUDE_CODE_SESSION_ID ? "; its Session-Id trailer lists it in this session's record" : "";
  return console.log(`merged ${from} (${count} commit(s)) into ${branch} as ${target.slice(0, 7)}${recorded}; nothing pushed`);
}
