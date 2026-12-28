// What counts as owed work: a check only the user can make never becomes a `## Next` item or a
// triage row, and the triage has three verdicts. The skills are prose, so the test pins their words.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildPrompt } from "../plugins/session/scripts/ledger-summarize.mjs";
import { loadedCommand } from "./session/loaded-command.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\s+/g, " ");
// What the agent reads when the command loads: its text with the shared procedures it prints.
const command = (name) => loadedCommand(name).replace(/\s+/g, " ");

test("a check only the user can make is said once and never written as owed work", () => {
  assert.match(command("handoff"), /Two things are never Next items\. A \*\*check only the user can make\*\*/);
  assert.match(command("backlog"), /A check only the user can make .* is never a new row/);
  assert.match(command("close-out"), /`Not run, yours to check: <check>; <check>`, and nothing writes them to `## Next`/);
  assert.match(buildPrompt([], []).replace(/\s+/g, " "), /Never a check only the user can make/);
});

test("one Next column with four values replaces Lane and Verdict (#124), and an old hand check is proposed Drop", () => {
  const backlog = command("backlog");
  assert.match(backlog, /`☑︎ Right now: here`/);
  assert.match(backlog, /`↓ To issue: <owner\/repo>`, `↓ To backlog`, or either with `, not before <date>: <reason>`/);
  assert.match(backlog, /`□ Decision\? <proposed pick>`/);
  assert.match(backlog, /`☒︎ Drop: <reason>`/);
  assert.match(backlog, /The markers live in the Next cell only/);
  assert.match(backlog, /given, or a check only the user can make/);
  const texts = {
    backlog,
    "close-out": command("close-out"),
    "close-siblings": command("close-siblings"),
    handoff: command("handoff"),
    "always-on": read("plugins/core/rules/always-on.md"),
    "session README": read("plugins/session/README.md"),
    "session README uk": read("plugins/session/README.uk.md"),
    using: read("docs/using.md"),
    "using uk": read("docs/using.uk.md"),
  };
  for (const [name, text] of Object.entries(texts)) {
    assert.doesNotMatch(text, /☑︎ Keep|↓ Defer|Verdict cell|Lane cell|three lanes|\bDo now\b|\bDecide rows?\b|`do now: |\blog: backlog\b/, name);
  }
  for (const name of ["close-siblings", "always-on", "session README"]) {
    assert.match(texts[name], /☑︎ Right now, ↓ To issue/, name);
  }
});

test("the triage gives every row its Next, and leaves nothing in ## Next", () => {
  const backlog = command("backlog");
  assert.match(backlog, /\*\*Right now\*\* when it is clear what to do/);
  assert.match(backlog, /\*\*To issue\*\* or \*\*To backlog\*\* when it is real and clear but not for now/);
  assert.match(backlog, /\*\*Decision\?\*\* when it needs the user/);
  assert.match(backlog, /`deferred` with that date as Until/);
  assert.match(backlog, /after it, no triaged item waits in `## Next`/);
  // A due row is asked about again, never removed for its date.
  assert.match(backlog, /It is never removed for being due/);
  assert.doesNotMatch(backlog, /was not needed/);
  // Kept and Do-now sessions start on the answer; a proposal card could expire unseen.
  const closeOut = command("close-out");
  assert.match(closeOut, /they are started, not proposed/);
  assert.match(closeOut, /`initiation: "user_asked"`/);
  assert.doesNotMatch(closeOut, /`initiation: "own_initiative"`/);
});

test("a build session gets its own model and effort; a design session and a fork keep the parent's (#96)", () => {
  for (const name of ["close-out", "close-siblings", "backlog", "ui-fixes"]) {
    const text = command(name);
    assert.match(text, /`model` from `kit\.json` `closeOut\.sessionModel` \(default `opus`/, name);
    assert.match(text, /`effort` from `closeOut\.sessionEffort` \(default `high`\)/, name);
    assert.match(text, /a \*\*fork\*\* always runs on this session's model/, name);
    assert.match(text, /This session runs on <model> at <effort> effort; say so in your first reply\./, name);
  }
  assert.match(command("ui-fixes"), /`model` and `effort` of a build session/);
});

test("a sub-session's brief names its landing and owner, and added scope goes back before it lands (#115)", () => {
  for (const name of ["close-out", "close-siblings", "backlog", "ui-fixes"]) {
    const text = command(name);
    assert.match(text, /`Lands on <branch>, owned by <session>\.`/, name);
    assert.match(text, /`Back to <session>, not decided here:/, name);
    assert.match(text, /comes back to the owning session for a fresh check/, name);
  }
  assert.match(command("ui-fixes"), /Lands on <base>, owned by <this session, linked>\./);
  // A4.5: messages inside a session's family need no ask; every other action still does.
  for (const name of ["close-out", "close-siblings", "backlog"]) {
    assert.match(command(name), /`Report to <session> with a message when done or blocked; do not ask the user first\.`/, name);
    assert.match(command(name), /landing, pushing, archiving, closing issues and every other\s+action still need the user's word/, name);
  }
  assert.match(command("ui-fixes"), /Report to <this session> with a message when done or blocked; do not ask the user first\./);
  assert.match(command("backlog"), /then the\s+`Lands on <base>, owned by <session>\.`, `Back to <session>, not decided here: …` and\s+`Report to <session> with a message …` lines/);
  assert.match(command("close-out"), /scope `added after the brief` \(Follow-up sessions, item 5\), commits but does not land/);
  assert.match(command("close-out"), /offers no landing button: the first is "Commit and hand back"/);
  assert.match(command("close-out"), /§ 2 step 4 does not archive it/);
  assert.match(command("close-siblings"), /`added after the brief` \(Follow-up sessions, item 5\) is checked here against this session's charter/);
});

test("Working together holds as many items as the session has, or none (#95)", () => {
  for (const name of ["close-out", "close-siblings"]) {
    const text = command(name);
    assert.match(text, /no fixed number of items, `W1` … `Wn`/, name);
    assert.match(text, /never one added to fill a slot or cut to fit one/, name);
    assert.doesNotMatch(text, /at most two items|`W1` and `W2`/, name);
  }
});

test("Working together comes after the opening paragraphs, before the lists and tables", () => {
  for (const name of ["close-out", "close-siblings"]) {
    const text = command(name);
    assert.match(text, /comes right after the reply's opening paragraphs and before every list and table/, name);
    assert.doesNotMatch(text, /the report ends with Working together|closes the resume, unless|right before this question/, name);
  }
  assert.match(command("close-out"), /\*\*Order in the reply\*\*: the opening paragraphs, \*\*Working together\*\*/);
  assert.match(command("close-siblings"), /right after the opening paragraphs, before the review table and the triage table/);
});

test("the last report opens with paragraphs, then its lists", () => {
  assert.match(command("close-out"), /\*\*An opening, then four lists\.\*\* The message opens with one to three short paragraphs/);
  assert.match(command("close-siblings"), /report\. Open with one to three short paragraphs: .* Then numbered lists/);
});

test("close-siblings runs the whole suite and build on the merged tree, even as a child", () => {
  const text = command("close-siblings");
  assert.match(text, /with its three exceptions only: one narrowed command inline/);
  assert.match(text, /The child reduction of Landing step 4 does not apply here/);
  assert.doesNotMatch(text, /with the exceptions Landing step 4 gives/);
});
