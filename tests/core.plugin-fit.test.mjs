// core's plugin-fit check (hook id `plugin-fit`): an enabled stack plugin whose `repo-fit.json`
// the repo matches none of is named at session start, with the settings line that switches it off.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { enabledPlugins, fitText, pluginFitNote, repoFits, unfitPlugins } from "../plugins/core/src/plugin-fit.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const hook = join(repo, "plugins", "core", "hooks", "session-start.mjs");
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "agent-kit-plugin-fit-")));
after(() => rmSync(scratch, { recursive: true, force: true }));

const PLUGINS = ["svelte", "python", "web-ext", "sdlc"].map((name) => ({ root: join(repo, "plugins", name), name, id: `${name}@agent-kit` }));

const write = (dir, path, text) => {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), text);
};

/** A user folder whose settings enable `ids`, and a git checkout holding `files`. */
function fixture(name, ids, files = {}) {
  const user = join(scratch, name, "user");
  write(user, "settings.json", JSON.stringify({ enabledPlugins: Object.fromEntries(ids.map((id) => [id, true])) }));
  const app = join(scratch, name, "my-app");
  mkdirSync(join(app, ".git"), { recursive: true });
  for (const [path, text] of Object.entries(files)) write(app, path, text);
  return { user, app };
}

const pkg = (deps) => JSON.stringify({ name: "x", dependencies: deps });

describe("plugin fit", () => {
  it("merges user, project and local settings, a later file winning", () => {
    const { user, app } = fixture("merge", ["svelte@agent-kit", "python@agent-kit"]);
    write(app, ".claude/settings.json", JSON.stringify({ enabledPlugins: { "python@agent-kit": false, "web-ext@agent-kit": true } }));
    write(app, ".claude/settings.local.json", JSON.stringify({ enabledPlugins: { "web-ext@agent-kit": false } }));
    assert.deepEqual([...enabledPlugins(app, user)], [["svelte@agent-kit", "your user settings"]]);
  });

  it("reads dependencies at the root, in a direct subfolder and under packages/ and apps/", () => {
    const signals = [{ dependency: "svelte" }];
    assert.equal(repoFits(fixture("root", [], { "package.json": pkg({ svelte: "5" }) }).app, signals), true);
    assert.equal(repoFits(fixture("apps", [], { "package.json": pkg({}), "apps/web/package.json": pkg({ svelte: "5" }) }).app, signals), true);
    assert.equal(repoFits(fixture("sub", [], { "web/package.json": JSON.stringify({ devDependencies: { svelte: "5" } }) }).app, signals), true);
    assert.equal(repoFits(fixture("deep", [], { "node_modules/svelte/package.json": pkg({ svelte: "5" }) }).app, signals), false, "node_modules is never read");
  });

  it("mismatch: names svelte in a React repo and python with no Python files", () => {
    const { user, app } = fixture("react", ["svelte@agent-kit", "python@agent-kit", "sdlc@agent-kit"], { "package.json": pkg({ react: "19" }) });
    const unfit = unfitPlugins({ projectDir: app, repo: app, plugins: PLUGINS, userDir: user });
    assert.deepEqual(unfit.map((item) => item.id), ["python@agent-kit", "svelte@agent-kit"], "sdlc declares no fit, so it fits every repo");
    const note = pluginFitNote({ projectDir: app, paths: [app], userDir: user, plugins: PLUGINS }).split("\n");
    console.log(`# first line: ${note[0]}`);
    assert.match(note[1], /^⚠︎ svelte@agent-kit is enabled \(your user settings\) but this repo shows none of its signs \(svelte in a package\.json, @sveltejs\/kit in a package\.json, svelte\.config\.js, …\); its skills still load here\. Add "svelte@agent-kit": false to enabledPlugins in \.claude\/settings\.json\.$/);
    assert.equal(note.at(-1), "Tell the user this first, before any other work.");
  });

  it("match: says nothing when the repo fits, or when the project switches the plugin off", () => {
    const fits = fixture("svelte-app", ["svelte@agent-kit", "python@agent-kit"], { "package.json": pkg({ svelte: "5" }), "tools/gen.py": "", "pyproject.toml": "" });
    assert.equal(pluginFitNote({ projectDir: fits.app, paths: [fits.app], userDir: fits.user, plugins: PLUGINS }), "");
    const off = fixture("off", ["svelte@agent-kit"], { "package.json": pkg({ react: "19" }), ".claude/settings.json": JSON.stringify({ enabledPlugins: { "svelte@agent-kit": false } }) });
    assert.equal(pluginFitNote({ projectDir: off.app, paths: [off.app], userDir: off.user, plugins: PLUGINS }), "");
  });

  it("outside a checkout, reads the session's own folder and still names a plugin that fits nothing there", () => {
    const { user } = fixture("nowhere", ["svelte@agent-kit"]);
    const loose = join(scratch, "nowhere", "loose");
    mkdirSync(loose, { recursive: true });
    assert.match(pluginFitNote({ projectDir: loose, paths: [loose], userDir: user, plugins: PLUGINS }), /^⚠︎ svelte@agent-kit is enabled/);
    write(loose, "package.json", pkg({ svelte: "5" }));
    assert.equal(pluginFitNote({ projectDir: loose, paths: [loose], userDir: user, plugins: PLUGINS }), "");
  });

  it("the checks hook prints the warning first, from the user's settings in CLAUDE_CONFIG_DIR, after a compaction too", () => {
    const { user, app } = fixture("hook", ["svelte@agent-kit"], { "package.json": pkg({ react: "19" }) });
    // The update, tools and index checks stay off, so the test reads no remote and probes no tool.
    write(app, "kit.json", '{"hooks":{"off":["update-check","tools-check","codegraph-offer"]}}\n');
    const env = { ...process.env, CLAUDE_PROJECT_DIR: app, CLAUDE_CONFIG_DIR: user, CLAUDE_PLUGIN_DATA: join(scratch, "data"), KIT_PLUGIN_DIRS: "" };
    const checks = (source) => spawnSync(process.execPath, [hook, "checks"], { cwd: app, input: JSON.stringify({ source, cwd: app }), encoding: "utf8", env });
    for (const source of ["startup", "compact"]) {
      const run = checks(source);
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout.split("\n")[0], /^⚠︎ svelte@agent-kit is enabled \(your user settings\)/, source);
    }
    write(app, "kit.json", '{"hooks":{"off":["update-check","tools-check","codegraph-offer","plugin-fit"]}}\n');
    assert.equal(checks("startup").stdout, "");
  });

  it("names five plugins a line each and counts the rest", () => {
    const unfit = Array.from({ length: 7 }, (_, i) => ({ id: `p${i}@kit`, where: "your user settings", signals: [{ file: "x" }] }));
    const lines = fitText(unfit).split("\n");
    assert.equal(lines.length, 7);
    assert.equal(lines[5], "⚠︎ and 2 more enabled plugins this repo shows no sign of; switch each off the same way.");
  });
});
