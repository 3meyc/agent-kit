// `git-commit-session --close-ledger`: commit the main checkout's dirty session records, whose sessions
// never committed them, and nothing else.
import { resolve } from "node:path";
import { runGit } from "../lib/git.mjs";
import { readMessage } from "./commit-message.mjs";
import { ledgerRecordPattern } from "./commit-paths.mjs";
import { fail, git, gitError, kit, setTop, top } from "./commit-repo.mjs";
import { attempt, commitWithRetry } from "./commit-run.mjs";

/** The main checkout is the first entry of `git worktree list`, from any of its worktrees. */
function enterMainCheckout() {
  const listed = runGit(["worktree", "list", "--porcelain"]);
  if (listed.status !== 0) fail(1, "not inside a git repository");
  const main = listed.stdout.match(/^worktree (.+)$/m)?.[1];
  if (!main) fail(1, "git worktree list names no main checkout");
  setTop(resolve(main));
}

/**
 * Dirty records in the ledger folder and its `archive/` split into what may be closed (added,
 * modified, untracked records, and a record renamed into `archive/`) and what is left alone (other
 * files, deletions, other renames). Pure, so it can be tested.
 * @param {string} porcelainZ `git status --porcelain -z` output
 * @param {string} [ledger] `kit.json` `paths.ledger`
 */
export function splitLedgerStatus(porcelainZ, ledger = ".claude/ledger") {
  const record = ledgerRecordPattern(ledger);
  const entries = porcelainZ.split("\0").filter(Boolean);
  const records = [];
  const leftAlone = [];
  for (let i = 0; i < entries.length; i += 1) {
    const code = entries[i].slice(0, 2);
    const path = entries[i].slice(3);
    if (/[RC]/.test(code)) {
      const from = entries[++i];
      // `--archive` moves a record into `archive/` with `git mv`; `--only` with both paths commits
      // the rename. Any other rename or copy is someone else's work.
      const intoArchive = path.startsWith(`${ledger}/archive/`) && record.test(path) && record.test(from);
      if (code.includes("R") && intoArchive) records.push(path, from);
      else leftAlone.push(path, from);
      continue;
    }
    if (record.test(path) && !code.includes("D")) records.push(path);
    else leftAlone.push(path);
  }
  return { records: records.sort(), leftAlone: leftAlone.filter(Boolean).sort() };
}

export function closeLedger(options) {
  enterMainCheckout();
  const ledger = kit.paths.ledger;
  const status = git(["status", "--porcelain", "-z", "--untracked-files=all", "--", ledger]);
  if (status.status !== 0) fail(1, `git status failed: ${gitError(status)}`);
  const { records, leftAlone } = splitLedgerStatus(status.stdout, ledger);
  if (leftAlone.length) console.error(`git-commit-session: left alone in ${top}: ${leftAlone.join(", ")}`);
  if (records.length === 0) fail(1, `no dirty session records in ${top}; nothing to close`);
  const message = readMessage(options);
  const added = new Set();
  commitWithRetry(() => attempt(records, message, added, [], false), added);
  if (!options.push) return;
  const branch = git(["symbolic-ref", "--short", "-q", "HEAD"]).stdout.trim();
  if (!branch) fail(6, `committed, not pushed: ${top} is on a detached HEAD`);
  const pushed = git(["push", "origin", branch]);
  if (pushed.status !== 0) fail(6, `committed, but pushing ${branch} failed: ${gitError(pushed)}`);
  console.log(`pushed ${branch} to origin`);
}
