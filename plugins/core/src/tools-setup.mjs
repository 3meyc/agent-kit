// Setting the tools up once they are installed, for `kit tools`: rtk's "No hook installed" warning off,
// a CodeGraph index offered for the repo, mergiraf as git's merge driver.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { HOOK_ID as RTK_HOOK_ID } from "../hooks/rtk-rewrite.mjs";
import { gitDirs } from "../lib/hook-utils.mjs";
import { hookOff, kitDefaultsLine, readKit } from "../lib/kit-config.mjs";
import { runCommand } from "./tools-install.mjs";
import { TOOLS_COMMAND } from "./tools-plan.mjs";
import { expandHome, findOnPath, probeVersion } from "./tools-probe.mjs";

/** @typedef {import("./tools.mjs").ToolsOptions} ToolsOptions */

/** The rtk setting that stops its "No hook installed" warning, under `[hooks]` in its config.toml. */
const RTK_HOOK_WARNING_LINE = "suppress_hook_warning = true";

/**
 * rtk's config text with `[hooks] suppress_hook_warning = true`, or null when it already says so.
 * Changes only that key: sets it in an existing `[hooks]` table, else adds the table at the end.
 * Pure. @param {string} text
 */
export function withHookWarningOff(text) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  let section = null;
  let hooksAt = -1;
  for (let i = 0; i < lines.length; i++) {
    const header = lines[i].match(/^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(#.*)?$/);
    if (header) {
      section = header[1];
      if (section === "hooks" && hooksAt < 0) hooksAt = i;
      continue;
    }
    if (section !== "hooks" || !/^\s*suppress_hook_warning\s*=/.test(lines[i])) continue;
    if (/^\s*suppress_hook_warning\s*=\s*true\s*(#.*)?$/.test(lines[i])) return null;
    lines[i] = RTK_HOOK_WARNING_LINE;
    return lines.join(eol);
  }
  if (hooksAt >= 0) {
    lines.splice(hooksAt + 1, 0, RTK_HOOK_WARNING_LINE);
    return lines.join(eol);
  }
  const body = text === "" || text.endsWith("\n") ? text : `${text}${eol}`;
  return `${body}${body ? eol : ""}[hooks]${eol}${RTK_HOOK_WARNING_LINE}${eol}`;
}

/** The config file `rtk config` names (`Config: <path>`), or null. */
function rtkConfigFile() {
  const result = spawnSync("rtk", ["config"], { encoding: "utf8" });
  if (result.status !== 0) return null;
  return result.stdout.match(/^Config:\s*(.+?)\s*$/m)?.[1] ?? null;
}

/**
 * Core's `rtk-rewrite` hook runs RTK's hook once the user deletes `rtk hook claude` from their
 * settings, after which rtk warns on every command that no hook is installed (and `rtk init -g`
 * would write the old Bash-only entry back). So, with that duty on and rtk on PATH, set rtk's own
 * switch for the warning, or name the line to add when the config file cannot be found or written.
 * @param {string | null} root @param {boolean} dryRun @param {(line: string) => void} print
 */
export function silenceRtkHookWarning(root, dryRun, print) {
  const kit = root ? readKit(root) : null;
  if (kit && hookOff(RTK_HOOK_ID, kit)) return;
  // A machine command: it goes on, with rtk-rewrite read as on, and says so (#119).
  if (kit?.error) print(`  ${kitDefaultsLine("kit tools", kit, `${RTK_HOOK_ID} read as on`)}`);
  if (!probeVersion(["rtk", "--version"]).found) return;
  const by = `add \`${RTK_HOOK_WARNING_LINE}\` under \`[hooks]\` in rtk's config.toml (\`rtk config\` names it)`;
  const file = rtkConfigFile();
  if (!file) return print(`  rtk     ${by}, so rtk stops warning that no hook is installed`);
  let text = "";
  try {
    text = existsSync(file) ? readFileSync(file, "utf8") : "";
  } catch (error) {
    return print(`  rtk     cannot read ${file} (${error.message}); ${by}`);
  }
  const next = withHookWarningOff(text);
  if (next === null) return;
  if (dryRun) return print(`  rtk     would set [hooks] ${RTK_HOOK_WARNING_LINE} in ${file}`);
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, next);
    print(`  rtk     set [hooks] ${RTK_HOOK_WARNING_LINE} in ${file}: core runs RTK's hook, so rtk need not warn that none is installed`);
  } catch (error) {
    print(`  rtk     cannot write ${file} (${error.message}); ${by}`);
  }
}

/**
 * The session-start line offering a CodeGraph index (#98): the `codegraph` CLI is on PATH, and
 * neither the main checkout (where a linked worktree's index is copied from) nor this checkout has
 * one. "" otherwise, outside git, or when `kit.json` lists `codegraph-offer` in `hooks.off`. A
 * notice for the agent to pass on, never an index run: indexing is the user's call. File reads and
 * a PATH walk only, no spawn.
 * @param {{ checkout: string | null, find?: (name: string) => string[] }} options
 */
export function codegraphOfferNote({ checkout, find = findOnPath }) {
  if (!checkout || hookOff("codegraph-offer", readKit(checkout))) return "";
  const main = (() => {
    const common = gitDirs(checkout)?.commonDir;
    return common && basename(common) === ".git" ? dirname(common) : checkout;
  })();
  if ([main, checkout].some((dir) => existsSync(join(dir, ".codegraph", "codegraph.db")))) return "";
  if (find("codegraph").length === 0) return "";
  return `codegraph: this repo has no index. Offer the user once to build one (indexing is theirs): \`codegraph init --local-only\` in ${main}, which keeps .codegraph/ out of git, or \`/core:kit-tools\`. \`"codegraph-offer"\` in kit.json hooks.off silences this.`;
}

/**
 * Offer `codegraph init` for the current repo when CodeGraph runs here and the repo has no index.
 * @param {string | null} root @param {ToolsOptions} options @param {boolean} interactive
 * @param {(q: string) => Promise<boolean>} ask @param {(line: string) => void} print
 */
export async function offerIndex(root, options, interactive, ask, print) {
  if (!root || options.index === false || existsSync(join(root, ".codegraph"))) return;
  if (!probeVersion(["codegraph", "--version"]).found) return;
  const yes = options.index === true || (interactive && (await ask(`Index this repo with CodeGraph (codegraph init in ${root})?`)));
  if (!yes) {
    if (!interactive && options.index === null) print(`  codegraph: this repo has no index; \`${TOOLS_COMMAND} --index\` (or \`codegraph init --local-only\`) builds one.`);
    return;
  }
  print(`  index   codegraph init --local-only`);
  if (!runCommand("codegraph init --local-only", false, root)) console.error("          codegraph init failed; run it by hand");
}

/** The merge driver git runs for a path whose `merge` attribute is `mergiraf` (mergiraf's own docs). */
const MERGIRAF_DRIVER = "mergiraf merge --git %O %A %B -s %S -x %X -y %Y -p %P -l %L";
/** Lockfiles keep git's text merge: a conflict there is settled by rerunning the install. */
export const LOCKFILES_TEXT_MERGE = ["pnpm-lock.yaml merge=text", "package-lock.json merge=text"];
const MERGIRAF_BLOCK_START = "# >>> agent-kit: mergiraf (kit tools)";
const MERGIRAF_BLOCK_END = "# <<< agent-kit: mergiraf";

/**
 * The global git attributes text with mergiraf's languages and the lockfile exemptions, or null
 * when it already routes each language line to mergiraf and each lockfile after them to the text
 * merge (git applies the last matching line). A block the kit wrote before is replaced; otherwise
 * the block is appended, so a hand-made list stays where it is. Pure.
 * @param {string} text @param {string[]} languages the lines of `mergiraf languages --gitattributes`
 */
export function withMergirafAttributes(text, languages) {
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  const lastLanguage = Math.max(...languages.map((line) => lines.lastIndexOf(line)));
  const covered = languages.every((line) => lines.includes(line)) && LOCKFILES_TEXT_MERGE.every((line) => lines.lastIndexOf(line) > lastLanguage);
  if (covered) return null;
  const block = [MERGIRAF_BLOCK_START, ...languages, ...LOCKFILES_TEXT_MERGE, MERGIRAF_BLOCK_END].join("\n");
  const start = text.indexOf(MERGIRAF_BLOCK_START);
  const end = text.indexOf(MERGIRAF_BLOCK_END);
  if (start >= 0 && end > start) return `${text.slice(0, start)}${block}${text.slice(end + MERGIRAF_BLOCK_END.length)}`;
  return `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${block}\n`;
}

/** The global attributes file git reads: `core.attributesFile`, else `$XDG_CONFIG_HOME/git/attributes`, else `~/.config/git/attributes`. */
function globalAttributesFile() {
  const set = spawnSync("git", ["config", "--global", "--get", "core.attributesFile"], { encoding: "utf8" });
  if (set.status === 0 && set.stdout.trim()) return expandHome(set.stdout.trim());
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "git", "attributes");
}

/**
 * Offer mergiraf's merge driver once mergiraf is on PATH: two `git config --global` keys and the
 * attributes block (`withMergirafAttributes`). Global config, so asked even under --yes, unless
 * `--mergiraf`; `--no-mergiraf` skips it. Nothing is asked when it is already set up.
 * @param {ToolsOptions} options @param {boolean} interactive @param {(q: string) => Promise<boolean>} ask @param {(line: string) => void} print
 */
export async function offerMergiraf(options, interactive, ask, print) {
  if (options.mergiraf === false || findOnPath("mergiraf").length === 0) return;
  const listed = spawnSync("mergiraf", ["languages", "--gitattributes"], { encoding: "utf8", shell: process.platform === "win32" });
  if (listed.status !== 0) return;
  const languages = listed.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const get = (key) => spawnSync("git", ["config", "--global", "--get", key], { encoding: "utf8" }).stdout?.trim() ?? "";
  const configs = [["merge.mergiraf.name", "mergiraf"], ["merge.mergiraf.driver", MERGIRAF_DRIVER]].filter(([key, value]) => get(key) !== value);
  const file = globalAttributesFile();
  const attributes = withMergirafAttributes(existsSync(file) ? readFileSync(file, "utf8") : "", languages);
  if (configs.length === 0 && attributes === null) return;
  const yes = options.mergiraf === true || (interactive && (await ask(`Set mergiraf up as git's merge driver (git config --global merge.mergiraf.*, and ${file})?`)));
  if (!yes) {
    if (!interactive && options.mergiraf === null) print(`  mergiraf: not git's merge driver yet; \`${TOOLS_COMMAND} --mergiraf\` sets it up (global git config and ${file}).`);
    return;
  }
  for (const [key, value] of configs) spawnSync("git", ["config", "--global", key, value]);
  if (attributes !== null) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, attributes);
  }
  print(`  ok      mergiraf — merge driver set in the global git config; ${file} routes ${languages.length} patterns to it, lockfiles to the text merge`);
}
