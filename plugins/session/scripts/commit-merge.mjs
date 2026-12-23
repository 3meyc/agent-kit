// Concluding a merge in progress for `git-commit-session --worktree`: nothing unmerged and no conflict
// marker left, then the index committed as the merge.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readMessage } from "./commit-message.mjs";
import { changedFiles, fail, git, top } from "./commit-repo.mjs";
import { commitWithRetry, trailerArgs } from "./commit-run.mjs";
import { prepareSessions, recordLines, refuseAmend, sessionFiles } from "./commit-sessions.mjs";

/** A merge stopped by a conflict (or `--no-commit`) keeps `MERGE_HEAD` until it is committed. */
export const mergeInProgress = () => git(["rev-parse", "-q", "--verify", "MERGE_HEAD"]).status === 0;

// A leftover conflict always keeps its `<<<<<<<` and `>>>>>>>` lines; a lone `=======` may be a
// Markdown heading underline.
const CONFLICT_MARKER_SOURCE = "^(<{7}|>{7})( |$)";
const CONFLICT_MARKER = new RegExp(CONFLICT_MARKER_SOURCE);

/** Staged files whose added lines hold a conflict marker: someone ran `git add` too early. */
function stagedWithMarkers() {
  // `-G` narrows to files with a marker line added or removed first: a whole merge's diff can
  // outgrow the output buffer and come back cut short.
  const candidates = git(["diff", "--cached", "--name-only", "-z", "-G", CONFLICT_MARKER_SOURCE, "HEAD"]);
  const files = candidates.stdout.split("\0").filter(Boolean);
  if (!files.length) return [];
  const diff = git([
    "diff",
    "--cached",
    "--no-color",
    "--no-ext-diff",
    "-U0",
    "--dst-prefix=b/",
    "HEAD",
    "--",
    ...files,
  ]);
  const marked = new Set();
  let file = null;
  let inHeader = false;
  // Only a file header's `+++` names the file: an added line `++ x` also starts with `+++`.
  for (const line of diff.stdout.split("\n")) {
    if (line.startsWith("diff --git ")) inHeader = true;
    else if (line.startsWith("@@")) inHeader = false;
    else if (inHeader && line.startsWith("+++ ")) file = line.startsWith("+++ b/") ? line.slice(6) : null;
    else if (!inHeader && line.startsWith("+") && file && CONFLICT_MARKER.test(line.slice(1))) marked.add(file);
  }
  return [...marked];
}

const hasMarker = (path) => {
  const file = join(top, path);
  if (!existsSync(file)) return false;
  const lines = readFileSync(file, "utf8").split("\n");
  return lines.some((line) => CONFLICT_MARKER.test(line));
};

/**
 * Why the merge cannot be committed yet, or null. An unmerged path counts as resolved only once
 * this session wrote it: a binary or modify/delete conflict leaves no marker to look for, so an
 * untouched one would be committed as git left it. A path resolved by hand is `git add`ed by hand.
 */
function unresolvedReason(unmerged, mine) {
  const untouched = unmerged.filter((path) => !mine.has(path));
  const resolvedButMarked = unmerged.filter((path) => mine.has(path) && hasMarker(path));
  const marked = [...new Set([...resolvedButMarked, ...stagedWithMarkers()])];
  const reasons = [];
  if (untouched.length) reasons.push(`still unmerged, not written by this session: ${untouched.sort().join(", ")}`);
  if (marked.length) reasons.push(`conflict markers still in: ${marked.sort().join(", ")}`);
  return reasons.length ? reasons.join("; ") : null;
}

/** Stages the resolved paths and commits the index as the merge; no `--only`, which git refuses here. */
function attemptMerge(paths, message, trailers) {
  if (paths.length) {
    const staged = git(["add", "-A", "--", ...paths]);
    if (staged.status !== 0) return staged;
  }
  // `strip` drops the `# Conflicts:` list git leaves in its merge message; a given message is kept as written.
  const text = message === null ? ["--no-edit", "--cleanup=strip"] : ["-F", "-"];
  return git(["commit", ...text, ...trailerArgs(trailers)], message ?? undefined);
}

/** Where git keeps the message of the merge in progress. */
function mergeMessagePath() {
  return resolve(top, git(["rev-parse", "--git-path", "MERGE_MSG"]).stdout.trim());
}

/**
 * Git's merge message without its comment lines (the `# Conflicts:` list), then the caller's body:
 * the subject git wrote stays, the reasoning goes under it. Pure.
 * @param {string} mergeMessage `MERGE_MSG` as git wrote it @param {string} body
 */
function mergeMessageWithBody(mergeMessage, body) {
  const kept = mergeMessage
    .split("\n")
    .filter((line) => !line.startsWith("#"))
    .join("\n")
    .trim();
  const added = body.trim();
  return added ? `${kept}\n\n${added}\n` : `${kept}\n`;
}

export function concludeMerge(options) {
  if (options.amend) refuseAmend("a merge is in progress");
  if (!options.worktree) {
    fail(1, "a merge is in progress; conclude it with --worktree --session from the worktree session that owns it");
  }
  const unmerged = git(["diff", "--name-only", "-z", "--diff-filter=U"]).stdout.split("\0").filter(Boolean);
  const unresolved = unresolvedReason(unmerged, sessionFiles(options.sessions));
  if (unresolved) fail(7, `${unresolved}; nothing committed. Resolve them, then run this again.`);
  const message = options.messageFile
    ? readMessage(options)
    : options.bodyFile
      ? mergeMessageWithBody(readFileSync(mergeMessagePath(), "utf8"), readFileSync(options.bodyFile, "utf8"))
      : null;
  const sessions = prepareSessions(options, unmerged);
  const recordPaths = sessions.flatMap((s) => (s.record ? [s.record] : []));
  const records = recordPaths.length ? changedFiles(recordPaths) : [];
  const trailers = [...sessions.map((s) => `Session-Id: ${s.id}`), ...options.trailers];
  const recordNotes = recordLines(records);
  commitWithRetry(() => attemptMerge([...new Set([...unmerged, ...records])], message, trailers));
  for (const line of recordNotes) console.log(line);
  const left = changedFiles(["."]);
  if (left.length) console.error(`git-commit-session: left uncommitted, not part of the merge: ${left.join(", ")}`);
}
