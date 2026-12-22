import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  BUNDLED,
  DEFAULT_PATHS,
  show,
  countSteps,
  formatItems,
  frontMatter,
  listItems,
  main,
  readKit,
  resolveBase,
  resolveConfig,
  serveFolder,
} from "../plugins/sdlc/scripts/sdlc-kit.mjs";

function scratch() {
  return mkdtempSync(join(tmpdir(), "sdlc-kit-"));
}

const noGit = () => null;

test("frontMatter reads key: value pairs and tolerates a missing block", () => {
  assert.deepEqual(frontMatter("---\nstatus: accepted\nticket: APP-1\n---\n# x"), { status: "accepted", ticket: "APP-1" });
  assert.deepEqual(frontMatter("# no front matter"), {});
  assert.equal(frontMatter(null), null);
});

test("countSteps skips fenced blocks and HTML comments", () => {
  const plan = [
    "<!-- - [ ] 1. template example",
    "     - [ ] 2. still a comment -->",
    "- [x] 1. done",
    "- [ ] 2. open <!-- inline --> text",
    "* [X] 3. done too",
    "```",
    "- [ ] not a step",
    "```",
  ].join("\n");
  assert.deepEqual(countSteps(plan), { done: 2, total: 3 });
  assert.equal(countSteps(null), null);
});

test("readKit: missing, invalid and valid kit.json", () => {
  const dir = scratch();
  try {
    assert.deepEqual(readKit(dir), { found: false, data: {}, error: null });
    writeFileSync(join(dir, "kit.json"), "{bad");
    assert.match(readKit(dir).error, /does not parse/);
    writeFileSync(join(dir, "kit.json"), "[]");
    assert.match(readKit(dir).error, /not a JSON object/);
    writeFileSync(join(dir, "kit.json"), JSON.stringify({ project: "my-app" }));
    assert.deepEqual(readKit(dir).data, { project: "my-app" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("resolveConfig merges path defaults and leaves absent commands null", () => {
  const dir = scratch();
  try {
    mkdirSync(join(dir, "work/items"), { recursive: true });
    mkdirSync(join(dir, "docs/recipes"), { recursive: true });
    writeFileSync(join(dir, "docs/recipes/index.md"), "# Recipes\n");
    const kit = { found: true, error: null, data: { project: "my-app", itemPrefix: "APP", baseBranch: "dev", paths: { sdlc: "work/items" }, commands: { test: "npm test" } } };
    const c = resolveConfig(dir, kit, noGit);
    assert.equal(c.paths.sdlc, "work/items");
    assert.equal(c.paths.glossary, DEFAULT_PATHS.glossary);
    assert.equal(c.exists.sdlc, true);
    assert.equal(c.exists.glossary, false);
    assert.equal(c.recipeIndex, "docs/recipes/index.md");
    assert.equal(c.commands.test, "npm test");
    assert.equal(c.commands.check, null);
    assert.deepEqual(c.baseBranch, { name: "dev", source: "kit.json" });
    assert.equal(c.itemPrefix, "APP");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("resolveBase falls back to a dev branch, then origin/HEAD, then a local main", () => {
  const devOnOrigin = (_root, args) => (args.includes("refs/remotes/origin/dev") ? "abc\n" : args[0] === "symbolic-ref" ? "origin/main\n" : null);
  assert.deepEqual(resolveBase("/x", {}, devOnOrigin), { name: "dev", source: "dev branch" });
  assert.deepEqual(resolveBase("/x", { baseBranch: "main" }, devOnOrigin), { name: "main", source: "kit.json" });
  const originHead = (_root, args) => (args[0] === "symbolic-ref" ? "origin/trunk\n" : null);
  assert.deepEqual(resolveBase("/x", {}, originHead), { name: "trunk", source: "origin/HEAD" });
  const localMain = (_root, args) => (args.includes("refs/heads/main") ? "abc\n" : null);
  assert.deepEqual(resolveBase("/x", {}, localMain), { name: "main", source: "local branch" });
  assert.deepEqual(resolveBase("/x", {}, noGit), { name: null, source: "unknown" });
});

test("listItems reports committed and working state per item", () => {
  const dir = scratch();
  const git = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "test");
    mkdirSync(join(dir, "docs/sdlc/demo"), { recursive: true });
    mkdirSync(join(dir, "docs/sdlc/archive/2026-01-01-old"), { recursive: true });
    writeFileSync(join(dir, "docs/sdlc/demo/intent.md"), "---\nstatus: accepted\nticket: APP-7\nbranch: feat/demo-APP-7\n---\n");
    writeFileSync(join(dir, "docs/sdlc/demo/plan.md"), "---\nstatus: approved\n---\n- [x] 1. a\n- [ ] 2. b\n");
    git("add", "docs");
    git("commit", "-qm", "items");
    writeFileSync(join(dir, "docs/sdlc/demo/plan.md"), "---\nstatus: approved\n---\n- [x] 1. a\n- [x] 2. b\n");
    mkdirSync(join(dir, "docs/sdlc/draft-only"));
    writeFileSync(join(dir, "docs/sdlc/draft-only/intent.md"), "---\nstatus: draft\n---\n");

    const r = listItems(dir, "docs/sdlc");
    assert.deepEqual(r.archived, ["2026-01-01-old"]);
    const demo = r.active.find((i) => i.slug === "demo");
    assert.equal(demo.ticket, "APP-7");
    assert.equal(demo.docs["intent.md"].dirty, false);
    assert.deepEqual(demo.docs["plan.md"].committedSteps, { done: 1, total: 2 });
    assert.deepEqual(demo.docs["plan.md"].workingSteps, { done: 2, total: 2 });
    assert.equal(demo.docs["plan.md"].dirty, true);
    const draft = r.active.find((i) => i.slug === "draft-only");
    assert.equal(draft.docs["intent.md"].committed, null);
    assert.equal(draft.docs["intent.md"].working, "draft");
    // An intent without `mock:` (every older item) reads as `none` and prints as before.
    assert.equal(demo.mock, "none");
    assert.doesNotMatch(formatItems(r), /mock/);
    writeFileSync(join(dir, "docs/sdlc/draft-only/intent.md"), "---\nstatus: draft\nmock: pending\n---\n");
    const pending = listItems(dir, "docs/sdlc");
    assert.equal(pending.active.find((i) => i.slug === "draft-only").mock, "pending");
    assert.match(formatItems(pending), /draft-only \[mock pending\]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A raw request, so `..` reaches the server as sent (fetch would normalize it away).
function raw(url, path, method = "GET", headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request(new URL(path, url), { method, path, headers }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("serve shows a mock folder on loopback and nothing outside it", async () => {
  const dir = scratch();
  const site = join(dir, "mock");
  mkdirSync(join(site, "screens"), { recursive: true });
  writeFileSync(join(site, "index.html"), "<!DOCTYPE html><title>mock</title>");
  writeFileSync(join(site, "screens", "list.html"), "<p>list</p>");
  writeFileSync(join(site, "..notes.txt"), "a dotted name inside the folder");
  writeFileSync(join(dir, "secret.txt"), "outside");
  let linked = true;
  try {
    symlinkSync(join(dir, "secret.txt"), join(site, "link.txt"));
    // A folder whose index.html links out of the served folder.
    mkdirSync(join(site, "linked-index"));
    symlinkSync(join(dir, "secret.txt"), join(site, "linked-index", "index.html"));
  } catch {
    linked = false; // Windows without the right to make links
  }
  const { server, url } = await serveFolder(site);
  try {
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.equal(server.address().address, "127.0.0.1");
    const home = await raw(url, "/");
    assert.equal(home.status, 200);
    assert.match(home.headers["content-type"], /^text\/html/);
    assert.equal(home.headers["cache-control"], "no-store");
    assert.equal((await raw(url, "/screens/list.html?state=empty")).body, "<p>list</p>");
    assert.equal((await raw(url, "/..notes.txt")).status, 200);
    assert.equal((await raw(url, "/../secret.txt")).status, 403);
    assert.equal((await raw(url, "/..%2fsecret.txt")).status, 403);
    assert.equal((await raw(url, "/%E0%A4%A")).status, 400);
    assert.equal((await raw(url, "/missing.html")).status, 404);
    assert.equal((await raw(url, "/", "POST")).status, 405);
    // A page on another name that resolves to 127.0.0.1 (DNS rebinding) is refused.
    const port = new URL(url).port;
    assert.equal((await raw(url, "/", "GET", { Host: `evil.example:${port}` })).status, 403);
    assert.equal((await raw(url, "/", "GET", { Host: `localhost:${port}` })).status, 200);
    assert.equal((await raw(url, "/", "GET", { Host: `LOCALHOST:${port}` })).status, 200);
    const head = await raw(url, "/", "HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.body, "");
    if (linked) {
      assert.equal((await raw(url, "/link.txt")).status, 403);
      assert.equal((await raw(url, "/linked-index/")).status, 403);
    }
    // A file it cannot read answers 500 and the server keeps serving.
    if (process.platform !== "win32" && process.getuid?.() !== 0) {
      writeFileSync(join(site, "locked.html"), "x");
      chmodSync(join(site, "locked.html"), 0);
      assert.equal((await raw(url, "/locked.html")).status, 500);
      assert.equal((await raw(url, "/")).status, 200);
    }
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("serve refuses a missing folder", () => {
  const lines = [];
  assert.equal(main(["serve"], { root: "/nowhere", out: (l) => lines.push(l) }), 2);
  assert.equal(main(["serve", "/nowhere/at/all"], { root: "/nowhere", out: (l) => lines.push(l) }), 2);
  assert.match(lines[0], /serve needs a folder/);
});

test("show prints every bundled document and rejects an unknown one", () => {
  for (const name of Object.keys(BUNDLED)) {
    const lines = [];
    assert.equal(main(["show", name], { root: "/nowhere", out: (l) => lines.push(l) }), 0, name);
    assert.match(lines[0], /^(#|---)/, name);
  }
  assert.equal(show("nope"), null);
  assert.equal(main(["show"], { root: "/nowhere", out: () => {} }), 2);
});

test("templates keep their sections and the item-label conventions", () => {
  const headings = (text) => text.split("\n").filter((l) => l.startsWith("## "));
  const intent = show("intent-template");
  assert.deepEqual(headings(intent), [
    "## What to implement",
    "## Expected outcome",
    "## Scope",
    "## Constraints",
    "## Important cases and open questions",
    "## References",
  ]);
  assert.match(intent, /O1\., O2\./);
  assert.match(intent, /Plain numbers/);
  assert.match(intent, /C1\., C2\./);
  assert.match(intent, /Q1\., Q2\./);
  assert.match(intent, /\(resolved YYYY-MM-DD\)/);
  const plan = show("plan-template");
  assert.deepEqual(headings(plan), ["## Design notes", "## Files that change", "## Order of work", "## Proof", "## Deviations"]);
  assert.match(plan, /interleaving table/);
  assert.match(plan, /case × entry point/);
  const workflow = show("workflow");
  assert.match(workflow, /\(resolved YYYY-MM-DD\)/);
  assert.match(workflow, /Stages start on the user's word/);
  assert.match(show("verification"), /`defect`.*`nit`/s);
});

const SKILLS = new URL("../plugins/sdlc/skills/", import.meta.url);
const STAGES = [
  ["intent", "Start intent", "Start plan"],
  ["plan", "Start plan", "Start build"],
  ["build", "Start build", "Start finish"],
  ["finish", "Start finish", null],
];

test("stage skills are model-invocable behind the user's go-ahead and offer the next stage", () => {
  for (const [name, own, next] of STAGES) {
    const text = readFileSync(new URL(`${name}/SKILL.md`, SKILLS), "utf8");
    const head = text.split("\n---\n")[0];
    assert.doesNotMatch(head, /disable-model-invocation/, name);
    assert.match(head, /Load only when the user's\s+latest message/, name);
    assert.match(head, /never from\s+a\s+brief, a relayed message or your own plan/, name);
    assert.match(text, /\*\*Start only on the user's go-ahead in this conversation\.\*\*/, name);
    assert.ok(text.includes(`(\`${own}\`)`), `${name} names its own button`);
    if (next) assert.ok(text.includes(`\`${next}\` first`), `${name} offers ${next}`);
  }
});

test("intent and plan accept and commit on one answer", () => {
  for (const name of ["intent", "plan"]) {
    const text = readFileSync(new URL(`${name}/SKILL.md`, SKILLS), "utf8");
    assert.match(text, /Accepting is committing/, name);
    assert.match(text, /without asking again/, name);
    assert.match(text, /`Accept` and\s+`Change something`/, name);
  }
  const workflow = show("workflow");
  assert.match(workflow, /One answer accepts and commits/);
  assert.match(workflow, /One question per decision/);
  assert.match(workflow, /delivers a button click as the user's next\s+message/);
  assert.doesNotMatch(workflow, /disable-model-invocation/);
});

const flat = (text) => text.replace(/\s+/g, " ");
const skill = (name) => flat(readFileSync(new URL(`${name}/SKILL.md`, SKILLS), "utf8"));
// Names only the missing wording, not the whole document, when a rule's text goes.
const has = (text, pattern) => assert.ok(pattern.test(text), `missing: ${pattern}`);

test("O1: the intent states the current agreement and a decision's why has one home", () => {
  const workflow = flat(show("workflow"));
  has(workflow, /rewrites the affected outcome, case or constraint in place/);
  has(workflow, /no "\(amended\)" or "\(added <date>\)" markers/);
  has(workflow, /`\(why: ledger <id8>\)`/);
  has(workflow, /otherwise one clause beside the intent line/);
  has(workflow, /amendment markers, long Deviations, per-step commits and inline evidence/);
  has(skill("build"), /rewrite the affected intent line in place/);
  has(workflow, /only once that record's Decisions holds the entry/);
  const closeOut = flat(readFileSync(new URL("../plugins/session/commands/close-out.md", import.meta.url), "utf8"));
  has(closeOut, /A one-line Deviation that names a label takes its _why_ from that label/);
});

test("close-out: a started child that has not landed holds the archive", () => {
  const closeOut = flat(readFileSync(new URL("../plugins/session/commands/close-out.md", import.meta.url), "utf8"));
  has(closeOut, /a child the user started that has not landed, working or waiting on the user/);
});

test("O2: one line per Deviation and per step's evidence", () => {
  const workflow = flat(show("workflow"));
  has(workflow, /under Deviations, one line each/);
  has(workflow, /a step's evidence is one line \(command → result\)/);
  const plan = flat(show("plan-template"));
  has(plan, /One line each/);
  has(plan, /Evidence: one line/);
  has(skill("plan"), /one line per material departure/);
  has(skill("build"), /one line in the plan per step/);
  has(skill("finish"), /one Deviation line/);
});

test("O3: a later verifier pass reads the new diff and the earlier findings, and reruns every check", () => {
  const contract = flat(show("verification"));
  has(contract, /The first pass reviews the full item diff/);
  has(contract, /A later pass reviews the diff since the previous verdict's revision/);
  has(contract, /still runs step 6 in full/);
  has(contract, /re-maps in full every outcome, case or constraint whose intent line that diff changes/);
  has(contract, /is not an ancestor of the supplied revision, the pass is a full one/);
  const finish = skill("finish");
  has(finish, /the previous verdict, its revision and its findings/);
  has(finish, /A later pass is one whose item already records an earlier verdict/);
  has(finish, /the verdict, its revision and its findings in the item's evidence/);
});

test("O4: build commits once per work batch unless the project asks per step", () => {
  const build = skill("build");
  has(build, /commits once per work batch/);
  has(build, /a project convention that asks for a commit per step still wins/);
  has(skill("plan"), /One commit per work batch/);
  has(skill("plan"), /`Check: with step N`/);
  has(flat(show("plan-template")), /Check: with step N/);
  has(flat(show("workflow")), /`\/sdlc:build` commits once per work batch/);
});

test("O5: a split past five outcomes, and a new outcome offered as its own item first", () => {
  has(skill("intent"), /more than five outcomes/);
  has(flat(show("workflow")), /offers it as a follow-up item first/);
});

test("mock gate: a UI-heavy intent is accepted after the user clicks through a mock", () => {
  const workflow = flat(show("workflow"));
  const intent = skill("intent");
  // O1: who decides UI-heavy, and what is not.
  has(workflow, /adds a screen or changes the layout or interaction of an existing one; copy, colour and fixes that keep the layout are not/);
  has(intent, /Set `mock: pending` or `mock: none`, say which in the draft, and follow the user when they overrule it/);
  // O2: accept only after the click-through; rounds rewrite O and C lines.
  has(workflow, /accepted only after the user has clicked through a throwaway mock of every screen it changes/);
  has(intent, /With `mock: pending`, run Mock first/);
  has(intent, /each state the Important cases name/);
  has(intent, /rewrites the affected `O` and `C` lines in the draft and the mock together; there is no mock notes file/);
  // O3: only the user skips.
  has(workflow, /only the user skips the mock, with the reason in one clause/);
  has(intent, /never skip it on your own/);
  // O4: extension point, default served page, never committed, the field's values.
  has(workflow, /\| `sdlc-ext-mock` \| Intent, Mock \|/);
  has(intent, /`sdlc-kit serve <folder>`/);
  has(intent, /outside the repository/);
  has(intent, /The mock and its folder are never committed/);
  has(workflow, /`none` \(not UI-heavy\), `pending` \(UI-heavy, not yet clicked through\), `reviewed` or `skipped`/);
  has(workflow, /an intent without the field reads as `none`/);
  assert.match(show("intent-template"), /^mock: none$/m);
  // O5: plan refuses a pending mock; status routes it back.
  has(skill("plan"), /Refuse an intent with `mock: pending`/);
  has(skill("status"), /Intent with `mock: pending`, whatever the plan's state \| Mock gate open; `\/sdlc:intent <slug>`/);
  has(intent, /Invoke the first `sdlc-ext-mock` skill listed in this session, in name order/);
  has(workflow, /One mock per item: only the first such skill in name order runs/);
});

test("finish takes a slice scope that reviews only the slice and leaves the item active (#100)", () => {
  const finish = skill("finish");
  has(finish, /`\/sdlc:finish <slug> slice <slice>`/);
  has(finish, /\*\*Ready\*\* requires the slice's steps complete and committed; later slices' steps are open by design/);
  has(finish, /the revision the previous slice finished at, from the plan's Review, else the item's base/);
  has(finish, /read `<slice base>\.\.<revision>` and the slice's Proof rows/);
  has(finish, /\*\*No archive\.\*\* After `PASS` the item stays active/);
  has(finish, /maps every intent outcome and case in full/);
  has(finish, /\*\*Recovery keeps the slice\.\*\*/);
  has(finish, /counts the later slices' open steps as the next slice, not as Not done/);
  has(flat(readFileSync(new URL("../plugins/session/commands/close-out.md", import.meta.url), "utf8")), /later slices' open steps are the next slice, not Not done/);
  const contract = flat(show("verification"));
  has(contract, /still maps every outcome and case in full and runs the whole Proof/);
  has(contract, /\*\*Slice scope\.\*\* When the caller names a slice/);
  has(contract, /listed as `later slice`, which neither passes nor holds the verdict/);
});

test("a red run on an earlier revision has one safe way, recorded when the test is written (#106)", () => {
  const build = skill("build");
  has(build, /record that red run when the test is written/);
  has(build, /the fixed files have no uncommitted edits and no side session shares this worktree/);
  has(build, /`git restore --source=<pre-fix revision> --worktree -- <fixed files>`/);
  has(build, /`git restore --source=HEAD --worktree -- <fixed files>`/);
  has(build, /The index is never touched/);
  has(build, /`pnpm install --offline --ignore-scripts`/);
  has(build, /`git worktree remove <scratch>`/);
  has(build, /Never a symlinked `node_modules`/);
  assert.doesNotMatch(build, /git checkout <pre-fix/);
  has(skill("finish"), /gets its red run and its record when it is written \(build, Implement each step 1\)/);
  has(flat(show("verification")), /never takes one itself in the checkout under review; build takes it/);
});

test("the go-ahead rule has one home, the workflow, and each stage points there", () => {
  for (const name of ["intent", "plan", "build", "finish"]) {
    const text = skill(name);
    has(text, /\(workflow section 2, Stages start on the user's word\)/);
    assert.doesNotMatch(text, /a session card, a sub-agent prompt, a hand-over note/, name);
  }
  has(flat(show("workflow")), /a session card, a sub-agent prompt, a hand-over note/);
});

test("the gates keep their wording", () => {
  const finish = skill("finish");
  has(finish, /Give a fresh read-only sub-agent/);
  has(finish, /An inline self-review cannot pass it/);
  has(finish, /At most two verifier passes per finish, a third only on the user's word/);
  const contract = flat(show("verification"));
  has(contract, /confirm recorded red-phase evidence for its reproducing test/);
  has(contract, /is a `defect`, unless a `FORCED` deviation names the test and why/);
  has(contract, /`git log -p <red commit>\.\.<revision> -- <test file>`/);
  has(flat(skill("build")), /A test committed red first stays as committed for the rest of its step/);
  has(contract, /A manual observation the user has not reported is pending, not passed/);
  has(flat(show("workflow")), /a manual check the user has not reported yet is a pending gate/);
});

test("main prints config by default and rejects an unknown command", () => {
  const dir = scratch();
  try {
    const lines = [];
    assert.equal(main([], { root: dir, out: (l) => lines.push(l) }), 0);
    assert.match(lines[0], /kit\.json: missing/);
    assert.equal(main(["nope"], { root: dir, out: () => {} }), 2);
    const json = [];
    main(["config", "--json"], { root: dir, out: (l) => json.push(l) });
    assert.equal(JSON.parse(json[0]).paths.sdlc, "docs/sdlc");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
