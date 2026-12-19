/**
 * The branch facts `/git` reads before a git chore: the same JSON as core's `git-branch-context`
 * command (fields in lib/git-branch-context.mjs, from shared/). Core puts that command on the Bash
 * PATH; this file exists because `/git`'s `!` preprocessing reaches a script by
 * `${CLAUDE_PLUGIN_ROOT}`, which names this plugin, not core.
 */
import { isDirectRun } from "../lib/hook-utils.mjs";
import { printBranchContext } from "../lib/git-branch-context.mjs";

if (isDirectRun(import.meta.url)) process.exitCode = printBranchContext();
