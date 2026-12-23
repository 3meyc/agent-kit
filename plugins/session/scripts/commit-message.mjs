// The commit message for `git-commit-session`: read from a file or piped stdin, and checked by the
// project's `commands.commitMessage` before anything is staged.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isatty } from "node:tty";
import { AUDIT_TIMEOUT_MS, quotePath } from "./commit-audit.mjs";
import { fail, gitError, kit, top } from "./commit-repo.mjs";

const STDIN_TIMEOUT_MS = Number(process.env.COMMIT_STDIN_TIMEOUT_MS) || 10_000;

/**
 * The message from stdin, which must be piped in and closed. A terminal would wait for someone to
 * type; an agent's shell hands over an open pipe nobody writes to, which `readFileSync(0)` waits on
 * forever. A child process reads it instead, so a
 * synchronous timeout can stop the wait; a heredoc or `printf |` closes it within milliseconds.
 */
function readStdinMessage() {
  if (isatty(0)) {
    fail(
      1,
      "no --message-file, and stdin is a terminal; pass --message-file <file> or pipe the message in; nothing committed",
    );
  }
  const read = spawnSync(process.execPath, ["-e", "process.stdout.write(require('fs').readFileSync(0))"], {
    stdio: ["inherit", "pipe", "pipe"],
    encoding: "utf8",
    timeout: STDIN_TIMEOUT_MS,
  });
  if (read.error?.code === "ETIMEDOUT") {
    fail(
      1,
      `no --message-file, and stdin was still open after ${STDIN_TIMEOUT_MS / 1000} s with no end of input; ` +
        "pass --message-file <file>; nothing committed",
    );
  }
  if (read.status !== 0) fail(1, `could not read the message from stdin: ${gitError(read)}`);
  return read.stdout;
}

/** The commit message, or null when an amend keeps HEAD's (it then reads no stdin). */
export function readMessage(options) {
  if (options.amend && !options.messageFile) return null;
  const message = options.messageFile ? readFileSync(options.messageFile, "utf8") : readStdinMessage();
  if (!message.trim()) fail(1, "empty commit message");
  return message;
}

/**
 * `commands.commitMessage` with `{file}` replaced by the quoted message path, or the path appended
 * when the command has no placeholder. Pure.
 * @param {string} command @param {string} file @param {string} [platform]
 */
export function messageCommand(command, file, platform = process.platform) {
  const quoted = quotePath(file, platform);
  return command.includes("{file}") ? command.replaceAll("{file}", quoted) : `${command} ${quoted}`;
}

/**
 * Run the project's `commands.commitMessage` on the message before anything is staged; a
 * non-zero exit stops the run with exit 9. No command set, no check.
 * @param {string | null} message
 */
export function checkMessage(message) {
  const configured = kit.commands.commitMessage;
  if (!configured || message === null) return;
  const dir = mkdtempSync(join(tmpdir(), "kit-commit-msg-"));
  const file = join(dir, "COMMIT_EDITMSG");
  try {
    writeFileSync(file, message);
    const run = spawnSync(messageCommand(configured, file), { cwd: top, shell: true, encoding: "utf8", timeout: AUDIT_TIMEOUT_MS });
    if (run.status === 0) return;
    const output = `${run.stdout ?? ""}${run.stderr ?? ""}`.trim() || run.error?.message || `exit ${run.status}`;
    fail(9, `commit message refused by ${configured}:\n${output}\nnothing committed; fix the message and run again`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
