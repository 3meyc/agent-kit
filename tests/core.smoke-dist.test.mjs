// Tests for `kit smoke-dist` (plugins/core/src/smoke-dist.mjs): the pure helpers, then the command in
// a real main checkout with a linked worktree, where the build is a small node script.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { DESCRIPTION_MAX, parseSmokeArgs, runSmokeDist, smokeDirProblem, stampManifest, stampTime } from "../plugins/core/src/smoke-dist.mjs";

const scratch = realpathSync(mkdtempSync(join(tmpdir(), "agent-kit-smoke-")));
after(() => rmSync(scratch, { recursive: true, force: true }));
const NOW = new Date(2026, 11, 7, 9, 5);

describe("smoke-dist helpers", () => {
  it("parses its flags and one folder, refusing anything else before a build", () => {
    assert.deepEqual(parseSmokeArgs(["--no-build", "out"]), { help: false, build: false, folder: "out", error: "" });
    assert.equal(parseSmokeArgs(["--nobuild"]).error, 'unknown flag "--nobuild"');
    assert.equal(parseSmokeArgs(["a", "b"]).error, "one folder at most, got 2");
    assert.equal(parseSmokeArgs(["-x", "-h"]).help, true);
  });

  it("stamps the copy's description with the checkout and the local build time, cut at Chrome's limit", () => {
    assert.equal(stampTime(NOW), "07.12.26 09:05");
    const text = '{\n    "name": "My extension",\n    "version": "1.2.3",\n    "description": "__MSG_desc__"\n}\n';
    const stamped = stampManifest(text, "feature-x", NOW);
    assert.equal(JSON.parse(stamped).description, "Worktree: feature-x · 07.12.26 09:05");
    assert.equal(JSON.parse(stamped).version, "1.2.3");
    assert.match(stamped, /^\{\n {4}"name"/);
    assert.equal(JSON.parse(stampManifest("{}", "x".repeat(200), NOW)).description.length, DESCRIPTION_MAX);
  });

  it("refuses a folder holding the checkout, one inside the build, and a non-empty one that is no earlier copy", () => {
    const checkout = join(scratch, "probe", "repo");
    const dist = join(checkout, "dist");
    const stranger = join(scratch, "probe", "stranger");
    const earlier = join(scratch, "probe", "earlier");
    mkdirSync(stranger, { recursive: true });
    mkdirSync(earlier, { recursive: true });
    writeFileSync(join(stranger, "notes.txt"), "keep me");
    writeFileSync(join(earlier, "manifest.json"), "{}");
    assert.match(smokeDirProblem(join(scratch, "probe"), checkout, dist), /holds the checkout/);
    assert.match(smokeDirProblem(join(dist, "copy"), checkout, dist), /inside the build/);
    assert.match(smokeDirProblem(stranger, checkout, dist), /holds no manifest\.json/);
    assert.equal(smokeDirProblem(earlier, checkout, dist), "");
    assert.equal(smokeDirProblem(join(scratch, "probe", "missing"), checkout, dist), "");
  });
});

describe("kit smoke-dist in a real checkout", () => {
  const git = (cwd, ...args) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8" });
    assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const main = join(scratch, "my-extension");
  const worktree = join(scratch, "wt-feature");
  // The build writes dist/ and counts its runs, so a test can tell whether it ran.
  const build = `node -e "const f=require('fs');f.mkdirSync('dist',{recursive:true});f.writeFileSync('dist/manifest.json',JSON.stringify({name:'My extension',version:'0.1.0',description:'Real text'},null,2));f.writeFileSync('dist/app.js','x');f.appendFileSync('builds.log','1')"`;

  mkdirSync(main, { recursive: true });
  git(main, "init", "-q", "-b", "dev");
  git(main, "config", "user.email", "t@example.com");
  git(main, "config", "user.name", "T");
  git(main, "config", "commit.gpgsign", "false");
  writeFileSync(join(main, "kit.json"), `${JSON.stringify({ project: "my-extension", commands: { build } }, null, 2)}\n`);
  writeFileSync(join(main, ".gitignore"), "dist/\nbuilds.log\n");
  git(main, "add", "-A");
  git(main, "commit", "-q", "-m", "init");
  git(main, "worktree", "add", "-q", "-b", "claude/feature", worktree);

  const run = (cwd, ...args) => {
    const out = [];
    const errors = [];
    const code = runSmokeDist(args, { cwd, now: NOW, print: (line) => out.push(line), error: (line) => errors.push(line) });
    return { code, out: out.join("\n"), err: errors.join("\n") };
  };
  const builds = (dir) => (existsSync(join(dir, "builds.log")) ? readFileSync(join(dir, "builds.log"), "utf8").length : 0);
  const shared = join(main, "smoke-dist");

  it("builds a worktree and copies it into the main checkout's shared folder, stamping only the copy", () => {
    const result = run(worktree);
    assert.equal(result.code, 0, result.err);
    assert.equal(builds(worktree), 1);
    assert.equal(JSON.parse(readFileSync(join(shared, "manifest.json"), "utf8")).description, "Worktree: wt-feature · 07.12.26 09:05");
    assert.equal(readFileSync(join(shared, "app.js"), "utf8"), "x");
    assert.equal(JSON.parse(readFileSync(join(worktree, "dist", "manifest.json"), "utf8")).description, "Real text");
    assert.match(result.out, /✓ wt-feature v0\.1\.0 copied to /);
    assert.match(result.out, /added \/smoke-dist\/ to .*exclude, so git ignores the copy/);
    assert.equal(git(main, "status", "--porcelain"), "");
  });

  it("replaces the copy from the main checkout, stamped with its own name, and leaves git's exclude list as it is", () => {
    const exclude = readFileSync(join(main, ".git", "info", "exclude"), "utf8");
    const result = run(main);
    assert.equal(result.code, 0, result.err);
    assert.equal(JSON.parse(readFileSync(join(shared, "manifest.json"), "utf8")).description, "Worktree: my-extension · 07.12.26 09:05");
    assert.doesNotMatch(result.out, /exclude/);
    assert.equal(readFileSync(join(main, ".git", "info", "exclude"), "utf8"), exclude);
  });

  it("copies with --no-build, and to a folder given as an argument", () => {
    const before = builds(worktree);
    const other = join(scratch, "elsewhere");
    const result = run(worktree, "--no-build", other);
    assert.equal(result.code, 0, result.err);
    assert.equal(builds(worktree), before);
    assert.ok(existsSync(join(other, "manifest.json")));
  });

  it("refuses an unknown flag, a stranger's folder and a missing build without building or deleting", () => {
    const before = builds(worktree);
    assert.equal(run(worktree, "--nobuild").code, 1);
    const stranger = join(scratch, "stranger");
    mkdirSync(stranger, { recursive: true });
    writeFileSync(join(stranger, "notes.txt"), "keep me");
    const refused = run(worktree, stranger);
    assert.equal(refused.code, 1);
    assert.match(refused.err, /holds no manifest\.json, so it is not an earlier smoke copy/);
    assert.equal(readFileSync(join(stranger, "notes.txt"), "utf8"), "keep me");
    assert.equal(builds(worktree), before);
    rmSync(join(worktree, "dist"), { recursive: true, force: true });
    assert.match(run(worktree, "--no-build").err, /holds no manifest\.json: smoke-dist copies a browser extension's build; run without --no-build/);
  });

  it("names the missing build command instead of guessing one", () => {
    writeFileSync(join(worktree, "kit.json"), `${JSON.stringify({ project: "my-extension" })}\n`);
    const result = run(worktree);
    assert.equal(result.code, 1);
    assert.match(result.err, /kit\.json sets no commands\.build; set it, or pass --no-build/);
  });
});
