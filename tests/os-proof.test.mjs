// The machine a developer works on is the runner for its own OS (F24): kit.json osProof, the local
// proof kit-step records for a passing project check on a clean tree, and the per-OS lines
// `kit proof` prints. Real git repos in a scratch folder; kit-step run through its bin shim.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { ciState, dirtyPaths, isProjectCheck, localProofs, osName, osProofConfig, osProofLines, proofStore } from "../shared/os-proof.mjs";
import { runProof } from "../plugins/core/src/proof.mjs";
import { checkKitJson } from "../plugins/core/src/doctor.mjs";

const kitStep = join(dirname(fileURLToPath(import.meta.url)), "..", "plugins", "core", "bin", "kit-step");
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "agent-kit-os-proof-")));
after(() => rmSync(scratch, { recursive: true, force: true }));
const hooks = join(scratch, "no-hooks");
mkdirSync(hooks);

function git(cwd, ...args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

const CHECK = `"${process.execPath.replace(/\\/g, "/")}" -e "process.exit(Number(process.env.FAIL || 0))"`;

function repo(name, kit) {
  const dir = join(scratch, name);
  git(scratch, "init", "-q", "-b", "main", dir);
  for (const [key, value] of [["user.name", "Test"], ["user.email", "test@example.com"], ["commit.gpgsign", "false"], ["core.hooksPath", hooks]]) git(dir, "config", key, value);
  writeFileSync(join(dir, "kit.json"), `${JSON.stringify({ project: "my-app", commands: { check: CHECK }, ...kit }, null, 2)}\n`);
  writeFileSync(join(dir, "a.txt"), "a\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "feat: start");
  return dir;
}

const step = (dir, command, env = {}) => spawnSync(process.execPath, [kitStep], { encoding: "utf8", input: command, cwd: dir, env: { ...process.env, KIT_STEP_RTK: "0", ...env } });
const proof = (dir, args = [], options = {}) => {
  const lines = [];
  const code = runProof(dir, args, { print: (line) => lines.push(line), ciRuns: () => ({ runs: [], error: null }), ...options });
  return { code, out: lines.join("\n") };
};

describe("osProof config", () => {
  it("reads want and ci, and names an unknown OS or a ci OS that want lacks", () => {
    assert.equal(osProofConfig({ raw: {} }), null);
    assert.deepEqual(osProofConfig({ raw: { osProof: { want: ["linux", "macos"], ci: ["linux"] } } }), { want: ["linux", "macos"], ci: ["linux"], problems: [] });
    const bad = osProofConfig({ raw: { osProof: { want: ["linux", "darwin"], ci: ["windows"] } } });
    assert.deepEqual(bad.want, ["linux"]);
    assert.match(bad.problems.join("\n"), /names "darwin", not one of linux, macos, windows/);
    assert.match(bad.problems.join("\n"), /osProof\.ci names windows, which osProof\.want lacks/);
    assert.equal(osName("darwin"), "macos");
    assert.equal(osName("win32"), "windows");
  });

  it("doctor says which OS is proven where", () => {
    const dir = repo("doctor", { osProof: { want: ["linux", "macos", "windows"], ci: ["linux", "windows"] } });
    const { findings } = checkKitJson(dir);
    assert.ok(findings.some((f) => f.level === "ok" && /osProof: wants linux, macos, windows; hosted CI proves linux, windows; macos by the project's check on a developer's macos machine/.test(f.text)), JSON.stringify(findings));
  });
});

describe("osProofLines", () => {
  const config = { want: ["linux", "macos", "windows"], ci: ["linux", "windows"] };
  const record = { commit: "abcdef1234", tree: "t", os: "macos", command: "npm run check", at: "2026-12-23T10:00:00.000Z" };

  it("names hosted CI, the recorded local check, and an OS with neither as unproven", () => {
    const lines = osProofLines(config, { here: "macos", ci: "green", local: { macos: record } });
    assert.match(lines[0].line, /^✓ linux: hosted CI, the commit's run is green$/);
    assert.match(lines[1].line, /^✓ macos: local check on this machine: `npm run check` passed on abcdef1 \(.+\) \(hosted CI does not cover macos\)$/);
    const none = osProofLines(config, { here: "macos", ci: "red", local: {} });
    assert.match(none[1].line, /^✗ unproven on macos: hosted CI does not cover it and no passing local check of this tree is recorded; run the project's check here/);
    assert.match(none[0].line, /^✗ linux: hosted CI, the commit's run is not green$/);
    // A local pass on an OS hosted CI covers never hides a red run (review F24.2).
    const linuxRecord = { ...record, os: "linux" };
    const red = osProofLines(config, { here: "linux", ci: "red", local: { linux: linuxRecord } });
    assert.equal(red[0].proven, false);
    assert.match(red[0].line, /^✗ linux: hosted CI, the commit's run is not green; local check on this machine/);
  });

  it("reads the same for a Windows developer whose hosted CI lacks Windows", () => {
    const lines = osProofLines({ want: ["linux", "windows"], ci: ["linux"] }, { here: "windows", ci: "green", local: {}, checkNow: true });
    assert.match(lines[1].line, /^● windows: this machine is its runner/);
    assert.equal(lines[1].pending, true);
    const elsewhere = osProofLines({ want: ["linux", "windows"], ci: ["linux"] }, { here: "macos", ci: "green", local: {} });
    assert.match(elsewhere[1].line, /run the project's check on a windows machine$/);
  });

  it("tells CI states apart", () => {
    assert.equal(ciState({ runs: [], error: null }), "none");
    assert.equal(ciState({ runs: [], error: "x" }), "unread");
    assert.equal(ciState({ runs: [{ name: "ci", state: "success" }, { name: "n", state: "skipped" }], error: null }), "green");
    assert.equal(ciState({ runs: [{ name: "ci", state: "running" }], error: null }), "running");
    assert.equal(ciState({ runs: [{ name: "ci", state: "failed" }], error: null }), "red");
  });

  it("matches the project's check, and leaves the kit's own files out of the dirt", () => {
    const kit = { commands: { check: "npm run check" }, raw: { release: { check: "npm test" } }, paths: { ledger: ".claude/ledger" } };
    assert.equal(isProjectCheck(" npm  run check ", kit), true);
    assert.equal(isProjectCheck("npm test", kit), true);
    assert.equal(isProjectCheck("npm run lint", kit), false);
    assert.deepEqual(dirtyPaths("?? .codegraph/codegraph.db\0 M a.txt\0", kit), ["a.txt"]);
  });
});

describe("kit-step records the local proof", () => {
  it("records a passing project check on a clean tree, for its tree, shared by a worktree", () => {
    // Hosted CI covers the other two OSes, whichever this machine runs: a local pass proves only an
    // OS hosted CI leaves out (on a Linux runner a fixed ["linux", "windows"] made this red).
    const os = osName();
    const dir = repo("record", { osProof: { want: ["linux", "macos", "windows"], ci: ["linux", "macos", "windows"].filter((name) => name !== os) } });
    const run = step(dir, CHECK);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stderr, new RegExp(`kit-step: recorded as this machine's ${os} proof for [0-9a-f]{7} \\(tree [0-9a-f]{7}\\)\\nkit-step: exit 0, \\d+\\.\\d s\\n$`));
    assert.equal(localProofs(dir, "HEAD")[os].command, CHECK);
    // Never tracked: the store is in the git dir.
    assert.equal(git(dir, "status", "--porcelain"), "");
    // A worktree on the same commit reads it, and a commit with the same tree keeps it.
    const tree = join(scratch, "record-wt");
    git(dir, "worktree", "add", "-q", "-b", "wt", tree);
    assert.ok(localProofs(tree, "HEAD")[os]);
    git(dir, "commit", "-q", "--allow-empty", "-m", "chore: same files");
    assert.ok(localProofs(dir, "HEAD")[os]);
    const shown = proof(dir);
    assert.match(shown.out, new RegExp(`✓ ${os}: local check on this machine`));
  });

  it("records nothing for a failing check, another command, or a dirty tree, and says why for the last", () => {
    const dir = repo("norecord", {});
    assert.equal(step(dir, CHECK, { FAIL: "1" }).status, 1);
    step(dir, `${CHECK} && true`);
    assert.equal(existsSync(proofStore(dir)) ? readdirSync(proofStore(dir)).length : 0, 0);
    // A check that writes its own output: said as the check's, never as work to commit (review F24.3).
    const writes = `${CHECK} && "${process.execPath.replace(/\\/g, "/")}" -e "require('fs').writeFileSync('coverage.txt','x')"`;
    writeFileSync(join(dir, "kit.json"), `${JSON.stringify({ project: "my-app", commands: { check: writes } }, null, 2)}\n`);
    git(dir, "commit", "-qam", "chore: a check that writes");
    const wrote = step(dir, writes);
    assert.match(wrote.stderr, /not recorded as this machine's \w+ proof: the check changed or wrote 1 file\(s\) \(coverage\.txt\), so what passed is not the commit's tree/);
    const dirty = step(dir, writes);
    assert.match(dirty.stderr, /not recorded as this machine's \w+ proof: 1 uncommitted or untracked file\(s\) before the check; commit, then run the check again/);
    assert.deepEqual(localProofs(dir, "HEAD"), {});
  });
});

describe("kit proof", () => {
  // The check runs in a child process with its output on the terminal, so --run goes through one too.
  const runIn = (dir, args, env = {}) =>
    spawnSync(process.execPath, ["-e", `import(${JSON.stringify(new URL("../plugins/core/src/proof.mjs", import.meta.url).href)}).then((m) => process.exit(m.runProof(process.cwd(), ${JSON.stringify(args)})))`], { cwd: dir, encoding: "utf8", env: { ...process.env, ...env } });

  it("--run records, exits on the check it ran, and still names a wanted OS with no source (#130)", () => {
    const here = osName();
    const other = ["linux", "macos", "windows"].find((os) => os !== here);
    const dir = repo("kitproof", { osProof: { want: [here, other], ci: [] } });
    const before = proof(dir, [], { platform: process.platform });
    assert.equal(before.code, 1);
    assert.match(before.out, new RegExp(`✗ unproven on ${here}: .*run the project's check here`));
    const ran = runIn(dir, ["--run"]);
    // The check passed: exit 0, though another OS waits for its proof.
    assert.equal(ran.status, 0, ran.stdout + ran.stderr);
    assert.match(ran.stdout, new RegExp(`kit proof --run: recorded as this machine's ${here} proof`));
    assert.match(ran.stdout, new RegExp(`✓ ${here}: local check on this machine`));
    assert.match(ran.stdout, new RegExp(`✗ unproven on ${other}: .*on a ${other} machine`));
    assert.match(ran.stdout, new RegExp(`kit proof --run: the check passed; not proven yet on ${other} \\(--all fails on that\\)`));
    // Plain `kit proof` and --run --all ask for every OS, and fail while one is unproven.
    assert.equal(proof(dir, [], { platform: process.platform }).code, 1);
    assert.equal(runIn(dir, ["--run", "--all"]).status, 1);
    assert.equal(proof(dir, ["--all"], { platform: process.platform }).code, 1);
    // A passing check on a dirty tree records nothing: the closing line says this machine's OS is
    // not recorded, never that it waits for the push.
    writeFileSync(join(dir, "a.txt"), "b\n");
    git(dir, "commit", "-qam", "chore: a new tree");
    writeFileSync(join(dir, "dirt.txt"), "x\n");
    const dirty = runIn(dir, ["--run"]);
    assert.equal(dirty.status, 0, dirty.stdout + dirty.stderr);
    assert.match(dirty.stdout, new RegExp(`kit proof --run: the check passed; not recorded for ${here} \\(see above\\); not proven yet on ${other}`));
    rmSync(join(dir, "dirt.txt"));
    // A failing check fails --run, whatever the other OSes say.
    assert.equal(runIn(dir, ["--run"], { FAIL: "1" }).status, 1);
    assert.equal(proof(dir, ["--bogus"]).code, 2);
  });

  it("--run --all exits 0 once every wanted OS is proven", () => {
    const here = osName();
    const dir = repo("kitproof-all", { osProof: { want: [here], ci: [] } });
    const ran = runIn(dir, ["--run", "--all"]);
    assert.equal(ran.status, 0, ran.stdout + ran.stderr);
    assert.doesNotMatch(ran.stdout, /not proven yet/);
  });
});
