// The edit-guard hook: refuse an edit to a kit-owned project file or a generated file.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { normalizeKit } from "../plugins/core/lib/kit-config.mjs";
import { editedPath, ownerOf, run } from "../plugins/core/hooks/edit-guard.mjs";

const scratch = mkdtempSync(join(tmpdir(), "edit-guard-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A fake kit plugin: kit-owned.json files, one skill, one agent. */
function fakePlugin(name, files = [], partial = {}) {
  const root = join(scratch, "plugins", name);
  mkdirSync(join(root, ".claude-plugin"), { recursive: true });
  writeFileSync(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name }));
  writeFileSync(join(root, "kit-owned.json"), JSON.stringify({ files, partial }));
  mkdirSync(join(root, "skills", "build"), { recursive: true });
  mkdirSync(join(root, "agents"), { recursive: true });
  writeFileSync(join(root, "agents", "verifier.md"), "x");
  return { root, name, id: `${name}@my-kit`, source: "installed" };
}

const project = join(scratch, "my-app");
mkdirSync(project, { recursive: true });
spawnSync("git", ["init", "-q"], { cwd: project });
const plugins = [fakePlugin("flow", [".claude/rules/flow-rules.md", ".mcp.json#mcpServers.flow"], { ".claude/rules/flow-rules.md": "keep project rows elsewhere" })];
const kit = normalizeKit({ regenerate: [{ match: ["src/i18n/types.ts"], command: "pnpm run i18n:types" }] });
const edit = (file, tool = "Edit") => ({ tool_name: tool, tool_input: { file_path: file }, cwd: project });
const reason = (out) => out?.hookSpecificOutput?.permissionDecisionReason ?? "";

describe("edit-guard", () => {
  it("refuses a kit-owned file, naming the plugin, its note and the kit's repo", () => {
    const out = run(edit(join(project, ".claude/rules/flow-rules.md")), { config: kit, plugins });
    assert.equal(out.hookSpecificOutput.permissionDecision, "deny");
    assert.match(reason(out), /\.claude\/rules\/flow-rules\.md is supplied by the kit plugin flow@my-kit \(keep project rows elsewhere\)/);
    assert.match(reason(out), /kit-repo flow/);
    assert.match(reason(out), /hooks\.off "edit-guard"/);
  });

  it("refuses a new file inside a kit skill's folder, and a copy of a kit agent", () => {
    assert.match(reason(run(edit(join(project, ".claude/skills/build/SKILL.md"), "Write"), { config: kit, plugins })), /skill flow:build/);
    assert.match(reason(run(edit(join(project, ".claude/agents/verifier.md"), "Write"), { config: kit, plugins })), /agent flow:verifier/);
  });

  it("refuses a generated file, naming the regenerate command", () => {
    assert.match(reason(run(edit(join(project, "src/i18n/types.ts")), { config: kit, plugins })), /generated file: kit\.json regenerate rebuilds it with `pnpm run i18n:types`/);
  });

  it("lets through the project's own files, a JSON key entry's file, and paths outside the checkout", () => {
    for (const file of [join(project, "src/app.ts"), join(project, ".claude/skills/builder/SKILL.md"), join(project, ".mcp.json"), join(scratch, "elsewhere.md")]) {
      assert.equal(run(edit(file), { config: kit, plugins }), null, file);
    }
  });

  it("stays out when hooks.off lists it, or when the payload names no file", () => {
    const off = normalizeKit({ hooks: { off: ["edit-guard"] }, regenerate: kit.raw.regenerate });
    assert.equal(run(edit(join(project, "src/i18n/types.ts")), { config: off, plugins }), null);
    assert.equal(run({ tool_name: "Edit", tool_input: {}, cwd: project }, { config: kit, plugins }), null);
  });

  it("skips the plugins a kit's own repo provides", () => {
    const kitRepo = join(scratch, "my-kit");
    mkdirSync(join(kitRepo, ".claude-plugin"), { recursive: true });
    spawnSync("git", ["init", "-q"], { cwd: kitRepo });
    const local = fakePlugin("flow");
    mkdirSync(join(kitRepo, "plugins"), { recursive: true });
    spawnSync("cp", ["-R", local.root, join(kitRepo, "plugins", "flow")]);
    writeFileSync(join(kitRepo, ".claude-plugin", "marketplace.json"), JSON.stringify({ name: "my-kit", plugins: [{ name: "flow", source: "./plugins/flow" }] }));
    assert.equal(run({ tool_name: "Write", tool_input: { file_path: join(kitRepo, ".claude/skills/build/SKILL.md") }, cwd: kitRepo }, { config: kit, plugins }), null);
  });

  it("finds the checkout itself, through a symlinked temp folder, for a file in folders not made yet", () => {
    const out = run(edit(join(project, "src/i18n/types.ts")), { config: kit, plugins: [] });
    assert.ok(out, "the regenerate rule matched without an injected root");
  });

  it("reads a notebook's path and a relative path", () => {
    assert.equal(editedPath({ tool_input: { notebook_path: "/a/b.ipynb" } }), "/a/b.ipynb");
    assert.equal(editedPath({ tool_input: { file_path: "x/y.ts" }, cwd: "/repo" }), resolve("/repo", "x/y.ts"));
  });

  it("refuses an edit in Claude Code's plugin cache or marketplace clone, naming the plugin's repo", () => {
    const config = join(scratch, "config");
    mkdirSync(join(config, "plugins", "cache", "my-kit", "flow", "abc123", "skills", "build"), { recursive: true });
    mkdirSync(join(config, "plugins", "marketplaces", "my-kit"), { recursive: true });
    writeFileSync(
      join(config, "plugins", "known_marketplaces.json"),
      JSON.stringify({ "my-kit": { source: { source: "github", repo: "owner/my-kit" } } }),
    );
    const cached = join(config, "plugins", "cache", "my-kit", "flow", "abc123", "skills", "build", "SKILL.md");
    const out = reason(run(edit(cached), { config: kit, plugins, configDir: config }));
    assert.match(out, /installed copy of the plugin flow@my-kit/);
    assert.match(out, /this edit is lost/);
    assert.match(out, /its repo, owner\/my-kit/);

    const clone = join(config, "plugins", "marketplaces", "my-kit", "plugins", "flow", "x.md");
    assert.match(reason(run(edit(clone, "Write"), { config: kit, plugins, configDir: config })), /the marketplace my-kit/);

    const off = normalizeKit({ hooks: { off: ["edit-guard"] } });
    assert.equal(run(edit(cached), { config: off, plugins, configDir: config }), null);
    assert.equal(run(edit(join(config, "settings.json")), { config: kit, plugins, configDir: config }), null);
  });

  it("matches an owned folder by whole segments only", () => {
    assert.equal(ownerOf(".claude/skills/buildx/a.md", plugins), null);
    assert.equal(ownerOf(".claude/skills/build", plugins)?.plugin, "flow");
  });
});
