// What `worktree-flow` knows about the worktrees: each one's base, uncommitted files, how far it is
// ahead or behind, whether its work landed, and what may happen to it (`verdictFor`). The facts every
// command of `worktree-flow.mjs` starts from; the pure parsers of git's output are here too.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gitOut, gitResult as git } from "../lib/git.mjs";
import { parseWorktrees } from "../lib/hook-utils.mjs";
import { escapeRegExp, inLedger, kitWritten, readKit } from "../lib/kit-config.mjs";
import { BASE_KEY } from "./session-role.mjs";

const TICKET = /^[A-Z][A-Z0-9]*-\d+$/i;

/** `kit.json` of the checkout at `dir`, read once per checkout. */
export const kits = new Map();
export function kitOf(dir) {
  if (!kits.has(dir)) {
    const kit = readKit(dir);
    kits.set(dir, kit);
    // This checkout's own broken file stops the command in `main`; another worktree's is named once (#119).
    if (kit.error) console.error(`worktree-flow: ${dir}: ${kit.error}; read as the defaults there.`);
  }
  return kits.get(dir);
}

/**
 * A ticket or branch name → the local branch it means. Exact names win; a ticket matches a branch
 * that carries it as a whole segment (`feat/role-sync-APP-427`), and session branches
 * (`claude/…`) only when nothing else does, since those are worktrees, not integration branches.
 * @param {string} input
 * @param {string[]} branches
 * @returns {{ branch: string } | { candidates: string[] }}
 */
export function matchBranch(input, branches) {
  if (branches.includes(input)) return { branch: input };
  if (!TICKET.test(input)) return { candidates: [] };
  const segment = new RegExp(`(^|[-/_])${input}($|[-/_])`, "i");
  const hits = branches.filter((name) => segment.test(name));
  const integration = hits.filter((name) => !name.startsWith("claude/"));
  const pool = integration.length > 0 ? integration : hits;
  return pool.length === 1 ? { branch: pool[0] } : { candidates: pool };
}

/**
 * The integration branch most likely meant when nothing recorded one: the candidate holding the
 * most of this branch, then the project's `baseBranch`, then the one this branch is least behind,
 * then an integration branch (`dev`, `develop`, `development`) over any other. Backup branches
 * (`backup/…`, `backups/…`) are never a base. A fresh worktree cut from `main` is zero ahead of both
 * `main` and an item branch that contains `main`; the third key picks `main`. A worktree cut from
 * `main` before the project moved its integration to `baseBranch` holds as much of `baseBranch`
 * (which contains that `main` commit) as of `main`, so `baseBranch` wins although it is further ahead.
 * @param {{ name: string, ahead: number, behind: number }[]} candidates ahead/behind of the worktree branch versus each
 * @param {string | null} [preferred] `kit.json` `baseBranch`, which wins among the branches holding the most
 */
export function guessBase(candidates, preferred = null) {
  const rank = (name) => {
    const integration = INTEGRATION_BRANCHES.indexOf(name);
    return integration < 0 ? INTEGRATION_BRANCHES.length : integration;
  };
  const sorted = candidates
    .filter((c) => !BACKUP_BRANCH.test(c.name))
    .sort(
      (a, b) =>
        a.ahead - b.ahead ||
        Number(b.name === preferred) - Number(a.name === preferred) ||
        a.behind - b.behind ||
        rank(a.name) - rank(b.name),
    );
  return sorted[0]?.name ?? null;
}

/** Integration branch names, in the order a tie prefers them after `kit.json` `baseBranch`. */
export const INTEGRATION_BRANCHES = ["dev", "develop", "development"];

/** Branches kept as a copy of history (left behind by a rewrite, say), never a base to land on. */
const BACKUP_BRANCH = /^backups?\//;

/**
 * What can happen to a worktree, from its facts. Pure, so the wording and the safety rule are tested.
 * `landedIn` is an integration branch holding every commit when the base does not (or none was
 * found): work landed on an item branch from a branch whose intent named `main` is still landed.
 * @param {{ main: boolean, self: boolean, branch: string | null, base: string | null, dirty: number, dirtyLedger: number, ahead: number | null, unpushed: number | null, baseUnpushed: number | null, landedIn?: string | null }} f
 * @returns {{ removable: boolean, verdict: string }}
 */
export function verdictFor(f) {
  if (f.main) return { removable: false, verdict: "main checkout" };
  if (f.self) return { removable: false, verdict: "this session" };
  if (f.dirty > 0) return { removable: false, verdict: `${f.dirty} uncommitted file(s) — keep` };
  // Archiving a session detaches its clean worktree into the app's reuse pool ("kept ready for new
  // sessions"), which the app reuses or reaps itself; removing one behind its back is not ours to do.
  if (!f.branch && (f.landedIn || f.ahead === 0)) {
    return {
      removable: false,
      verdict: "idle in the app's reuse pool (detached, merged) — the app reuses or reaps it",
    };
  }
  const ledger = f.dirtyLedger > 0 ? `; ${f.dirtyLedger} ledger record(s) uncommitted, lost on removal` : "";
  if (f.landedIn && (!f.base || f.ahead !== 0)) {
    return {
      removable: true,
      verdict: `merged into ${f.landedIn}${f.base ? `, not its base ${f.base}` : ""}${ledger}`,
    };
  }
  if (!f.base) return { removable: false, verdict: "no base found — record one with `base <ref>`" };
  if (f.ahead === null) return { removable: false, verdict: `cannot compare with ${f.base}` };
  if (f.ahead > 0) {
    const pushed = f.unpushed === null ? "not pushed" : f.unpushed === 0 ? "pushed" : `${f.unpushed} unpushed`;
    return { removable: false, verdict: `${f.ahead} commit(s) not in ${f.base} (${pushed}) — land or keep` };
  }
  if (f.baseUnpushed)
    return { removable: true, verdict: `merged into ${f.base} (push ${f.base}: ${f.baseUnpushed} ahead)${ledger}` };
  return { removable: true, verdict: `merged into ${f.base}${ledger}` };
}

/**
 * `git merge-tree --write-tree --name-only` output → conflicted paths. Exit 1 means conflicts: the
 * first line is the tree, the paths follow up to the blank line before the messages.
 * @param {string} out
 */
export function parseMergeTree(out) {
  const [, ...rest] = out.split(/\r?\n/);
  const end = rest.indexOf("");
  return [...new Set(end === -1 ? rest : rest.slice(0, end))].filter(Boolean);
}

/**
 * `git status --porcelain=v1 -z --untracked-files=all` → one entry per path; a rename or copy
 * carries its source as the next field, which is skipped.
 * @param {string} out
 * @returns {{ code: string, path: string }[]}
 */
export function parseStatusZ(out) {
  const fields = out.split("\0");
  const entries = [];
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    if (field.length < 4) continue;
    const code = field.slice(0, 2);
    entries.push({ code, path: field.slice(3) });
    if (code[0] === "R" || code[0] === "C") i++;
  }
  return entries;
}

export function countRange(range, cwd) {
  const out = gitOut(["rev-list", "--count", range], cwd);
  return out === null ? null : Number(out);
}

function localBranches(cwd) {
  return (gitOut(["for-each-ref", "--format=%(refname:short)", "refs/heads"], cwd) ?? "").split("\n").filter(Boolean);
}

/**
 * `base:` of the SDLC item whose `branch:` is this branch, active or archived, in that worktree:
 * `<paths.sdlc>/<item>/intent.md` or `<paths.sdlc>/archive/<item>/intent.md`, front matter fields
 * `branch:` and `base:`.
 */
function intentBase(root, branch) {
  const sdlc = join(root, ...kitOf(root).paths.sdlc.split("/"));
  for (const dir of [sdlc, join(sdlc, "archive")]) {
    if (!existsSync(dir)) continue;
    for (const item of readdirSync(dir)) {
      const file = join(dir, item, "intent.md");
      if (!existsSync(file)) continue;
      const head = readFileSync(file, "utf8").split(/^---\s*$/m)[1] ?? "";
      const field = (name) => head.match(new RegExp(`^${escapeRegExp(name)}:\\s*(\\S+)`, "m"))?.[1];
      if (field("branch") === branch && field("base")) return field("base");
    }
  }
  return null;
}

/**
 * @param {string | null} branch null for a detached HEAD, which has nothing recorded and is only guessed
 * @param {string} ref the branch, or the detached commit
 * @returns {{ base: string | null, source: "recorded" | "intent" | "guessed" | null }}
 */
function baseOf(branch, ref, root, cwd) {
  const recorded = branch && gitOut(["config", "--get", BASE_KEY(branch)], cwd);
  if (recorded) return { base: recorded, source: "recorded" };
  const fromIntent = branch && intentBase(root, branch);
  if (fromIntent && gitOut(["rev-parse", "--verify", "--quiet", `refs/heads/${fromIntent}`], cwd))
    return { base: fromIntent, source: "intent" };
  const candidates = localBranches(cwd)
    .filter((name) => name !== branch && !name.startsWith("claude/"))
    .map((name) => ({ name, ahead: countRange(`${name}..${ref}`, cwd), behind: countRange(`${ref}..${name}`, cwd) }))
    .filter((c) => c.ahead !== null && c.behind !== null);
  const guess = guessBase(candidates, kitOf(root).baseBranch);
  return { base: guess, source: guess ? "guessed" : null };
}

/**
 * Uncommitted files of a worktree, the ledger's apart. `-uall` lists each untracked file: the
 * collapsed form shows a new `.claude/` as one row, which is not inside the ledger folder, so a
 * worktree holding only an untracked ledger record would read as dirty. `-z`, read raw: `git()`
 * trims the output, and with it the leading space of a first ` M` line, so `slice(3)` cut the
 * path of a modified record to `claude/ledger/…`, outside the ledger folder.
 */
function dirtyCounts(path) {
  const status = spawnSync("git", ["status", "--porcelain=v1", "-z", "--untracked-files=all"], { cwd: path, encoding: "utf8" });
  const kit = kitOf(path);
  const all = status.status === 0 ? parseStatusZ(status.stdout ?? "") : [];
  // The ledger index the hook regenerated and CodeGraph's own files are the kit's hooks' output,
  // not uncommitted work; kept apart so `remove` can clear them. An index with any other change
  // (a hand edit, a staged one) is dirty work, outside the ledger records' accounting (K2).
  const index = `${kit.paths.ledger}/INDEX.md`;
  const isKit = (entry) => kitWritten(entry.path, kit, entry.code === "??") && (entry.path !== index || indexIsHookOutput(path, entry));
  // Once per entry: the index check starts a process (R3).
  const kitSet = new Set(all.filter(isKit));
  const entries = all.filter((entry) => !kitSet.has(entry));
  const ledgerEntries = entries.filter((entry) => entry.path !== index && inLedger(entry.path.replace(/\/$/, ""), kit));
  const kitEntries = [...kitSet];
  const dirtyPaths = entries.filter((entry) => !ledgerEntries.includes(entry)).map((entry) => entry.path);
  return { dirty: dirtyPaths.length, dirtyPaths, dirtyLedger: ledgerEntries.length, ledgerEntries, dirtyKit: kitEntries.length, kitEntries, index };
}

/**
 * Whether the index is the `ledger-stop` hook's: untracked or changed in the work tree only, and
 * what the generator writes now or last wrote, untouched (`session-ledger --index --check`, which
 * writes nothing). Not a guess at what its lines look like: a reworded intro after a kit update is
 * still the hook's, and a hand-added row never is (N1, N3). An index edited since the last Stop, or
 * staged, or deleted, is someone's work; the next Stop rewrites it all the same (T2).
 * @param {string} tree @param {{ code: string, path: string }} entry
 */
function indexIsHookOutput(tree, entry) {
  if (entry.code !== "??" && entry.code !== " M") return false;
  return spawnSync(process.execPath, [SESSION_LEDGER, "--index", "--check"], { cwd: tree, encoding: "utf8" }).status === 0;
}

export function upstreamAhead(branch, cwd) {
  const upstream = gitOut(["rev-parse", "--abbrev-ref", `${branch}@{upstream}`], cwd);
  return upstream ? countRange(`${upstream}..${branch}`, cwd) : null;
}

/**
 * Integration branches among the local branches that contain a worktree's HEAD: its own branch and
 * other session branches (`claude/…`) prove nothing about the work having landed.
 * @param {string[]} containing @param {string | null} own
 */
export function integrationHolders(containing, own) {
  return containing.filter((name) => name && name !== own && !name.startsWith("claude/"));
}

/** The first integration branch containing `head`, or null. */
function landedIn(head, own, cwd) {
  const containing = gitOut(["for-each-ref", "--contains", head, "--format=%(refname:short)", "refs/heads"], cwd);
  return integrationHolders((containing ?? "").split("\n"), own)[0] ?? null;
}

/**
 * Worktrees safe to remove, cheaply enough for the SessionStart brief: on a branch (a detached one
 * is the app's reuse pool), some integration branch already contains the HEAD, and nothing outside
 * the ledger folder is uncommitted. Unlike `status`
 * it guesses no base (a rev-list pair per candidate branch per worktree), so it costs one
 * `for-each-ref` per worktree plus a `git status` only for the merged ones.
 * @returns {{ path: string, branch: string | null }[]}
 */
export function mergedCleanWorktrees(cwd) {
  const self = resolve(gitOut(["rev-parse", "--show-toplevel"], cwd) ?? cwd);
  return parseWorktrees(gitOut(["worktree", "list", "--porcelain"], cwd) ?? "")
    .filter((tree) => !tree.main && tree.branch && resolve(tree.path) !== self && existsSync(tree.path))
    .filter((tree) => landedIn(tree.head, tree.branch, cwd) !== null)
    .filter((tree) => dirtyCounts(tree.path).dirty === 0)
    .map(({ path, branch }) => ({ path, branch }));
}

export function collect(cwd) {
  const self = resolve(gitOut(["rev-parse", "--show-toplevel"], cwd) ?? cwd);
  const trees = parseWorktrees(gitOut(["worktree", "list", "--porcelain"], cwd) ?? "");
  return trees.map((tree) => {
    const isSelf = resolve(tree.path) === self;
    const missing = !existsSync(tree.path);
    const ref = tree.branch ?? tree.head;
    const { base, source } = ref ? baseOf(tree.branch, ref, tree.path, cwd) : { base: null, source: null };
    const counts = missing ? { dirty: 0, dirtyPaths: [], dirtyLedger: 0, ledgerEntries: [], dirtyKit: 0, kitEntries: [], index: null } : dirtyCounts(tree.path);
    const ahead = base && ref ? countRange(`${base}..${ref}`, cwd) : null;
    const behind = base && ref ? countRange(`${ref}..${base}`, cwd) : null;
    const unpushed = tree.branch ? upstreamAhead(tree.branch, cwd) : null;
    const baseUnpushed = base ? upstreamAhead(base, cwd) : null;
    const landed = tree.head && !tree.main && (!base || ahead) ? landedIn(tree.head, tree.branch, cwd) : null;
    const last = gitOut(["log", "-1", "--format=%cs", ref ?? "HEAD"], cwd);
    const facts = {
      main: tree.main,
      self: isSelf,
      branch: tree.branch,
      base,
      ...counts,
      ahead,
      unpushed,
      baseUnpushed,
      landedIn: landed,
    };
    return { ...tree, self: isSelf, missing, baseSource: source, behind, last, ...facts, ...verdictFor(facts) };
  });
}

export function fail(message) {
  console.error(`worktree-flow: ${message}`);
  process.exit(1);
}

/** This checkout from git alone, for `adopt`, which must also run from stdin without the worktree list. */
export function thisWorktree(cwd) {
  const branch = gitOut(["symbolic-ref", "--short", "-q", "HEAD"], cwd);
  if (!branch) fail("this checkout is on a detached HEAD; switch to a branch first");
  const dir = (flag) => resolve(cwd, gitOut(["rev-parse", "--path-format=absolute", flag], cwd) ?? "");
  return {
    path: gitOut(["rev-parse", "--show-toplevel"], cwd),
    branch,
    main: dir("--git-dir") === dir("--git-common-dir"),
  };
}

export function current(cwd) {
  const all = collect(cwd);
  const me = all.find((tree) => tree.self);
  if (!me?.branch) fail("this checkout is on a detached HEAD; switch to a branch first");
  return { all, me };
}

export function resolveRef(input, cwd, { track }) {
  const local = matchBranch(input, localBranches(cwd));
  if ("branch" in local) return local.branch;
  if (local.candidates.length > 1)
    fail(`"${input}" matches several local branches: ${local.candidates.join(", ")} — name one`);
  git(["fetch", "--quiet", "origin"], cwd);
  const remote = (gitOut(["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin"], cwd) ?? "")
    .split("\n")
    .map((name) => name.replace(/^origin\//, ""))
    .filter((name) => name && name !== "HEAD" && name !== "origin");
  const hit = matchBranch(input, remote);
  if (!("branch" in hit))
    fail(
      hit.candidates.length > 1
        ? `"${input}" matches several origin branches: ${hit.candidates.join(", ")}`
        : `no local or origin branch matches "${input}"`,
    );
  if (!track) return hit.branch;
  const made = git(["branch", "--track", hit.branch, `origin/${hit.branch}`], cwd);
  if (!made.ok) fail(made.err);
  console.error(`worktree-flow: created local ${hit.branch} tracking origin/${hit.branch}`);
  return hit.branch;
}

export function usage(args, text) {
  if (!args[0]) fail(`usage: ${text}`);
}

/**
 * The uncommitted files that stop a landing, by name, at most five; for a ledger index that is not
 * the generator's, the way out, since `git-commit-session --worktree` leaves it out (N1). Pure.
 * @param {{ dirtyPaths?: string[], ledgerEntries?: Array<{ path: string }>, index?: string }} tree
 */
export function uncommittedNote(tree) {
  const paths = [...(tree.dirtyPaths ?? []), ...(tree.ledgerEntries ?? []).map((entry) => entry.path)];
  const shown = paths.slice(0, 5).join(", ") + (paths.length > 5 ? ` and ${paths.length - 5} more` : "");
  const index = tree.index && paths.includes(tree.index)
    ? `; ${tree.index} is edited or staged, so not the ledger hook's: commit it by name if the change is yours, else \`session-ledger --index\` writes it again`
    : "";
  return `${shown}${index}`;
}

export const SESSION_LEDGER = join(dirname(fileURLToPath(import.meta.url)), "session-ledger.mjs");
