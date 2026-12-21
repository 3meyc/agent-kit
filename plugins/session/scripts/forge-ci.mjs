/**
 * `forge-ci` (on the Bash PATH, from the plugin's `bin/`): the CI runs of a pushed commit on the
 * checkout's forge, GitHub Actions through `gh` or GitLab pipelines through `glab`, in one form.
 * `/close-out` and `/close-siblings` call it after a push (CI wait in `references/closing.md`): `runs` finds the run,
 * `wait` (in the background, so its exit wakes the session) waits for it, `failed` names what
 * broke, `newest --contains` takes over from a run a newer push cancelled. Read-only on the forge.
 */
import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { failedJobs, forgeOf, jobState, jobSummary, listRuns, orGitHub, runState } from "../lib/forge.mjs";
import { isDirectRun } from "../lib/hook-utils.mjs";
import { readKit, rootFor } from "../lib/kit-config.mjs";

/** Exit codes, so a background `wait` tells its result by its exit alone. */
export const EXIT = { success: 0, failed: 1, cancelled: 2, unseen: 3, timeout: 4, other: 5, usage: 64 };
/** A finished run's exit code: skipped and manual (a GitLab pipeline blocked on a manual job) are neither. */
export const END_CODE = { success: EXIT.success, failed: EXIT.failed, cancelled: EXIT.cancelled, skipped: EXIT.other, manual: EXIT.other };
/** Failed reads in a row `wait` takes before it gives up: one blip must not end a long wait. */
const MAX_READ_FAILURES = 3;

const HELP = `forge-ci — CI runs of a pushed commit on GitHub (gh) or GitLab (glab)

Usage:
  forge-ci runs <ref> [--retry <s>] [--json]   the runs of <ref>'s commit; looks once more after
                                               --retry seconds (default 5) when none shows yet
  forge-ci wait <id> [--interval <s>] [--timeout <min>]
                                               wait for run <id> to end, reading its state every
                                               --interval seconds (default 15) for at most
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
  const takesValue = new Set(["--retry", "--interval", "--timeout", "--lines", "--contains"]);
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
  const forge = orGitHub(forgeOf(gitOut(["remote", "get-url", "origin"], cwd), readKit(root).forge));
  const binVar = forge.kind === "gitlab" ? "FORGE_CI_GLAB" : "FORGE_CI_GH";
  return { forge, options: { cwd, override: process.env[binVar] || null, binVar } };
}

/** @param {number | undefined} value @param {number} fallback */
const num = (value, fallback) => (value === undefined || Number.isNaN(Number(value)) ? fallback : Number(value));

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

async function cmdWait({ positional, values }, at, out) {
  const id = positional[0];
  if (!id) return usage("wait needs a run id (from forge-ci runs)", out);
  const interval = num(values["--interval"], 15) * 1000;
  const deadline = Date.now() + num(values["--timeout"], 60) * 60_000;
  let failures = 0;
  let last = null;
  for (;;) {
    const { run, error } = runState(at.forge, id, at.options);
    if (error) {
      failures += 1;
      if (failures >= MAX_READ_FAILURES) return (out(`cannot read run ${id}: ${error}`), EXIT.unseen);
    } else if (run) {
      failures = 0;
      last = run;
      if (run.state !== "running") return (out(runLine(run)), END_CODE[run.state]);
    }
    if (Date.now() >= deadline) {
      const minutes = num(values["--timeout"], 60);
      return (out(`run ${id} still ${last?.state ?? "unread"} after ${minutes} min${last?.url ? ` — ${last.url}` : ""}`), EXIT.timeout);
    }
    await sleep(interval);
  }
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

function cmdNewest({ positional, values, flags }, at, out) {
  const base = positional[0];
  const ref = values["--contains"];
  if (!base || !ref) return usage("newest needs <base> --contains <ref>", out);
  const cwd = at.options.cwd;
  const sha = gitOut(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], cwd);
  if (!sha) return usage(`no commit ${ref}`, out);
  const branch = base.replace(/^origin\//, "");
  const { runs, error } = listRuns(at.forge, { ref: branch, limit: 1 }, at.options);
  if (error) return (out(`cannot list the runs of ${branch}: ${error}`), EXIT.unseen);
  const run = runs[0];
  if (!run) return (out(`no CI run on ${branch}`), 1);
  gitOut(["fetch", "--quiet", "origin", branch], cwd);
  const known = run.sha && gitOut(["cat-file", "-e", `${run.sha}^{commit}`], cwd) !== null;
  const contains = Boolean(known && spawnSync("git", ["merge-base", "--is-ancestor", sha, run.sha], { cwd }).status === 0);
  const why = known ? (contains ? "yes" : "no") : `unknown (${run.sha ? `${run.sha.slice(0, 7)} not fetched` : "the run names no commit"})`;
  if (flags.has("--json")) out(JSON.stringify({ base: branch, sha, run, contains }, null, 2));
  else out(`newest run on ${branch}: ${runLine(run)} — holds ${sha.slice(0, 7)}: ${why}`);
  return contains ? 0 : 1;
}

function usage(message, out) {
  out(`forge-ci: ${message}; forge-ci --help lists the commands`);
  return EXIT.usage;
}

const COMMANDS = { runs: cmdRuns, wait: cmdWait, failed: cmdFailed, newest: cmdNewest };

/** @param {string[]} argv @param {{ cwd?: string, out?: (line: string) => void }} [opts] */
export async function main(argv, { cwd = process.cwd(), out = console.log } = {}) {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "-h" || rest.includes("--help")) return (out(HELP), 0);
  const run = COMMANDS[command];
  if (!run) return usage(`unknown command ${command}`, out);
  return run(parseArgs(rest), checkout(cwd), out);
}

if (isDirectRun(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
