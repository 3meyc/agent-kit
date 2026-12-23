// The `tools` workflow installs the kit tools on clean machines when a file `kit tools` runs
// changes. Its path filters are a hand-kept copy of `kit tools`' import graph, and a split that
// adds a module would leave it unwatched (#131). This test walks the static imports from
// plugins/core/src/tools.mjs and fails when a file in that graph is not watched, or when a watched
// pattern names no file in it.
//
// The graph starts at tools.mjs, not at bin/agent-kit.mjs: the entry's other commands (doctor,
// release, …) load with it but do not run, and ci.yml's tests load each of them on Linux and
// Windows. The entry itself is watched as a file.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { relativeImports } from "../plugins/core/src/kit-owned.mjs";
import { globMatcher } from "../shared/globs.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WORKFLOW = ".github/workflows/tools.yml";
const START = "plugins/core/src/tools.mjs";
// Watched files that are no import: the entry, the pins, the package npx installs, the workflow.
const NOT_IMPORTS = ["bin/agent-kit.mjs", "plugins/core/tools.json", "package.json", WORKFLOW];

/**
 * Repo-relative POSIX paths of the files `start` imports, itself included, transitively. Imports
 * are read by core's own reader (`relativeImports`), which keys on `from "./x"`, so a comment
 * inside a multi-line import list hides nothing; a computed `import(url)` names no file.
 */
function importGraph(start, root = ROOT) {
  const seen = new Set();
  const queue = [start];
  while (queue.length > 0) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(join(root, file), "utf8");
    for (const specifier of relativeImports(text)) queue.push(relative(root, resolve(root, dirname(file), specifier)).replace(/\\/g, "/"));
  }
  return [...seen].sort();
}

/** Each `paths:` list in the workflow, in order (pull_request, then push). */
function workflowPathLists(text) {
  const lists = [];
  let current = null;
  let indent = -1;
  for (const line of text.split(/\r?\n/)) {
    const lead = line.length - line.trimStart().length;
    if (/^\s*paths:\s*$/.test(line)) {
      current = [];
      lists.push(current);
      indent = lead;
      continue;
    }
    const item = /^\s*-\s+(.+?)\s*$/.exec(line);
    if (current && item && lead > indent) current.push(item[1].replace(/^["']|["']$/g, ""));
    else if (current && line.trim() !== "") current = null;
  }
  return lists;
}

/**
 * What the watch list and the graph disagree on: graph files no pattern watches, and patterns
 * that match no file in the graph or the named non-import files.
 */
function watchGaps(patterns, graph, extras = NOT_IMPORTS) {
  const matchers = patterns.map((pattern) => ({ pattern, re: globMatcher(pattern) }));
  const watched = [...graph, ...extras];
  return {
    unwatched: watched.filter((file) => !matchers.some(({ re }) => re.test(file))),
    stale: matchers.filter(({ re }) => !watched.some((file) => re.test(file))).map(({ pattern }) => pattern),
  };
}

test("the tools workflow watches every file kit tools imports, and nothing else of code (#131)", () => {
  const lists = workflowPathLists(readFileSync(join(ROOT, WORKFLOW), "utf8"));
  assert.equal(lists.length, 2, "tools.yml has a paths list for pull_request and one for push");
  assert.deepEqual(lists[1], lists[0], "the pull_request and push path lists differ");
  const graph = importGraph(START);
  // The walk reached the modules split out of tools.mjs, so it reads the import lines at all.
  assert.ok(graph.includes("plugins/core/src/tools-probe.mjs") && graph.includes("plugins/core/src/installs.mjs"), graph.join("\n"));
  const tracked = spawnSync("git", ["ls-files", "--", ...graph, ...NOT_IMPORTS], { cwd: ROOT, encoding: "utf8" }).stdout.split("\n").filter(Boolean);
  assert.deepEqual(tracked.sort(), [...graph, ...NOT_IMPORTS].sort(), "a file in the graph is not tracked");
  const { unwatched, stale } = watchGaps(lists[0], graph);
  assert.deepEqual(unwatched, [], `add these to both paths lists of ${WORKFLOW}: kit tools imports them`);
  assert.deepEqual(stale, [], `these paths in ${WORKFLOW} match nothing kit tools imports: drop or fix them`);
});

test("the gap check names a newly imported file and a stale pattern", () => {
  const graph = ["plugins/core/src/tools.mjs", "plugins/core/src/tools-new.mjs", "plugins/core/lib/extra.mjs"];
  const { unwatched, stale } = watchGaps(["plugins/core/src/tools*.mjs", "plugins/core/src/gone.mjs", ...NOT_IMPORTS], graph);
  assert.deepEqual(unwatched, ["plugins/core/lib/extra.mjs"]);
  assert.deepEqual(stale, ["plugins/core/src/gone.mjs"]);
  const parsed = workflowPathLists("on:\n  push:\n    paths:\n      - a.mjs\n      - 'b/*.mjs'\n  pull_request:\n    paths:\n      - a.mjs\njobs:\n");
  assert.deepEqual(parsed, [["a.mjs", "b/*.mjs"], ["a.mjs"]]);
  // A comment inside a multi-line import list does not hide the file it imports.
  assert.deepEqual(relativeImports(`import {\n  a, // note\n  b,\n} from "./tools-new.mjs";\n`), ["./tools-new.mjs"]);
});
