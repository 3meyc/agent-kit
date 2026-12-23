// core's plugin-fit check (hook id `plugin-fit`): an enabled stack plugin whose `repo-fit.json`
// the repo matches none of is named at session start, with the settings line that switches it off.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { depsText, enabledPlugins, fitText, pluginDepsNote, pluginFitNote, repoFits, switchFix, unfitPlugins, unloadedPlugins } from "../plugins/core/src/plugin-fit.mjs";
import { ancestorsFrom } from "../plugins/core/src/kit-owned.mjs";
import { runPlugin } from "../plugins/core/src/plugin-switch.mjs";
import { checkLoadedPlugins } from "../plugins/core/src/doctor.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
// The machine's own managed settings (an MDM-managed Mac) must not change what these tests see.
process.env.KIT_MANAGED_SETTINGS_DIR = "";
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
    assert.match(note[1], /^⚠︎ svelte@agent-kit is enabled \(your user settings\) but this repo shows none of its signs \(svelte in a package\.json, @sveltejs\/kit in a package\.json, svelte\.config\.js, …\); its skills still load here\. Fix: `kit plugin off svelte@agent-kit`\.$/);
    assert.equal(note.at(-1), "Tell the user this first, before any other work; run a fix only on their yes, and it holds from the next session.");
    // F3: when managed settings decide every row, no fix is offered at the end either.
    const managedOnly = fitText([{ id: "svelte@agent-kit", where: "managed settings", signals: [{ file: "svelte.config.js" }] }]).split("\n");
    assert.match(managedOnly[0], /Managed settings enable it, which only whoever manages this machine can change\.$/);
    assert.equal(managedOnly.at(-1), "Tell the user this first, before any other work.");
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

  it("plugin-deps: names an enabled plugin whose dependency is off or enabled nowhere, and the ones it takes along (#125)", () => {
    const { user, app } = fixture("deps", ["core@agent-kit", "sdlc@agent-kit", "my-rules@my-kit", "my-extra@my-kit"]);
    const overlay = (name, deps) => {
      const root = join(scratch, "deps", "my-kit", name);
      write(root, ".claude-plugin/plugin.json", JSON.stringify({ name, dependencies: deps }));
      return root;
    };
    const record = (installPath) => [{ scope: "user", installPath }];
    write(user, "plugins/installed_plugins.json", JSON.stringify({
      plugins: {
        "core@agent-kit": record(join(repo, "plugins", "core")),
        "sdlc@agent-kit": record(join(repo, "plugins", "sdlc")),
        "my-rules@my-kit": record(overlay("my-rules", ["core@agent-kit", "sdlc@agent-kit"])),
        "my-extra@my-kit": record(overlay("my-extra", ["my-rules"])),
      },
    }));
    assert.deepEqual(unloadedPlugins({ projectDir: app, userDir: user }), [], "every dependency enabled");
    write(app, ".claude/settings.json", JSON.stringify({ enabledPlugins: { "sdlc@agent-kit": false } }));
    const off = unloadedPlugins({ projectDir: app, userDir: user });
    assert.deepEqual(off.map(({ id, dep, why }) => [id, dep, why]), [
      ["my-extra@my-kit", "my-rules@my-kit", "which did not load either"],
      ["my-rules@my-kit", "sdlc@agent-kit", "which is off in .claude/settings.json"],
    ]);
    const lines = depsText(off).split("\n");
    assert.equal(lines[1], "⚠︎ my-rules@my-kit is enabled but does not load: it needs sdlc@agent-kit, which is off in .claude/settings.json; its rules, skills and hooks are missing. Fix: `kit plugin on sdlc@agent-kit`.");
    // F25: what it cannot see is said, not guessed.
    assert.match(lines.at(-1), /^Predicted from settings files; a `--plugin-dir` or MDM\/server-policy load may be unseen: check `\/plugin`\. Tell the user first/);
    assert.deepEqual(unloadedPlugins({ projectDir: app, userDir: user, sessionNames: new Set(["sdlc"]) }), [], "a --plugin-dir copy meets it");
    // The `claude` process's own --plugin-dir arguments count: the note goes quiet.
    const sdlcDir = join(repo, "plugins", "sdlc");
    const claudeProc = [{ exe: "claude", command: `claude --plugin-dir ${sdlcDir}` }];
    assert.notEqual(pluginDepsNote({ projectDir: app, userDir: user, processes: [], managedDir: null }), "");
    assert.equal(pluginDepsNote({ projectDir: app, userDir: user, processes: claudeProc, managedDir: null }), "");
    // Managed settings files win over the project's, and no kit command fixes them.
    const managed = join(scratch, "deps", "managed");
    write(managed, "managed-settings.json", JSON.stringify({ enabledPlugins: { "sdlc@agent-kit": true } }));
    assert.deepEqual(unloadedPlugins({ projectDir: app, userDir: user, managedDir: managed }), [], "managed true beats the project's false");
    write(managed, "managed-settings.d/10-off.json", JSON.stringify({ enabledPlugins: { "sdlc@agent-kit": false } }));
    const managedOff = unloadedPlugins({ projectDir: app, userDir: user, managedDir: managed }).find(({ id }) => id === "my-rules@my-kit");
    assert.deepEqual([managedOff.why, managedOff.fix], ["which is off in managed settings", ""]);
    assert.deepEqual(ancestorsFrom(new Map([[30, "20"], [20, "1"]]), new Map([[30, "zsh"], [20, "claude"]]), new Map([[30, "zsh"], [20, "claude --plugin-dir x"]]), 30), [
      { exe: "zsh", command: "zsh" },
      { exe: "claude", command: "claude --plugin-dir x" },
    ]);
    write(app, ".claude/settings.json", "{}");
    write(user, "settings.json", JSON.stringify({ enabledPlugins: { "core@agent-kit": true, "my-rules@my-kit": true } }));
    assert.deepEqual(unloadedPlugins({ projectDir: app, userDir: user }).map(({ why }) => why), ["which no settings file enables"]);
    assert.equal(depsText([]), "");
    // kit doctor merges the settings the same way: a project `false` takes the user `true` back.
    write(user, "settings.json", JSON.stringify({ enabledPlugins: { "core@agent-kit": true, "sdlc@agent-kit": true, "my-rules@my-kit": true } }));
    write(app, ".claude/settings.json", JSON.stringify({ enabledPlugins: { "sdlc@agent-kit": false } }));
    const plugins = [{ root: join(scratch, "deps", "my-kit", "my-rules"), name: "my-rules", source: "installed", id: "my-rules@my-kit" }];
    assert.deepEqual(checkLoadedPlugins(app, plugins, user).map((f) => f.text), ["my-rules needs sdlc@agent-kit, which is neither enabled nor loaded with --plugin-dir"]);
  });

  it("kit plugin on|off writes one enabledPlugins entry, keeps the rest, and refuses a broken file (#122)", () => {
    const { user, app } = fixture("switch", ["svelte@agent-kit"]);
    write(app, ".claude/settings.json", JSON.stringify({ permissions: { allow: ["Bash(ls)"] }, enabledPlugins: { "core@agent-kit": true } }));
    const lines = [];
    const run = (...args) => runPlugin(app, args, { print: (line) => lines.push(line), userDir: user });
    assert.equal(run("off", "svelte@agent-kit"), 0);
    assert.match(lines[0], /^kit plugin: wrote "svelte@agent-kit": false into enabledPlugins of \.claude\/settings\.json \(it was on in your user settings\)/);
    const written = JSON.parse(readFileSync(join(app, ".claude", "settings.json"), "utf8"));
    assert.deepEqual(written, { permissions: { allow: ["Bash(ls)"] }, enabledPlugins: { "core@agent-kit": true, "svelte@agent-kit": false } });
    lines.length = 0;
    assert.equal(run("off", "svelte@agent-kit"), 0);
    assert.match(lines[0], /already in \.claude\/settings\.json; nothing written/);
    write(app, ".claude/settings.local.json", JSON.stringify({ enabledPlugins: { "svelte@agent-kit": true } }));
    lines.length = 0;
    run("off", "python@agent-kit");
    assert.equal(run("on", "web-ext@agent-kit", "--local"), 0);
    assert.equal(JSON.parse(readFileSync(join(app, ".claude", "settings.local.json"), "utf8")).enabledPlugins["web-ext@agent-kit"], true);
    lines.length = 0;
    write(app, ".claude/settings.json", JSON.stringify({ enabledPlugins: {} }));
    run("off", "svelte@agent-kit");
    assert.ok(lines.some((line) => /\.claude\/settings\.local\.json still says true and wins over \.claude\/settings\.json/.test(line)), lines.join("\n"));
    lines.length = 0;
    run("off", "svelte@agent-kit");
    assert.ok(lines.some((line) => /still says true and wins/.test(line)), "named even when nothing was written");
    assert.equal(switchFix("off", "svelte@agent-kit", ".claude/settings.local.json"), "kit plugin off svelte@agent-kit --local");
    assert.equal(switchFix("on", "sdlc@agent-kit", "your user settings"), "kit plugin on sdlc@agent-kit");
    write(app, ".claude/settings.json", "{ broken");
    lines.length = 0;
    assert.equal(run("off", "svelte@agent-kit"), 1);
    assert.match(lines[0], /does not parse .*nothing written/);
    assert.equal(readFileSync(join(app, ".claude", "settings.json"), "utf8"), "{ broken");
    assert.equal(run("maybe", "svelte@agent-kit"), 2);
    assert.equal(run("on", "svelte"), 2);
  });

  it("names five plugins a line each and counts the rest", () => {
    const unfit = Array.from({ length: 7 }, (_, i) => ({ id: `p${i}@kit`, where: "your user settings", signals: [{ file: "x" }] }));
    const lines = fitText(unfit).split("\n");
    assert.equal(lines.length, 7);
    assert.equal(lines[5], "⚠︎ and 2 more enabled plugins this repo shows no sign of; switch each off the same way.");
  });
});
