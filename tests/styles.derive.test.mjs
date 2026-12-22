// The styles plugin's `discussion` is derived from `partner` (scripts/derive-style.mjs and
// scripts/styles/discussion.overlay.md): every part the overlay does not name is shared and must
// read the same in both, numbers aside.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { deriveStyle, parseOverlay, parseStyle, styleIds } from "../scripts/derive-style.mjs";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const partner = read("plugins/styles/output-styles/partner.md");
const discussion = read("plugins/styles/output-styles/discussion.md");
const overlay = read("scripts/styles/discussion.overlay.md");

/** The blocks of a style with ids, their leading number taken off, in order. */
const blocks = (style) =>
  style.sections.flatMap((s) =>
    s.blocks.filter((b) => b.id).map((b) => ({ id: b.id, text: b.lines.join("\n").replace(/^(### E)?\d+\./, "") })),
  );

test("discussion.md is what partner.md and the overlay derive (npm run vendor)", () => {
  assert.equal(discussion, deriveStyle(partner, overlay));
});

test("every part the overlay does not name is the same in partner and discussion", () => {
  const { drop, replace } = parseOverlay(overlay);
  const source = blocks(parseStyle(partner)).filter((b) => !drop.has(b.id) && !replace.has(b.id));
  const replacedAt = new Set(
    styleIds(parseStyle(partner))
      .filter((id) => !drop.has(id))
      .flatMap((id, n) => (replace.has(id) ? [n] : [])),
  );
  const derived = blocks(parseStyle(discussion)).filter((_, n) => !replacedAt.has(n));
  assert.deepEqual(derived.map((b) => b.text), source.map((b) => b.text));
  const sections = (text) => parseStyle(text).sections.map((s) => s.heading);
  assert.deepEqual(sections(discussion), sections(partner));
});

test("the overlay strips the personality and keeps the frontmatter fields", () => {
  assert.match(discussion, /^---\nname: discussion\n/);
  assert.match(discussion, /keep-coding-instructions: true/);
  assert.doesNotMatch(discussion, /cheeky|Humor arrives|joke with a point|Long work does not mute/);
  assert.match(partner, /^---\nname: partner\n/);
});

test("both styles mark a triage row's Next cell with the four values (#124)", () => {
  for (const text of [partner, discussion]) {
    assert.match(text, /in its Next cell only: ☑︎ Right now, ↓ To issue or To backlog,\s+□ Decision\?, ☒︎ Drop/);
    assert.doesNotMatch(text, /Verdict cell/);
  }
});

test("an overlay may replace an example's body and keep its heading", () => {
  const out = deriveStyle(partner, "## replace E3\n\nUser: a question.\n\nThis: an answer.\n");
  assert.match(out, /### E3\. [^\n]+\n\nUser: a question\.\n\nThis: an answer\.\n\n### E4\./);
});

test("an overlay naming an id the source lacks is refused", () => {
  assert.throws(() => deriveStyle(partner, "## drop\n\n3.99\n"), /3\.99/);
});
