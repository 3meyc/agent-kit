import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { isDirectRun } from "../lib/hook-utils.mjs";
import { kitBrokenStop, readKit, rootFor } from "../lib/kit-config.mjs";
import { changelogPath, classifyCommits, clip, commitsIn, git, releaseTag, unreleasedItems } from "./evolution-log.mjs";
import { applyBump, ISO_DATE, lintPage, nextVersion, parsePage, today } from "./evolution-page.mjs";
import { PAGES, template, TEXT } from "./evolution-template.mjs";

/**
 * Evolution pages: how a project's way of working and its features grew, one page each with one
 * Mermaid flowchart (stages as subgraphs, changes as boxes) and a Sources table (`evolution` on
 * the Bash PATH, from the plugin's `bin/`):
 *
 *   evolution [status] [--since-release [<tag>] | --base <ref>]
 *                                  each page's version, last_verified and check result, and what is
 *                                  not on it yet: the changelog's `## Unreleased` lines (the triaged
 *                                  list), and the commits since the last release tag (or since the
 *                                  page's last_verified, or in <ref>..HEAD) that changed the process
 *   evolution init [--lang <xx>]... [--no-mirror]
 *                                  write the missing pages; a mirror per language the repo already
 *                                  keeps `*.<xx>.md` pages in (Ukrainian gets a translated template)
 *   evolution bump <page> [--patch] [--date YYYY-MM-DD] [--no-render]
 *                                  raise `version:` (minor, or patch), set `last_verified:`, move the
 *                                  printable link to the new version, the same in every mirror, and
 *                                  run kit.json `commands.evolutionRender` when the page links one
 *   evolution check [<page>...]    lint each page and its mirrors; exit 1 on an error
 *
 * The folder is `kit.json` `paths.evolution` (default `docs/evolution`); the pages are
 * `process-evolution.md` and `features-evolution.md`. A project switches the log on by having
 * them: with no pages every command but `init` says so and exits 0. The pages are brought up to
 * date once per release, not per session: the `kit release` dry run names a page not changed since
 * the last release, and the `evolution` skill says how to triage and write the boxes.
 *
 * `check` is a structural lint, not Mermaid's own parser (which needs a browser): an unknown
 * diagram type is reported as not checked. Exit codes: 0 fine, 1 a check error or a failed render,
 * 2 a usage error.
 */

// The parts the tests read from this file; each lives in its module.
export { applyBump, lintMermaid, lintPage, nextVersion, parsePage } from "./evolution-page.mjs";
export { changelogPath, classifyCommits, parseLog, unreleasedItems } from "./evolution-log.mjs";
export { template } from "./evolution-template.mjs";

const USAGE = `Usage: evolution [status [--since-release [<tag>] | --base <ref>] | init [--lang <xx>]... [--no-mirror] | bump <page> [--patch] [--date YYYY-MM-DD] [--no-render] | check [<page>...]]

  status    each page's version, last_verified and check result, and what is not on it yet: the
            changelog's ## Unreleased lines, and the commits that changed the process (or, with no
            Unreleased lines, shipped a feature) since the page's last_verified; --since-release
            counts from the last release tag (kit.json release.tag, else stable, else the newest
            tag; a page verified later counts from its last_verified), --base from <ref>.
            Run it before a release.
  init      write the missing pages under kit.json paths.evolution (default docs/evolution),
            with a mirror per language the repo already keeps *.<xx>.md pages in
  bump      raise the page's version (minor; --patch for a correction), set last_verified, move
            the printable link, the same in each mirror, then run commands.evolutionRender
  check     lint each page and its mirrors (front matter, diagram structure, mirror parity)

  <page> is process, features, a file name in the folder, or a repo-relative path.`;

const MIRROR = /^(.+)\.([a-z]{2}(?:-[A-Z]{2})?)\.md$/;

// ---------------------------------------------------------------------------------------------
// Files

/** @param {string} root @param {ReturnType<typeof readKit>} kit */
function folderOf(root, kit) {
  return { rel: kit.paths.evolution, abs: join(root, ...kit.paths.evolution.split("/")) };
}

/** Mirrors of `name` in `dir`: `<stem>.<lang>.md`. @param {string} dir @param {string} name */
function mirrorsOf(dir, name) {
  if (!existsSync(dir)) return [];
  const stem = name.replace(/\.md$/, "");
  return readdirSync(dir)
    .filter((file) => {
      const match = file.match(MIRROR);
      return match !== null && match[1] === stem;
    })
    .sort();
}

/** Pages in the folder: every `*.md` with a mermaid block that is not a mirror. @param {string} dir */
function pagesIn(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(".md") && !MIRROR.test(file) && /```mermaid/.test(readFileSync(join(dir, file), "utf8")))
    .sort();
}

/**
 * Resolve `process`, `features`, a file name in the folder or a repo-relative path to a page file.
 * @param {string} root @param {{ rel: string, abs: string }} folder @param {string} arg
 */
function resolvePage(root, folder, arg) {
  const candidates = [PAGES[arg] ? join(folder.abs, PAGES[arg]) : null, join(folder.abs, arg), join(folder.abs, `${arg}.md`), join(root, arg)];
  return candidates.find((file) => file && existsSync(file) && file.endsWith(".md")) ?? null;
}

/** The languages the repo keeps `*.<xx>.md` mirrors in. @param {string} root */
export function mirrorLanguages(root) {
  const out = git(["ls-files", "*.md"], root) ?? "";
  const langs = new Set();
  for (const file of out.split("\n")) {
    const match = basename(file).match(MIRROR);
    if (match && existsSync(join(root, dirname(file), `${match[1]}.md`))) langs.add(match[2]);
  }
  return [...langs].sort();
}

// ---------------------------------------------------------------------------------------------
// Commands

/** @param {string[]} args @param {string} flag */
function valueOf(args, flag) {
  const i = args.indexOf(flag);
  return i === -1 ? undefined : args[i + 1];
}

/** @param {Array<{ level: string, message: string }>} findings */
function summary(findings) {
  const errors = findings.filter((f) => f.level === "error").length;
  const warns = findings.length - errors;
  if (findings.length === 0) return "check passed";
  return [errors ? `${errors} error${errors === 1 ? "" : "s"}` : "", warns ? `${warns} warning${warns === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ");
}

/** @param {string} dir @param {string} name */
function lintFile(dir, name) {
  const mirrors = mirrorsOf(dir, name).map((file) => ({ name: file, text: readFileSync(join(dir, file), "utf8") }));
  return lintPage(readFileSync(join(dir, name), "utf8"), mirrors);
}

function noPages(folder, print) {
  print(`No evolution pages in ${folder.rel} (kit.json paths.evolution): \`evolution init\` starts them.`);
  return 0;
}

/** @param {string} root @param {ReturnType<typeof readKit>} kit @param {string[]} args @param {(line: string) => void} print */
export function cmdStatus(root, kit, args, print = console.log) {
  const folder = folderOf(root, kit);
  const present = Object.entries(PAGES).filter(([, name]) => existsSync(join(folder.abs, name)));
  if (present.length === 0) return noPages(folder, print);
  let base = valueOf(args, "--base") ?? null;
  const sinceAt = args.indexOf("--since-release");
  if (sinceAt !== -1) {
    const named = args[sinceAt + 1] && !args[sinceAt + 1].startsWith("--") ? args[sinceAt + 1] : null;
    base = named ?? releaseTag(root, kit);
    if (!base) print("No release tag yet: counting from each page's last_verified instead.");
  }
  const extra = [kit.paths.decisions];
  const changelog = changelogPath(kit);
  const changelogFile = join(root, ...changelog.split("/"));
  const items = existsSync(changelogFile) ? unreleasedItems(readFileSync(changelogFile, "utf8")) : [];
  const itemsAt = present.length + 1;
  print(`Evolution pages in ${folder.rel}${base ? `, counting from ${base}` : ""}:`);
  present.forEach(([kind, name], index) => {
    const n = index + 1;
    const text = readFileSync(join(folder.abs, name), "utf8");
    const page = parsePage(text);
    const mirrors = mirrorsOf(folder.abs, name);
    const findings = lintFile(folder.abs, name);
    const mirrorText = mirrors.length ? `; mirrors ${mirrors.join(", ")}` : "";
    const rel = `${folder.rel}/${name}`;
    const touched = base ? (spawnSync("git", ["diff", "--quiet", base, "--", rel], { cwd: root }).status === 0 ? `; unchanged since ${base}` : `; changed since ${base}`) : "";
    print(`${n}. ${name} v${page.version ?? "?"}, last verified ${page.lastVerified ?? "never"}, ${page.sourcesRows ?? 0} Sources rows${mirrorText}${touched}; ${summary(findings)}`);
    if (kind === "features" && items.length > 0) {
      // The count is of the lines listed under item `itemsAt`, which is a section number (#117).
      print(`   Its candidates are the ${items.length} ${changelog} \`## Unreleased\` line${items.length === 1 ? "" : "s"} listed under ${itemsAt}. below, not the commits.`);
      return;
    }
    const verified = page.lastVerified && ISO_DATE.test(page.lastVerified) ? page.lastVerified : undefined;
    // A page verified after the release tag already covers what came before: count from the later.
    const tagDay = base && sinceAt !== -1 ? git(["log", "-1", "--format=%ad", "--date=short", base], root)?.trim() : undefined;
    const range = base && !(verified && tagDay && verified > tagDay) ? `${base}..HEAD` : null;
    const after = range ? undefined : verified;
    if (!range && !after) {
      print(`   No usable last_verified: the commits since cannot be listed.`);
      return;
    }
    const commits = commitsIn(root, { range: range ?? undefined, after });
    if (commits === null) {
      print(`   git log failed for ${range ?? `after ${after}`}.`);
      return;
    }
    const mine = classifyCommits(commits, extra)[/** @type {"process" | "features"} */ (kind)];
    const open = mine.filter((commit) => !text.includes(commit.subject));
    const scope = range ? `in ${range}` : `after ${after}`;
    if (open.length === 0) {
      print(`   Nothing ${kind === "process" ? "changed the way of working" : "shipped a feature"} ${scope} that the page does not name.`);
      return;
    }
    print(`   ${open.length} commit${open.length === 1 ? "" : "s"} ${scope} not named on the page (a box, a line in a box, or nothing):`);
    open.slice(0, 15).forEach((commit, i) => {
      const files = kind === "process" ? ` — ${commit.files.slice(0, 3).join(", ")}${commit.files.length > 3 ? ", …" : ""}` : "";
      print(`   ${n}.${i + 1}. ${commit.date} \`${commit.subject}\`${files}`);
    });
    if (open.length > 15) print(`   and ${open.length - 15} more.`);
  });
  if (items.length > 0) {
    print(`${itemsAt}. ${changelog} \`## Unreleased\`: ${items.length} line${items.length === 1 ? "" : "s"}, the triaged list for this release. Each is a box, a line in a box, or nothing, on either page:`);
    items.forEach((item, i) => print(`   ${itemsAt}.${i + 1}. ${clip(item)}`));
  } else {
    print(`${itemsAt}. ${changelog}: no \`## Unreleased\` lines; the commits above are the only candidates.`);
  }
  const render = kit.commands.evolutionRender;
  print(render ? `Renderer: \`${render}\` (commands.evolutionRender), run by \`evolution bump\`.` : "Renderer: none (kit.json commands.evolutionRender); a page's printable version, if it links one, is not re-rendered.");
  return 0;
}

/** @param {string} root @param {ReturnType<typeof readKit>} kit @param {string[]} args @param {(line: string) => void} print */
export function cmdInit(root, kit, args, print = console.log, date = today()) {
  const folder = folderOf(root, kit);
  const asked = args.flatMap((arg, i) => (args[i - 1] === "--lang" ? [arg] : []));
  const langs = args.includes("--no-mirror") ? [] : asked.length ? asked : mirrorLanguages(root);
  mkdirSync(folder.abs, { recursive: true });
  let written = 0;
  for (const kind of /** @type {Array<"process" | "features">} */ (Object.keys(PAGES))) {
    const files = [[PAGES[kind], null], ...langs.map((lang) => [PAGES[kind].replace(/\.md$/, `.${lang}.md`), lang])];
    for (const [file, lang] of files) {
      const path = join(folder.abs, file);
      if (existsSync(path)) {
        print(`kept ${folder.rel}/${file} (already there)`);
        continue;
      }
      writeFileSync(path, template(kind, date, langs, lang));
      written += 1;
      print(`wrote ${folder.rel}/${file}${lang && !TEXT[lang] ? " (English text: translate it)" : ""}`);
    }
  }
  if (written > 0) print("Next: replace the first box with the project's real first stage and feature, then commit the pages.");
  return 0;
}

/** @param {string} root @param {ReturnType<typeof readKit>} kit @param {string[]} args @param {(line: string) => void} print */
export function cmdBump(root, kit, args, print = console.log, run = runShell) {
  const folder = folderOf(root, kit);
  const target = args.find((arg, i) => !arg.startsWith("--") && args[i - 1] !== "--date");
  if (!target) {
    console.error(`evolution bump: name a page (process, features, or a file)\n\n${USAGE}`);
    return 2;
  }
  const file = resolvePage(root, folder, target);
  if (!file) {
    console.error(`evolution bump: no page ${target} in ${folder.rel}`);
    return 2;
  }
  const date = valueOf(args, "--date") ?? today();
  if (!ISO_DATE.test(date)) {
    console.error(`evolution bump: --date ${date} is not YYYY-MM-DD`);
    return 2;
  }
  const level = args.includes("--patch") ? "patch" : "minor";
  const text = readFileSync(file, "utf8");
  const page = parsePage(text);
  let version;
  try {
    version = nextVersion(page.version ?? "", level);
  } catch (error) {
    console.error(`evolution bump: ${relative(root, file)}: ${error instanceof Error ? error.message : error}`);
    return 1;
  }
  writeFileSync(file, applyBump(text, version, date));
  const dir = dirname(file);
  const mirrors = mirrorsOf(dir, basename(file));
  for (const mirror of mirrors) {
    const path = join(dir, mirror);
    writeFileSync(path, applyBump(readFileSync(path, "utf8"), version, date));
  }
  const rel = relative(root, file).split("\\").join("/");
  print(`${rel}: v${page.version} → v${version}, last_verified ${date}${mirrors.length ? `; the same in ${mirrors.join(", ")}` : ""}.`);
  if (args.includes("--no-render")) return 0;
  const render = kit.commands.evolutionRender;
  if (!render) {
    if (page.printable.length > 0) print(`Printable version not rendered: kit.json sets no commands.evolutionRender. The link now names v${version}; render it with the project's own renderer, or report it as not rendered.`);
    return 0;
  }
  const quoted = `"${rel.replace(/(["\\$`])/g, "\\$1")}"`;
  const command = render.includes("{page}") ? render.replaceAll("{page}", quoted) : `${render} ${quoted}`;
  const status = run(command, root);
  if (status !== 0) {
    print(`Render failed (exit ${status}): \`${command}\`. The printable version is not current.`);
    return 1;
  }
  print(`Rendered: \`${command}\`.`);
  return 0;
}

/** @param {string} command @param {string} cwd */
function runShell(command, cwd) {
  return spawnSync(command, { cwd, shell: true, stdio: "inherit" }).status ?? 1;
}

/** @param {string} root @param {ReturnType<typeof readKit>} kit @param {string[]} args @param {(line: string) => void} print */
export function cmdCheck(root, kit, args, print = console.log) {
  const folder = folderOf(root, kit);
  const named = args.filter((arg) => !arg.startsWith("--"));
  const files = named.length ? named.map((arg) => resolvePage(root, folder, arg)) : pagesIn(folder.abs).map((name) => join(folder.abs, name));
  if (named.length) {
    const missing = named.filter((_, i) => !files[i]);
    if (missing.length) {
      console.error(`evolution check: no page ${missing.join(", ")} in ${folder.rel}`);
      return 2;
    }
  }
  if (files.length === 0) return noPages(folder, print);
  let errors = 0;
  files.forEach((file, index) => {
    const findings = lintFile(dirname(/** @type {string} */ (file)), basename(/** @type {string} */ (file)));
    errors += findings.filter((f) => f.level === "error").length;
    print(`${index + 1}. ${relative(root, /** @type {string} */ (file)).split("\\").join("/")}: ${summary(findings)}`);
    findings.forEach((finding, i) => print(`   ${index + 1}.${i + 1}. ${finding.level === "error" ? "ERROR" : "WARN"} ${finding.message}`));
  });
  return errors > 0 ? 1 : 0;
}

/** @param {string[]} argv @param {string} [cwd] */
export function main(argv, cwd = process.cwd()) {
  const [command = "status", ...args] = argv;
  if (command === "--help" || command === "-h" || command === "help") {
    console.log(USAGE);
    return 0;
  }
  const root = rootFor(cwd);
  const kit = readKit(root);
  if (kit.error) {
    // `init` and `bump` write pages and run the renderer: on the defaults they would write into
    // another folder and render nothing, so they stop; `status` and `check` only read (#119).
    if (command === "init" || command === "bump") {
      console.error(kitBrokenStop("evolution", kit));
      return 1;
    }
    console.error(`evolution: ${kit.error}; read the default paths.`);
  }
  switch (command) {
    case "status":
      return cmdStatus(root, kit, args);
    case "init":
      return cmdInit(root, kit, args);
    case "bump":
      return cmdBump(root, kit, args);
    case "check":
      return cmdCheck(root, kit, args);
    default:
      console.error(`evolution: unknown command ${command}\n\n${USAGE}`);
      return 2;
  }
}

if (isDirectRun(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
