/**
 * `node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ref.mjs <name>…`: prints the named sections of the
 * plugin's shared references, in the order asked. The closing commands (`/close-out`,
 * `/close-siblings`, `/backlog`, `/ui-fixes`) call it from a `!` line, so each loads only the
 * procedures it follows and every procedure is written once. The plugin folder lies outside the
 * project, where a file read asks for permission each time; a `!` line does not.
 * Exit 2 on an unknown name, with the known ones; `--list` prints the names.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDirectRun } from "../lib/hook-utils.mjs";

const PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url));

/** Each name: the reference file and the `## ` heading of its section there. */
export const SECTIONS = Object.freeze({
  child: ["references/closing.md", "Child or top-level"],
  landing: ["references/closing.md", "Landing"],
  push: ["references/closing.md", "Push"],
  ci: ["references/closing.md", "CI wait"],
  "close-list": ["references/closing.md", "Close list"],
  triage: ["references/closing.md", "Triage"],
  "backlog-file": ["references/closing.md", "Backlog file"],
  sessions: ["references/closing.md", "Follow-up sessions"],
  together: ["references/closing.md", "Working together"],
  tools: ["references/host-tools.md", "Host tools"],
});

/** The `## <heading>` section of `text`, heading included, up to the next `## ` line. */
export function section(text, heading) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line === `## ${heading}`);
  if (start < 0) return null;
  let end = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  if (end < 0) end = lines.length;
  while (end > start + 1 && lines[end - 1].trim() === "") end -= 1;
  return lines.slice(start, end).join("\n");
}

/**
 * The text between a file's `# ` title and its first `## ` heading: the definitions every section
 * of that file uses (`<base>`, "the report"), printed once before its first section. Null when empty.
 */
export function preamble(text) {
  const lines = text.split("\n");
  const first = lines.findIndex((line) => line.startsWith("## "));
  const body = lines
    .slice(0, first < 0 ? lines.length : first)
    .filter((line) => !line.startsWith("# "))
    .join("\n")
    .trim();
  return body || null;
}

/** @param {string[]} names @param {string} [root] @returns {{ text: string, unknown: string[], missing: string[] }} */
export function render(names, root = PLUGIN_ROOT) {
  const unknown = names.filter((name) => !Object.hasOwn(SECTIONS, name));
  const missing = [];
  const parts = [];
  const introduced = new Set();
  for (const name of names) {
    if (!Object.hasOwn(SECTIONS, name)) continue;
    const [file, heading] = SECTIONS[name];
    const text = readFileSync(join(root, file), "utf8");
    const body = section(text, heading);
    if (body === null) {
      missing.push(name);
      continue;
    }
    if (!introduced.has(file)) {
      introduced.add(file);
      const intro = preamble(text);
      if (intro) parts.push(intro);
    }
    parts.push(body);
  }
  return { text: parts.join("\n\n"), unknown, missing };
}

/** @param {string[]} argv @param {{ root?: string, out?: (s: string) => void, err?: (s: string) => void }} [opts] */
export function main(argv, { root = PLUGIN_ROOT, out = console.log, err = console.error } = {}) {
  if (argv.includes("--list") || argv.length === 0) {
    out(Object.keys(SECTIONS).join("\n"));
    return argv.length === 0 ? 2 : 0;
  }
  const { text, unknown, missing } = render(argv, root);
  if (unknown.length) {
    err(`session-ref: unknown section ${unknown.join(", ")}; known: ${Object.keys(SECTIONS).join(", ")}`);
    return 2;
  }
  if (missing.length) {
    err(`session-ref: no heading for ${missing.join(", ")} in the reference file`);
    return 2;
  }
  out(text);
  return 0;
}

if (isDirectRun(import.meta.url)) process.exitCode = main(process.argv.slice(2));
