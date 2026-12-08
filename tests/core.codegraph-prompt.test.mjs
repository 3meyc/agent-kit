// How the codegraph-prompt hook shapes CodeGraph's answer (#58). The samples follow the text
// `codegraph prompt-hook` 1.6.2 prints, trimmed, with neutral paths and names.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { dropWorktreeNotice, namesExactly, parseAnswer, pointerLine, sameWorktree, shapeAnswer } from "../plugins/core/hooks/codegraph-answer.mjs";
import { run, userText } from "../plugins/core/hooks/codegraph-prompt.mjs";

const NOTICE =
  "⚠ CodeGraph results below come from a different git worktree (/work/my-app/.claude/worktrees/w), not where you're working (/work/my-app) — they may reflect another branch, and symbols changed only here are missing. Run \"codegraph init -i\" here for a worktree-local index.\n\n";

/** CodeGraph's explore tier: the full block with verbatim source. */
const explore = (prompt, { notice = false } = {}) =>
  [
    '<codegraph_context note="Structural context from CodeGraph for this prompt — treat returned source as already read; call codegraph_explore for more.">',
    `${notice ? NOTICE : ""}**Exploration: ${prompt}**`,
    "",
    "Found 4 symbols across 2 files.",
    "",
    "**Blast radius — what depends on these (update/verify before editing)**",
    "",
    "- `parseToken` (src/lib/auth.ts:12) — 2 callers in `src/lib/session.ts`; no tests found within 3 caller hops",
    "",
    "**Source Code**",
    "",
    "> The code below is the **verbatim, current on-disk source** of these files.",
    "",
    "**`src/lib/auth.ts`** — parseToken(function), TOKEN_TTL(constant), imports(imports), +1 more",
    "",
    "```typescript",
    "12\texport function parseToken(raw: string) {",
    '13\t  return raw.split(".");',
    "14\t}",
    "```",
    "",
    "**`src/lib/plan.ts`** — plan(function), style(variable)",
    "",
    "```typescript",
    "3\texport function plan() {}",
    "```",
    "</codegraph_context>",
    "",
  ].join("\n");

/** CodeGraph's related tier: prose words matched symbol-name segments. */
const RELATED = [
  '<codegraph_context note="CodeGraph found indexed symbols matching this prompt — query the graph before searching files.">',
  "This project's CodeGraph index contains symbols matching this request:",
  "  - loadStore (function — src/lib/store.ts:8)",
  "  - StoreState (interface — src/lib/store.ts:3)",
  "  - storeKey (constant — src/lib/keys.ts:1)",
  "  - resetStore (function — src/lib/store.ts:30)",
  'Call codegraph_explore ONCE with the relevant names in one query (e.g. "loadStore StoreState storeKey") to get their source, call paths, and blast radius — cheaper and more complete than Read/Grep.',
  "</codegraph_context>",
  "",
].join("\n");

const CHAT = "how are you with my style? the plan looks fine";

describe("codegraph-answer: parseAnswer", () => {
  it("reads the explore tier's symbols (blast radius first, no imports entry) and files", () => {
    assert.deepEqual(parseAnswer(explore(CHAT)), {
      tier: "explore",
      symbols: ["parseToken", "TOKEN_TTL", "plan", "style"],
      files: ["src/lib/auth.ts", "src/lib/plan.ts"],
    });
  });

  it("reads the related tier's symbols and files", () => {
    assert.deepEqual(parseAnswer(RELATED), {
      tier: "related",
      symbols: ["loadStore", "StoreState", "storeKey", "resetStore"],
      files: ["src/lib/store.ts", "src/lib/keys.ts"],
    });
  });

  it("calls any other text other", () => {
    assert.equal(parseAnswer("CodeGraph context").tier, "other");
  });
});

describe("codegraph-answer: namesExactly", () => {
  const matched = parseAnswer(explore(CHAT));
  const named = (prompt) => namesExactly(prompt, matched);

  it("counts a code-shaped symbol name standing as a whole word", () => {
    assert.equal(named("where is parseToken called?"), true);
    assert.equal(named("why does TOKEN_TTL expire early"), true);
    assert.equal(named("where is parseTokenSafe called?"), false);
    assert.equal(named("where is myparseToken called?"), false);
  });

  it("counts a plain-word symbol only when written as code", () => {
    assert.equal(named(CHAT), false);
    assert.equal(named("how is `plan` wired?"), true);
    assert.equal(named("what does plan() return"), true);
    assert.equal(named("planning the style guide"), false);
  });

  it("counts a matched file's base name as a path segment, either separator", () => {
    assert.equal(named("how does src/lib/auth.ts work"), true);
    assert.equal(named("how does auth.ts work?"), true);
    assert.equal(named("look at src\\lib\\auth.ts."), true);
    assert.equal(named("how does old-auth.ts work"), false);
    assert.equal(named("how does auth.tsx work"), false);
    assert.equal(named("how does the auth flow work"), false);
  });
});

describe("codegraph-answer: shapeAnswer", () => {
  it("turns a full block for a chat prompt into one pointer line", () => {
    const out = shapeAnswer(explore(CHAT), CHAT, { sameWorktree: true });
    assert.equal(out, pointerLine(["parseToken", "TOKEN_TTL", "plan"]));
    assert.equal(out.split("\n").filter(Boolean).length, 1);
    assert.match(out, /`parseToken`, `TOKEN_TTL`, `plan`;.*codegraph_explore/);
  });

  it("passes the full block when the prompt names a matched symbol or file", () => {
    for (const prompt of ["where is parseToken called?", "how does src/lib/auth.ts work"]) {
      assert.equal(shapeAnswer(explore(prompt), prompt, { sameWorktree: true }), explore(prompt));
    }
  });

  it("turns the related tier into a pointer line, and nothing matched into nothing", () => {
    assert.equal(shapeAnswer(RELATED, "where is loadStore", { sameWorktree: true }), pointerLine(["loadStore", "StoreState", "storeKey"]));
    const empty = explore(CHAT).replace(/^- `.*$|^\*\*`.*$/gm, "");
    assert.equal(shapeAnswer(empty, CHAT, { sameWorktree: true }), "");
    assert.equal(shapeAnswer("", CHAT, { sameWorktree: true }), "");
  });

  it("passes other short text on, but never an unknown block with source", () => {
    assert.equal(shapeAnswer("CodeGraph context", CHAT, { sameWorktree: true }), "CodeGraph context");
    assert.equal(shapeAnswer("text\n```js\ncode\n```\n", CHAT, { sameWorktree: true }), "");
  });

  it("drops the worktree notice only when the index is in the session's own worktree", () => {
    const prompt = "where is parseToken called?";
    assert.equal(shapeAnswer(explore(prompt, { notice: true }), prompt, { sameWorktree: true }), explore(prompt));
    assert.equal(shapeAnswer(explore(prompt, { notice: true }), prompt, { sameWorktree: false }), explore(prompt, { notice: true }));
    assert.equal(dropWorktreeNotice("no notice here"), "no notice here");
  });
});

describe("codegraph-answer: sameWorktree", () => {
  // A main checkout /work/my-app and a linked worktree inside it, /work/my-app/.claude/worktrees/w.
  const main = resolve("/work/my-app");
  const linked = join(main, ".claude", "worktrees", "w");
  const marks = new Set([join(main, ".git"), join(linked, ".git")]);
  const deps = { exists: (path) => marks.has(path), realpath: (path) => path };

  it("is true when the index root is the session's own checkout or worktree", () => {
    assert.equal(sameWorktree(join(main, "src", "lib"), main, deps), true);
    assert.equal(sameWorktree(join(linked, "src"), linked, deps), true);
  });

  it("is false when a linked worktree borrows the main checkout's index", () => {
    assert.equal(sameWorktree(join(linked, "src"), main, deps), false);
  });

  it("is true outside git, where CodeGraph never warns", () => {
    assert.equal(sameWorktree(resolve("/elsewhere"), resolve("/elsewhere"), deps), true);
  });

  const scratch = mkdtempSync(join(tmpdir(), "agent-kit-codegraph-"));
  after(() => rmSync(scratch, { recursive: true, force: true }));

  it("compares real paths, so a symlinked working folder is the same worktree", { skip: process.platform === "win32" && "symlinks need privileges on Windows" }, () => {
    const repo = join(scratch, "repo");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(join(repo, "src"));
    symlinkSync(repo, join(scratch, "link"));
    assert.equal(sameWorktree(join(scratch, "link", "src"), repo, { exists: existsSync }), true);
  });
});

describe("codegraph-prompt: run", () => {
  const main = resolve("/work/my-app");
  const linked = join(main, ".claude", "worktrees", "w");
  const marks = new Set([join(main, ".git"), join(main, ".codegraph"), join(linked, ".git"), join(linked, ".codegraph")]);
  const exists = (path) => marks.has(path);
  const realpath = (path) => path;

  it("runs CodeGraph in the session's working folder and shapes its answer", () => {
    const calls = [];
    const spawn = (payload, cwd) => (calls.push(cwd), { status: 0, stdout: explore(CHAT, { notice: true }), stderr: "" });
    const out = run({ prompt: CHAT, cwd: join(linked, "src") }, {}, { spawn, files: [], exists, realpath });
    assert.deepEqual(calls, [join(linked, "src")]);
    assert.equal(out, pointerLine(["parseToken", "TOKEN_TTL", "plan"]));
  });

  it("drops the worktree notice for a worktree with its own index", () => {
    const prompt = "where is parseToken called?";
    const spawn = () => ({ status: 0, stdout: explore(prompt, { notice: true }), stderr: "" });
    assert.equal(run({ prompt, cwd: linked }, {}, { spawn, files: [], exists, realpath }), explore(prompt));
  });

  const REMINDER =
    "<system-reminder>\nYou are operating in a git worktree.\nWorktree name: p2-role-shaped-ui-b43a61\n</system-reminder>\n";

  it("hands CodeGraph the user's own text, without the host's reminder blocks", () => {
    const payloads = [];
    const spawn = (payload) => (payloads.push(JSON.parse(payload)), { status: 0, stdout: "", stderr: "" });
    const prompt = "https://example.com/guide is this process worth it?";
    run({ prompt: `${REMINDER}${prompt}`, cwd: linked, session_id: "s1" }, {}, { spawn, files: [], exists, realpath });
    assert.deepEqual(payloads, [{ prompt, cwd: linked, session_id: "s1" }]);
  });

  it("shapes the answer against the user's text, so a reminder never names a symbol", () => {
    const spawn = () => ({ status: 0, stdout: explore(CHAT), stderr: "" });
    const out = run({ prompt: `<system-reminder>see plan.ts and parseToken</system-reminder>${CHAT}`, cwd: linked }, {}, { spawn, files: [], exists, realpath });
    assert.equal(out, pointerLine(["parseToken", "TOKEN_TTL", "plan"]));
  });

  it("returns nothing, without running CodeGraph, when only host blocks remain", () => {
    const spawn = () => assert.fail("CodeGraph must not run");
    assert.equal(run({ prompt: `${REMINDER}  <ide_selection a="1">x</ide_selection>\n`, cwd: linked }, {}, { spawn, files: [], exists, realpath }), "");
  });
});

describe("codegraph-prompt: userText", () => {
  it("cuts every closed host block, with attributes, anywhere in the prompt", () => {
    assert.equal(userText("<system-reminder>a</system-reminder>fix <ide_opened_file path=\"x\">y</ide_opened_file>the parser"), "fix the parser");
  });

  it("keeps an unclosed tag and any tag the host does not add", () => {
    assert.equal(userText("<system-reminder> is a tag"), "<system-reminder> is a tag");
    assert.equal(userText("render <Button>ok</Button>"), "render <Button>ok</Button>");
  });

  it("cuts blocks one by one, never across two of them", () => {
    assert.equal(userText("<system-reminder>a</system-reminder>keep<system-reminder>b</system-reminder>"), "keep");
  });
});
