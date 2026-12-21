/**
 * Paths two sessions claim at once (testable). Sessions share one working tree, and ownership is
 * per file: when two of them edited the same file, whichever commits first takes the other's
 * edits along. `git commit --only` keeps a commit to its own paths but cannot split a file, so a
 * shared path is the one case a person has to decide.
 *
 * `session-ledger.mjs --conflicts` feeds this from transcripts and records; nothing here reads
 * the disk or runs git.
 *
 * Whether a claim is still open comes from git, not from spotting a commit in the transcript:
 * commits now run through a script or inside the `/git` fork's own transcript, and often take
 * only some of a session's paths. A path is still a session's work while no commit touched it
 * after that session last edited it, or while it is still dirty and no other session edited it
 * since (`pathStillOpen`).
 */

/** A transcript written to this recently belongs to a session that may still be open, whose record can lag. */
export const LIVE_TRANSCRIPT_HOURS = 48;

/**
 * An older record still flagged `uncommitted` claims its dirty paths for this long. Longer, and an
 * abandoned session blocks commits on shared files such as `CHANGELOG.md` for good; the stop then
 * asks rather than refuses, and `--allow-shared` settles it.
 */
export const UNCOMMITTED_RECORD_DAYS = 14;

/**
 * Git stores commit times in whole seconds, so an edit and a commit in the same second compare as
 * committed: a stale claim would stop the next commit, a missed one only in that one-second race.
 * @param {number} editedAtMs @param {number | null} lastCommitSec the path's newest commit time, a merge
 *   commit counted for the paths it changed against its first parent (`readCommitFacts`): a merge
 *   that brought the path in after the edit closes the claim; one that did not touch it does not.
 */
export function claimStillOpen(editedAtMs, lastCommitSec) {
  return lastCommitSec === null || lastCommitSec < Math.floor(editedAtMs / 1000);
}

/**
 * Whether a session's edit of `path` is still its work. Open while no commit touched the path since
 * the edit (`claimStillOpen`). A later commit closes it only when the path is clean again: a commit
 * may take an older blob (a staged version, another session's commit of the same file), and the
 * working copy that still differs from `HEAD` is then the session's uncommitted edit. Unless another
 * session's known edit of the path is newer than this one (`latestEdit`): the difference is then
 * that session's work. `dirty` is `git status` once, so no per-path blob comparison is needed.
 * @param {string} path @param {number} editedAtMs
 * @param {{
 *   lastCommitSec: (path: string) => number | null,
 *   dirty: Set<string>,
 *   latestEdit?: (path: string) => number | null,
 * }} git `latestEdit`: the newest edit time in ms any session this checkout knows made, this one
 *   included; null when none is known, which leaves this edit the latest.
 */
export function pathStillOpen(path, editedAtMs, { lastCommitSec, dirty, latestEdit = () => null }) {
  if (claimStillOpen(editedAtMs, lastCommitSec(path))) return true;
  if (!dirty.has(path)) return false;
  const latest = latestEdit(path);
  return latest === null || editedAtMs >= latest;
}

/**
 * The newest edit time of each path, in ms, over several sessions' `path → ISO time` maps: what
 * `pathStillOpen` calls the latest known edit.
 * @param {Iterable<Map<string, string> | null | undefined>} sources
 * @returns {Map<string, number>}
 */
export function latestEdits(sources) {
  const latest = new Map();
  for (const source of sources) {
    for (const [path, at] of source ?? []) {
      const ms = Date.parse(at);
      if (!Number.isNaN(ms) && ms > (latest.get(path) ?? -Infinity)) latest.set(path, ms);
    }
  }
  return latest;
}

/**
 * Whether a record's claim on `path` is history because the session's work already sits in the
 * history being committed on. The edit-time test alone misses this: a `git merge` in the session's
 * worktree rewrites files that the ledger attributes to it by mtime, and `git log --name-only`
 * lists no files for a merge commit, so such a claim never closed (c593a7ce: `run-checks.yml`).
 *
 * Landed means: the session ran on another branch than this checkout's (the same branch may be
 * the same working tree, whose uncommitted edits the commit would take), its work is in `HEAD` or the
 * base branch, and no tree that may still hold
 * its edits has `path` dirty: the tree the session ran in, whatever branch that tree is on now (a
 * checkout that switched branches carries its dirty files along, and that checkout may be this
 * one), and the worktree now on the session's branch. A tree that is no longer a worktree holds
 * nothing. Without its transcript the session's tree is unknown, so a worktree on its branch keeps
 * the claim even when clean: the edits may sit in a tree that switched away.
 *
 * Its work is in: every commit carrying its `Session-Id` is in `HEAD` or the base branch. A session
 * with no such commit (its files attributed by mtime, its commits made by hand) is judged by its
 * branch instead (#116): landed once the branch is merged into `HEAD` or the base branch, or once
 * the branch is gone and its transcript names the tree it ran in (a squash merge whose branch was
 * deleted: nothing can commit from it, and only that tree can still hold its edits). A branch kept
 * after a squash merge is landed while its content is in `HEAD` or the base branch (`contained`:
 * merging it would change nothing), its own commits unmerged by hash or not; new work on it, or a
 * base that later undid the change, makes it open again.
 * @param {{ id: string, branch?: string }} record
 * @param {string} path
 * @param {{
 *   currentBranch: string | null,
 *   hasCommits: (id: string) => boolean,
 *   unmerged: Set<string>,
 *   sessionTree: (id: string) => string | null,
 *   branchTree: (branch: string) => string | null,
 *   dirtyIn: (tree: string) => Set<string> | null,
 *   branchState?: (branch: string) => "merged" | "contained" | "gone" | "open",
 * }} git `unmerged`: session ids with a commit reachable neither from `HEAD` nor from the base
 *   branch (work that landed in the base after this branch was cut is landed); `branchState`: the
 *   local branch is merged into `HEAD` or the base branch, its content is in one of them without its
 *   commits (a squash merge), it does not exist, or none of these (the default, which keeps a claim
 *   without `Session-Id` commits); `sessionTree`: the tree
 *   the session's transcript ran in, null when no transcript is found; `branchTree`: the worktree
 *   checked out on that branch, null when none is; `dirtyIn` is null when that tree's status could
 *   not be read, which keeps the claim.
 */
export function landedElsewhere(
  record,
  path,
  { currentBranch, hasCommits, unmerged, sessionTree, branchTree, dirtyIn, branchState = () => "open" },
) {
  const branch = record.branch;
  if (!branch || branch === "unknown" || branch === "HEAD" || branch === currentBranch) return false;
  // A squash merge leaves the branch's commits unmerged by hash while its content is in: judged by
  // the branch, not the commits. Read lazily: it runs git.
  let state;
  const stateOf = () => (state ??= branchState(branch));
  if (unmerged.has(record.id) && stateOf() !== "contained") return false;
  const tree = sessionTree(record.id);
  if (!hasCommits(record.id)) {
    if (stateOf() === "open" || (stateOf() === "gone" && tree === null)) return false;
  }
  const onBranch = branchTree(branch);
  if (tree === null && onBranch !== null) return false;
  for (const root of new Set([tree, onBranch])) {
    if (root === null) continue;
    const dirty = dirtyIn(root);
    if (dirty === null || dirty.has(path)) return false;
  }
  return true;
}

/**
 * Which other sessions share the committing session's work rather than compete with it: the
 * session that hosts it in a shared worktree, and the sessions it hosts there (`noteHost` in
 * `ledger-utils.mjs`). A side session started in its parent's worktree edits files for the parent,
 * which lands them, so neither one's edits are a rival claim on the other's commit. Two side
 * sessions of one host are not linked: each may commit the other's half-done edit. The sessions
 * the committing one continues are its own too (#107): a conversation forked, rewound or continued
 * in the desktop app runs under a new id, and its earlier records are the same conversation's work.
 * Pure.
 * @param {string[]} ownPrefixes the committing session's id prefixes
 * @param {Map<string, string>} hosts hosted session id → host id, as `readHosts` gives them
 * @param {Iterable<string>} [earlier] ids the committing session continues, on its own branch
 *   (`continues` of its parsed transcript)
 * @returns {(id: string) => boolean}
 */
export function familyTest(ownPrefixes, hosts, earlier = []) {
  const isOwn = (id) => ownPrefixes.some((prefix) => prefix && id.startsWith(prefix));
  const ownHosts = new Set([...hosts].filter(([hosted]) => isOwn(hosted)).map(([, host]) => host));
  const continued = new Set(earlier);
  return (id) => !isOwn(id) && (continued.has(id) || ownHosts.has(id) || isOwn(hosts.get(id) ?? ""));
}

/**
 * Other sessions' open claims on `own`. A live transcript is fresher than its record, so it wins
 * even when it claims nothing. An older session is judged by its record: a settled one by each
 * path's stored edit time, an older one only while flagged `uncommitted`, bounded by its last write.
 * A record whose work has landed in `HEAD` claims nothing (`landed`, see `landedElsewhere`).
 * A path a commit touched after the edit stays claimed while it is in `dirty` and no other session
 * read here edited it later (`pathStillOpen`); the own session's live transcripts count as edits
 * here, so the commit's own later edit closes the older claim. A session in the committing
 * session's family (`familyTest`) claims nothing, though its edits still count as edits.
 * @param {{
 *   own: string[],
 *   ownPrefixes: string[],
 *   now: number,
 *   transcripts: { id: string, mtimeMs: number, editedAt: () => Map<string, string> | null }[],
 *   records: { id: string, label?: string, branch?: string, day: string, mtimeMs: number, flags: string[], pending: string[], editedAt?: Map<string, string> }[],
 *   lastCommitSec: (path: string) => number | null,
 *   landed?: (record: { id: string, branch?: string }, path: string) => boolean,
 *   dirty?: Set<string>,
 *   family?: (id: string) => boolean,
 * }} input `dirty` defaults to none, which closes every claim a later commit touched; `family`
 *   defaults to no session.
 * @returns {SessionClaim[]}
 */
export function collectClaims({
  own,
  ownPrefixes,
  now,
  transcripts,
  records,
  lastCommitSec,
  landed = () => false,
  dirty = new Set(),
  family = () => false,
}) {
  const wanted = new Set(own);
  const isOwn = (id) => ownPrefixes.some((prefix) => id.startsWith(prefix));
  const labels = new Map(records.map((r) => [r.id, r.label]));
  const live = new Set();
  /** Each other session's edit times (ms) of the commit's paths, before the open test. */
  const candidates = [];
  /** Every edit read, the own session's included: what "a later edit" is judged against. */
  const known = [];
  for (const transcript of transcripts) {
    if (now - transcript.mtimeMs > LIVE_TRANSCRIPT_HOURS * 3_600_000) continue;
    const editedAt = transcript.editedAt();
    if (!editedAt) continue;
    const edits = new Map([...editedAt].filter(([path]) => wanted.has(path)).map(([path, at]) => [path, Date.parse(at)]));
    known.push(edits);
    if (isOwn(transcript.id)) continue;
    live.add(transcript.id);
    if (family(transcript.id)) continue;
    candidates.push({ id: transcript.id, label: labels.get(transcript.id), edits, record: null });
  }
  for (const record of records) {
    if (isOwn(record.id) || live.has(record.id)) continue;
    if (now - Date.parse(record.day) > UNCOMMITTED_RECORD_DAYS * 86_400_000) continue;
    // A settled record stores each path's edit time and no `uncommitted` flag; an older one is
    // judged by its flag, its stored pending list and the file's last write.
    const settled = record.editedAt?.size > 0;
    if (!settled && !record.flags.includes("uncommitted")) continue;
    const editedAt = (path) => (settled ? Date.parse(record.editedAt.get(path) ?? "") : record.mtimeMs);
    const edits = new Map(
      record.pending.filter((path) => wanted.has(path) && !Number.isNaN(editedAt(path))).map((path) => [path, editedAt(path)]),
    );
    known.push(edits);
    if (family(record.id)) continue;
    candidates.push({ id: record.id, label: record.label, edits, record });
  }
  const latestEdit = (path) => {
    const times = known.map((edits) => edits.get(path)).filter((ms) => ms !== undefined && !Number.isNaN(ms));
    return times.length ? Math.max(...times) : null;
  };
  const claims = [];
  for (const { id, label, edits, record } of candidates) {
    const paths = [...edits]
      .filter(
        ([path, ms]) =>
          pathStillOpen(path, ms, { lastCommitSec, dirty, latestEdit }) &&
          (record === null || !landed(record, path)),
      )
      .map(([path]) => path);
    if (paths.length) claims.push({ id, label, paths });
  }
  return claims;
}

/**
 * A session's files that are still its work: dirty, and either no commit touched them since its
 * edit or no other known session edited them since (`pathStillOpen`). `uncommitted` is this list
 * being non-empty, computed when a record is read, never stored.
 * @param {{ path: string, at: string }[]} files @param {(path: string) => number | null} lastCommitSec
 * @param {Set<string>} dirty
 * @param {(path: string) => number | null} [latestEdit] newest known edit per path (`latestEdits`
 *   over the records read together); without it this session's edit counts as the latest.
 */
export function openPaths(files, lastCommitSec, dirty, latestEdit = () => null) {
  return files
    .filter(({ path, at }) => dirty.has(path) && pathStillOpen(path, Date.parse(at), { lastCommitSec, dirty, latestEdit }))
    .map(({ path }) => path);
}

/**
 * One `git log` pass, newest first:
 * `--format=%x00%h %ct%x09%(trailers:key=Session-Id,valueonly,separator=%x2C) --name-only`.
 * Gives each path's newest commit time and each session's commits by its `Session-Id` trailer,
 * so the brief and the index need no `git log` per path.
 * @param {string} text
 */
export function parseCommitLog(text) {
  /** @type {Map<string, number>} */
  const lastCommit = new Map();
  /** @type {Map<string, string[]>} */
  const commitsBySession = new Map();
  for (const block of text.split("\0").slice(1)) {
    const [head = "", ...rest] = block.split("\n");
    const [hashAndTime, ids = ""] = head.split("\t");
    const [hash, time] = hashAndTime.split(" ");
    for (const path of rest.map((line) => line.trim()).filter(Boolean)) {
      // Newest first in log order, but machines' clocks drift: keep the largest time seen.
      lastCommit.set(path, Math.max(lastCommit.get(path) ?? 0, Number(time)));
    }
    for (const id of ids
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)) {
      commitsBySession.set(id, [...(commitsBySession.get(id) ?? []), hash]);
    }
  }
  return { lastCommit, commitsBySession };
}

/**
 * @typedef {{ id: string, label?: string, paths: string[] }} SessionClaim
 * @param {string[]} own Paths this commit is about to take.
 * @param {SessionClaim[]} others Other sessions' open claims.
 * @param {Set<string>} dirty Paths `git status` shows as changed; a claim on a clean path is history.
 * @param {Set<string>} [allowed] Paths the user already let through.
 * @returns {{ path: string, sessions: { id: string, label?: string }[] }[]}
 */
export function sharedPaths(own, others, dirty, allowed = new Set()) {
  const shared = [];
  for (const path of [...new Set(own)].sort()) {
    if (!dirty.has(path) || allowed.has(path)) continue;
    const sessions = new Map();
    for (const other of others) {
      if (other.paths.includes(path) && !sessions.has(other.id)) {
        sessions.set(other.id, { id: other.id, label: other.label });
      }
    }
    if (sessions.size) shared.push({ path, sessions: [...sessions.values()] });
  }
  return shared;
}

/** One line per shared path: what the commit caller prints and the user answers. */
export function formatShared(shared) {
  return shared.map(({ path, sessions }) => {
    const who = sessions.map((s) => (s.label ? `${s.id.slice(0, 8)} (${s.label})` : s.id.slice(0, 8)));
    return `${path}\talso claimed by ${who.join(", ")}`;
  });
}
