// `scan-ledger-secrets`: the pre-commit backstop reads each staged ledger record whole and fails
// with the path and kind of a secret-shaped match, never the match itself.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT = fileURLToPath(new URL("../plugins/session/scripts/scan-ledger-secrets.mjs", import.meta.url));
const RECORD = ".claude/ledger/2026-01-01-aaaaaaaa.md";
// Built here, so no secret-shaped text stands in the repository.
const TOKEN = ["ghp", "a1B2".repeat(9)].join("_");
const MIB = 1024 * 1024;

let repo = "";
before(() => {
  repo = mkdtempSync(join(tmpdir(), "scan-ledger-"));
  spawnSync("git", ["init", "-q"], { cwd: repo });
  mkdirSync(join(repo, ".claude", "ledger"), { recursive: true });
});
after(() => rmSync(repo, { recursive: true, force: true }));

/** Stage `text` as the record and scan the staged ledger files. */
function scan(text) {
  writeFileSync(join(repo, RECORD), text);
  assert.equal(spawnSync("git", ["add", "-f", "--", RECORD], { cwd: repo }).status, 0);
  return spawnSync(process.execPath, [SCRIPT], { cwd: repo, encoding: "utf8" });
}

test("refuses a staged record with a secret, naming the path and not the secret", () => {
  const result = scan(`# Record\n\n${TOKEN}\n`);
  assert.equal(result.status, 1);
  assert.match(result.stderr, new RegExp(`${RECORD.replaceAll(".", "\\.")}: `));
  assert.ok(!result.stderr.includes(TOKEN));
});

test("refuses it in a record over 1 MiB too, at the start or the end", () => {
  const filler = `${"plain text ".repeat(9)}\n`.repeat(Math.ceil((2 * MIB) / 100));
  assert.ok(filler.length > MIB);
  assert.equal(scan(`${TOKEN}\n${filler}`).status, 1);
  assert.equal(scan(`${filler}${TOKEN}\n`).status, 1);
});

test("lets a clean record through, up to the limit", () => {
  assert.equal(scan("# Record\n").status, 0);
  assert.equal(scan(`${"plain text ".repeat(9)}\n`.repeat(15_000)).status, 0);
});

// Past the read limit (64 MiB) the staged copy cannot be read whole: the scan refuses the commit
// and says why, with or without a secret in it, instead of passing it unread (#129). The limit is
// lowered here so the test stages kilobytes, not 64 MiB; the real limit was tried by hand.
test("refuses a record over the read limit and says it is too large to scan", async () => {
  const { main, SCAN_LIMIT } = await import(pathToFileURL(SCRIPT).href);
  assert.equal(SCAN_LIMIT, 64 * MIB);
  const limit = 4096;
  const run = (text) => {
    writeFileSync(join(repo, RECORD), text);
    assert.equal(spawnSync("git", ["add", "-f", "--", RECORD], { cwd: repo }).status, 0);
    const lines = [];
    return { code: main([], repo, { limit, warn: (line) => lines.push(line) }), out: lines.join("\n") };
  };
  const clean = "x".repeat(limit + 1);
  const withSecret = `${TOKEN}\n${"x".repeat(limit)}`;
  for (const text of [clean, withSecret]) {
    const { code, out } = run(text);
    assert.equal(code, 1);
    assert.match(out, new RegExp(`${RECORD.replaceAll(".", "\\.")}: too large to scan \\(${text.length} bytes, over the ${limit}-byte limit\\)`));
    assert.ok(!out.includes(TOKEN));
  }
  // A named path that exists but is not in the index under that name is never skipped unread:
  // an absolute path is read as the repo path it names, anything else is refused by name.
  const abs = join(repo, RECORD);
  writeFileSync(abs, `${TOKEN}\n`);
  assert.equal(spawnSync("git", ["add", "-f", "--", RECORD], { cwd: repo }).status, 0);
  const named = [];
  assert.equal(main([abs], repo, { warn: (line) => named.push(line) }), 1);
  assert.match(named.join("\n"), /github-token/);
  writeFileSync(join(repo, "loose.md"), "x\n");
  const loose = [];
  assert.equal(main(["loose.md"], repo, { warn: (line) => loose.push(line) }), 1);
  assert.match(loose.join("\n"), /loose\.md: not in the index under this path, so nothing of it was scanned/);
  // A path that is neither on disk nor staged (deleted) has nothing to commit: it passes.
  assert.equal(main(["gone.md"], repo, { warn: () => {} }), 0);
  // At the limit it is read and scanned as before.
  assert.equal(run("x".repeat(limit)).code, 0);
  assert.equal(run(`${TOKEN}\n${"x".repeat(limit - TOKEN.length - 1)}`).code, 1);
});
