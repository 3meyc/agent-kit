// `kit tools`: install the machine tools the kit's hooks use (rtk, CodeGraph, Fallow, ripgrep) at the
// pins in ../tools.json, set them up, and clear what earlier installs left behind.
//
// Every tool is optional: each hook that uses one skips quietly without it. So `kit tools` asks
// before each install, Y by default (`--yes` answers for all), and in a shell with no terminal it
// only prints the plan. A tool with a `minimum` (ripgrep) is fine at any version from it up, so a
// package manager's newer copy is kept, never cleaned up. Where a tool has a GitHub release asset
// for this OS (rtk, ripgrep), the asset is
// downloaded, its sha256 checked against the release's checksums file, unpacked with `tar` (bsdtar
// reads zip on Windows 10+ and macOS) and put on PATH; otherwise its package command runs
// (`npm install -g`); a copy another manager (Homebrew) put where npm writes the bin is cleared
// first, since npm stops with EEXIST rather than replace it. After installing it clears `.old`/`.bak` files beside each tool, uninstalls
// copies off the pin that a package manager owns once a pinned copy is on PATH, and checks that
// the shell now runs the pinned copy, and turns off rtk's "No hook installed" warning while core's
// rtk-rewrite hook runs RTK's hook. Last it offers `codegraph init` for the current repo
// (indexing is the user's call: asked even under --yes, unless --index).
import { rmSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { runInstalls } from "./installs.mjs";
import { launcherPlan, onPath, writeLauncher } from "./launcher.mjs";
import { defaultCacheFile } from "./update-check.mjs";
import { cleanupTool, installRelease, runCommand, verifyTool } from "./tools-install.mjs";
import { planTools, TOOLS_COMMAND, toolsCacheFile } from "./tools-plan.mjs";
import { expandHome, npmBinOccupant, npmGlobalPrefix, probeVersion, readTools, resolveCopy } from "./tools-probe.mjs";
import { offerIndex, offerMergiraf, silenceRtkHookWarning } from "./tools-setup.mjs";

/** @typedef {import("./tools-probe.mjs").ToolSpec} ToolSpec */

// The parts the tests and overlay kits read from this file; each lives in its module. Every
// tools-probe.mjs export is passed on (a test holds it), so a consumer needs no deep import of a
// module that older releases lack; expandHome, resolveCopy, copiesOnPath, probeVersion and
// npmGlobalPrefix are here since the thirty-eighth stable (#128).
export { compareVersions, copiesOnPath, expandHome, findOnPath, leftoverFiles, meetsPin, npmBinOccupant, npmGlobalPrefix, probeVersion, readTools, resolveCopy, shadowedVerdict, staleCopies, uninstallCommand, uninstallHint } from "./tools-probe.mjs";
export { download, parseChecksums, tarCommand } from "./tools-install.mjs";
export { cachedToolsNote, planTools, releaseAsset, toolsCacheFile, toolsNote } from "./tools-plan.mjs";
export { LOCKFILES_TEXT_MERGE, codegraphOfferNote, withHookWarningOff, withMergirafAttributes } from "./tools-setup.mjs";

/** The name `--only` takes for the `kit` launcher (launcher.mjs), which is no pinned tool. */
const LAUNCHER = "kit";

/** @typedef {{ yes: boolean; check: boolean; dryRun: boolean; index: boolean | null; mergiraf: boolean | null; only: string[] | null; help?: boolean; error?: string }} ToolsOptions */

const TOOLS_USAGE = `Usage: kit tools [--yes] [--check] [--dry-run] [--only rtk,codegraph] [--index | --no-index] [--mergiraf | --no-mergiraf]

Install rtk, CodeGraph, Fallow, ripgrep, gitleaks and mergiraf at the kit's pins, asking before each
(Y by default; --yes for all), clear old copies of them and stale plugin copies, offer codegraph init
for the repo, and offer mergiraf as git's merge driver (global git config: asked even under --yes,
unless --mergiraf). ripgrep and mergiraf are fine at any version from their minimum up, so a newer
copy is kept.
It also offers the kit launcher, ~/.local/bin/kit (--only kit), which runs the user-scope core
plugin's kit in your own terminal; a kit there that it did not write is left alone.
--check only reports tools off their pin; --dry-run prints the plan and changes nothing.`;

/** @param {string[]} args @returns {ToolsOptions} */
export function parseToolsArgs(args) {
  /** @type {ToolsOptions} */
  const options = { yes: false, check: false, dryRun: false, index: null, mergiraf: null, only: null };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") return { ...options, help: true };
    if (arg === "--yes" || arg === "-y") options.yes = true;
    else if (arg === "--check") options.check = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--index") options.index = true;
    else if (arg === "--no-index") options.index = false;
    else if (arg === "--mergiraf") options.mergiraf = true;
    else if (arg === "--no-mergiraf") options.mergiraf = false;
    else if (arg === "--only") {
      const value = args[++i];
      if (!value) return { ...options, error: "--only needs a list such as rtk,codegraph" };
      options.only = value.split(",").map((name) => name.trim()).filter(Boolean);
    } else return { ...options, error: `unknown option ${arg}` };
  }
  return options;
}

/**
 * Ask a yes/no question with Y as the default, on a terminal only.
 * @param {string} question
 * @returns {Promise<boolean>}
 */
async function askYes(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(`${question} [Y/n] `)).trim().toLowerCase();
    return answer === "" || answer === "y" || answer === "yes";
  } finally {
    rl.close();
  }
}

/**
 * `kit tools [--yes] [--check] [--dry-run] [--only a,b] [--index | --no-index]`.
 * @param {string[]} args
 * Tests stand in for the machine with `npmPrefix`, `resolve` (what a path points at), `platform`
 * and `run` (a package command line; true on success).
 * @param {string[]} args
 * @param {{ root?: string | null; tools?: Record<string, ToolSpec>; interactive?: boolean; ask?: (q: string) => Promise<boolean>; print?: (line: string) => void; warn?: (line: string) => void; npmPrefix?: string | null; resolve?: (path: string) => string | null; platform?: string; run?: (command: string, fromHome: boolean) => boolean }} [deps]
 * @returns {Promise<number>}
 */
export async function runTools(args, deps = {}) {
  const options = parseToolsArgs(args);
  const print = deps.print ?? console.log;
  const warn = deps.warn ?? console.error;
  const run = deps.run ?? runCommand;
  if (options.error) {
    console.error(`kit tools: ${options.error}\n\n${TOOLS_USAGE}`);
    return 1;
  }
  if (options.help) {
    print(TOOLS_USAGE);
    return 0;
  }
  const all = deps.tools ?? readTools();
  const unknown = (options.only ?? []).filter((name) => !Object.hasOwn(all, name) && name !== LAUNCHER);
  if (unknown.length > 0) {
    console.error(`kit tools: no tool named ${unknown.join(", ")} (known: ${[...Object.keys(all), LAUNCHER].join(", ")})`);
    return 1;
  }
  const tools = Object.fromEntries(Object.entries(all).filter(([name]) => !options.only || options.only.includes(name)));
  const steps = planTools(tools, probeVersion);
  const launcherDir = deps.launcherDir ?? expandHome("~/.local/bin");
  const launcherPlatform = deps.platform ?? process.platform;
  const launcher = !options.only || options.only.includes(LAUNCHER) ? launcherPlan(launcherDir, launcherPlatform) : null;

  if (options.check) {
    const off = steps.filter((step) => step.action !== "keep");
    for (const step of off) print(`kit tools: ${step.name} ${step.now} -> ${step.pin}`);
    if (launcher?.action === "write") print(`kit tools: ${LAUNCHER} launcher missing or out of date in ${launcherDir}`);
    if (off.length > 0 || launcher?.action === "write") print(`kit tools: run \`${TOOLS_COMMAND}\` to install the pinned versions`);
    return 0;
  }

  const interactive = deps.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const ask = deps.ask ?? askYes;
  print(`kit tools · ${process.platform}-${process.arch}${options.dryRun ? " · dry run" : ""}`);
  for (const step of steps) print(`  ${step.action.padEnd(7)} ${step.name} — ${step.detail}`);
  if (launcher) print(`  ${(launcher.action === "foreign" ? "skip" : launcher.action).padEnd(7)} ${LAUNCHER} — ${launcher.detail}`);
  const wanted = steps.filter((step) => step.action === "release" || step.action === "install");
  // Another manager's copy where npm writes the bin stops `npm install -g` with EEXIST, and the
  // clean-up below runs only after an install: clear such a copy first instead.
  /** @type {string | null | undefined} */
  let npmPrefix = deps.npmPrefix;
  const occupantOf = (/** @type {ToolSpec} */ spec) => {
    if (!/^npm\s/.test(spec.install ?? "")) return null;
    if (npmPrefix === undefined) npmPrefix = npmGlobalPrefix();
    return npmBinOccupant(spec, { npmPrefix, resolve: deps.resolve ?? resolveCopy, platform: deps.platform });
  };
  const blockers = new Map(wanted.filter((step) => step.action === "install").map((step) => [step.name, occupantOf(tools[step.name])]));
  for (const [name, blocker] of blockers) {
    if (blocker?.clear) print(`  plan    ${name} — ${blocker.path} is ${blocker.owner}, where npm installs: ${blocker.clear.command} first`);
  }
  const writeLauncherStep = launcher?.action === "write";
  if (!options.dryRun && !options.yes && !interactive && (wanted.length > 0 || writeLauncherStep)) {
    const names = [...wanted.map((s) => s.name), ...(writeLauncherStep ? [LAUNCHER] : [])];
    print(`No terminal to ask on: run \`${TOOLS_COMMAND} --yes\` (or \`--only ${names.join(",")} --yes\`) to install.`);
    return 0;
  }

  let failed = 0;
  /** @type {string[]} */
  const touched = [];
  if (!options.dryRun) {
    for (const step of wanted) {
      const spec = tools[step.name];
      if (!options.yes && !(await ask(`Install ${step.name} ${spec.pin}? (${spec.why})`))) {
        print(`  skip    ${step.name}`);
        continue;
      }
      const blocker = blockers.get(step.name);
      if (blocker?.clear) {
        const label = `${blocker.path} (${blocker.owner})`;
        if (!options.yes && !(await ask(`npm installs ${step.name} where ${label} sits: remove it first (${blocker.clear.command})?`))) {
          print(`  skip    ${step.name} — npm cannot install over ${label}; free it: ${blocker.hint}`);
          continue;
        }
        print(`  clean   ${step.name} — removing ${label} first, where npm installs: ${blocker.clear.command}`);
        if (!run(blocker.clear.command, blocker.clear.fromHome)) {
          warn(`  FAIL    ${step.name} — not installed: ${blocker.clear.command} failed, and npm cannot write ${blocker.path} while ${blocker.owner} holds it`);
          warn(`          fix: ${blocker.hint}, then run \`${TOOLS_COMMAND}\` again`);
          failed++;
          continue;
        }
      }
      const ok = step.action === "release" ? await installRelease(step.name, spec, print) : run(spec.install?.replaceAll("{pin}", spec.pin) ?? "", false);
      if (ok) touched.push(step.name);
      else {
        const left = step.action === "install" ? occupantOf(spec) : null;
        warn(`  FAIL    ${step.name} — not installed${left ? `: npm cannot write ${left.path} while ${left.owner} holds it` : ""}`);
        if (left) warn(`          fix: ${left.hint}, then run \`${TOOLS_COMMAND}\` again`);
        for (const issue of spec.knownIssues ?? []) warn(`          ${issue}`);
        failed++;
      }
    }
    if (writeLauncherStep && launcher) {
      if (!options.yes && !(await ask(`Install the ${LAUNCHER} launcher in ${launcherDir}? (runs kit in your own terminal, not only in Claude's Bash)`))) {
        print(`  skip    ${LAUNCHER}`);
      } else {
        try {
          writeLauncher(launcherDir, launcher.files);
          print(`  ok      ${LAUNCHER} — ${join(launcherDir, launcher.files[0].name)} runs the user-scope core plugin's kit`);
          if (!onPath(launcherDir, deps.pathEnv, launcherPlatform)) print(`  note    ${LAUNCHER} — ${launcherDir} is not on PATH: add it, then open a new shell`);
        } catch (error) {
          warn(`  FAIL    ${LAUNCHER} — launcher not written: ${error instanceof Error ? error.message : error}`);
          failed++;
        }
      }
    }
  }
  for (const [name, spec] of Object.entries(tools)) cleanupTool(name, spec, options.dryRun, print);
  if (!options.dryRun) for (const name of touched) if (!verifyTool(name, tools[name], print, warn)) failed++;
  if (Object.hasOwn(tools, "rtk")) silenceRtkHookWarning(deps.root ?? null, options.dryRun, print);
  if (!options.only) runInstalls(options.dryRun ? [] : ["--clean"], { print: (line) => print(`  plugins ${line}`) });
  if (!options.dryRun) {
    await offerIndex(deps.root ?? null, options, interactive, ask, print);
    if (!options.only || options.only.includes("mergiraf")) await offerMergiraf(options, interactive, ask, print);
    const cache = toolsCacheFile(defaultCacheFile());
    if (cache) rmSync(cache, { force: true });
  }
  return failed > 0 ? 1 : 0;
}
