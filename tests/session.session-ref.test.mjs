// The closing commands share their procedures through `references/closing.md`, printed by
// `session-ref` from a `!` line when each command loads. These tests keep the names, the headings
// and the commands' load lines in step, and keep commands from citing each other by section number.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { main, preamble, render, section, SECTIONS } from "../plugins/session/scripts/session-ref.mjs";
import { loadedCommand, REF_LINE } from "./session/loaded-command.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const commands = readdirSync(new URL("../plugins/session/commands/", import.meta.url)).filter((f) => f.endsWith(".md"));

test("every name resolves to a heading and every heading of a reference has a name", () => {
  for (const [name, [file, heading]] of Object.entries(SECTIONS)) {
    assert.ok(section(read(`plugins/session/${file}`), heading), `${name}: no "## ${heading}" in ${file}`);
  }
  const named = new Set(Object.values(SECTIONS).map(([file, heading]) => `${file}#${heading}`));
  for (const file of new Set(Object.values(SECTIONS).map(([f]) => f))) {
    const headings = [...read(`plugins/session/${file}`).matchAll(/^## (.+)$/gm)].map((m) => `${file}#${m[1]}`);
    assert.deepEqual(headings.filter((h) => !named.has(h)), []);
  }
});

/** Every text file of the session plugin but its vendored lib/. */
function pluginFiles(dir = "plugins/session") {
  const out = [];
  for (const entry of readdirSync(new URL(`../${dir}/`, import.meta.url), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name !== "lib") out.push(...pluginFiles(path));
    } else if (/\.(md|mjs|json)$/.test(entry.name)) out.push(path);
  }
  return out;
}

test("a desktop-app tool is named in full only on the host tools page", () => {
  const page = read("plugins/session/references/host-tools.md");
  const listed = new Set([...page.matchAll(/`(mcp__[A-Za-z_]+)`/g)].map((m) => m[1]));
  for (const path of pluginFiles()) {
    for (const [name] of read(path).matchAll(/mcp__[A-Za-z_]+/g)) assert.ok(listed.has(name), `${path}: ${name} is not on the host tools page`);
  }
  // The commands and the closing procedures use short names only, so a rename is fixed on the page.
  for (const file of commands) assert.doesNotMatch(read(`plugins/session/commands/${file}`), /mcp__/, file);
  assert.doesNotMatch(read("plugins/session/references/closing.md"), /mcp__/);
  // A command that calls a host tool loads the page.
  const shortNames = [...page.matchAll(/^\| \d+ \| `([a-z_]+)` \|/gm)].map((m) => m[1]);
  assert.ok(shortNames.includes("sync_with_base_branch") && shortNames.length >= 9);
  for (const name of ["close-out", "close-siblings", "backlog", "ui-fixes"]) {
    assert.match(read(`plugins/session/commands/${name}.md`), /session-ref\.mjs [^`]*\btools\b/, name);
  }
  assert.match(page, /\| `sync_with_base_branch` \| unverified \|/);
});

test("a section ends at the next heading and keeps the asked order", () => {
  const text = "# T\n\n## A\n\none\n\n## B\n\ntwo\n";
  assert.equal(section(text, "A"), "## A\n\none");
  assert.equal(section(text, "B"), "## B\n\ntwo");
  assert.equal(section(text, "C"), null);
  const { text: out } = render(["triage", "child"]);
  assert.ok(out.indexOf("## Triage") < out.indexOf("## Child or top-level"));
});

test("the reference's definitions print once, before its first section", () => {
  assert.equal(preamble("# T\n\nDefs here.\n\n## A\n\none\n"), "Defs here.");
  assert.equal(preamble("# T\n\n## A\n"), null);
  const text = render(["landing", "triage", "tools"]).text.replace(/[ \n]+/g, " ");
  const defs = text.indexOf("`<base>` is the branch the work lands on");
  assert.ok(defs >= 0 && defs < text.indexOf("## Landing"), "definitions come first");
  assert.equal(text.split("`<base>` is the branch the work lands on").length, 2, "printed once");
  assert.doesNotMatch(render(["landing"]).text, /^# /m);
});

test("an unknown name exits 2 and names the known ones", () => {
  const err = [];
  assert.equal(main(["landing", "nope"], { out: () => {}, err: (s) => err.push(s) }), 2);
  assert.match(err.join(""), /unknown section nope; known: child, landing/);
  const out = [];
  assert.equal(main(["--list"], { out: (s) => out.push(s) }), 0);
  assert.match(out.join(""), /close-list/);
});

test("each command's load line names known sections and is pre-approved", () => {
  let lines = 0;
  for (const file of commands) {
    const text = read(`plugins/session/commands/${file}`);
    for (const match of text.matchAll(REF_LINE)) {
      lines += 1;
      for (const name of match[1].trim().split(/\s+/)) assert.ok(Object.hasOwn(SECTIONS, name), `${file}: ${name}`);
      assert.match(text, /allowed-tools:.*Bash\(node \$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/session-ref\.mjs:\*\)/, file);
    }
  }
  assert.ok(lines >= 4, "close-out, close-siblings, backlog and ui-fixes load the reference");
});

test("every shared section a command cites is one it prints", () => {
  // Cited the way the commands and sections cite each other: "(Name", "by Name", "as Name says".
  const defs = preamble(read("plugins/session/references/closing.md")).replace(/\s+/g, " ");
  for (const file of commands) {
    const name = file.replace(/\.md$/, "");
    const raw = read(`plugins/session/commands/${file}`);
    const printed = new Set([...raw.matchAll(REF_LINE)].flatMap((m) => m[1].trim().split(/\s+/)));
    const text = loadedCommand(name).replace(/\s+/g, " ").replace(defs, "");
    for (const [key, [, heading]] of Object.entries(SECTIONS)) {
      if (printed.has(key)) continue;
      const cite = new RegExp(`\\((${heading})[,)]|\\bby ${heading}\\b|\\bas ${heading} says|\\b${heading} \\(below\\)|\\(${heading}, (item|step)`);
      assert.doesNotMatch(text, cite, `${file} cites ${heading} without printing ${key}`);
    }
  }
});

test("no command or reference cites another command by section number", () => {
  const cite = /`\/(close-out|close-siblings|backlog|handoff|ui-fixes|git)`[^`\n]{0,3}§/;
  for (const file of commands) assert.doesNotMatch(read(`plugins/session/commands/${file}`), cite, file);
  assert.doesNotMatch(read("plugins/session/references/closing.md"), /§/);
});
