// `kit-step`: run one check step and time it (#118). The check runner wraps every step in it, since
// the Bash tool's result carries no elapsed time and a rule cannot make a number appear that no
// tool returns. The step is given verbatim on stdin, through a quoted heredoc, so its own quotes and
// globs reach the shell untouched:
//
//   kit-step <<'KIT_STEP'
//   npm run lint && npm test -- 'src/**/*.test.ts'
//   KIT_STEP
//
// (a command given as arguments instead is joined with spaces, for a step with no quotes of its
// own). It runs in `bash -c` when bash is on PATH, as the Bash tool runs it (Git Bash on Windows),
// else in the platform's shell. When `rtk` is on PATH, RTK's own rewrite of the step is run, as the
// rtk-rewrite hook would have done for the bare call, so the output stays condensed; `KIT_STEP_RTK=0`
// runs the step as written. Output passes through untouched, and kit-step exits with the step's own
// code, so the Bash tool marks a failing step as it would without the wrapper. Its last line, on
// stderr, is `kit-step: exit <code>, <seconds> s`, the wall-clock time measured the same way on
// every OS.
//
// When the step is the project's own check (kit.json `commands.check` or `release.check`), exits 0,
// and the tree was clean and unchanged around it, kit-step records the run as this machine's proof
// for its OS (shared/os-proof.mjs): the machine a developer works on is the runner for its own OS.
// The line saying so comes just before the closing line.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { constants } from "node:os";
import { performance } from "node:perf_hooks";
import { isDirectRun, runCommand } from "../lib/hook-utils.mjs";
import { readKit, rootFor } from "../lib/kit-config.mjs";
import { isProjectCheck, osName, recordLocalProof, treeState } from "../lib/os-proof.mjs";

/**
 * Before the step: whether it is the project's check, and the tree it runs on. Null when it is not
 * the check (or there is no checkout), so nothing is recorded. @param {string} command @param {string} cwd
 */
export function proofBefore(command, cwd = process.cwd()) {
  const root = rootFor(cwd);
  if (!root) return null;
  const kit = readKit(root);
  if (kit.error || !isProjectCheck(command, kit)) return null;
  return { root, kit, command, state: treeState(root, kit) };
}

/**
 * After a passing step: record it, or say why not. The line to print. @param {NonNullable<ReturnType<typeof proofBefore>>} before
 */
export function proofAfter(before, platform = process.platform) {
  const os = osName(platform);
  const after = treeState(before.root, before.kit);
  const was = before.state;
  if (!was || !after) return `kit-step: not recorded as this machine's ${os} proof: the tree could not be read`;
  if (was.dirty.length) return `kit-step: not recorded as this machine's ${os} proof: ${was.dirty.length} uncommitted or untracked file(s) before the check; commit, then run the check again`;
  // Files the check itself wrote are its output, not work to commit: said apart (review F24.3).
  const wrote = after.dirty.filter((path) => !was.dirty.includes(path));
  if (wrote.length) return `kit-step: not recorded as this machine's ${os} proof: the check changed or wrote ${wrote.length} file(s) (${wrote.slice(0, 3).join(", ")}${wrote.length > 3 ? ", …" : ""}), so what passed is not the commit's tree`;
  if (was.tree !== after.tree || was.commit !== after.commit) return `kit-step: not recorded as this machine's ${os} proof: HEAD moved while the check ran`;
  const written = recordLocalProof(before.root, was, { command: before.command, platform });
  return "error" in written
    ? `kit-step: not recorded as this machine's ${os} proof: ${written.error}`
    : `kit-step: recorded as this machine's ${os} proof for ${was.commit.slice(0, 7)} (tree ${was.tree.slice(0, 7)})`;
}

const STEP_USAGE = `Usage: kit-step <<'KIT_STEP'
<command>
KIT_STEP

Runs the command (from stdin, or the arguments joined) in bash, else the platform's shell,
through RTK's rewrite when rtk is on PATH; passes its output through, exits with its exit code,
and ends with one line on stderr: kit-step: exit <code>, <seconds> s.`;

/** Seconds with one decimal, as the report gives them. Pure. @param {number} ms */
export function seconds(ms) {
  return (Math.round(ms / 100) / 10).toFixed(1);
}

/** The exit code a shell gives a command a signal ended: 128 + the signal number. Pure. @param {string | null} signal */
export function signalCode(signal) {
  const number = signal ? constants.signals[/** @type {keyof typeof constants.signals} */ (signal)] : undefined;
  return typeof number === "number" ? 128 + number : 1;
}

/**
 * The command to run: RTK's rewrite of it when rtk answers with one (exit 0, or 3 for "rewritten,
 * ask"), else the command as given. @param {string} command @param {NodeJS.ProcessEnv} env
 */
export function rtkRewrite(command, env = process.env) {
  if (env.KIT_STEP_RTK === "0") return command;
  const result = spawnSync("rtk", ["rewrite", command], { encoding: "utf8", timeout: 5000, shell: process.platform === "win32" });
  const out = String(result.stdout ?? "").trim();
  return !result.error && (result.status === 0 || result.status === 3) && out ? out : command;
}

/**
 * Run the step; resolves to its exit code once the closing line is written.
 * @param {string[]} args
 * @param {{ stderr?: NodeJS.WritableStream, stdin?: () => string, env?: NodeJS.ProcessEnv }} [io]
 */
function main(args, { stderr = process.stderr, stdin = () => readFileSync(0, "utf8"), env = process.env } = {}) {
  if (args[0] === "--help" || args[0] === "-h") {
    stderr.write(`${STEP_USAGE}\n`);
    return Promise.resolve(0);
  }
  let given = args.join(" ").trim();
  if (!given && !process.stdin.isTTY) given = stdin().trim();
  if (!given) {
    stderr.write(`${STEP_USAGE}\n`);
    return Promise.resolve(2);
  }
  const command = rtkRewrite(given, env);
  const proof = env.KIT_STEP_PROOF === "0" ? null : proofBefore(given);
  const started = performance.now();
  return new Promise((resolve) => {
    let done = false;
    const finish = (code, note = "") => {
      if (done) return;
      done = true;
      const elapsed = performance.now() - started;
      if (proof && code === 0) stderr.write(`${proofAfter(proof)}\n`);
      stderr.write(`kit-step: exit ${code}, ${seconds(elapsed)} s${note}\n`);
      resolve(code);
    };
    const run = (child, fallback) => {
      child.on("error", (error) => {
        // No bash on PATH: the platform's shell instead, once.
        if (fallback && /** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") return run(fallback(), null);
        finish(127, ` (${error.message})`);
      });
      child.on("exit", (code, signal) => finish(code ?? signalCode(signal), signal ? ` (${signal})` : ""));
    };
    const options = { stdio: /** @type {const} */ (["ignore", "inherit", "inherit"]), env };
    run(spawn("bash", ["-c", command], options), () => spawn(command, { ...options, shell: true }));
  });
}

if (isDirectRun(import.meta.url)) await runCommand("kit-step", main);
