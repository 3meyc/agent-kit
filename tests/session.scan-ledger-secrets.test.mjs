// `scan-ledger-secrets`: the pre-commit backstop reads each staged ledger record whole and fails
// with the path and kind of a secret-shaped match, never the match itself.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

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

test("lets a clean record through, however large", () => {
  assert.equal(scan("# Record\n").status, 0);
  assert.equal(scan(`${"plain text ".repeat(9)}\n`.repeat(15_000)).status, 0);
});
