// `kit plugin on|off <plugin@marketplace> [--local]`: the one-step fix the session-start plugin
// notices offer (#122, #125). It writes one `enabledPlugins` entry into the project's
// `.claude/settings.json` (with `--local`, `.claude/settings.local.json`), keeps every other key,
// and says what it wrote and what the entry was before. The notices ask the agent to run it only
// on the user's yes: the shared file is tracked, and the change reaches every session of the repo.
// A settings file that does not parse is refused, never overwritten. Node built-ins only.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { outerCheckout } from "../lib/worktree-settings.mjs";
import { pluginSwitches } from "./plugin-fit.mjs";

export const PLUGIN_USAGE = `Usage: kit plugin on|off <plugin@marketplace> [--local]

Writes "<plugin@marketplace>": true (on) or false (off) into enabledPlugins of the project's
.claude/settings.json, or .claude/settings.local.json with --local, and says what it wrote.
It takes effect from the next session. Exit 0 written or already so, 1 refused, 2 usage.`;

/** @param {string[]} args */
export function parsePluginArgs(args) {
  const [mode, id, ...rest] = args;
  const local = rest.includes("--local");
  const extra = rest.filter((arg) => arg !== "--local");
  if (mode !== "on" && mode !== "off") return { error: `the first word is on or off, not "${mode ?? ""}"` };
  if (typeof id !== "string" || !/^[^@\s]+@[^@\s]+$/.test(id)) return { error: `name the plugin as <plugin>@<marketplace>, not "${id ?? ""}"` };
  if (extra.length > 0) return { error: `unknown argument "${extra[0]}"` };
  return { on: mode === "on", id, local, error: null };
}

/**
 * Write the entry. Returns the exit code; every line goes through `print`.
 * @param {string} projectDir @param {string[]} args
 * @param {{ print?: (line: string) => void, userDir?: string }} [options]
 */
export function runPlugin(projectDir, args, { print = console.log, userDir } = {}) {
  if (args.includes("--help") || args.includes("-h")) {
    print(PLUGIN_USAGE);
    return 0;
  }
  const parsed = parsePluginArgs(args);
  if (parsed.error) {
    print(`kit plugin: ${parsed.error}\n\n${PLUGIN_USAGE}`);
    return 2;
  }
  const { on, id, local } = parsed;
  const rel = `.claude/${local ? "settings.local.json" : "settings.json"}`;
  const file = join(projectDir, ...rel.split("/"));
  let settings = {};
  if (existsSync(file)) {
    try {
      settings = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      print(`kit plugin: ${rel} does not parse (${error instanceof Error ? error.message : error}); nothing written. Fix it first (\`kit doctor\` shows where).`);
      return 1;
    }
    if (settings === null || typeof settings !== "object" || Array.isArray(settings)) {
      print(`kit plugin: ${rel} is not a JSON object; nothing written.`);
      return 1;
    }
  }
  const before = pluginSwitches(projectDir, userDir).get(id);
  const was = before ? `${before.on ? "on" : "off"} in ${before.where}` : "set by no settings file";
  const current = settings.enabledPlugins?.[id];
  if (current === on) print(`kit plugin: "${id}": ${on} is already in ${rel}; nothing written.`);
  else {
    const enabledPlugins = settings.enabledPlugins && typeof settings.enabledPlugins === "object" && !Array.isArray(settings.enabledPlugins) ? settings.enabledPlugins : {};
    const next = { ...settings, enabledPlugins: { ...enabledPlugins, [id]: on } };
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
    print(`kit plugin: wrote "${id}": ${on} into enabledPlugins of ${rel} (it was ${was}); it takes effect from the next session.`);
    if (!local) print(`kit plugin: ${rel} is shared with the repo; commit it with the work.`);
  }
  const after = pluginSwitches(projectDir, userDir).get(id);
  if (after && after.on !== on) print(`kit plugin: ${after.where} still says ${after.on} and wins over ${rel}; change it there too.`);
  // A session in a worktree nested in another checkout reads that checkout's .claude/ (#125, F6).
  const outer = outerCheckout(projectDir);
  if (outer) print(`kit plugin: sessions in this worktree read ${outer}/.claude/, not this one, so it takes effect there once this branch lands.`);
  return 0;
}
