import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "./session/vitest-compat.mjs";
import {
  adoptInstallPlan,
  landInstallHint,
  installDrift,
  npmInstallDrift,
  staleInstallLine,
  adoptPlan,
  adoptVerdict,
  closeCommand,
  commandArgv,
  guessBase,
  integrationHolders,
  issueLines,
  issueRefs,
  matchBranch,
  mergedCleanWorktrees,
  mergeIntoVerdict,
  mergeMessage,
  missingFromBase,
  parseMergeTree,
  parseStatusZ,
  regeneratePlan,
  splitCommandArgs,
  staleVerdict,
  uncommittedNote,
  verdictFor,
} from "../plugins/session/scripts/worktree-flow.mjs";

const SCRIPTS = fileURLToPath(new URL("../plugins/session/scripts/", import.meta.url));

const SCRIPT = join(SCRIPTS, "worktree-flow.mjs");

describe("matchBranch", () => {
  const branches = [
    "main",
    "feat/MYAPP-role-sync-APP-427",
    "claude/app-427-workflow-4cee79",
    "fix/MYAPP-APP-4270",
    "claude/app-472-x",
  ];

  it("prefers an exact name", () => {
    expect(matchBranch("main", branches)).toEqual({ branch: "main" });
  });

  it("matches a ticket as a whole segment and prefers integration branches over session ones", () => {
    expect(matchBranch("APP-427", branches)).toEqual({ branch: "feat/MYAPP-role-sync-APP-427" });
    expect(matchBranch("app-427", branches)).toEqual({ branch: "feat/MYAPP-role-sync-APP-427" });
  });

  it("falls back to a session branch when no integration branch carries the ticket", () => {
    expect(matchBranch("APP-472", branches)).toEqual({ branch: "claude/app-472-x" });
  });

  it("returns every candidate when the ticket is ambiguous, and none for a non-ticket miss", () => {
    expect(matchBranch("APP-1", ["feat/a-APP-1", "fix/b-APP-1"])).toEqual({
      candidates: ["feat/a-APP-1", "fix/b-APP-1"],
    });
    expect(matchBranch("nope", branches)).toEqual({ candidates: [] });
  });
});

describe("guessBase", () => {
  it("picks the candidate holding most of the branch", () => {
    expect(
      guessBase([
        { name: "main", ahead: 12, behind: 0 },
        { name: "feat/APP-427", ahead: 2, behind: 5 },
      ]),
    ).toBe("feat/APP-427");
  });

  it("picks main for a fresh worktree cut from main, which is zero ahead of both", () => {
    expect(
      guessBase([
        { name: "feat/APP-427", ahead: 0, behind: 330 },
        { name: "main", ahead: 0, behind: 0 },
      ]),
    ).toBe("main");
  });

  it("lets kit.json baseBranch win among the branches holding the most, and only there", () => {
    const tied = [
      { name: "main", ahead: 0, behind: 0 },
      { name: "develop", ahead: 0, behind: 0 },
    ];
    expect(guessBase(tied, "develop")).toBe("develop");
    expect(guessBase(tied, "main")).toBe("main");
    expect(guessBase([{ name: "develop", ahead: 3, behind: 0 }, { name: "main", ahead: 1, behind: 0 }], "develop")).toBe(
      "main",
    );
  });

  it("picks baseBranch for a worktree cut from main before the project moved to dev", () => {
    const moved = [
      { name: "main", ahead: 4, behind: 0 },
      { name: "dev", ahead: 4, behind: 76 },
      { name: "backup/main-before-rewrite", ahead: 4, behind: 0 },
    ];
    expect(guessBase(moved, "dev")).toBe("dev");
    expect(guessBase(moved)).toBe("main");
  });

  it("never picks a backup branch", () => {
    const candidates = [
      { name: "backup/dev", ahead: 0, behind: 0 },
      { name: "backups/main", ahead: 0, behind: 0 },
      { name: "main", ahead: 2, behind: 0 },
    ];
    expect(guessBase(candidates, "dev")).toBe("main");
    expect(guessBase([{ name: "backup/dev", ahead: 0, behind: 0 }])).toBeNull();
  });

  it("prefers dev over main on a tie when kit.json names neither", () => {
    const tied = [
      { name: "main", ahead: 0, behind: 0 },
      { name: "dev", ahead: 0, behind: 0 },
      { name: "feat/APP-427", ahead: 0, behind: 0 },
    ];
    expect(guessBase(tied)).toBe("dev");
    expect(guessBase(tied, "dev")).toBe("dev");
    expect(guessBase(tied, "main")).toBe("main");
    expect(guessBase([{ name: "main", ahead: 0, behind: 0 }, { name: "develop", ahead: 0, behind: 0 }])).toBe("develop");
  });

  it("returns null with no candidates", () => {
    expect(guessBase([])).toBeNull();
  });
});

describe("issueRefs", () => {
  it("reads GitHub's closing keywords in any tense, a colon after them, and three reference forms", () => {
    const message = [
      "fix(app): one",
      "",
      "Closes #53",
      "fixed: my-org/other#7, resolves https://github.com/my-org/my-app/issues/9",
      "Refs #12; see (#13)",
    ].join("\n");
    expect(issueRefs(message, "my-org/my-app")).toEqual([
      { ref: "my-org/my-app#53", repo: "my-org/my-app", number: 53, closes: true },
      { ref: "my-org/other#7", repo: "my-org/other", number: 7, closes: true },
      { ref: "my-org/my-app#9", repo: "my-org/my-app", number: 9, closes: true },
      { ref: "my-org/my-app#12", repo: "my-org/my-app", number: 12, closes: false },
      { ref: "my-org/my-app#13", repo: "my-org/my-app", number: 13, closes: false },
    ]);
  });

  it("skips merge-PR lines, trailers and #n glued to a word, and keeps closes once seen", () => {
    const message = "Merge pull request #4 from x/y\nsee #5, then fixes #5\nabc#6 and C#7\nCo-Authored-By: A <a@example.com> #8";
    expect(issueRefs(message, "o/r")).toEqual([{ ref: "o/r#5", repo: "o/r", number: 5, closes: true }]);
  });

  it("leaves a bare #n without a repo when origin names none", () => {
    expect(issueRefs("Closes #3")).toEqual([{ ref: "#3", repo: null, number: 3, closes: true }]);
  });

  it("reads GitLab's issue URLs, nested groups and its extra keywords, and never a merge request", () => {
    const message = [
      "feat: two",
      "",
      "Implements #4",
      "closing my-group/sub/app#5, see https://git.example.com/my-group/sub/app/-/issues/6",
      "See merge request my-group/sub/app!12",
    ].join("\n");
    expect(issueRefs(message, "my-group/sub/app", "gitlab")).toEqual([
      { ref: "my-group/sub/app#4", repo: "my-group/sub/app", number: 4, closes: true },
      { ref: "my-group/sub/app#5", repo: "my-group/sub/app", number: 5, closes: true },
      { ref: "my-group/sub/app#6", repo: "my-group/sub/app", number: 6, closes: false },
    ]);
    // GitHub reads neither implement nor the -ing forms as closing.
    expect(issueRefs("Implements #4\nclosing #5", "o/r").map((r) => r.closes)).toEqual([false, false]);
  });
});

describe("issueLines", () => {
  const row = { ref: "o/r#1", closes: true, subjects: ["fix: a"], state: "open", title: "A bug" };
  it("says an issue closed on a non-default base stays open after the push", () => {
    expect(issueLines([row], { base: "dev", defaultBranch: "main" })).toEqual([
      '✓ o/r#1 open "A bug" — closes: "fix: a" — stays open after the push (default branch: main); close by hand',
    ]);
  });

  it("lets the push close it on the default branch, and names mentions and closed ones", () => {
    expect(issueLines([row], { base: "main", defaultBranch: "main" })[0]).toMatch(/the push closes it; confirm after$/);
    expect(issueLines([{ ...row, closes: false }], { base: "dev", defaultBranch: "main" })[0]).toMatch(
      /^· o\/r#1 open .* — mentions: .* — close by hand only if this work finishes it$/,
    );
    expect(issueLines([{ ...row, state: "closed" }], { base: "dev", defaultBranch: "main" })[0]).toMatch(/already closed$/);
  });

  it("drops pull requests and says when the state is unknown", () => {
    expect(issueLines([{ ...row, pull: true }], { base: "dev", defaultBranch: "main" })).toEqual([]);
    expect(issueLines([{ ...row, state: null, title: null, error: "gh not found" }], { base: "dev", defaultBranch: null })[0]).toBe(
      '✓ o/r#1 state unknown (gh not found) — closes: "fix: a" — stays open after the push (default branch: unknown); close by hand',
    );
  });
});

describe("closeCommand", () => {
  it("names the base and the subjects, without characters a shell reads inside double quotes", () => {
    expect(closeCommand({ number: 5, repo: "o/r", subjects: ['fix: say "$HOME" `x`', "docs: b"] }, "origin/dev")).toBe(
      'gh issue close 5 --repo o/r --comment "Fixed on dev by: fix: say HOME x; docs: b"',
    );
  });

  it("names only the commits that close the issue, not one that merely mentions it", () => {
    const row = { number: 5, repo: "o/r", subjects: ["fix: a", "docs: changelog for #5"], closers: ["fix: a"] };
    expect(closeCommand(row, "dev")).toBe('gh issue close 5 --repo o/r --comment "Fixed on dev by: fix: a"');
  });

  it("notes then closes on GitLab, naming the project by its full URL", () => {
    const forge = { kind: "gitlab", host: "git.example.com", repo: "g/app", cli: "glab" };
    expect(closeCommand({ number: 5, repo: "g/app", subjects: ["fix: a"] }, "dev", forge)).toBe(
      'glab issue note 5 -R https://git.example.com/g/app --message "Fixed on dev by: fix: a"; glab issue close 5 -R https://git.example.com/g/app',
    );
  });
});

describe("verdictFor", () => {
  const merged = {
    main: false,
    self: false,
    branch: "claude/x",
    base: "feat/APP-427",
    dirty: 0,
    dirtyLedger: 0,
    ahead: 0,
    unpushed: null,
    baseUnpushed: 0,
  };

  it("never offers the main checkout, this session or a dirty worktree for removal", () => {
    expect(verdictFor({ ...merged, main: true }).removable).toBe(false);
    expect(verdictFor({ ...merged, self: true }).removable).toBe(false);
    expect(verdictFor({ ...merged, dirty: 2 })).toEqual({ removable: false, verdict: "2 uncommitted file(s) — keep" });
  });

  it("keeps a worktree with commits its base lacks", () => {
    expect(verdictFor({ ...merged, ahead: 3, unpushed: 1 })).toEqual({
      removable: false,
      verdict: "3 commit(s) not in feat/APP-427 (1 unpushed) — land or keep",
    });
  });

  it("offers a merged worktree, naming an unpushed base and an uncommitted ledger record", () => {
    expect(verdictFor(merged)).toEqual({ removable: true, verdict: "merged into feat/APP-427" });
    expect(verdictFor({ ...merged, baseUnpushed: 4, dirtyLedger: 1 }).verdict).toBe(
      "merged into feat/APP-427 (push feat/APP-427: 4 ahead); 1 ledger record(s) uncommitted, lost on removal",
    );
  });

  it("offers a worktree whose work landed on another integration branch than its recorded base", () => {
    expect(verdictFor({ ...merged, base: "main", ahead: 249, landedIn: "feat/APP-427" })).toEqual({
      removable: true,
      verdict: "merged into feat/APP-427, not its base main",
    });
    expect(verdictFor({ ...merged, base: null, ahead: null, landedIn: "feat/APP-427" }).removable).toBe(true);
    expect(verdictFor({ ...merged, dirty: 1, landedIn: "feat/APP-427" }).removable).toBe(false);
  });

  it("leaves a detached, merged worktree to the app's reuse pool", () => {
    expect(verdictFor({ ...merged, branch: null, base: "feat/APP-427", ahead: 0 })).toEqual({
      removable: false,
      verdict: "idle in the app's reuse pool (detached, merged) — the app reuses or reaps it",
    });
    expect(verdictFor({ ...merged, branch: null, base: null, ahead: null, landedIn: "feat/APP-427" }).removable).toBe(
      false,
    );
  });
});

describe("integrationHolders", () => {
  it("keeps only integration branches, never the worktree's own or another session's branch", () => {
    expect(integrationHolders(["claude/x", "claude/y", "feat/MYAPP-APP-427", "main", ""], "claude/x")).toEqual([
      "feat/MYAPP-APP-427",
      "main",
    ]);
  });
});

describe("parseMergeTree", () => {
  it("reads the conflicted paths between the tree line and the messages", () => {
    expect(
      parseMergeTree("abc123\nCHANGELOG.md\nsrc/a.ts\nCHANGELOG.md\n\nAuto-merging CHANGELOG.md\nCONFLICT (content)"),
    ).toEqual(["CHANGELOG.md", "src/a.ts"]);
  });
});

describe("uncommittedNote", () => {
  it("names what blocks a landing, five at most, and the way out for an index that is not the hook's (N1)", () => {
    const index = ".claude/ledger/INDEX.md";
    expect(uncommittedNote({ dirtyPaths: ["a.ts"], ledgerEntries: [], index })).toBe("a.ts");
    expect(uncommittedNote({ dirtyPaths: ["1", "2", "3", "4", "5", "6"], ledgerEntries: [], index })).toBe("1, 2, 3, 4, 5 and 1 more");
    expect(uncommittedNote({ dirtyPaths: [index], ledgerEntries: [], index })).toContain("`session-ledger --index` writes it again");
  });
});

describe("parseStatusZ", () => {
  it("keeps the leading space of a worktree-only change and skips a rename's source", () => {
    expect(parseStatusZ(" M a.txt\0R  new.txt\0old.txt\0?? .codegraph/.gitignore\0")).toEqual([
      { code: " M", path: "a.txt" },
      { code: "R ", path: "new.txt" },
      { code: "??", path: ".codegraph/.gitignore" },
    ]);
  });
});

describe("adoptPlan", () => {
  it("drops an untracked copy identical to the target's and carries what the target lacks", () => {
    expect(
      adoptPlan([
        { code: "??", path: ".codegraph/.gitignore", target: "same" },
        { code: "??", path: ".codegraph/codegraph.db", target: "absent" },
        { code: "??", path: ".claude/ledger/INDEX.md", target: "absent" },
      ]),
    ).toEqual({ drop: [".codegraph/.gitignore"], blockers: [] });
  });

  it("blocks a tracked edit and an untracked file the target holds differently, never a ledger record", () => {
    expect(
      adoptPlan([
        { code: " M", path: "src/a.ts", target: null },
        { code: "??", path: "notes.md", target: "differs" },
        { code: " M", path: ".claude/ledger/2026-11-04-abc.md", target: null },
      ]),
    ).toEqual({ drop: [], blockers: ["src/a.ts", "notes.md"] });
  });
});

describe("adoptVerdict", () => {
  const base = { branch: "claude/x", target: "dev", holders: ["feat/big"], reset: false, ref: "dev" };

  it("adopts a worktree with nothing the target lacks", () => {
    expect(adoptVerdict({ ...base, ahead: 0, own: 0 })).toEqual({ ok: true });
  });

  it("refuses inherited commits without the flag, names their branch and never suggests a merge (#71)", () => {
    const verdict = adoptVerdict({ ...base, ahead: 29, own: 0 });
    expect(verdict.ok).toBe(false);
    expect(verdict.message).toContain("was cut from feat/big");
    expect(verdict.message).toContain("worktree-flow adopt dev --reset-inherited");
    expect(verdict.message).toContain("do not merge dev in");
  });

  it("moves off inherited commits with the flag, and says where they stay", () => {
    expect(adoptVerdict({ ...base, ahead: 29, own: 0, reset: true })).toEqual({ ok: true, note: "left 29 inherited commit(s) to feat/big" });
  });

  it("keeps the session's own commits: merge the target in, or cherry-pick when some are inherited", () => {
    expect(adoptVerdict({ ...base, ahead: 2, own: 2, reset: true }).message).toBe("claude/x has 2 commit(s) not in dev; merge dev in instead of adopting");
    const mixed = adoptVerdict({ ...base, ahead: 3, own: 1, reset: true });
    expect(mixed.ok).toBe(false);
    expect(mixed.message).toContain("cherry-pick its own onto dev");
  });
});

describe("splitCommandArgs", () => {
  it("splits a command's arguments from the flags it takes", () => {
    const split = splitCommandArgs("remove", ["../w1", "--drop-ledger"]);
    expect(split.args).toEqual(["../w1"]);
    expect([...split.flags]).toEqual(["--drop-ledger"]);
    expect(split.error).toBe("");
  });

  it("refuses a flag the command does not take, so a typo never runs the real thing", () => {
    expect(splitCommandArgs("land", ["--dryrun"]).error).toBe(
      'land does not take "--dryrun" (it takes --dry-run, --report); --help prints the usage',
    );
    expect(splitCommandArgs("adopt", ["dev", "--json"]).error).toBe(
      'adopt does not take "--json" (it takes --reset-inherited); --help prints the usage',
    );
    expect(splitCommandArgs("resolve", ["dev", "--reset-inherited"]).error).toContain('"--reset-inherited"');
    expect(splitCommandArgs("resolve", ["-x"]).error).toContain('"-x"');
  });

  it("reads a value flag's value, and refuses one without a value", () => {
    const split = splitCommandArgs("stale-remote", ["--base", "dev", "claude/a", "--landing"]);
    expect(split.args).toEqual(["claude/a"]);
    expect(split.values).toEqual({ "--base": "dev" });
    expect([...split.flags]).toEqual(["--landing"]);
    expect(split.error).toBe("");
    expect(splitCommandArgs("stale-remote", ["--base"]).error).toBe("stale-remote --base needs a value");
    expect(splitCommandArgs("stale-remote", ["--base", "--json"]).error).toBe("stale-remote --base needs a value");
    expect(splitCommandArgs("stale-remote", ["--force"]).error).toContain("it takes --json, --landing, --base");
  });
});

describe("staleVerdict", () => {
  const merged = {
    branch: "claude/x",
    base: "dev",
    baseRef: "origin/dev",
    onRemote: true,
    inRef: "origin/dev",
    ahead: 0,
  };
  const squashed = { ...merged, inRef: null, ahead: 2, pr: { number: 7, baseRefName: "dev", headMatches: true } };

  it("marks a branch the base holds, or one whose PR into the base was merged at origin's tip", () => {
    expect(staleVerdict(merged)).toEqual({ stale: true, reason: "in origin/dev" });
    expect(staleVerdict(squashed)).toEqual({ stale: true, reason: "PR #7 merged into dev (squash or rebase)" });
  });

  it("calls the change an MR on GitLab", () => {
    expect(staleVerdict({ ...squashed, kind: "gitlab" }).reason).toBe("MR !7 merged into dev (squash or rebase)");
    expect(staleVerdict({ ...merged, inRef: null, ahead: 1, kind: "gitlab" }).reason).toBe(
      "1 commit(s) not in origin/dev; no merged MR",
    );
  });

  it("keeps a protected, absent or checked-out branch even when the base holds it", () => {
    expect(staleVerdict({ ...merged, protectedBy: "the base" })).toEqual({ stale: false, reason: "protected: the base" });
    expect(staleVerdict({ ...merged, onRemote: false }).reason).toBe("not on origin");
    expect(staleVerdict({ ...merged, checkedOutAt: "/w/busy" })).toEqual({
      stale: false,
      reason: "checked out in /w/busy",
    });
  });

  it("keeps a branch with commits the base lacks, naming why a PR does not count", () => {
    expect(staleVerdict({ ...merged, inRef: null, ahead: 3 })).toEqual({
      stale: false,
      reason: "3 commit(s) not in origin/dev; no merged PR",
    });
    expect(staleVerdict({ ...squashed, pr: { ...squashed.pr, headMatches: false } }).reason).toBe(
      "2 commit(s) not in origin/dev; PR #7 merged, but origin has commits pushed after it",
    );
    expect(staleVerdict({ ...squashed, pr: { ...squashed.pr, baseRefName: "feat/APP-1" } }).reason).toBe(
      "2 commit(s) not in origin/dev; PR #7 merged into feat/APP-1, not dev",
    );
    expect(staleVerdict({ ...merged, inRef: null, ahead: 1, ghError: "gh not found" })).toEqual({
      stale: false,
      reason: "1 commit(s) not in origin/dev; gh not found",
    });
  });
});

describe("worktree-flow stale-remote with a bare origin", () => {
  let root;
  let lead;
  let gh;
  const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });
  const stale = (env, ...args) =>
    spawnSync(process.execPath, [SCRIPT, "stale-remote", ...args], {
      cwd: lead,
      encoding: "utf8",
      env: { ...process.env, WORKTREE_FLOW_GH: gh, ...env },
    });
  const json = (...args) => {
    const run = stale({}, ...args, "--json");
    expect(run.stderr).toBe("");
    const report = JSON.parse(run.stdout);
    const pick = (rows) => Object.fromEntries(rows.map((row) => [row.branch, row.reason]));
    return { stale: pick(report.stale), kept: pick(report.kept), fetched: report.fetched };
  };
  const remoteHeads = () =>
    git(root, "ls-remote", "--heads", join(root, "origin.git"))
      .stdout.split("\n")
      .filter(Boolean)
      .map((line) => line.split("refs/heads/")[1])
      .sort();

  beforeAll(() => {
    // The long, real form git prints (`realpathSync` keeps a Windows 8.3 short name), for `checked out in`.
    root = realpathSync.native(mkdtempSync(join(tmpdir(), "worktree-flow-remote-")));
    const main = join(root, "main");
    spawnSync("git", ["init", "-q", "--bare", "-b", "main", join(root, "origin.git")]);
    spawnSync("git", ["init", "-q", "-b", "main", main]);
    git(main, "config", "user.email", "t@example.com");
    git(main, "config", "user.name", "t");
    git(main, "config", "commit.gpgsign", "false");
    git(main, "remote", "add", "origin", join(root, "origin.git"));
    const commit = (file, text, message = `edit ${file}`) => {
      writeFileSync(join(main, file), text);
      git(main, "add", file);
      git(main, "commit", "-q", "-m", message);
    };
    const branchWith = (name, file) => {
      git(main, "checkout", "-q", "-b", name, "dev");
      commit(file, `${name}\n`);
      git(main, "push", "-q", "-u", "origin", name);
      git(main, "checkout", "-q", "dev");
    };
    commit("a.txt", "one\n");
    git(main, "push", "-q", "origin", "main");
    git(main, "checkout", "-q", "-b", "dev");
    git(main, "push", "-q", "-u", "origin", "dev");

    branchWith("claude/merged", "m.txt");
    git(main, "merge", "-q", "--no-ff", "--no-edit", "claude/merged");
    branchWith("claude/busy", "b.txt");
    git(main, "merge", "-q", "--no-ff", "--no-edit", "claude/busy");
    branchWith("claude/squash", "s.txt");
    commit("s.txt", "claude/squash\n", "squash claude/squash (#7)"); // same change, another commit
    branchWith("claude/late", "l.txt");
    branchWith("claude/open", "o.txt");
    branchWith("claude/landing", "n.txt");
    git(main, "push", "-q", "origin", "dev");
    git(main, "worktree", "add", "-q", join(root, "busy"), "claude/busy");
    lead = join(root, "lead");
    git(main, "worktree", "add", "-q", "-b", "claude/lead", lead, "dev");
    git(lead, "merge", "-q", "--ff-only", "claude/landing");

    const squashTip = git(main, "rev-parse", "claude/squash").stdout.trim();
    // A node script, not a shebang one: Windows cannot spawn the latter.
    gh = join(root, "gh.mjs");
    const answers = {
      "--head claude/squash --state": [{ number: 7, baseRefName: "dev", headRefOid: squashTip }],
      "--head claude/late --state": [{ number: 8, baseRefName: "dev", headRefOid: "0000000" }],
    };
    writeFileSync(
      gh,
      [
        'import { appendFileSync } from "node:fs";',
        'const args = process.argv.slice(2).join(" ");',
        `appendFileSync(${JSON.stringify(join(root, "gh-calls"))}, args + "\\n");`,
        `const answers = ${JSON.stringify(answers)};`,
        "const key = Object.keys(answers).find((part) => args.includes(part));",
        "console.log(JSON.stringify(key ? answers[key] : []));",
        "",
      ].join("\n"),
    );
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("sorts every claude/* branch on origin into stale and kept, with the reason", () => {
    const report = json("--base", "dev");
    expect(report.fetched).toBe(true);
    expect(report.stale).toEqual({
      "claude/merged": "in origin/dev",
      "claude/squash": "PR #7 merged into dev (squash or rebase)",
    });
    expect(report.kept["claude/busy"]).toBe(`checked out in ${join(root, "busy")}`);
    expect(report.kept["claude/late"]).toBe(
      "1 commit(s) not in origin/dev; PR #8 merged, but origin has commits pushed after it",
    );
    expect(report.kept["claude/open"]).toBe("1 commit(s) not in origin/dev; no merged PR");
    expect(report.kept["claude/landing"]).toBe("1 commit(s) not in origin/dev; no merged PR");
  });

  it("counts what HEAD holds under --landing, and keeps protected and absent branches", () => {
    const report = json("--base", "dev", "--landing", "claude/landing", "claude/merged", "dev", "main", "develop", "claude/gone");
    expect(report.stale).toEqual({
      "claude/landing": "in HEAD, which lands on dev",
      "claude/merged": "in origin/dev",
    });
    expect(report.kept).toEqual({
      dev: "protected: the base",
      main: "protected: origin's default branch",
      develop: "protected: develop is an integration or release branch",
      "claude/gone": "not on origin",
    });
  });

  it("takes this worktree's base when --base is left out, and prints the delete command without running it", () => {
    git(lead, "config", "branch.claude/lead.kitBase", "dev");
    const before = remoteHeads();
    const run = stale({}, "claude/merged", "claude/open");
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("origin/dev: 1 stale, 1 kept");
    expect(run.stdout).toContain("✓ claude/merged — in origin/dev");
    expect(run.stdout).toContain("· claude/open — 1 commit(s) not in origin/dev; no merged PR");
    expect(run.stdout).toContain("to delete, on the user's word: git push origin --delete claude/merged");
    expect(remoteHeads()).toEqual(before);
    expect(before).toContain("claude/merged");
  });

  it("keeps a squash-merged branch when gh is missing, and names that", () => {
    const run = stale({ WORKTREE_FLOW_GH: join(root, "no-such-gh") }, "--base", "dev", "--json", "claude/squash");
    const { stale: none, kept } = JSON.parse(run.stdout);
    expect(none).toEqual([]);
    expect(kept.map(({ branch, reason }) => ({ branch, reason }))).toEqual([
      { branch: "claude/squash", reason: "1 commit(s) not in origin/dev; gh not found, so a squash merge was not checked" },
    ]);
  });

  it("asks gh only about branches the base does not already hold", () => {
    const calls = readFileSync(join(root, "gh-calls"), "utf8");
    expect(calls).toContain("pr list --head claude/squash --state merged");
    expect(calls).not.toContain("--head claude/merged ");
    expect(calls).not.toContain("--head claude/busy ");
  });
});

describe("worktree-flow issues on a self-hosted GitLab", () => {
  let root;
  let repo;
  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "worktree-flow-gitlab-")));
    repo = join(root, "repo");
    mkdirSync(repo);
    git("init", "-q", "-b", "main");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    git("config", "commit.gpgsign", "false");
    git("remote", "add", "origin", "https://git.example.com/my-group/app.git");
    writeFileSync(join(repo, "kit.json"), JSON.stringify({ project: "app", forge: "gitlab" }));
    git("add", "kit.json");
    git("commit", "-q", "-m", "chore: start");
    git("checkout", "-q", "-b", "dev");
    writeFileSync(join(repo, "a.txt"), "a\n");
    git("add", "a.txt");
    git("commit", "-q", "-m", "fix: a", "-m", "Closes #5, mentions #6");
    // A node script, not a shebang one: Windows cannot spawn the latter.
    writeFileSync(
      join(root, "glab.mjs"),
      [
        'import { appendFileSync } from "node:fs";',
        'const args = process.argv.slice(2).join(" ");',
        `appendFileSync(${JSON.stringify(join(root, "glab-calls"))}, args + "\\n");`,
        'const open = args.includes("issue view 5 ");',
        'console.log(JSON.stringify(open ? { state: "opened", title: "Bug" } : { state: "closed", title: "Old" }));',
        "",
      ].join("\n"),
    );
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("asks glab with the project's full URL and prints the note-and-close line", () => {
    const run = spawnSync(process.execPath, [SCRIPT, "issues", "--base", "main"], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, WORKTREE_FLOW_GH: join(root, "no-such-gh"), WORKTREE_FLOW_GLAB: join(root, "glab.mjs") },
    });
    expect(run.stderr).toBe("");
    expect(run.stdout).toContain("main..HEAD names 2 issue(s) (my-group/app)");
    expect(run.stdout).toContain('✓ my-group/app#5 open "Bug" — closes: "fix: a"');
    expect(run.stdout).toContain('· my-group/app#6 closed "Old"');
    const where = "-R https://git.example.com/my-group/app";
    expect(run.stdout).toContain(
      `after the push, on the user's word: glab issue note 5 ${where} --message "Fixed on main by: fix: a"; glab issue close 5 ${where}`,
    );
    expect(readFileSync(join(root, "glab-calls"), "utf8")).toContain(`issue view 5 --output json ${where}`);
  });
});

describe("worktree-flow --help", () => {
  let dir;
  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "worktree-flow-help-")));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  // Outside any repository: a git call would fail, so exit 0 shows help came first.
  it("prints the usage and exits 0 for --help or -h, alone or after a command", () => {
    for (const args of [["--help"], ["-h"], ["land", "--help"], ["adopt", "-h"]]) {
      const result = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: "utf8" });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("worktree-flow land [--dry-run]");
      expect(result.stderr).toBe("");
    }
  });
});

describe("worktree-flow in a real repository", () => {
  let root;
  const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });
  const flow = (cwd, ...args) =>
    spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8" });
  const commit = (cwd, file, text) => {
    writeFileSync(join(cwd, file), text);
    git(cwd, "add", file);
    git(cwd, "-c", "commit.gpgsign=false", "commit", "-q", "-m", `edit ${file}`);
  };

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "worktree-flow-")));
    const main = join(root, "main");
    spawnSync("git", ["init", "-q", "-b", "main", main]);
    git(main, "config", "user.email", "t@example.com");
    git(main, "config", "user.name", "t");
    commit(main, "a.txt", "one\n");
    git(main, "branch", "feat/MYAPP-APP-9");
    git(main, "checkout", "-q", "feat/MYAPP-APP-9");
    commit(main, "b.txt", "integration\n");
    git(main, "checkout", "-q", "main");
    git(main, "worktree", "add", "-q", "-b", "claude/w1", join(root, "w1"), "main");
    git(main, "worktree", "add", "-q", "-b", "claude/w2", join(root, "w2"), "feat/MYAPP-APP-9");
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("adopts a fresh worktree onto the ticket's branch and records it as the base", () => {
    const w1 = join(root, "w1");
    expect(flow(w1, "adopt", "APP-9").status).toBe(0);
    expect(git(w1, "rev-parse", "HEAD").stdout).toBe(git(w1, "rev-parse", "feat/MYAPP-APP-9").stdout);
    expect(flow(w1, "base").stdout.trim()).toBe("feat/MYAPP-APP-9 (recorded)");
  });

  it("adopts again as a no-op, so a brief can always open with adopt", () => {
    const w1 = join(root, "w1");
    const before = git(w1, "rev-parse", "HEAD").stdout;
    expect(flow(w1, "adopt", "APP-9").status).toBe(0);
    expect(git(w1, "rev-parse", "HEAD").stdout).toBe(before);
  });

  it("predicts a conflict between two worktrees that edit the same line", () => {
    const w1 = join(root, "w1");
    const w2 = join(root, "w2");
    commit(w1, "b.txt", "from w1\n");
    commit(w2, "b.txt", "from w2\n");
    const report = flow(w1, "conflicts");
    expect(report.stdout).toContain("✗ claude/w1 × claude/w2 (worktree): b.txt");
    expect(report.stdout).toContain("✓ claude/w1 × feat/MYAPP-APP-9 (base)");
  });

  it("refuses to adopt once the worktree has commits of its own, even beside inherited ones", () => {
    // w1 holds the ticket branch's commit (inherited) and one of its own.
    const result = flow(join(root, "w1"), "adopt", "main", "--reset-inherited");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/1 commit\(s\) of its own and 1 not in main that it inherited from [^;]*feat\/MYAPP-APP-9/);
  });

  it("moves a worktree cut from another branch onto the base only with --reset-inherited (#71)", () => {
    const main = join(root, "main");
    const w3 = join(root, "w3");
    git(main, "worktree", "add", "-q", "-b", "claude/w3", w3, "feat/MYAPP-APP-9");
    const refused = flow(w3, "adopt", "main");
    expect(refused.status).toBe(1);
    // Every branch that holds the inherited commit is named; here other sessions' branches do too.
    expect(refused.stderr).toMatch(/claude\/w3 was cut from [^:]*feat\/MYAPP-APP-9[^:]*:/);
    expect(refused.stderr).not.toMatch(/cut from [^:]*claude\/w3/);
    expect(refused.stderr).not.toContain("merge main in instead");
    const moved = flow(w3, "adopt", "main", "--reset-inherited");
    expect(moved.status).toBe(0);
    expect(moved.stdout).toMatch(/left 1 inherited commit\(s\) to [^\n]*feat\/MYAPP-APP-9/);
    expect(git(w3, "rev-parse", "HEAD").stdout).toBe(git(main, "rev-parse", "main").stdout);
    expect(git(main, "rev-list", "--count", "main..feat/MYAPP-APP-9").stdout.trim()).toBe("1");
  });

  it("refuses a mistyped land flag instead of landing, while w1 has a commit to land", () => {
    const w1 = join(root, "w1");
    const before = git(join(root, "main"), "rev-parse", "feat/MYAPP-APP-9").stdout;
    const result = flow(w1, "land", "--dryrun");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('land does not take "--dryrun"');
    expect(git(join(root, "main"), "rev-parse", "feat/MYAPP-APP-9").stdout).toBe(before);
  });

  it("only reports with --report, even without --dry-run, while w1 has a commit to land", () => {
    const w1 = join(root, "w1");
    const before = git(join(root, "main"), "rev-parse", "feat/MYAPP-APP-9").stdout;
    const result = flow(w1, "land", "--report");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("would fast-forward feat/MYAPP-APP-9 by 1 commit(s)");
    expect(git(join(root, "main"), "rev-parse", "feat/MYAPP-APP-9").stdout).toBe(before);
  });

  it("lands by fast-forward only, moving the branch checked out in the main checkout", () => {
    const main = join(root, "main");
    git(main, "checkout", "-q", "feat/MYAPP-APP-9");
    const w1 = join(root, "w1");
    const landed = flow(w1, "land");
    expect(landed.stdout).toContain("landed 1 commit(s) on feat/MYAPP-APP-9");
    expect(git(main, "rev-parse", "HEAD").stdout).toBe(git(w1, "rev-parse", "HEAD").stdout);
    expect(git(main, "status", "--porcelain").stdout).toBe("");
  });

  it("counts a landed, clean worktree as removable for the brief, and not one with unlanded commits", () => {
    const listed = mergedCleanWorktrees(join(root, "main")).map((tree) => tree.branch);
    expect(listed).toContain("claude/w1");
    expect(listed).not.toContain("claude/w2");
  });

  it("counts an untracked ledger record in a new .claude/ as the ledger's, not as dirty", () => {
    const w1 = join(root, "w1");
    mkdirSync(join(w1, ".claude", "ledger"), { recursive: true });
    writeFileSync(join(w1, ".claude", "ledger", "2026-06-01-aaaaaaaa.md"), "# record\n");
    try {
      const row = JSON.parse(flow(join(root, "main"), "status", "--json").stdout).find((r) => r.branch === "claude/w1");
      expect(row.dirty).toBe(0);
      expect(row.dirtyLedger).toBe(1);
    } finally {
      rmSync(join(w1, ".claude"), { recursive: true, force: true });
    }
  });

  it("refuses to land while the base has commits the branch lacks", () => {
    const w2 = join(root, "w2");
    git(w2, "config", "branch.claude/w2.kitBase", "feat/MYAPP-APP-9");
    expect(flow(w2, "land").stderr).toContain("merge it in here first");
    const dryRun = flow(w2, "land", "--dry-run");
    expect(dryRun.status).toBe(1);
    expect(dryRun.stderr).toContain("merge it in here first");
  });

  // /close-out preloads this, and Claude Code refuses to load a command whose preload exits non-zero.
  it("reports the base being ahead and exits 0 under --dry-run --report", () => {
    const report = flow(join(root, "w2"), "land", "--dry-run", "--report");
    expect(report.status).toBe(0);
    expect(report.stdout).toContain("cannot land yet: feat/MYAPP-APP-9 has commits this branch lacks");
    expect(report.stderr).toBe("");
  });

  it("reports uncommitted files and exits 0 under --report, where a plain dry run refuses", () => {
    const w2 = join(root, "w2");
    writeFileSync(join(w2, "b.txt"), "uncommitted\n");
    expect(flow(w2, "land", "--dry-run").status).toBe(1);
    const report = flow(w2, "land", "--dry-run", "--report");
    expect(report.status).toBe(0);
    expect(report.stdout).toContain("cannot land yet: commit everything first");
    git(w2, "checkout", "--", "b.txt");
  });

  it("deps reinstalls after a merge only when a dependency file changed since ORIG_HEAD", () => {
    const w2 = join(root, "w2");
    expect(flow(w2, "deps", "HEAD").stdout).toContain("no dependency file changed since HEAD");
    const before = git(w2, "rev-parse", "HEAD").stdout.trim();
    commit(w2, "requirements.txt", "left-pad\n");
    const plan = flow(w2, "deps", before);
    expect(plan.stdout).toContain("requirements.txt changed");
    expect(plan.stdout).toContain("kit.json sets no commands.install");
    git(w2, "reset", "-q", "--hard", before);
    expect(flow(w2, "deps", "no-such-ref").stderr).toContain("no commit no-such-ref");
  });

  // #105: worktree-setup's CodeGraph index leaves `.codegraph/.gitignore` untracked; the Stop hook rewrites INDEX.md.
  it("counts the files the kit's hooks write as neither dirty nor the ledger's, so they block no landing", () => {
    const w1 = join(root, "w1");
    mkdirSync(join(w1, ".codegraph"), { recursive: true });
    writeFileSync(join(w1, ".codegraph", ".gitignore"), "*\n!.gitignore\n");
    mkdirSync(join(w1, ".claude", "ledger"), { recursive: true });
    // The index as the hook writes it (N1: anything else is someone's edit).
    expect(spawnSync(process.execPath, [join(SCRIPTS, "session-ledger.mjs"), "--index"], { cwd: w1, encoding: "utf8" }).status).toBe(0);
    const row = JSON.parse(flow(join(root, "main"), "status", "--json").stdout).find((r) => r.branch === "claude/w1");
    expect(row.dirty).toBe(0);
    expect(row.dirtyLedger).toBe(0);
    expect(row.dirtyKit).toBe(2);
    expect(row.removable).toBe(true);
    expect(flow(w1, "land", "--dry-run", "--report").stdout).not.toContain("commit everything first");
    expect(mergedCleanWorktrees(join(root, "main")).map((tree) => tree.branch)).toContain("claude/w1");
    // Left in place: the next test removes w1 with them, which git allows only with --force.
  });

  it("removes a merged worktree and its branch, and refuses an unmerged one", () => {
    const main = join(root, "main");
    expect(existsSync(join(root, "w1", ".codegraph", ".gitignore"))).toBe(true);
    expect(flow(main, "remove", join(root, "w2")).stderr).toContain("refusing to remove");
    expect(flow(main, "remove", join(root, "w1")).stdout).toContain("and branch claude/w1");
    expect(git(main, "branch", "--list", "claude/w1").stdout).toBe("");
  });
});

describe("adopt in a worktree cut from main", () => {
  // A proposal card's worktree is cut from `main`, and the SessionStart hooks have already
  // written `.codegraph/` and the ledger INDEX into it.
  let root;
  const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });
  const adoptFromStdin = (cwd, ref) => spawnSync(process.execPath, [SCRIPT, "adopt", ref], { cwd, encoding: "utf8" });
  const hookFiles = (cwd, gitignore) => {
    mkdirSync(join(cwd, ".codegraph"), { recursive: true });
    mkdirSync(join(cwd, ".claude", "ledger"), { recursive: true });
    writeFileSync(join(cwd, ".codegraph", ".gitignore"), gitignore);
    writeFileSync(join(cwd, ".codegraph", "codegraph.db"), "index");
    writeFileSync(join(cwd, ".claude", "ledger", "INDEX.md"), "# brief\n");
  };
  const GITIGNORE = "*\n!.gitignore\n";

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "worktree-flow-adopt-")));
    const main = join(root, "main");
    spawnSync("git", ["init", "-q", "-b", "main", main]);
    git(main, "config", "user.email", "t@example.com");
    git(main, "config", "user.name", "t");
    writeFileSync(join(main, "a.txt"), "one\n");
    git(main, "add", "a.txt");
    git(main, "-c", "commit.gpgsign=false", "commit", "-q", "-m", "a");
    git(main, "checkout", "-q", "-b", "dev");
    mkdirSync(join(main, ".codegraph"));
    writeFileSync(join(main, ".codegraph", ".gitignore"), GITIGNORE);
    git(main, "add", ".codegraph/.gitignore");
    git(main, "-c", "commit.gpgsign=false", "commit", "-q", "-m", "codegraph");
    git(main, "checkout", "-q", "main");
    for (const name of ["ok", "differs", "edited"]) {
      git(main, "worktree", "add", "-q", "-b", `claude/${name}`, join(root, name), "main");
    }
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("moves onto dev past the hook's files, keeping the ones dev does not track", () => {
    const ok = join(root, "ok");
    hookFiles(ok, GITIGNORE);
    const run = adoptFromStdin(ok, "dev");
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(git(ok, "rev-parse", "HEAD").stdout).toBe(git(ok, "rev-parse", "dev").stdout);
    expect(git(ok, "config", "--get", "branch.claude/ok.kitBase").stdout.trim()).toBe("dev");
    expect(existsSync(join(ok, ".codegraph", "codegraph.db"))).toBe(true);
    expect(existsSync(join(ok, ".claude", "ledger", "INDEX.md"))).toBe(true);
    expect(git(ok, "status", "--porcelain", "--", ".codegraph").stdout).toBe("");
  });

  it("refuses when an untracked file differs from the target's copy, and leaves it in place", () => {
    const differs = join(root, "differs");
    hookFiles(differs, "local\n");
    const run = adoptFromStdin(differs, "dev");
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(".codegraph/.gitignore");
    expect(readFileSync(join(differs, ".codegraph", ".gitignore"), "utf8")).toBe("local\n");
  });

  it("refuses a tracked edit", () => {
    const edited = join(root, "edited");
    writeFileSync(join(edited, "a.txt"), "changed\n");
    const run = adoptFromStdin(edited, "dev");
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("a.txt");
  });

  it("refuses the main checkout", () => {
    expect(adoptFromStdin(join(root, "main"), "dev").stderr).toContain("never the main checkout");
  });

  it("steps past a ledger kept where kit.json says, not only the default folder", () => {
    const edited = join(root, "edited");
    git(edited, "checkout", "--", "a.txt");
    writeFileSync(join(edited, "kit.json"), JSON.stringify({ project: "t", paths: { ledger: "notes/ledger" } }));
    git(edited, "add", "kit.json");
    git(edited, "-c", "commit.gpgsign=false", "commit", "-q", "-m", "kit");
    git(edited, "branch", "-f", "dev-kit", "HEAD");
    git(edited, "reset", "-q", "--hard", "HEAD~1");
    writeFileSync(join(edited, "kit.json"), JSON.stringify({ project: "t", paths: { ledger: "notes/ledger" } }));
    mkdirSync(join(edited, "notes", "ledger"), { recursive: true });
    writeFileSync(join(edited, "notes", "ledger", "INDEX.md"), "# brief\n");
    const run = adoptFromStdin(edited, "dev-kit");
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(existsSync(join(edited, "notes", "ledger", "INDEX.md"))).toBe(true);
  });
});

describe("commandArgv", () => {
  it("splits a plain command into its argv, quotes grouping", () => {
    expect(commandArgv("pnpm install --frozen-lockfile")).toEqual(["pnpm", "install", "--frozen-lockfile"]);
    expect(commandArgv(`  node "my script.mjs" 'a b' ""`)).toEqual(["node", "my script.mjs", "a b", ""]);
  });

  it("refuses shell syntax, which an argv would hand to the command as arguments", () => {
    for (const line of ["pnpm install && pnpm build", "npm ci | tee log", "uv sync; echo", "npm ci > log", "npm ci --prefix $HOME", "echo `x`", 'node "open', "   "]) {
      expect(commandArgv(line)).toBe(null);
    }
  });
});

describe("adoptInstallPlan", () => {
  const install = "pnpm install --frozen-lockfile";

  it("runs the install when a lockfile or manifest changed, at any depth", () => {
    expect(adoptInstallPlan({ changed: ["src/a.ts", "pnpm-lock.yaml"], nodeModulesMissing: false, install })).toEqual({
      action: "run",
      reason: "pnpm-lock.yaml changed",
      argv: ["pnpm", "install", "--frozen-lockfile"],
    });
    expect(adoptInstallPlan({ changed: ["packages/ui/package.json"], nodeModulesMissing: false, install }).action).toBe("run");
    expect(adoptInstallPlan({ changed: ["requirements-dev.txt"], nodeModulesMissing: false, install: "uv sync" }).action).toBe("run");
  });

  it("runs the install when node_modules is missing, though nothing changed", () => {
    expect(adoptInstallPlan({ changed: [], nodeModulesMissing: true, install }).reason).toBe("node_modules is missing");
  });

  it("does nothing when no dependency file changed", () => {
    expect(adoptInstallPlan({ changed: ["src/package.json.bak", "README.md"], nodeModulesMissing: false, install })).toEqual({
      action: "none",
    });
  });

  it("prints a hint without commands.install, or when it needs a shell", () => {
    expect(adoptInstallPlan({ changed: ["package-lock.json"], nodeModulesMissing: false, install: undefined })).toEqual({
      action: "hint",
      reason: "package-lock.json changed",
      why: "kit.json sets no commands.install",
    });
    expect(adoptInstallPlan({ changed: ["yarn.lock"], nodeModulesMissing: false, install: "yarn && yarn build" }).why).toContain(
      "needs a shell",
    );
  });
});

describe("adopt reinstalls dependencies for the new commit", () => {
  // The SessionStart setup installed dependencies for `main`; the integration branch moved its lockfile.
  let root;
  const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });
  const commit = (cwd, message) => git(cwd, "-c", "commit.gpgsign=false", "commit", "-q", "-am", message);
  const adopt = (cwd, ref) => spawnSync(process.execPath, [SCRIPT, "adopt", ref], { cwd, encoding: "utf8" });
  const kit = (install) => JSON.stringify({ project: "t", ...(install ? { commands: { install } } : {}) });
  const STUB = `import { writeFileSync } from "node:fs";
writeFileSync("installed.txt", process.argv.slice(2).join(" "));
if (process.argv[2] === "fail") { console.error("registry unreachable"); process.exit(3); }
`;

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "worktree-flow-install-")));
    const main = join(root, "main");
    spawnSync("git", ["init", "-q", "-b", "main", main]);
    git(main, "config", "user.email", "t@example.com");
    git(main, "config", "user.name", "t");
    writeFileSync(join(main, ".gitignore"), "node_modules/\ninstalled.txt\n");
    writeFileSync(join(main, "package.json"), '{ "name": "t" }\n');
    writeFileSync(join(main, "package-lock.json"), "v1\n");
    writeFileSync(join(main, "stub.mjs"), STUB);
    writeFileSync(join(main, "kit.json"), kit("node stub.mjs ok"));
    writeFileSync(join(main, "a.txt"), "one\n");
    git(main, "add", ".");
    git(main, "-c", "commit.gpgsign=false", "commit", "-q", "-m", "init");
    const branch = (name, edits) => {
      git(main, "checkout", "-q", "-b", name, "main");
      for (const [file, text] of Object.entries(edits)) writeFileSync(join(main, file), text);
      commit(main, name);
    };
    branch("dev-lock", { "package-lock.json": "v2\n" });
    branch("dev-same", { "a.txt": "two\n" });
    branch("dev-nokit", { "package-lock.json": "v2\n", "kit.json": kit(null) });
    branch("dev-fail", { "package-lock.json": "v2\n", "kit.json": kit("node stub.mjs fail") });
    git(main, "checkout", "-q", "main");
    for (const name of ["lock", "same", "nokit", "fail", "bare"]) {
      git(main, "worktree", "add", "-q", "-b", `claude/${name}`, join(root, name), "main");
      if (name !== "bare") mkdirSync(join(root, name, "node_modules"));
    }
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("runs commands.install when the lockfile changed, and says what it ran", () => {
    const run = adopt(join(root, "lock"), "dev-lock");
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("package-lock.json changed; running `node stub.mjs ok`");
    expect(run.stdout).toContain("`node stub.mjs ok` done");
    expect(readFileSync(join(root, "lock", "installed.txt"), "utf8")).toBe("ok");
  });

  it("skips the install when no dependency file changed", () => {
    const run = adopt(join(root, "same"), "dev-same");
    expect(run.status).toBe(0);
    expect(run.stdout).not.toContain("running");
    expect(existsSync(join(root, "same", "installed.txt"))).toBe(false);
  });

  it("prints a hint when kit.json sets no commands.install", () => {
    const run = adopt(join(root, "nokit"), "dev-nokit");
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("dependencies not reinstalled (kit.json sets no commands.install)");
    expect(existsSync(join(root, "nokit", "installed.txt"))).toBe(false);
  });

  it("reports a failed install without failing adopt", () => {
    const run = adopt(join(root, "fail"), "dev-fail");
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("`node stub.mjs fail` failed (exit 3)");
    expect(run.stdout).toContain("registry unreachable");
    expect(git(join(root, "fail"), "rev-parse", "HEAD").stdout).toBe(git(join(root, "main"), "rev-parse", "dev-fail").stdout);
  });

  it("installs when node_modules is missing, though nothing changed", () => {
    const run = adopt(join(root, "bare"), "main");
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("node_modules is missing; running `node stub.mjs ok`");
  });
});

describe("regeneratePlan", () => {
  it("gives each conflicted path to the first rule that matches it and lists the rest", () => {
    const rules = [
      { match: ["src/i18n/types.ts"], command: "gen-types" },
      { match: ["*.ts"], command: "gen-all" },
    ];
    expect(regeneratePlan(["src/i18n/types.ts", "src/b.ts", "README.md"], rules)).toEqual({
      steps: [
        { command: "gen-types", paths: ["src/i18n/types.ts"] },
        { command: "gen-all", paths: ["src/b.ts"] },
      ],
      left: ["README.md"],
    });
    expect(regeneratePlan(["a.md"], [])).toEqual({ steps: [], left: ["a.md"] });
  });
});

describe("worktree-flow role and regenerate", () => {
  let dir;
  const git = (cwd, ...args) => spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { cwd, encoding: "utf8" });
  const flow = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8" });
  const commit = (file, text) => {
    writeFileSync(join(dir, file), text);
    git(dir, "add", file);
    git(dir, "commit", "-q", "-m", `edit ${file}`);
  };

  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "worktree-flow-regen-")));
    spawnSync("git", ["init", "-q", "-b", "dev", dir]);
    // The generator writes the sorted keys of keys.txt, as an i18n types build would.
    writeFileSync(join(dir, "gen.mjs"), 'import { readFileSync, writeFileSync } from "node:fs";\nconst keys = readFileSync("keys.txt", "utf8").split("\\n").filter(Boolean).sort();\nwriteFileSync("types.txt", keys.join("|") + "\\n");\n');
    writeFileSync(join(dir, "kit.json"), JSON.stringify({ project: "t", regenerate: [{ match: ["types.txt"], command: "node gen.mjs" }] }));
    commit("keys.txt", "a\n");
    commit("types.txt", "a\n");
    commit("notes.txt", "base\n");
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("shows and records the session role", () => {
    git(dir, "checkout", "-q", "-b", "claude/child");
    expect(flow(dir, "role").stdout.trim()).toBe("main (nothing recorded)");
    git(dir, "config", "branch.claude/child.kitBase", "claude/parent");
    expect(flow(dir, "role").stdout.trim()).toBe("child (its base is another session's branch)");
    expect(flow(dir, "role", "main").status).toBe(0);
    expect(flow(dir, "role").stdout.trim()).toBe("main (recorded)");
    expect(flow(dir, "role", "sibling").status).toBe(1);
    git(dir, "checkout", "-q", "dev");
  });

  it("rebuilds a conflicted generated file, stages it, and leaves other conflicts", () => {
    expect(flow(dir, "regenerate").stdout.trim()).toBe("no conflicted files");
    git(dir, "checkout", "-q", "-b", "side");
    commit("keys.txt", "a\nc\n");
    commit("types.txt", "a|c\n");
    commit("notes.txt", "side\n");
    git(dir, "checkout", "-q", "dev");
    commit("keys.txt", "b\na\n");
    commit("types.txt", "a|b\n");
    commit("notes.txt", "dev\n");
    expect(git(dir, "merge", "--no-edit", "side").status).not.toBe(0);
    // keys.txt is a source file: settle it by hand, as the session would.
    writeFileSync(join(dir, "keys.txt"), "b\na\nc\n");
    git(dir, "add", "keys.txt");
    expect(flow(dir, "regenerate", "--dry-run").stdout).toMatch(/would regenerate types\.txt with `node gen\.mjs`/);
    const run = flow(dir, "regenerate");
    // Exit 1: notes.txt stays conflicted (N6).
    expect(run.status).toBe(1);
    expect(run.stdout).toMatch(/regenerated types\.txt with `node gen\.mjs`; staged/);
    expect(run.stdout).toMatch(/still conflicted \(no regenerate rule\): notes\.txt/);
    expect(readFileSync(join(dir, "types.txt"), "utf8")).toBe("a|b|c\n");
    expect(git(dir, "diff", "--name-only", "--diff-filter=U").stdout.trim()).toBe("notes.txt");
    git(dir, "merge", "--abort");
  });

  // #93: every sub-session's Stop hook rewrites the index, so sibling merges conflicted on it.
  it("rebuilds a conflicted ledger INDEX.md from the merged records, and conflicts does not report it", () => {
    const record = (id, title) => `---\nid: ${id}\ndate: 2026-12-20\ntitle: "${title}"\n---\n\n# ${title}\n`;
    mkdirSync(join(dir, ".claude", "ledger"), { recursive: true });
    commit(".claude/ledger/INDEX.md", "# Session ledger\n\nbase\n");
    git(dir, "checkout", "-q", "-b", "sibling");
    commit(".claude/ledger/2026-12-20-bbbbbbbb.md", record("bbbbbbbb-0000", "from the sibling"));
    commit(".claude/ledger/INDEX.md", "# Session ledger\n\nsibling\n");
    git(dir, "checkout", "-q", "dev");
    commit(".claude/ledger/2026-12-20-aaaaaaaa.md", record("aaaaaaaa-0000", "from dev"));
    commit(".claude/ledger/INDEX.md", "# Session ledger\n\ndev\n");
    git(dir, "checkout", "-q", "-b", "claude/probe");
    git(dir, "config", "branch.claude/probe.kitBase", "sibling");
    const predicted = flow(dir, "conflicts");
    expect(predicted.stdout).toContain("✓ claude/probe × sibling (base)");
    git(dir, "checkout", "-q", "dev");
    git(dir, "branch", "-D", "claude/probe");
    expect(git(dir, "merge", "--no-edit", "sibling").status).not.toBe(0);
    expect(flow(dir, "regenerate", "--dry-run").stdout).toContain("would rebuild .claude/ledger/INDEX.md from the merged records");
    const run = flow(dir, "regenerate");
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("rebuilt .claude/ledger/INDEX.md from the merged records; staged");
    const index = readFileSync(join(dir, ".claude", "ledger", "INDEX.md"), "utf8");
    expect(index).toContain("from dev");
    expect(index).toContain("from the sibling");
    expect(index).not.toMatch(/^<<<<<<<|^>>>>>>>/m);
    expect(git(dir, "diff", "--name-only", "--diff-filter=U").stdout.trim()).toBe("");
    git(dir, "merge", "--abort");
  });

  // J10: an index built while a record still holds conflict markers would carry them into a row.
  it("leaves the ledger index conflicted while a record is still conflicted", () => {
    const record = (title) => `---\nid: cccccccc-0000\ndate: 2026-12-20\ntitle: "${title}"\n---\n\n# ${title}\n`;
    commit(".claude/ledger/2026-12-20-cccccccc.md", record("base"));
    git(dir, "checkout", "-q", "-b", "both-edit");
    commit(".claude/ledger/2026-12-20-cccccccc.md", record("theirs"));
    commit(".claude/ledger/INDEX.md", "# Session ledger\n\ntheirs\n");
    git(dir, "checkout", "-q", "dev");
    commit(".claude/ledger/2026-12-20-cccccccc.md", record("ours"));
    commit(".claude/ledger/INDEX.md", "# Session ledger\n\nours\n");
    expect(git(dir, "merge", "--no-edit", "both-edit").status).not.toBe(0);
    const run = flow(dir, "regenerate");
    expect(run.status).toBe(1);
    expect(run.stdout).toContain(".claude/ledger/INDEX.md left conflicted: resolve the conflicted record(s) first");
    expect(run.stdout).not.toContain("rebuilt .claude/ledger/INDEX.md");
    expect(git(dir, "diff", "--name-only", "--diff-filter=U").stdout).toContain(".claude/ledger/INDEX.md");
    git(dir, "merge", "--abort");
  });

  it("merges a conflicted backlog by its rows: picked rows stay gone, appended ones land (#56)", () => {
    const table = (...rows) => `# Backlog\n\n| Source | What | Why | Added | Until |\n| --- | --- | --- | --- | --- |\n${rows.map((s) => `| ${s} | w | y | 2026-11-17 | 2026-12-01 |\n`).join("")}`;
    mkdirSync(join(dir, "docs", "sdlc"), { recursive: true });
    commit("docs/sdlc/backlog.md", table("a 1", "a 2", "a 3"));
    git(dir, "checkout", "-q", "-b", "appends");
    commit("docs/sdlc/backlog.md", table("a 1", "a 2", "a 3", "b 1"));
    git(dir, "checkout", "-q", "dev");
    commit("docs/sdlc/backlog.md", table());
    expect(git(dir, "merge", "--no-edit", "appends").status).not.toBe(0);
    expect(flow(dir, "regenerate", "--dry-run").stdout).toMatch(/would merge docs\/sdlc\/backlog\.md by its rows/);
    const run = flow(dir, "regenerate");
    expect(run.status).toBe(0);
    expect(run.stdout).toMatch(/merged docs\/sdlc\/backlog\.md by its rows; staged/);
    expect(readFileSync(join(dir, "docs/sdlc/backlog.md"), "utf8")).toBe(table("b 1"));
    expect(git(dir, "diff", "--name-only", "--diff-filter=U").stdout.trim()).toBe("");
    git(dir, "merge", "--abort");
  });

  it("conflicts sets the clone's merge=text line even with the hook off, and names a leftover union line (#56)", () => {
    const attributes = join(dir, ".git", "info", "attributes");
    rmSync(attributes, { force: true });
    writeFileSync(join(dir, "kit.json"), JSON.stringify({ project: "t", hooks: { off: ["worktree-setup"] }, regenerate: [{ match: ["types.txt"], command: "node gen.mjs" }] }));
    const quiet = flow(dir, "conflicts");
    expect(quiet.status).toBe(0);
    expect(quiet.stdout).not.toMatch(/^backlog:/m);
    expect(readFileSync(attributes, "utf8")).toMatch(/^docs\/sdlc\/backlog\.md merge=text$/m);
    writeFileSync(join(dir, ".gitattributes"), "docs/sdlc/backlog.md merge=union\n");
    expect(flow(dir, "conflicts").stdout).toMatch(/^backlog: \.gitattributes still merges docs\/sdlc\/backlog\.md by union/m);
    const json = flow(dir, "conflicts", "--json");
    expect(Array.isArray(JSON.parse(json.stdout))).toBe(true);
    expect(json.stderr).toMatch(/^backlog: \.gitattributes still merges/m);
    rmSync(join(dir, ".gitattributes"));
  });

  it("leaves a backlog conflicted when both sides changed the text around the table (C4)", () => {
    const text = (intro) => `# Backlog\n\n${intro}\n\n| Source | What |\n| --- | --- |\n| a 1 | w |\n`;
    commit("docs/sdlc/backlog.md", text("Base."));
    git(dir, "checkout", "-q", "-b", "retitles");
    commit("docs/sdlc/backlog.md", text("Theirs."));
    git(dir, "checkout", "-q", "dev");
    commit("docs/sdlc/backlog.md", text("Ours."));
    expect(git(dir, "merge", "--no-edit", "retitles").status).not.toBe(0);
    // The dry run tells the same (review 6), and no kit.json rule takes a refused backlog (review 3).
    const dry = flow(dir, "regenerate", "--dry-run");
    expect(dry.stdout).toMatch(/would leave docs\/sdlc\/backlog\.md conflicted: both sides changed the text/);
    // R3: the dry run's exit says it would leave a conflict, as the real run's does.
    expect(dry.status).toBe(1);
    writeFileSync(join(dir, "kit.json"), JSON.stringify({ project: "t", regenerate: [{ match: ["docs/**"], command: "node gen.mjs" }] }));
    const run = flow(dir, "regenerate");
    expect(run.status).toBe(1);
    expect(run.stdout).toMatch(/docs\/sdlc\/backlog\.md left conflicted: both sides changed the text outside the table/);
    expect(run.stdout).not.toMatch(/regenerated|no kit\.json regenerate rule/);
    expect(git(dir, "diff", "--name-only", "--diff-filter=U").stdout.trim()).toBe("docs/sdlc/backlog.md");
    git(dir, "merge", "--abort");
  });
});

// Review J2–J4: only untracked .codegraph/ and the ledger index are the kit's; remove keeps git's own check.
describe("worktree-flow with a .codegraph/ the repo tracks", () => {
  let root;
  // An identity on every call: the helper repos (a submodule's, a nested clone's) get no config of
  // their own, and a CI runner has no global identity, so their commits failed there (U1).
  const git = (cwd, ...args) =>
    spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "protocol.file.allow=always", "-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { cwd, encoding: "utf8" });
  const flow = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8" });
  const commit = (cwd, file, text) => {
    mkdirSync(join(cwd, file, ".."), { recursive: true });
    writeFileSync(join(cwd, file), text);
    git(cwd, "add", file);
    git(cwd, "commit", "-q", "-m", `edit ${file}`);
  };
  const row = (branch) => JSON.parse(flow(join(root, "main"), "status", "--json").stdout).find((r) => r.branch === branch);
  const worktree = (name) => {
    git(join(root, "main"), "worktree", "add", "-q", "-b", `claude/${name}`, join(root, name), "dev");
    git(join(root, "main"), "config", `branch.claude/${name}.kitBase`, "dev");
    return join(root, name);
  };

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "worktree-flow-codegraph-")));
    const main = join(root, "main");
    spawnSync("git", ["init", "-q", "-b", "dev", main]);
    git(main, "config", "user.email", "t@example.com");
    git(main, "config", "user.name", "t");
    commit(main, ".codegraph/config.json", '{ "exclude": [] }\n');
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("counts an edit to a tracked .codegraph/ file as uncommitted work, and refuses to remove it (J2)", () => {
    const wt = worktree("tracked");
    writeFileSync(join(wt, ".codegraph", "config.json"), '{ "exclude": ["dist"] }\n');
    writeFileSync(join(wt, ".codegraph", "codegraph.db"), "index\n");
    const facts = row("claude/tracked");
    expect(facts.dirty).toBe(1);
    expect(facts.dirtyKit).toBe(1);
    expect(facts.removable).toBe(false);
    expect(flow(join(root, "main"), "remove", wt).stderr).toContain("refusing to remove");
    expect(existsSync(join(wt, ".codegraph", "config.json"))).toBe(true);
  });

  it("predicts a conflict on a tracked .codegraph/ file, which nothing rebuilds (J4)", () => {
    const a = worktree("cg-a");
    const b = worktree("cg-b");
    commit(a, ".codegraph/config.json", '{ "exclude": ["a"] }\n');
    commit(b, ".codegraph/config.json", '{ "exclude": ["b"] }\n');
    expect(flow(a, "conflicts").stdout).toContain("✗ claude/cg-a × claude/cg-b (worktree): .codegraph/config.json");
  });

  it("clears the kit's own files, then removes without --force, so git still refuses a worktree holding a submodule (J3)", () => {
    const main = join(root, "main");
    const lib = join(root, "lib");
    spawnSync("git", ["init", "-q", "-b", "dev", lib]);
    commit(lib, "lib.txt", "lib\n");
    expect(git(main, "submodule", "add", "-q", lib, "vendor/lib").status).toBe(0);
    expect(git(main, "commit", "-q", "-m", "add a submodule").status).toBe(0);
    const plain = worktree("plain");
    writeFileSync(join(plain, ".codegraph", "daemon.log"), "x\n");
    const removed = flow(main, "remove", plain);
    expect(removed.status).toBe(0);
    expect(removed.stdout).toContain("cleared: .codegraph/daemon.log (written by the kit's hooks)");
    expect(existsSync(plain)).toBe(false);

    const sub = worktree("with-sub");
    expect(git(sub, "submodule", "update", "--init", "-q").status).toBe(0);
    // The fixture first: without a checked-out submodule the refusal below would test nothing.
    expect(existsSync(join(sub, "vendor", "lib", ".git"))).toBe(true);
    expect(existsSync(join(sub, "vendor", "lib", "lib.txt"))).toBe(true);
    writeFileSync(join(sub, ".codegraph", "daemon.log"), "x\n");
    expect(row("claude/with-sub").removable).toBe(true);
    const refused = flow(main, "remove", sub);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/submodule.*nothing cleared/);
    expect(existsSync(join(sub, "vendor", "lib", "lib.txt"))).toBe(true);
    expect(existsSync(join(sub, ".codegraph", "daemon.log"))).toBe(true);
  });

  // N4: a nested clone committed as a gitlink, with no .gitmodules: git refuses it, so nothing is cleared.
  it("refuses a worktree holding a populated gitlink with no .gitmodules, before clearing anything", () => {
    const main = join(root, "main");
    const nested = join(root, "nested-src");
    spawnSync("git", ["init", "-q", "-b", "dev", nested]);
    commit(nested, "n.txt", "nested\n");
    expect(git(main, "clone", "-q", nested, "vendor-nested").status).toBe(0);
    expect(git(main, "add", "vendor-nested").status).toBe(0);
    expect(git(main, "commit", "-q", "-m", "a nested clone, no .gitmodules").status).toBe(0);
    const wt = worktree("n4");
    expect(git(wt, "clone", "-q", nested, "vendor-nested").status).toBe(0);
    // The fixture first: a gitlink in the index, populated in the worktree, and no .gitmodules entry
    // for it (the J3 test's submodule has one of its own).
    expect(git(wt, "ls-files", "--stage", "--", "vendor-nested").stdout).toMatch(/^160000 /);
    expect(existsSync(join(wt, "vendor-nested", ".git"))).toBe(true);
    const gitmodules = join(wt, ".gitmodules");
    expect(existsSync(gitmodules) ? readFileSync(gitmodules, "utf8") : "").not.toContain("vendor-nested");
    writeFileSync(join(wt, ".codegraph", "daemon.log"), "x\n");
    expect(row("claude/n4").removable).toBe(true);
    const refused = flow(main, "remove", wt);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("it holds a submodule or nested repository (vendor-nested)");
    expect(refused.stderr).toContain("nothing cleared");
    expect(existsSync(join(wt, ".codegraph", "daemon.log"))).toBe(true);
  });

  // N5: the way out the guard names must not claim a role git did not record.
  // A held config lock makes git refuse the write on every OS and as root, where chmod would not (#120).
  it("role says so, with exit 1, when git cannot record it", () => {
    const repo = join(root, "role-ro");
    spawnSync("git", ["init", "-q", "-b", "claude/ro", repo]);
    writeFileSync(join(repo, ".git", "config.lock"), "");
    try {
      const result = flow(repo, "role", "main");
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("could not record the role");
      expect(result.stdout).not.toContain("(recorded)");
    } finally {
      rmSync(join(repo, ".git", "config.lock"));
    }
  });

  // K2.1: CodeGraph's .gitignore that ignores only *.db, an ignored i.db, and a person's notes.
  it("keeps a person's file in .codegraph/: it is dirty, and nothing is cleared (K2.1, K2.2)", () => {
    const main = join(root, "main");
    const wt = worktree("k21");
    writeFileSync(join(wt, ".codegraph", ".gitignore"), "*.db\n");
    writeFileSync(join(wt, ".codegraph", "i.db"), "index\n");
    writeFileSync(join(wt, ".codegraph", "notes.md"), "my notes\n");
    expect(row("claude/k21").dirty).toBe(1);
    // R3: the refusal names the file that blocks it.
    expect(flow(main, "remove", wt).stderr).toMatch(/refusing to remove .*; uncommitted: \.codegraph\/notes\.md/);
    expect(existsSync(join(wt, ".codegraph", "notes.md"))).toBe(true);
    expect(existsSync(join(wt, ".codegraph", ".gitignore"))).toBe(true);
    // Without the notes, the ignored i.db is still not CodeGraph's: refused before .gitignore goes.
    rmSync(join(wt, ".codegraph", "notes.md"));
    expect(row("claude/k21").removable).toBe(true);
    const refused = flow(main, "remove", wt);
    expect(refused.stderr).toContain(".codegraph/ holds files CodeGraph does not write: .codegraph/i.db; nothing cleared");
    expect(existsSync(join(wt, ".codegraph", ".gitignore"))).toBe(true);
    // A plan someone left there, the only thing in it.
    const lone = worktree("k22");
    writeFileSync(join(lone, ".codegraph", "plan.md"), "plan\n");
    expect(row("claude/k22").removable).toBe(false);
  });

  // N1, N3, K2.2, K2.3: the index is the hook's exactly when it is what the generator writes now.
  it("clears the hook's regenerated index, keeps a hand-edited or staged one, and clears nothing on a locked worktree", () => {
    const main = join(root, "main");
    const index = ".claude/ledger/INDEX.md";
    const ledger = (cwd) => spawnSync(process.execPath, [join(SCRIPTS, "session-ledger.mjs"), "--index"], { cwd, encoding: "utf8" });
    const record = `---\nid: aaaaaaaa-0000\ndate: 2026-12-20\ntitle: "one"\n---\n\n# one\n`;
    commit(main, ".claude/ledger/2026-12-20-aaaaaaaa.md", record);
    // N1: the base holds an index whose intro an older kit worded otherwise.
    commit(main, index, "# Session ledger\n\nAn older kit's intro.\n\n| Date | Session | Prompt | Edits | Flags |\n| --- | --- | --- | ---: | --- |\n");

    const hook = worktree("n1-hook");
    expect(ledger(hook).status).toBe(0);
    const regen = readFileSync(join(hook, index), "utf8");
    expect(row("claude/n1-hook").dirty).toBe(0);
    expect(flow(hook, "land", "--dry-run", "--report").stdout).not.toContain("commit everything first");

    const hand = worktree("k22-hand");
    ledger(hand);
    writeFileSync(join(hand, index), `${regen}\nMy own note on these sessions.\n`);
    expect(row("claude/k22-hand").dirty).toBe(1);
    expect(flow(main, "remove", hand).stderr).toContain("refusing to remove");
    // N1: land names the index, and the way out.
    expect(flow(hand, "land", "--dry-run", "--report").stdout).toContain(
      `commit everything first, the ledger record included: ${index}; ${index} is edited or staged, so not the ledger hook's`,
    );

    // N3: a reworded row and a hand-added row, both shaped like the generator's, are still a hand edit.
    const rows = worktree("n3-rows");
    ledger(rows);
    writeFileSync(join(rows, index), regen.replace("| one |", "| one, reworded |").replace(/\n$/, "\n| 2026-12-21 | [bbbbbbbb](b.md) | added by hand | 1 |  |\n"));
    expect(row("claude/n3-rows").dirty).toBe(1);
    expect(flow(main, "remove", rows).stderr).toContain("refusing to remove");
    expect(existsSync(rows)).toBe(true);

    const staged = worktree("k22-staged");
    ledger(staged);
    git(staged, "add", index);
    expect(row("claude/k22-staged").removable).toBe(false);

    const locked = worktree("k23");
    ledger(locked);
    git(main, "worktree", "lock", locked);
    expect(row("claude/k23").removable).toBe(true);
    const refused = flow(main, "remove", locked);
    expect(refused.stderr).toContain("it is locked");
    expect(readFileSync(join(locked, index), "utf8")).toBe(regen);
    git(main, "worktree", "unlock", locked);
    const removed = flow(main, "remove", locked);
    expect(removed.status).toBe(0);
    expect(removed.stdout).toContain(`cleared: ${index} (written by the kit's hooks)`);
  });
});

// #91: the parent merges its sub-sessions' current tips somewhere throwaway and runs the checks there.
describe("worktree-flow integrate", () => {
  let root;
  const git = (cwd, ...args) => spawnSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
  const flow = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8" });
  const commit = (cwd, file, text) => {
    mkdirSync(join(cwd, file, ".."), { recursive: true });
    writeFileSync(join(cwd, file), text);
    git(cwd, "add", file);
    git(cwd, "commit", "-q", "-m", `edit ${file}`);
  };
  const record = (id) => `---\nid: ${id}\ndate: 2026-12-20\ntitle: "${id}"\n---\n\n# ${id}\n`;
  const refs = (cwd) => git(cwd, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads").stdout;

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "worktree-flow-integrate-")));
    const main = join(root, "main");
    spawnSync("git", ["init", "-q", "-b", "dev", main]);
    git(main, "config", "user.email", "t@example.com");
    git(main, "config", "user.name", "t");
    // Git for Windows sets core.autocrlf=true system-wide; the tests compare file bytes (U2).
    git(main, "config", "core.autocrlf", "false");
    commit(main, "shared.txt", "base\n");
    commit(main, ".claude/ledger/INDEX.md", "# Session ledger\n");
    git(main, "worktree", "add", "-q", "-b", "claude/parent", join(root, "parent"), "dev");
    for (const child of ["a", "b", "c"]) {
      git(main, "worktree", "add", "-q", "-b", `claude/${child}`, join(root, child), "claude/parent");
      git(main, "config", `branch.claude/${child}.kitBase`, "claude/parent");
    }
    commit(join(root, "a"), "a.txt", "from a\n");
    commit(join(root, "a"), ".claude/ledger/2026-12-20-aaaaaaaa.md", record("aaaaaaaa"));
    commit(join(root, "a"), ".claude/ledger/INDEX.md", "# Session ledger\n\na\n");
    commit(join(root, "b"), "b.txt", "from b\n");
    commit(join(root, "b"), ".claude/ledger/2026-12-20-bbbbbbbb.md", record("bbbbbbbb"));
    commit(join(root, "b"), ".claude/ledger/INDEX.md", "# Session ledger\n\nb\n");
    commit(join(root, "c"), "a.txt", "from c\n");
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("merges the sub-sessions' tips into a throwaway tree, leaves out a conflicting one, and moves no branch", () => {
    const parent = join(root, "parent");
    const before = refs(parent);
    const run = flow(parent, "integrate");
    expect(run.status).toBe(1);
    expect(run.stdout).toContain("✓ claude/a merged (3 commit(s))");
    expect(run.stdout).toContain("✓ claude/b merged (3 commit(s))");
    expect(run.stdout).toContain("✗ claude/c left out: conflicts with what was merged before it: a.txt");
    const dir = run.stdout.match(/a throwaway tree at (.+?), detached at claude\/parent/)?.[1];
    expect(dir && existsSync(join(dir, "b.txt"))).toBe(true);
    expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe("from a\n");
    // The index both branches rewrote is rebuilt from their records, not left conflicted.
    const index = readFileSync(join(dir, ".claude", "ledger", "INDEX.md"), "utf8");
    expect(index).toContain("aaaaaaaa");
    expect(index).toContain("bbbbbbbb");
    expect(git(dir, "status", "--porcelain").stdout).toBe("");
    expect(run.stdout).toContain(`worktree-flow integrate --clean ${dir}`);
    expect(refs(parent)).toBe(before);
    expect(git(parent, "status", "--porcelain").stdout).toBe("");

    expect(flow(parent, "integrate", "--clean", parent).stderr).toContain("is not a tree worktree-flow integrate made");
    expect(existsSync(parent)).toBe(true);
    const cleaned = flow(parent, "integrate", "--clean", dir);
    expect(cleaned.status).toBe(0);
    expect(existsSync(dir)).toBe(false);
    // Git for Windows lists paths with forward slashes.
    expect(git(parent, "worktree", "list").stdout.replace(/\\/g, "/")).not.toContain(dir.replace(/\\/g, "/"));
    expect(refs(parent)).toBe(before);
  });

  // J6: the throwaway merges are never shared, so the project's commit hooks do not run on them.
  // Hooks in plain sh, no grep, paths with forward slashes: Git for Windows runs them through its own sh (#120).
  it("merges past a commit-msg hook that would reject its messages", () => {
    const parent = join(root, "parent");
    const hooks = join(root, "hooks");
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, "commit-msg"), '#!/bin/sh\nread -r first < "$1"\ncase "$first" in integrate*) echo "no integrate commits" >&2; exit 1;; esac\nexit 0\n', { mode: 0o755 });
    // K8: post-checkout and post-merge would run inside the throwaway tree too.
    const ran = join(root, "hooks-ran");
    const ranForSh = ran.replace(/\\/g, "/");
    for (const name of ["post-checkout", "post-merge"]) writeFileSync(join(hooks, name), `#!/bin/sh\necho ${name} >> "${ranForSh}"\n`, { mode: 0o755 });
    git(parent, "config", "core.hooksPath", hooks);
    const emptyHooks = () => readdirSync(tmpdir()).filter((name) => name.startsWith("agent-kit-no-hooks-")).length;
    const before = emptyHooks();
    try {
      // The control: on this OS the hook does run, and rejects such a message, outside integrate.
      const control = git(parent, "commit", "--allow-empty", "-q", "-m", "integrate control");
      expect(control.status).not.toBe(0);
      expect(control.stderr).toContain("no integrate commits");
      const run = flow(parent, "integrate", "claude/a", "claude/b");
      // N7, #121: no folder stands in for the hooks, so none is left behind, interrupted or not.
      expect(emptyHooks()).toBe(before);
      expect(run.stdout).toContain("✓ claude/a merged");
      expect(run.stdout).toContain("✓ claude/b merged");
      expect(run.status).toBe(0);
      expect(existsSync(ran)).toBe(false);
      const dir = run.stdout.match(/a throwaway tree at (.+?), detached/)?.[1];
      expect(flow(parent, "integrate", "--clean", dir).status).toBe(0);
    } finally {
      git(parent, "config", "--unset", "core.hooksPath");
    }
  });

  // J7: a failure mid-merge leaves no merge in progress; the tree is still made and named.
  it("leaves a branch out, with no merge in progress, when the ledger index cannot be rebuilt", () => {
    const parent = join(root, "parent");
    const main = join(root, "main");
    for (const name of ["x", "y"]) git(main, "worktree", "add", "-q", "-b", `claude/${name}`, join(root, name), "claude/parent");
    commit(join(root, "x"), ".claude/ledger/INDEX.md", "# Session ledger\n\nx\n");
    // A record whose front matter the index cannot read: the rebuild fails.
    commit(join(root, "y"), ".claude/ledger/2026-12-20-dddddddd.md", "---\nid: dddddddd\ndate: 2026-12-20\nedited: [broken\n---\n");
    commit(join(root, "y"), ".claude/ledger/INDEX.md", "# Session ledger\n\ny\n");
    const run = flow(parent, "integrate", "claude/x", "claude/y");
    expect(run.status).toBe(1);
    expect(run.stdout).toContain("✓ claude/x merged");
    expect(run.stdout).toContain("✗ claude/y left out: the ledger index could not be rebuilt");
    expect(run.stdout).toContain("next: run the project's checks");
    const dir = run.stdout.match(/a throwaway tree at (.+?), detached/)?.[1];
    expect(git(dir, "rev-parse", "-q", "--verify", "MERGE_HEAD").status).not.toBe(0);
    expect(git(dir, "status", "--porcelain").stdout).toBe("");
    expect(flow(parent, "integrate", "--clean", dir).status).toBe(0);
  });

  // J8: --clean deletes only the tree itself, and says what it deleted.
  it("refuses a folder inside the tree", () => {
    const parent = join(root, "parent");
    const run = flow(parent, "integrate", "claude/a");
    const dir = run.stdout.match(/a throwaway tree at (.+?), detached/)?.[1];
    mkdirSync(join(dir, "sub"), { recursive: true });
    expect(flow(parent, "integrate", "--clean", join(dir, "sub")).stderr).toContain("is not a tree worktree-flow integrate made");
    expect(existsSync(join(dir, "a.txt"))).toBe(true);
    expect(flow(parent, "integrate", "--clean", dir).status).toBe(0);
    expect(existsSync(dir)).toBe(false);
  });

  // J8: a link to the tree is followed to it. Windows takes a junction, which needs no privilege (#120).
  it("follows a symlink to the tree it names", () => {
    const parent = join(root, "parent");
    const run = flow(parent, "integrate", "claude/a");
    const dir = run.stdout.match(/a throwaway tree at (.+?), detached/)?.[1];
    const link = join(root, "link-to-tree");
    symlinkSync(dir, link, "junction");
    const cleaned = flow(parent, "integrate", "--clean", link);
    expect(cleaned.status).toBe(0);
    expect(cleaned.stdout).toMatch(/^integrate: removed .+; no branch was moved$/m);
    if (process.platform !== "win32") expect(cleaned.stdout).toContain(`removed ${dir}`);
    expect(existsSync(dir)).toBe(false);
    // Git for Windows lists paths with forward slashes.
    expect(git(parent, "worktree", "list").stdout.replace(/\\/g, "/")).not.toContain(dir.replace(/\\/g, "/"));
  });

  it("takes the branches it is given, and refuses one that does not exist", () => {
    const parent = join(root, "parent");
    const run = flow(parent, "integrate", "claude/b");
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("✓ claude/b merged");
    expect(run.stdout).not.toContain("claude/a");
    const dir = run.stdout.match(/a throwaway tree at (.+?), detached/)?.[1];
    expect(flow(parent, "integrate", "--clean", dir).status).toBe(0);
    expect(flow(parent, "integrate", "claude/nope").stderr).toContain("no branch or commit claude/nope");
  });
});

describe("mergeIntoVerdict and mergeMessage", () => {
  const facts = { branch: "feat/x", from: "dev", holder: null, upToDate: false, fastForward: false, conflicts: [] };

  it("refuses a checked-out branch and any conflict, and merges only a clean one", () => {
    expect(mergeIntoVerdict({ ...facts, holder: "/w/x" })).toEqual({
      action: "refuse",
      message: "feat/x is checked out at /w/x: merge there (git merge dev), where a conflict can be resolved",
    });
    expect(mergeIntoVerdict({ ...facts, conflicts: ["a.md", "b.ts"] }).message).toMatch(
      /^merging dev into feat\/x conflicts in a\.md, b\.ts; resolve it in a worktree/,
    );
    expect(mergeIntoVerdict({ ...facts, upToDate: true }).action).toBe("none");
    expect(mergeIntoVerdict({ ...facts, fastForward: true }).action).toBe("fast-forward");
    expect(mergeIntoVerdict(facts)).toEqual({ action: "merge", message: "" });
  });

  it("words the commit as git merge does, trailers after a blank line", () => {
    expect(mergeMessage("dev", "refs/heads/dev", "feat/x", [])).toBe("Merge branch 'dev' into feat/x\n");
    expect(mergeMessage("origin/dev", "refs/remotes/origin/dev", "feat/x", ["Session-Id: s1"])).toBe(
      "Merge remote-tracking branch 'origin/dev' into feat/x\n\nSession-Id: s1\n",
    );
    expect(mergeMessage("v1", "refs/tags/v1", "f", [])).toBe("Merge tag 'v1' into f\n");
    expect(mergeMessage("abc1234", null, "f", [])).toBe("Merge commit 'abc1234' into f\n");
  });
});

describe("worktree-flow merge <from> into <branch>", () => {
  let dir;
  const git = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  const rev = (ref) => git("rev-parse", ref).stdout.trim();
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: "session-merge-1" };
  const flow = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: "utf8", env });
  const commitOn = (branch, file, text) => {
    git("checkout", "-q", branch);
    writeFileSync(join(dir, file), text);
    git("add", file);
    git("commit", "-q", "-m", `edit ${file} on ${branch}`);
  };

  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "worktree-flow-merge-")));
    git("init", "-q", "-b", "dev");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    git("config", "commit.gpgsign", "false");
    commitOn("dev", "shared.txt", "base\n");
    git("branch", "feat/clean");
    git("branch", "feat/clash");
    git("branch", "feat/behind");
    commitOn("feat/clean", "feature.txt", "feature\n");
    commitOn("feat/clash", "shared.txt", "feature side\n");
    commitOn("dev", "shared.txt", "dev side\n");
    commitOn("dev", "more.txt", "more\n");
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("needs the literal into, so the two refs cannot be swapped", () => {
    const run = flow("merge", "dev", "feat/clean");
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/usage: merge <from> into <branch>/);
  });

  it("refuses the branch checked out here, and leaves it alone", () => {
    const run = flow("merge", "feat/clean", "into", "dev");
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/dev is checked out at .*: merge there \(git merge feat\/clean\)/);
  });

  it("predicts a conflict and refuses it without moving the branch", () => {
    const before = rev("feat/clash");
    const run = flow("merge", "dev", "into", "feat/clash");
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/conflicts in shared\.txt/);
    expect(rev("feat/clash")).toBe(before);
  });

  it("dry-runs, then builds the merge commit without a checkout, carrying the session and the trailer", () => {
    const before = rev("feat/clean");
    const status = git("status", "--porcelain").stdout;
    expect(flow("merge", "dev", "into", "feat/clean", "--dry-run").stdout).toMatch(/would merge dev \(2 commit\(s\)\) into feat\/clean: no conflicts/);
    expect(rev("feat/clean")).toBe(before);
    const run = flow("merge", "dev", "into", "feat/clean", "--trailer", "Co-Authored-By: Bot <bot@example.com>");
    expect(run.status).toBe(0);
    expect(run.stdout).toMatch(/merged dev \(2 commit\(s\)\) into feat\/clean as [0-9a-f]{7}; its Session-Id trailer lists it/);
    expect(git("rev-parse", "feat/clean^1").stdout.trim()).toBe(before);
    expect(git("rev-parse", "feat/clean^2").stdout.trim()).toBe(rev("dev"));
    expect(git("log", "-1", "--format=%B", "feat/clean").stdout.trim()).toBe(
      "Merge branch 'dev' into feat/clean\n\nSession-Id: session-merge-1\nCo-Authored-By: Bot <bot@example.com>",
    );
    expect(git("show", "feat/clean:feature.txt").stdout).toBe("feature\n");
    expect(git("show", "feat/clean:more.txt").stdout).toBe("more\n");
    expect(git("status", "--porcelain").stdout).toBe(status);
    expect(flow("merge", "dev", "into", "feat/clean").stdout).toMatch(/already contains dev; nothing to merge/);
  });

  it("fast-forwards a branch with nothing of its own, making no commit", () => {
    const run = flow("merge", "dev", "into", "feat/behind");
    expect(run.status).toBe(0);
    expect(run.stdout).toMatch(/fast-forwarded feat\/behind by 2 commit\(s\) to dev; no merge commit/);
    expect(rev("feat/behind")).toBe(rev("dev"));
  });

  it("names a missing branch or commit", () => {
    expect(flow("merge", "dev", "into", "feat/none").stderr).toMatch(/no local branch feat\/none/);
    expect(flow("merge", "nope", "into", "feat/clean").stderr).toMatch(/nope names no commit/);
  });
});

describe("missingFromBase", () => {
  const record = "# s1\n\n## Next\n\n1. one\n2. two\n";

  it("finds nothing missing when the base holds the record, as written or with items marked done since", () => {
    expect(missingFromBase(record, record)).toEqual([]);
    expect(missingFromBase(record, "# s1\n\n## Next\n\n1. (done 2026-12-12 ab12cd34) one\n2. two\n3. three\n")).toEqual([]);
    expect(missingFromBase("# s1\r\n\r\n1. one  \r\n", "# s1\n1. one\n")).toEqual([]);
  });

  it("names the lines the base lacks, and every line when the base has no copy", () => {
    expect(missingFromBase(record, "# s1\n\n## Next\n\n1. one\n")).toEqual(["2. two"]);
    expect(missingFromBase(record, null)).toEqual(["# s1", "## Next", "1. one", "2. two"]);
  });
});

// #82: a merged worktree whose only change is a modified ledger record.
describe("worktree-flow remove with an uncommitted ledger record", () => {
  let root;
  const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });
  const flow = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8" });
  const RECORD = ".claude/ledger/s1.md";

  /** A worktree on `name`, merged into dev, whose record differs from dev's copy as `worktreeCopy`. */
  function merged(name, baseCopy, worktreeCopy) {
    const main = join(root, "main");
    const wt = join(root, name);
    git(main, "worktree", "add", "-q", "-b", `claude/${name}`, wt, "dev");
    writeFileSync(join(main, RECORD), baseCopy);
    git(main, "-c", "commit.gpgsign=false", "commit", "-q", "-am", `record for ${name}`);
    writeFileSync(join(wt, RECORD), worktreeCopy);
    return wt;
  }

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "worktree-flow-ledger-")));
    const main = join(root, "main");
    spawnSync("git", ["init", "-q", "-b", "dev", main]);
    git(main, "config", "user.email", "t@example.com");
    git(main, "config", "user.name", "t");
    writeFileSync(join(main, "kit.json"), JSON.stringify({ project: "my-app", baseBranch: "dev", ledger: true }));
    mkdirSync(join(main, ".claude", "ledger"), { recursive: true });
    writeFileSync(join(main, RECORD), "# s1\n");
    git(main, "add", "-A");
    git(main, "-c", "commit.gpgsign=false", "commit", "-q", "-m", "init");
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("reads a modified tracked record as a ledger record, not as a dirty file", () => {
    const wt = merged("status", "# s1\n\n## Next\n\n1. (done 2026-12-12 ab12cd34) one\n", "# s1\n\n## Next\n\n1. one\n");
    expect(git(wt, "status", "--porcelain").stdout).toMatch(/^ M \.claude\/ledger\/s1\.md/);
    expect(flow(join(root, "main"), "status").stdout).toMatch(/claude\/status ← dev[^\n]*merged into dev; 1 ledger record\(s\) uncommitted/);
  });

  it("removes the worktree without --drop-ledger when the base holds the record, and says so", () => {
    const wt = merged("held", "# s1\n\n## Next\n\n1. (done 2026-12-12 ab12cd34) one\n2. two\n", "# s1\n\n## Next\n\n1. one\n");
    const result = flow(join(root, "main"), "remove", wt);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`dropped ${RECORD}: dev holds every line of it`);
    expect(existsSync(wt)).toBe(false);
  });

  it("refuses a record with lines the base lacks, naming them, and drops it only on --drop-ledger", () => {
    const wt = merged("lacking", "# s1\n\n## Next\n\n1. one\n", "# s1\n\n## Next\n\n1. one\n2. only here\n");
    const refused = flow(join(root, "main"), "remove", wt);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(`${RECORD}, lines dev lacks:\n  2. only here`);
    expect(existsSync(wt)).toBe(true);
    const dropped = flow(join(root, "main"), "remove", wt, "--drop-ledger");
    expect(dropped.status).toBe(0);
    expect(dropped.stdout).toContain(`dropped ${RECORD}: 1 line(s) dev lacks, on --drop-ledger`);
    expect(existsSync(wt)).toBe(false);
  });
});

describe("a kit.json that does not parse (#119)", () => {
  it("stops worktree-flow and git-commit-session with a named error, and session-ledger's commands", () => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "worktree-flow-broken-kit-")));
    try {
      spawnSync("git", ["init", "-q", "-b", "dev", dir]);
      writeFileSync(join(dir, "kit.json"), '{ "baseBranch": "main", }');
      // No session id from the environment: CI has none, and git-commit-session would refuse the usage first.
      const env = { ...process.env, CLAUDE_CODE_SESSION_ID: "" };
      const run = (script, ...args) => spawnSync(process.execPath, [join(SCRIPTS, script), ...args], { cwd: dir, encoding: "utf8", input: "", env });
      for (const [script, ...args] of [["worktree-flow.mjs", "land"], ["git-commit-session.mjs", "--session", "0123abcd", "--worktree"], ["session-ledger.mjs", "--done", "abcd1234", "1"]]) {
        const result = run(script, ...args);
        expect(result.status).toBe(1);
        expect(result.stderr).toMatch(/kit\.json does not parse \(.+\): fix it first, this command does not run on defaults/);
      }
      // What a command file preloads says it on stdout with exit 0, since a failing preload drops the command.
      for (const [script, ...args] of [["worktree-flow.mjs", "status"], ["worktree-flow.mjs", "land", "--dry-run", "--report"], ["session-ledger.mjs", "--files"]]) {
        const result = run(script, ...args);
        expect(result.status).toBe(0);
        expect(result.stdout).toMatch(/kit\.json does not parse \(.+\): fix it first/);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("land and the base checkout's dependencies (#126)", () => {
  it("names the checkout and its install command when a lockfile or manifest landed, else says nothing", () => {
    const facts = { base: "dev", holderPath: "/work/my-app" };
    expect(landInstallHint({ ...facts, changed: ["src/a.ts"], install: "pnpm install" })).toBe("");
    const hint = landInstallHint({ ...facts, changed: ["src/a.ts", "pnpm-lock.yaml", "packages/x/package.json"], install: "pnpm install --frozen-lockfile" });
    expect(hint).toMatch(/^worktree-flow: pnpm-lock\.yaml, packages\/x\/package\.json changed in what landed, so \/work\/my-app \(on dev\) still has the dependencies of the old dev/);
    expect(hint).toContain("run `pnpm install --frozen-lockfile` there");
    expect(landInstallHint({ ...facts, changed: ["uv.lock"], install: undefined })).toContain("kit.json sets no commands.install");
  });

  it("names a base checkout whose npm install was already behind its lockfile before the landing (F27)", () => {
    const dir = mkdtempSync(join(tmpdir(), "worktree-flow-drift-"));
    try {
      const lock = (version) => JSON.stringify({ packages: { "": {}, "node_modules/ajv": { version }, "node_modules/fsevents": { version: "2.3.3", optional: true } } });
      expect(npmInstallDrift(dir)).toBe("");
      writeFileSync(join(dir, "package-lock.json"), lock("8.20.0"));
      expect(npmInstallDrift(dir)).toBe("node_modules is missing");
      mkdirSync(join(dir, "node_modules"));
      expect(npmInstallDrift(dir)).toMatch(/node_modules\/\.package-lock\.json\) is missing/);
      writeFileSync(join(dir, "node_modules", ".package-lock.json"), lock("8.20.0").replace(/,"node_modules\/fsevents"[^}]*}/, ""));
      expect(npmInstallDrift(dir)).toBe("");
      writeFileSync(join(dir, "package-lock.json"), lock("8.17.1"));
      const drift = npmInstallDrift(dir);
      expect(drift).toBe("1 package(s) differ from package-lock.json, e.g. ajv 8.20.0 installed, 8.17.1 pinned");
      // What npm leaves out on purpose is no drift: dev-optional, another OS's, and dev after --omit=dev.
      const other = process.platform === "linux" ? "darwin" : "linux";
      const lockFull = JSON.stringify({ packages: {
        "node_modules/ajv": { version: "8.20.0" },
        "node_modules/fsevents": { version: "2.3.3", dev: true, devOptional: true },
        "node_modules/@esbuild/x": { version: "0.25.0", os: [other] },
        "node_modules/vitest": { version: "3.0.0", dev: true },
      } });
      writeFileSync(join(dir, "package-lock.json"), lockFull);
      writeFileSync(join(dir, "node_modules", ".package-lock.json"), JSON.stringify({ packages: { "node_modules/ajv": { version: "8.20.0" } } }));
      expect(npmInstallDrift(dir)).toBe("");
      writeFileSync(join(dir, "package-lock.json"), lock("8.17.1"));
      writeFileSync(join(dir, "node_modules", ".package-lock.json"), lock("8.20.0").replace(/,"node_modules\/fsevents"[^}]*}/, ""));
      expect(staleInstallLine({ drift, base: "dev", holderPath: "/work/my-app", install: "npm ci" })).toMatch(/^worktree-flow: \/work\/my-app \(on dev\) was behind its own lockfile before this landing: 1 package\(s\) differ.*run `npm ci` there\. Not run here/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // F4: the formats below are trimmed from real installs on 2026-12-23 (pnpm 10.34, yarn 1.22).
  it("names a stale pnpm or yarn 1 install the same way, and reads no yarn 2+ lockfile", () => {
    const dir = mkdtempSync(join(tmpdir(), "worktree-flow-drift-pm-"));
    try {
      const pnpmLock = (version) => `lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n      ajv:\n        specifier: ${version}\n        version: ${version}\n\npackages:\n\n  ajv@${version}:\n    resolution: {integrity: sha512-x}\n\n  '@scope/fsevents@2.3.3':\n    resolution: {integrity: sha512-y}\n    os: [darwin]\n\nsnapshots:\n\n  ajv@${version}: {}\n`;
      writeFileSync(join(dir, "pnpm-lock.yaml"), pnpmLock("8.17.1"));
      expect(installDrift(dir)).toBe("node_modules is missing");
      mkdirSync(join(dir, "node_modules", ".pnpm"), { recursive: true });
      expect(installDrift(dir)).toMatch(/node_modules\/\.pnpm\/lock\.yaml\) is missing/);
      writeFileSync(join(dir, "node_modules", ".pnpm", "lock.yaml"), pnpmLock("8.20.0"));
      // The skipped optional package of another OS is no drift; the changed pin is.
      writeFileSync(join(dir, "node_modules", ".modules.yaml"), JSON.stringify({ skipped: ["@scope/fsevents@2.3.3"] }));
      expect(installDrift(dir)).toBe("1 package(s) in pnpm-lock.yaml are not installed, e.g. ajv@8.17.1 pinned, ajv@8.20.0 installed");
      writeFileSync(join(dir, "node_modules", ".pnpm", "lock.yaml"), pnpmLock("8.17.1"));
      expect(installDrift(dir)).toBe("");
      rmSync(join(dir, "pnpm-lock.yaml"));

      const url = (version) => `https://registry.yarnpkg.com/ajv/-/ajv-${version}.tgz#abc`;
      const yarnLock = (version) => `# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.\n# yarn lockfile v1\n\n\najv@${version}:\n  version "${version}"\n  resolved "${url(version)}"\n  integrity sha512-x\n`;
      writeFileSync(join(dir, "yarn.lock"), yarnLock("8.17.1"));
      expect(installDrift(dir)).toMatch(/node_modules\/\.yarn-integrity\) is missing/);
      writeFileSync(join(dir, "node_modules", ".yarn-integrity"), JSON.stringify({ lockfileEntries: { "ajv@8.20.0": url("8.20.0") } }));
      expect(installDrift(dir)).toBe("1 entry in yarn.lock differs from what is installed, e.g. ajv@8.17.1 pinned to ajv-8.17.1.tgz, ajv-8.20.0.tgz installed");
      writeFileSync(join(dir, "node_modules", ".yarn-integrity"), JSON.stringify({ lockfileEntries: { "ajv@8.17.1": url("8.17.1") } }));
      expect(installDrift(dir)).toBe("");
      writeFileSync(join(dir, "yarn.lock"), `__metadata:\n  version: 8\n\n"ajv@npm:8.17.1":\n  version: 8.17.1\n`);
      expect(installDrift(dir)).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("prints the hint after a real landing that changed the lockfile, and installs nothing", () => {
    // Native: it expands a Windows 8.3 temp path (RUNNER~1) the way git prints a worktree's path.
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "worktree-flow-land-deps-")));
    const git = (cwd, ...args) => spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { cwd, encoding: "utf8" });
    try {
      const main = join(dir, "main");
      spawnSync("git", ["init", "-q", "-b", "dev", main]);
      writeFileSync(join(main, "kit.json"), JSON.stringify({ project: "t", commands: { install: "npm ci" } }));
      writeFileSync(join(main, "package-lock.json"), "{}\n");
      git(main, "add", "-A");
      git(main, "commit", "-q", "-m", "init");
      const wt = join(dir, "wt");
      git(main, "worktree", "add", "-q", "-b", "claude/x", wt, "dev");
      git(wt, "config", "branch.claude/x.kitBase", "dev");
      writeFileSync(join(wt, "package-lock.json"), '{ "lockfileVersion": 3 }\n');
      git(wt, "commit", "-qam", "bump lock");
      const landed = spawnSync(process.execPath, [SCRIPT, "land"], { cwd: wt, encoding: "utf8" });
      expect(landed.status).toBe(0);
      expect(landed.stdout).toContain("landed 1 commit(s) on dev");
      // git prints worktree paths with forward slashes on Windows too.
      expect(landed.stdout.replace(/\\/g, "/")).toContain(`package-lock.json changed in what landed, so ${main.replace(/\\/g, "/")} (on dev) still has the dependencies of the old dev`);
      expect(landed.stdout).toContain("run `npm ci` there");
      expect(existsSync(join(main, "node_modules"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
