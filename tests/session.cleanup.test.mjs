// `/session:cleanup` is user-invoked and keeps its safety rules; its workspace comes from kit.json.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ownedBy } from "../plugins/core/src/kit-owned.mjs";

const root = new URL("../plugins/session/", import.meta.url);
const skill = readFileSync(new URL("skills/cleanup/SKILL.md", root), "utf8");
const flat = skill.replace(/\s+/g, " ");

test("cleanup runs only when the user types it", () => {
  assert.match(skill, /^disable-model-invocation: true$/m);
  assert.match(skill, /^name: cleanup$/m);
});

test("cleanup never pushes, forces or deletes what holds work", () => {
  assert.match(flat, /Never push, force, reset, rebase, stash or drop a stash/);
  assert.match(flat, /`git worktree remove` \(no `--force`\)/);
  assert.match(flat, /`-D` only for a branch the user names in this session/);
  assert.match(flat, /`kit\.json` `cleanup\.keep` glob/);
  assert.match(flat, /`kit\.json` `cleanup\.repos` lists/);
  assert.match(flat, /Outside the app there is no session list: every worktree but the main checkout counts as in use/);
});

test("a project copy of the skill counts as kit-owned", () => {
  const files = ownedBy({ root: fileURLToPath(root), name: "session" }).files.map((file) => file.path);
  assert.ok(files.includes(".claude/skills/cleanup"));
  assert.ok(files.includes(".claude/commands/cleanup.md"));
});
