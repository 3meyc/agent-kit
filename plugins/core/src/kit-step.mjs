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
// every OS. Node built-ins only.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { constants } from "node:os";
import { performance } from "node:perf_hooks";

export const STEP_USAGE = `Usage: kit-step <<'KIT_STEP'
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
export function main(args, { stderr = process.stderr, stdin = () => readFileSync(0, "utf8"), env = process.env } = {}) {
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
  const started = performance.now();
  return new Promise((resolve) => {
    let done = false;
    const finish = (code, note = "") => {
      if (done) return;
      done = true;
      stderr.write(`kit-step: exit ${code}, ${seconds(performance.now() - started)} s${note}\n`);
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
