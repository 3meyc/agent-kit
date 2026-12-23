// Writing a session's record for `session-ledger`: from its transcript, keeping what the session wrote
// itself and redacting what looks like a key, on Stop, `--refresh` and `--record`; and the summarizer a
// record nobody wrote gets.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fillFromRecap, parseAuthoredSections, parsePrevious, renderRecord } from "./ledger-record.mjs";
import { findSecrets, redactSecrets } from "./ledger-text.mjs";
import { pendingBackgroundTasks } from "./ledger-summarize.mjs";
import { isProcessPath, transcriptDirs } from "../lib/hook-utils.mjs";
import { noteHost, worktreeHost } from "./ledger-utils.mjs";
import { hookOff } from "../lib/kit-config.mjs";
import { KIT, LEDGER_DIR, readFrontMatter, recordPath, recordRel, recordsFor, ROOT, TRANSCRIPT_DIR, writeFileAtomic } from "./ledger-state.mjs";
import { isTrivial, parseQuietly, parseTranscript, rootOf, sessionTranscripts } from "./ledger-transcript.mjs";

/** The detached summarizer this hook may spawn; a project lists it in `hooks.off` to spend no tokens. */
const SUMMARIZER_ID = "ledger-summarize";
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

/**
 * What the record on disk already says, plus `Intent` and `Next` from the session's last recap
 * where it says nothing. The fill is derived from the transcript, so it renders the same bytes
 * until the session writes the section itself; a session-written section is kept as it is.
 * @param {string | null} before The record's current text, or null before the first write.
 * @param {{ recap: string, ask: string | null } | null} recap
 */
function authoredSections(before, recap) {
  const written = before === null ? new Map() : parseAuthoredSections(before);
  return recap ? fillFromRecap(written, recap) : written;
}

/**
 * Records are pushed, so nothing that looks like a key reaches the file. Once a record was
 * redacted its flag stays: the next rewrite reads back text that is already clean and would
 * otherwise drop it, and the flag is how a reader learns something was removed.
 */
function renderRedacted(record, authored, previous, before) {
  const content = renderRecord(record, authored, previous);
  const wasRedacted = before !== null && /^flags: \[.*\bsecret-redacted\b.*\]$/m.test(before);
  if (!wasRedacted && findSecrets(content).length === 0) return content;
  record.flags.push("secret-redacted");
  return redactSecrets(renderRecord(record, authored, previous));
}

export function writeRecord(record) {
  mkdirSync(LEDGER_DIR, { recursive: true });
  const path = recordPath(record);
  const before = existsSync(path) ? readFileSync(path, "utf8").replace(/\r\n/g, "\n") : null;
  const authored = authoredSections(before, record.recap);
  const previous = before === null ? undefined : parsePrevious(before);
  // The stored file list outlives the transcript's view of it, and so does the flag it implies.
  if (previous?.files.some((file) => isProcessPath(file.path)) && !record.flags.includes("process-change"))
    record.flags.push("process-change");
  const content = renderRedacted(record, authored, previous, before);
  // An unchanged record is not written: after the last commit a Stop must leave the tree clean.
  if (content !== before) writeFileAtomic(path, content);
  return { path, authored };
}

/**
 * A record nobody wrote gets a cheap model to write it. Detached and unwaited: the Stop hook must
 * not hold the session open for an inference call, and a missing summary is never worth an error.
 * @param {string} recordPath @param {string} transcriptPath
 */
export function spawnSummarizer(recordPath, transcriptPath) {
  if (process.env.LEDGER_SUMMARIZING || process.env.LEDGER_NO_SUMMARY || hookOff(SUMMARIZER_ID, KIT)) return;
  try {
    // A turn that ended to wait for its background checks or agents is not a finished session:
    // the record keeps its placeholders until a Stop after they report (#72).
    if (pendingBackgroundTasks(readFileSync(transcriptPath, "utf8")).length > 0) return;
    const child = spawn(process.execPath, [join(SCRIPT_DIR, "ledger-summarize.mjs"), recordPath, transcriptPath], {
      cwd: ROOT,
      detached: true,
      stdio: "ignore",
      env: { ...process.env, LEDGER_SUMMARIZING: "1", CLAUDE_PROJECT_DIR: ROOT },
    });
    child.unref();
  } catch {
    // Nothing to do: the record keeps its placeholders and the next Stop tries again.
  }
}

/**
 * The session whose worktree this session shares (`worktreeHost`), or null. The environment
 * describes this process's own session, so only that session's record is asked about: the live
 * hook's, and `--refresh` of the calling session's own id. A host found is noted for the host's
 * own claims check (`noteHost`), which cannot see this session's environment.
 * @param {object} record the parsed transcript (`emptyRecord` in `ledger-transcript.mjs`) @param {string} transcriptPath @param {string} root
 */
export function hostOf(record, transcriptPath, root) {
  if (!record.started) return null;
  const host = worktreeHost({ transcriptPath, sessionId: record.id, root, startedAt: record.started, endedAt: record.ended ?? record.started });
  if (host) noteHost(root, record.id, host);
  return host;
}

/**
 * Write a session's record from its live transcript; the path is null for a session that gets none.
 * @param {string} transcriptPath @returns {{ id: string, path: string | null }}
 */
function recordFromTranscript(transcriptPath) {
  const root = rootOf(transcriptPath);
  const record = parseTranscript(transcriptPath, root);
  // A session sharing another's worktree hands its record's text to its parent instead (#47).
  const hosted = record && record.id === process.env.CLAUDE_CODE_SESSION_ID && hostOf(record, transcriptPath, root);
  if (!record || isTrivial(record) || !KIT.ledger || hosted) return { id: basename(transcriptPath, ".jsonl"), path: null };
  return { id: record.id, path: recordRel(writeRecord(record).path) };
}

/** @param {string} transcriptPath */
function refreshRecord(transcriptPath) {
  // A session too small for a record still owns its commit: print its id, so the trailer is set.
  // So does every session of a project that keeps no ledger.
  const { id, path } = recordFromTranscript(transcriptPath);
  console.log(`${id}\t${path ?? ""}`);
  return path ?? null;
}

/**
 * Rewrite each session's record from its live transcript and print `<full id>\t<record path>`, so
 * the commit script can commit the record current to the moment and name the session in its
 * trailer. A session whose transcript is on another machine prints its record unchanged; one too
 * small for a record prints its id with no path, and so does one that ran in another checkout
 * (its record is kept there) when this ledger holds none of its records.
 * @param {string[]} prefixes
 */
export function refreshRecords(prefixes) {
  let written = 0;
  for (const prefix of prefixes) {
    // A worktree session's record is merged here once its branch lands, and outlives the worktree.
    const { paths, foreign } = sessionTranscripts(prefix, transcriptDirs(ROOT));
    if (!foreign) for (const transcriptPath of paths) if (refreshRecord(transcriptPath)) written += 1;
    if (paths.length > 0 && !foreign) continue;
    const records = recordsFor(prefix);
    for (const { path: file } of records) {
      const meta = readFrontMatter(file);
      if (meta?.id) console.log(`${meta.id}\t${recordRel(file)}`);
    }
    if (records.length === 0) for (const transcriptPath of paths) console.log(`${basename(transcriptPath, ".jsonl")}\t`);
  }
  return written;
}

/** The record path `--record` just wrote from this checkout's transcript of the session, or null. */
export function recordOnDemand(prefix) {
  const { paths, foreign } = sessionTranscripts(prefix, transcriptDirs(ROOT));
  if (foreign) return null;
  for (const transcriptPath of paths) {
    const { path } = recordFromTranscript(transcriptPath);
    if (path) return path;
  }
  return null;
}

/**
 * The host of the calling session (`hostOf`), when `prefix` is that session's own id; else null.
 * @param {string} prefix
 */
export function ownHost(prefix) {
  const own = process.env.CLAUDE_CODE_SESSION_ID;
  if (!own || !own.startsWith(prefix)) return null;
  const { paths, foreign } = sessionTranscripts(own, [TRANSCRIPT_DIR]);
  if (foreign || paths.length === 0) return null;
  const record = parseQuietly(paths[0]);
  return record ? hostOf(record, paths[0], ROOT) : null;
}
