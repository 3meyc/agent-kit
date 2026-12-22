// Core's always-on rules stay short: each rule is one line, the detail lives in a skill it names
// (A6.1), and what a hook enforces is not repeated in prose (A6.6).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const rules = read("plugins/core/rules/always-on.md");
const limits = read("plugins/core/skills/kit-limits/SKILL.md");
const chat = (n) => rules.split("\n").find((line) => line.startsWith(`${n}. `) && rules.indexOf(line) < rules.indexOf("## Shell"));

test("the always-on rules stay near 4,000 characters, the detail in core:kit-limits", () => {
  assert.ok([...rules.trim()].length <= 4200, `always-on.md is ${[...rules.trim()].length} characters`);
  assert.match(rules, /`core:kit-limits`/);
  for (const heading of ["## When a tool refuses", "## Known limits", "## Per-shell pitfalls", "## Handing commands to the user"]) {
    assert.ok(limits.includes(heading), heading);
  }
  assert.match(limits, /`\/dev\/null` parses as `C:\\dev\\null`/);
});

test("chat rule 7 holds text meant for a file in a fenced block, never a quote (#104)", () => {
  const rule = chat(7);
  assert.ok([...rule].length <= 630, "no longer than before");
  assert.match(rule, /text meant for a file, tagged with its language and exactly as it lands, never in a `>` quote/);
  assert.match(rule, /\(force push, history rewrite, reset, deletion, release, publish\) is named in prose, never behind a Run button/);
  assert.match(rule, /split where the user must read a result first/);
  assert.match(limits, /Chat rule 4's "about three lines" is about quoting sources, not this/);
});

test("chat rule 1 replies in the user's language, as the styles do", () => {
  assert.match(chat(1), /Reply in the language of the user's latest message, English when unclear/);
  assert.match(chat(1), /their output style/);
  assert.doesNotMatch(rules, /English in chat by default/);
});

test("no prose copy of what shell-guard enforces", () => {
  for (const rel of [
    "plugins/core/rules/always-on.md",
    "plugins/sdlc/agents/verifier.md",
    "plugins/sdlc/references/verification.md",
    "plugins/session/commands/close-siblings.md",
    "plugins/session/commands/close-out.md",
    "plugins/session/agents/git-ops.md",
  ]) {
    assert.doesNotMatch(read(rel), /never `?pkill|Never stop a process by name|[Nn]ever force\b|never forced\. A button|report the line, never force/, rel);
  }
});

test("the repo audit forks into the read-only core:repo-auditor", () => {
  assert.match(read("plugins/core/skills/repo-audit/SKILL.md"), /^agent: core:repo-auditor$/m);
  const auditor = read("plugins/core/agents/repo-auditor.md");
  assert.match(auditor, /^tools: Bash, Read, Grep, Glob$/m);
  assert.doesNotMatch(auditor, /^tools:.*\b(Edit|Write|NotebookEdit)\b/m);
});
