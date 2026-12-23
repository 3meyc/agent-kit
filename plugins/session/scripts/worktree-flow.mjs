import { gitResult as git } from "../lib/git.mjs";
import { isDirectRun } from "../lib/hook-utils.mjs";
import { checkoutRoot, kitBrokenStop, readKit } from "../lib/kit-config.mjs";
import { ensureBacklogMerge, unionLineNote } from "./backlog-merge.mjs";
import { BASE_KEY } from "./session-role.mjs";
import { cmdAdopt, cmdDeps } from "./worktree-adopt.mjs";
import { cmdAllow, cmdProcessGate, cmdRole } from "./worktree-child.mjs";
import { collect, current, fail, kitOf, kits, parseMergeTree, resolveRef, usage } from "./worktree-facts.mjs";
import { cmdIntegrate, cmdRegenerate } from "./worktree-integrate.mjs";
import { cmdLand, cmdMerge } from "./worktree-land.mjs";
import { cmdIssues, cmdStaleRemote } from "./worktree-origin.mjs";
import { cmdRemove } from "./worktree-remove.mjs";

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

// The rules the tests read from this file; each lives in the module of its command.
export { adoptInstallPlan, commandArgv, installDrift, landInstallHint, npmInstallDrift, staleInstallLine } from "./worktree-install.mjs";
export { adoptPlan, adoptVerdict } from "./worktree-adopt.mjs";
export { closeCommand, issueLines, issueRefs, staleVerdict } from "./worktree-origin.mjs";
export { guessBase, integrationHolders, matchBranch, mergedCleanWorktrees, parseMergeTree, parseStatusZ, uncommittedNote, verdictFor } from "./worktree-facts.mjs";
export { mergeIntoVerdict, mergeMessage } from "./worktree-land.mjs";
export { missingFromBase } from "./worktree-remove.mjs";
export { regeneratePlan } from "./worktree-integrate.mjs";
export { unlandedProcessFiles } from "./worktree-child.mjs";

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
