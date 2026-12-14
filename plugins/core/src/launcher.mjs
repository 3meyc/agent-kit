// The `kit` launcher `kit tools` offers for the user's own terminal (#76). Plugin `bin/` folders
// are on the PATH of Claude Code's Bash tool only, and the plugin's own path changes with every
// update, so the launcher holds no path: each run it reads Claude Code's install registry
// (`<config>/plugins/installed_plugins.json`), takes the core plugin installed at user scope
// (`core@agent-kit` first, then any other `core@…`), and runs that copy's `kit`. It goes beside
// the other tools `kit tools` places, in ~/.local/bin: `kit` (a node script) on macOS and Linux,
// `kit.cmd` and the script it calls, `kit.cjs`, on Windows. A file there without the launcher's
// mark is someone else's `kit` and is never overwritten.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";

/** The line that marks a file as the kit's launcher, so `kit tools` may rewrite it. */
export const LAUNCHER_MARK = "agent-kit launcher, written by `kit tools`";

/** The script: CommonJS, so it runs as an extensionless file under any parent package.json. */
const SCRIPT = `#!/usr/bin/env node
// ${LAUNCHER_MARK}; it rewrites this file, so edit nothing here.
// Runs the \`kit\` of the core plugin Claude Code installed at user scope, read from its install
// registry on every run, so this command keeps working across plugin updates.
const { existsSync, readFileSync } = require("node:fs");
const { homedir } = require("node:os");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");

const config = process.env.CLAUDE_CONFIG_DIR ? resolve(process.env.CLAUDE_CONFIG_DIR) : join(homedir(), ".claude");
let installs = {};
try {
  installs = JSON.parse(readFileSync(join(config, "plugins", "installed_plugins.json"), "utf8")).plugins || {};
} catch {}
const keys = Object.keys(installs)
  .filter((key) => key.startsWith("core@"))
  .sort((a, b) => Number(b === "core@agent-kit") - Number(a === "core@agent-kit"));
let cli = null;
for (const key of keys) {
  for (const entry of [].concat(installs[key])) {
    const path = entry && entry.scope === "user" && entry.installPath ? join(entry.installPath, "src", "kit-cli.mjs") : null;
    if (!cli && path && existsSync(path)) cli = path;
  }
}
if (!cli) {
  console.error("kit: no core plugin installed at user scope; install it with: claude plugin install core@agent-kit --scope user");
  process.exit(1);
}
import(pathToFileURL(cli).href)
  .then((module) => module.main(process.argv.slice(2)))
  .then(
    (code) => {
      process.exitCode = typeof code === "number" ? code : 0;
    },
    (error) => {
      console.error(\`kit: \${error instanceof Error ? error.message : error}\`);
      process.exitCode = 1;
    },
  );
`;

/**
 * The launcher's files for a platform: name, text, and whether it must be executable. Pure.
 * @param {string} [platform] @returns {Array<{ name: string, text: string, executable: boolean }>}
 */
export function launcherFiles(platform = process.platform) {
  if (platform !== "win32") return [{ name: "kit", text: SCRIPT, executable: true }];
  return [
    { name: "kit.cmd", text: `@rem ${LAUNCHER_MARK}\r\n@node "%~dp0kit.cjs" %*\r\n`, executable: false },
    { name: "kit.cjs", text: SCRIPT, executable: false },
  ];
}

/**
 * What installing the launcher into `dir` would do: `keep` (it is there as written), `write`
 * (missing or an older launcher), or `foreign` (a `kit` there that the kit did not write, named in
 * `detail`). Reads only. @param {string} dir @param {string} [platform]
 * `missing` tells a launcher never written from an older one; `foreign` is the other `kit`'s path
 * and `fingerprint` a short hash of its text, so a note about it can be said once per version.
 * @returns {{ action: "keep" | "write" | "foreign", detail: string, files: ReturnType<typeof launcherFiles>, missing: boolean, foreign: string | null, fingerprint: string | null }}
 */
export function launcherPlan(dir, platform = process.platform) {
  const files = launcherFiles(platform);
  const paths = files.map((file) => join(dir, file.name));
  const missing = !paths.some((path) => existsSync(path));
  const foreign = paths.find((path) => existsSync(path) && !readFileSync(path, "utf8").includes(LAUNCHER_MARK)) ?? null;
  const base = { files, missing, foreign, fingerprint: null };
  if (foreign) {
    const fingerprint = createHash("sha1").update(readFileSync(foreign)).digest("hex").slice(0, 12);
    return { ...base, action: "foreign", detail: `${foreign} is not the kit's launcher; remove it to let kit tools write one`, fingerprint };
  }
  const same = files.every((file, i) => existsSync(paths[i]) && readFileSync(paths[i], "utf8") === file.text);
  if (same) return { ...base, action: "keep", detail: `${paths[0]} runs the user-scope core plugin's kit` };
  return { ...base, action: "write", detail: `${paths[0]}, so kit runs in your own terminal` };
}

/** Write the launcher's files into `dir`. @param {string} dir @param {ReturnType<typeof launcherFiles>} files */
export function writeLauncher(dir, files) {
  mkdirSync(dir, { recursive: true });
  for (const file of files) {
    const path = join(dir, file.name);
    writeFileSync(path, file.text);
    if (file.executable) chmodSync(path, 0o755);
  }
}

/** Whether `dir` is on the PATH. Pure. @param {string} dir @param {string} [path] @param {string} [platform] */
export function onPath(dir, path = process.env.PATH ?? "", platform = process.platform) {
  const norm = (entry) => (platform === "win32" ? resolve(entry).toLowerCase() : resolve(entry));
  return path.split(delimiter).filter(Boolean).some((entry) => norm(entry) === norm(dir));
}
