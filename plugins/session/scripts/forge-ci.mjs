/**
 * `forge-ci` (on the Bash PATH, from the plugin's `bin/`): the CI runs of a pushed commit on the
 * checkout's forge, GitHub Actions through `gh` or GitLab pipelines through `glab`, in one form.
 * `/close-out` and `/close-siblings` call `proof` after a push (CI wait in `references/closing.md`),
 * in the background so its exit wakes the session: it finds the runs, waits, takes over from a run
 * a newer push cancelled and names what did not succeed. `runs`, `wait`, `failed` and
 * `newest --contains` are its steps, one at a time. Read-only on the forge.
 */
import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { failedJobs, forgeOf, jobDetails, jobLog, jobState, jobSummary, listRuns, notSucceeded, orGitHub, runJobs, runState } from "../lib/forge.mjs";
import { isDirectRun } from "../lib/hook-utils.mjs";
import { kitDefaultsLine, readKit, rootFor } from "../lib/kit-config.mjs";
import { localProofs, osName, osProofConfig, osProofLines } from "../lib/os-proof.mjs";

/** Exit codes, so a background `wait` tells its result by its exit alone. */
export const EXIT = { success: 0, failed: 1, cancelled: 2, unseen: 3, timeout: 4, other: 5, none: 6, gateMissing: 7, gateUnchecked: 8, usage: 64 };
/** A finished run's exit code: skipped and manual (a GitLab pipeline blocked on a manual job) are neither. */
export const END_CODE = { success: EXIT.success, failed: EXIT.failed, cancelled: EXIT.cancelled, skipped: EXIT.other, manual: EXIT.other };
/** Failed reads in a row `wait` takes before it gives up: one blip must not end a long wait. */
const MAX_READ_FAILURES = 3;

const HELP = `forge-ci — CI runs of a pushed commit on GitHub (gh) or GitLab (glab)

Usage:
  forge-ci proof <ref> [--base <branch>] [--retry <s>] [--interval <s>] [--timeout <min>] [--lines <n>]
                                               the CI proof of <ref>'s commit in one call: its runs
                                               (looking up to three more times, --retry seconds
                                               apart, default 10), or with none every run of
                                               <branch>'s newest commit when that commit holds it;
                                               waits for each, saying first which, then a "…" line
                                               a minute while one runs and as each ends; when one is cancelled
                                               for a newer push, waits for the same workflow's
                                               run on a newer commit of <branch> that holds the
                                               commit, else it stays cancelled (at most 2 such
                                               hand-overs); then one line per job and the detail of
                                               every job that did not succeed, as failed prints it.
                                               <branch> defaults to <ref> when it names one. Exits
                                               with the worst result; run it in the background.
                                               With kit.json ciProof ({ "<job>": "<regex>" }),
                                               each green job a key names (a matrix key names
                                               every leg) must print a line the regex matches:
                                               the line its gate prints when it PASSED.
                                               With kit.json osProof, one line per wanted OS
                                               says where its proof comes from: hosted CI, a
                                               passing local check recorded for the commit's
                                               tree on this machine, or "unproven on <os>";
                                               said apart from the verdict and the exit code
  forge-ci runs <ref> [--retry <s>] [--json]   the runs of <ref>'s commit; looks once more after
                                               --retry seconds (default 5) when none shows yet
  forge-ci wait <id> [--interval <s>] [--timeout <min>]
                                               wait for run <id> to end, reading its state every
                                               --interval seconds (default 15, at least 1) for at most
                                               --timeout minutes (default 60); run it in the
                                               background so its exit wakes the session
  forge-ci failed <id> [--lines <n>]           every job of run <id> that did not succeed (failed,
                                               cancelled, never picked up by a runner), where it
                                               stopped, the forge's reason, and the last --lines
                                               lines (default 40) of its log
  forge-ci newest <base> --contains <ref> [--json]
                                               the newest run on <base>, and whether it holds
                                               <ref>'s commit (local git, after fetching <base>)

The forge is origin's: github.com and gitlab.com by their host, any other host by kit.json forge;
GitHub when neither says. A run is a workflow run on GitHub and a pipeline on GitLab.

The CLI is the gh or glab on PATH, or the binary FORGE_CI_GH or FORGE_CI_GLAB names. A proto shim
that cannot resolve the CLI in this folder is retried through proto's own binary (PROTO_HOME/bin);
without one, exit 3 names the shim and the fix.

Exit codes:
  0  success (runs, newest: found / contains)
  1  failed (runs: none yet; newest: does not contain)
  2  cancelled
  3  the CLI is missing or cannot read the repository (the reason is printed)
  4  wait timed out with the run still going
  5  the run ended skipped, or waits on a manual job
  6  proof: the commit has no CI run (no CI proof, never green)
  7  proof: a green job kit.json ciProof names lacks its passing line
  8  proof: a ciProof line could not be checked (unreadable log, invalid pattern, no such job)
  64 usage error
`;

/**
 * git, never prompting for credentials (a fetch in the background would hang on one), and given
 * at most a minute. @param {string[]} args @param {string} cwd
 */
function gitOut(args, cwd) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env, timeout: 60_000 });
  return result.status === 0 ? result.stdout.trim() : null;
}

/** Positionals, `--flag value` options and bare flags. Pure. @param {string[]} argv */
export function parseArgs(argv) {
  const positional = [];
  const values = {};
  const flags = new Set();
  const takesValue = new Set(["--retry", "--interval", "--timeout", "--lines", "--contains", "--base"]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (takesValue.has(arg)) values[arg] = argv[++i];
    else if (arg.startsWith("--")) flags.add(arg);
    else positional.push(arg);
  }
  return { positional, values, flags };
}

/** One line for a run. Pure. @param {import("../lib/forge.mjs").Run} run */
export function runLine(run) {
  return `${run.id} ${run.state} ${run.name}${run.url ? ` — ${run.url}` : ""}`;
}

/**
 * Origin's forge for `cwd`, and the CLI binary `FORGE_CI_GH` or `FORGE_CI_GLAB` names in place of
 * the one on PATH (a version-manager shim that cannot resolve here; the tests' stand-ins).
 * @param {string} cwd
 */
function checkout(cwd) {
  const root = rootFor(cwd) ?? cwd;
  const kit = readKit(root);
  const forge = orGitHub(forgeOf(gitOut(["remote", "get-url", "origin"], cwd), kit.forge));
  // `proof` also calls it a gate it could not check; every subcommand names it (#119).
  if (kit.error) console.error(kitDefaultsLine("forge-ci", kit, `the forge is ${forge.kind}, read from the origin URL, not kit.json forge`));
  const binVar = forge.kind === "gitlab" ? "FORGE_CI_GLAB" : "FORGE_CI_GH";
  return { forge, ciProof: kit.ciProof, ciProofProblems: ciProofProblems(kit), osProof: osProofConfig(kit), options: { cwd, override: process.env[binVar] || null, binVar } };
}

/**
 * What keeps `proof` from checking ciProof as written, each a "could not check" (X2, X3): a kit.json
 * that does not parse (read as defaults, which would switch the check off), a ciProof that is not
 * an object, an entry whose pattern is not a non-empty string. Pure.
 * @param {{ error?: string | null, raw: Record<string, any> | null }} kit
 * @returns {Array<{ key: string | null, text: string }>}
 */
export function ciProofProblems(kit) {
  // `kitFile`: the file itself would not parse, for a project with or without a ciProof (Z6).
  if (kit.error) return [{ key: null, text: kit.error, kitFile: true }];
  const value = kit.raw?.ciProof;
  if (value === undefined) return [];
  if (!value || typeof value !== "object" || Array.isArray(value)) return [{ key: null, text: "kit.json ciProof is not an object of job names and patterns" }];
  return Object.entries(value).flatMap(([key, pattern]) => {
    if (key === "") return [{ key, text: "an empty job name" }];
    return typeof pattern !== "string" || pattern === "" ? [{ key, text: "its pattern is not a non-empty string" }] : [];
  });
}

/**
 * Whether job `name` is one `ciProof` names under `key`: the same name, or a leg of the matrix the
 * key names (`check` for `check (ubuntu-latest)`). Pure. @param {string} key @param {string} name
 */
export function proofMatches(key, name) {
  return name === key || name.startsWith(`${key} (`);
}

/**
 * The ciProof check (#92): every job a key names must print the line its pattern matches, the line
 * the job prints when its gate PASSED, or the proof is not green. One result per job a key names:
 * proven; missing (green, no such line); not run (skipped, manual, or failed but allowed to fail,
 * in a green run: its gate did not run, X1); or unchecked. A key that is invalid or names no job is
 * unchecked too. A named job that is red or cancelled is left to the run, which already fails the
 * proof. Never a pass for what could not be read. Each job's log is read once (X9).
 * @param {Array<{ run: { id: number, state: string }, jobs: import("../lib/forge.mjs").Job[] }>} runs
 * @returns {Array<{ key: string | null, job: string | null, status: "proven" | "missing" | "notRun" | "unchecked", text: string }>}
 */
function checkProofLines(at, proofs, runs) {
  const results = (at.ciProofProblems ?? []).map(({ key, text }) => ({ key, job: null, status: /** @type {const} */ ("unchecked"), text }));
  if (results.some((result) => result.key === null)) return results;
  const logs = new Map();
  const logOf = (run, job) => {
    if (!logs.has(job.id)) logs.set(job.id, jobLog(at.forge, run.id, job, at.options));
    return logs.get(job.id);
  };
  for (const [key, pattern] of Object.entries(proofs)) {
    let regex;
    try {
      regex = new RegExp(pattern);
    } catch (error) {
      results.push({ key, job: null, status: "unchecked", text: `invalid pattern /${pattern}/: ${error instanceof Error ? error.message : error}` });
      continue;
    }
    // A pattern an empty line satisfies (`x*`) would pass on any log's first line (Z4).
    if (regex.test("")) {
      results.push({ key, job: null, status: "unchecked", text: `the pattern /${pattern}/ matches an empty line` });
      continue;
    }
    const named = runs.flatMap(({ run, jobs }) => jobs.filter((job) => proofMatches(key, job.name)).map((job) => ({ run, job })));
    if (named.length === 0) {
      results.push({ key, job: null, status: "unchecked", text: `no job named ${key} in this proof's runs` });
      continue;
    }
    for (const { run, job } of named) {
      if (job.state !== "success") {
        // In a green run, a named job that did not succeed did not run its gate; in a red one the run already fails.
        // Its own state first: a GitLab manual or skipped job may carry allow_failure without having failed (Z8).
        const didNotRun = job.allowFailure ? `${job.state}, allowed to fail` : job.state;
        if (run.state === "success") results.push({ key, job: job.name, status: "notRun", text: didNotRun });
        continue;
      }
      const { lines, error } = logOf(run, job);
      if (error) {
        results.push({ key, job: job.name, status: "unchecked", text: error });
        continue;
      }
      const line = lines.find((text) => regex.test(text));
      results.push(line === undefined ? { key, job: job.name, status: "missing", text: `/${pattern}/` } : { key, job: job.name, status: "proven", text: line.trim() });
    }
  }
  return results;
}

/** One line for a ciProof result. Pure. @param {ReturnType<typeof checkProofLines>[number]} result */
export function proofLine({ key, job, status, text }) {
  const where = job ? `${key} in ${job}` : key === "" ? '""' : (key ?? "ciProof");
  if (status === "proven") return `  ✓ proof: ${where} — "${text}"`;
  if (status === "missing") return `  ✗ proof: ${where} — green, but no line matches ${text}`;
  if (status === "notRun") return `  ✗ proof: ${where} — did not run its gate: ${text}`;
  return `  ⚠︎ proof: ${where} — could not check: ${text}`;
}

/** @param {number | undefined} value @param {number} fallback */
const num = (value, fallback) => (value === undefined || Number.isNaN(Number(value)) ? fallback : Number(value));

/**
 * Seconds between reads of a run: `--interval`, default 15, never under `min` (1 s), so a 0 cannot
 * spin on the forge's API until the timeout. FORGE_CI_MIN_INTERVAL lowers the floor for the tests'
 * stand-in CLIs, as FORGE_CI_GH points at one. Pure. @param {string | undefined} value
 */
export function pollInterval(value, min = Number(process.env.FORGE_CI_MIN_INTERVAL ?? 1)) {
  return Math.max(num(value, 15), Number.isNaN(min) ? 1 : min);
}

/**
 * Whether `name` is a branch name git accepts and no option: it goes into `git fetch`. @param {string} name @param {string} cwd
 */
function validBranch(name, cwd) {
  return !name.startsWith("-") && spawnSync("git", ["check-ref-format", "--branch", name], { cwd, encoding: "utf8" }).status === 0;
}

async function cmdRuns({ positional, values, flags }, at, out) {
  const ref = positional[0];
  if (!ref) return usage("runs needs a ref (the pushed branch or commit)", out);
  const sha = gitOut(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], at.options.cwd);
  if (!sha) return usage(`no commit ${ref}`, out);
  let { runs, error } = listRuns(at.forge, { sha }, at.options);
  if (!error && runs.length === 0) {
    await sleep(num(values["--retry"], 5) * 1000);
    ({ runs, error } = listRuns(at.forge, { sha }, at.options));
  }
  if (error) return (out(`cannot list the runs of ${sha.slice(0, 7)}: ${error}`), EXIT.unseen);
  if (flags.has("--json")) return (out(JSON.stringify({ sha, forge: at.forge.kind, runs }, null, 2)), runs.length ? 0 : 1);
  if (!runs.length) return (out(`no CI run for ${sha.slice(0, 7)} on ${at.forge.kind}`), 1);
  out(`${sha.slice(0, 7)}: ${runs.length} run(s) on ${at.forge.kind}`);
  for (const run of runs) out(runLine(run));
  return 0;
}

/**
 * Wait for run `id` to end: its last state, the exit code for it, and the line that says so.
 * @returns {Promise<{ run: import("../lib/forge.mjs").Run | null, code: number, line: string }>}
 */
async function waitRun(at, id, values, onMinute = null) {
  const interval = pollInterval(values["--interval"]) * 1000;
  const minutes = num(values["--timeout"], 60);
  const started = Date.now();
  const deadline = started + minutes * 60_000;
  let failures = 0;
  let last = null;
  let told = 0;
  for (;;) {
    // A line a minute while the run is open, so a long wait never looks like a hang.
    const elapsed = Math.floor((Date.now() - started) / 60_000);
    if (onMinute && elapsed > told && last?.state === "running") {
      told = elapsed;
      onMinute(last, elapsed);
    }
    const { run, error } = runState(at.forge, id, at.options);
    if (error) {
      failures += 1;
      if (failures >= MAX_READ_FAILURES) return { run: last, code: EXIT.unseen, line: `cannot read run ${id}: ${error}` };
    } else if (run) {
      failures = 0;
      last = run;
      if (run.state !== "running") return { run, code: END_CODE[run.state], line: runLine(run) };
    }
    if (Date.now() >= deadline) {
      const line = `run ${id} still ${last?.state ?? "unread"} after ${minutes} min${last?.url ? ` — ${last.url}` : ""}`;
      return { run: last, code: EXIT.timeout, line };
    }
    await sleep(interval);
  }
}

async function cmdWait({ positional, values }, at, out) {
  const id = positional[0];
  if (!id) return usage("wait needs a run id (from forge-ci runs)", out);
  const { code, line } = await waitRun(at, id, values);
  out(line);
  return code;
}

/**
 * Every job that did not succeed, one block each: `✗ <name> — <state>, <where>`, the forge's reason,
 * the end of its log. Pure. @param {ReturnType<typeof failedJobs>["jobs"]} jobs @param {(line: string) => void} out
 */
export function printFailed(jobs, out) {
  for (const job of jobs) {
    out(`✗ ${job.name} — ${jobState(job)}`);
    if (job.reason) out(`  reason: ${job.reason}`);
    for (const line of job.log) out(`  ${line}`);
  }
}

function cmdFailed({ positional, values }, at, out) {
  const id = positional[0];
  if (!id) return usage("failed needs a run id", out);
  const { jobs, error } = failedJobs(at.forge, id, { ...at.options, lines: num(values["--lines"], 40) });
  if (error) return (out(`cannot read run ${id}: ${error}`), EXIT.unseen);
  if (!jobs.length) return (out(`run ${id}: every job succeeded or was skipped; the run's own page says why it ended`), 0);
  printFailed(jobs, out);
  out(`run ${id}: ${jobSummary(jobs)}`);
  return 0;
}

/**
 * The newest run on `branch` and whether it holds commit `sha` (local git, after fetching the branch).
 * @returns {{ run: import("../lib/forge.mjs").Run | null, contains: boolean, why: string, error: string | null }}
 */
function newestHolding(at, branch, sha) {
  const { runs, error } = listRuns(at.forge, { ref: branch, limit: 1 }, at.options);
  if (error) return { run: null, contains: false, why: "", error };
  const run = runs[0] ?? null;
  if (!run) return { run: null, contains: false, why: "", error: null };
  return { run, ...holds(at, branch, run.sha, sha), error: null };
}

/**
 * Whether commit `newer` (a run's, on `branch`) holds commit `sha`, after fetching the branch.
 * @returns {{ contains: boolean, why: string }}
 */
function holds(at, branch, newer, sha) {
  const cwd = at.options.cwd;
  gitOut(["fetch", "--quiet", "origin", "--", branch], cwd);
  const known = newer && gitOut(["cat-file", "-e", `${newer}^{commit}`], cwd) !== null;
  const contains = Boolean(known && spawnSync("git", ["merge-base", "--is-ancestor", sha, newer], { cwd }).status === 0);
  const why = known ? (contains ? "yes" : "no") : `unknown (${newer ? `${newer.slice(0, 7)} not fetched` : "the run names no commit"})`;
  return { contains, why };
}

/** Runs of a branch `proof` reads to find a successor: enough to reach past a burst of pushes. */
const SUCCESSOR_WINDOW = 20;

/**
 * The run that takes the place of a cancelled `run`: the newest run on `branch` of the same
 * workflow on another commit, when that commit holds `sha`. A run of another workflow proves
 * nothing about this one's jobs, and a commit trivially holds itself, so neither counts (J1).
 * @returns {import("../lib/forge.mjs").Run | null}
 */
function successorOf(at, branch, run, sha) {
  if (!run.workflow) return null;
  const { runs, error } = listRuns(at.forge, { ref: branch, limit: SUCCESSOR_WINDOW }, at.options);
  if (error) return null;
  const next = runs.find((r) => r.workflow === run.workflow && r.id !== run.id && r.sha && r.sha !== run.sha);
  return next && holds(at, branch, next.sha, sha).contains ? next : null;
}

/**
 * When the pushed commit has no run of its own (a newer push came before the forge started one):
 * every run of the branch's newest commit that ran CI, when that commit holds `sha`.
 * @returns {{ head: string, runs: import("../lib/forge.mjs").Run[] } | null}
 */
function headRunsHolding(at, branch, sha) {
  const newest = newestHolding(at, branch, sha);
  if (!newest.run?.sha || !newest.contains) return null;
  const { runs, error } = listRuns(at.forge, { sha: newest.run.sha }, at.options);
  return error || runs.length === 0 ? null : { head: newest.run.sha, runs };
}

function cmdNewest({ positional, values, flags }, at, out) {
  const base = positional[0];
  const ref = values["--contains"];
  if (!base || !ref) return usage("newest needs <base> --contains <ref>", out);
  const sha = gitOut(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], at.options.cwd);
  if (!sha) return usage(`no commit ${ref}`, out);
  const branch = base.replace(/^origin\//, "");
  if (!validBranch(branch, at.options.cwd)) return usage(`${base} is not a branch name`, out);
  const { run, contains, why, error } = newestHolding(at, branch, sha);
  if (error) return (out(`cannot list the runs of ${branch}: ${error}`), EXIT.unseen);
  if (!run) return (out(`no CI run on ${branch}`), 1);
  if (flags.has("--json")) out(JSON.stringify({ base: branch, sha, run, contains }, null, 2));
  else out(`newest run on ${branch}: ${runLine(run)} — holds ${sha.slice(0, 7)}: ${why}`);
  return contains ? 0 : 1;
}

/** Hand-overs `proof` follows from a run a newer push cancelled, as the CI wait always did. */
export const MAX_HANDOVERS = 2;
/** Worst first: the code `proof` exits with when its runs ended differently. */
const SEVERITY = [EXIT.unseen, EXIT.failed, EXIT.gateMissing, EXIT.gateUnchecked, EXIT.timeout, EXIT.cancelled, EXIT.other, EXIT.success];

/** The worst of several exit codes (SEVERITY). Pure. @param {number[]} codes */
export function worstCode(codes) {
  return codes.reduce((worst, code) => (SEVERITY.indexOf(code) < SEVERITY.indexOf(worst) ? code : worst), EXIT.success);
}

/** One job line in a proof: `✓ unit`, `✗ lint — failed, step Run lint`, `- deploy — skipped`. Pure. @param {import("../lib/forge.mjs").Job} job */
export function proofJobLine(job) {
  if (job.state === "success") return `  ✓ ${job.name}`;
  if (!notSucceeded(job)) return `  - ${job.name} — ${job.state}`;
  return `  ${job.allowFailure ? "⚠︎" : "✗"} ${job.name} — ${jobState(job)}`;
}

/** The branch `ref` names, local or `origin/…`, for the hand-over; null for a bare commit. */
function branchOf(ref, cwd) {
  if (gitOut(["rev-parse", "--verify", "--quiet", `refs/heads/${ref}`], cwd)) return ref;
  if (ref.startsWith("origin/") && gitOut(["rev-parse", "--verify", "--quiet", `refs/remotes/${ref}`], cwd)) return ref.slice(7);
  return null;
}

/** The runs of commit `sha`, looking up to three more times, `retry` seconds apart, while none shows. */
async function runsOf(at, sha, retry) {
  let found = listRuns(at.forge, { sha }, at.options);
  for (let tries = 0; tries < 3 && !found.error && found.runs.length === 0; tries += 1) {
    await sleep(retry * 1000);
    found = listRuns(at.forge, { sha }, at.options);
  }
  return found;
}

/**
 * The CI proof of a pushed commit in one call: find its runs (or the newest run on its branch that
 * holds it), wait for each, follow a cancel for a newer push to the run that took over, then print
 * one line per job and the detail of every job that did not succeed. Exits with the worst result.
 */
async function cmdProof({ positional, values }, at, out) {
  const ref = positional[0];
  if (!ref) return usage("proof needs a ref (the pushed branch or commit)", out);
  const cwd = at.options.cwd;
  const sha = gitOut(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], cwd);
  if (!sha) return usage(`no commit ${ref}`, out);
  const short = sha.slice(0, 7);
  const base = values["--base"]?.replace(/^origin\//, "") ?? branchOf(ref, cwd);
  if (base !== null && !validBranch(base, cwd)) return usage(`--base ${base} is not a branch name`, out);
  let { runs, error } = await runsOf(at, sha, num(values["--retry"], 10));
  /** The newer commit whose runs stand for this one, when it has none of its own. */
  let stoodFor = null;
  if (error) return (out(`cannot list the runs of ${short}: ${error}`), printOsProof(at, sha, "unread", out), EXIT.unseen);
  if (runs.length === 0 && base) {
    const held = headRunsHolding(at, base, sha);
    if (held) {
      out(`${short} has no run of its own; ${base}'s newest commit ${held.head.slice(0, 7)} holds it, and its ${held.runs.length} run(s) stand for it`);
      runs = held.runs;
      stoodFor = held.head;
    }
  }
  if (runs.length === 0) {
    out(`no CI run for ${short} on ${at.forge.kind}: no CI proof for this push (on GitLab a pipeline may run for merge requests only)`);
    printOsProof(at, sha, "none", out);
    return EXIT.none;
  }
  const ended = new Map();
  // Progress as it happens: which runs it waits for, a line a minute while one is open, and a line
  // as each ends; the report and the verdict follow, the verdict last as before.
  const since = Date.now();
  const clock = () => {
    const s = Math.round((Date.now() - since) / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  out(`waiting for ${runs.length} run(s) of ${short}: ${runs.map((run) => run.name || run.id).join(", ")}`);
  for (const first of runs) {
    let run = first;
    for (let handovers = 0; ; handovers += 1) {
      if (ended.has(run.id)) break;
      const result = await waitRun(at, run.id, values, (open, minutes) => out(`  … ${open.name || open.id} still running (${minutes} min)`));
      const ran = result.run ?? run;
      const newer = result.code === EXIT.cancelled && base && handovers < MAX_HANDOVERS ? successorOf(at, base, ran, sha) : null;
      if (!newer && ran.state && ran.state !== "running") out(`  … ${ran.name || ran.id} ended ${ran.state} at ${clock()}`);
      if (newer) {
        out(`${result.line}: cancelled for a newer push; run ${newer.id} of ${ran.name || "the same workflow"} on ${base} holds ${short}, waiting for it`);
        run = newer;
        continue;
      }
      // The listed run knows its commit even when the read of its state does not.
      ended.set(run.id, { ...result, run: { ...run, ...(result.run ?? {}), sha: result.run?.sha ?? run.sha } });
      break;
    }
  }
  const lines = num(values["--lines"], 40);
  const allowed = [];
  const readRuns = [];
  for (const { run, code, line } of ended.values()) {
    out(line);
    if (code === EXIT.unseen || code === EXIT.timeout) continue;
    const read = runJobs(at.forge, run.id, at.options);
    const jobError = read.error;
    // A job that failed in a green run was allowed to: GitHub's continue-on-error (which `gh` does
    // not report as such), GitLab's allow_failure. Marked, so ✗ never sits under "✓ green" unexplained.
    const jobs = read.jobs.map((job) => (run.state === "success" && job.state === "failed" ? { ...job, allowFailure: true } : job));
    if (jobError) {
      out(`  (jobs not read: ${jobError})`);
      continue;
    }
    for (const job of jobs) out(proofJobLine(job));
    readRuns.push({ run, jobs });
    const failing = jobDetails(at.forge, run.id, jobs, { ...at.options, lines });
    allowed.push(...failing.filter((job) => job.allowFailure).map((job) => job.name));
    if (failing.length === 0) continue;
    printFailed(failing, out);
    out(`run ${run.id}: ${jobSummary(failing)}`);
  }
  // kit.json ciProof: every run read here, a stood-for newer commit's included, is checked alike.
  const proofs = checkProofLines(at, at.ciProof ?? {}, readRuns);
  for (const result of proofs) out(proofLine(result));
  const proofCodes = proofs.map((result) => ({ proven: EXIT.success, missing: EXIT.gateMissing, notRun: EXIT.gateMissing, unchecked: EXIT.gateUnchecked })[result.status]);
  const code = worstCode([...[...ended.values()].map((result) => result.code), ...proofCodes]);
  const verdict = {
    [EXIT.success]: "✓ green",
    [EXIT.failed]: "✗ red",
    [EXIT.cancelled]: "cancelled",
    [EXIT.unseen]: "not read",
    [EXIT.timeout]: "still running",
    [EXIT.other]: "skipped or waiting on a manual job",
    [EXIT.gateMissing]: "green, but a gate line is missing",
    // A kit.json that does not parse is said as such: the project may have set no ciProof at all (Z6).
    [EXIT.gateUnchecked]: (at.ciProofProblems ?? []).some((problem) => problem.kitFile) ? "could not read kit.json" : "could not check a gate line",
  }[code];
  // The runs' own result, not the ciProof gates: a missing gate line is no OS's red run (review F24.1).
  const runsCode = worstCode([...ended.values()].map((result) => result.code));
  printOsProof(at, sha, runsCode === EXIT.success ? "green" : runsCode === EXIT.timeout ? "running" : runsCode === EXIT.unseen ? "unread" : "red", out);
  const gate = allowed.length ? `; allowed to fail and failed: ${allowed.join(", ")}` : "";
  // The verdict names what it covers: green means every workflow named here ended green, and no
  // more. Stood for by a newer commit, that is the runs the forge listed for it when read (K1).
  // A run handed over to says whose it is: a newer commit's, not the pushed one's (N6).
  const whose = (run) => (!stoodFor && run.sha && run.sha !== sha ? ` (run ${run.id} of newer ${run.sha.slice(0, 7)})` : "");
  const covers = [...new Set([...ended.values()].map((result) => `${result.run.name || `run ${result.run.id}`}${whose(result.run)}`))].join(", ");
  const from = stoodFor ? `, ${stoodFor.slice(0, 7)}'s runs as listed when read` : "";
  out(`proof for ${short}: ${verdict} (${ended.size} run(s): ${covers}${from})${gate}`);
  return code;
}

/**
 * kit.json osProof: one line per wanted OS, where its proof comes from. Said, never counted in the
 * exit or the verdict: an OS hosted CI does not cover is proven by the check on a machine of that
 * OS, so its absence here never makes CI red (F24). Nothing without osProof.
 * @param {"green" | "red" | "running" | "none" | "unread"} ci
 */
function printOsProof(at, sha, ci, out) {
  if (!at.osProof) return;
  out(`OS proof (kit.json osProof, apart from the CI verdict): hosted CI covers ${at.osProof.ci.join(", ") || "none"}; the machine a developer works on proves its own OS`);
  for (const problem of at.osProof.problems) out(`  ⚠︎ kit.json ${problem}`);
  for (const { line } of osProofLines(at.osProof, { here: osName(), ci, local: localProofs(at.options.cwd, sha) })) out(`  ${line}`);
}

function usage(message, out) {
  out(`forge-ci: ${message}; forge-ci --help lists the commands`);
  return EXIT.usage;
}

const COMMANDS = { proof: cmdProof, runs: cmdRuns, wait: cmdWait, failed: cmdFailed, newest: cmdNewest };

/** @param {string[]} argv @param {{ cwd?: string, out?: (line: string) => void }} [opts] */
export async function main(argv, { cwd = process.cwd(), out = console.log } = {}) {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "-h" || rest.includes("--help")) return (out(HELP), 0);
  const run = COMMANDS[command];
  if (!run) return usage(`unknown command ${command}`, out);
  return run(parseArgs(rest), checkout(cwd), out);
}

if (isDirectRun(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
