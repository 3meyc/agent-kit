// The closing commands share their procedures through `references/closing.md`, printed by
// `session-ref` from a `!` line when each command loads. These tests keep the names, the headings
// and the commands' load lines in step, and keep commands from citing each other by section number.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { main, render, section, SECTIONS } from "../plugins/session/scripts/session-ref.mjs";
import { REF_LINE } from "./session/loaded-command.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const commands = readdirSync(new URL("../plugins/session/commands/", import.meta.url)).filter((f) => f.endsWith(".md"));

test("every name resolves to a heading and every heading of the reference has a name", () => {
  const reference = read("plugins/session/references/closing.md");
  for (const [name, [file, heading]] of Object.entries(SECTIONS)) {
    assert.equal(file, "references/closing.md", name);
    assert.ok(section(reference, heading), `${name}: no "## ${heading}"`);
  }
  const headings = [...reference.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  const named = new Set(Object.values(SECTIONS).map(([, heading]) => heading));
  assert.deepEqual(headings.filter((h) => !named.has(h)), []);
});

test("a section ends at the next heading and keeps the asked order", () => {
  const text = "# T\n\n## A\n\none\n\n## B\n\ntwo\n";
  assert.equal(section(text, "A"), "## A\n\none");
  assert.equal(section(text, "B"), "## B\n\ntwo");
  assert.equal(section(text, "C"), null);
  const { text: out } = render(["triage", "child"]);
  assert.ok(out.indexOf("## Triage") < out.indexOf("## Child or top-level"));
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

test("no command or reference cites another command by section number", () => {
  const cite = /`\/(close-out|close-siblings|backlog|handoff|ui-fixes|git)`[^`\n]{0,3}§/;
  for (const file of commands) assert.doesNotMatch(read(`plugins/session/commands/${file}`), cite, file);
  assert.doesNotMatch(read("plugins/session/references/closing.md"), /§/);
});
