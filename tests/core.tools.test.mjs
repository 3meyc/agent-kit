// Tests for `kit tools` (plugins/core/src/tools.mjs): the pure planning, matching and clean-up
// helpers, the session-start note and its cache, and the command's paths that install nothing.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, describe, it } from "node:test";
import { LAUNCHER_MARK, launcherFiles, launcherPlan, onPath, writeLauncher } from "../plugins/core/src/launcher.mjs";
import {
  cachedToolsNote,
  codegraphOfferNote,
  compareVersions,
  findOnPath,
  leftoverFiles,
  meetsPin,
  npmBinOccupant,
  parseChecksums,
  parseToolsArgs,
  planTools,
  readTools,
  releaseAsset,
  runTools,
  shadowedVerdict,
  staleCopies,
  toolsCacheFile,
  toolsNote,
  uninstallCommand,
  uninstallHint,
  withHookWarningOff,
  withMergirafAttributes,
  LOCKFILES_TEXT_MERGE,
} from "../plugins/core/src/tools.mjs";

const scratch = mkdtempSync(join(tmpdir(), "agent-kit-tools-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const tools = readTools();

describe("tools.json", () => {
  it("pins every tool and gives it a way in on the three desktop OSes", () => {
    for (const [name, spec] of Object.entries(tools)) {
      assert.match(spec.pin, /^\d+\.\d+\.\d+$/, name);
      assert.ok(spec.why, name);
      for (const target of ["win32-x64", "darwin-arm64", "darwin-x64", "linux-x64"]) {
        assert.ok(releaseAsset(spec, ...target.split("-")) || spec.install, `${name} on ${target}`);
      }
      if (spec.install) assert.ok(spec.package, `${name} names its package, for the clean-up`);
    }
  });
});

describe("codegraph index offer (#98)", () => {
  const repo = join(scratch, "offer-repo");
  mkdirSync(repo, { recursive: true });
  spawnSync("git", ["init", "-q"], { cwd: repo });
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: repo });
  const linked = join(repo, ".claude", "worktrees", "wt");
  spawnSync("git", ["worktree", "add", "-q", "-b", "wt", linked], { cwd: repo });
  const cli = () => ["/bin/codegraph"];
  const none = () => [];

  it("offers an index when the CLI is on PATH and no checkout has one, from the main checkout and a worktree", () => {
    // The main checkout is named from both: a worktree's index is copied from there.
    const main = realpathSync.native(repo);
    for (const checkout of [repo, linked]) {
      const note = codegraphOfferNote({ checkout, find: cli });
      assert.match(note, /^codegraph: this repo has no index\. .*`codegraph init --local-only` in /);
      assert.ok(note.includes(` in ${main}, `), note);
    }
  });

  it("is silent without the CLI, outside git, when switched off, and once the main checkout has an index", () => {
    assert.equal(codegraphOfferNote({ checkout: repo, find: none }), "");
    assert.equal(codegraphOfferNote({ checkout: null, find: cli }), "");
    writeFileSync(join(linked, "kit.json"), JSON.stringify({ project: "my-app", hooks: { off: ["codegraph-offer"] } }));
    assert.equal(codegraphOfferNote({ checkout: linked, find: cli }), "");
    rmSync(join(linked, "kit.json"));
    mkdirSync(join(repo, ".codegraph"), { recursive: true });
    writeFileSync(join(repo, ".codegraph", "codegraph.db"), "");
    assert.equal(codegraphOfferNote({ checkout: repo, find: cli }), "");
    assert.equal(codegraphOfferNote({ checkout: linked, find: cli }), "");
  });
});

describe("mergiraf attributes", () => {
  const languages = ["*.ts merge=mergiraf", "*.json merge=mergiraf", "*.yaml merge=mergiraf"];

  it("appends one marked block with the languages, then the lockfiles on the text merge", () => {
    const text = withMergirafAttributes("*.png binary\n", languages);
    const lines = text.trim().split("\n");
    assert.equal(lines[0], "*.png binary");
    assert.match(lines[1], /^# >>> agent-kit: mergiraf/);
    assert.deepEqual(lines.slice(2, 7), [...languages, ...LOCKFILES_TEXT_MERGE]);
    assert.match(lines.at(-1), /^# <<< agent-kit: mergiraf/);
    // Once written, nothing more to do.
    assert.equal(withMergirafAttributes(text, languages), null);
  });

  it("leaves a complete hand-made setup alone, and replaces its own block when mergiraf lists more", () => {
    const handMade = `# mine\n${languages.join("\n")}\n${LOCKFILES_TEXT_MERGE.join("\n")}\n`;
    assert.equal(withMergirafAttributes(handMade, languages), null);
    // A lockfile line before mergiraf's json line would lose: git takes the last match.
    const wrongOrder = `${LOCKFILES_TEXT_MERGE.join("\n")}\n${languages.join("\n")}\n`;
    assert.notEqual(withMergirafAttributes(wrongOrder, languages), null);
    const ours = withMergirafAttributes("", languages);
    const grown = withMergirafAttributes(ours, [...languages, "*.md merge=mergiraf"]);
    assert.equal(grown.match(/# >>> agent-kit/g).length, 1);
    assert.match(grown, /\*\.md merge=mergiraf\npnpm-lock\.yaml merge=text/);
  });

  it("parses --mergiraf and --no-mergiraf", () => {
    assert.equal(parseToolsArgs(["--mergiraf"]).mergiraf, true);
    assert.equal(parseToolsArgs(["--no-mergiraf"]).mergiraf, false);
    assert.equal(parseToolsArgs([]).mergiraf, null);
  });
});

describe("rtk hook warning setting", () => {
  it("adds a [hooks] table to an empty or table-less config", () => {
    assert.equal(withHookWarningOff(""), "[hooks]\nsuppress_hook_warning = true\n");
    assert.equal(
      withHookWarningOff("[tracking]\nenabled = true"),
      "[tracking]\nenabled = true\n\n[hooks]\nsuppress_hook_warning = true\n",
    );
  });

  it("sets the key inside an existing [hooks] table, and only there", () => {
    assert.equal(
      withHookWarningOff("[hooks]\nother = 1\n\n[tracking]\nsuppress_hook_warning = false\n"),
      "[hooks]\nsuppress_hook_warning = true\nother = 1\n\n[tracking]\nsuppress_hook_warning = false\n",
    );
    assert.equal(
      withHookWarningOff("[tracking]\nenabled = true\n[hooks]\nsuppress_hook_warning = false # was noisy\n"),
      "[tracking]\nenabled = true\n[hooks]\nsuppress_hook_warning = true\n",
    );
  });

  it("leaves a config that already says so alone, and keeps CRLF line ends", () => {
    assert.equal(withHookWarningOff("[hooks]\nsuppress_hook_warning = true\n"), null);
    assert.equal(withHookWarningOff("[ hooks ]\n  suppress_hook_warning=true  # set by hand\n"), null);
    assert.equal(withHookWarningOff("[hooks]\r\nx = 1\r\n"), "[hooks]\r\nsuppress_hook_warning = true\r\nx = 1\r\n");
  });
});

describe("kit tools helpers", () => {
  const rtk = tools.rtk;
  const fallow = { pin: "3.36.0", command: ["fallow", "--version"], why: "", package: "fallow" };

  it("compares dotted versions numerically", () => {
    assert.equal(compareVersions("1.6", "1.6.0"), 0);
    assert.ok(compareVersions("1.10.0", "1.9.9") > 0);
  });

  it("builds the release URL and binary name per OS, and none without an asset", () => {
    const win = releaseAsset(rtk, "win32", "x64");
    assert.equal(win?.url, `https://github.com/rtk-ai/rtk/releases/download/v${rtk.pin}/rtk-x86_64-pc-windows-msvc.zip`);
    assert.equal(win?.checksumsUrl, `https://github.com/rtk-ai/rtk/releases/download/v${rtk.pin}/checksums.txt`);
    assert.equal(win?.binary, "rtk.exe");
    assert.equal(releaseAsset(rtk, "darwin", "arm64")?.binary, "rtk");
    assert.equal(releaseAsset(rtk, "win32", "arm64"), null);
    assert.equal(releaseAsset(fallow, "linux", "x64"), null);
  });

  it("fills {pin} in asset names and {asset} in a per-asset checksum file (ripgrep)", () => {
    const rg = tools.ripgrep;
    const mac = releaseAsset(rg, "darwin", "arm64");
    assert.equal(mac?.asset, `ripgrep-${rg.pin}-aarch64-apple-darwin.tar.gz`);
    assert.equal(mac?.url, `https://github.com/BurntSushi/ripgrep/releases/download/${rg.pin}/ripgrep-${rg.pin}-aarch64-apple-darwin.tar.gz`);
    assert.equal(mac?.checksumsUrl, `${mac?.url}.sha256`);
    assert.equal(releaseAsset(rg, "win32", "x64")?.binary, "rg.exe");
  });

  it("with a minimum, keeps any copy at or above it and cleans up only those below", () => {
    const rg = { pin: "16.0.0", minimum: "14.0.0", command: ["rg", "--version"], why: "" };
    assert.equal(meetsPin(rg, "16.1.0"), true);
    assert.equal(meetsPin(rg, "14.0.0"), true);
    assert.equal(meetsPin(rg, "13.0.0"), false);
    assert.equal(meetsPin(rg, null), false);
    assert.equal(meetsPin(fallow, "3.37.0"), false);
    const brew = { path: "/opt/homebrew/bin/rg", version: "16.1.0" };
    const old = { path: "/usr/bin/rg", version: "13.0.0" };
    assert.deepEqual(staleCopies(rg, [brew, old]), [old]);
    assert.equal(shadowedVerdict("ripgrep", rg, [brew, old]), null);
    const [step] = planTools({ ripgrep: rg }, () => ({ found: true, version: "16.1.0" }), "darwin", "arm64");
    assert.equal(step.action, "keep");
    assert.match(toolsNote([{ ...step, action: "release", now: "13.0.0" }]), /ripgrep \(13\.0\.0, needs 14\.0\.0\+\)/);
  });

  it("reads a checksums file by asset name", () => {
    const sum = "a".repeat(64);
    assert.equal(parseChecksums(`${sum}  rtk.zip\n${"b".repeat(64)} *other.tar.gz\n`).get("rtk.zip"), sum);
  });

  it("reads certutil's form, as ripgrep's Windows .sha256 files carry it", () => {
    const sum = "f418ae83e63046a94a7b5f3a44bf3a169f66e689164856ecee02547131c73931";
    const text = `SHA256 hash of ripgrep-16.0.0-x86_64-pc-windows-msvc.zip:\r\n${sum}\r\nCertUtil: -hashfile command completed successfully.\r\n`;
    assert.equal(parseChecksums(text).get("ripgrep-16.0.0-x86_64-pc-windows-msvc.zip"), sum);
    const spaced = `SHA256 hash of file: x.zip:\r\n${sum.toUpperCase().replace(/(..)(?!$)/g, "$1 ")}\r\n`;
    assert.equal(parseChecksums(spaced).get("x.zip"), sum);
  });

  it("lists PATH copies in shell order, PATHEXT first on Windows", () => {
    const files = new Set(["C:\\a\\fallow.CMD", "C:\\a\\fallow", "C:\\b\\fallow.EXE"]);
    const found = findOnPath("fallow", { platform: "win32", pathValue: "C:\\a;C:\\A;C:\\b", pathExt: ".EXE;.CMD", exists: (f) => files.has(f) });
    assert.deepEqual(found, ["C:\\a\\fallow.CMD", "C:\\b\\fallow.EXE"]);
    assert.deepEqual(findOnPath("rtk", { platform: "linux", pathValue: "/x:/y", exists: (f) => f === "/y/rtk" }), ["/y/rtk"]);
  });

  it("names the package command that removes a copy, and none for a plain file", () => {
    assert.deepEqual(uninstallCommand("C:/Users/me/AppData/Local/pnpm/fallow.CMD", "fallow", fallow), { command: "pnpm remove -g fallow", fromHome: true });
    assert.equal(uninstallCommand("/usr/local/lib/node_modules/.bin/fallow", "fallow", fallow)?.command, "npm uninstall -g fallow");
    assert.equal(uninstallCommand("/opt/homebrew/bin/rtk", "rtk", rtk)?.command, "brew uninstall rtk");
    assert.equal(uninstallCommand("/home/me/.local/bin/rtk", "rtk", rtk), null);
    assert.equal(uninstallHint("/home/me/.local/bin/rtk", "rtk", rtk), "delete /home/me/.local/bin/rtk");
    assert.equal(uninstallHint("/x/pnpm/fallow", "fallow", fallow), "pnpm remove -g fallow (run it from your home folder)");
  });

  it("reads a copy's owner from what its link points at, not from the folder it sits in", () => {
    const inBrewBin = "/opt/homebrew/bin/fallow";
    assert.equal(uninstallCommand(inBrewBin, "fallow", fallow, "/opt/homebrew/lib/node_modules/fallow/bin/fallow")?.command, "npm uninstall -g fallow");
    assert.equal(uninstallCommand(inBrewBin, "fallow", fallow, "/opt/homebrew/Cellar/fallow/3.36.0/bin/fallow")?.command, "brew uninstall fallow");
    assert.equal(uninstallCommand("/usr/local/bin/rtk", "rtk", rtk, "/usr/local/Cellar/rtk/1.0.0/bin/rtk")?.command, "brew uninstall rtk");
    assert.equal(uninstallHint("/home/me/bin/rtk", "rtk", rtk, "/home/me/tools/rtk"), "delete /home/me/bin/rtk");
    const npmFirst = { path: inBrewBin, version: "3.36.0", target: "/opt/homebrew/lib/node_modules/fallow/bin/fallow" };
    assert.equal(shadowedVerdict("fallow", { ...fallow, pin: "3.54.0" }, [npmFirst, { path: "/x/fallow", version: "3.54.0" }])?.fix, "npm uninstall -g fallow");
  });

  it("finds stale copies only once a pinned copy is on PATH, and a shadowing one", () => {
    const old = { path: "/pnpm/fallow", version: "3.10.0" };
    const good = { path: "/npm/fallow", version: "3.36.0" };
    assert.deepEqual(staleCopies(fallow, [old, good]), [old]);
    assert.deepEqual(staleCopies(fallow, [old]), []);
    assert.match(shadowedVerdict("fallow", fallow, [old, good])?.message ?? "", /comes first on PATH and hides/);
    assert.equal(shadowedVerdict("fallow", fallow, [good, old]), null);
  });

  it("finds what a swap or a hand backup left beside a binary, and nothing else", () => {
    const names = ["rtk.exe", "rtk.exe.old", "rtk.exe.1700000000000.old", "rtk-0.50.0.exe.bak", "RTK.EXE.0.43.0.BAK", "rtkx.old", "other.old"];
    assert.deepEqual(leftoverFiles(names, "rtk"), ["rtk.exe.old", "rtk.exe.1700000000000.old", "rtk-0.50.0.exe.bak", "RTK.EXE.0.43.0.BAK"]);
  });

  it("plans keep, release, install and manual steps from the probes", () => {
    const set = { rtk, fallow, other: { pin: "1.0.0", command: ["other"], why: "", manual: "get other {pin}" } };
    const probe = (command) => (command[0] === "fallow" ? { found: true, version: "3.36.0" } : { found: false, version: null });
    const steps = planTools(set, probe, "darwin", "arm64");
    assert.deepEqual(steps.map((s) => [s.name, s.action, s.now, s.pin]), [["rtk", "release", "missing", rtk.pin], ["fallow", "keep", "3.36.0", "3.36.0"], ["other", "manual", "missing", "1.0.0"]]);
    assert.match(steps[2].detail, /get other 1\.0\.0/);
  });

  it("parses its options and refuses unknown ones", () => {
    assert.deepEqual(parseToolsArgs(["--yes", "--only", "rtk, codegraph", "--index"]), { yes: true, check: false, dryRun: false, index: true, mergiraf: null, only: ["rtk", "codegraph"] });
    assert.equal(parseToolsArgs(["--no-index"]).index, false);
    assert.match(parseToolsArgs(["--only"]).error ?? "", /--only needs/);
    assert.match(parseToolsArgs(["--all"]).error ?? "", /unknown option/);
    assert.equal(parseToolsArgs(["--yes", "-h"]).help, true);
  });

  it("prints its usage for --help and installs nothing", async () => {
    const lines = [];
    const code = await runTools(["--help"], { tools: {}, print: (line) => lines.push(line) });
    assert.equal(code, 0);
    assert.match(lines.join("\n"), /^Usage: kit tools/);
  });
});

describe("kit tools session note", () => {
  const steps = [
    { name: "rtk", action: "release", now: "missing", pin: "1.1.0", detail: "" },
    { name: "fallow", action: "install", now: "3.10.0", pin: "3.36.0", detail: "" },
    { name: "codegraph", action: "keep", now: "1.6.2", pin: "1.6.2", detail: "" },
  ];

  it("names each tool off its pin and offers the skill, and says nothing when all are at it", () => {
    const note = toolsNote(steps);
    assert.match(note, /rtk \(missing\), fallow \(3\.10\.0, pin 3\.36\.0\)/);
    assert.match(note, /\/core:kit-tools/);
    assert.doesNotMatch(note, /codegraph/);
    assert.equal(toolsNote([steps[2]]), "");
  });

  it("probes at most once a day, and again when a pin moves", () => {
    const cacheFile = join(scratch, "data", "tools-check.json");
    const launcherDir = join(scratch, "note-bin-kept");
    writeLauncher(launcherDir, launcherFiles());
    let probes = 0;
    const probe = () => (probes++, { found: false, version: null });
    const set = { fallow: { pin: "3.36.0", command: ["fallow"], why: "", install: "npm i -g fallow@{pin}", package: "fallow" } };
    const first = cachedToolsNote({ cacheFile, tools: set, probe, now: 1_000, launcherDir });
    assert.match(first, /fallow \(missing\)/);
    assert.doesNotMatch(first, /launcher/);
    assert.equal(cachedToolsNote({ cacheFile, tools: set, probe, now: 2_000, launcherDir }), first);
    assert.equal(probes, 1);
    cachedToolsNote({ cacheFile, tools: set, probe, now: 1_000 + 25 * 60 * 60 * 1000, launcherDir });
    assert.equal(probes, 2);
    cachedToolsNote({ cacheFile, tools: { fallow: { ...set.fallow, pin: "3.37.0" } }, probe, now: 1_000 + 25 * 60 * 60 * 1000, launcherDir });
    assert.equal(probes, 3);
    assert.equal(toolsCacheFile(null), null);
    assert.equal(toolsCacheFile(join("d", "update-check.json")), join("d", "tools-check.json"));
  });

  // #76 follow-up: the launcher is easy to forget once a hand-made `kit` sits where it goes.
  it("names a missing or older launcher every session, and a kit it did not write once per version of that file", () => {
    const tools = {};
    const probe = () => ({ found: true, version: "1.0.0" });
    const cacheFile = join(scratch, "data", "tools-launcher.json");
    const dir = join(scratch, "note-bin");
    const note = () => cachedToolsNote({ cacheFile, tools, probe, now: 1_000, launcherDir: dir });

    assert.match(note(), /Off the kit's pins: the kit launcher \(missing\)/);
    writeLauncher(dir, launcherFiles());
    assert.equal(note(), "");
    const first = launcherFiles()[0].name;
    writeFileSync(join(dir, first), `# ${LAUNCHER_MARK}\nold\n`);
    assert.match(note(), /the kit launcher \(out of date\)/);

    writeFileSync(join(dir, first), "#!/bin/sh\nexec my-own-kit \"$@\"\n");
    const once = note();
    assert.match(once, /is a `kit` the kit's launcher did not write/);
    assert.match(once, /`kit tools --only kit`/);
    assert.equal(note(), "");
    writeFileSync(join(dir, first), "#!/bin/sh\nexec my-other-kit \"$@\"\n");
    assert.match(note(), /did not write/);
  });
});

describe("kit tools command", () => {
  const lines = [];
  const print = (line) => lines.push(line);
  const absent = { ghost: { pin: "9.9.9", command: ["agent-kit-no-such-tool-xyz", "--version"], why: "test", install: "echo never-run {pin}", package: "ghost" } };

  it("only reports with --check, and refuses an unknown tool or option", async () => {
    lines.length = 0;
    const launcherDir = join(scratch, "check-bin");
    writeLauncher(launcherDir, launcherFiles());
    assert.equal(await runTools(["--check"], { tools: absent, print, launcherDir }), 0);
    assert.deepEqual(lines, ["kit tools: ghost missing -> 9.9.9", "kit tools: run `kit tools` to install the pinned versions"]);
    assert.equal(await runTools(["--only", "nope"], { tools: absent, print }), 1);
    assert.equal(await runTools(["--bogus"], { tools: absent, print }), 1);
  });

  it("prints the plan and the command to run when there is no terminal to ask on", async () => {
    lines.length = 0;
    assert.equal(await runTools(["--only", "ghost"], { tools: absent, print, interactive: false, root: null }), 0);
    assert.match(lines.join("\n"), /install ghost — missing -> 9\.9\.9: echo never-run 9\.9\.9/);
    assert.match(lines.at(-1) ?? "", /No terminal to ask on: run `kit tools --yes` \(or `--only ghost --yes`\)/);
  });

  it("skips a tool the user declines", async () => {
    lines.length = 0;
    const asked = [];
    const ask = async (question) => (asked.push(question), false);
    assert.equal(await runTools(["--only", "ghost", "--no-index"], { tools: absent, print, interactive: true, ask, root: null }), 0);
    assert.deepEqual(asked, ["Install ghost 9.9.9? (test)"]);
    assert.ok(lines.includes("  skip    ghost"));
  });
});

// #76: plugin bin/ folders are on Claude's Bash PATH only.
describe("kit tools and the kit launcher", () => {
  const ask = (answer, asked = []) => async (question) => (asked.push(question), answer);
  const launch = async (args, deps) => {
    const out = [];
    const code = await runTools(["--only", "kit", "--no-index", ...args], { tools: {}, root: null, interactive: true, print: (line) => out.push(line), ...deps });
    return { code, out };
  };

  it("writes a launcher that runs the user-scope core plugin's kit, read from the install registry", async () => {
    const dir = join(scratch, "launch-bin");
    const asked = [];
    const { code, out } = await launch([], { launcherDir: dir, ask: ask(true, asked), pathEnv: "" });
    assert.equal(code, 0);
    assert.match(asked[0], /^Install the kit launcher in /);
    assert.ok(out.some((line) => line.startsWith("  ok      kit — ")));
    assert.ok(out.some((line) => /not on PATH: add it, then open a new shell/.test(line)));
    const script = process.platform === "win32" ? "kit.cjs" : "kit";
    assert.ok(existsSync(join(dir, script)));
    if (process.platform === "win32") assert.match(readFileSync(join(dir, "kit.cmd"), "utf8"), /@node "%~dp0kit\.cjs" %\*/);

    // A registry with a project copy and a user copy: the launcher runs the user copy's kit-cli.
    const config = join(scratch, "launch-config");
    const user = join(scratch, "launch-core-user");
    const project = join(scratch, "launch-core-project");
    for (const [root, word] of [[user, "user"], [project, "project"]]) {
      mkdirSync(join(root, "src"), { recursive: true });
      writeFileSync(join(root, "src", "kit-cli.mjs"), `export function main(args) { console.log("${word} " + args.join(" ")); return 3; }\n`);
    }
    mkdirSync(join(config, "plugins"), { recursive: true });
    const registry = { version: 2, plugins: { "core@agent-kit": [{ scope: "project", projectPath: "/p", installPath: project }, { scope: "user", installPath: user }] } };
    writeFileSync(join(config, "plugins", "installed_plugins.json"), JSON.stringify(registry));
    const env = { ...process.env, CLAUDE_CONFIG_DIR: config };
    const ran = spawnSync(process.execPath, [join(dir, script), "installs", "--clean"], { encoding: "utf8", env });
    assert.equal(ran.stdout, "user installs --clean\n");
    assert.equal(ran.status, 3);

    // No user-scope copy: it says how to install one.
    writeFileSync(join(config, "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "core@agent-kit": [registry.plugins["core@agent-kit"][0]] } }));
    const none = spawnSync(process.execPath, [join(dir, script)], { encoding: "utf8", env });
    assert.equal(none.status, 1);
    assert.match(none.stderr, /no core plugin installed at user scope/);
  });

  it("keeps a launcher as written, rewrites an older one, and never a kit it did not write", async () => {
    const dir = join(scratch, "launch-keep");
    writeLauncher(dir, launcherFiles());
    assert.equal(launcherPlan(dir).action, "keep");
    const first = launcherFiles()[0].name;
    writeFileSync(join(dir, first), `#!/bin/sh\n# ${LAUNCHER_MARK}\nold\n`);
    assert.equal(launcherPlan(dir).action, "write");
    writeFileSync(join(dir, first), "#!/bin/sh\nexec my-own-kit \"$@\"\n");
    assert.equal(launcherPlan(dir).action, "foreign");
    const asked = [];
    const { code, out } = await launch([], { launcherDir: dir, ask: ask(true, asked) });
    assert.equal(code, 0);
    assert.deepEqual(asked, []);
    assert.ok(out.some((line) => /skip {4}kit — .* is not the kit's launcher; remove it/.test(line)));
    assert.match(readFileSync(join(dir, first), "utf8"), /my-own-kit/);
  });

  it("asks first, and writes nothing when declined or with no terminal to ask on", async () => {
    const dir = join(scratch, "launch-declined");
    const declined = await launch([], { launcherDir: dir, ask: ask(false) });
    assert.ok(declined.out.includes("  skip    kit"));
    const quiet = await launch([], { launcherDir: dir, interactive: false });
    assert.match(quiet.out.at(-1) ?? "", /No terminal to ask on: run `kit tools --yes` \(or `--only kit --yes`\)/);
    assert.equal(existsSync(dir), false);
  });

  it("knows the launcher's PATH folder however the entry is spelled", () => {
    assert.equal(onPath("/home/me/.local/bin", ["/usr/bin", "/home/me/.local/bin/"].join(delimiter)), true);
    assert.equal(onPath("/home/me/.local/bin", "/usr/bin"), false);
  });
});

describe("kit tools and another manager's copy where npm installs", () => {
  const fallow = { pin: "3.54.0", command: ["fallow", "--version"], why: "test", install: "npm install -g fallow@{pin}", package: "fallow" };
  const cellar = "/opt/homebrew/Cellar/fallow/3.36.0/bin/fallow";
  const brewInNpmBin = (path) => (path === "/opt/homebrew/bin/fallow" ? cellar : null);

  it("finds Homebrew's link in npm's bin folder, and the command that frees it", () => {
    const hit = npmBinOccupant(fallow, { npmPrefix: "/opt/homebrew", resolve: brewInNpmBin, platform: "darwin" });
    assert.deepEqual(hit, {
      path: "/opt/homebrew/bin/fallow",
      target: cellar,
      owner: "Homebrew's fallow 3.36.0",
      clear: { command: "brew uninstall fallow", fromHome: false },
      hint: "brew uninstall fallow",
    });
  });

  it("leaves npm's own link, an empty bin, a Homebrew copy in another folder, and non-npm installs alone", () => {
    const npmOwn = () => "/opt/homebrew/lib/node_modules/fallow/bin/fallow";
    assert.equal(npmBinOccupant(fallow, { npmPrefix: "/opt/homebrew", resolve: npmOwn, platform: "darwin" }), null);
    assert.equal(npmBinOccupant(fallow, { npmPrefix: "/opt/homebrew", resolve: () => null, platform: "darwin" }), null);
    assert.equal(npmBinOccupant(fallow, { npmPrefix: "/Users/me/.npm-global", resolve: brewInNpmBin, platform: "darwin" }), null);
    assert.equal(npmBinOccupant(fallow, { npmPrefix: null, resolve: brewInNpmBin, platform: "darwin" }), null);
    assert.equal(npmBinOccupant({ ...fallow, install: undefined }, { npmPrefix: "/opt/homebrew", resolve: brewInNpmBin, platform: "darwin" }), null);
    assert.equal(npmBinOccupant(fallow, { npmPrefix: "C:\\npm", resolve: () => "C:\\x", platform: "win32" }), null);
  });

  it("names a plain file in npm's bin folder, with no command to clear it", () => {
    const hit = npmBinOccupant(fallow, { npmPrefix: "/usr/local", resolve: (path) => path, platform: "linux" });
    assert.equal(hit?.clear, null);
    assert.equal(hit?.hint, "delete /usr/local/bin/fallow");
    assert.equal(hit?.owner, "a file no package manager owns");
  });

  // A fake binary name keeps the PATH probes, the clean-up and the shell out of these runs.
  const ghost = { pin: "9.9.9", command: ["agent-kit-no-such-tool-xyz", "--version"], why: "test", install: "npm install -g ghost@{pin}", package: "ghost" };
  const bin = "/fake/bin/agent-kit-no-such-tool-xyz";
  const brewGhost = (path) => (path === bin ? "/fake/Cellar/ghost/1.0.0/bin/agent-kit-no-such-tool-xyz" : null);
  const runGhost = async (options, deps) => {
    const out = [];
    const errors = [];
    const ran = [];
    const code = await runTools(["--only", "ghost", "--no-index", ...options], {
      tools: { ghost },
      root: null,
      interactive: true,
      ask: async () => true,
      print: (line) => out.push(line),
      warn: (line) => errors.push(line),
      npmPrefix: "/fake",
      platform: "darwin",
      run: (command) => (ran.push(command), true),
      ...deps,
    });
    return { code, out, errors, ran };
  };

  it("clears a Homebrew copy in npm's bin folder before the install", async () => {
    const { ran, out } = await runGhost(["--yes"], { resolve: brewGhost });
    assert.deepEqual(ran, ["brew uninstall ghost", "npm install -g ghost@9.9.9"]);
    assert.ok(out.some((line) => /plan {4}ghost — \/fake\/bin\/agent-kit-no-such-tool-xyz is Homebrew's ghost 1\.0\.0, where npm installs: brew uninstall ghost first/.test(line)));
  });

  it("keeps today's install-then-clear order for a copy in another folder", async () => {
    const { ran } = await runGhost(["--yes"], { resolve: () => null });
    assert.deepEqual(ran, ["npm install -g ghost@9.9.9"]);
  });

  it("asks before clearing without --yes, and a no skips the install with the command that frees it", async () => {
    const asked = [];
    const ask = async (question) => (asked.push(question), !question.startsWith("npm installs"));
    const { ran, out, code } = await runGhost([], { resolve: brewGhost, ask });
    assert.equal(asked.length, 2);
    assert.match(asked[1], /remove it first \(brew uninstall ghost\)\?$/);
    assert.deepEqual(ran, []);
    assert.equal(code, 0);
    assert.ok(out.includes(`  skip    ghost — npm cannot install over ${bin} (Homebrew's ghost 1.0.0); free it: brew uninstall ghost`));
  });

  it("reports a failed clear or install as FAIL, naming the path and the command that frees it", async () => {
    const clearFails = await runGhost(["--yes"], { resolve: brewGhost, run: () => false });
    assert.equal(clearFails.code, 1);
    assert.match(clearFails.errors[0], /FAIL {4}ghost — not installed: brew uninstall ghost failed, and npm cannot write \/fake\/bin\/agent-kit-no-such-tool-xyz/);
    assert.match(clearFails.errors[1], /fix: brew uninstall ghost, then run `kit tools` again/);
    assert.ok(!clearFails.out.some((line) => /\bok\b/.test(line)));

    const plain = (path) => (path === bin ? path : null);
    const installFails = await runGhost(["--yes"], { resolve: plain, run: () => false });
    assert.equal(installFails.code, 1);
    assert.match(installFails.errors[0], /FAIL {4}ghost — not installed: npm cannot write \/fake\/bin\/agent-kit-no-such-tool-xyz while a file no package manager owns holds it/);
    assert.match(installFails.errors[1], /fix: delete \/fake\/bin\/agent-kit-no-such-tool-xyz/);
  });
});

describe("kit tools unpacking", () => {
  it("uses the system bsdtar on Windows, where Git Bash's GNU tar misreads C:\ paths", async () => {
    const { tarCommand } = await import("../plugins/core/src/tools.mjs");
    assert.equal(tarCommand("win32", { SystemRoot: "C:\Windows" }, () => true), join("C:\Windows", "System32", "tar.exe"));
    assert.equal(tarCommand("win32", { SystemRoot: "C:\Windows" }, () => false), "tar");
    assert.equal(tarCommand("darwin", {}, () => true), "tar");
  });
});

describe("kit tools download", () => {
  const dead = () => Object.assign(new TypeError("fetch failed"), { cause: new Error("ECONNRESET") });

  it("tries a network error once more, and names the cause when it fails again", async () => {
    const { download } = await import("../plugins/core/src/tools.mjs");
    let calls = 0;
    const flaky = async () => {
      calls += 1;
      if (calls === 1) throw dead();
      return new Response("ok");
    };
    assert.equal((await download("https://example.com/a", { fetcher: flaky })).toString(), "ok");
    assert.equal(calls, 2);
    await assert.rejects(download("https://example.com/a", { fetcher: async () => { throw dead(); } }), /example\.com\/a: fetch failed \(ECONNRESET\)/);
  });

  it("does not retry an HTTP status", async () => {
    const { download } = await import("../plugins/core/src/tools.mjs");
    let calls = 0;
    const missing = async () => {
      calls += 1;
      return new Response("", { status: 404 });
    };
    await assert.rejects(download("https://example.com/a", { fetcher: missing }), /HTTP 404/);
    assert.equal(calls, 1);
  });
});

// An overlay imports the tool helpers from tools.mjs, which exists in every release; a deep import
// of tools-probe.mjs (new in the thirty-seventh stable) would raise its minimum release (#128).
describe("tools.mjs as the helpers' public face", () => {
  it("re-exports every name tools-probe.mjs exports", async () => {
    const probe = await import("../plugins/core/src/tools-probe.mjs");
    const face = await import("../plugins/core/src/tools.mjs");
    const missing = Object.keys(probe).filter((name) => face[name] !== probe[name]);
    assert.deepEqual(missing, [], "add these to tools.mjs's export from ./tools-probe.mjs");
    assert.equal(face.expandHome("~/x"), join(homedir(), "x"));
  });
});
