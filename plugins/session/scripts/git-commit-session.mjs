import { resolve } from "node:path";
import { runGit } from "../lib/git.mjs";
import { isDirectRun } from "../lib/hook-utils.mjs";
import { recordCommit } from "./preflight.mjs";
import { allowedParentGlobs, isChildSession, parentFilesLine, parentOwned, refusedParentFiles } from "./session-role.mjs";
import { checkUsage, parseArgs } from "./commit-args.mjs";
import { auditCommit } from "./commit-audit.mjs";
import { closeLedger } from "./commit-ledger.mjs";
import { concludeMerge, mergeInProgress } from "./commit-merge.mjs";
import { checkMessage, readMessage } from "./commit-message.mjs";
import { collectPaths } from "./commit-paths.mjs";
import { changedFiles, fail, git, kit, normalizePaths, setTop, top } from "./commit-repo.mjs";
import { attempt, commitWithRetry } from "./commit-run.mjs";
import { checkAmendableHead, prepareSessions, recordLines } from "./commit-sessions.mjs";

/**
 * Commit one session's paths in a working tree other sessions share (`git-commit-session` on the
 * Bash PATH, from the plugin's `bin/`):
 *
 *   git-commit-session [--session <id-prefix>]... [--allow-shared <path>]...
 *     [--no-claims] [--message-file <file>] -- <path>...        # message on stdin without --message-file
 *   git-commit-session --worktree --session <id-prefix>... [--message-file <file> | --body-file <file>]
 *     [--trailer <text>]...                                     # during a merge: concludes it
 *   git-commit-session --amend --session <id-prefix>... [--worktree | -- <path>...]
 *     [--message-file <file>]                                   # keeps HEAD's message without one
 *   git-commit-session --close-ledger [--push] [--message-file <file>]
 *
 * Paths come from the repository's `kit.json`: the ledger folder (`paths.ledger`) and the SDLC
 * items (`paths.sdlc`); `commands.commitAudit` is the audit run after a commit (below).
 *
 * Every session shares one index, so `git add` + `git commit` lets session B's commit carry what
 * session A staged. `git commit --only -- <paths>` commits exactly these paths from the working
 * tree and leaves everyone else's staging as it was. Around it:
 *
 * 1. claims — `session-ledger --conflicts` stops the commit when another session also claims
 *    one of the paths (it cannot be split per file; a person decides). Skipped without a session id,
 *    with `--no-claims`, and in `--close-ledger` (below). A side session started in its parent's
 *    worktree and that parent are not rivals: neither one's edits stop the other's commit
 *    (`familyTest` in `ledger-claims.mjs`); two side sessions of one parent still are. Nor is the
 *    record a forked or continued conversation wrote under its earlier id on the same branch (#107).
 * 2. `git add -N` for paths git does not know yet, since `--only` rejects an unknown pathspec;
 *    intent-to-add puts no content in the shared index.
 * 3. a held `index.lock` is waited for and retried once, never deleted: it belongs to a live git
 *    process in another session.
 * 4. a path staged as deleted (`git rm --cached`) whose file is still on disk is refused (exit 8):
 *    `--only` takes the path from disk, so the deletion would silently drop out of the commit (or,
 *    alone, end in "nothing to commit").
 * 5. in a sub-session (`session-role.mjs`), a parent-owned path (`kit.json` `parentFiles`, or a
 *    top-level `<paths.sdlc>/*.md` file such as the backlog) is refused (exit 10) unless
 *    `--allow-parent-file` names it or `worktree-flow allow` recorded it on the user's word: the
 *    parent writes those (#90). One let through prints the `parent-files:` line after the commit.
 *
 * In a linked worktree the session owns, `--worktree` commits everything changed there; this
 * session's `--files` list turns into a check, and a file it did not write stops the commit. A
 * rename inside the SDLC folder (`paths.sdlc`) and the session's own `(done …)` mark on a record
 * count as written (`unattributedFiles`).
 *
 * A merge in progress there (`MERGE_HEAD`) cannot take `--only`, so `--worktree` concludes it
 * instead: it refuses (exit 7) while an unmerged file is one this session did not write, or it or a
 * staged addition still holds a conflict marker; it checks claims on the conflicted paths only,
 * stages them and the session's record, and
 * commits the index as the merge. What the merge brought in is the base's committed work, so the
 * `--files` check does not apply to it; an unstaged edit outside the merge stays uncommitted and
 * is named. Git's merge message is kept unless `--message-file` gives one; `--body-file` keeps its
 * subject and adds the caller's body under it (why a conflict went one way), above the trailers,
 * so the reasoning needs no amend (#79). Outside a linked
 * worktree a merge is refused: the main checkout's index holds other sessions' staging.
 *
 * `--trailer <text>` adds a trailer, such as the calling session's `Co-Authored-By`, to a message
 * that is kept rather than written, which is how a merge commit gets one.
 *
 * `--amend` folds the paths into HEAD instead of a new commit, with the same claims, `--only` and
 * worktree checks. It rewrites history, so it is refused (exit 5) unless HEAD is this session's own
 * commit (its `Session-Id` trailer), not a merge, and on no remote-tracking branch: an amend never
 * touches another session's work or anything already pushed. Without `--message-file` it keeps
 * HEAD's message and trailers; with one and no paths it only rewords.
 *
 * `--close-ledger` commits the dirty session records (`<paths.ledger>/*.md`, added or modified) of
 * the **main checkout**, wherever it runs: those are records of sessions that never committed, and
 * nobody else commits them. Run from a worktree session it still reaches the main checkout, so the
 * caller never leaves its own tree. Nothing else is committed: another dirty file there, or a deleted record, is
 * named and left alone. No claims and no trailer, since each record is its own session's file.
 * `--push` then pushes the main checkout's branch to `origin`.
 *
 * After a commit with code in it (not `--close-ledger`, not a concluded merge), the project's
 * `kit.json` `commands.commitAudit` runs from the repository root, and its output is printed under
 * a `commit-audit:` line (`auditCommit`). It reports; the exit code stays the commit's. No
 * command set, no audit. `{files}` in the command becomes the committed paths, quoted; they are
 * also in `KIT_COMMIT_PATHS`, one per line. Then each `kit.json` `preflight` step the commit
 * touches counts one more skip, and a step due a run prints a `preflight:` line (`preflight.mjs`).
 *
 * An argument before `--` that the script does not take, `-m` included, stops it with the usage
 * (exit 1). Without `--message-file` the message is piped on stdin: a terminal is refused, and stdin
 * still open after `COMMIT_STDIN_TIMEOUT_MS` (10 s) stops the run (`readStdinMessage`).
 *
 * Before committing a new message (not a kept one, not `--close-ledger`, not a concluded merge),
 * `kit.json` `commands.commitMessage` checks it: the message goes to a temporary file, `{file}` in
 * the command becomes its quoted path (appended when the command has none), and a non-zero exit
 * refuses the commit with exit 9 and the command's output (`checkMessage`).
 *
 * Exit codes: `EXIT_CODES` below; `--help` prints them with this usage.
 */

// The rules the tests read from this file; each lives in its module.
export { auditCommand, auditTail, holdsCode, quotePath } from "./commit-audit.mjs";
export { messageCommand } from "./commit-message.mjs";
export { splitLedgerStatus } from "./commit-ledger.mjs";
export { unattributedFiles, withoutKitWritten } from "./commit-paths.mjs";

/** Every exit code, in one place: the header comment and `--help` both point here. */
const EXIT_CODES = [
  [0, "committed"],
  [1, "usage or git error, or a kit.json that does not parse"],
  [2, "shared path: another session also claims one of the paths"],
  [3, "index lock still held by another git process"],
  [
    4,
    "a file changed in the worktree that this session did not write (a rename inside paths.sdlc and its own (done …) mark count as written)",
  ],
  [5, "amend refused: HEAD is not this session's own unpushed, non-merge commit"],
  [6, "committed, but the push failed"],
  [7, "a merge still has an unmerged path or a conflict marker"],
  [8, "a path is staged as deleted but its file is still on disk: delete it from disk first"],
  [9, "kit.json commands.commitMessage refused the commit message"],
  [10, "a sub-session's commit holds a parent-owned path (kit.json parentFiles, a top-level <paths.sdlc>/*.md file), which only the main session writes"],
];

const USAGE = `Commit one session's paths in a working tree other sessions share.

  git-commit-session [--session <id-prefix>]... [--allow-shared <path>]...
    [--no-claims] [--message-file <file>] -- <path>...        # message on stdin without --message-file
  git-commit-session --worktree --session <id-prefix>... [--message-file <file> | --body-file <file>]
    [--trailer <text>]...                                     # during a merge: concludes it
  git-commit-session --amend --session <id-prefix>... [--worktree | -- <path>...]
    [--message-file <file>]                                   # keeps HEAD's message without one
  git-commit-session --close-ledger [--push] [--message-file <file>]

Flags:
  --session <id-prefix>   this session's id; defaults to CLAUDE_CODE_SESSION_ID. A resumed
                          session keeps its id; a fork (--fork-session, a side chat) has its
                          own. Repeat it only to take another session's files as well
  --allow-shared <path>   commit a path another session also claims (the user agreed)
  --allow-parent-file <path>
                          in a sub-session: commit this parent-owned path, a kit.json parentFiles
                          one or a top-level <paths.sdlc>/*.md file (the user agreed)
  --no-claims             skip the claims check (a --session still gets its trailer)
  --worktree              in a linked worktree: commit everything changed there, or conclude a merge
  --amend                 fold the paths into HEAD (this session's own unpushed, non-merge commit)
  --message-file <file>   the commit message; without it, piped on stdin (a terminal is refused,
                          stdin still open after 10 s stops the run)
  --body-file <file>      when concluding a merge: keep git's merge subject and add this body under it
  --trailer <text>        add a trailer to the message, a merge's kept one included (not a kept amend, not --close-ledger)
  --close-ledger          commit the main checkout's dirty ledger records (kit.json paths.ledger)
  --push                  after --close-ledger, push that checkout's branch
  --help, -h              print this and exit 0

Any other argument before -- is refused with exit 1; there is no -m, use --message-file.
After a commit with code, kit.json commands.commitAudit runs and its output is shown (never the exit code);
{files} in it becomes the committed paths, which are also in KIT_COMMIT_PATHS, one per line.

Exit codes:
${EXIT_CODES.map(([code, meaning]) => `  ${code}  ${meaning}`).join("\n")}
`;

/** A linked worktree has its own git dir inside the main repository's common one. */
function isLinkedWorktree() {
  const dir = (flag) => resolve(top, git(["rev-parse", flag]).stdout.trim());
  return dir("--git-dir") !== dir("--git-common-dir");
}

/** Finds the repository root that every later git call runs in. */
function enterRepository(options) {
  const root = runGit(["rev-parse", "--show-toplevel"]);
  if (root.status !== 0) fail(1, "not inside a git repository");
  setTop(resolve(root.stdout.trim()));
  // The main checkout is shared: "everything changed" there includes other sessions' work.
  if (options.worktree && !isLinkedWorktree()) {
    fail(1, "--worktree needs a linked worktree; in the main checkout, name the paths");
  }
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.problem) {
    console.error(`git-commit-session: ${options.problem}; nothing committed\n`);
    process.stderr.write(USAGE);
    process.exit(1);
  }
  // Before any git call, so it also answers outside a repository.
  if (options.help) {
    process.stdout.write(USAGE);
    return;
  }
  const reword = options.amend && Boolean(options.messageFile);
  checkUsage(options, reword);
  if (options.closeLedger) return closeLedger(options);
  enterRepository(options);
  if (mergeInProgress()) return concludeMerge(options);
  if (options.amend) checkAmendableHead();
  const changed = collectPaths(options, reword);
  const child = isChildSession(top);
  if (child) checkParentSdlc(changed, normalizePaths(options.allowParentFile));
  const message = readMessage(options);
  checkMessage(message);
  const sessions = prepareSessions(options, changed);
  const recordPaths = sessions.flatMap((s) => (s.record ? [s.record] : []));
  const records = recordPaths.length ? changedFiles(recordPaths) : [];
  const paths = [...new Set([...changed, ...records])].sort();
  // Readers find a session's commits by this trailer; records no longer store them. A kept message
  // already carries it.
  const trailers = message === null ? [] : [...sessions.map((s) => `Session-Id: ${s.id}`), ...options.trailers];
  const added = new Set();
  const recordNotes = recordLines(records);
  commitWithRetry(() => attempt(paths, message, added, trailers, options.amend), added);
  for (const line of recordNotes) console.log(line);
  auditCommit(paths);
  // An amend makes no new commit, so it skips no optional step.
  if (!options.amend) for (const line of recordCommit(top, paths)) console.log(line);
  const owned = child ? parentFilesLine(parentOwned(paths, kit)) : null;
  if (owned) console.log(owned);
}

/**
 * A sub-session may not commit a parent-owned path (`kit.json` `parentFiles`, a top-level
 * `<paths.sdlc>/*.md` file): the parent writes those at `/close-siblings`. Refused before anything
 * is committed, unless the user let that path through (`--allow-parent-file`, or a glob
 * `worktree-flow allow` recorded for this branch). The backstop to the `parent-files-guard` edit
 * hook, for a shell write it cannot see (#90). A concluded merge is not checked: the base brings
 * those files in.
 * @param {string[]} paths @param {string[]} allowed
 */
function checkParentSdlc(paths, allowed) {
  const globs = allowedParentGlobs(top, git(["symbolic-ref", "--short", "-q", "HEAD"]).stdout.trim() || null);
  const refused = refusedParentFiles(paths, kit, { allowedPaths: allowed, allowedGlobs: globs });
  if (refused.length === 0) return;
  fail(
    10,
    `${refused.join(", ")} belong to the main session; nothing committed. Undo the edit, list it in this ` +
      "record's ## Next as `for the parent: <file>: <edit>`, and commit again; or, if the user agrees, pass " +
      "--allow-parent-file <path> (or record it once with `worktree-flow allow <path>`). If this session is not a " +
      "sub-session at all (a top-level one on a claude/… base), record that with `worktree-flow role main`",
  );
}

if (isDirectRun(import.meta.url)) main();
