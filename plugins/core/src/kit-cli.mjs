// `kit <command>`: the core plugin's command line, on the Bash PATH through bin/kit. Skills call
// it as `node "${CLAUDE_PLUGIN_ROOT}/src/kit-cli.mjs" …`, which needs no PATH.
import { join } from "node:path";
import { isDirectRun, projectRoot, readJson, runCommand } from "../lib/hook-utils.mjs";
import { runAdopt } from "./adopt.mjs";
import { runDev } from "./dev-plugins.mjs";
import { runDoctor } from "./doctor.mjs";
import { runDotfiles } from "./dotfiles.mjs";
import { runInstalls } from "./installs.mjs";
import { runInventory } from "./inventory.mjs";
import { ownershipRootDirs } from "./kit-owned.mjs";
import { runUpdate } from "./plugin-update.mjs";
import { kitBrokenStop, readKit, rootFor } from "../lib/kit-config.mjs";
import { runRelease } from "./release.mjs";
import { runPlugin } from "./plugin-switch.mjs";
import { runProof } from "./proof.mjs";
import { runSmokeDist } from "./smoke-dist.mjs";
import { runTools } from "./tools.mjs";
import { checkUpdates, combinedUpdateCommand, defaultCacheFile } from "./update-check.mjs";

const USAGE = `Usage: kit <command>

  doctor [--strict] [--offline] [--plugin-dir <path>]... [--plugin-root <path>]...
                       Check kit.json, enabled and --plugin-dir plugins, marketplaces, kit-owned copies
                       and their tests, installed versions (KIT_PLUGIN_DIRS adds plugin folders too).
                       --strict judges repo state only and fails on a kit-owned copy (for CI);
                       --plugin-root reads ownership from more plugin folders (an overlay's plugins)
  update-check         Installed kit plugins against their marketplace ref, with the update commands
  update [--dry-run]   Update every kit plugin installed at user scope: each of their marketplaces, then
                       each plugin (--scope user); one line per plugin with its old and new commit.
                       --dry-run prints the commands instead
  installs [--clean] [--offline]
                       Project-scope copies of kit plugins on this machine that differ from the user copy
                       or the channel; --clean uninstalls them and keeps each folder's settings files
  adopt [--write] [--plugins core,session] [--base owner/repo#ref]
        [--overlay name=owner/repo#ref] [--overlay-plugin plugin@marketplace]
                       Starter kit.json, marketplaces and plugins in .claude/settings.json, kit-owned files (dry run unless --write)
  inventory [--out dir] [--config file]
                       Agent tooling across the repos in ~/.config/agent-kit/inventory.json
  drift [--out dir] [--config file]
                       Changed lines of drifting copies against the reference repo
  commands             The project's kit.json commands and check suites
  dev [--checkout <marketplace>=<path>]... [--config <file>] [--run] [-- <claude args>]
                       The claude --plugin-dir command that loads the project's enabled kit plugins
                       (and their dependencies) from local kit checkouts (~/.config/agent-kit/checkouts.json);
                       --run starts it. Warns on a dirty checkout, one off its base branch, and a plugin with no checkout
  dev-server           The dev server port and the matching .claude/launch.json configuration
  plugin on|off <plugin@marketplace> [--local]
                       Write that enabledPlugins entry into this checkout's .claude/settings.json
                       (settings.local.json with --local) and say what it wrote; the session-start
                       plugin notices offer it, to run on the user's yes
  tools [--yes] [--check] [--dry-run] [--only rtk,codegraph] [--index | --no-index]
                       Install rtk, CodeGraph, Fallow and ripgrep at the kit's pins (asks before each, Y by default;
                       --yes for all), clear old copies, offer codegraph init for this repo; --check only reports
  dotfiles <init | apply | collect | check> [--dir <folder>] [--dry-run] [--copy]
                       Keep ~/.claude settings, CLAUDE.md and your skills in a private folder you push as your
                       own repo: init seeds it, apply links it onto this machine, collect takes a change made
                       here back into it, check reports and scans it
  release [--yes] [--summary <text>] [--summary-<lang> <text>] [--no-ci]
                       Cut a release of a kit repo: notes, CI green on the forge, check, commit, push,
                       move the stable tag (dry run unless --yes; --no-ci releases a commit CI did not
                       prove; kit.json release says where the notes live)
  proof [<ref>] [--run [--all]]
                       Which OSes the commit is proven on, one line per OS in kit.json osProof.want:
                       hosted CI, a passing local check recorded for its tree, or unproven (the machine
                       a developer works on is the runner for its own OS); exit 1 while one is
                       unproven. --run runs the check here and records it when it passes on a clean
                       tree; its exit is the check's (an OS still waiting for its proof is only named);
                       --all also fails it while a wanted OS is unproven
  smoke-dist [--no-build] [<folder>]
                       Build this browser extension and copy it into the one folder Chrome loads unpacked,
                       shared by every worktree (paths.smokeDist in the main checkout), its card stamped
                       with the checkout and the build time`;

export function printCommands(root, print = console.log) {
  const kit = readKit(root);
  if (kit.error) {
    // Exit 0: /core:check and /core:sweep preload this, and a non-zero exit drops the whole command.
    print(kitBrokenStop("kit commands", kit));
    return 0;
  }
  if (!kit.found) {
    print("No kit.json at the repo root: there are no project commands to run. `/kit-adopt` writes a starter.");
    return 0;
  }
  const commands = Object.entries(kit.commands);
  const suites = Object.entries(kit.checks);
  if (commands.length === 0 && suites.length === 0) {
    print("kit.json defines no commands and no check suites.");
    return 0;
  }
  if (commands.length === 0) print("kit.json defines no commands.");
  commands.forEach(([name, value], index) => print(`${index + 1}. ${name}: \`${value}\``));
  if (suites.length === 0) return 0;
  print("");
  print("Check suites (kit.json checks), each run in order by `/core:check <suite>`:");
  suites.forEach(([name, list], index) => {
    print(`${index + 1}. ${name}:`);
    list.forEach((command, n) => print(`   ${index + 1}.${n + 1}. \`${command}\``));
  });
  return 0;
}

function printDev(root, print = console.log) {
  const kit = readKit(root);
  if (kit.error) {
    // Exit 0: /core:dev preloads this, and a non-zero exit drops the whole command.
    print(kitBrokenStop("kit dev-server", kit));
    return 0;
  }
  const port = kit.devServer?.port;
  const launch = readJson(join(root, ".claude", "launch.json"));
  const configurations = Array.isArray(launch?.configurations) ? launch.configurations : [];
  if (kit.commands.dev) print(`commands.dev: \`${kit.commands.dev}\``);
  if (!Number.isInteger(port)) {
    print("kit.json sets no devServer.port.");
    if (configurations.length > 0) {
      print(`.claude/launch.json configurations: ${configurations.map((entry) => `${entry.name} (port ${entry.port ?? "?"})`).join(", ")}`);
    }
    return 0;
  }
  const match = configurations.find((entry) => entry?.port === port);
  if (match) {
    const command = [match.runtimeExecutable, ...(match.runtimeArgs ?? [])].filter(Boolean).join(" ");
    print(`devServer.port: ${port}`);
    print(`launch configuration: name "${match.name}"${command ? `, command \`${command}\`` : ""}`);
  } else {
    print(`devServer.port: ${port}`);
    print(`No .claude/launch.json configuration has port ${port}.`);
  }
  return 0;
}

function printUpdates(root, print = console.log) {
  const { checked } = checkUpdates({ root, cacheFile: defaultCacheFile(), fresh: true });
  // What runs here: the copy sessions load, and the user copy the kit installs (S11).
  const relevant = checked.filter((item) => item.loaded || item.scope === "user");
  if (relevant.length === 0) {
    print("No kit plugins installed from a git marketplace for this project.");
    return 0;
  }
  const unread = relevant.filter((item) => item.from !== "remote" && item.from !== "pinned");
  if (unread.length > 0) {
    print(`Could not read the remote for ${[...new Set(unread.map((item) => item.marketplace))].join(", ")}; those results ${unread.some((item) => item.from === "cache") ? "come from the cache" : "are missing"}.`);
  }
  const lagging = relevant.filter((item) => item.latest !== null && item.latest !== item.installed);
  if (lagging.length === 0) {
    print(`All ${relevant.length - unread.filter((item) => item.latest === null).length} checked kit plugin install(s) match their channel's ref.`);
  }
  for (const item of lagging) {
    const copy = item.scope === "user" ? "user" : `${item.scope} copy for ${item.projectPath}`;
    print(`${item.plugin}@${item.marketplace} (${copy}${item.loaded && item.scope !== "user" ? ", loaded before the user copy" : ""}): installed ${item.installed.slice(0, 12)}, ${item.ref} is ${item.latest.slice(0, 12)}${item.from === "cache" ? " (cached)" : ""}`);
  }
  if (lagging.length > 0) print(`Update all of them (PowerShell, bash or zsh): ${combinedUpdateCommand(lagging)}`);
  const others = checked.filter((item) => !item.loaded && item.scope !== "user" && item.installed !== (item.latest ?? item.installed));
  if (others.length > 0) print(`${others.length} other project-scope cop${others.length === 1 ? "y" : "ies"} of this repository lag; \`kit installs\` lists them.`);
  return 0;
}

/** Every value of a repeatable `--flag <value>` or `--flag=<value>`. @param {string[]} args @param {string} flag */
export function optionValues(args, flag) {
  const values = [];
  args.forEach((arg, index) => {
    if (arg === flag && args[index + 1]) values.push(args[index + 1]);
    else if (arg.startsWith(`${flag}=`)) values.push(arg.slice(flag.length + 1));
  });
  return values;
}

const DOCTOR_FLAGS = new Set(["--strict", "--offline"]);
const DOCTOR_OPTIONS = ["--plugin-dir", "--plugin-root"];

/**
 * `kit doctor` arguments. An unknown argument or an option without its value is an error, so a
 * mistyped flag in CI fails the job instead of running a weaker check.
 * @param {string[]} args
 * @returns {{ strict: boolean, offline: boolean, pluginDirs: string[], pluginRoots: string[], errors: string[] }}
 */
export function parseDoctorArgs(args) {
  const errors = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (DOCTOR_FLAGS.has(arg) || DOCTOR_OPTIONS.some((flag) => arg.startsWith(`${flag}=`) && arg.length > flag.length + 1)) continue;
    if (DOCTOR_OPTIONS.includes(arg)) {
      if (args[i + 1] === undefined || args[i + 1].startsWith("--")) errors.push(`${arg} needs a path`);
      else i += 1;
      continue;
    }
    errors.push(`unknown argument ${arg}`);
  }
  return {
    strict: args.includes("--strict"),
    offline: args.includes("--offline"),
    pluginDirs: optionValues(args, "--plugin-dir"),
    pluginRoots: optionValues(args, "--plugin-root"),
    errors,
  };
}

/** `kit doctor` (and `agent-kit doctor`): exit 2 on a usage error, else the report's code. @param {string[]} args */
export function doctorCommand(args, root = projectRoot(), cwd = process.cwd()) {
  const parsed = parseDoctorArgs(args);
  const { roots, missing } = ownershipRootDirs(parsed.pluginRoots, cwd);
  for (const path of missing) parsed.errors.push(`--plugin-root ${path} holds no plugin (no .claude-plugin/plugin.json in it or in a folder directly inside it)`);
  if (parsed.errors.length > 0) {
    for (const error of parsed.errors) console.error(`kit doctor: ${error}`);
    return 2;
  }
  return runDoctor(root, { strict: parsed.strict, offline: parsed.offline, pluginDirs: parsed.pluginDirs, pluginRoots: roots, cwd });
}

/**
 * `kit release` (and `agent-kit release`) for the checkout holding the current directory, not
 * CLAUDE_PROJECT_DIR: a release is cut from the checkout the command runs in.
 * @param {string[]} args
 */
export function releaseCommand(args, root = rootFor()) {
  return runRelease(root, args);
}

/** `kit dev` (and `agent-kit dev`) for the project at the current git top level. @param {string[]} args */
export function devCommand(args, root = projectRoot()) {
  return runDev(root, args);
}

/** @param {string[]} argv */
export function main(argv) {
  const [command, ...args] = argv;
  const root = projectRoot();
  switch (command) {
    case "doctor":
      return doctorCommand(args, root);
    case "update-check":
      return printUpdates(root);
    case "update":
      return runUpdate(args);
    case "installs":
      return runInstalls(args);
    case "adopt":
      return runAdopt(root, args);
    case "inventory":
    case "drift":
      return runInventory(command, args);
    case "commands":
      return printCommands(root);
    case "dev":
      return runDev(root, args);
    case "dev-server":
      return printDev(root);
    case "release":
      return releaseCommand(args);
    case "proof":
      return runProof(rootFor() ?? root, args);
    case "tools":
      return runTools(args, { root });
    case "dotfiles":
      return runDotfiles(args);
    case "smoke-dist":
      return runSmokeDist(args);
    case "plugin":
      // The checkout the command runs in, so a worktree's change lands with its branch.
      return runPlugin(rootFor(), args);
    case undefined:
    case "help":
    case "--help":
    case "-h":
      console.log(USAGE);
      return command === undefined ? 1 : 0;
    default:
      console.error(`kit: unknown command ${command}\n\n${USAGE}`);
      return 1;
  }
}

// Run directly (`node src/kit-cli.mjs …`), as the skills and bin/kit do; the launcher in
// ~/.local/bin (launcher.mjs) imports `main` instead.
if (isDirectRun(import.meta.url)) await runCommand("kit", main);
