/**
 * SessionStart hook (id `ledger-brief`): put the ledger in front of the session instead of asking it
 * to go looking. Its stdout becomes context in the session.
 *
 * Asking sessions to read the ledger's `INDEX.md` does not work: they skip it — a voluntary
 * read at the moment the agent is most eager to start working loses every time.
 * This emits a short digest into the session's context, so the cost of knowing is zero and the
 * ledger is only opened when a row looks relevant.
 *
 * Deliberately small: the newest few sessions, whatever they left owed, and the files more than
 * one recent session has touched. Everything else stays one click away in the index.
 *
 * A worktree session's own unmerged records live in the worktree's ledger, so the checkout comes
 * from the payload's `cwd` (`rootFor`), as for the Stop hook. Quiet unless `kit.json` sets
 * `"ledger": true` and does not list `ledger-brief` in `hooks.off`. Every scan reads the live
 * folder only: `session-ledger --archive` moves nothing that still owes work, so `archive/` has
 * nothing for the brief.
 *
 * Owed items the auto-close rules close (`ledger-autoclose.mjs`: an expired question, a past
 * `(until …)`, a landed branch or merged PR) are hidden and only counted, from git alone: the
 * brief never calls `gh`.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { gitDirtyFiles, isDirectRun, parseWorktrees, readHookInput } from "../lib/hook-utils.mjs";
import { ledgerDir, ledgerHookOn, readKit, rootFor } from "../lib/kit-config.mjs";
import { branchSessions, gitCloseFacts, lastActive, splitItems } from "./ledger-autoclose.mjs";
import { UNCOMMITTED_RECORD_DAYS, latestEdits, openPaths } from "./ledger-claims.mjs";
import { filePaths, frontMatterString, listRecords, parseFileLines, parseNextItems } from "./ledger-record.mjs";
import { clip } from "./ledger-text.mjs";
import { noteHost, readCommitFacts, worktreeHost } from "./ledger-utils.mjs";
import { mergedCleanWorktrees } from "./worktree-flow.mjs";

/** This plugin's hook id, as `kit.json` `hooks.off` names it. */
export const HOOK_ID = "ledger-brief";

// The checkout and its ledger, set by `main` from the payload before anything reads them.
let ROOT = "";
let KIT = readKit(".");
let LEDGER_DIR = "";
const RECENT = 5;
// Rank across a wider window than is shown, so a run of housekeeping sessions cannot push a
// session that left work owed off the brief entirely.
const CANDIDATES = 12;
// The two newest are always shown whatever they scored: "what just happened" is why the brief is
// read, and a quiet session immediately before yours is still the one most likely to collide.
const ALWAYS_NEWEST = 2;
const SHARED_FROM = 6;
const NEXT_ITEMS_PER_RECORD = 3;
// The brief is injected into every session, so it has to stay scannable. Past roughly twenty
// lines it becomes the thing people skip, which is what it was built to stop.
const MAX_OWED_LINES = 6;
const MAX_LINE = 118;
const MAX_SHARED = 6;
// Sessions in other worktrees, not merged here yet: always counted for shared files, a few shown.
const MAX_OTHER_WORKTREES = 3;
// Close-out Working together items, newest first: enough to see a point come up again, not a log.
const MAX_TOGETHER_LINES = 4;

/** @param {string} path */
function readRecord(path) {
  const text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
  const field = (name) => text.match(new RegExp(`^${name}: (.+)$`, "m"))?.[1];
  const section = (name) => {
    const at = text.search(new RegExp(`^## ${name}\\s*$`, "m"));
    if (at === -1) return "";
    const body = text.slice(at).split("\n").slice(1).join("\n").split(/^## /m)[0].trim();
    return /^_.*_$/s.test(body) ? "" : body;
  };
  const files = text.split(/^## Files(?: \(\d+\))?\s*$/m)[1]?.split(/^## /m)[0] ?? "";
  const title = frontMatterString(field("title"));
  // Records predating `title` still carry their first prompt; use it rather than showing a bare id.
  // Those prompts open with the other machine's absolute path often enough that the label would be
  // all path and no task, so strip that here — the renderer no longer quotes prompts at all.
  const prompt = frontMatterString(field("prompt")).replace(/^\s*Repository:\s*\S+\.?\s*/i, "").trim();
  return {
    id: field("id") ?? "",
    date: field("date") ?? "",
    // The branch the session ran on (`branch:`); `branch` is the worktree's, for other-worktree rows.
    sessionBranch: field("branch") ?? null,
    title,
    prompt,
    flags: (field("flags") ?? "[]")
      .replace(/^\[|\]$/g, "")
      .split(", ")
      .filter(Boolean),
    next: section("Next") || section("Open threads"),
    decisions: section("Decisions"),
    together: section("Working together"),
    commits: /^commits: \[.+\]$/m.test(text),
    paths: filePaths(files),
    editedAt: new Map(parseFileLines(files).flatMap(({ path, at }) => (at ? [[path, at]] : []))),
  };
}

/**
 * The other worktrees of this repository, from `git worktree list --porcelain`. A session in a
 * fresh worktree sees only records merged into its base; the collision it most needs to hear about
 * is a neighbour's unmerged work, which lives in that neighbour's worktree.
 * @param {string} porcelain @param {string} self This checkout's root.
 * @returns {{ path: string, branch: string }[]}
 */
export function worktreeRoots(porcelain, self) {
  return parseWorktrees(porcelain)
    .filter((tree) => !tree.bare && resolve(tree.path) !== resolve(self))
    .map(({ path, branch }) => ({ path, branch: branch ?? "detached" }));
}

/**
 * One line naming worktrees that hold nothing unlanded, so they get removed rather than pile up:
 * left alone, they pile up unnoticed. Silent when there are none.
 * @param {number} count
 */
export function removableLine(count) {
  if (count === 0) return "";
  const what = count === 1 ? "1 other worktree is" : `${count} other worktrees are`;
  return `${what} merged and clean — safe to remove: worktree-flow status (✓ rows).`;
}

/**
 * Record files in another worktree's ledger that this checkout does not have: work not merged
 * here yet. Newest first; a record already here is the same session and is not counted twice.
 * Records before `sinceDay` are left out, or an abandoned worktree would feed old sessions forever.
 * @param {string[]} names @param {Set<string>} own @param {string} [sinceDay] `YYYY-MM-DD`
 */
export function unmergedRecordNames(names, own, sinceDay = "") {
  return names
    .filter((name) => /^\d{4}-\d{2}-\d{2}-[0-9a-f]{8}\.md$/.test(name) && !own.has(name))
    .filter((name) => name.slice(0, 10) >= sinceDay)
    .sort()
    .reverse();
}

/**
 * Records no longer store what a commit changes, so the brief computes it: `uncommitted` from a
 * settled record's open paths, commits from `Session-Id` trailers. An older record keeps the
 * flags and commits it stored.
 * @template {{ id: string, flags: string[], commits: boolean, editedAt: Map<string, string> }} R
 * @param {R} r
 * @param {{ lastCommitSec: (path: string) => number | null, dirty: Set<string>, commitsBySession: Map<string, string[]>, latestEdit?: (path: string) => number | null }} facts
 *   `latestEdit`: the newest edit per path over the records read together (`latestEdits`).
 * @returns {R}
 */
export function withComputedFacts(r, { lastCommitSec, dirty, commitsBySession, latestEdit }) {
  const commits = r.commits || (commitsBySession.get(r.id)?.length ?? 0) > 0;
  if (!r.editedAt.size) return { ...r, commits };
  const files = [...r.editedAt].map(([path, at]) => ({ path, at }));
  const open = openPaths(files, lastCommitSec, dirty, latestEdit).length > 0;
  return { ...r, commits, flags: open ? [...r.flags, "uncommitted"] : r.flags };
}

/**
 * A section that opens with "None." carries no signal, whatever follows it — the model likes to
 * answer "None." and then add a caveat, and the caveat is not work anyone owes.
 * @param {string} body
 */
function isEmptySection(body) {
  return !body || /^none\b/i.test(body.trim());
}

/**
 * What a record still owes: its `## Next` items minus those a later session marked `(done …)`.
 * A record whose every item is done owes nothing, however long its section.
 * @param {string} body
 */
export function openNextItems(body) {
  return parseNextItems(body).filter((item) => !item.done);
}

/**
 * The auto-close rules (`ledger-autoclose.mjs`) for this brief: git only, never `gh`, so a session
 * start never waits on the network; a PR answer `--owed` cached still counts. Set by `main`.
 * @type {((r: { name: string, next: string, editedAt: Map<string, string> }) => ReturnType<typeof splitItems>) | null}
 */
let splitOwed = null;

/** A record's open items after the auto-close rules, and how many those rules closed. */
function owedOf(r) {
  if (!splitOwed) return { open: openNextItems(r.next), closed: [] };
  return splitOwed(r);
}

/**
 * What a record is worth to the session about to start. Unfinished work ranks above reasoning,
 * which ranks above having merely touched the repo — a session that produced no code but decided
 * something is worth more here than one that edited ten files and concluded nothing.
 * @param {ReturnType<typeof readRecord>} r
 */
function signal(r) {
  return (
    (owedOf(r).open.length ? 3 : 0) +
    (isEmptySection(r.decisions) ? 0 : 2) +
    (r.paths.length || r.commits ? 1 : 0)
  );
}

/**
 * Items a session wrote without checking them. The marker is a prefix because `MAX_LINE` clips
 * the end of a line; a suffix would be cut exactly where it matters. An item since marked done
 * is no longer a claim anyone relies on.
 * @param {string} body
 */
export function countUnverified(body) {
  return openNextItems(body).filter((item) => /^\(unverified\)/i.test(item.text)).length;
}

/**
 * One line for the owed work the brief does not show: the open items of every record outside the
 * ones listed above it, with the command that lists them. Empty at zero, so the brief grows by a
 * line only when there is something behind it.
 * @param {number} items @param {number} records
 */
export function owedCountLine(items, records) {
  if (items === 0) return "";
  const what = items === 1 ? "1 open Next item" : `${items} open Next items`;
  const where = records === 1 ? "1 older record" : `${records} older records`;
  return `${what} in ${where} — session-ledger --owed`;
}

/**
 * One line for the items the auto-close rules hid, across the whole live folder, so they get swept
 * rather than counted forever. Empty at zero.
 * @param {number} items
 */
export function autoClosedLine(items) {
  if (items === 0) return "";
  const what = items === 1 ? "1 Next item" : `${items} Next items`;
  return `${what} auto-closed (expired, past its until date, or its branch or PR landed) — session-ledger --owed lists them, --sweep marks them done`;
}

/** A record's title, else its prompt, else its session id prefix; clipped to `width`. */
function labelOf(r, width) {
  const label = r.title || r.prompt || r.name.slice(11, 19);
  return label.length > width ? `${label.slice(0, width - 1)}…` : label;
}

/** The newest `CANDIDATES` live records, with the facts a commit changes computed from git. */
function readCandidates(names) {
  const commitFacts = readCommitFacts(ROOT);
  const records = names.slice(0, CANDIDATES).map((n) => ({ name: n, record: readRecord(join(LEDGER_DIR, n)) }));
  const latest = latestEdits(records.map(({ record }) => record.editedAt));
  const facts = {
    lastCommitSec: (path) => commitFacts.lastCommit.get(path) ?? commitFacts.sinceSec,
    dirty: gitDirtyFiles(ROOT),
    commitsBySession: commitFacts.commitsBySession,
    latestEdit: (path) => latest.get(path) ?? null,
  };
  return records.map(({ name, record }) => ({ name, ...withComputedFacts(record, facts) }));
}

/**
 * Recent records in the other worktrees' ledgers that this checkout lacks; `own` grows as they are
 * read, so a record in two worktrees counts once.
 * @param {Set<string>} own
 * @returns {(ReturnType<typeof readRecord> & { name: string, branch: string })[]}
 */
function otherWorktreeRecords(own) {
  const sinceDay = new Date(Date.now() - UNCOMMITTED_RECORD_DAYS * 86_400_000).toISOString().slice(0, 10);
  const others = [];
  const listed = spawnSync("git", ["worktree", "list", "--porcelain"], { cwd: ROOT, encoding: "utf8" });
  for (const { path, branch } of worktreeRoots(listed.status === 0 ? listed.stdout : "", ROOT)) {
    // Another worktree on another branch may keep its ledger elsewhere; its own kit.json says.
    const dir = ledgerDir(path, readKit(path));
    if (!existsSync(dir)) continue;
    for (const name of unmergedRecordNames(readdirSync(dir), own, sinceDay).slice(0, CANDIDATES)) {
      own.add(name);
      others.push({ name, branch, ...readRecord(join(dir, name)) });
    }
  }
  return others;
}

/** The newest few always, the rest by signal; shown newest first so the list still reads as a timeline. */
function pickShown(candidates) {
  const newest = candidates.slice(0, ALWAYS_NEWEST);
  const ranked = candidates
    .slice(ALWAYS_NEWEST)
    .sort((a, b) => signal(b) - signal(a) || b.name.localeCompare(a.name))
    .slice(0, Math.max(0, RECENT - newest.length));
  return [...newest, ...ranked].sort((a, b) => b.name.localeCompare(a.name));
}

function recentLines(shown) {
  const lines = [`Recent sessions in this repo (from ${KIT.paths.ledger}/, by what they left behind):`, ""];
  for (const r of shown) {
    const flags = r.flags.length ? ` [${r.flags.join(" ")}]` : "";
    lines.push(`- ${r.date} ${labelOf(r, 80)}${flags}`);
  }
  return lines;
}

function otherWorktreeLines(others) {
  if (!others.length) return [];
  const lines = ["", "In other worktrees, not merged here:"];
  for (const r of others.slice(0, MAX_OTHER_WORKTREES)) lines.push(`- ${r.date} ${labelOf(r, 70)} @${r.branch}`);
  return lines;
}

function removableLines() {
  const removable = removableLine(mergedCleanWorktrees(ROOT).length);
  return removable ? ["", removable] : [];
}

function owedLines(shown) {
  const owed = shown.map((r) => ({ id8: r.name.slice(11, 19), open: owedOf(r).open })).filter(({ open }) => open.length);
  if (!owed.length) return [];
  const items = [];
  for (const { id8, open } of owed) {
    // A `Next` item can run to a paragraph; the brief shows the instruction, the record holds the
    // reasoning. One bullet per item, led by its record's id and its own number, so
    // `--done <id8> <n>` names it and the items of several records don't read as one list whose
    // numbering restarts; clip rather than let one entry dominate the whole digest.
    for (const item of open.slice(0, NEXT_ITEMS_PER_RECORD)) items.push(`  - ${id8} #${item.n} ${clip(item.text, MAX_LINE)}`);
  }
  const lines = ["", "Left owed by those sessions (record #item; `session-ledger --done <id8> <n>` marks one done):", ...items.slice(0, MAX_OWED_LINES)];
  if (items.length > MAX_OWED_LINES) lines.push(`  … more in the records below`);
  return lines;
}

/**
 * The rest of the ledger owes work too, often far more than the shown records, and the brief would
 * never show it again. One line says how much and where to list it; nothing when there is none.
 */
function olderOwedLines(shown, live) {
  const shownNames = new Set(shown.map((r) => r.name));
  let olderItems = 0;
  let olderRecords = 0;
  let autoClosed = 0;
  // Live folder only: `--archive` never moves a record with an open item, so the archive owes
  // nothing by construction and reading it would grow this scan by the size the archive bounds.
  for (const r of live) {
    const { name } = r;
    const { open, closed } = owedOf(r);
    autoClosed += closed.length;
    if (shownNames.has(name) || open.length === 0) continue;
    olderItems += open.length;
    olderRecords += 1;
  }
  const lines = [owedCountLine(olderItems, olderRecords), autoClosedLine(autoClosed)].filter(Boolean);
  return lines.length ? ["", ...lines] : [];
}

/**
 * One line, not a list: the brief tells every session to trust these records, so it must say
 * when some of their claims were never checked — without growing past what gets read.
 */
function unverifiedLines(shown) {
  const openUnverified = (r) => owedOf(r).open.filter((item) => /^\(unverified\)/i.test(item.text)).length;
  const unverified = shown.reduce((n, r) => n + countUnverified(r.decisions) + openUnverified(r), 0);
  return unverified > 0 ? ["", `${unverified} item(s) marked (unverified) — confirm before relying on them.`] : [];
}

/**
 * The newest close-out Working together items (`## Working together`) across the recent records,
 * newest record first, so a point raised again is seen as a repeat: `/close-out` then proposes the
 * line for its one home file. Silent when no recent record has any.
 * @param {{ name: string, together: string }[]} records Newest first.
 * @param {number} [max]
 */
export function togetherLines(records, max = MAX_TOGETHER_LINES) {
  const items = [];
  for (const r of records) {
    for (const item of parseNextItems(r.together)) items.push(`  - ${r.name.slice(11, 19)} ${clip(item.text, MAX_LINE)}`);
  }
  if (!items.length) return [];
  return [
    "",
    "Working together, from recent close-outs (a point raised again is a repeat — /close-out proposes its rule line):",
    ...items.slice(0, max),
  ];
}

function sharedLines(records, withOthers) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const r of records) for (const p of new Set(r.paths)) counts.set(p, (counts.get(p) ?? 0) + 1);
  const shared = [...counts.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]);
  if (!shared.length) return [];
  const scope = withOthers
    ? `the last ${SHARED_FROM} sessions and other worktrees`
    : `the last ${SHARED_FROM} sessions`;
  const lines = ["", `Touched by more than one of ${scope} — check before editing:`];
  for (const [path, n] of shared.slice(0, MAX_SHARED)) lines.push(`  ${path} (${n})`);
  return lines;
}

/**
 * The record rules every session needs, not only one that runs `/handoff` (whose text has the
 * full form): a session that commits without it would otherwise leave placeholders to the
 * summarizer. Printed whenever the ledger is on, an empty ledger included.
 */
export const RECORD_RULES = [
  "This session's ledger record (`session-ledger --record` prints its path): before each commit, or",
  "with /handoff when stopping mid-task, add `title:` and write ## Intent, ## Decisions (rejected",
  "approaches too) and ## Next (each item opens with its entry point). An item you did not check",
  "starts with `(unverified)`. Front matter and ## Files are computed: never edit them.",
];

/**
 * The record rules for a session sharing another session's worktree (`worktreeHost`, #47): the Stop
 * hook writes it no record, so its record's text goes to its parent in its final report.
 * @param {string} host The id of the session that owns the worktree.
 */
export function hostedRules(host) {
  return [
    `This session shares the worktree of session ${host.slice(0, 8)}, which owns its \`.claude/\`: the Stop hook`,
    "writes no ledger record for it. End your final report with a `for the parent:` item holding the record's",
    "text — title, ## Intent, ## Decisions (rejected approaches too), ## Next (each item opens with its entry",
    "point); the parent writes the record from it (/close-siblings after its merges, /close-out in its Main-session steps).",
  ];
}

/**
 * The rules this session gets: the hosted ones when it shares another session's worktree. A host
 * found is noted (`noteHost`) from the start, so the host's commits do not count this session's
 * edits as a rival claim.
 */
function recordRules(payload) {
  if (typeof payload.transcript_path !== "string" || typeof payload.session_id !== "string") return RECORD_RULES;
  const now = Date.now();
  const host = worktreeHost({
    transcriptPath: payload.transcript_path,
    sessionId: payload.session_id,
    root: ROOT,
    startedAt: now,
    endedAt: now,
  });
  if (!host) return RECORD_RULES;
  noteHost(ROOT, payload.session_id, host);
  return hostedRules(host);
}

/** @param {{ cwd?: unknown, transcript_path?: unknown, session_id?: unknown }} payload */
async function main(payload) {
  ROOT = rootFor(payload.cwd);
  KIT = readKit(ROOT);
  if (!ledgerHookOn(HOOK_ID, KIT)) return;
  LEDGER_DIR = ledgerDir(ROOT, KIT);
  const rules = recordRules(payload);
  const names = listRecords(LEDGER_DIR, { archive: false }).map((r) => r.name);
  if (names.length === 0) {
    console.log(rules.join("\n"));
    return;
  }

  const live = names.map((name) => ({ name, ...readRecord(join(LEDGER_DIR, name)) }));
  const sessionsByBranch = branchSessions(live.map((r) => ({ branch: r.sessionBranch, id: r.id })));
  const facts = gitCloseFacts(ROOT, KIT.baseBranch, { network: false, sessionsByBranch });
  const options = { now: Date.now(), questionDays: KIT.ledgerAutoClose.questionDays };
  const memo = new Map();
  splitOwed = (r) => {
    if (!memo.has(r.name)) {
      const day = r.name.slice(0, 10);
      memo.set(r.name, splitItems(openNextItems(r.next), { day, lastAt: lastActive(day, r.editedAt.values()) }, facts, options));
    }
    return memo.get(r.name);
  };
  const candidates = readCandidates(names);
  const others = otherWorktreeRecords(new Set(names));
  const shown = pickShown(candidates);
  const lines = [
    ...recentLines(shown),
    ...otherWorktreeLines(others),
    ...removableLines(),
    ...owedLines(shown),
    ...olderOwedLines(shown, live),
    ...unverifiedLines(shown),
    ...togetherLines(candidates),
    ...sharedLines([...candidates.slice(0, SHARED_FROM), ...others], others.length > 0),
    "",
    `Open the record under ${KIT.paths.ledger}/ before reopening any topic above.`,
    "",
    ...rules,
  ];
  console.log(lines.join("\n"));
}

// Only as the hook, so a test can import `countUnverified` without printing a brief.
if (isDirectRun(import.meta.url)) {
  try {
    // A terminal run has no payload to wait for.
    await main(process.stdin.isTTY ? {} : await readHookInput());
  } catch {
    // A session must start whether or not its ledger can be read.
  }
}
