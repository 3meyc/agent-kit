// Shape checks for the styles plugin: every output style is named after its file, keeps Claude
// Code's coding instructions, never forces itself on (the plugin is opt-in), and is listed in both
// plugin READMEs under its `styles:<name>` selector.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = fileURLToPath(new URL("../plugins/styles", import.meta.url));
const styles = readdirSync(join(DIR, "output-styles")).filter((name) => name.endsWith(".md"));
const readmes = ["README.md", "README.uk.md"].map((name) => readFileSync(join(DIR, name), "utf8"));

/** `key: value` pairs of a Markdown file's frontmatter. */
function frontmatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(match, "frontmatter block");
  return Object.fromEntries(
    match[1].split("\n").map((line) => line.match(/^([\w-]+):\s*(.*)$/)).filter(Boolean).map((pair) => [pair[1], pair[2]]),
  );
}

describe("styles plugin", () => {
  it("ships at least one style", () => assert.ok(styles.length > 0));

  for (const file of styles) {
    const name = file.replace(/\.md$/, "");
    const data = frontmatter(readFileSync(join(DIR, "output-styles", file), "utf8"));

    it(`${name}: named after its file, with a description`, () => {
      assert.equal(data.name, name);
      assert.ok(data.description?.length > 0);
    });

    it(`${name}: keeps coding instructions and stays opt-in`, () => {
      assert.equal(data["keep-coding-instructions"], "true");
      assert.ok(!("force-for-plugin" in data), "force-for-plugin would override the user's own style");
    });

    it(`${name}: listed in both READMEs`, () => {
      for (const readme of readmes) assert.ok(readme.includes(`| \`${name}\` | \`styles:${name}\` |`));
    });
  }
});
