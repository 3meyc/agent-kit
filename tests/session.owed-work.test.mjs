// What counts as owed work: a check only the user can make never becomes a `## Next` item or a
// triage row, and the triage has three verdicts. The skills are prose, so the test pins their words.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildPrompt } from "../plugins/session/scripts/ledger-summarize.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\s+/g, " ");
const command = (name) => read(`plugins/session/commands/${name}.md`);

test("a check only the user can make is said once and never written as owed work", () => {
  assert.match(command("handoff"), /Two things are never Next items\. A \*\*check only the user can make\*\*/);
  assert.match(command("backlog"), /A check only the user can make .* is never a new row/);
  assert.match(command("close-out"), /`Not run, yours to check: <check>; <check>`, and nothing writes them to `## Next`/);
  assert.match(buildPrompt([], []).replace(/\s+/g, " "), /Never a check only the user can make/);
});

test("Open is the row Claude has no verdict for, and an old hand check is proposed Drop", () => {
  const backlog = command("backlog");
  assert.match(backlog, /`☑︎ Keep, done here`, `□ Open`, `↓ Defer`, `☒︎ Drop`/);
  assert.match(backlog, /\*\*Open\*\* when Claude has no verdict/);
  assert.match(backlog, /given, or a check only the user can make/);
  assert.doesNotMatch(backlog, /Open\*\* for a check only the user can make/);
  for (const text of [command("close-siblings"), read("plugins/core/rules/always-on.md"), read("plugins/session/README.md")]) {
    assert.match(text, /Keep, (□ )?Open/);
  }
});
