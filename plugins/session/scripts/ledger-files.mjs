// `session-ledger --files`: the dirty files a session edited that no commit took since.
import { statSync } from "node:fs";
import { latestEdits, LIVE_TRANSCRIPT_HOURS, pathStillOpen } from "./ledger-claims.mjs";
import { listRecords } from "./ledger-record.mjs";
import { dirtyFiles, lastCommitSec, LEDGER_DIR, readFrontMatter, recordPath, recordRel, recordsFor, TRANSCRIPT_DIR } from "./ledger-state.mjs";
import { listTranscripts, parseQuietly, sessionTranscripts } from "./ledger-transcript.mjs";

/**
 * Files a session edited that are still dirty in git and that no commit took since (or one did, but no
 * other session edited them later: `pathStillOpen`), one per line — the
 * list to commit through `git-commit-session.mjs` when other sessions share the working tree. Prefixes are the session ids
 * (a resumed session keeps its id; a fork has its own id and record, and the fork rules in
 * `ledger-transcript.mjs` attribute its edits). The session's own ledger record is included so
 * it lands in the same commit, and so is any other ledger file it wrote with Edit or Write (a
 * stale record it rewrote for its author), though records never list ledger files as edited work.
 * Edits made through shell commands count (see the header note of `session-ledger.mjs`);
 * a file another session dirtied is not listed unless this session also wrote it.
 *
 * Reads the live transcript, not the record: the record is written at Stop, so edits made in the
 * very turn that commits would otherwise be invisible. A session that ran in another checkout (a
 * session of another repository that wrote here by absolute path) has its transcript under that
 * checkout's project folder; `sessionTranscripts` finds it there and only its Edit/Write paths
 * inside this checkout count. Records are the fallback when the transcript is on another machine.
 * @param {string[]} prefixes
 */
export function printSessionFiles(prefixes) {
  if (prefixes.length === 0) return;
  const edited = new Set();
  for (const prefix of prefixes) {
    const { paths, foreign } = sessionTranscripts(prefix, [TRANSCRIPT_DIR]);
    for (const transcriptPath of paths) addTranscriptFiles(edited, transcriptPath, foreign);
    if (paths.length > 0) continue;
    for (const { path: file } of recordsFor(prefix)) addRecordFiles(edited, file);
  }
  const dirty = dirtyFiles();
  for (const path of [...edited].sort()) if (dirty.has(path)) console.log(path);
}

function addTranscriptFiles(edited, transcriptPath, foreign = false) {
  const record = parseQuietly(transcriptPath, { foreign });
  if (!record) return;
  // A session from another checkout keeps its record there.
  if (!foreign) edited.add(recordRel(recordPath(record)));
  for (const [path, at] of [...record.editedAt, ...record.ledgerEditedAt]) {
    if (stillOpen(path, Date.parse(at))) edited.add(path);
  }
}

function addRecordFiles(edited, file) {
  edited.add(recordRel(file));
  const meta = readFrontMatter(file);
  const writtenAt = statSync(file).mtimeMs;
  for (const path of meta?.pending ?? []) {
    const at = pendingEditTime(meta, path, writtenAt);
    if (!Number.isNaN(at) && stillOpen(path, at)) edited.add(path);
  }
}

/** `pathStillOpen` against this checkout: its commits, its dirty files and the edits it knows of. */
function stillOpen(path, editedAtMs) {
  return pathStillOpen(path, editedAtMs, { lastCommitSec, dirty: dirtyFiles(), latestEdit: latestKnownEdit });
}

/** Newest edit per path over the live transcripts in this checkout's folder and its records; read on first use. */
let knownEdits = null;

/**
 * The newest edit of `path` that a session this checkout knows of made, in ms, or null. Asked only
 * for a path a commit touched after a session's edit while it is still dirty (`pathStillOpen`), so
 * the transcripts are parsed only then.
 * @param {string} path
 */
function latestKnownEdit(path) {
  if (knownEdits === null) {
    const now = Date.now();
    const live = listTranscripts().filter((t) => now - statSync(t).mtimeMs <= LIVE_TRANSCRIPT_HOURS * 3_600_000);
    knownEdits = latestEdits([
      ...live.map((t) => parseQuietly(t)?.editedAt),
      ...listRecords(LEDGER_DIR).map(({ path: file }) => readFrontMatter(file)?.editedAt),
    ]);
  }
  return knownEdits.get(path) ?? null;
}

/** A settled record carries each path's edit time; an older one only the file's last write. */
function pendingEditTime(meta, path, writtenAt) {
  return meta.editedAt.size ? Date.parse(meta.editedAt.get(path) ?? "") : writtenAt;
}
