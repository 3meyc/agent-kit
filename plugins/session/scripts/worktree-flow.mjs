import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { changeLabel, closeIssueCommand, closingPattern, forgeOf, issueFacts, mergedChanges, orGitHub } from "../lib/forge.mjs";
import { isDirectRun, isProcessPath, parseWorktrees } from "../lib/hook-utils.mjs";
import { matchesAny } from "../lib/globs.mjs";
import { describeSettingsDiff, outerCheckout, settingsDiff, tildePath } from "../lib/worktree-settings.mjs";
import { CODEGRAPH_FILES, checkoutRoot, escapeRegExp, inLedger, kitBrokenStop, kitWritten, readKit } from "../lib/kit-config.mjs";
import { backlogPath, ensureBacklogMerge, mergeBacklog, unionLineNote } from "./backlog-merge.mjs";
import { ALLOW_KEY, BASE_KEY, ROLE_KEY, allowedParentGlobs, sessionRole } from "./session-role.mjs";

/**
 * The branch-and-worktree side of a session, from start to close-out (`worktree-flow` on the Bash
 * PATH, from the plugin's `bin/`):
 *
 *   worktree-flow status [--json]    every worktree: base, merged, pushed, dirty, verdict
 *   worktree-flow resolve <ref>      local branch for a work item (APP-123) or name; tracks origin's if only it exists
 *   worktree-flow base [<ref>]       show, or record, this branch's integration branch
 *   worktree-flow role [child|main]  show, or record, whether this is a sub-session (`session-role.mjs`)
 *   worktree-flow adopt <ref>        move a fresh worktree (no commits of its own) onto <ref>, then
 *                                    reinstall dependencies when a lockfile or manifest changed;
 *                                    `--reset-inherited` when its commits are another branch's
 *   worktree-flow deps [<from>]      the same reinstall after a merge of the base (from ORIG_HEAD)
 *   worktree-flow conflicts [--json] predicted merge conflicts with the base and every active worktree
 *   worktree-flow land [--dry-run]   fast-forward the base to this branch; never merges, never pushes
 *   worktree-flow land --dry-run --report   the same dry run, exiting 0 on a refusal too (close-out's preload)
 *   worktree-flow merge <from> into <branch> [--dry-run]   merge into a branch no worktree has checked out (`cmdMerge`)
 *   worktree-flow regenerate [--dry-run]    merge a conflicted backlog by its rows; rebuild conflicted generated files by `kit.json` `regenerate`, and the ledger index from the records
 *   worktree-flow allow [<glob>...]  show, or record on the user's word, parent-owned paths this sub-session may edit
 *   worktree-flow integrate [<branch>...] [--onto <ref>] | --clean <path>
 *                                    mid-flight: sub-sessions' tips merged in a throwaway tree, for the checks
 *   worktree-flow remove <path>      remove a clean worktree whose commits are all in its base
 *   worktree-flow stale-remote [--base <b>] [--landing] [<branch>...]
 *                                    which branches on origin the base already holds; deletes nothing
 *   worktree-flow issues [--base <b>] [--json]
 *                                    the issues the landing's commits close or mention; closes nothing
 *   worktree-flow process-gate       exit 1 when this branch's process files are not yet on the checkout
 *                                    sub-sessions started into worktrees read (`cmdProcessGate`)
 *
 * A base comes from, in order: what `base <ref>` recorded (git config `branch.<name>.kitBase`), the
 * `base:` of the SDLC item whose `branch:` is this branch (`kit.json` `paths.sdlc`), else a
 * guess among the local branches (`guessBase`), with `kit.json` `baseBranch` (default `dev`) first
 * among those holding the most of this branch, `dev`, `develop` or `development` next, and never a
 * `backup/` branch.
 *
 * The desktop app cuts a worktree from the branch picked on its New session screen but knows
 * nothing about where the work lands afterwards; this fills that gap. `land` is fast-forward only
 * on purpose: the base is merged into the worktree branch first, so a conflict is resolved by the session that made the
 * change, in its own worktree, and the integration branch never receives a conflicted merge.
 */

const TICKET = /^[A-Z][A-Z0-9]*-\d+$/i;

/** `kit.json` of the checkout at `dir`, read once per checkout. */
const kits = new Map();
function kitOf(dir) {
  if (!kits.has(dir)) {
    const kit = readKit(dir);
    kits.set(dir, kit);
    // This checkout's own broken file stops the command in `main`; another worktree's is named once (#119).
    if (kit.error) console.error(`worktree-flow: ${dir}: ${kit.error}; read as the defaults there.`);
  }
  return kits.get(dir);
}

function git(args, cwd) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  return {
    ok: result.status === 0,
    status: result.status,
    out: (result.stdout ?? "").trim(),
    err: (result.stderr ?? "").trim(),
  };
}

function gitOut(args, cwd) {
  const result = git(args, cwd);
  return result.ok ? result.out : null;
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
const INTEGRATION_BRANCHES = ["dev", "develop", "development"];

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

/** Files whose change between two commits means the installed dependencies may no longer match. */
const DEPENDENCY_FILE =
  /(^|\/)(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|bun\.lockb?|pyproject\.toml|uv\.lock|poetry\.lock|requirements[^/]*\.txt)$/;

/**
 * A `kit.json` command string → its argv, so it spawns without a shell; null when it needs one
 * (an operator, a redirect, a variable, a substitution), since splitting `pnpm install && pnpm build`
 * would hand `&&`, `pnpm` and `build` to `pnpm install` as packages to add. Quotes group, then go. Pure.
 * @param {string} line
 * @returns {string[] | null}
 */
export function commandArgv(line) {
  const argv = [];
  let word = null;
  let quote = null;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null;
      else word += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      word ??= "";
    } else if (/\s/.test(ch)) {
      if (word !== null) argv.push(word);
      word = null;
    } else if (/[&|;<>$`()\\%^]/.test(ch)) return null;
    else word = (word ?? "") + ch;
  }
  if (quote) return null;
  if (word !== null) argv.push(word);
  return argv.length ? argv : null;
}

/**
 * Whether `adopt` installs dependencies after its checkout, from the facts. Pure.
 * @param {{ changed: string[], nodeModulesMissing: boolean, install: string | undefined }} f
 *   `changed` the paths that differ between the old and the new commit; `nodeModulesMissing` true
 *   when the checkout has a `package.json` but no `node_modules`; `install` `kit.json` `commands.install`
 * @returns {{ action: "none" } | { action: "run", reason: string, argv: string[] } | { action: "hint", reason: string, why: string }}
 */
export function adoptInstallPlan({ changed, nodeModulesMissing, install }) {
  const files = changed.filter((path) => DEPENDENCY_FILE.test(path));
  if (files.length === 0 && !nodeModulesMissing) return { action: "none" };
  const shown = files.slice(0, 3).join(", ") + (files.length > 3 ? ` and ${files.length - 3} more` : "");
  const reason = files.length ? `${shown} changed` : "node_modules is missing";
  if (!install) return { action: "hint", reason, why: "kit.json sets no commands.install" };
  const argv = commandArgv(install);
  if (!argv) return { action: "hint", reason, why: `kit.json commands.install \`${install}\` needs a shell` };
  return { action: "run", reason, argv };
}

const INSTALL_TIMEOUT_MS = 600_000;

/**
 * Runs the install `adoptInstallPlan` chose and prints one line for it; never exits, since the
 * checkout already succeeded. pnpm and npm are `.cmd` shims on Windows, which Node spawns only
 * through a shell, so Windows gets the argv joined (it holds no shell syntax, `commandArgv` saw to
 * that) as `worktree-setup` does; elsewhere the argv spawns directly. Output is captured: only the
 * last lines of a failure are shown.
 */
function installAfterAdopt(plan, top) {
  if (plan.action === "none") return;
  if (plan.action === "hint") {
    console.log(`worktree-flow: ${plan.reason}; dependencies not reinstalled (${plan.why}): run the install by hand`);
    return;
  }
  const shown = plan.argv.map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg)).join(" ");
  console.log(`worktree-flow: ${plan.reason}; running \`${shown}\``);
  const options = { cwd: top, encoding: "utf8", timeout: INSTALL_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 };
  const result =
    process.platform === "win32"
      ? spawnSync(shown, { ...options, shell: true })
      : spawnSync(plan.argv[0], plan.argv.slice(1), options);
  if (result.status === 0) return console.log(`worktree-flow: \`${shown}\` done`);
  const cause = result.error ? result.error.message : `exit ${result.status ?? result.signal}`;
  const tail = `${result.stderr ?? ""}\n${result.stdout ?? ""}`.trim().split(/\r?\n/).filter(Boolean).slice(-3);
  console.log(`worktree-flow: \`${shown}\` failed (${cause}); the worktree moved, run the install by hand`);
  for (const line of tail) console.log(`    ${line.slice(0, 200)}`);
}

function compareWithTarget(path, target, cwd) {
  const theirs = gitOut(["rev-parse", "--verify", "--quiet", `${target}:${path}`], cwd);
  if (!theirs) return "absent";
  return gitOut(["hash-object", "--", path], cwd) === theirs ? "same" : "differs";
}

function countRange(range, cwd) {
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

/** A ledger line without the `(done <stamp>) ` mark `session-ledger --done` puts after its item number. */
const undone = (line) => line.replace(/^(\s*(?:[-*]|\d+\.)\s+)\(done [^)]*\)\s*/, "$1");

/**
 * The lines of a worktree's ledger record that the base's copy lacks: none when the base holds
 * every line as written, or as an item it has since marked done. Blank lines and trailing spaces
 * do not count. Pure. @param {string} record @param {string | null} baseCopy @returns {string[]}
 */
export function missingFromBase(record, baseCopy) {
  const lines = (text) => text.replace(/\r\n/g, "\n").split("\n").map((line) => line.trimEnd()).filter(Boolean);
  const held = new Set(baseCopy === null ? [] : lines(baseCopy).flatMap((line) => [line, undone(line)]));
  return lines(record).filter((line) => !held.has(line));
}

/**
 * Each uncommitted ledger record of a worktree, against the copy `holder` (the branch it landed
 * in) has: the lines the base lacks. A deleted record loses nothing.
 * @param {{ path: string, ledgerEntries: Array<{ code: string, path: string }> }} tree @param {string} holder
 */
function ledgerAgainstBase(tree, holder) {
  return tree.ledgerEntries.map((entry) => {
    if (entry.code.includes("D")) return { path: entry.path, missing: [] };
    const file = join(tree.path, entry.path);
    const record = existsSync(file) ? readFileSync(file, "utf8") : "";
    const shown = git(["show", `${holder}:${entry.path}`], tree.path);
    return { path: entry.path, missing: missingFromBase(record, shown.ok ? shown.out : null) };
  });
}

function upstreamAhead(branch, cwd) {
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

function collect(cwd) {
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

function fail(message) {
  console.error(`worktree-flow: ${message}`);
  process.exit(1);
}

/** This checkout from git alone, for `adopt`, which must also run from stdin without the worktree list. */
function thisWorktree(cwd) {
  const branch = gitOut(["symbolic-ref", "--short", "-q", "HEAD"], cwd);
  if (!branch) fail("this checkout is on a detached HEAD; switch to a branch first");
  const dir = (flag) => resolve(cwd, gitOut(["rev-parse", "--path-format=absolute", flag], cwd) ?? "");
  return {
    path: gitOut(["rev-parse", "--show-toplevel"], cwd),
    branch,
    main: dir("--git-dir") === dir("--git-common-dir"),
  };
}

function current(cwd) {
  const all = collect(cwd);
  const me = all.find((tree) => tree.self);
  if (!me?.branch) fail("this checkout is on a detached HEAD; switch to a branch first");
  return { all, me };
}

function printStatus(rows) {
  for (const row of rows) {
    const name = row.branch ?? `(detached ${row.head?.slice(0, 7)})`;
    const base = row.base ? ` ← ${row.base}${row.baseSource === "guessed" ? " (guessed)" : ""}` : "";
    const sync = row.behind ? `, ${row.behind} behind` : "";
    console.log(
      `${row.removable ? "✓" : "·"} ${name}${base}${sync} — ${row.verdict}${row.last ? ` [${row.last}]` : ""}`,
    );
    console.log(`    ${row.path}${row.missing ? " (missing on disk: git worktree prune)" : ""}`);
  }
}

function resolveRef(input, cwd, { track }) {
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

function conflictsOf(me, all, cwd) {
  const index = `${kitOf(me.path).paths.ledger}/INDEX.md`;
  // A conflict on the ledger index is rebuilt by `regenerate`, not a collision; one on a tracked
  // `.codegraph/` file is, since nothing rebuilds it.
  const versus = (other) => {
    const result = git(["merge-tree", "--write-tree", "--name-only", me.branch, other], cwd);
    if (result.status === 0) return [];
    if (result.status === 1) return parseMergeTree(result.out).filter((path) => path !== index);
    return [`(merge-tree failed: ${result.err.split("\n")[0]})`];
  };
  const report = [];
  if (me.base) report.push({ with: me.base, kind: "base", files: versus(me.base) });
  for (const tree of all) {
    if (tree.self || tree.main || !tree.branch || !tree.ahead) continue;
    report.push({ with: tree.branch, kind: "worktree", path: tree.path, files: versus(tree.branch) });
  }
  return report;
}

function usage(args, text) {
  if (!args[0]) fail(`usage: ${text}`);
}

function cmdStatus({ flags, cwd }) {
  const rows = collect(cwd);
  if (flags.has("--json")) console.log(JSON.stringify(rows, null, 2));
  else printStatus(rows);
}

function cmdResolve({ args, cwd }) {
  usage(args, "resolve <APP-123 | branch>");
  console.log(resolveRef(args[0], cwd, { track: true }));
}

function cmdBase({ args, cwd }) {
  const { me } = current(cwd);
  if (!args[0]) return console.log(me.base ? `${me.base} (${me.baseSource})` : "none");
  const base = resolveRef(args[0], cwd, { track: true });
  git(["config", BASE_KEY(me.branch), base], cwd);
  return console.log(`${me.branch} → base ${base}`);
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

function cmdAdopt({ args, flags, cwd }) {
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
function cmdDeps({ args, cwd }) {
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

function cmdConflicts({ flags, cwd }) {
  const { me, all } = current(cwd);
  // Before any merge the landing flows make: the clone merges the backlog as text (#56).
  const backlog = ensureBacklogMerge(me.path);
  // On stderr under --json, so the report stays one JSON array.
  const note = flags.has("--json") ? console.error : console.log;
  if (backlog.error) note(backlog.error);
  if (backlog.union) note(unionLineNote(backlog.sdlc));
  const report = conflictsOf(me, all, cwd);
  if (flags.has("--json")) return console.log(JSON.stringify(report, null, 2));
  if (report.length === 0) return console.log("no base and no other active worktree to compare with");
  for (const entry of report) {
    const files = entry.files.length ? `: ${entry.files.join(", ")}` : "";
    console.log(`${entry.files.length ? "✗" : "✓"} ${me.branch} × ${entry.with} (${entry.kind})${files}`);
  }
  return undefined;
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

function cmdLand({ flags, cwd }) {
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

/** A file in `dir` as text, or null. @param {string} dir @param {string} file */
function readText(dir, file) {
  try {
    return readFileSync(join(dir, file), "utf8");
  } catch {
    return null;
  }
}

/** A file in `dir` as JSON, or null. @param {string} dir @param {string} file */
function readJsonIn(dir, file) {
  try {
    return JSON.parse(readText(dir, file) ?? "");
  } catch {
    return null;
  }
}

/**
 * How the dependencies installed in `dir` differ from its lockfile, read from the package
 * manager's own record of the install; "" when they match, or when there is nothing to compare.
 * The lockfile picks the manager: `package-lock.json` (npm), `pnpm-lock.yaml` (pnpm),
 * `yarn.lock` (yarn 1). A yarn 2+ lockfile (`__metadata:`) is not read: its install record was
 * not seen on a real install (F4, 2026-12-23).
 * @param {string} dir
 */
export function installDrift(dir) {
  if (existsSync(join(dir, "package-lock.json"))) return npmInstallDrift(dir);
  if (existsSync(join(dir, "pnpm-lock.yaml"))) return pnpmInstallDrift(dir);
  if (existsSync(join(dir, "yarn.lock"))) return yarnInstallDrift(dir);
  return "";
}

/**
 * The `packages:` keys of a pnpm lockfile (`ajv@8.20.0`), as pnpm 9 and 10 write it. Pure.
 * @param {string} text
 */
export function pnpmPackageKeys(text) {
  const keys = new Set();
  let inPackages = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line)) inPackages = /^packages:\s*$/.test(line);
    else if (inPackages) {
      const match = line.match(/^ {2}(['"]?)([^\s'"].*?)\1:\s*$/);
      if (match) keys.add(match[2]);
    }
  }
  return keys;
}

/** `ajv` of `ajv@8.20.0`, `@scope/x` of `@scope/x@1.0.0(peer@2)`. Pure. @param {string} key */
const packageName = (key) => key.slice(0, key.indexOf("@", 1) > 0 ? key.indexOf("@", 1) : key.length);

/**
 * pnpm: `pnpm-lock.yaml` against the copy pnpm keeps of the lockfile it installed from
 * (`node_modules/.pnpm/lock.yaml`); what it skipped on purpose (`.modules.yaml` `skipped`, the
 * optional packages for another OS) is no drift. @param {string} dir
 */
export function pnpmInstallDrift(dir) {
  const pinned = pnpmPackageKeys(readText(dir, "pnpm-lock.yaml") ?? "");
  if (pinned.size === 0) return "";
  if (!existsSync(join(dir, "node_modules"))) return "node_modules is missing";
  const record = readText(dir, "node_modules/.pnpm/lock.yaml");
  if (record === null) return "pnpm's record of the install (node_modules/.pnpm/lock.yaml) is missing";
  const installed = pnpmPackageKeys(record);
  // pnpm 10 writes .modules.yaml as JSON; older versions as YAML, a `skipped:` list of `- id` lines.
  const modules = readText(dir, "node_modules/.modules.yaml") ?? "";
  let skipped = [];
  try {
    skipped = JSON.parse(modules).skipped ?? [];
  } catch {
    const block = modules.match(/^skipped:\s*\n((?:\s+-\s.*\n?)*)/m)?.[1] ?? "";
    skipped = [...block.matchAll(/-\s+['"]?([^'"\n]+)/g)].map((m) => m[1].trim());
  }
  const skip = new Set(skipped.map((id) => String(id).replace(/^\//, "")));
  const off = [...pinned].filter((key) => !installed.has(key) && !skip.has(key));
  if (off.length === 0) return "";
  const name = packageName(off[0]);
  const has = [...installed].find((key) => packageName(key) === name);
  return `${off.length} package(s) in pnpm-lock.yaml are not installed, e.g. ${off[0]} pinned, ${has ? `${has} installed` : "none installed"}`;
}

/**
 * The entries of a yarn 1 lockfile: each pattern (`ajv@^8.0.0`) and the URL it resolved to. Null
 * for a yarn 2+ lockfile. Pure. @param {string} text
 */
export function yarnLockEntries(text) {
  if (/^__metadata:/m.test(text)) return null;
  const entries = new Map();
  let patterns = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^[^\s#].*:\s*$/.test(line)) {
      patterns = line.replace(/:\s*$/, "").split(/,\s*/).map((p) => p.trim().replace(/^"|"$/g, ""));
      continue;
    }
    const resolved = line.match(/^\s+resolved\s+"([^"]+)"/);
    if (resolved) for (const pattern of patterns) entries.set(pattern, resolved[1]);
  }
  return entries;
}

/**
 * yarn 1: `yarn.lock` against yarn's record of the install (`node_modules/.yarn-integrity`
 * `lockfileEntries`, each pattern and the URL it installed). @param {string} dir
 */
export function yarnInstallDrift(dir) {
  const pinned = yarnLockEntries(readText(dir, "yarn.lock") ?? "");
  if (!pinned || pinned.size === 0) return "";
  if (!existsSync(join(dir, "node_modules"))) return "node_modules is missing";
  const installed = readJsonIn(dir, "node_modules/.yarn-integrity")?.lockfileEntries;
  if (!installed) return "yarn's record of the install (node_modules/.yarn-integrity) is missing";
  const off = [...pinned].filter(([pattern, url]) => installed[pattern] !== url);
  if (off.length === 0) return "";
  const file = (url) => (url ? url.replace(/#.*$/, "").split("/").pop() : null);
  const [pattern, url] = off[0];
  // What is installed under that name, when the pattern itself is not (a changed pin).
  const name = packageName(pattern);
  const has = file(installed[pattern] ?? Object.entries(installed).find(([other]) => packageName(other) === name)?.[1]);
  return `${off.length} entr${off.length === 1 ? "y in yarn.lock differs" : "ies in yarn.lock differ"} from what is installed, e.g. ${pattern} pinned to ${file(url)}, ${has ? `${has} installed` : "not installed"}`;
}

/**
 * npm: `package-lock.json` against npm's own record of the install
 * (`node_modules/.package-lock.json`, npm 7 and later). @param {string} dir
 */
export function npmInstallDrift(dir) {
  const read = (file) => readJsonIn(dir, file);
  const lock = read("package-lock.json");
  if (!lock?.packages) return "";
  // What npm leaves out on purpose is not drift: optional and dev-optional packages (fsevents,
  // a platform's esbuild), packages for another OS or CPU, links (review F27.5).
  const fits = (list, value) => !Array.isArray(list) || list.length === 0 || (list.includes(value) || (list.some((item) => item.startsWith("!")) && !list.includes(`!${value}`)));
  const pinned = Object.entries(lock.packages).filter(([path, entry]) =>
    path.startsWith("node_modules/") && !entry?.optional && !entry?.devOptional && !entry?.link && fits(entry?.os, process.platform) && fits(entry?.cpu, process.arch),
  );
  if (pinned.length === 0) return "";
  if (!existsSync(join(dir, "node_modules"))) return "node_modules is missing";
  const installed = read("node_modules/.package-lock.json")?.packages;
  if (!installed) return "npm's record of the install (node_modules/.package-lock.json) is missing";
  // An install without dev dependencies (`npm ci --omit=dev`) holds none of them: those are not drift either.
  const devOmitted = !pinned.some(([path, entry]) => entry?.dev && installed[path]);
  const off = pinned.filter(([path, entry]) => !(entry?.dev && devOmitted) && installed[path]?.version !== entry?.version);
  if (off.length === 0) return "";
  const [path, entry] = off[0];
  const name = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
  const has = installed[path]?.version;
  return `${off.length} package(s) differ from package-lock.json, e.g. ${name} ${has ? `${has} installed` : "not installed"}, ${entry?.version} pinned`;
}

/** The line for a base checkout whose install was stale before this landing. Pure. */
export function staleInstallLine({ drift, base, holderPath, install }) {
  const how = install ? `run \`${install}\` there` : "run the project's install there (kit.json sets no commands.install)";
  return `worktree-flow: ${holderPath} (on ${base}) was behind its own lockfile before this landing: ${drift}; scripts run from there use those packages until you ${how}. Not run here: that checkout is shared.`;
}

/**
 * The line `land` prints when what it landed changed a lockfile or manifest, so the checkout that
 * holds the base still has the dependencies of the old commit (#126); "" otherwise. A hint, never an
 * install: that checkout is shared, and installing there is the user's call. Pure.
 * @param {{ changed: string[], base: string, holderPath: string, install: string | undefined }} f
 */
export function landInstallHint({ changed, base, holderPath, install }) {
  const files = changed.filter((path) => DEPENDENCY_FILE.test(path));
  if (files.length === 0) return "";
  const shown = files.slice(0, 3).join(", ") + (files.length > 3 ? ` and ${files.length - 3} more` : "");
  const how = install ? `run \`${install}\` there` : "run the project's install there (kit.json sets no commands.install)";
  return `worktree-flow: ${shown} changed in what landed, so ${holderPath} (on ${base}) still has the dependencies of the old ${base}; scripts run from there are older than the lockfile pins until you ${how}. Not run here: that checkout is shared.`;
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
function cmdMerge({ args, flags, values, cwd }) {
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

/**
 * One folder however it is spelled: git prints real, long paths, while a caller may name a worktree
 * through a symlink, a Windows 8.3 short name (`C:\Users\RUNNER~1`) or another letter case.
 * @param {string} path
 */
function pathKey(path) {
  const full = existsSync(path) ? realpathSync.native(path) : resolve(path);
  return process.platform === "win32" ? full.toLowerCase() : full;
}

/**
 * Why git would refuse to remove the worktree at `path` even once the kit's files are gone, or "":
 * it is locked, it holds a submodule, or `.codegraph/` holds an ignored file CodeGraph does not
 * write, which turns untracked when CodeGraph's `.gitignore` goes. Asked before anything is
 * cleared, so a refused removal clears nothing (K2.3). @param {string} path @param {string} cwd
 */
function removalBlocker(path, cwd) {
  const listed = gitOut(["worktree", "list", "--porcelain"], cwd) ?? "";
  const block = listed.split(/\n\s*\n/).find((lines) => lines.split("\n").some((line) => line.startsWith("worktree ") && pathKey(line.slice(9)) === pathKey(path)));
  if (block && /^locked\b/m.test(block)) return "it is locked (git worktree unlock first)";
  // git refuses a worktree holding a populated gitlink (mode 160000 with a .git in its folder),
  // whether or not a .gitmodules names it; a gitlink not checked out is an empty folder (N4).
  const staged = (gitOut(["ls-files", "--stage", "-z"], path) ?? "").split("\0").filter((line) => line.startsWith("160000 "));
  const populated = staged.map((line) => line.split("\t")[1]).filter((link) => link && existsSync(join(path, link, ".git")));
  if (populated.length) return `it holds a submodule or nested repository (${populated.join(", ")}), which git does not remove`;
  const ignored = (gitOut(["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", ".codegraph"], path) ?? "").split("\0").filter(Boolean);
  const foreign = ignored.filter((file) => !CODEGRAPH_FILES.includes(file));
  if (foreign.length) return `.codegraph/ holds files CodeGraph does not write: ${foreign.join(", ")}`;
  return "";
}

/**
 * Clear the files the kit's hooks wrote into a worktree, so `git worktree remove` needs no --force:
 * CodeGraph's named files (`CODEGRAPH_FILES`, untracked or ignored) and then `.codegraph/` itself
 * when that leaves it empty; the hook's ledger index, restored from HEAD or deleted when untracked.
 * Nothing else is touched. Pushes each path it clears into `cleared`, and returns it. @param {string} path
 * @param {Array<{ code: string, path: string }>} entries `kitEntries` from `dirtyCounts` @param {string[]} [cleared]
 */
function clearKitWritten(path, entries, cleared = []) {
  for (const file of CODEGRAPH_FILES) {
    const abs = join(path, file);
    const tracked = gitOut(["ls-files", "--", file], path);
    if (existsSync(abs) && !tracked) {
      rmSync(abs, { force: true });
      cleared.push(file);
    }
  }
  const folder = join(path, ".codegraph");
  if (existsSync(folder) && readdirSync(folder).length === 0) rmSync(folder, { recursive: true, force: true });
  for (const entry of entries.filter((e) => !e.path.startsWith(".codegraph/"))) {
    if (entry.code === "??") rmSync(join(path, entry.path), { force: true });
    else {
      const restored = git(["checkout", "HEAD", "--", entry.path], path);
      if (!restored.ok) throw new Error(restored.err);
    }
    cleared.push(entry.path);
  }
  return cleared;
}

function cmdRemove({ args, flags, cwd }) {
  usage(args, "remove <worktree path | branch>");
  const wanted = pathKey(resolve(cwd, args[0]));
  const target = collect(cwd).find((tree) => tree.branch === args[0] || pathKey(tree.path) === wanted);
  if (!target) fail(`no worktree at or on "${args[0]}"`);
  // Named, with the way out, as land names them (R3).
  const blocking = target.dirty > 0 ? `; uncommitted: ${uncommittedNote({ ...target, ledgerEntries: [] })}` : "";
  if (!target.removable) fail(`refusing to remove ${target.path}: ${target.verdict}${blocking}`);
  const dropLedger = target.dirtyLedger > 0;
  // The branch the work landed in, as the verdict names it: its copy of a record decides whether dropping it loses anything.
  const holder = target.landedIn && (!target.base || target.ahead !== 0) ? target.landedIn : target.base;
  const records = dropLedger ? ledgerAgainstBase(target, holder) : [];
  const lacking = records.filter((record) => record.missing.length > 0);
  if (lacking.length > 0 && !flags.has("--drop-ledger")) {
    const shown = lacking.map((record) => `${record.path}, lines ${holder} lacks:\n${record.missing.slice(0, 5).map((line) => `  ${line}`).join("\n")}${record.missing.length > 5 ? `\n  … ${record.missing.length - 5} more` : ""}`);
    fail(`${target.path} holds uncommitted ledger record(s) with lines ${holder} lacks; commit them there, or pass --drop-ledger to lose them:\n${shown.join("\n")}`);
  }
  // The kit's own files go first, so git's check still stands for anything else, written since
  // `collect()` or held in a submodule: only a dropped ledger record takes --force (J3).
  const blocker = removalBlocker(target.path, cwd);
  if (blocker) fail(`refusing to remove ${target.path}: ${blocker}; nothing cleared`);
  // Filled as it goes, so a failure midway still names what was already cleared (N4).
  const cleared = [];
  try {
    clearKitWritten(target.path, target.kitEntries, cleared);
  } catch (error) {
    const done = cleared.length ? `; cleared before it stopped: ${cleared.join(", ")}` : "; nothing cleared";
    fail(`could not clear the kit's own files in ${target.path}: ${error instanceof Error ? error.message : error}${done}`);
  }
  if (cleared.length) console.log(`cleared: ${cleared.join(", ")} (written by the kit's hooks)`);
  const removed = git(["worktree", "remove", ...(dropLedger ? ["--force"] : []), target.path], cwd);
  if (!removed.ok) fail(removed.err);
  for (const record of records) {
    console.log(record.missing.length ? `dropped ${record.path}: ${record.missing.length} line(s) ${holder} lacks, on --drop-ledger` : `dropped ${record.path}: ${holder} holds every line of it`);
  }
  if (!target.branch) return console.log(`removed ${target.path}`);
  // Every commit of the branch is in its base (removable says so), so deleting it loses nothing.
  const dropped = git(["branch", "-D", target.branch], cwd);
  return console.log(
    `removed ${target.path}${dropped.ok ? ` and branch ${target.branch}` : `; branch ${target.branch} kept: ${dropped.err}`}`,
  );
}

/** Branch names never offered for deletion on the remote, whatever they hold. */
const PROTECTED_BRANCHES = ["main", "master", ...INTEGRATION_BRANCHES];

/**
 * Whether a branch on origin is stale: safe to delete there because a base already holds its work.
 * Pure, so the safety rule is tested. The order is the rule: a protected or checked-out branch is
 * kept even when merged; a squash-merged PR (an MR on GitLab, `kind`) counts only into this base and
 * only when origin's tip is the change's head, so a commit pushed after the merge is never lost.
 * @param {{ branch: string, base: string, protectedBy?: string | null, onRemote: boolean, checkedOutAt?: string | null, inRef?: string | null, ahead?: number | null, baseRef: string, pr?: { number: number, baseRefName: string, headMatches: boolean } | null, ghError?: string | null, kind?: "github" | "gitlab" | null }} f
 * @returns {{ stale: boolean, reason: string }}
 */
export function staleVerdict(f) {
  if (f.protectedBy) return { stale: false, reason: `protected: ${f.protectedBy}` };
  if (!f.onRemote) return { stale: false, reason: "not on origin" };
  if (f.checkedOutAt) return { stale: false, reason: `checked out in ${f.checkedOutAt}` };
  if (f.inRef) return { stale: true, reason: `in ${f.inRef}` };
  const behind = `${f.ahead ?? "?"} commit(s) not in ${f.baseRef}`;
  const change = f.pr ? changeLabel(f.kind ?? null, f.pr.number) : null;
  if (f.pr && f.pr.baseRefName !== f.base)
    return { stale: false, reason: `${behind}; ${change} merged into ${f.pr.baseRefName}, not ${f.base}` };
  if (f.pr && !f.pr.headMatches)
    return { stale: false, reason: `${behind}; ${change} merged, but origin has commits pushed after it` };
  if (f.pr) return { stale: true, reason: `${change} merged into ${f.base} (squash or rebase)` };
  return { stale: false, reason: `${behind}; ${f.ghError ?? `no merged ${f.kind === "gitlab" ? "MR" : "PR"}`}` };
}

/**
 * The forge origin lives on (`kit.json` `forge` for a host that does not say; GitHub when neither
 * does), with the CLI stand-in the tests set: `WORKTREE_FLOW_GH` for `gh`, `WORKTREE_FLOW_GLAB` for
 * `glab`. @param {string} cwd
 */
function originForge(cwd) {
  const root = gitOut(["rev-parse", "--show-toplevel"], cwd) ?? cwd;
  const forge = orGitHub(forgeOf(gitOut(["remote", "get-url", "origin"], cwd), kitOf(resolve(root)).forge));
  const override = forge.kind === "gitlab" ? process.env.WORKTREE_FLOW_GLAB : process.env.WORKTREE_FLOW_GH;
  return { forge, options: { cwd, override: override || null } };
}

/**
 * The merged change (PR or MR) of `branch`: one into `base` first, the one whose head is origin's
 * tip first among those.
 * @param {ReturnType<typeof originForge>} at
 * @returns {{ pr: { number: number, baseRefName: string, headMatches: boolean } | null, ghError: string | null }}
 */
function mergedPr(at, branch, base, tip) {
  const { changes, error } = mergedChanges(at.forge, branch, at.options);
  if (error) return { pr: null, ghError: /not found$/.test(error) ? `${error}, so a squash merge was not checked` : error };
  const prs = changes.map((c) => ({ number: c.number, baseRefName: c.base, headMatches: c.headSha === tip }));
  const rank = (pr) => (pr.baseRefName === base ? 0 : 2) + (pr.headMatches ? 0 : 1);
  return { pr: prs.sort((a, b) => rank(a) - rank(b))[0] ?? null, ghError: null };
}

/**
 * Every named branch on origin (all `claude/*` there when none is named), sorted into stale and
 * kept. Read-only on the remote: one `git fetch --prune origin` refreshes the remote-tracking refs.
 * With `landing`, HEAD counts as the base too, since landing fast-forwards the base to it and the
 * push brings it to origin: the list a close-out question shows before it lands.
 */
function staleRemote({ branches, base, landing }, cwd) {
  if (!gitOut(["remote", "get-url", "origin"], cwd)) fail("no origin remote");
  const fetched = git(["fetch", "--quiet", "--prune", "origin"], cwd);
  const baseRef = `origin/${base}`;
  if (!gitOut(["rev-parse", "--verify", "--quiet", `refs/remotes/${baseRef}`], cwd)) fail(`origin has no ${base}`);
  const remote = (gitOut(["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin"], cwd) ?? "")
    .split("\n")
    .map((name) => name.replace(/^origin\//, ""))
    .filter((name) => name && name !== "HEAD" && name !== "origin");
  const names = branches.length ? [...new Set(branches)] : remote.filter((name) => name.startsWith("claude/"));
  const self = resolve(gitOut(["rev-parse", "--show-toplevel"], cwd) ?? cwd);
  const others = parseWorktrees(gitOut(["worktree", "list", "--porcelain"], cwd) ?? "").filter(
    (tree) => tree.branch && resolve(tree.path) !== self,
  );
  const upstreamOf = (branch) => gitOut(["rev-parse", "--abbrev-ref", `${branch}@{upstream}`], cwd);
  const defaultBranch = gitOut(["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"], cwd)?.replace(/^origin\//, "");
  const at = originForge(cwd);
  const guarded = new Map([
    ...PROTECTED_BRANCHES.map((name) => [name, `${name} is an integration or release branch`]),
    [kitOf(self).baseBranch, "kit.json baseBranch"],
    [defaultBranch, "origin's default branch"],
    [base, "the base"],
  ]);
  const rows = names.map((branch) => {
    const tip = gitOut(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`], cwd);
    const holder = others.find((tree) => tree.branch === branch || upstreamOf(tree.branch) === `origin/${branch}`);
    const contains = (ref) => tip && git(["merge-base", "--is-ancestor", tip, ref], cwd).ok;
    const inRef = !tip ? null : contains(baseRef) ? baseRef : landing && contains("HEAD") ? `HEAD, which lands on ${base}` : null;
    const facts = {
      branch,
      base,
      baseRef,
      protectedBy: guarded.get(branch) ?? null,
      onRemote: Boolean(tip),
      // In the OS's own form, as the other paths it prints: git writes `C:/…` on Windows.
      checkedOutAt: holder ? resolve(holder.path) : null,
      inRef,
      ahead: tip ? countRange(`${baseRef}..${tip}`, cwd) : null,
    };
    const lookup = !guarded.has(branch) && tip && !holder && !inRef;
    const { pr, ghError } = lookup ? mergedPr(at, branch, base, tip) : { pr: null, ghError: null };
    return { branch, tip, ...staleVerdict({ ...facts, pr, ghError, kind: at.forge.kind }) };
  });
  return { base, baseRef, landing, fetched: fetched.ok, stale: rows.filter((r) => r.stale), kept: rows.filter((r) => !r.stale) };
}

function cmdStaleRemote({ args, flags, values, cwd }) {
  const base = values["--base"] ?? current(cwd).me.base;
  if (!base) fail("no base found; pass --base <branch>");
  const report = staleRemote({ branches: args, base, landing: flags.has("--landing") }, cwd);
  if (flags.has("--json")) return console.log(JSON.stringify(report, null, 2));
  const when = report.landing ? ` once HEAD lands on ${base} and is pushed` : "";
  const fetch = report.fetched ? "" : " (fetch failed: from the last-fetched refs)";
  console.log(`${report.baseRef}: ${report.stale.length} stale${when}, ${report.kept.length} kept${fetch}`);
  for (const row of [...report.stale, ...report.kept]) console.log(`${row.stale ? "✓" : "·"} ${row.branch} — ${row.reason}`);
  if (report.stale.length)
    console.log(`to delete, on the user's word: git push origin --delete ${report.stale.map((r) => r.branch).join(" ")}`);
  return undefined;
}

/**
 * An issue reference: an issue URL (GitHub's `/issues/n`, GitLab's `/-/issues/n`), `owner/repo#n`
 * (GitLab's nested `group/sub/project#n` too), or `#n` not glued to a word before it. A GitLab
 * merge request is `!n`, so it never matches.
 */
const ISSUE_REF =
  /https?:\/\/[^\s/]+\/([\w.-]+(?:\/[\w.-]+)+?)\/(?:-\/)?issues\/(\d+)|(?<![\w/#])(?:([\w.-]+(?:\/[\w.-]+)+))?#(\d+)\b/g;

/**
 * The issues one commit message names, `closes` when a closing keyword of the forge stands right
 * before the reference (the forge closes those once the commit reaches the default branch), else a
 * mention. A `Merge pull request #n` line and trailer lines (`Co-Authored-By: …`) name no issue. Pure.
 * @param {string} message @param {string | null} [repo] origin's repo path, which a bare `#n` means
 * @param {"github" | "gitlab" | null} [kind] the forge, whose closing keywords count
 * @returns {{ ref: string, repo: string | null, number: number, closes: boolean }[]}
 */
export function issueRefs(message, repo = null, kind = "github") {
  const closing = closingPattern(kind);
  const found = new Map();
  for (const line of message.split("\n")) {
    if (/^\s*Merge pull request #\d+/i.test(line) || /^[\w-]+-By:/i.test(line)) continue;
    for (const match of line.matchAll(ISSUE_REF)) {
      const owner = match[1] ?? match[3] ?? repo;
      const number = Number(match[2] ?? match[4]);
      const ref = `${owner ?? ""}#${number}`;
      const closes = closing.test(line.slice(0, match.index));
      const seen = found.get(ref);
      found.set(ref, { ref, repo: owner, number, closes: closes || Boolean(seen?.closes) });
    }
  }
  return [...found.values()];
}

/**
 * One line per issue the landing names, and what is left to do for it: an open issue a commit
 * closes stays open after the push unless the base is the default branch. Pure.
 * @param {{ ref: string, closes: boolean, subjects: string[], state?: string | null, title?: string | null, pull?: boolean, error?: string | null }[]} rows
 * @param {{ base: string, defaultBranch: string | null }} where
 */
export function issueLines(rows, { base, defaultBranch }) {
  const onDefault = defaultBranch !== null && base === defaultBranch;
  return rows
    .filter((row) => !row.pull)
    .map((row) => {
      const state = row.state ?? `state unknown${row.error ? ` (${row.error})` : ""}`;
      const how = row.closes ? "closes" : "mentions";
      const title = row.title ? ` "${row.title}"` : "";
      const by = (row.closes && row.closers?.length ? row.closers : row.subjects).map((s) => `"${s}"`).join(", ");
      let todo = "";
      if (row.state === "closed") todo = "already closed";
      else if (!row.closes) todo = "close by hand only if this work finishes it";
      else if (onDefault) todo = "the push closes it; confirm after";
      else todo = `stays open after the push (default branch: ${defaultBranch ?? "unknown"}); close by hand`;
      return `${row.closes && row.state !== "closed" ? "✓" : "·"} ${row.ref} ${state}${title} — ${how}: ${by} — ${todo}`;
    });
}

/**
 * The command line that closes an issue a landing fixed on a base that is not the default branch:
 * `gh issue close`, or on GitLab a `glab issue note` then `glab issue close`. The comment names the
 * base and the subjects of the commits that close it (a commit that only mentions the issue, a
 * changelog line say, is left out). Pure.
 * @param {{ number: number, repo: string | null, subjects: string[], closers?: string[] }} row @param {string} base
 * @param {import("../lib/forge.mjs").Forge} [forge] origin's forge; GitHub when not given
 */
export function closeCommand(row, base, forge = { kind: "github", host: "github.com", repo: row.repo, cli: "gh" }) {
  const branch = base.replace(/^origin\//, "");
  const by = row.closers?.length ? row.closers : row.subjects;
  return closeIssueCommand(forge, row.repo ?? "", row.number, `Fixed on ${branch} by: ${by.join("; ")}`);
}

/**
 * The issues the commits `<base>..HEAD` name, which is what landing brings to the base, merged
 * branches' commits included, each with its state on the forge when `gh` or `glab` can tell.
 * Read-only.
 */
function cmdIssues({ flags, values, cwd }) {
  const base = values["--base"] ?? current(cwd).me.base;
  if (!base) fail("no base found; pass --base <branch>");
  const at = originForge(cwd);
  const { repo, kind } = at.forge;
  const log = gitOut(["log", "--format=%s%x1f%B%x1e", `${base}..HEAD`], cwd);
  if (log === null) fail(`cannot read ${base}..HEAD`);
  const byRef = new Map();
  for (const entry of log.split("\x1e").map((e) => e.trim()).filter(Boolean)) {
    const [subject, body = ""] = entry.split("\x1f");
    for (const ref of issueRefs(body, repo, kind)) {
      const row = byRef.get(ref.ref) ?? { ...ref, closes: false, subjects: [], closers: [] };
      row.closes ||= ref.closes;
      row.subjects.push(subject);
      if (ref.closes) row.closers.push(subject);
      byRef.set(ref.ref, row);
    }
  }
  const rows = [...byRef.values()].map((row) =>
    row.repo
      ? { ...row, ...issueFacts(at.forge, row.repo, row.number, at.options) }
      : { ...row, state: null, error: "origin names no GitHub or GitLab repo (kit.json forge, for a self-hosted host)" },
  );
  const defaultBranch =
    gitOut(["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"], cwd)?.replace(/^origin\//, "") ?? null;
  if (flags.has("--json")) return console.log(JSON.stringify({ base, forge: kind, repo, defaultBranch, issues: rows }, null, 2));
  const branch = base.replace(/^origin\//, "");
  const lines = issueLines(rows, { base: branch, defaultBranch });
  console.log(`${base}..HEAD names ${lines.length} issue(s)${repo ? ` (${repo})` : ""}`);
  for (const line of lines) console.log(line);
  const toClose = rows.filter((r) => r.closes && r.state === "open" && !r.pull && branch !== defaultBranch);
  for (const row of toClose) console.log(`after the push, on the user's word: ${closeCommand(row, base, at.forge)}`);
  return undefined;
}

function cmdRole({ args, cwd }) {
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
function cmdAllow({ args, flags, cwd }) {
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

function cmdRegenerate({ flags, cwd }) {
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

const SESSION_LEDGER = join(dirname(fileURLToPath(import.meta.url)), "session-ledger.mjs");

/** The file `integrate` leaves in its tree's private git folder, so `--clean` removes only a tree it made. */
const INTEGRATE_MARK = "agent-kit-integrate";

/**
 * The branches `integrate` merges, in order: the ones named, else every other worktree's branch
 * whose base is this branch and that has commits of its own (this session's sub-sessions). Pure.
 * @param {{ branch: string }} me @param {Array<{ self: boolean, main: boolean, branch: string | null, base: string | null, ahead: number | null }>} all
 * @param {string[]} named
 */
export function integrateBranches(me, all, named) {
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
function cmdIntegrate({ args, values, cwd }) {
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
export function conflictedRecords(conflicted, kit) {
  return conflicted.filter((path) => path !== `${kit.paths.ledger}/INDEX.md` && inLedger(path, kit));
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
function cmdProcessGate({ cwd }) {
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

const COMMANDS = {
  status: cmdStatus,
  resolve: cmdResolve,
  base: cmdBase,
  role: cmdRole,
  allow: cmdAllow,
  adopt: cmdAdopt,
  deps: cmdDeps,
  conflicts: cmdConflicts,
  land: cmdLand,
  merge: cmdMerge,
  regenerate: cmdRegenerate,
  integrate: cmdIntegrate,
  remove: cmdRemove,
  "stale-remote": cmdStaleRemote,
  issues: cmdIssues,
  "process-gate": cmdProcessGate,
};

/** The flags each command reads; any other is refused, so a typo such as `land --dryrun` never lands. */
const COMMAND_FLAGS = {
  status: ["--json"],
  allow: ["--clear"],
  adopt: ["--reset-inherited"],
  conflicts: ["--json"],
  land: ["--dry-run", "--report"],
  merge: ["--dry-run"],
  regenerate: ["--dry-run"],
  remove: ["--drop-ledger"],
  "stale-remote": ["--json", "--landing"],
  issues: ["--json"],
};

/** The flags that take a value, the next argument. */
const COMMAND_VALUES = {
  integrate: ["--onto", "--clean"],
  merge: ["--trailer"],
  "stale-remote": ["--base"],
  issues: ["--base"],
};

const USAGE = `The branch-and-worktree side of a session, from start to close-out.

  worktree-flow status [--json]           every worktree: base, merged, pushed, dirty, verdict
  worktree-flow resolve <ref>             local branch for a work item (APP-123) or name
  worktree-flow base [<ref>]              show, or record, this branch's integration branch
  worktree-flow role [child | main]       show, or record, whether this session is a sub-session
                                          (child) whose parent lands its branch, or the main session
  worktree-flow allow [<path or glob>...] show, or record on the user's word, the parent-owned
                                          paths (kit.json parentFiles, top-level <paths.sdlc>/*.md)
                                          this branch's sub-session may edit and commit; advisory,
                                          since a session can run it itself
  worktree-flow allow --clear             forget them all
  worktree-flow adopt <ref> [--reset-inherited]
                                          move a fresh worktree (no commits of its own) onto <ref>;
                                          when a lockfile or manifest changed, or node_modules is
                                          missing, run kit.json commands.install (else print a hint).
                                          A worktree cut from another branch carries that branch's
                                          commits: --reset-inherited moves it anyway when another
                                          branch holds every one of them, so nothing is lost
  worktree-flow deps [<from>]             the same install rule after merging the base in: compare
                                          <from> (default ORIG_HEAD, set by the merge) with HEAD
  worktree-flow conflicts [--json]        predicted merge conflicts with the base and every active worktree
  worktree-flow land [--dry-run]          fast-forward the base to this branch; never merges, never pushes
  worktree-flow land --dry-run --report   the same dry run, but a refusal is printed and exits 0
  worktree-flow merge <from> into <branch> [--dry-run] [--trailer <text>]
                                          merge into a local branch no worktree has checked out,
                                          without a checkout: refused on any predicted conflict;
                                          a fast-forward when <branch> has nothing of its own; the
                                          ref moves only from the tip it was read at; never pushes
  worktree-flow regenerate [--dry-run]    during a merge, merge a conflicted <paths.sdlc>/backlog.md
                                          by its rows (a removed row stays removed), and rebuild
                                          each conflicted file a kit.json regenerate rule matches
                                          (this branch's side, then the rule's command), and a
                                          conflicted ledger INDEX.md from the merged records;
                                          stage each; other conflicts stay, and exit 1 says so
                                          (under --dry-run too, when it would leave one)
  worktree-flow integrate [<branch>...] [--onto <ref>]
                                          mid-flight, before any sub-session lands: merge the named
                                          branches (default: every worktree branch whose base is
                                          this branch, with commits of its own) into a throwaway
                                          detached worktree in the temp folder, cut from <ref>
                                          (default this branch); a branch that conflicts is left
                                          out and named (a ledger INDEX.md conflict is rebuilt);
                                          installs dependencies there, then prints where to run
                                          the checks. Moves no branch; exit 1 when one was left out
  worktree-flow integrate --clean <path>  delete a tree integrate made, and prune git's record of it
  worktree-flow remove <path | branch> [--drop-ledger]
                                          remove a clean worktree whose commits are all in its base;
                                          an uncommitted ledger record the base holds is dropped,
                                          one with lines the base lacks only on --drop-ledger
  worktree-flow stale-remote [--base <b>] [--landing] [--json] [<branch>...]
                                          list the named branches on origin (every claude/* when none)
                                          as stale (in origin/<base>, or a PR or MR merged into
                                          <base>) or kept with the reason; read-only, it deletes nothing
  worktree-flow issues [--base <b>] [--json]
                                          the issues the commits <base>..HEAD close or mention, each
                                          with its state on the forge and what is left to do after the
                                          push; read-only, it closes nothing
  worktree-flow process-gate              before starting sub-sessions into worktrees: exit 1, naming
                                          the files, when this branch's process files (.claude/
                                          settings, skills, agents, commands, rules, .mcp.json,
                                          CLAUDE.md, AGENTS.md, kit.json) differ from the checkout
                                          those sub-sessions read; read-only

With no command it runs status. The base is the recorded one (base <ref>), else the SDLC item's
base:, else a guess: the branch holding most of this one, kit.json baseBranch (default dev) first
among those, dev, develop or development next; backup/ branches are never guessed.

role is child when recorded so (role child), else when the recorded base is another session's
claude/* branch; else main. The desktop app's get_session is the agent's own check.

stale-remote fetches origin (with --prune) first. It keeps main, master, dev, develop,
development, the base, kit.json baseBranch and origin's default branch, a branch checked out in
another worktree, and one with commits the base lacks. --landing also counts what HEAD holds, as
landing and pushing will bring it to origin/<base>.

merge words its commit as git merge does and adds a Session-Id trailer from CLAUDE_CODE_SESSION_ID,
so the session's ledger record lists it, plus --trailer (a Co-Authored-By line). A branch checked
out in a worktree is refused: merge there, where a conflict can be resolved.

The forge is origin's: github.com and gitlab.com by their host, any other host by kit.json forge
(github or gitlab). GitHub is asked through gh, GitLab through glab; without the CLI, or when it
cannot read the repo, a state is reported unknown with the reason.

issues reads closing keywords (close, fix, resolve in any tense; on GitLab also closing, fixing,
resolving and implement) before #n, owner/repo#n or an issue URL; any other #n is a mention. The
forge closes an issue from a commit only when the commit reaches the default branch, so a landing
on another base leaves it open: issues prints the gh issue close command (glab issue note and
close on GitLab) for each such one, to run after the push on the user's word.

process-gate compares working trees: this one against the checkout a new worktree session reads
its .claude/ from (the one this worktree sits in, under .claude/worktrees/, else the main
checkout). It checks the process files this branch changed since their merge base, uncommitted
and untracked ones included. A sub-session there runs the outer checkout's settings, skills and
hooks, not this branch's, so the change must land there first.

Flags:
  --help, -h   print this and exit 0 (any command)

Exit codes:
  0  done (or help printed)
  1  usage error, git error, or a refusal (the message names the cause; land --report exits 0 on a refusal);
     for process-gate, a process change the sub-sessions' checkout lacks
`;

/**
 * Splits a command's arguments, or names the first one it does not take. Pure, so the refusal is tested.
 * @param {string} command
 * @param {string[]} rest
 * @returns {{ args: string[], flags: Set<string>, error: string }}
 */
export function splitCommandArgs(command, rest) {
  const known = COMMAND_FLAGS[command] ?? [];
  const valued = COMMAND_VALUES[command] ?? [];
  const takes = [...known, ...valued];
  const args = [];
  const flags = new Set();
  const values = {};
  let error = "";
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (valued.includes(arg)) {
      const value = rest[i + 1];
      if (value === undefined || value.startsWith("-")) error ||= `${command} ${arg} needs a value`;
      else values[arg] = value;
      i++;
    } else if (!arg.startsWith("-")) args.push(arg);
    else {
      flags.add(arg);
      if (!known.includes(arg))
        error ||= `${command} does not take "${arg}"${takes.length ? ` (it takes ${takes.join(", ")})` : ""}; --help prints the usage`;
    }
  }
  return { args, flags, values, error };
}

/** The read-only commands a command file preloads (`!` lines): they stop on a broken kit.json with exit 0. */
const PRELOADED = new Set(["status", "conflicts", "land", "issues"]);

function main(argv, cwd) {
  // Before the command lookup and any git call, so a usage request reads nothing and changes nothing.
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(USAGE);
    return;
  }
  const [command = "status", ...rest] = argv;
  const run = COMMANDS[command];
  if (!run) fail(`unknown command "${command}" — ${Object.keys(COMMANDS).join(" | ")}; --help prints the usage`);
  const { args, flags, values, error } = splitCommandArgs(command, rest);
  if (error) fail(error);
  // On the defaults it would land on the wrong base, miss parent-owned files and regenerate rules (#119).
  const own = checkoutRoot(cwd);
  if (own) {
    const kit = readKit(own);
    if (kit.error) {
      // A command preload (`/close-out`, `/close-siblings`) is dropped on a non-zero exit, so the
      // read-only commands they load say it and exit 0, as `land --report` does on a refusal.
      if (PRELOADED.has(command) && (command !== "land" || flags.has("--report"))) return console.log(kitBrokenStop("worktree-flow", kit));
      fail(kitBrokenStop("", kit));
    }
    kits.set(own, kit);
  }
  run({ args, flags, values, cwd });
}

if (isDirectRun(import.meta.url)) main(process.argv.slice(2), process.cwd());
