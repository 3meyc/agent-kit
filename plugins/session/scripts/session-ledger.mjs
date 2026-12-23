import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { appendHookLog, isDirectRun, readHookInput } from "../lib/hook-utils.mjs";
import { kitBrokenStop, ledgerHookOn, rootFor } from "../lib/kit-config.mjs";
import { indexIsGenerated, renderIndex, runIndex } from "./ledger-index.mjs";
import { init, KIT, LEDGER_DIR, recordRel, recordsFor, ROOT } from "./ledger-state.mjs";
import { isTrivial, listTranscripts, parseTranscript, rootOf } from "./ledger-transcript.mjs";
import { hostOf, ownHost, recordOnDemand, refreshRecords, spawnSummarizer, writeRecord } from "./ledger-write.mjs";

/**
 * Session ledger — one Markdown record per Claude Code session in the ledger folder (`kit.json`
 * `paths.ledger`, default `.claude/ledger/`), plus a regenerated `INDEX.md`. Runs as the plugin's
 * Stop hook (id `ledger-stop`) and as a command (`session-ledger` on the Bash PATH, from `bin/`):
 *
 *   session-ledger                 # hook mode: payload on stdin
 *   session-ledger --backfill      # every transcript of this project
 *   session-ledger --transcript <path>
 *   session-ledger --files <session-id-prefix>...   # dirty files this session edited
 *   session-ledger --record [<session-id-prefix>]     # path of this session's record
 *   session-ledger --refresh [<session-id-prefix>...]   # rewrite the record now; print id + path
 *   session-ledger --conflicts <session-id-prefix>... [--allow-shared <path>]... -- <path>...
 *   session-ledger --owed [<word>]       # open `## Next` items of every record, newest first,
 *                                        # then the auto-closed ones with their reason
 *   session-ledger --done <id8> <n> [--as <id8>] [--in-child]   # mark item n of that record done;
 *                                  # a sub-session (session-role.mjs) refuses another session's record
 *   session-ledger --sweep [--dry-run] [--as <id8>]   # mark every auto-closed item done, with its reason
 *   session-ledger --archive [--days <n>] [--dry-run]   # git mv settled records older than n days (60) to archive/
 *   session-ledger --index         # write INDEX.md again from the records (a merge that conflicts on it)
 *   session-ledger --index --check # write nothing; exit 0 when INDEX.md is what the generator writes now, or last wrote, untouched
 *   session-ledger --help          # usage
 *
 * `--conflicts` prints the paths another session also claims and exits 2 if any.
 *
 * With `ledger` not `true` in `kit.json`, the hook exits quietly and nothing writes a record:
 * `--refresh` prints the session ids with no record path, `--backfill` and `--transcript` refuse.
 * `--files` and `--conflicts` still work, from the transcripts, for `git-commit-session`.
 *
 * Why it exists: transcripts keep everything and surface nothing. The record keeps the layer
 * that otherwise dies with the session — the decisions the user answered, the files touched,
 * the closing note with its "loose end" and "temporarily" admissions — small enough that the
 * next session can read the index in one go. No model is involved; this is a JSONL walk.
 *
 * "Files touched" covers the Edit/Write tools and shell commands alike. A Bash or PowerShell
 * call is read for the paths it names (redirects, `sed -i`, `prettier --write`, `pnpm add`,
 * `writeFileSync("…")`) and for what it removes (`rm`, `git rm -r dir`, `mv` sources), which
 * covers deleted files; a script, a glob, or a write to a path it cannot resolve (`sed -i … "$f"`
 * in a loop) is attributed only dirty files whose mtime falls inside that call's run window
 * (`createShellEditTracker` in `ledger-utils.mjs`), so a neighbour session's edits in the shared
 * working tree are not claimed. The record marks the two shell-derived kinds as `(shell)` and
 * `(shell, by mtime)`.
 */

export { comparableIndex } from "./ledger-index.mjs";

// Loaded only by the flag that needs them: the Stop hook runs after every turn and uses none of them.
const items = () => import("./ledger-items.mjs");
const files = () => import("./ledger-files.mjs");
const conflicts = () => import("./ledger-conflicts.mjs");
const role = () => import("./session-role.mjs");

/** This plugin's hook id for the Stop hook, as `kit.json` `hooks.off` names it. */
const HOOK_ID = "ledger-stop";

/**
 * One tab-separated line per hook run, in the git common dir: time, this script, the process cwd,
 * `CLAUDE_PROJECT_DIR`, the payload's cwd, and the checkout the run worked on. Kept because the app
 * may start a worktree session's hook from the main checkout, and nothing else says so.
 */
const HOOK_LOG_NAME = "session-ledger-hook.log";

/** @param {{ cwd?: unknown }} payload */
function logHookRun(payload) {
  const fields = [
    new Date().toISOString(),
    fileURLToPath(import.meta.url),
    process.cwd(),
    process.env.CLAUDE_PROJECT_DIR ?? "-",
    typeof payload.cwd === "string" ? payload.cwd : "-",
    `root:${ROOT}`,
  ];
  appendHookLog(HOOK_LOG_NAME, fields.join("\t"), ROOT);
}

/** The hook log's line for a session that gets no record because it shares another's worktree. */
function logHosted(record, host) {
  appendHookLog(HOOK_LOG_NAME, [new Date().toISOString(), `no record for ${record.id}: shares the worktree of ${host}`, `root:${ROOT}`].join("\t"), ROOT);
}

/** The words after `flag` that are not themselves flags: a command's session id prefixes. */
function flagOperands(args, flag) {
  return args.slice(args.indexOf(flag) + 1).filter((a) => !a.startsWith("--"));
}

/** The given prefixes, else the calling session's own id when it is set. */
function prefixesOrOwn(prefixes) {
  return prefixes.length > 0 ? prefixes : [process.env.CLAUDE_CODE_SESSION_ID].filter(Boolean);
}

/**
 * `--record` prints the path of a session's own record, so a session can write its summary
 * without reconstructing `<date>-<id8>.md` by hand. Before the first Stop there is none yet, so it
 * writes it from the live transcript (#87): `/handoff` and a first-turn commit then fill a record
 * rather than commit the template.
 */
function runRecord(args) {
  const prefix = flagOperands(args, "--record")[0] ?? process.env.CLAUDE_CODE_SESSION_ID;
  if (!prefix) {
    console.error("session-ledger --record: no session id — CLAUDE_CODE_SESSION_ID is unset, pass a prefix");
    return;
  }
  const match = recordsFor(prefix.slice(0, 8))[0];
  const host = match ? null : ownHost(prefix);
  const written = match || host ? null : recordOnDemand(prefix);
  if (match) console.log(recordRel(match.path));
  else if (written) console.log(written);
  else if (host) {
    console.error(
      `session-ledger --record: this session shares the worktree of ${host.slice(0, 8)} and gets no record here; end its final report with a "for the parent:" item holding the record's title, Intent, Decisions and Next, which the parent writes into its ledger`,
    );
  } else {
    console.error(
      `session-ledger --record: no record yet for ${prefix.slice(0, 8)}: the session has edited and decided nothing worth one, or the project keeps no ledger`,
    );
  }
}

async function runFiles(args) {
  // Skill `!` preambles cannot expand `$CLAUDE_CODE_SESSION_ID` (the permission check rejects
  // shell expansion), so a bare `--files` falls back to the calling session's own id.
  const prefixes = prefixesOrOwn(flagOperands(args, "--files"));
  if (prefixes.length === 0) {
    console.error("session-ledger --files: no session id — CLAUDE_CODE_SESSION_ID is unset, pass a prefix");
    return;
  }
  (await files()).printSessionFiles(prefixes);
}

function runRefresh(args) {
  const own = prefixesOrOwn(flagOperands(args, "--refresh"));
  if (own.length === 0) {
    console.error("session-ledger --refresh: pass a session id prefix (or set CLAUDE_CODE_SESSION_ID)");
    process.exitCode = 1;
    return;
  }
  // The commit that follows takes the record but leaves the index out; an index the generator wrote
  // and no one touched since follows the refreshed record, so landing is not refused for it (R1).
  // An index edited since the last Stop is not written over here (the next Stop hook rewrites it:
  // INDEX.md is generated), and a hosted side session, which writes no record, leaves the shared
  // index alone as its Stop hook does. Checked again just before the write, so an edit made while
  // the records were refreshed is kept too (T3).
  const generated = existsSync(LEDGER_DIR) && indexIsGenerated() !== null;
  const written = refreshRecords(own);
  if (generated && written > 0 && indexIsGenerated() !== null) renderIndex();
}

async function runOwed(args) {
  const next = args[args.indexOf("--owed") + 1];
  (await items()).printOwed(next && !next.startsWith("--") ? next : "");
}

async function runDone(args) {
  const [prefix, n] = flagOperands(args, "--done");
  if (!prefix || n === undefined) {
    console.error("session-ledger --done: pass <session-id-prefix> <item number> [--as <id8>]");
    process.exitCode = 1;
    return;
  }
  const as = args.includes("--as") ? args[args.indexOf("--as") + 1] : undefined;
  const own = as ?? process.env.CLAUDE_CODE_SESSION_ID;
  // A sub-session marks only its own record: the parent marks the others at /close-siblings, from
  // the child's `## Next`, so two branches never edit one record (a merge conflict every time).
  const ownRecord = own && (own.startsWith(prefix) || prefix.startsWith(own.slice(0, 8)));
  if (!ownRecord && !args.includes("--in-child") && (await role()).isChildSession(ROOT)) {
    console.error(
      `session-ledger --done: this is a sub-session, so it leaves ${prefix} ${n} to its parent: add ` +
        `"mark done: ${prefix} ${n} — <what finished it>" to this session's own record's ## Next, which the parent ` +
        "carries out at /close-siblings. A sub-session closing its own sub-sessions' records passes --in-child.",
    );
    process.exitCode = 1;
    return;
  }
  (await items()).markRecordDone(prefix, n, own);
}

async function runConflicts(args) {
  const separator = args.indexOf("--");
  const paths = separator === -1 ? [] : args.slice(separator + 1);
  const options = separator === -1 ? args : args.slice(0, separator);
  const allowed = new Set(options.filter((_, i) => options[i - 1] === "--allow-shared"));
  const prefixes = options
    .slice(options.indexOf("--conflicts") + 1)
    .filter((a, i, all) => !a.startsWith("--") && all[i - 1] !== "--allow-shared");
  const own = prefixesOrOwn(prefixes);
  if (own.length === 0 || paths.length === 0) {
    console.error(
      "session-ledger --conflicts: pass a session id prefix (or set CLAUDE_CODE_SESSION_ID) and -- <paths>",
    );
    process.exitCode = 1;
    return;
  }
  (await conflicts()).printConflicts(own, paths, allowed);
}

const USAGE = `Session ledger: one Markdown record per Claude Code session, in kit.json paths.ledger
(default .claude/ledger/), when kit.json sets "ledger": true.

  session-ledger                 # Stop hook mode: payload on stdin
  session-ledger --backfill      # every transcript of this project
  session-ledger --transcript <path>
  session-ledger --files <session-id-prefix>...       # dirty files this session edited
  session-ledger --record [<session-id-prefix>]       # path of this session's record
  session-ledger --refresh [<session-id-prefix>...]   # rewrite the record now; print id + path
  session-ledger --conflicts <session-id-prefix>... [--allow-shared <path>]... -- <path>...
                                                      # paths another session also claims; exit 2 if any
  session-ledger --owed [<word>]                      # open \`## Next\` items, newest first, then
                                                      # the auto-closed ones with their reason
  session-ledger --done <id8> <n> [--as <id8>] [--in-child]
                                                      # mark item n of that record done; a sub-session
                                                      # marks only its own (--in-child: its sub-sessions')
  session-ledger --sweep [--dry-run] [--as <id8>]     # mark every auto-closed item done, with its reason
  session-ledger --archive [--days <n>] [--dry-run]   # git mv settled records older than n days (60) to archive/
  session-ledger --index                              # write INDEX.md again from the records (a merge that conflicts on it)
  session-ledger --index --check                      # write nothing; exit 0 when INDEX.md is what the generator writes now,
                                                      # or what it last wrote here, untouched since
  session-ledger --help                              # print this and exit 0

Auto-closed: an "Open question at Stop" item older than kit.json ledgerAutoClose.questionDays (7),
an item past its "(until YYYY-MM-DD)", one naming a PR merged since (base merge subjects, else gh
when installed), one naming a branch that landed in the base since. The brief hides them.

Session id prefixes default to CLAUDE_CODE_SESSION_ID. LEDGER_NO_SUMMARY=1 disables the detached
summarizer (ledger-summarize.mjs, which spends tokens); LEDGER_SUMMARY_MODEL picks its model.
`;

function runHelp() {
  process.stdout.write(USAGE);
}

/** The flag commands, in the order `main` tests them: the first one present runs. */
const FLAG_COMMANDS = [
  ["--help", runHelp],
  ["--record", runRecord],
  ["--files", runFiles],
  ["--refresh", runRefresh],
  ["--owed", runOwed],
  ["--done", runDone],
  ["--sweep", async (args) => (await items()).runSweep(args)],
  ["--archive", async (args) => (await items()).runArchive(args)],
  ["--index", runIndex],
  ["--conflicts", runConflicts],
];

/** The transcripts a hook run, `--backfill` or `--transcript` records; `null` when there is nothing to record here. */
async function transcriptsToRecord(backfill, explicit) {
  if (backfill || explicit) {
    init(rootFor(process.cwd()));
    if (!KIT.ledger) {
      console.error(`session-ledger: kit.json in ${ROOT} does not set "ledger": true; nothing recorded`);
      process.exitCode = 1;
      return null;
    }
    return backfill ? listTranscripts() : [explicit];
  }
  const payload = await readHookInput();
  init(rootFor(payload.cwd));
  // Quiet when the project keeps no ledger or switched this hook off.
  if (!ledgerHookOn(HOOK_ID, KIT)) return null;
  logHookRun(payload);
  if (typeof payload.transcript_path !== "string") return null;
  return [payload.transcript_path];
}

function parseForRecord(path, explicit) {
  try {
    // The live hook keeps the turns of the checkout the session runs in: a worktree's are recorded there.
    return parseTranscript(path, explicit ? rootOf(path) : ROOT);
  } catch {
    return null;
  }
}

function writeRecords(transcripts, backfill, explicit) {
  let written = 0;
  let skipped = 0;
  let hosted = 0;
  for (const path of transcripts) {
    const record = parseForRecord(path, explicit);
    if (!record || isTrivial(record)) {
      skipped += 1;
      continue;
    }
    // Only the live hook knows whose session it runs for: the environment is that session's. A
    // session sharing another's worktree may not edit its `.claude/`, so a stub written there could
    // be neither filled in nor left out of a land; the parent writes its record instead (#47).
    const host = backfill || explicit ? null : hostOf(record, path, ROOT);
    if (host) {
      logHosted(record, host);
      hosted += 1;
      continue;
    }
    const { path: writtenPath, authored } = writeRecord(record);
    // Only the live hook and an explicit single transcript may summarize: a backfill would fire one
    // inference per record, which is a surprise bill rather than a feature.
    if (!backfill && authored.size === 0) spawnSummarizer(writtenPath, path);
    written += 1;
  }
  return { written, skipped, hosted };
}

/**
 * The summarizer runs `claude -p`, which opens its own session in this project. Without this the
 * child's Stop hook would write a record and summarize it again, forever. `--conflicts` is exempt:
 * returning early there would read as "nothing shared".
 */
function isSummarizerRun(args) {
  // `--index` too: `--check` answering 0 by returning early would take a hand-edited index for the hook's (R2).
  return Boolean(process.env.LEDGER_SUMMARIZING) && !args.includes("--conflicts") && !args.includes("--refresh") && !args.includes("--index");
}

function recordTranscripts(transcripts, backfill, explicit) {
  const { written, skipped, hosted } = writeRecords(transcripts, backfill, explicit);
  // A hosted session leaves the shared `.claude/` alone, the index included.
  if (written === 0 && (hosted > 0 || !existsSync(LEDGER_DIR))) return;
  const total = renderIndex();
  if (backfill || explicit) console.log(`ledger: ${written} record(s) written, ${skipped} skipped, ${total} in index`);
}

async function main() {
  const args = process.argv.slice(2);
  if (isSummarizerRun(args)) return;
  const command = FLAG_COMMANDS.find(([flag]) => args.includes(flag));
  if (command) {
    if (command[0] !== "--help") {
      init(rootFor(process.cwd()));
      // A command run by hand or by a commit reads the ledger's path and switch; the Stop hook
      // below runs on the defaults, which core's session-start and prompt lines name (#119).
      if (KIT.error) {
        // `--files` and `--record` are preloaded by /git, /handoff and /close-out, which a non-zero
        // exit drops: they say it on stdout and exit 0; every other command stops with exit 1.
        if (command[0] === "--files" || command[0] === "--record") return void console.log(kitBrokenStop("session-ledger", KIT));
        console.error(kitBrokenStop("session-ledger", KIT));
        process.exitCode = 1;
        return;
      }
    }
    return command[1](args);
  }

  const backfill = args.includes("--backfill");
  const explicit = args.includes("--transcript") ? args[args.indexOf("--transcript") + 1] : null;
  const transcripts = await transcriptsToRecord(backfill, explicit);
  if (transcripts) recordTranscripts(transcripts, backfill, explicit);
}

// A hook must never print a stack trace into every session; stay silent on failure.
if (isDirectRun(import.meta.url)) {
  main().catch((error) => {
    if (process.argv.includes("--backfill")) throw error;
    // A commit waits on these answers: a crash that looked like "no shared paths" would let it through,
    // and a missing refresh would commit without its trailer. A silent --index would let
    // `worktree-flow regenerate` stage this branch's side of the index as rebuilt.
    if (process.argv.includes("--conflicts") || process.argv.includes("--refresh") || process.argv.includes("--index")) {
      console.error(`session-ledger: ${error?.message ?? error}`);
      process.exitCode = 1;
    }
  });
}
