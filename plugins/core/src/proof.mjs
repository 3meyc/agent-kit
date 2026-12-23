// `kit proof [<ref>] [--run] [--all]`: which OSes `<ref>`'s commit (default HEAD) is proven on, one
// line per OS in kit.json `osProof.want`: hosted CI, a passing local check recorded for its tree on
// this checkout, or unproven. The machine a developer works on is the runner for its own OS (F24);
// `--run` runs the project's check here and records it when it passes on a clean tree, as the check
// runner's `kit-step` does.
// Exit codes: plain `kit proof` asks for every wanted OS: 0 when each is proven, 1 when one is not.
// `--run` answers for the check it ran: 0 when it passed, 1 when it failed; an OS still waiting for
// its proof (another OS's CI starts on the push) stays in the lines and does not fail it (#130).
// `--run --all` asks for both: 1 also while a wanted OS is unproven. 2 on a usage or config error.
// `kit release` reads the OS lines itself and still refuses an unproven OS.
import { spawnSync } from "node:child_process";
import { forgeOf, listRuns, orGitHub } from "../lib/forge.mjs";
import { readKit } from "../lib/kit-config.mjs";
import { ciState, commitTree, localProofs, osName, osProofConfig, osProofLines, when } from "../lib/os-proof.mjs";
import { proofAfter, proofBefore } from "./kit-step.mjs";

/**
 * @param {string} root
 * @param {string[]} args
 * @param {{ print?: (line: string) => void, ciRuns?: (sha: string) => { runs: any[], error: string | null }, platform?: string }} [options]
 */
export function runProof(root, args, options = {}) {
  const print = options.print ?? console.log;
  const run = args.includes("--run");
  // Without --run, kit proof asks for every wanted OS already.
  const all = !run || args.includes("--all");
  const rest = args.filter((arg) => arg !== "--run" && arg !== "--all");
  const unknown = rest.filter((arg) => arg.startsWith("-"));
  if (unknown.length || rest.length > 1) {
    print(`kit proof: unknown argument ${unknown[0] ?? rest[1]}; usage: kit proof [<ref>] [--run [--all]]`);
    return 2;
  }
  const ref = rest[0] ?? "HEAD";
  if (run && ref !== "HEAD") {
    print("kit proof: --run checks the working tree, so it takes no ref");
    return 2;
  }
  const kit = readKit(root);
  if (kit.error) {
    print(`kit proof: ${kit.error}`);
    return 2;
  }
  const here = osName(options.platform);
  if (run) {
    const check = kit.raw?.release?.check ?? kit.commands.check;
    if (!check) {
      print("kit proof: kit.json sets no commands.check to run");
      return 2;
    }
    const before = proofBefore(check, root);
    print(`kit proof --run: \`${check}\` on this ${here} machine`);
    const ran = spawnSync(check, { cwd: root, shell: true, stdio: "inherit" });
    if (ran.status !== 0) {
      print(`kit proof --run: the check failed (exit ${ran.status ?? "?"}); nothing recorded`);
      return 1;
    }
    if (before) print(proofAfter(before, options.platform ?? process.platform).replace(/^kit-step: /, "kit proof --run: "));
  }
  const head = commitTree(root, ref);
  if (!head) {
    print(`kit proof: no commit ${ref}`);
    return 2;
  }
  const config = osProofConfig(kit);
  const local = localProofs(root, head.commit);
  print(`OS proof for ${head.commit.slice(0, 12)} (tree ${head.tree.slice(0, 12)}); this machine runs ${here}`);
  if (!config) {
    print("kit.json sets no osProof, so no OS is required; local checks recorded for this tree:");
    const found = Object.values(local);
    if (found.length === 0) print(`   none (a passing \`kit proof --run\`, or the check runner's run of the check, records this machine's ${here})`);
    for (const record of found) print(`   ✓ ${record.os}: \`${record.command}\` passed on ${record.commit.slice(0, 7)} (${when(record.at)})`);
    return 0;
  }
  for (const problem of config.problems) print(`⚠︎ kit.json ${problem}`);
  const forge = orGitHub(forgeOf(spawnSync("git", ["remote", "get-url", "origin"], { cwd: root, encoding: "utf8" }).stdout?.trim() ?? null, kit.forge));
  const read = config.ci.length === 0 ? { runs: [], error: null } : options.ciRuns ? options.ciRuns(head.commit) : listRuns(forge, { sha: head.commit }, { cwd: root });
  print(`Wanted: ${config.want.join(", ") || "none"}; hosted CI covers ${config.ci.join(", ") || "none"}; the machine a developer works on proves its own OS`);
  const lines = osProofLines(config, { here, ci: ciState(read), local });
  for (const { line } of lines) print(`   ${line}`);
  if (all) return lines.every((entry) => entry.proven) ? 0 : 1;
  // This machine's own OS unproven after a passing check means it was not recorded (a dirty tree:
  // the lines above say why), not that it waits for the push.
  const unproven = lines.filter((entry) => !entry.proven).map((entry) => entry.os);
  const waiting = unproven.filter((os) => os !== here);
  const parts = [
    ...(unproven.includes(here) ? [`not recorded for ${here} (see above)`] : []),
    ...(waiting.length > 0 ? [`not proven yet on ${waiting.join(", ")}`] : []),
  ];
  if (parts.length > 0) print(`kit proof --run: the check passed; ${parts.join("; ")} (--all fails on that)`);
  return 0;
}
