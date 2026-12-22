// Tests for the core plugin's hooks and kit commands (plugins/core). Node built-ins plus Ajv,
// which only the schema cross-check uses.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { codegraphQueryDir, syncWorktree } from "../plugins/core/hooks/codegraph-sync.mjs";
import { lintCommandsFor, lintRootFor } from "../plugins/core/hooks/lint-edited-file.mjs";
import { UPDATE_ROWS, newPluginsText, updateText } from "../plugins/core/hooks/session-start.mjs";
import { dispatch } from "../plugins/core/hooks/shell-pre.mjs";
import { OWN_HOOK as RTK_OWN_HOOK, run as runRtk } from "../plugins/core/hooks/rtk-rewrite.mjs";
import { OWN_HOOK as CODEGRAPH_OWN_HOOK, indexedRoot, run as runCodegraphPrompt } from "../plugins/core/hooks/codegraph-prompt.mjs";
import { hookCommands, ownHookPresent, settingsFiles } from "../plugins/core/hooks/own-hooks.mjs";
import { PLUGIN_ALLOW, allowRules, baseBranch, enabledBasePlugins, mergeSettings, otherCommands, parseAdoptArgs, repoName, runAdopt, sdlcPath, settingsText, starterKitJson } from "../plugins/core/src/adopt.mjs";
import { applyJsonEdits } from "../plugins/core/src/json-text.mjs";
import { compare, ignoreMatcher, outline, parseArgs } from "../plugins/core/src/docs-parity.mjs";
import { checkKitJson, checkLoadedPlugins, checkMarketplaceRefs, checkSettings, checkVersions } from "../plugins/core/src/doctor.mjs";
import { collectInventory, groupOf, measureDrift, summarize } from "../plugins/core/src/inventory.mjs";
import { hookOff, lintOnEdit } from "../plugins/core/lib/kit-config.mjs";
import { declarationPath, globMatcher, matchesAny, missingDeclarations, withFile } from "../plugins/core/src/lint-match.mjs";
import { enabledForProject, findKitCopies, isClaudeProcess, ownedBy, pluginDirArgs, pluginRoots, relativeImports, sessionPluginDirs, testsOfOwned, textCopies, textLines } from "../plugins/core/src/kit-owned.mjs";
import { optionValues, printCommands } from "../plugins/core/src/kit-cli.mjs";
import { validate } from "../plugins/core/src/schema-check.mjs";
import { catalogReader, checkUpdates, combinedUpdateCommand, newPlugins, offerNewPlugins, pickRemoteSha, updateCommands } from "../plugins/core/src/update-check.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const core = join(repo, "plugins", "core");
const scratch = mkdtempSync(join(tmpdir(), "agent-kit-core-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

function tempProject(name, files = {}) {
  const dir = join(scratch, name);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), typeof content === "string" ? content : JSON.stringify(content, null, 2));
  }
  mkdirSync(dir, { recursive: true });
  return dir;
}

// An empty config folder stands in for `~/.claude`, so the developer's own user settings (an
// enabled stack plugin, say) cannot change what a hook prints; a test that needs some passes its own.
const emptyConfig = join(scratch, "empty-claude-config");
mkdirSync(emptyConfig, { recursive: true });

function runHook(script, payload, env = {}, args = []) {
  return spawnSync(process.execPath, [join(core, "hooks", script), ...args], {
    encoding: "utf8",
    input: JSON.stringify(payload),
    env: { ...process.env, CLAUDE_PLUGIN_DATA: join(scratch, "data"), CLAUDE_CONFIG_DIR: emptyConfig, KIT_PLUGIN_DIRS: "", ...env },
  });
}

describe("kit-config", () => {
  it("reads hooks.off", () => {
    assert.equal(hookOff("rules", { hooks: { off: ["rules"] } }), true);
    assert.equal(hookOff("update-check", { hooks: { off: ["rules"] } }), false);
    assert.equal(hookOff("rules", null), false);
  });

  it("matches globs over repo-relative paths", () => {
    assert.equal(globMatcher("*.ts").test("src/a/b.ts"), true);
    assert.equal(globMatcher("src/*.ts").test("src/a/b.ts"), false);
    assert.equal(globMatcher("src/**/*.ts").test("src/a/b.ts"), true);
    assert.equal(globMatcher("src/**/*.ts").test("src/b.ts"), true);
    assert.equal(globMatcher("*.{ts,svelte}").test("x/App.svelte"), true);
    // Wildcards inside a brace part are converted too; they used to reach RegExp raw and throw.
    assert.equal(globMatcher("{*.ts,*.svelte}").test("x/App.svelte"), true);
    assert.equal(globMatcher("{*.ts,*.svelte}").test("x/App.js"), false);
    assert.equal(globMatcher("{src/**/*.ts,docs/?.md}").test("src/a/b.ts"), true);
    assert.equal(globMatcher("{src/**/*.ts,docs/?.md}").test("docs/a.md"), true);
    assert.equal(globMatcher("{src/**/*.ts,docs/?.md}").test("docs/ab.md"), false);
    assert.equal(globMatcher("{a.b,c}").test("axb"), false);
    assert.equal(matchesAny("README.md", []), true);
    assert.equal(matchesAny("README.md", ["*.ts"]), false);
  });

  it("puts the file into the lint command, quoted for the platform's shell", () => {
    assert.equal(withFile("eslint {file} --max-warnings 0", "src/a.ts", "linux"), "eslint src/a.ts --max-warnings 0");
    assert.equal(withFile("ruff check", "a b.py", "linux"), "ruff check 'a b.py'");
    assert.equal(withFile("x", "it's.py", "darwin"), `x 'it'\\''s.py'`);
    assert.equal(withFile("eslint {file} --max-warnings 0", "src/a.ts", "win32"), "eslint src/a.ts --max-warnings 0");
    assert.equal(withFile("ruff check", "a b.py", "win32"), 'ruff check "a b.py"');
    assert.equal(withFile("x", "it's.py", "win32"), `x "it's.py"`);
    assert.equal(withFile("x", "100%.py", "win32"), `x "100%.py"`);
  });

  it("reads lintOnEdit only when it has a command", () => {
    assert.deepEqual(lintOnEdit({ lintOnEdit: { match: ["*.ts"] } }), []);
    assert.deepEqual(lintOnEdit({ lintOnEdit: { command: "eslint" } }), [{ command: "eslint", match: [], generated: [] }]);
  });
});

describe("lint-edited-file", () => {
  const root = tempProject("lint", { "src/a.ts": "x", "docs/a.md": "x" });
  const config = { lintOnEdit: { command: "eslint {file}", match: ["*.ts"] } };
  const edit = (file) => ({ tool_name: "Edit", tool_input: { file_path: join(root, file) }, cwd: root });

  it("lints a matching edited file and skips the rest", () => {
    const previous = process.env.CLAUDE_PROJECT_DIR;
    process.env.CLAUDE_PROJECT_DIR = root;
    try {
      // projectRoot() is memoized per process: this must be the first test that asks for it.
      const targets = lintCommandsFor(edit("src/a.ts"), config, root);
      assert.deepEqual(targets.map((target) => target.command), ["eslint src/a.ts"]);
      assert.deepEqual(lintCommandsFor(edit("docs/a.md"), config, root), []);
      assert.deepEqual(lintCommandsFor(edit("src/a.ts"), { ...config, hooks: { off: ["lint-edited-file"] } }, root), []);
      assert.deepEqual(lintCommandsFor(edit("src/a.ts"), {}, root), []);
      assert.deepEqual(lintCommandsFor({ ...edit("src/a.ts"), tool_name: "Read" }, config, root), []);
      // A list of rules: every rule whose globs fit runs, in order.
      const rules = {
        lintOnEdit: [
          { command: "eslint {file}", match: ["*.ts"] },
          { command: "check-docs", match: ["docs/**"] },
          { command: "typos {file}" },
        ],
      };
      assert.deepEqual(lintCommandsFor(edit("src/a.ts"), rules, root).map((target) => target.command), ["eslint src/a.ts", "typos src/a.ts"]);
      assert.deepEqual(lintCommandsFor(edit("docs/a.md"), rules, root).map((target) => target.command), ["check-docs docs/a.md", "typos docs/a.md"]);
    } finally {
      if (previous === undefined) delete process.env.CLAUDE_PROJECT_DIR;
      else process.env.CLAUDE_PROJECT_DIR = previous;
    }
  });

  it("takes the root from the checkout holding the file, so a nested worktree lints", () => {
    const outer = tempProject("lint-outer", { "src/a.ts": "x" });
    const inner = join(outer, ".claude", "worktrees", "w1");
    mkdirSync(join(inner, "src"), { recursive: true });
    writeFileSync(join(inner, "src", "b.ts"), "x");
    for (const dir of [outer, inner]) spawnSync("git", ["init", "-q", dir]);
    const payload = { tool_name: "Edit", tool_input: { file_path: join(inner, "src", "b.ts") }, cwd: inner };
    const root = lintRootFor(payload);
    // Native: it expands a Windows 8.3 temp path (RUNNER~1) the way git's top level is printed.
    assert.equal(realpathSync.native(root), realpathSync.native(inner));
    assert.deepEqual(lintCommandsFor(payload, config, root).map((target) => target.command), ["eslint src/b.ts"]);
    // The outer checkout as root sees `.claude/worktrees/w1/src/b.ts`, which a `src/**` glob misses.
    const scoped = { lintOnEdit: { command: "eslint {file}", match: ["src/**"] } };
    assert.deepEqual(lintCommandsFor(payload, scoped, outer), []);
    assert.equal(lintCommandsFor(payload, scoped, root).length, 1);
  });

  /** The context a PostToolUse run adds next to the tool result, or null. */
  const context = (result) => (result.stdout ? JSON.parse(result.stdout).hookSpecificOutput.additionalContext : null);

  it("adds the linter's output as context, not a blocking error, when the lint fails, as a process", () => {
    const project = tempProject("lint-proc", {
      "kit.json": { project: "my-app", lintOnEdit: { command: `node -e "console.error('bad style'); process.exit(1)" --`, match: ["*.ts"] } },
      "src/a.ts": "x",
      "src/b.md": "x",
    });
    const env = { CLAUDE_PROJECT_DIR: project };
    const failed = runHook("lint-edited-file.mjs", { session_id: "proc", tool_name: "Write", tool_input: { file_path: join(project, "src/a.ts") }, cwd: project }, env);
    assert.equal(failed.status, 0);
    assert.match(context(failed), /bad style/);
    assert.match(context(failed), /may be a state between two edits/);
    const skipped = runHook("lint-edited-file.mjs", { session_id: "proc", tool_name: "Write", tool_input: { file_path: join(project, "src/b.md") }, cwd: project }, env);
    assert.equal(skipped.status, 0);
    assert.equal(skipped.stdout, "");
    assert.equal(skipped.stderr, "");
  });

  // #85: a change across two edits fails in between; only the final state may stop the turn.
  it("runs a failed rule again when the turn ends: blocks once on the final state, clears when fixed, as a process", () => {
    const lint = `node -e "if (require('fs').readFileSync(process.argv[1], 'utf8').includes('bad')) { console.error('bad style'); process.exit(1) }" --`;
    const project = tempProject("lint-stop", { "kit.json": { project: "my-app", lintOnEdit: { command: lint, match: ["*.ts"] } }, "src/a.ts": "bad" });
    const env = { CLAUDE_PROJECT_DIR: project };
    const edit = (session) => runHook("lint-edited-file.mjs", { session_id: session, tool_name: "Edit", tool_input: { file_path: join(project, "src/a.ts") }, cwd: project }, env);
    const stop = (session) => runHook("lint-edited-file.mjs", { session_id: session, hook_event_name: "Stop", cwd: project }, env, ["stop"]);
    const notes = (session) => join(scratch, "data", "lint-on-edit", session);

    // Still failing at the end: the stop blocks with the output; a second stop with no edit ends the turn.
    assert.match(context(edit("s1")), /bad style/);
    const blocked = stop("s1");
    assert.equal(blocked.status, 2);
    assert.match(blocked.stderr, /lint still fails on the final state/);
    assert.match(blocked.stderr, /bad style/);
    const ended = stop("s1");
    assert.equal(ended.status, 0);
    assert.equal(existsSync(notes("s1")), false);

    // Fixed by the next edit: that edit clears the note, and the stop lets the turn end.
    assert.match(context(edit("s2")), /bad style/);
    writeFileSync(join(project, "src/a.ts"), "good");
    assert.equal(context(edit("s2")), null);
    const clean = stop("s2");
    assert.equal(clean.status, 0);
    assert.equal(clean.stderr, "");

    // Fixed without an edit the hook saw (a formatter, a shell command): the stop's own run clears it.
    writeFileSync(join(project, "src/a.ts"), "bad");
    assert.match(context(edit("s3")), /bad style/);
    writeFileSync(join(project, "src/a.ts"), "good");
    assert.equal(stop("s3").status, 0);
    assert.equal(existsSync(notes("s3")), false);

    // A session with no notes, and an edit after a block, which arms the next stop again.
    assert.equal(stop("none").status, 0);
    writeFileSync(join(project, "src/a.ts"), "bad");
    edit("s4");
    assert.equal(stop("s4").status, 2);
    edit("s4");
    assert.equal(stop("s4").status, 2);
  });

  // #97: a rule failing only because a build has not generated an import's declaration yet.
  it("downgrades a failure to a note while an imported module's generated declaration is missing, as a process", () => {
    // Fails while the typings are missing, and on a real error ("bad") either way.
    const lint = `node -e "const fs = require('fs'); if (!fs.existsSync('src/a.module.css.d.ts') || fs.readFileSync(process.argv[1], 'utf8').includes('bad')) { console.error('TS4111 styles.x'); process.exit(1) }" --`;
    const generated = [{ import: "*.module.css", declaration: "{file}.d.ts" }];
    const source = "import styles from './a.module.css';\nexport const x = styles.x;\n";
    const project = tempProject("lint-generated", {
      "kit.json": { project: "my-app", lintOnEdit: { command: lint, match: ["*.tsx"], generated } },
      "src/A.tsx": source,
      "src/a.module.css": ".x {}",
    });
    const env = { CLAUDE_PROJECT_DIR: project };
    const edit = (session) => runHook("lint-edited-file.mjs", { session_id: session, tool_name: "Edit", tool_input: { file_path: join(project, "src/A.tsx") }, cwd: project }, env);
    const stop = (session) => runHook("lint-edited-file.mjs", { session_id: session, hook_event_name: "Stop", cwd: project }, env, ["stop"]);
    const awaiting = context(edit("gen"));
    assert.match(awaiting, /TS4111/);
    assert.match(awaiting, /`src\/a\.module\.css\.d\.ts` not generated yet/);
    assert.doesNotMatch(awaiting, /stops the turn\./);
    // Still no typings at the end: the turn ends.
    assert.equal(stop("gen").status, 0);
    // A real error beside the missing typings, then a build before the end: the turn stops on it.
    writeFileSync(join(project, "src/A.tsx"), `${source}bad\n`);
    assert.match(context(edit("gen2")), /not generated yet/);
    writeFileSync(join(project, "src/a.module.css.d.ts"), "export default {} as Record<string, string>;");
    assert.equal(stop("gen2").status, 2);
    writeFileSync(join(project, "src/A.tsx"), source);
    assert.equal(context(edit("gen3")), null);
  });

  it("finds the missing declarations of relative imports only, by template", () => {
    const project = tempProject("lint-decl", {
      "src/B.tsx": "import a from './a.module.css';\nimport b from \"../b.module.css\";\nimport 'pkg/c.module.css';\nconst d = require('./d.svg');\n",
      "src/a.module.css.d.ts": "",
    });
    const pairs = [{ import: "*.module.css", declaration: "{file}.d.ts" }];
    assert.deepEqual(missingDeclarations(project, "src/B.tsx", pairs), ["b.module.css.d.ts"]);
    assert.deepEqual(missingDeclarations(project, "src/B.tsx", [{ import: "*.module.css", declaration: "{base}.d.{ext}.ts" }]).sort(), ["b.module.d.css.ts", "src/a.module.d.css.ts"]);
    assert.deepEqual(missingDeclarations(project, "src/B.tsx", []), []);
    assert.deepEqual(missingDeclarations(project, "src/missing.tsx", pairs), []);
    assert.equal(declarationPath("{base}.d.{ext}.ts", "/r/x.module.css"), "/r/x.module.d.css.ts");
  });

  // backlog R1 (#85): with lintOnEditStop "all", a rule that passed after its edit runs again at the end.
  it("runs every rule of every edited file again at the end with lintOnEditStop all, as a process", () => {
    const lint = `node -e "if (require('fs').readFileSync(process.argv[1], 'utf8').includes('bad')) { console.error('broken later'); process.exit(1) }" --`;
    for (const [mode, expected] of [["all", 2], ["failed", 0]]) {
      const project = tempProject(`lint-all-${mode}`, { "kit.json": { project: "my-app", lintOnEditStop: mode, lintOnEdit: { command: lint, match: ["*.ts"] } }, "src/a.ts": "good" });
      const env = { CLAUDE_PROJECT_DIR: project };
      assert.equal(context(runHook("lint-edited-file.mjs", { session_id: `all-${mode}`, tool_name: "Edit", tool_input: { file_path: join(project, "src/a.ts") }, cwd: project }, env)), null);
      // Another edit (another file, a type change) breaks it without the hook seeing an edit of a.ts.
      writeFileSync(join(project, "src/a.ts"), "bad");
      const stopped = runHook("lint-edited-file.mjs", { session_id: `all-${mode}`, hook_event_name: "Stop", cwd: project }, env, ["stop"]);
      assert.equal(stopped.status, expected, mode);
    }
  });

  it("lints through a brace glob with wildcards, as a process", () => {
    const project = tempProject("lint-brace", {
      "kit.json": { project: "my-app", lintOnEdit: { command: `node -e "console.error('linted'); process.exit(1)" --`, match: ["{*.ts,*.svelte}"] } },
      "src/App.svelte": "x",
    });
    const result = runHook("lint-edited-file.mjs", { tool_name: "Edit", tool_input: { file_path: join(project, "src/App.svelte") }, cwd: project }, { CLAUDE_PROJECT_DIR: project });
    assert.equal(result.status, 0);
    assert.match(context(result), /linted/);
    assert.doesNotMatch(result.stderr, /Nothing to repeat/);
  });

  it("runs every matching rule and reports each failure, as a process", () => {
    const fail = (word) => `node -e "console.error('${word}'); process.exit(1)" --`;
    const project = tempProject("lint-rules", {
      "kit.json": {
        project: "my-app",
        lintOnEdit: [
          { command: fail("style broken"), match: ["*.json"] },
          { command: `node -e "process.exit(0)" --`, match: ["*.json"] },
          { command: fail("i18n keys missing"), match: ["locales/*.json"] },
          { command: fail("never"), match: ["*.ts"] },
        ],
      },
      "locales/en.json": "{}",
    });
    const result = runHook("lint-edited-file.mjs", { tool_name: "Edit", tool_input: { file_path: join(project, "locales/en.json") }, cwd: project }, { CLAUDE_PROJECT_DIR: project });
    assert.equal(result.status, 0);
    assert.match(context(result), /style broken/);
    assert.match(context(result), /i18n keys missing/);
    assert.doesNotMatch(context(result), /never/);
  });

  it("tells the edit that leaves kit.json unparsable, and no other edit (#119)", () => {
    const project = tempProject("lint-kit-broken", { "kit.json": '{ "project": "my-app", }', "src/a.ts": "x" });
    const edit = (rel) => runHook("lint-edited-file.mjs", { session_id: "kit-broken", tool_name: "Edit", tool_input: { file_path: join(project, rel) }, cwd: project }, { CLAUDE_PROJECT_DIR: project });
    assert.match(context(edit("kit.json")), /^⚠︎ kit\.json does not parse/);
    assert.equal(context(edit("src/a.ts")), null);
  });
});

describe("codegraphQueryDir", () => {
  const wt = "/repo/.claude/worktrees/x";
  const bash = (command) => ({ tool_name: "Bash", tool_input: { command }, cwd: wt });

  it("returns the session cwd for a reading codegraph command", () => {
    assert.equal(codegraphQueryDir(bash("codegraph impact saveSettings 2>&1 | head -20")), wt);
    assert.equal(codegraphQueryDir(bash('for s in a b; do codegraph callers "$s"; done')), wt);
    assert.equal(codegraphQueryDir(bash("rtk codegraph explore StructurePickStore")), wt);
  });

  it("follows a leading cd", () => {
    // resolve(): on Windows a rooted POSIX path lands on the current drive (`D:\repo\…`).
    assert.equal(codegraphQueryDir(bash("cd /repo/.claude/worktrees/y && codegraph query foo")), resolve("/repo/.claude/worktrees/y"));
    assert.equal(codegraphQueryDir(bash("cd '../y'; codegraph files")), resolve("/repo/.claude/worktrees/y"));
    // A leading `~` is the home folder, as the shell expands it, not a folder named `~` under cwd.
    assert.equal(codegraphQueryDir(bash("cd ~/code/app/.claude/worktrees/x && codegraph explore Foo")), join(homedir(), "code/app/.claude/worktrees/x"));
    assert.equal(codegraphQueryDir(bash("cd ~ && codegraph files")), homedir());
  });

  it("ignores commands that only maintain the index or merely mention codegraph", () => {
    assert.equal(codegraphQueryDir(bash("codegraph sync .")), null);
    assert.equal(codegraphQueryDir(bash("codegraph status 2>&1 | head -5")), null);
    assert.equal(codegraphQueryDir(bash("grep -n codegraph CLAUDE.md")), null);
    assert.equal(codegraphQueryDir(bash("cat <<'EOF' > notes.md\nrun codegraph impact foo\nEOF")), null);
  });

  it("reads an MCP query's projectPath and ignores other tools", () => {
    assert.equal(codegraphQueryDir({ tool_name: "mcp__codegraph__codegraph_explore", tool_input: { projectPath: wt }, cwd: "/" }), resolve(wt));
    assert.equal(codegraphQueryDir({ tool_name: "mcp__codegraph__codegraph_explore", tool_input: {}, cwd: wt }), null);
    assert.equal(codegraphQueryDir({ tool_name: "Read", tool_input: {}, cwd: wt }), null);
  });
});

describe("codegraph syncWorktree", () => {
  const busy = { status: 1, stdout: "", stderr: "Error: could not acquire the file lock on the index" };
  const done = { status: 0, stdout: "", stderr: "" };
  const fake = (results) => {
    const calls = [];
    const sync = (top) => {
      calls.push(top);
      return results[Math.min(calls.length, results.length) - 1];
    };
    return { calls, sync };
  };

  it("waits out a busy lock and stays quiet once the sync succeeds", () => {
    const { calls, sync } = fake([busy, busy, done]);
    const waits = [];
    const warnings = [];
    assert.equal(syncWorktree("/wt", { sync, wait: (ms) => waits.push(ms), warn: (line) => warnings.push(line) }), 3);
    assert.deepEqual(calls, ["/wt", "/wt", "/wt"]);
    assert.deepEqual(waits, [500, 500]);
    assert.deepEqual(warnings, []);
  });

  it("gives up after ten retries with one warning", () => {
    const { calls, sync } = fake([busy]);
    const warnings = [];
    assert.equal(syncWorktree("/wt", { sync, wait: () => {}, warn: (line) => warnings.push(line) }), 11);
    assert.equal(calls.length, 11);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /sync of \/wt failed \(exit 1\)/);
  });

  it("does not retry another failure, and says nothing when the CLI is missing", () => {
    const warnings = [];
    const warn = (line) => warnings.push(line);
    assert.equal(syncWorktree("/wt", { sync: fake([{ status: 2, stdout: "", stderr: "bad index" }]).sync, wait: () => {}, warn }), 1);
    assert.equal(warnings.length, 1);
    const missing = Object.assign(new Error("spawnSync codegraph ENOENT"), { code: "ENOENT" });
    assert.equal(syncWorktree("/wt", { sync: fake([{ status: null, error: missing }]).sync, wait: () => {}, warn }), 1);
    assert.equal(warnings.length, 1);
  });
});

describe("shell-pre dispatch", () => {
  it("runs every duty in order with the same payload and config, isolating failures", async () => {
    const calls = [];
    const input = { tool_name: "Bash", tool_input: { command: "ls" } };
    const config = { project: "my-app" };
    const errors = [];
    const original = console.error;
    console.error = (line) => errors.push(line);
    try {
      await dispatch(
        input,
        [
          ["first", () => {
            throw new Error("boom");
          }],
          ["second", (payload, seen) => void calls.push(payload === input && seen === config)],
        ],
        config,
      );
    } finally {
      console.error = original;
    }
    assert.deepEqual(calls, [true]);
    assert.deepEqual(errors, ["first: boom"]);
  });

  it("exits 0 and prints nothing for a non-shell payload and a no-op command, as a process", () => {
    // rtk-rewrite is off: on a machine with RTK, `git status` would come back rewritten.
    const project = tempProject("shell-pre", { "kit.json": { project: "my-app", ledger: true, hooks: { off: ["rtk-rewrite"] } } });
    for (const payload of [{ tool_name: "Read", tool_input: {} }, { tool_name: "Bash", hook_event_name: "PreToolUse", tool_input: { command: "git status" }, cwd: project }]) {
      const result = runHook("shell-pre.mjs", payload, { CLAUDE_PROJECT_DIR: project });
      assert.equal(result.status, 0);
      assert.equal(result.stdout, "");
      assert.equal(result.stderr, "");
    }
  });

  it("returns the last object a duty hands back, as the hook's output", async () => {
    const answer = { hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { command: "rtk ls" } } };
    const output = await dispatch({ tool_name: "Bash" }, [["a", () => undefined], ["b", () => answer], ["c", () => 3]], {});
    assert.deepEqual(output, answer);
    assert.equal(await dispatch({ tool_name: "Bash" }, [["a", () => undefined]], {}), null);
  });
});

describe("own-hooks", () => {
  const settings = { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "rtk hook claude" }] }], UserPromptSubmit: [{ hooks: [{ type: "command", command: "codegraph.cmd prompt-hook" }] }] } };

  it("lists every hook command and finds one by pattern across files", () => {
    assert.deepEqual(hookCommands(settings), ["rtk hook claude", "codegraph.cmd prompt-hook"]);
    assert.deepEqual(hookCommands({}), []);
    const files = { "a.json": "not json", "b.json": JSON.stringify(settings) };
    const read = (path) => {
      if (!(path in files)) throw new Error("ENOENT");
      return files[path];
    };
    assert.equal(ownHookPresent(RTK_OWN_HOOK, ["missing.json", "a.json", "b.json"], read), true);
    assert.equal(ownHookPresent(CODEGRAPH_OWN_HOOK, ["b.json"], read), true);
    assert.equal(ownHookPresent(RTK_OWN_HOOK, ["a.json"], read), false);
  });

  it("matches the tools' own hook commands and not the kit's wrappers", () => {
    for (const command of ["rtk hook claude", "/usr/local/bin/rtk hook claude", "\"C:\\bin\\rtk.exe\" hook claude"]) assert.match(command, RTK_OWN_HOOK);
    for (const command of ["codegraph prompt-hook", "codegraph.cmd prompt-hook"]) assert.match(command, CODEGRAPH_OWN_HOOK);
    for (const command of ["node \"${CLAUDE_PLUGIN_ROOT}/hooks/shell-pre.mjs\"", "node \"${CLAUDE_PLUGIN_ROOT}/hooks/codegraph-prompt.mjs\"", "myrtk hook claude"]) {
      assert.doesNotMatch(command, RTK_OWN_HOOK);
      assert.doesNotMatch(command, CODEGRAPH_OWN_HOOK);
    }
  });

  it("reads the user's, the project's and the local settings", () => {
    assert.deepEqual(settingsFiles("/repo", "/home/me").map((f) => f.replace(/\\/g, "/")), ["/home/me/.claude/settings.json", "/repo/.claude/settings.json", "/repo/.claude/settings.local.json"]);
    assert.equal(settingsFiles(null, "/home/me").length, 1);
  });
});

describe("rtk-rewrite", () => {
  const payload = { tool_name: "PowerShell", tool_input: { command: "git status" }, cwd: "/repo" };
  const answer = { hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { command: "rtk git status" } } };
  const spawnWith = (result) => {
    const calls = [];
    return { calls, spawn: (cmd, args, options) => (calls.push([cmd, args, JSON.parse(options.input)]), result) };
  };

  it("passes RTK's answer on, for either shell", () => {
    const { calls, spawn } = spawnWith({ status: 0, stdout: `${JSON.stringify(answer)}\n`, stderr: "" });
    assert.deepEqual(runRtk(payload, {}, { spawn, files: [] }), answer);
    assert.deepEqual(calls, [["rtk", ["hook", "claude"], payload]]);
  });

  it("does nothing when switched off, for other tools, when the user runs RTK's hook, or without RTK", () => {
    const { calls, spawn } = spawnWith({ status: 0, stdout: JSON.stringify(answer), stderr: "" });
    assert.equal(runRtk(payload, { hooks: { off: ["rtk-rewrite"] } }, { spawn, files: [] }), null);
    assert.equal(runRtk({ ...payload, tool_name: "Read" }, {}, { spawn, files: [] }), null);
    const own = join(scratch, "own-rtk.json");
    writeFileSync(own, JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "rtk hook claude" }] }] } }));
    assert.equal(runRtk(payload, {}, { spawn, files: [own] }), null);
    assert.equal(calls.length, 0);
    const missing = Object.assign(new Error("spawnSync rtk ENOENT"), { code: "ENOENT" });
    assert.equal(runRtk(payload, {}, { spawn: () => ({ status: null, error: missing }), files: [] }), null);
    assert.equal(runRtk(payload, {}, { spawn: () => ({ status: 0, stdout: "", stderr: "" }), files: [] }), null);
  });

  it("throws RTK's first stderr line on a failure, for the dispatcher to report", () => {
    assert.throws(() => runRtk(payload, {}, { spawn: () => ({ status: 1, stdout: "", stderr: "bad payload\nmore" }), files: [] }), /^Error: bad payload$/);
  });
});

describe("codegraph-prompt", () => {
  const indexed = (path) => path.replace(/\\/g, "/").endsWith("/repo/.codegraph");
  const payload = { prompt: "where is the store defined", cwd: "/repo/src/lib" };

  it("finds the nearest indexed folder at or above the working folder", () => {
    assert.equal(indexedRoot("/repo/src/lib", indexed)?.replace(/\\/g, "/").replace(/^[A-Z]:/, ""), "/repo");
    assert.equal(indexedRoot("/elsewhere", indexed), null);
    assert.equal(indexedRoot(undefined, indexed), null);
  });

  it("passes CodeGraph's text on in an indexed repo", () => {
    const seen = [];
    const spawn = (input) => (seen.push(JSON.parse(input)), { status: 0, stdout: "CodeGraph context", stderr: "" });
    assert.equal(runCodegraphPrompt(payload, {}, { spawn, files: [], exists: indexed }), "CodeGraph context");
    assert.deepEqual(seen, [payload]);
  });

  it("does nothing when switched off, outside an index, when the user runs the hook, or without CodeGraph", () => {
    const spawn = () => assert.fail("must not run codegraph");
    assert.equal(runCodegraphPrompt(payload, { hooks: { off: ["codegraph-prompt"] } }, { spawn, files: [], exists: indexed }), "");
    assert.equal(runCodegraphPrompt({ ...payload, cwd: "/elsewhere" }, {}, { spawn, files: [], exists: indexed }), "");
    const own = join(scratch, "own-codegraph.json");
    writeFileSync(own, JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: "codegraph prompt-hook" }] }] } }));
    assert.equal(runCodegraphPrompt(payload, {}, { spawn, files: [own], exists: indexed }), "");
    const notRecognized = () => ({ status: 1, stdout: "", stderr: "'codegraph' is not recognized as an internal or external command" });
    assert.equal(runCodegraphPrompt(payload, {}, { spawn: notRecognized, files: [], exists: indexed }), "");
  });
});

describe("shell-deletions", () => {
  it("logs pre and post snapshots of an opaque command when the ledger is on, and nothing when off", () => {
    const project = tempProject("deletions", { "kit.json": { project: "my-app", ledger: true }, "a.txt": "a", "b.txt": "b" });
    const git = (...args) => spawnSync("git", args, { cwd: project, encoding: "utf8" });
    git("init", "-q");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "init");
    const transcript = join(project, "t", "session-1.jsonl");
    const payload = (phase) => ({
      hook_event_name: phase,
      tool_name: "Bash",
      tool_use_id: "tool-1",
      transcript_path: transcript,
      cwd: project,
      tool_input: { command: "node scripts/clean.mjs" },
    });
    const env = { CLAUDE_PROJECT_DIR: project };
    assert.equal(runHook("shell-deletions.mjs", payload("PreToolUse"), env).status, 0);
    rmSync(join(project, "a.txt"));
    assert.equal(runHook("shell-deletions.mjs", payload("PostToolUse"), env).status, 0);
    const lines = readFileSync(join(project, "t", "session-1", "shell-deletions.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(lines.map((line) => line.phase), ["pre", "post"]);
    assert.deepEqual(lines[0].deleted, []);
    assert.equal(lines[1].deleted.length, 1);
    assert.match(lines[1].deleted[0], /a\.txt$/);

    writeFileSync(join(project, "kit.json"), JSON.stringify({ project: "my-app", ledger: true, hooks: { off: ["shell-deletions"] } }));
    assert.equal(runHook("shell-deletions.mjs", { ...payload("PreToolUse"), tool_use_id: "tool-2" }, env).status, 0);
    assert.equal(readFileSync(join(project, "t", "session-1", "shell-deletions.jsonl"), "utf8").includes("tool-2"), false);
    // The session plugin's former copy had its own id; listing that one still switches this off.
    writeFileSync(join(project, "kit.json"), JSON.stringify({ project: "my-app", ledger: true, hooks: { off: ["ledger-shell-deletions"] } }));
    assert.equal(runHook("shell-deletions.mjs", { ...payload("PreToolUse"), tool_use_id: "tool-3" }, env).status, 0);
    assert.equal(readFileSync(join(project, "t", "session-1", "shell-deletions.jsonl"), "utf8").includes("tool-3"), false);
  });

  it("credits the old side of a rename, not the entry after it", () => {
    const project = tempProject("deletions-rename", { "kit.json": { project: "my-app", ledger: true }, "a.txt": "a", "b.txt": "b", "c.txt": "c" });
    const git = (...args) => spawnSync("git", args, { cwd: project, encoding: "utf8" });
    git("init", "-q");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-qm", "init");
    const transcript = join(project, "t", "session-1.jsonl");
    const payload = (phase) => ({ hook_event_name: phase, tool_name: "Bash", tool_use_id: "tool-r", transcript_path: transcript, cwd: project, tool_input: { command: "node scripts/move.mjs" } });
    const env = { CLAUDE_PROJECT_DIR: project };
    assert.equal(runHook("shell-deletions.mjs", payload("PreToolUse"), env).status, 0);
    // A staged rename prints `R  moved.txt\0a.txt`; a plain delete follows it in the same output.
    git("mv", "a.txt", "moved.txt");
    rmSync(join(project, "c.txt"));
    assert.equal(runHook("shell-deletions.mjs", payload("PostToolUse"), env).status, 0);
    const post = readFileSync(join(project, "t", "session-1", "shell-deletions.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line)).find((line) => line.phase === "post");
    assert.deepEqual(post.deleted.map((path) => path.split(/[\\/]/).pop()).sort(), ["a.txt", "c.txt"]);
  });

  it("reads kit.json from the checkout holding the payload's cwd, not CLAUDE_PROJECT_DIR", () => {
    const main = tempProject("deletions-main", { "kit.json": { project: "my-app", ledger: true }, "a.txt": "a" });
    const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });
    git(main, "init", "-q");
    git(main, "add", ".");
    git(main, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-qm", "init");
    const worktree = join(scratch, "deletions-wt");
    git(main, "worktree", "add", "-q", "-b", "wt", worktree);
    writeFileSync(join(worktree, "kit.json"), JSON.stringify({ project: "my-app", ledger: true, hooks: { off: ["shell-deletions"] } }));
    const transcript = join(scratch, "deletions-wt-t", "session-1.jsonl");
    const payload = { hook_event_name: "PreToolUse", tool_name: "Bash", tool_use_id: "tool-w", transcript_path: transcript, cwd: worktree, tool_input: { command: "node x.mjs" } };
    // The app may name the main checkout in CLAUDE_PROJECT_DIR for a worktree session (unverified).
    for (const script of ["shell-deletions.mjs", "shell-pre.mjs"]) {
      assert.equal(runHook(script, payload, { CLAUDE_PROJECT_DIR: main }).status, 0);
    }
    assert.equal(existsSync(join(scratch, "deletions-wt-t", "session-1", "shell-deletions.jsonl")), false);
  });
});

describe("session-start", () => {
  it("prints the always-on rules, and nothing when every duty is off", () => {
    const on = tempProject("ss-on", { "kit.json": { project: "my-app", hooks: { off: ["update-check", "tools-check"] } } });
    const result = runHook("session-start.mjs", { source: "startup" }, { CLAUDE_PROJECT_DIR: on });
    assert.equal(result.status, 0);
    assert.match(result.stdout, /^# agent-kit core rules/);
    assert.match(result.stdout, /## Chat output/);
    assert.match(result.stdout, /## Shell \(per OS\)/);
    assert.match(result.stdout, /## Tooling limits/);
    const off = tempProject("ss-off", { "kit.json": { project: "my-app", hooks: { off: ["rules", "update-check", "tools-check"] } } });
    const quiet = runHook("session-start.mjs", { source: "startup" }, { CLAUDE_PROJECT_DIR: off });
    assert.equal(quiet.status, 0);
    assert.equal(quiet.stdout, "");
  });

  it("runs as two hooks, rules and checks, each printing only its own duties", () => {
    const hooks = JSON.parse(readFileSync(join(core, "hooks", "hooks.json"), "utf8")).hooks.SessionStart[0].hooks.map((hook) => hook.command);
    assert.deepEqual(hooks.map((command) => command.split(" ").at(-1)), ["rules", "checks"]);
    const project = tempProject("ss-split", { "kit.json": { project: "my-app", hooks: { off: ["update-check", "tools-check"] } } });
    const rules = runHook("session-start.mjs", { source: "startup" }, { CLAUDE_PROJECT_DIR: project }, ["rules"]);
    assert.match(rules.stdout, /^# agent-kit core rules/);
    const checks = runHook("session-start.mjs", { source: "startup" }, { CLAUDE_PROJECT_DIR: project }, ["checks"]);
    assert.equal(checks.status, 0);
    assert.equal(checks.stdout, "");
  });

  it("names a kit.json that does not parse first in the checks hook, after a compaction too, and on every prompt (#119)", () => {
    const project = tempProject("ss-broken", { "kit.json": '{ "project": "my-app", }' });
    const checks = runHook("session-start.mjs", { source: "compact", cwd: project }, { CLAUDE_PROJECT_DIR: project }, ["checks"]);
    assert.equal(checks.status, 0);
    assert.match(checks.stdout, /^⚠︎ kit\.json does not parse \(.+\)\. Until it is fixed, the kit's hooks run on defaults/);
    const rules = runHook("session-start.mjs", { source: "startup", cwd: project }, { CLAUDE_PROJECT_DIR: project }, ["rules"]);
    assert.doesNotMatch(rules.stdout, /does not parse/, "said once, by the checks hook");
    const prompt = runHook("codegraph-prompt.mjs", { prompt: "hello", cwd: project }, { CLAUDE_PROJECT_DIR: project });
    assert.equal(prompt.status, 0);
    assert.match(prompt.stdout, /^⚠︎ kit\.json does not parse/);
    writeFileSync(join(project, "kit.json"), '{ "project": "my-app" }');
    assert.equal(runHook("codegraph-prompt.mjs", { prompt: "hello", cwd: project }, { CLAUDE_PROJECT_DIR: project }).stdout, "");
  });

  it("keeps project-specific rows out of the rules", () => {
    const rules = readFileSync(join(core, "rules", "always-on.md"), "utf8");
    for (const word of ["Fallow health baseline", "lefthook", "worktree-flow", "git-commit-session", "VPN"]) {
      assert.equal(rules.includes(word), false, word);
    }
  });

  it("check-runner keeps its order, no-extra-command and seconds rules", () => {
    // A caller may list a step that writes a file and the step that reads it: the order is the contract.
    const runner = readFileSync(join(core, "agents", "check-runner.md"), "utf8");
    // Seconds come from kit-step (#118): measured, or left out, never `?s` and never a second run.
    for (const promise of ["Send a step only after the previous step's result has come back", "not even a read-only one", "kit-step <<'KIT_STEP'", "never write `?s`", "Never run a step again to get a time", "reading it is not a re-run"]) {
      assert.ok(runner.includes(promise), promise);
    }
  });

  it("words an update notice for the user copy, and clears a project copy with kit installs", () => {
    const user = updateText([{ plugin: "core", marketplace: "agent-kit", scope: "user", installed: "a".repeat(40), latest: "b".repeat(40), ref: "stable", loaded: true, userInstalled: "a".repeat(40) }]);
    assert.match(user, /core@agent-kit: aaaaaaaaaaaa installed, stable is bbbbbbbbbbbb/);
    assert.match(user, /claude plugin marketplace update agent-kit/);
    assert.match(user, /claude plugin update core@agent-kit --scope user/);
    assert.doesNotMatch(user, /kit installs/);
    const project = updateText([{ plugin: "core", marketplace: "agent-kit", scope: "project", installed: "a".repeat(40), latest: "b".repeat(40), ref: "stable", loaded: true, userInstalled: "b".repeat(40) }]);
    assert.match(project, /core@agent-kit \(project copy, loaded instead of the user copy\): aaaaaaaaaaaa installed/);
    assert.match(project, /claude plugin update core@agent-kit --scope user/);
    assert.match(project, /^ {4}claude plugin marketplace update agent-kit; claude plugin update core@agent-kit --scope user; kit installs --clean$/m);
    assert.doesNotMatch(project, /--scope project/);
    const noUser = updateText([{ plugin: "core", marketplace: "agent-kit", scope: "project", installed: "a".repeat(40), latest: "b".repeat(40), ref: "stable", loaded: true, userInstalled: null }]);
    assert.match(noUser, /claude plugin install core@agent-kit --scope user/);
    assert.equal(updateText([]), "");
  });

  it("lists the first lagging plugins and folds the rest into a count the command still covers", () => {
    const lagging = Array.from({ length: UPDATE_ROWS + 2 }, (_, i) => ({ plugin: `p${i}`, marketplace: "agent-kit", scope: "user", installed: "a".repeat(40), latest: "b".repeat(40), ref: "stable", loaded: true }));
    const text = updateText(lagging);
    assert.equal(text.match(/^- p\d+@/gm)?.length, UPDATE_ROWS);
    assert.match(text, /^- and 2 more, each named in the command below$/m);
    for (const { plugin } of lagging) assert.match(text, new RegExp(`claude plugin update ${plugin}@agent-kit --scope user`));
    assert.doesNotMatch(updateText(lagging.slice(0, UPDATE_ROWS)), /more, each named/);
  });

  it("joins several plugins' update commands into one line, catalogs first", () => {
    const item = (plugin, marketplace, scope = "user") => ({ plugin, marketplace, scope, userInstalled: "a" });
    assert.equal(
      combinedUpdateCommand([item("core", "agent-kit"), item("extra", "overlay", "project"), item("sdlc", "agent-kit")]),
      "claude plugin marketplace update agent-kit; claude plugin marketplace update overlay; claude plugin update core@agent-kit --scope user; claude plugin update extra@overlay --scope user; claude plugin update sdlc@agent-kit --scope user; kit installs --clean",
    );
  });
});

describe("update-check", () => {
  it("picks the peeled tag, then the tag, then a branch", () => {
    const output = "111\trefs/tags/stable\n222\trefs/tags/stable^{}\n333\trefs/heads/main\n";
    assert.equal(pickRemoteSha(output, "stable"), "222");
    assert.equal(pickRemoteSha("111\trefs/tags/stable\n", "stable"), "111");
    assert.equal(pickRemoteSha(output, "main"), "333");
    assert.equal(pickRemoteSha(output, "nope"), null);
  });

  it("flags commit-versioned plugins that lag their ref, for this project only", () => {
    const sha = (c) => c.repeat(40);
    const state = {
      marketplaces: {
        "agent-kit": { source: { source: "github", repo: "owner/agent-kit", ref: "stable" } },
        other: { source: { source: "github", repo: "owner/other" } },
      },
      installed: {
        "core@agent-kit": [{ scope: "user", version: sha("a").slice(0, 12), gitCommitSha: sha("a") }],
        "sdlc@agent-kit": [
          { scope: "project", projectPath: "/work/my-app", version: sha("b").slice(0, 12), gitCommitSha: sha("b") },
          { scope: "project", projectPath: "/work/elsewhere", version: sha("a").slice(0, 12), gitCommitSha: sha("a") },
        ],
        "tool@other": [{ scope: "user", version: "1.0.0", gitCommitSha: sha("c") }],
      },
    };
    const asked = [];
    const { lagging, checked } = checkUpdates({
      root: "/work/my-app",
      state,
      resolveSha: (remote) => {
        asked.push(remote);
        return sha("b");
      },
    });
    assert.deepEqual(checked.map((item) => item.plugin), ["core", "sdlc"]);
    assert.deepEqual(lagging.map((item) => item.plugin), ["core"]);
    assert.deepEqual(asked, [{ url: "https://github.com/owner/agent-kit.git", ref: "stable" }]);
    assert.deepEqual(updateCommands(lagging[0]), ["claude plugin marketplace update agent-kit", "claude plugin update core@agent-kit --scope user"]);
  });

  const sha = (c) => c.repeat(40);
  const kitState = (registered) => ({
    marketplaces: { "agent-kit": { source: { source: "github", repo: "owner/agent-kit", ...registered } } },
    installed: { "core@agent-kit": [{ scope: "user", version: sha("a").slice(0, 12), gitCommitSha: sha("a") }] },
  });
  const cacheKey = (ref) => `agent-kit https://github.com/owner/agent-kit.git ${ref}`;

  it("fresh reads the remote past a recent cache entry that still names the installed commit", () => {
    const cacheFile = join(tempProject("update-fresh"), "update-check.json");
    const now = 1_000_000_000;
    writeFileSync(cacheFile, JSON.stringify({ [cacheKey("stable")]: { sha: sha("a"), at: now - 60_000 } }));
    const state = kitState({ ref: "stable" });
    const cached = checkUpdates({ state, cacheFile, now, resolveSha: () => sha("b") });
    assert.deepEqual(cached.lagging, [], "the session-start check trusts an agreeing cache younger than an hour");
    const fresh = checkUpdates({ state, cacheFile, now, fresh: true, resolveSha: () => sha("b") });
    assert.equal(fresh.lagging.length, 1);
    assert.equal(fresh.lagging[0].latest, sha("b"));
    assert.equal(fresh.lagging[0].from, "remote");
    assert.equal(JSON.parse(readFileSync(cacheFile, "utf8"))[cacheKey("stable")].sha, sha("b"));
  });

  // #75: right after a release the cache still names the previous one, and an updated plugin read
  // as behind it, with the older commit named as the channel's.
  it("reads the remote again before a cached SHA calls an installed plugin behind", () => {
    const cacheFile = join(tempProject("update-recheck"), "update-check.json");
    const now = 1_000_000_000;
    writeFileSync(cacheFile, JSON.stringify({ [cacheKey("stable")]: { sha: sha("p"), at: now - 60_000 } }));
    const state = kitState({ ref: "stable" });
    const asked = [];
    const resolveSha = (remote) => {
      asked.push(remote.ref);
      return sha("a");
    };
    const { lagging, checked } = checkUpdates({ state, cacheFile, now, resolveSha });
    assert.deepEqual(lagging, [], "the install is the new release, which the remote names");
    assert.equal(checked[0].from, "remote");
    assert.deepEqual(asked, ["stable"]);
    assert.equal(JSON.parse(readFileSync(cacheFile, "utf8"))[cacheKey("stable")].sha, sha("a"));
    asked.length = 0;
    checkUpdates({ state, cacheFile, now: now + 1, resolveSha });
    assert.deepEqual(asked, [], "once the cache agrees, the next start reads nothing");
  });

  it("keeps the cached answer when that second read fails", () => {
    const cacheFile = join(tempProject("update-recheck-offline"), "update-check.json");
    const now = 1_000_000_000;
    writeFileSync(cacheFile, JSON.stringify({ [cacheKey("stable")]: { sha: sha("b"), at: now - 60_000 } }));
    const { lagging } = checkUpdates({ state: kitState({ ref: "stable" }), cacheFile, now, resolveSha: () => null });
    assert.deepEqual(lagging.map(({ latest, from }) => ({ latest, from })), [{ latest: sha("b"), from: "cache" }]);
    assert.equal(JSON.parse(readFileSync(cacheFile, "utf8"))[cacheKey("stable")].sha, sha("b"), "a failed recheck keeps the last good SHA");
  });

  it("reads an agreeing cache again after an hour, so a new release shows within the hour", () => {
    const cacheFile = join(tempProject("update-hour"), "update-check.json");
    const now = 1_000_000_000;
    writeFileSync(cacheFile, JSON.stringify({ [cacheKey("stable")]: { sha: sha("a"), at: now - 61 * 60_000 } }));
    const { lagging } = checkUpdates({ state: kitState({ ref: "stable" }), cacheFile, now, resolveSha: () => sha("b") });
    assert.deepEqual(lagging.map((item) => item.latest), [sha("b")]);
  });

  it("reads one marketplace once, though one of its plugins agrees with the cache and another does not", () => {
    const cacheFile = join(tempProject("update-recheck-shared"), "update-check.json");
    const now = 1_000_000_000;
    writeFileSync(cacheFile, JSON.stringify({ [cacheKey("stable")]: { sha: sha("a"), at: now - 60_000 } }));
    const state = kitState({ ref: "stable" });
    state.installed["sdlc@agent-kit"] = [{ scope: "user", version: sha("b").slice(0, 12), gitCommitSha: sha("b") }];
    let reads = 0;
    const { lagging } = checkUpdates({ state, cacheFile, now, resolveSha: () => (reads += 1, sha("b")) });
    assert.equal(reads, 1);
    assert.deepEqual(lagging.map((item) => item.plugin), ["core"], "core, asked first, still gets the answer sdlc's install had read");
  });

  it("fresh falls back to the cached SHA, marked as such, when the remote cannot be read", () => {
    const cacheFile = join(tempProject("update-fresh-offline"), "update-check.json");
    const now = 1_000_000_000;
    writeFileSync(cacheFile, JSON.stringify({ [cacheKey("stable")]: { sha: sha("a"), at: now - 3 * 3600_000 } }));
    const { checked } = checkUpdates({ state: kitState({ ref: "stable" }), cacheFile, now, fresh: true, resolveSha: () => null });
    assert.deepEqual(
      checked.map(({ latest, from, cachedAt }) => ({ latest, from, cachedAt })),
      [{ latest: sha("a"), from: "cache", cachedAt: now - 3 * 3600_000 }],
    );
    assert.equal(JSON.parse(readFileSync(cacheFile, "utf8"))[cacheKey("stable")].sha, sha("a"), "a failed fresh read keeps the last good SHA");
  });

  it("keeps all remote reads inside one budget and caches the skipped ones as misses", () => {
    const cacheFile = join(tempProject("update-budget"), "update-check.json");
    const names = ["a", "b", "c", "d"];
    const state = {
      marketplaces: Object.fromEntries(names.map((n) => [`mk-${n}`, { source: { source: "git", url: `https://example.com/${n}.git` } }])),
      installed: Object.fromEntries(names.map((n) => [`p@mk-${n}`, [{ scope: "user", version: sha(n).slice(0, 12), gitCommitSha: sha(n) }]])),
    };
    let clock = 0;
    const limits = [];
    // Every remote hangs until its timeout, as on a network that drops packets.
    const resolveSha = (_remote, timeoutMs) => {
      limits.push(timeoutMs);
      clock += timeoutMs;
      return null;
    };
    const { checked } = checkUpdates({ state, cacheFile, timeoutMs: 4000, budgetMs: 10_000, clock: () => clock, now: 5, resolveSha });
    assert.deepEqual(limits, [4000, 4000, 2000]);
    assert.ok(clock <= 10_000);
    assert.equal(checked.length, 4);
    const cache = JSON.parse(readFileSync(cacheFile, "utf8"));
    assert.equal(Object.keys(cache).length, 4, "the skipped remote is remembered as a miss, so the next start skips it too");
    assert.ok(Object.values(cache).every((entry) => entry.sha === null));
    limits.length = 0;
    checkUpdates({ state, cacheFile, budgetMs: 10_000, clock: () => clock, now: 6, resolveSha });
    assert.deepEqual(limits, [], "a fresh miss cache costs the next session start nothing");
  });

  it("compares against the project's declared ref and keeps the registered one", () => {
    const asked = [];
    const { lagging } = checkUpdates({
      state: kitState({}),
      declared: { "agent-kit": { source: "github", repo: "owner/agent-kit", ref: "stable" } },
      resolveSha: (remote) => {
        asked.push(remote.ref);
        return sha("b");
      },
    });
    assert.deepEqual(asked, ["stable"]);
    assert.equal(lagging[0].ref, "stable");
    assert.equal(lagging[0].registeredRef, "HEAD");
    assert.match(updateText(lagging), /registered agent-kit \(HEAD, project wants stable\)/);
  });

  it("checks a plugin whose catalog entry names its own repository against that repository's ref", () => {
    const location = tempProject("own-source-marketplace", {
      ".claude-plugin/marketplace.json": {
        name: "my-kit",
        plugins: [
          { name: "inside", source: "./plugins/inside" },
          { name: "outside", source: { source: "github", repo: "owner/outside-plugin", ref: "local" } },
          { name: "pinned", source: { source: "url", url: "https://example.com/pinned.git", sha: sha("p") } },
        ],
      },
    });
    const record = (c) => [{ scope: "user", version: sha(c).slice(0, 12), gitCommitSha: sha(c) }];
    const state = {
      marketplaces: { "my-kit": { source: { source: "github", repo: "owner/my-kit" }, installLocation: location } },
      installed: { "inside@my-kit": record("a"), "outside@my-kit": record("o"), "pinned@my-kit": record("p") },
    };
    const asked = [];
    const { checked, lagging } = checkUpdates({
      state,
      resolveSha: (remote) => {
        asked.push(`${remote.url} ${remote.ref}`);
        return remote.url.includes("outside") ? sha("o") : sha("m");
      },
    });
    assert.deepEqual(asked.sort(), ["https://github.com/owner/my-kit.git HEAD", "https://github.com/owner/outside-plugin.git local"]);
    assert.deepEqual(
      checked.map(({ plugin, ref, from, source }) => ({ plugin, ref, from, source })),
      [
        { plugin: "inside", ref: "HEAD", from: "remote", source: null },
        { plugin: "outside", ref: "local", from: "remote", source: "https://github.com/owner/outside-plugin.git" },
        { plugin: "pinned", ref: "HEAD", from: "pinned", source: "https://example.com/pinned.git" },
      ],
    );
    assert.deepEqual(lagging.map((item) => item.plugin), ["inside"], "only the plugin inside the marketplace lags its HEAD");
    const project = tempProject("own-source-doctor");
    const texts = checkVersions(project, { state, cacheFile: null, resolveSha: (remote) => (remote.url.includes("outside") ? sha("o") : sha("m")) }).map((finding) => `${finding.level} ${finding.text}`);
    assert.ok(texts.includes(`ok outside@my-kit (user) is at local ${sha("o").slice(0, 12)} (read from the remote, plugin source https://github.com/owner/outside-plugin.git)`), texts.join("\n"));
    assert.ok(texts.includes(`ok pinned@my-kit (user) is at the commit its catalog entry pins ${sha("p").slice(0, 12)} (pinned, plugin source https://example.com/pinned.git)`), texts.join("\n"));
  });

  it("caches outside a hook in the folder the hook uses, core-agent-kit", () => {
    const configDir = tempProject("claude-config", { "plugins/data/.keep": "" });
    const run = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", `import { defaultCacheFile } from ${JSON.stringify(pathToFileURL(join(core, "src", "update-check.mjs")).href)}; console.log(defaultCacheFile());`],
      { encoding: "utf8", env: { ...process.env, CLAUDE_CONFIG_DIR: configDir, CLAUDE_PLUGIN_DATA: "" } },
    );
    assert.equal(run.stdout.trim(), join(configDir, "plugins", "data", "core-agent-kit", "update-check.json"), run.stderr);
  });
});

describe("new plugins in a kit marketplace", () => {
  const sha = "0123456789abcdef0123456789abcdef01234567";
  const kitInstall = [{ scope: "user", version: sha.slice(0, 12), gitCommitSha: sha }];
  const state = {
    marketplaces: {},
    installed: {
      "core@agent-kit": kitInstall,
      "svelte@agent-kit": kitInstall,
      "docs@big-catalog": [{ scope: "user", version: "2.1.0" }],
    },
  };
  const catalogs = {
    "agent-kit": [{ name: "core" }, { name: "svelte" }, { name: "web-ext", description: "Browser extensions on Manifest V3" }, { name: "python" }],
    "big-catalog": [{ name: "docs" }, { name: "one-of-many" }],
  };
  const catalog = (marketplace) => catalogs[marketplace] ?? null;

  it("names a kit marketplace's plugins installed at no scope, never a versioned catalog's, nor one named before", () => {
    const found = newPlugins(state, catalog, new Set(["python@agent-kit"]));
    assert.deepEqual(found.map((item) => item.id), ["web-ext@agent-kit"]);
    assert.equal(found[0].description, "Browser extensions on Manifest V3");
  });

  it("names each new plugin once, remembering it in the plugin's data folder", () => {
    const offeredFile = join(scratch, "data", "plugins-offered.json");
    const first = offerNewPlugins({ offeredFile, state, catalog });
    // In the catalog's own order.
    assert.deepEqual(first.map((item) => item.id), ["web-ext@agent-kit", "python@agent-kit"]);
    assert.deepEqual(offerNewPlugins({ offeredFile, state, catalog }), []);
    catalogs["agent-kit"].push({ name: "go" });
    assert.deepEqual(offerNewPlugins({ offeredFile, state, catalog }).map((item) => item.id), ["go@agent-kit"]);
    assert.deepEqual(offerNewPlugins({ offeredFile: null, state, catalog }), []);
  });

  it("reads a marketplace's catalog from its local clone", () => {
    const clone = tempProject("catalog-clone", { ".claude-plugin/marketplace.json": { plugins: [{ name: "web-ext" }] } });
    const read = catalogReader({ marketplaces: { "agent-kit": { installLocation: clone } } });
    assert.deepEqual(read("agent-kit"), [{ name: "web-ext" }]);
    assert.equal(read("unknown"), null);
  });

  it("words the note with one install line at user scope", () => {
    const text = newPluginsText([
      { id: "web-ext@agent-kit", plugin: "web-ext", marketplace: "agent-kit", description: "Browser extensions on Manifest V3" },
      { id: "python@agent-kit", plugin: "python", marketplace: "agent-kit", description: "" },
    ]);
    assert.match(text, /^## agent-kit new plugins/);
    assert.match(text, /^- web-ext@agent-kit: Browser extensions on Manifest V3$/m);
    assert.match(text, /^- python@agent-kit$/m);
    assert.match(text, /^ {4}claude plugin install web-ext@agent-kit --scope user; claude plugin install python@agent-kit --scope user$/m);
    assert.equal(newPluginsText([]), "");
  });
});

describe("schema-check", () => {
  const schema = JSON.parse(readFileSync(join(core, "schema", "kit.schema.json"), "utf8"));
  const ajv = new Ajv2020({ allErrors: true, strict: true }).compile(schema);
  const minimal = { project: "my-app" };
  const cases = {
    example: JSON.parse(readFileSync(join(repo, "examples", "kit.json"), "utf8")),
    minimal,
    "missing project": {},
    "unknown top-level key": { ...minimal, extra: true },
    "lower-case item prefix": { ...minimal, itemPrefix: "app" },
    "absolute path": { ...minimal, paths: { docs: "/docs" } },
    "path leaving the repo": { ...minimal, paths: { ledger: "../ledger" } },
    "unknown command": { ...minimal, commands: { deploy: "make deploy" } },
    "port out of range": { ...minimal, devServer: { port: 70000 } },
    "port not an integer": { ...minimal, devServer: { port: 51.5 } },
    "duplicate hook ids": { ...minimal, hooks: { off: ["rules", "rules"] } },
    "bad hook id": { ...minimal, hooks: { off: ["Rules!"] } },
    "empty command": { ...minimal, commands: { test: "" } },
    "ledger not boolean": { ...minimal, ledger: "yes" },
    "lintOnEdit ok": { ...minimal, lintOnEdit: { command: "eslint {file}", match: ["*.ts"] } },
    "lintOnEdit without a command": { ...minimal, lintOnEdit: { match: ["*.ts"] } },
    "lintOnEdit empty glob": { ...minimal, lintOnEdit: { command: "eslint", match: [""] } },
    "dev and install commands": { ...minimal, commands: { dev: "npm run dev", install: "npm ci" } },
    "lintOnEdit list": { ...minimal, lintOnEdit: [{ command: "eslint {file}", match: ["*.ts"] }, { command: "i18n-check", match: ["locales/*.json"] }] },
    "lintOnEdit empty list": { ...minimal, lintOnEdit: [] },
    "lintOnEdit list with a bad rule": { ...minimal, lintOnEdit: [{ command: "eslint" }, { match: ["*.ts"] }] },
    "lintOnEdit list with an unknown key": { ...minimal, lintOnEdit: [{ command: "eslint", files: ["*.ts"] }] },
    "lintOnEdit a string": { ...minimal, lintOnEdit: "eslint" },
    "checks ok": { ...minimal, checks: { i18n: ["a", "b"], docs: ["c"] } },
    "checks empty suite": { ...minimal, checks: { i18n: [] } },
    "checks named like a command": { ...minimal, checks: { test: ["a"] } },
    "checks named all": { ...minimal, checks: { all: ["a"] } },
    "checks bad name": { ...minimal, checks: { "I18N!": ["a"] } },
    "checks not a list": { ...minimal, checks: { i18n: "a" } },
    "preflight ok": { ...minimal, preflight: { docs: { description: "Docs review", match: ["docs/**"], remindAfter: 3 }, audit: { description: "Audit", command: "npm run audit" } } },
    "preflight without description": { ...minimal, preflight: { docs: { command: "x" } } },
    "preflight remindAfter zero": { ...minimal, preflight: { docs: { description: "x", remindAfter: 0 } } },
    "preflight unknown key": { ...minimal, preflight: { docs: { description: "x", every: 3 } } },
    "preflight bad id": { ...minimal, preflight: { "Docs Review": { description: "x" } } },
  };
  for (const [name, manifest] of Object.entries(cases)) {
    it(`agrees with Ajv: ${name}`, () => {
      assert.equal(validate(manifest, schema).length === 0, ajv(manifest));
    });
  }

  it("accepts lintOnEdit, commands.dev and commands.install", () => {
    const kit = { project: "my-app", lintOnEdit: { command: "eslint {file}", match: ["*.ts"] }, commands: { dev: "npm run dev", install: "npm ci" } };
    const project = tempProject("doctor-kit", { "kit.json": kit });
    const { findings } = checkKitJson(project, schema);
    assert.deepEqual(findings.map((finding) => finding.level), ["ok"]);
  });

  it("accepts a list of lintOnEdit rules, check suites and preflight steps", () => {
    const kit = {
      project: "my-app",
      lintOnEdit: [{ command: "eslint {file}", match: ["*.ts"] }, { command: "i18n-check", match: ["locales/*.json"] }],
      checks: { i18n: ["pnpm run i18n:check"] },
      preflight: { docs: { description: "Docs review" } },
    };
    const { findings } = checkKitJson(tempProject("doctor-kit-lists", { "kit.json": kit }), schema);
    assert.deepEqual(findings.map((finding) => finding.level), ["ok"]);
  });

  it("fails a check suite named like a command", () => {
    const { findings } = checkKitJson(tempProject("doctor-kit-suite", { "kit.json": { project: "my-app", checks: { build: ["x"] } } }), schema);
    assert.ok(findings.some((finding) => finding.level === "fail" && finding.text.includes('"build"')));
  });

  it("fails a lintOnEdit without a command", () => {
    const project = tempProject("doctor-kit-bad", { "kit.json": { project: "my-app", lintOnEdit: { match: ["*.ts"] } } });
    const { findings } = checkKitJson(project, schema);
    assert.ok(findings.some((finding) => finding.level === "fail"));
  });
});

describe("doctor settings", () => {
  const userDir = tempProject("user-home", { "settings.json": {} });

  it("fails when the base marketplace or a needed plugin is missing", () => {
    const project = tempProject("doctor-bare", { ".claude/settings.json": { enabledPlugins: { "org@overlay": true } } });
    const findings = checkSettings(project, { project: "my-app", ledger: true }, userDir);
    const fails = findings.filter((finding) => finding.level === "fail").map((finding) => finding.text);
    assert.ok(fails.some((text) => text.startsWith("core@agent-kit")));
    assert.ok(fails.some((text) => text.startsWith("session@agent-kit")));
    assert.ok(fails.some((text) => text.includes("marketplace agent-kit") && text.includes("S3a")));
    assert.ok(fails.some((text) => text.includes("marketplace overlay")));
  });

  it("passes a project that declares both marketplaces and enables core", () => {
    const project = tempProject("doctor-good", {
      ".claude/settings.json": {
        extraKnownMarketplaces: { "agent-kit": { source: {} }, overlay: { source: {} } },
        enabledPlugins: { "core@agent-kit": true, "org@overlay": true },
      },
    });
    assert.deepEqual(checkSettings(project, { project: "my-app" }, userDir).filter((finding) => finding.level !== "ok"), []);
  });

  it("accepts the kit's own repo without declaring its marketplace, and only that repo", () => {
    const home = tempProject("user-home-kit", { "settings.json": { enabledPlugins: { "core@agent-kit": true } } });
    const kitRepo = (name, marketplace) =>
      tempProject(name, {
        ".claude-plugin/marketplace.json": { name: marketplace, plugins: [{ name: "core", source: "./plugins/core" }] },
        "plugins/core/.claude-plugin/plugin.json": { name: "core" },
      });
    const levels = (dir) => checkSettings(dir, { project: "my-kit" }, home).map((finding) => `${finding.level} ${finding.text}`);
    for (const strict of [false, true]) {
      const findings = checkSettings(kitRepo("doctor-kit-repo", "agent-kit"), { project: "my-kit" }, home, { repoOnly: strict });
      assert.deepEqual(findings.filter((finding) => finding.level !== "ok"), [], `strict: ${strict}`);
      assert.ok(findings.some((finding) => /core@agent-kit is this repo's own plugin \(plugins\/core\)/.test(finding.text)));
      assert.ok(findings.some((finding) => /marketplace agent-kit is this repo's own/.test(finding.text)));
    }
    // A consumer project, and an overlay kit's repo, still need the base kit declared and enabled.
    for (const dir of [tempProject("doctor-consumer", {}), kitRepo("doctor-overlay-repo", "overlay")]) {
      const found = levels(dir);
      assert.ok(found.some((line) => line.startsWith("warn core@agent-kit (always) is enabled only for you")), found.join("\n"));
      assert.ok(found.some((line) => line.startsWith("fail marketplace agent-kit is not declared")), found.join("\n"));
    }
    // A marketplace.json whose core source is not a plugin folder does not make the repo the kit.
    const broken = tempProject("doctor-kit-no-source", { ".claude-plugin/marketplace.json": { name: "agent-kit", plugins: [{ name: "core", source: "./plugins/core" }] } });
    assert.ok(levels(broken).some((line) => line.startsWith("warn core@agent-kit")));
  });

  it("warns when this machine or the user's settings hold the marketplace at another ref", () => {
    const stable = { source: { source: "github", repo: "owner/agent-kit", ref: "stable" } };
    const refless = { source: { source: "github", repo: "owner/agent-kit" } };
    const home = tempProject("user-home-refless", {
      "settings.json": { extraKnownMarketplaces: { "agent-kit": refless } },
      "plugins/known_marketplaces.json": { "agent-kit": refless },
    });
    const project = tempProject("doctor-ref", {
      ".claude/settings.json": { extraKnownMarketplaces: { "agent-kit": stable }, enabledPlugins: { "core@agent-kit": true } },
    });
    const warns = checkSettings(project, { project: "my-app" }, home).filter((finding) => finding.level === "warn").map((finding) => finding.text);
    assert.equal(warns.length, 2);
    assert.match(warns[0], /user settings\.json declares it with no ref \(HEAD\).*add "ref": "stable".*claude plugin marketplace add owner\/agent-kit#stable/);
    assert.match(warns[1], /registered on this machine with no ref \(HEAD\).*After the user settings fix/);
    assert.deepEqual(checkMarketplaceRefs({ "agent-kit": stable }, { "agent-kit": stable }, { "agent-kit": stable }), []);
    assert.deepEqual(checkMarketplaceRefs({ "agent-kit": refless }, {}, { "agent-kit": stable }), [], "a project that names no ref accepts any");
  });

  it("reports a plugin behind the remote even when the cache says it is current", () => {
    const project = tempProject("doctor-versions");
    const sha = (c) => c.repeat(40);
    const state = {
      marketplaces: { "agent-kit": { source: { source: "github", repo: "owner/agent-kit", ref: "stable" } } },
      installed: { "core@agent-kit": [{ scope: "user", version: sha("a").slice(0, 12), gitCommitSha: sha("a") }] },
    };
    const cacheFile = join(project, "update-check.json");
    const now = 1_000_000_000;
    writeFileSync(cacheFile, JSON.stringify({ "agent-kit https://github.com/owner/agent-kit.git stable": { sha: sha("a"), at: now - 60_000 } }));
    const behind = checkVersions(project, { state, cacheFile, now, resolveSha: () => sha("b") });
    assert.equal(behind.length, 1);
    assert.equal(behind[0].level, "warn");
    assert.match(behind[0].text, /installed aaaaaaaaaaaa, stable on the remote is bbbbbbbbbbbb/);
    writeFileSync(cacheFile, JSON.stringify({ "agent-kit https://github.com/owner/agent-kit.git stable": { sha: sha("a"), at: now - 60_000 } }));
    const offline = checkVersions(project, { state, cacheFile, now, resolveSha: () => null });
    assert.equal(offline[0].level, "warn");
    assert.match(offline[0].text, /remote could not be read; a cached stable from \d+ min ago matches the installed aaaaaaaaaaaa; not proof/);
  });
});

describe("kit-owned files", () => {
  it("lists core's legacy files, agents, skills and duplicate hook entries", () => {
    const owned = ownedBy({ root: core, name: "core" }).files.map((file) => file.path);
    assert.ok(owned.includes(".claude/rules/agent-output-rules.md"));
    assert.ok(owned.includes(".claude/agents/check-runner.md"));
    assert.ok(owned.includes(".claude/commands/check.md"));
    const project = tempProject("owned", {
      ".claude/rules/agent-output-rules.md": "x",
      ".claude/commands/dev.md": "x",
      ".claude/rules/my-app-only.md": "x",
      ".claude/settings.json": { hooks: { PostToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: "node scripts/hooks/lint-edited-file.mjs" }] }] } },
    });
    const copies = findKitCopies(project, [{ root: core, name: "core" }]).map((copy) => copy.path);
    assert.deepEqual(copies.sort(), [
      ".claude/commands/dev.md",
      ".claude/rules/agent-output-rules.md",
      ".claude/settings.json (PostToolUse hook: lint-edited-file.mjs)",
    ]);
  });

  it("still claims a project copy under a renamed skill's or agent's former name", () => {
    const sdlc = join(repo, "plugins", "sdlc");
    const owned = ownedBy({ root: sdlc, name: "sdlc" }).files;
    const former = owned.find((file) => file.path === ".claude/skills/sdlc-plan");
    assert.equal(former?.note, "former name of skill sdlc:plan");
    assert.ok(owned.some((file) => file.path === ".claude/agents/sdlc-verifier.md"));
    const project = tempProject("owned-former", {
      ".claude/skills/sdlc-plan/SKILL.md": "x",
      ".claude/commands/svelte-runes.md": "x",
      ".claude/skills/my-app-plan/SKILL.md": "x",
    });
    const plugins = ["sdlc", "svelte"].map((name) => ({ root: join(repo, "plugins", name), name }));
    const copies = findKitCopies(project, plugins).map((copy) => copy.path);
    assert.deepEqual(copies.sort(), [".claude/commands/svelte-runes.md", ".claude/skills/sdlc-plan"]);
  });

  it("claims one JSON key with a `file#key.path` entry and leaves the project's own keys alone", () => {
    const overlay = tempProject("owned-json-key-plugin", {
      "kit-owned.json": { files: [".mcp.json#mcpServers.ui-docs", ".mcp.json#mcpServers.browser"] },
    });
    const plugins = [{ root: overlay, name: "overlay" }];
    const own = tempProject("owned-json-key-own", { ".mcp.json": { mcpServers: { "my-index": { command: "x" } } } });
    assert.deepEqual(findKitCopies(own, plugins), []);
    const mixed = tempProject("owned-json-key-mixed", {
      ".mcp.json": { mcpServers: { "my-index": { command: "x" }, browser: { command: "y" } } },
    });
    assert.deepEqual(findKitCopies(mixed, plugins).map((copy) => copy.path), [".mcp.json (mcpServers.browser)"]);
    assert.deepEqual(findKitCopies(tempProject("owned-json-key-none", {}), plugins), []);
  });

  it("counts an installed or sibling plugin only when the project enables it or a plugin that needs it", () => {
    const lang = tempProject("enabled-lang", { ".claude-plugin/plugin.json": { name: "lang" } });
    const overlay = tempProject("enabled-overlay", { ".claude-plugin/plugin.json": { name: "overlay", dependencies: ["base@kit"] } });
    const base = tempProject("enabled-base", { ".claude-plugin/plugin.json": { name: "base" } });
    const plugins = [
      { root: core, name: "core", source: "self" },
      { root: lang, name: "lang", source: "sibling" },
      { root: overlay, name: "overlay", source: "installed" },
      { root: base, name: "base", source: "installed" },
    ];
    const names = (dir) => enabledForProject(dir, plugins).map((plugin) => plugin.name);
    assert.deepEqual(names(tempProject("enabled-none", {})), ["core", "lang", "overlay", "base"]);
    const project = tempProject("enabled-some", { ".claude/settings.json": { enabledPlugins: { "overlay@ov": true, "lang@kit": true } } });
    assert.deepEqual(names(project), ["core", "lang", "overlay", "base"]);
    writeFileSync(join(project, ".claude", "settings.local.json"), JSON.stringify({ enabledPlugins: { "lang@kit": false } }));
    assert.deepEqual(names(project), ["core", "overlay", "base"]);
  });

  it("lists session's ledger scripts, commands and agent, and its duplicate hook entries", () => {
    const session = join(repo, "plugins", "session");
    const manifest = JSON.parse(readFileSync(join(session, "kit-owned.json"), "utf8"));
    for (const path of Object.keys(manifest.partial)) assert.ok(manifest.files.includes(path), `partial names a listed file: ${path}`);
    const owned = ownedBy({ root: session, name: "session" }).files.map((file) => file.path);
    assert.ok(owned.includes(".claude/agents/git-ops.md"));
    assert.ok(owned.includes(".claude/commands/close-out.md"));
    const project = tempProject("owned-session", {
      "scripts/hooks/session-ledger.mjs": "x",
      ".claude/commands/handoff.md": "x",
      ".claude/settings.json": { hooks: { Stop: [{ hooks: [{ type: "command", command: "node scripts/hooks/session-ledger.mjs" }] }] } },
    });
    const copies = findKitCopies(project, [{ root: session, name: "session" }]).map((copy) => copy.path);
    assert.deepEqual(copies.sort(), [
      ".claude/commands/handoff.md",
      ".claude/settings.json (Stop hook: session-ledger.mjs)",
      "scripts/hooks/session-ledger.mjs",
    ]);
  });
});

describe("kit text copied under another name", () => {
  const rule = readFileSync(join(core, "rules", "always-on.md"), "utf8");

  it("textLines drops short lines, list marks and front matter", () => {
    const lines = textLines("---\nname: x\n---\n# Title\n1. **Use English** in chat by default, always.\n- ok\n|  a table cell that is long enough |\n");
    assert.deepEqual([...lines], ["**use english** in chat by default, always.", "a table cell that is long enough"]);
  });

  it("flags core's rule pasted into a renamed rule file or CLAUDE.md, not a file that quotes a line", () => {
    const project = tempProject("renamed-rule", {
      ".claude/rules/house-style.md": `# Our house style\n\n${rule}\n\nProject line that the kit does not have at all.\n`,
      "CLAUDE.md": `# Project\n\n${rule.split("\n").slice(0, 3).join("\n")}\n`,
      ".claude/rules/own.md": "# Own\n\nA rule only this project has, long enough to count as a line.\n",
    });
    const copies = textCopies(project, { root: core, name: "core" });
    assert.deepEqual(copies.map((copy) => copy.path), [".claude/rules/house-style.md"]);
    assert.match(copies[0].note, /of core's rules\/always-on\.md/);
    const all = findKitCopies(project, [{ root: core, name: "core" }]);
    assert.ok(all.some((copy) => copy.path === ".claude/rules/house-style.md" && copy.plugin === "core"));
  });

  it("flags a kit skill copied under a new folder name once", () => {
    const skill = readFileSync(join(core, "skills", "check", "SKILL.md"), "utf8");
    const project = tempProject("renamed-skill", { ".claude/skills/run-checks/SKILL.md": skill, ".claude/skills/check/SKILL.md": skill });
    const paths = findKitCopies(project, [{ root: core, name: "core" }]).map((copy) => copy.path);
    assert.ok(paths.includes(".claude/skills/run-checks/SKILL.md"));
    assert.ok(paths.includes(".claude/skills/check"));
    assert.ok(!paths.includes(".claude/skills/check/SKILL.md"), "a same-name copy is named once, by its folder");
  });

  it("flags a copy in a folder whose name only starts with a kit skill's name", () => {
    const skill = readFileSync(join(core, "skills", "check", "SKILL.md"), "utf8");
    const project = tempProject("prefix-skill", { ".claude/skills/checks/SKILL.md": skill });
    const paths = findKitCopies(project, [{ root: core, name: "core" }]).map((copy) => copy.path);
    assert.deepEqual(paths, [".claude/skills/checks/SKILL.md"]);
  });

  it("flags a copy of a skill's supporting file, in a rule or beside a project skill", () => {
    const checks = readFileSync(join(core, "skills", "change-review", "checks.md"), "utf8");
    const project = tempProject("copied-checks", {
      ".claude/rules/review-checks.md": checks,
      ".claude/skills/my-review/SKILL.md": "---\nname: my-review\n---\nReview the change.\n",
      ".claude/skills/my-review/checks.md": checks,
    });
    const copies = textCopies(project, { root: core, name: "core" });
    assert.deepEqual(copies.map((copy) => copy.path).sort(), [".claude/rules/review-checks.md", ".claude/skills/my-review/checks.md"]);
    assert.match(copies[0].note, /of core's skills\/change-review\/checks\.md/);
  });
});

describe("adopt", () => {
  it("drafts kit.json from package.json and launch.json", () => {
    const project = tempProject("My App", {
      "package.json": { scripts: { check: "tsc", "lint:check": "eslint .", lint: "eslint --fix .", test: "vitest", dev: "vite" } },
      "pnpm-lock.yaml": "",
      ".claude/launch.json": { configurations: [{ name: "dev", port: 5173 }] },
    });
    const kit = starterKitJson(project);
    assert.equal(kit.project, "my-app");
    assert.deepEqual(kit.commands, { check: "pnpm run check", lint: "pnpm run lint:check", test: "pnpm test" });
    assert.deepEqual(kit.devServer, { port: 5173 });
    assert.equal(kit.ledger, false);
  });

  it("names the project after its repo, not a linked worktree's folder", () => {
    const main = tempProject("named-repo", { "README.md": "x" });
    const git = (...args) => spawnSync("git", args, { cwd: main, encoding: "utf8" });
    git("init", "-q");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init");
    const worktree = join(main, ".claude", "worktrees", "brave-otter-1a2b3c");
    git("worktree", "add", "-q", "-b", "w", worktree);
    assert.equal(repoName(worktree), "named-repo");
    git("remote", "add", "origin", "git@github.com:owner/real-name.git");
    assert.equal(repoName(worktree), "real-name");
  });

  it("takes an integration branch before origin/HEAD", () => {
    const main = tempProject("integration-branch", { "README.md": "x" });
    const git = (...args) => spawnSync("git", args, { cwd: main, encoding: "utf8" });
    git("init", "-q", "-b", "main");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init");
    assert.equal(baseBranch(main), "main");
    git("branch", "dev");
    assert.equal(baseBranch(main), "dev");
    assert.equal(starterKitJson(main).baseBranch, "dev");
  });

  it("finds the SDLC folder that already holds items", () => {
    const archived = tempProject("sdlc-archived", { "intent/archive/2026-01-01-x/intent.md": "x" });
    assert.equal(sdlcPath(archived), "intent");
    assert.deepEqual(starterKitJson(archived).paths, { sdlc: "intent" });
    const active = tempProject("sdlc-active", { "docs/specs/login/intent.md": "x", "intent/notes.md": "x" });
    assert.equal(sdlcPath(active), "docs/specs");
    const plain = tempProject("sdlc-default", { "docs/sdlc/a/intent.md": "x" });
    assert.equal(sdlcPath(plain), "docs/sdlc");
    assert.equal(starterKitJson(plain).paths, undefined);
    assert.equal(sdlcPath(tempProject("sdlc-none", { "README.md": "x" })), null);
  });

  it("guesses Python and Makefile commands when package.json has none", () => {
    const py = tempProject("py-app", {
      "pyproject.toml": "[project]\nname = 'x'\n\n[tool.ruff]\nline-length = 100\n\n[tool.mypy]\nstrict = true\n",
      "uv.lock": "",
      "tests/test_x.py": "",
      Makefile: "build:\n\tpython -m build\n",
    });
    assert.deepEqual(starterKitJson(py).commands, { check: "uv run mypy .", lint: "uv run ruff check .", test: "uv run pytest", build: "make build" });
    const plain = tempProject("py-plain", { ".python-version": "3.12", "pytest.ini": "" });
    assert.deepEqual(otherCommands(plain), { test: "pytest" });
    assert.deepEqual(otherCommands(plain, { test: "npm test" }), {}, "a command package.json gave wins");
  });

  it("adds marketplaces and plugins without changing what is there", () => {
    const { settings, changes } = mergeSettings(
      { enabledPlugins: { "core@agent-kit": false }, permissions: { allow: ["Bash(ls)"] } },
      { marketplaces: { "agent-kit": { source: "github", repo: "owner/agent-kit", ref: "stable" } }, plugins: ["core@agent-kit", "session@agent-kit"] },
    );
    assert.equal(settings.enabledPlugins["core@agent-kit"], false);
    assert.equal(settings.enabledPlugins["session@agent-kit"], true);
    assert.deepEqual(settings.permissions, { allow: ["Bash(ls)"] });
    assert.deepEqual(settings.extraKnownMarketplaces["agent-kit"], { source: { source: "github", repo: "owner/agent-kit", ref: "stable" } });
    assert.ok(changes.some((change) => change.startsWith("left as is: enabledPlugins.core@agent-kit")));
  });

  it("adds the commit flow's allow rules once, after the project's own", () => {
    const allow = allowRules(["core", "sdlc", "session"]);
    assert.ok(allow.includes("Bash(git-commit-session:*)") && allow.includes("Bash(sdlc-kit:*)"));
    assert.deepEqual(allowRules(["core"]), []);
    const { settings, changes } = mergeSettings({ permissions: { allow: ["Bash(ls)", "Bash(sdlc-kit:*)"], deny: ["Bash(rm:*)"] } }, { marketplaces: {}, plugins: [], allow });
    assert.deepEqual(settings.permissions.allow, ["Bash(ls)", "Bash(sdlc-kit:*)", ...allow.filter((rule) => rule !== "Bash(sdlc-kit:*)")]);
    assert.deepEqual(settings.permissions.deny, ["Bash(rm:*)"]);
    assert.ok(changes.includes("permissions.allow += Bash(git-commit-session:*)"));
    assert.ok(!changes.includes("permissions.allow += Bash(sdlc-kit:*)"));
  });

  it("gives the allow rules of base plugins the settings already enable, without --plugins", () => {
    const settings = { enabledPlugins: { "core@agent-kit": true, "session@agent-kit": true, "sdlc@agent-kit": true, "svelte@agent-kit": false, "flow@my-overlay": true } };
    assert.deepEqual(enabledBasePlugins(settings), ["core", "session", "sdlc"]);
    const project = mkdtempSync(join(tmpdir(), "kit-adopt-enabled-"));
    try {
      mkdirSync(join(project, ".claude"));
      writeFileSync(join(project, ".claude", "settings.json"), JSON.stringify({ extraKnownMarketplaces: { "agent-kit": { source: { source: "github", repo: "3meyc/agent-kit" } } }, ...settings }));
      const lines = [];
      runAdopt(project, [], (line) => lines.push(line));
      for (const rule of [...PLUGIN_ALLOW.session, ...PLUGIN_ALLOW.sdlc]) assert.ok(lines.includes(`   would permissions.allow += ${rule}`), rule);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  // A `git push` rule would also pass `--force` (a rule's `*` matches any text). The guarded
  // commands refuse unexpected arguments of their own (their tests); whether the matcher also stops
  // a chained second command is unverified (docs/spikes.md S12).
  it("allows session's push and branch writes only through their guarded commands, never a git push or git branch rule", () => {
    assert.ok(PLUGIN_ALLOW.session.includes("Bash(git-push-session:*)"));
    assert.ok(PLUGIN_ALLOW.session.includes("Bash(git-branch-session:*)"));
    // One rule form across the list, the one `git-commit-session` uses.
    assert.ok(PLUGIN_ALLOW.session.every((rule) => rule.endsWith(":*)")), PLUGIN_ALLOW.session.join(", "));
    assert.ok(!Object.values(PLUGIN_ALLOW).flat().some((rule) => /git (push|branch)/.test(rule)));
  });

  it("writes only the keys it adds and leaves the file's own lines as they were (#77)", () => {
    const original = [
      "{",
      '  "extraKnownMarketplaces": {',
      '    "my-overlay": { "source": { "source": "github", "repo": "owner/my-overlay" } }',
      "  },",
      '  "permissions": {',
      '    "allow": ["Bash(ls)"],',
      '    "deny": []',
      "  },",
      '  "enabledPlugins": {',
      '    "core@agent-kit": true',
      "  }",
      "}",
      "",
    ].join("\n");
    const project = mkdtempSync(join(tmpdir(), "kit-adopt-layout-"));
    try {
      mkdirSync(join(project, ".claude"));
      writeFileSync(join(project, "kit.json"), "{}\n");
      writeFileSync(join(project, ".claude", "settings.json"), original);
      runAdopt(project, ["--write", "--plugins", "sdlc"], () => {});
      const written = readFileSync(join(project, ".claude", "settings.json"), "utf8");
      assert.equal(
        written,
        [
          "{",
          '  "extraKnownMarketplaces": {',
          '    "my-overlay": { "source": { "source": "github", "repo": "owner/my-overlay" } },',
          '    "agent-kit": {',
          '      "source": {',
          '        "source": "github",',
          '        "repo": "3meyc/agent-kit",',
          '        "ref": "stable"',
          "      }",
          "    }",
          "  },",
          '  "permissions": {',
          '    "allow": ["Bash(ls)", "Bash(sdlc-kit:*)"],',
          '    "deny": []',
          "  },",
          '  "enabledPlugins": {',
          '    "core@agent-kit": true,',
          '    "sdlc@agent-kit": true',
          "  }",
          "}",
          "",
        ].join("\n"),
      );
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  it("edits JSON text in place: empty containers open, missing parents appear, CRLF and tabs stay", () => {
    assert.equal(applyJsonEdits("{}\n", [{ op: "push", path: ["permissions", "allow"], value: "a" }]), '{\n  "permissions": {\n    "allow": [\n      "a"\n    ]\n  }\n}\n');
    assert.equal(applyJsonEdits('{\r\n\t"a": {}\r\n}\r\n', [{ op: "set", path: ["a", "b"], value: true }]), '{\r\n\t"a": {\r\n\t\t"b": true\r\n\t}\r\n}\r\n');
    assert.equal(applyJsonEdits('{ "a": 1 }', [{ op: "set", path: ["b"], value: { c: [1] } }]), '{ "a": 1, "b": { "c": [1] } }');
    assert.throws(() => applyJsonEdits('{ "a": 1 }', [{ op: "set", path: ["a"], value: 2 }]), /exists/);
    assert.throws(() => applyJsonEdits('{ "a": 1 }', [{ op: "push", path: ["a", "b"], value: 2 }]), /not an object/);
    // A layout the edit cannot keep falls back to a full write, and says so.
    assert.deepEqual(settingsText('{ "a": 1 }', { a: 1, b: 2 }, [{ op: "set", path: ["a"], value: 2 }]), { text: '{\n  "a": 1,\n  "b": 2\n}\n', rewritten: true });
  });

  it("always includes core and parses overlays", () => {
    const options = parseAdoptArgs(["--plugins", "session", "--overlay", "org=owner/overlay#stable", "--overlay-plugin", "org@org"]);
    assert.deepEqual(options.plugins, ["core", "session"]);
    assert.deepEqual(options.overlays, { org: "owner/overlay#stable" });
    assert.throws(() => parseAdoptArgs(["--overlay", "nope"]));
  });

  it("writes nothing on a dry run, as a process", () => {
    const project = tempProject("adopt-proc", { "package.json": { scripts: { test: "node --test" } } });
    spawnSync("git", ["init", "-q"], { cwd: project });
    const result = spawnSync(process.execPath, [join(core, "src", "kit-cli.mjs"), "adopt"], {
      cwd: project,
      encoding: "utf8",
      env: { ...process.env, CLAUDE_PROJECT_DIR: project },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Dry run: nothing written/);
    assert.match(result.stdout, /enabledPlugins\.core@agent-kit = true/);
    assert.equal(spawnSync("git", ["status", "--porcelain"], { cwd: project, encoding: "utf8" }).stdout.includes("kit.json"), false);
  });
});

describe("inventory", () => {
  it("groups files across repos and measures drift against the reference", () => {
    const a = tempProject("inv-a", { ".claude/rules/x.md": "one\ntwo\n", ".claude/skills/s/SKILL.md": "s", "CLAUDE.md": "a" });
    const b = tempProject("inv-b", { ".claude/rules/x.md": "one\nTWO\nthree\n", ".claude/skills/s/SKILL.md": "s", "scripts/only-b.mjs": "b" });
    const config = { repos: { a, b }, reference: "a", roots: [".claude/rules", ".claude/skills", "scripts"], files: ["CLAUDE.md"] };
    const rows = collectInventory(config);
    const status = Object.fromEntries(rows.map((row) => [row.rel, row.status]));
    assert.deepEqual(status, { ".claude/rules/x.md": "drift(2)", ".claude/skills/s/SKILL.md": "same", "CLAUDE.md": "single", "scripts/only-b.mjs": "single" });
    assert.equal(groupOf(".claude/skills/s/SKILL.md"), "skill:s");
    assert.equal(summarize(rows, ["a", "b"]).length, 4);
    const drift = measureDrift(rows, config);
    assert.deepEqual(drift.groups, [".claude/rules/x.md: b=3"]);
  });
});

describe("docs parity", () => {
  const en = "# Page\n\n**English** · [Українська](page.uk.md)\n\n## One\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n1. first\n2. second\n\n```bash\nnpm ci\n```\n";
  const uk = "# Сторінка\n\n[English](page.md) · **Українська**\n\n## Один\n\n| А | Б |\n| --- | --- |\n| 1 | 2 |\n\n1. перший\n2. другий\n\n```bash\nnpm ci\n```\n";

  it("accepts a faithful mirror", () => {
    assert.deepEqual(compare(en, uk, "page.md", "page.uk.md"), []);
    assert.deepEqual(outline(en).numbers, ["1", "2"]);
  });

  it("reports each kind of drift", () => {
    const drifted = uk
      .replace("## Один", "### Один")
      .replace("| 1 | 2 |\n", "| 1 | 2 |\n| 3 | 4 |\n")
      .replace("2. другий\n", "")
      .replace("npm ci", "npm install")
      .replace("[English](page.md)", "English");
    const problems = compare(en, drifted, "page.md", "page.uk.md").join("\n");
    for (const kind of ["language-switch", "headings", "tables", "numbered items", "command blocks"]) assert.match(problems, new RegExp(kind));
  });

  it("passes on this repo's own docs, as a process", () => {
    const result = spawnSync(process.execPath, [join(core, "bin", "kit-docs-parity")], { cwd: repo, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  });

  const parity = (cwd, args = []) => spawnSync(process.execPath, [join(core, "bin", "kit-docs-parity"), ...args], { cwd, encoding: "utf8" });
  const lone = "# Посібник\n\n[English](intro.md) · **Українська**\n";

  it("leaves out kit.json docsParity.ignore paths, in a git repo, and counts them in the summary", () => {
    const dir = tempProject("parity-ignore-git", {
      "kit.json": { project: "my-app", docsParity: { ignore: ["docs/guide/**"] } },
      "docs/page.md": en,
      "docs/page.uk.md": uk,
      "docs/guide/intro.uk.md": lone,
      "docs/guide/start/steps.uk.md": lone,
    });
    spawnSync("git", ["init", "-q"], { cwd: dir });
    const passed = parity(dir, ["docs"]);
    assert.equal(passed.status, 0, passed.stderr);
    assert.match(passed.stdout, /ok {3}docs parity: 1 page pair\(s\) under docs, 2 path\(s\) ignored/);
    // Run from a subfolder: the globs stay relative to the repo root.
    assert.equal(parity(join(dir, "docs"), ["guide"]).status, 0);
  });

  it("still fails on the same lone mirror outside an ignored path", () => {
    const dir = tempProject("parity-ignore-outside", {
      "kit.json": { project: "my-app", docsParity: { ignore: ["docs/guide/**"] } },
      "docs/guide/intro.uk.md": lone,
      "docs/other/intro.uk.md": lone,
    });
    const failed = parity(dir);
    assert.equal(failed.status, 1);
    // The report names the file relative to the working folder, with the platform's separator.
    assert.ok(failed.stderr.includes(`FAIL ${join("docs", "other", "intro.uk.md")}: no intro.md beside it`), failed.stderr);
    assert.doesNotMatch(failed.stderr, /docs[\\/]guide/);
  });

  it("takes repeatable --ignore globs, a folder name alone included, and rejects an unknown option", () => {
    const dir = tempProject("parity-ignore-flag", { "docs/guide/intro.uk.md": lone, "notes/intro.uk.md": lone, "docs/page.md": en, "docs/page.uk.md": uk });
    assert.equal(parity(dir).status, 1);
    const passed = parity(dir, ["--ignore", "docs/guide", "--ignore=notes/*.uk.md"]);
    assert.equal(passed.status, 0, passed.stderr);
    assert.match(passed.stdout, /1 page pair\(s\) under \., 2 path\(s\) ignored/);
    assert.equal(parity(dir, ["--ignore", "guide", "--ignore", "notes"]).status, 0);
    const unknown = parity(dir, ["--exclude", "docs/guide"]);
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /unknown option --exclude/);
    assert.match(parity(dir, ["--ignore"]).stderr, /--ignore needs a glob/);
  });

  it("matches a path or any folder above it", () => {
    const ignored = ignoreMatcher(["docs/guide", "*.draft.md"]);
    assert.equal(ignored("docs/guide/a/b.uk.md"), true);
    assert.equal(ignored("docs/guides/b.uk.md"), false);
    assert.equal(ignored("x/y.draft.md"), true);
    assert.deepEqual(parseArgs(["docs", "--ignore", "a/**", "--ignore=b"]), { targets: ["docs"], ignore: ["a/**", "b"] });
  });
});

describe("kit-owned tests and ownership fixes", () => {
  it("finds a test beside a kit-owned script and one importing it, even after the script is gone", () => {
    const owned = ["scripts/hooks/ledger-brief.mjs", "scripts/git-commit-session.mjs", ".claude/rules/x.md"];
    const texts = {
      "tests/commit.test.ts": `import { a } from "../scripts/git-commit-session.js";`,
      "tests/other.test.ts": `import { b } from "../src/other";`,
    };
    const found = testsOfOwned(owned, ["scripts/hooks/ledger-brief.test.ts", "tests/commit.test.ts", "tests/other.test.ts"], (path) => texts[path] ?? "");
    assert.deepEqual(found, [
      { test: "scripts/hooks/ledger-brief.test.ts", of: "scripts/hooks/ledger-brief.mjs" },
      { test: "tests/commit.test.ts", of: "scripts/git-commit-session.mjs" },
    ]);
    assert.deepEqual(relativeImports(`import x from "./a.mjs"; export * from "../b"; await import('./c.js'); require("./d"); import "node:fs";`), ["./a.mjs", "../b", "./c.js", "./d"]);
  });

  it("lists those tests in a project, through git", () => {
    const session = join(repo, "plugins", "session");
    const project = tempProject("owned-tests", {
      "scripts/hooks/session-ledger.test.ts": "x",
      "scripts/hooks/my-own-hook.test.ts": "x",
      "test/flow.test.mjs": `import { flow } from "../scripts/worktree-flow.mjs";`,
    });
    spawnSync("git", ["init", "-q"], { cwd: project });
    const copies = findKitCopies(project, [{ root: session, name: "session" }]);
    assert.deepEqual(copies.map((copy) => copy.path).sort(), ["scripts/hooks/session-ledger.test.ts", "test/flow.test.mjs"]);
    assert.ok(copies.every((copy) => copy.note.includes("already gone")));
  });

  it("skips tests of kit-owned scripts in the repo the plugin comes from, and keeps its other copies", () => {
    const session = join(repo, "plugins", "session");
    const files = {
      // Fixture data in the kit's own tests: an import of a kit-owned script inside a string.
      "tests/session.test.mjs": "const fixture = `import { a } from \"../scripts/git-commit-session.mjs\";`;",
      ".claude/commands/handoff.md": "x",
    };
    const kit = tempProject("owned-tests-kit-repo", {
      ...files,
      ".claude-plugin/marketplace.json": { name: "agent-kit", plugins: [{ name: "session", source: "./plugins/session" }] },
      "plugins/session/.claude-plugin/plugin.json": { name: "session" },
    });
    const consumer = tempProject("owned-tests-consumer", files);
    for (const dir of [kit, consumer]) spawnSync("git", ["init", "-q"], { cwd: dir });
    const paths = (dir) => findKitCopies(dir, [{ root: session, name: "session" }]).map((copy) => copy.path).sort();
    assert.deepEqual(paths(kit), [".claude/commands/handoff.md"]);
    assert.deepEqual(paths(consumer), [".claude/commands/handoff.md", "tests/session.test.mjs"]);
  });

  it("names the worktree set-up hook where projects keep it, and leaves design-language rules to an overlay", () => {
    const session = JSON.parse(readFileSync(join(repo, "plugins", "session", "kit-owned.json"), "utf8"));
    assert.ok(session.files.includes("scripts/hooks/worktree-setup-hook.mjs"));
    assert.ok(!session.files.includes("scripts/worktree-setup-hook.mjs"));
    const svelte = JSON.parse(readFileSync(join(repo, "plugins", "svelte", "kit-owned.json"), "utf8"));
    assert.ok(!svelte.files.includes(".claude/rules/ui-styling.md"));
    for (const path of Object.keys(svelte.partial)) assert.ok(svelte.files.includes(path), `partial names a listed file: ${path}`);
  });
});

describe("plugins loaded with --plugin-dir", () => {
  const plugins = join(repo, "plugins");

  it("reads --plugin-dir from the claude process, a path with spaces included", () => {
    const spaced = tempProject("my plugins/overlay", { ".claude-plugin/plugin.json": { name: "overlay" } });
    const command = `/opt/Some Folder/claude -p x --plugin-dir ${spaced} --plugin-dir=plugins/sdlc --model sonnet`;
    assert.deepEqual(pluginDirArgs(command.split(/\s+/), repo), [spaced, join(plugins, "sdlc")]);
    assert.equal(isClaudeProcess({ exe: "/opt/Some Folder/claude", command }), true);
    assert.equal(isClaudeProcess({ exe: "/bin/zsh", command: "zsh -c claude --plugin-dir x" }), false);
    const dirs = sessionPluginDirs({
      env: { KIT_PLUGIN_DIRS: join(plugins, "python") },
      extra: ["plugins/svelte", "plugins/missing"],
      processes: [{ exe: "/bin/zsh", command: "zsh -c 'claude --plugin-dir plugins/session'" }, { exe: "/opt/Some Folder/claude", command }],
      cwd: repo,
    });
    assert.deepEqual(dirs, [join(plugins, "svelte"), join(plugins, "python"), spaced, join(plugins, "sdlc")]);
  });

  it("puts session plugins before installed copies of the same name", () => {
    const overlay = tempProject("overlay-plugin", { ".claude-plugin/plugin.json": { name: "overlay", dependencies: ["core", "missing@other"] } });
    const roots = pluginRoots("/nowhere", { installed: {}, marketplaces: {} }, [overlay]);
    assert.deepEqual(roots.slice(0, 2).map((root) => [root.name, root.source]), [["core", "self"], ["overlay", "session"]]);
    const userDir = tempProject("loaded-user", { "settings.json": {} });
    const findings = checkLoadedPlugins(tempProject("loaded-project"), roots, userDir);
    assert.ok(findings.some((finding) => finding.level === "ok" && finding.text.startsWith("overlay loaded for this session")));
    const warns = findings.filter((finding) => finding.level === "warn").map((finding) => finding.text);
    assert.deepEqual(warns, ["overlay needs missing@other, which is neither enabled nor loaded with --plugin-dir"]);
  });

  it("takes repeated --plugin-dir arguments", () => {
    assert.deepEqual(optionValues(["--offline", "--plugin-dir", "a", "--plugin-dir=b"], "--plugin-dir"), ["a", "b"]);
  });
});

describe("kit commands", () => {
  it("lists check suites after the commands", () => {
    const project = tempProject("suites", { "kit.json": { project: "my-app", commands: { test: "npm test" }, checks: { i18n: ["a", "b"] } } });
    const lines = [];
    printCommands(project, (line) => lines.push(line));
    assert.deepEqual(lines, [
      "1. test: `npm test`",
      "",
      "Check suites (kit.json checks), each run in order by `/core:check <suite>`:",
      "1. i18n:",
      "   1.1. `a`",
      "   1.2. `b`",
    ]);
  });
});
