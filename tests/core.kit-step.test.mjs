// core `kit-step` (#118): the check runner's timer for one step. Run as a process, through its bin
// shim, on a passing, a failing and a chained step, given on stdin as the runner gives it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { rtkRewrite, seconds, signalCode } from "../plugins/core/src/kit-step.mjs";

const bin = join(dirname(fileURLToPath(import.meta.url)), "..", "plugins", "core", "bin", "kit-step");
const scratch = mkdtempSync(join(tmpdir(), "agent-kit-kit-step-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
// RTK off: whether rtk is on this machine's PATH must not change what the test sees.
const step = (input, args = []) => spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", input, cwd: scratch, env: { ...process.env, KIT_STEP_RTK: "0" } });
const node = (code) => `"${process.execPath.replace(/\\/g, "/")}" -e "${code}"`;
const LAST = /kit-step: exit (\d+), (\d+\.\d) s\n$/;

describe("kit-step", () => {
  it("passes a passing step's output through, exits 0 and ends with its measured seconds", () => {
    const run = step(node("setTimeout(() => console.log('done'), 300)"));
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, "done\n");
    const [, code, secs] = run.stderr.match(LAST) ?? [];
    assert.equal(code, "0");
    assert.ok(Number(secs) >= 0.2 && Number(secs) < 10, secs);
  });

  it("keeps a failing step's exit code, and times a chain as one step", () => {
    const failed = step(node("process.exit(3)"));
    assert.equal(failed.status, 3);
    assert.match(failed.stderr, /kit-step: exit 3, \d+\.\d s\n$/);
    const chain = step(`${node("console.log('a')")} && ${node("process.exit(5)")}`);
    assert.equal(chain.stdout, "a\n");
    assert.equal(chain.status, 5);
  });

  it("hands the step's own quotes to the shell untouched, so a quoted glob is not expanded", () => {
    mkdirSync(join(scratch, "src", "a"), { recursive: true });
    writeFileSync(join(scratch, "src", "a", "x.ts"), "");
    const run = step("printf '<%s>\\n' 'src/**/*.ts'\n");
    assert.equal(run.stdout, "<src/**/*.ts>\n");
  });

  it("refuses no command with its usage and exit 2; rounds to a tenth; maps a signal as a shell does; runs as written with RTK off", () => {
    const none = step("");
    assert.equal(none.status, 2);
    assert.match(none.stderr, /^Usage: kit-step/);
    assert.equal(seconds(35_612), "35.6");
    assert.equal(seconds(40), "0.0");
    assert.equal(signalCode("SIGTERM"), 143);
    assert.equal(signalCode(null), 1);
    assert.equal(rtkRewrite("npm run check", { KIT_STEP_RTK: "0" }), "npm run check");
  });
});
