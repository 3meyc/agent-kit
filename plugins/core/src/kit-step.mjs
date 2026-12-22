// `kit-step '<command>'`: run one check step and time it (#118). The check runner wraps every step
// in it, since the Bash tool's result carries no elapsed time and a rule cannot make a number
// appear that no tool returns. The command runs through the platform's shell (as the lint hook runs
// `lintOnEdit`), its output passes through untouched, and kit-step exits with the command's own
// code, so the Bash tool marks a failing step as it would without the wrapper. Its last line, on
// stderr, is `kit-step: exit <code>, <seconds> s`, the wall-clock time measured the same way on
// every OS. Pass the whole command as one quoted argument: `kit-step 'npm run lint && npm test'`
// times both, while an unquoted `&&` would leave the second outside. Node built-ins only.
import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import { constants } from "node:os";

export const STEP_USAGE = `Usage: kit-step '<command>'

Runs the command through the shell, passes its output through, exits with its exit code, and
ends with one line on stderr: kit-step: exit <code>, <seconds> s. Quote the whole command.`;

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
 * Run the step; resolves to its exit code once the closing line is written.
 * @param {string[]} args @param {{ stderr?: NodeJS.WritableStream }} [io]
 */
export function main(args, { stderr = process.stderr } = {}) {
  if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
    stderr.write(`${STEP_USAGE}\n`);
    return Promise.resolve(args.length === 0 ? 2 : 0);
  }
  const command = args.join(" ");
  const started = performance.now();
  return new Promise((resolve) => {
    const child = spawn(command, { shell: true, stdio: "inherit" });
    const finish = (code, note = "") => {
      stderr.write(`kit-step: exit ${code}, ${seconds(performance.now() - started)} s${note}\n`);
      resolve(code);
    };
    child.on("error", (error) => finish(127, ` (${error.message})`));
    child.on("exit", (code, signal) => finish(code ?? signalCode(signal), signal ? ` (${signal})` : ""));
  });
}
