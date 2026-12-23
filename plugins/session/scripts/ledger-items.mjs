// The `## Next` items of every record for `session-ledger`: `--owed` lists the open ones, `--done` and
// `--sweep` mark them, and `--archive` moves the records that owe nothing any more.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { ARCHIVE_DIR, isNextOpen, listRecords, markDone, parseAuthoredSections, parseFrontMatter, parseNextItems, parsePrevious } from "./ledger-record.mjs";
import { branchSessions, gitCloseFacts, lastActive, splitItems } from "./ledger-autoclose.mjs";
import { clip } from "./ledger-text.mjs";
import { renderIndex } from "./ledger-index.mjs";
import { KIT, LEDGER_DIR, LEDGER_REL, recordRel, recordsFor, ROOT, writeFileAtomic } from "./ledger-state.mjs";

// `--archive` moves records whose date is older than this, by the date in the file name, not mtime.
const ARCHIVE_DAYS = 60;

/** Width of an `--owed` line's item text: the brief's, so the two read alike. */
const OWED_LINE = 118;

/**
 * Every record's not-done `## Next` items, newest record first, split by the auto-close rules
 * (`ledger-autoclose.mjs`). `network` lets the PR rule ask `gh`; the caller saves its cache.
 * @param {{ network: boolean }} options
 */
function ledgerItems({ network }) {
  const texts = listRecords(LEDGER_DIR, { archive: true }).map(({ name, path }) => ({
    name,
    path,
    text: readFileSync(path, "utf8").replace(/\r\n/g, "\n"),
  }));
  const sessionsByBranch = branchSessions(texts.map(({ name, text }) => parseFrontMatter(text, name) ?? {}));
  const facts = gitCloseFacts(ROOT, KIT.baseBranch, { network, sessionsByBranch });
  const options = { now: Date.now(), questionDays: KIT.ledgerAutoClose.questionDays };
  const records = texts.map(({ name, path, text }) => {
    const items = parseNextItems(parseAuthoredSections(text).get("Next"));
    const day = name.slice(0, 10);
    const record = { day, lastAt: lastActive(day, parsePrevious(text).files.map((file) => file.at)) };
    return { name, path, text, ...splitItems(items, record, facts, options) };
  });
  facts.save();
  return records;
}

/**
 * Every open `## Next` item across the ledger, newest record first — the items the brief never
 * shows again. One line per item: `<date> <id8>  <n>. <text>`, `n` being the item's number for
 * `--done`. A done item is skipped; `(unverified)` ones keep their prefix. The filter is a
 * case-insensitive substring of the item text, so a path or a skill name finds its items.
 * The items an auto-close rule closed follow in their own section, each with its reason.
 * @param {string} filter
 */
export function printOwed(filter) {
  const needle = filter.toLowerCase();
  const matches = (item) => !needle || item.text.toLowerCase().includes(needle);
  const closedLines = [];
  for (const { name, open, closed } of ledgerItems({ network: true })) {
    const head = `${name.slice(0, 10)} ${name.slice(11, 19)}`;
    for (const item of open.filter(matches)) console.log(`${head}  ${item.n}. ${clip(item.text, OWED_LINE)}`);
    for (const { item, reason } of closed.filter(({ item }) => matches(item)))
      closedLines.push(`${head}  ${item.n}. ${clip(item.text, OWED_LINE - 40)} — ${reason}`);
  }
  if (!closedLines.length) return;
  const header = "Auto-closed (hidden from the brief; `session-ledger --sweep` marks them done):";
  console.log(["", header, "", ...closedLines].join("\n"));
}

/**
 * Write the done marks for every auto-closed item: `(done <today> <signer> auto: <reason>)`, the
 * `--done` mark plus why. Nothing is deleted; a record is rewritten once, atomically, whatever the
 * number of items. Signed by `--as`, else this session's id, else `sweep` (a run from a terminal).
 * @param {string[]} args
 */
export function runSweep(args) {
  const dryRun = args.includes("--dry-run");
  const as = args.includes("--as") ? args[args.indexOf("--as") + 1] : undefined;
  const signer = (as ?? process.env.CLAUDE_CODE_SESSION_ID ?? "sweep").slice(0, 8);
  const today = new Date().toISOString().slice(0, 10);
  let items = 0;
  let records = 0;
  for (const { path, text, closed } of ledgerItems({ network: true })) {
    if (!closed.length) continue;
    let next = text;
    for (const { item, reason } of closed) {
      next = markDone(next, item.n, `${today} ${signer} auto: ${reason}`);
      console.log(`${recordRel(path)}\titem ${item.n}: ${reason}`);
    }
    if (!dryRun) writeFileAtomic(path, next);
    items += closed.length;
    records += 1;
  }
  const verb = dryRun ? "would mark" : "marked";
  console.log(`session-ledger --sweep${dryRun ? " --dry-run" : ""}: ${verb} ${items} auto-closed item(s) done in ${records} record(s)`);
}

/**
 * Prefix item `n` of another session's record with `(done <today> <own id8>)`. The only edit one
 * session makes to another's record, so it is scripted: one format, one line changed, atomically.
 * Exit 1 on an unknown record, an out-of-range `n`, an item already done, or no id to sign with.
 * @param {string} prefix The record's session id prefix. @param {string} n @param {string | undefined} own
 */
export function markRecordDone(prefix, n, own) {
  const item = Number(n);
  const found = recordsFor(prefix)[0];
  const fail = (message) => {
    console.error(`session-ledger --done: ${message}`);
    process.exitCode = 1;
  };
  if (!found) return fail(`no record for ${prefix}`);
  if (!Number.isInteger(item) || item < 1) return fail(`item number must be a positive integer, not ${n}`);
  if (!own) return fail("no session id to sign with — set CLAUDE_CODE_SESSION_ID or pass --as <id8>");
  const { path } = found;
  const text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
  try {
    writeFileAtomic(path, markDone(text, item, `${new Date().toISOString().slice(0, 10)} ${own.slice(0, 8)}`));
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
  console.log(`${recordRel(path)}\titem ${item} marked done`);
}

/**
 * Move one record into the archive: `git mv` for a tracked one, so the commit sees a rename; a plain
 * rename for one never committed. Returns the failure line, or null.
 * @param {string} path @param {string} target
 */
function moveRecord(path, target) {
  mkdirSync(dirname(target), { recursive: true });
  const tracked = spawnSync("git", ["ls-files", "--error-unmatch", "--", path], { cwd: ROOT, encoding: "utf8" });
  if (tracked.status !== 0) {
    renameSync(path, target);
    return null;
  }
  const mv = spawnSync("git", ["mv", "--", path, target], { cwd: ROOT, encoding: "utf8" });
  return mv.status === 0 ? null : `git mv ${basename(path)} failed: ${mv.stderr.trim()}`;
}

/** Live records older than `cutoff` (a `YYYY-MM-DD`) whose `## Next` owes nothing: what `--archive` moves. */
function archivableRecords(cutoff) {
  return listRecords(LEDGER_DIR).filter(
    ({ name, path }) => name.slice(0, 10) < cutoff && !isNextOpen(readFileSync(path, "utf8").replace(/\r\n/g, "\n")),
  );
}

/** `--archive [--days <n>] [--dry-run]`: validate the window, then move. */
export function runArchive(args) {
  const days = args.includes("--days") ? Number(args[args.indexOf("--days") + 1]) : ARCHIVE_DAYS;
  if (!Number.isInteger(days) || days < 1) {
    console.error("session-ledger --archive: --days takes a positive whole number");
    process.exitCode = 1;
    return;
  }
  archiveRecords(days, args.includes("--dry-run"));
}

/**
 * Move the settled records older than `days` to `archive/` (`moveRecord`), then rebuild the index.
 * User-run, never part of a Stop, so a Stop after the last commit still leaves the tree clean. A
 * busy project adds dozens of records a month, and every reader of the live folder lists them all.
 * @param {number} days @param {boolean} dryRun
 */
function archiveRecords(days, dryRun) {
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const records = archivableRecords(cutoff);
  const what = `${records.length} record(s) older than ${days} days with nothing owed`;
  if (dryRun) {
    for (const { name } of records) console.log(`${LEDGER_REL}/${name}`);
    console.log(`session-ledger --archive --dry-run: ${what} would move to ${LEDGER_REL}/${ARCHIVE_DIR}/`);
    return;
  }
  for (const { name, path } of records) {
    const failure = moveRecord(path, join(LEDGER_DIR, ARCHIVE_DIR, name));
    if (failure) {
      console.error(`session-ledger --archive: ${failure}`);
      process.exitCode = 1;
      return;
    }
  }
  console.log(`session-ledger --archive: ${what} moved to ${LEDGER_REL}/${ARCHIVE_DIR}/`);
  if (records.length) renderIndex();
}
