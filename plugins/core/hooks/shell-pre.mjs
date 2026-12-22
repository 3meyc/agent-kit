/**
 * PreToolUse dispatcher for Bash / PowerShell: one node process for five duties.
 *
 * Each hook entry is its own `node` spawn, about 25 ms even when the script leaves at once, and
 * every duty reads the same payload and leaves on the same no-op path, so more processes would
 * decide nothing new on every shell call. Running them here, in this order, saves the spawns:
 *
 * 1. `shell-deletions` — the `pre` snapshot must be taken before anything the call does.
 * 2. `shell-guard` — asks before a kill by pattern or a force push; notes a shell edit of a repo file.
 * 3. `secret-scan` — gitleaks before a `git commit` or `git push`; refuses one that would send a secret.
 * 4. `rtk-rewrite` — RTK's answer for the call (a rewritten command), or a hint when only a pipe
 *    kept RTK from condensing it.
 * 5. `codegraph-sync` — may take seconds (sync, lock retries); nothing waits on it now.
 *
 * kit.json is read once, from the checkout holding the payload's cwd (`rootFor`, as the lint hook
 * does), and handed to every duty. Each duty runs behind its own try/catch: one failing never skips
 * the others (one stderr line, exit 0). The duties' outputs merge into the one this hook prints
 * (`mergeOutputs`): the strongest permission decision wins as Claude Code ranks them (deny > defer >
 * ask > allow), an `updatedInput` is kept, and each `additionalContext` is kept, in duty order.
 * `shell-guard` is the only duty that answers `ask`, and `secret-scan` the only one that answers
 * `deny` (a secret found in what a commit or push would send).
 */
import { isDirectRun, readHookInput } from "../lib/hook-utils.mjs";
import { readKit, rootFor } from "../lib/kit-config.mjs";
import { run as runSync } from "./codegraph-sync.mjs";
import { run as runGuard } from "./shell-guard.mjs";
import { run as runRtk } from "./rtk-rewrite.mjs";
import { run as runSecretScan } from "./secret-scan.mjs";
import { run as runDeletions } from "./shell-deletions.mjs";

/** The duties, in the order they run; each is `[hook id, async (input, config) => output | void]`. */
export const DUTIES = [
  ["shell-deletions", runDeletions],
  ["shell-guard", runGuard],
  ["secret-scan", runSecretScan],
  ["rtk-rewrite", runRtk],
  ["codegraph-sync", runSync],
];

/** Claude Code's precedence for PreToolUse decisions (hooks reference): the higher wins. */
const DECISION_RANK = { allow: 1, ask: 2, defer: 3, deny: 4 };

/**
 * Merge one duty's hook output into the ones before it. Pure.
 * @param {Record<string, any> | null} merged @param {Record<string, any>} next
 * @returns {Record<string, any>}
 */
export function mergeOutputs(merged, next) {
  if (!merged) return next;
  const a = merged.hookSpecificOutput ?? {};
  const b = next.hookSpecificOutput ?? {};
  const out = { ...a, ...b };
  // The later of two equal decisions wins; with no decision at all, `{ ...a, ...b }` already kept a
  // decision-less reason such as RTK's "RTK auto-rewrite".
  const rank = (side) => DECISION_RANK[side.permissionDecision] ?? 0;
  if (rank(a) > 0 || rank(b) > 0) {
    const winner = rank(b) >= rank(a) ? b : a;
    out.permissionDecision = winner.permissionDecision;
    if (winner.permissionDecisionReason === undefined) delete out.permissionDecisionReason;
    else out.permissionDecisionReason = winner.permissionDecisionReason;
  }
  if (a.updatedInput && !b.updatedInput) out.updatedInput = a.updatedInput;
  // A refused call runs in no form, so a rewrite of it means nothing.
  if (out.permissionDecision === "deny") delete out.updatedInput;
  const context = [a.additionalContext, b.additionalContext].filter(Boolean);
  if (context.length > 0) out.additionalContext = context.join("\n\n");
  return { ...merged, ...next, hookSpecificOutput: out };
}

/**
 * Run every duty on one parsed payload, in order, each isolated from the others' failures.
 * @param {Record<string, unknown>} input
 * @param {Array<[string, (input: Record<string, unknown>, config: import("../lib/kit-config.mjs").Kit) => unknown]>} [duties]
 * @param {import("../lib/kit-config.mjs").Kit} [config]
 * @returns {Promise<Record<string, unknown> | null>} The hook output to print, or null.
 */
export async function dispatch(input, duties = DUTIES, config = readKit(rootFor(input?.cwd))) {
  let output = null;
  for (const [name, duty] of duties) {
    try {
      const result = await duty(input, config);
      if (result && typeof result === "object") output = mergeOutputs(output, result);
    } catch (error) {
      console.error(`${name}: ${error instanceof Error ? error.message : error}`);
    }
  }
  return output;
}

if (isDirectRun(import.meta.url)) {
  const output = await dispatch(await readHookInput());
  if (output) process.stdout.write(JSON.stringify(output));
}
