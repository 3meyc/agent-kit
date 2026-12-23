#!/usr/bin/env node
// `agent-kit <command>`: the kit commands a git hook or CI job needs where Claude Code's plugin
// `bin/` folders are not on PATH. A project adds this repo as a dev dependency
// (`github:3meyc/agent-kit#<ref>`) and calls, for example, `agent-kit ledger-scan-secrets` from
// lefthook. Each command runs the same script the plugin ships, so both stay one implementation.
// `agent-kit doctor --strict` runs in CI with no Claude Code and no installed plugins: it reads
// ownership from the plugin folders in this package and from each `--plugin-root`.
import { devCommand, doctorCommand, releaseCommand } from "../plugins/core/src/kit-cli.mjs";
import { runDotfiles } from "../plugins/core/src/dotfiles.mjs";
import { runProof } from "../plugins/core/src/proof.mjs";
import { rootFor } from "../plugins/core/lib/kit-config.mjs";
import { runSmokeDist } from "../plugins/core/src/smoke-dist.mjs";
import { runTools } from "../plugins/core/src/tools.mjs";
import { main as scanLedgerSecrets } from "../plugins/session/scripts/scan-ledger-secrets.mjs";

const USAGE = `Usage: agent-kit <command>

  doctor [--strict] [--offline] [--plugin-root <path>]... [--plugin-dir <path>]...
        The core plugin's \`kit doctor\` for the repo at the current git top level. --strict judges
        repo state only (kit.json against the schema, the needed plugins enabled and their
        marketplaces declared in .claude/settings.json, no copy of a kit-owned file) and exits 1
        on a finding; installed versions and install scopes never fail it. --offline skips the
        remote version check. --plugin-root adds a plugin folder, or a folder of plugin folders,
        to read kit-owned files from (an overlay's plugins); repeatable.
  release [--yes] [--summary <text>] [--summary-<lang> <text>]
        The core plugin's \`kit release\` for a kit repo (the git checkout holding the current
        directory): moves ## Unreleased (or adds a release-table row), runs the check, commits
        chore(release): <nth> stable release, pushes, moves the stable tag and reads the remote
        back. A dry run unless --yes. kit.json release sets the notes, the check and an overlay's
        base-kit release (docs/changing.md, Releasing).
  proof [<ref>] [--run [--all]]
        The core plugin's \`kit proof\`: which OSes the commit is proven on, one line per OS in
        kit.json osProof.want (hosted CI, a passing local check recorded for its tree, or
        unproven); exit 1 while one is unproven. --run runs the project's check on this machine
        and records it when it passes on a clean tree: the machine a developer works on is the
        runner for its own OS. Its exit is the check's; an OS still waiting for its proof is only
        named, and --all fails on it too.
  dev [--checkout <marketplace>=<path>]... [--config <file>] [--run] [-- <claude args>]
        The core plugin's \`kit dev\` for the project at the current git top level: prints the
        \`claude --plugin-dir …\` command that loads its enabled kit plugins, and their
        dependencies, from local kit checkouts (~/.config/agent-kit/checkouts.json, or
        --checkout); --run starts it. Warns on a dirty checkout, one off its base branch, and a
        plugin with no checkout (docs/changing.md, step 3).
  tools [--yes] [--check] [--dry-run] [--only rtk,codegraph] [--index | --no-index]
        The core plugin's \`kit tools\`: install rtk, CodeGraph, Fallow and ripgrep at the kit's pins, asking
        before each (Y by default; --yes for all), clear old copies of them and stale plugin copies,
        and offer codegraph init for the repo. --check only reports tools off their pin.
  dotfiles <init | apply | check> [--dir <folder>] [--dry-run] [--copy]
        The core plugin's \`kit dotfiles\`: keep ~/.claude settings, CLAUDE.md and your skills,
        agents and commands in a private folder you push as your own repo. init seeds it from this
        machine, apply links it onto this one, check reports each path and scans the folder for
        secrets and machine-local paths. The folder is --dir, else KIT_DOTFILES, else
        ~/.claude-dotfiles.
  smoke-dist [--no-build] [<folder>]
        The core plugin's \`kit smoke-dist\`, for a browser extension's package.json script: runs
        kit.json commands.build, copies paths.dist into paths.smokeDist (default smoke-dist/) in
        the main checkout, the one folder Chrome loads unpacked for every worktree, and stamps the
        copied manifest's description with the checkout and the build time.
  ledger-scan-secrets [<path>...]
        Fail when a staged ledger record holds secret-shaped text (session plugin's scanner).
        Without paths: the staged files in kit.json paths.ledger.`;

/** @type {Record<string, (args: string[]) => number | Promise<number>>} */
const COMMANDS = {
  doctor: (args) => doctorCommand(args),
  release: (args) => releaseCommand(args),
  proof: (args) => runProof(rootFor() ?? process.cwd(), args),
  dev: (args) => devCommand(args),
  tools: (args) => runTools(args, { root: process.cwd() }),
  dotfiles: (args) => runDotfiles(args),
  "smoke-dist": (args) => runSmokeDist(args),
  "ledger-scan-secrets": (args) => scanLedgerSecrets(args),
};

const [command, ...args] = process.argv.slice(2);
if (command && Object.hasOwn(COMMANDS, command)) {
  process.exitCode = await COMMANDS[command](args);
} else if (command === undefined || command === "help" || command === "--help" || command === "-h") {
  console.log(USAGE);
  process.exitCode = command === undefined ? 1 : 0;
} else {
  console.error(`agent-kit: unknown command ${command}\n\n${USAGE}`);
  process.exitCode = 1;
}
