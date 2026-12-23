/**
 * SessionStart hook of the core plugin. Its stdout is rendered into the session as context
 * (docs/spikes.md S1a), which is how the kit's always-on rules reach every session without a
 * copy in the project. Six duties, each with its own id for `kit.json` `hooks.off`:
 *
 * 0. `worktree-check` — first of all, two lines when the session runs in a worktree nested in
 *    another checkout's `.claude/worktrees/` whose `.claude/` differs from that checkout's: the
 *    session reads the outer one, so the first line names what this branch enables or disables
 *    that the session does not get, the second the remedy. Silent when they match. The same
 *    comparison as `kit doctor`'s (`lib/worktree-settings.mjs`), from file reads alone.
 * 1. `rules` — print `rules/always-on.md`.
 * 1a. `plugin-fit` — first in the checks hook: one line per enabled stack plugin whose
 *    `repo-fit.json` the session's checkout matches none of (`src/plugin-fit.mjs`), with the
 *    `kit plugin off` command that switches it off on the user's yes. Not in the rules hook, whose
 *    budget the rules fill.
 * 1b. `plugin-deps` — next: one line per enabled plugin that does not load because a dependency is
 *    off or not installed (`pluginDepsNote`, #125), with the fix. Core cannot say this when core is
 *    the dependency that is missing.
 * 2. `update-check` — one short line per kit plugin whose installed commit differs from its
 *    channel (the project's declared marketplace ref, else the registered one) now, up to
 *    `UPDATE_ROWS` and then a count, with the update commands (S8). Only the copy this session loads and the user-scope copy are named
 *    (S11); the update names `--scope user`, and a project-scope copy is cleared with
 *    `kit installs --clean`. Remote SHAs are cached in the plugin's data folder; offline or slow
 *    remotes print nothing. Under the same id, a plugin a kit marketplace gained that this machine
 *    has not installed is named once, with its install line (`plugins-offered.json` remembers).
 * 3. `tools-check` — one short note when rtk, CodeGraph, Fallow or ripgrep is missing or off the kit's pin
 *    (tools.json), or the kit launcher is missing or out of date, offering `/core:kit-tools`;
 *    probed at most once a day. A `kit` the launcher did not write is named once per version.
 * 3a. `codegraph-offer` — one line when the `codegraph` CLI is on PATH and neither the main checkout
 *    nor this one has an index (`codegraphOfferNote`), so a repo created after `kit tools` ran is
 *    offered one (#98); not on a compaction or a resume. The linked worktree's own hook in the
 *    session plugin says nothing then, so the line comes once.
 *
 * Before them all in the checks hook, under no id: one line when `kit.json` does not parse
 * (`kitBrokenHookLine`, #119), since every kit hook then runs on defaults.
 *
 * hooks.json runs it twice, `session-start.mjs rules` (duties 0 and 1) and `session-start.mjs checks`
 * (duties 1a, 2, 3 and 3a): Claude Code caps each hook's output on its own (docs/spikes.md S10), so
 * the rules keep the whole budget and a long update notice cannot push them past the cap. With no
 * argument it does them all.
 *
 * Never blocks the session: every failure goes to stderr and the hook exits 0.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDirectRun, projectRoot, readHookInput } from "../lib/hook-utils.mjs";
import { checkoutRoot, hookOff, kitBrokenHookLine, readKit } from "../lib/kit-config.mjs";
import { cachedToolsNote, toolsCacheFile } from "../src/tools-plan.mjs";
import { codegraphOfferNote } from "../src/tools-setup.mjs";
import { checkUpdates, combinedUpdateCommand, defaultCacheFile, offerNewPlugins, updateCommands } from "../src/update-check.mjs";
import { worktreeSettingsNote } from "../lib/worktree-settings.mjs";
import { pluginDepsNote, pluginFitNote } from "../src/plugin-fit.mjs";

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

export function rulesText() {
  return readFileSync(join(pluginRoot, "rules", "always-on.md"), "utf8").trim();
}

/**
 * Rows the update notice lists one by one; the rest fold into a count, since the combined command
 * after them names every plugin again. Keeps the worst-case SessionStart output in its budget.
 */
export const UPDATE_ROWS = 3;

/** @param {ReturnType<typeof checkUpdates>["lagging"]} lagging */
export function updateText(lagging) {
  if (lagging.length === 0) return "";
  const lines = ["## agent-kit updates", ""];
  lines.push(
    "Kit plugins differ from their channel. Tell the user once; updating is theirs (new session after), as one block:",
  );
  const commands = new Set();
  for (const item of lagging) for (const command of updateCommands(item)) commands.add(command);
  for (const item of lagging.slice(0, UPDATE_ROWS)) {
    const copy = item.scope === "user" || item.scope === "managed" || !item.scope ? "" : ` (${item.scope} copy${item.loaded ? ", loaded instead of the user copy" : ""})`;
    lines.push(`- ${item.plugin}@${item.marketplace}${copy}: ${item.installed.slice(0, 12)} installed, ${item.ref} is ${item.latest.slice(0, 12)}`);
  }
  if (lagging.length > UPDATE_ROWS) lines.push(`- and ${lagging.length - UPDATE_ROWS} more, each named in the command below`);
  lines.push("", `    ${combinedUpdateCommand(lagging)}`);
  if (commands.has("kit installs --clean")) {
    lines.push("", "`kit installs --clean` clears stale project-scope copies; each folder's settings files stay as they were.");
  }
  const misregistered = [...new Set(lagging.filter((item) => item.registeredRef && item.registeredRef !== item.ref).map((item) => `${item.marketplace} (${item.registeredRef}, project wants ${item.ref})`))];
  if (misregistered.length > 0) {
    lines.push("", `This machine registered ${misregistered.join(", ")} at another ref, so these commands alone won't reach it; \`kit doctor\` gives the fix.`);
  }
  return lines.join("\n");
}

/** Plugins the new-plugin note names one by one; the install line after them names every one. */
const NEW_PLUGIN_ROWS = 3;

/**
 * The note naming plugins a kit marketplace gained that this machine has not installed, with the
 * line that installs them at user scope; "" when there are none.
 * @param {ReturnType<typeof newPlugins>} found
 */
export function newPluginsText(found) {
  if (found.length === 0) return "";
  const lines = ["## agent-kit new plugins", "", "A kit marketplace offers plugins this machine has not installed. Tell the user once; installing is theirs (new session after):"];
  for (const item of found.slice(0, NEW_PLUGIN_ROWS)) {
    const about = item.description.length > 90 ? `${item.description.slice(0, 89)}…` : item.description;
    lines.push(`- ${item.id}${about ? `: ${about}` : ""}`);
  }
  if (found.length > NEW_PLUGIN_ROWS) lines.push(`- and ${found.length - NEW_PLUGIN_ROWS} more, each named in the command below`);
  lines.push("", `    ${found.map((item) => `claude plugin install ${item.id} --scope user`).join("; ")}`);
  return lines.join("\n");
}

/**
 * All remote reads of the update check together stay under this, well inside the hook's 15 s
 * timeout in hooks.json, so a run of slow remotes cannot get the hook killed.
 */
const UPDATE_BUDGET_MS = 8000;

/**
 * @param {{ source?: string } | null} input
 * @param {{ budgetMs?: number; part?: "rules" | "checks" | "all" }} [options]
 */
export async function main(input, { budgetMs = UPDATE_BUDGET_MS, part = "all" } = {}) {
  const root = projectRoot();
  const config = readKit(root);
  const rules = part !== "checks";
  const checks = part !== "rules";
  let printed = false;
  const print = (text) => {
    if (!text) return;
    process.stdout.write(`${printed ? "\n" : ""}${text}\n`);
    printed = true;
  };
  if (rules && !hookOff("worktree-check", config)) {
    try {
      // First, before the rules: a session that runs the outer checkout's plugins instead of its
      // branch's must hear it before anything else. File reads only, no git or network.
      print(worktreeSettingsNote([input?.cwd, process.cwd(), root]));
    } catch (error) {
      console.error(`core worktree-check: ${error instanceof Error ? error.message : error}`);
    }
  }
  if (rules && !hookOff("rules", config)) {
    try {
      // Written before the update check starts, so the rules reach the session even if the
      // network makes that check slow.
      print(rulesText());
    } catch (error) {
      console.error(`core rules: ${error instanceof Error ? error.message : error}`);
    }
  }
  if (checks) {
    // First of the checks, after a compaction too, and under no hooks.off id: a kit.json that does
    // not parse has no hooks.off to read, and every kit hook runs on defaults until it is fixed (#119).
    // The checkout the session works in, as the other hooks read it, not the project folder, which
    // may be the outer checkout of a nested worktree.
    const own = checkoutRoot(input?.cwd);
    print(kitBrokenHookLine(own && own !== root ? readKit(own) : config));
  }
  if (checks && !hookOff("plugin-fit", config)) {
    try {
      // First in this hook, after a compaction too: an enabled stack plugin the repo shows no sign
      // of loads its skills anyway. In the checks hook, since the rules hook has no room left.
      print(pluginFitNote({ projectDir: root, paths: [input?.cwd, process.cwd(), root] }));
    } catch (error) {
      console.error(`core plugin-fit: ${error instanceof Error ? error.message : error}`);
    }
  }
  if (checks && !hookOff("plugin-deps", config)) {
    try {
      // An enabled plugin whose dependency is off or missing does not load, and nothing in the
      // session says so (#125). Predicted from the same files Claude Code reads; core itself must load.
      print(pluginDepsNote({ projectDir: root, repo: checkoutRoot(input?.cwd) ?? root }));
    } catch (error) {
      console.error(`core plugin-deps: ${error instanceof Error ? error.message : error}`);
    }
  }
  if (checks && !hookOff("update-check", config) && input?.source !== "compact") {
    try {
      // The copy this session runs and the user copy the kit installs; other worktrees' copies are
      // `kit doctor`'s and `kit installs`'s to report.
      const { lagging } = checkUpdates({ root, cacheFile: defaultCacheFile(), budgetMs });
      print(updateText(lagging.filter((item) => item.loaded || item.scope === "user")));
    } catch (error) {
      console.error(`core update-check: ${error instanceof Error ? error.message : error}`);
    }
    try {
      const cache = defaultCacheFile();
      print(newPluginsText(offerNewPlugins({ offeredFile: cache ? join(dirname(cache), "plugins-offered.json") : null })));
    } catch (error) {
      console.error(`core update-check (new plugins): ${error instanceof Error ? error.message : error}`);
    }
  }
  if (checks && !hookOff("tools-check", config) && input?.source !== "compact") {
    try {
      print(cachedToolsNote({ cacheFile: toolsCacheFile(defaultCacheFile()) }));
    } catch (error) {
      console.error(`core tools-check: ${error instanceof Error ? error.message : error}`);
    }
  }
  // Once per session: not again after a compaction or on a resume, which the session already heard.
  if (checks && input?.source !== "compact" && input?.source !== "resume") {
    try {
      print(codegraphOfferNote({ checkout: checkoutRoot(input?.cwd) ?? checkoutRoot(root) }));
    } catch (error) {
      console.error(`core codegraph-offer: ${error instanceof Error ? error.message : error}`);
    }
  }
}

if (isDirectRun(import.meta.url)) {
  const arg = process.argv[2];
  const part = arg === "rules" || arg === "checks" ? arg : "all";
  await main(await readHookInput(), { part });
}
