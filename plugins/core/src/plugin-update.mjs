// `kit update [--dry-run]`: bring every kit plugin installed at user scope up to its marketplace,
// in one command. It reads what is installed (`installed_plugins.json`), not a list of names, so
// it works for any marketplace, an overlay this repo knows nothing about included: each
// marketplace that holds a kit-style plugin (one with no `version`, recorded by its commit, as
// every kit plugin is; a third-party plugin built the same way counts too) is
// refreshed with `claude plugin marketplace update <marketplace>`, then each such plugin with
// `claude plugin update <plugin>@<marketplace> --scope user` (S11: without `--scope user` the
// update may pick a project-scope copy). A plugin switched off in `~/.claude/settings.json` is
// updated too: a project that switches it on runs that user-scope copy.
import { spawnSync } from "node:child_process";
import { surveyInstalls } from "./installs.mjs";
import { isCommitVersioned, readPluginState, splitId } from "./update-check.mjs";

const short = (sha) => (typeof sha === "string" ? sha.slice(0, 12) : "none");

/**
 * What `kit update` would do. Pure.
 * @param {{ installed: Record<string, any> }} state
 * @returns {{ plugins: Array<{ id: string, plugin: string, marketplace: string, before: string }>, marketplaces: string[], commands: string[] }}
 */
export function planUpdate(state) {
  const plugins = [];
  for (const [id, entries] of Object.entries(state.installed).sort(([a], [b]) => a.localeCompare(b))) {
    const name = splitId(id);
    if (!name || !Array.isArray(entries)) continue;
    const user = entries.find((entry) => entry?.scope === "user");
    if (user && isCommitVersioned(user)) plugins.push({ id, ...name, before: user.gitCommitSha });
  }
  const marketplaces = [...new Set(plugins.map((p) => p.marketplace))].sort();
  const commands = [
    ...marketplaces.map((m) => `claude plugin marketplace update ${m}`),
    ...plugins.map((p) => `claude plugin update ${p.id} --scope user`),
  ];
  return { plugins, marketplaces, commands };
}

/** Runs one `claude …` command line; the last line of its output says what happened. */
function runClaudeLine(line) {
  const args = line.split(" ").slice(1);
  // On Windows npm installs `claude.cmd`, which only a shell finds; the arguments are plain
  // marketplace and plugin names, so the shell adds no quoting risk.
  const result = spawnSync("claude", args, { encoding: "utf8", timeout: 180_000, shell: process.platform === "win32" });
  const lines = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.split("\n").map((l) => l.trim()).filter(Boolean);
  return { ok: result.status === 0, output: lines.at(-1) ?? (result.error ? String(result.error.message) : "") };
}

/**
 * `kit update [--dry-run]`. Exit 0 when every command ran (or, with `--dry-run`, always), 1 when
 * one failed, 2 on a usage error.
 * @param {string[]} args
 * @param {{ print?: (line: string) => void, readState?: () => ReturnType<typeof readPluginState>, run?: (line: string) => { ok: boolean, output: string } }} [options]
 */
export function runUpdate(args, { print = console.log, readState = () => readPluginState(), run = runClaudeLine } = {}) {
  const unknown = args.filter((arg) => arg !== "--dry-run");
  if (unknown.length > 0) {
    print(`kit update: unknown argument ${unknown[0]} (usage: kit update [--dry-run])`);
    return 2;
  }
  const plan = planUpdate(readState());
  if (plan.plugins.length === 0) {
    print("kit update: no kit plugin is installed at user scope; nothing to update");
    return 0;
  }
  if (args.includes("--dry-run")) {
    print(`kit update --dry-run: ${plan.plugins.length} plugin(s) from ${plan.marketplaces.length} marketplace(s); it would run:`);
    for (const command of plan.commands) print(command);
    return 0;
  }
  const failedCommands = new Set();
  for (const command of plan.commands) {
    const result = run(command);
    if (result.ok) print(`✓ ${command}`);
    else {
      failedCommands.add(command);
      print(`✗ ${command}: ${result.output || "failed"}`);
    }
  }
  const after = readState();
  for (const plugin of plan.plugins) {
    const now = (after.installed[plugin.id] ?? []).find((entry) => entry?.scope === "user")?.gitCommitSha ?? null;
    const failed =
      failedCommands.has(`claude plugin update ${plugin.id} --scope user`) ||
      failedCommands.has(`claude plugin marketplace update ${plugin.marketplace}`);
    if (now !== plugin.before) print(`${plugin.id}: ${short(plugin.before)} → ${short(now)}`);
    else if (failed) print(`${plugin.id}: ${short(now)} (not updated: a command above failed)`);
    else print(`${plugin.id}: ${short(now)} (already current)`);
  }
  const ids = new Set(plan.plugins.map((p) => p.id));
  const stale = surveyInstalls({ state: after }).filter((copy) => copy.stale && ids.has(copy.id));
  if (stale.length > 0) print(`${stale.length} project-scope cop${stale.length === 1 ? "y differs" : "ies differ"} from the user copy: \`kit installs --clean\` clears them`);
  print("Sessions already running keep the plugins they loaded: restart them, or reload their plugins, to load these.");
  return failedCommands.size > 0 ? 1 : 0;
}
