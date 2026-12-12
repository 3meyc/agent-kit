---
name: cleanup
description: Check a repository's git worktrees and local branches (the arguments, else the
  current repository and the repositories its kit.json cleanup.repos lists), remove the worktrees
  no live session needs and delete the local branches already in the integration branch. Keeps
  anything uncommitted, unmerged or in use; never pushes and never deletes a remote branch or a
  stash.
disable-model-invocation: true
argument-hint: "[repo-path ...]"
---

# Cleanup

Change no files in any worktree. Never push, force, reset, rebase, stash or drop a stash.
Remove worktrees only with `git worktree remove` (no `--force`), delete branches only with
`git branch -d`, or, where the target is checked out nowhere, with the guarded `git update-ref -d`
of step 3.3; `-D` only for a branch the user names in this session. Never delete a remote
branch, a protected branch or the current branch, and never remove this session's worktree or one
that contains it. **Protected**: `main`, `master`, `dev`, the repository's `kit.json` `baseBranch`,
and every branch a `kit.json` `cleanup.keep` glob matches (`["local", "backup/*"]`).

## 1. Inventory

Repositories: the arguments; else the repository that holds the working directory
(`git rev-parse --path-format=absolute --git-common-dir`, its parent is the main checkout) and
every path its `kit.json` `cleanup.repos` lists (relative to its root: clones inside it, sibling
repositories beside it). The **target** of a repository is its `kit.json` `baseBranch` where that
branch exists, else `dev`, else the default branch (`git symbolic-ref --short
refs/remotes/origin/HEAD`), else `main`.

Per repository, from its main checkout:

1. `git fetch --prune origin` (drops stale remote-tracking refs only) and
   `git worktree prune --dry-run -v` (records whose folder is gone).
2. `git worktree list --porcelain`. Per worktree:
   - `git -C <wt> status --porcelain`: any line, untracked files included, means **dirty**;
   - nested repositories and worktrees: `find <wt> -mindepth 2 -maxdepth 4 -name .git`. A
     worktree of another repository nested here is decided on its own and removed first; a nested
     full clone keeps the outer worktree, since removing it deletes the clone;
   - a detached HEAD: `git branch --contains <head>`, or `merge-base --is-ancestor <head> <target>`.
     A HEAD no branch contains holds commits nothing else keeps.
3. Local branches: `git for-each-ref --format='%(refname:short) %(upstream:track)' refs/heads`.
   Per branch: in the target (`git merge-base --is-ancestor refs/heads/<b> <target>`), commits
   ahead (`git rev-list --count <target>..refs/heads/<b>`), checked out in which worktree, and
   for an unmerged one whether its changes are in the target under other hashes:
   - **squash-merged**: a target commit has the branch tip's tree
     (`git log --format='%T %h %s' <target>`, looking for `git rev-parse 'refs/heads/<b>^{tree}'`);
   - **rebased**: `git cherry <target> refs/heads/<b>` prints only `-` lines.
   `git merge-tree` is no test here: later target commits on the same lines make a squash-merged
   branch look unmerged.
4. `git stash list`: report the count, touch nothing.
5. Sessions, in the desktop app: `mcp__ccd_session_mgmt__list_sessions` with `limit: 200` and
   without `include_archived`. Only a session that is not archived keeps a worktree (step 2), and
   the tool has no pages, so a listing with archived sessions runs to hundreds of thousands of
   characters in a busy repository and comes back as a file instead. Map each session's `cwd` to
   the worktree at or above it. This session is not in the list: its working directory counts as
   a live session. When even this listing comes back as a file, read only what step 2 needs from
   it: the fields `sessionId`, `title`, `cwd`, `state` and `live` (`isArchived` in a listing with
   archived sessions), for sessions whose `cwd` is under the repository's main checkout, for
   example `jq --arg root "<main checkout>" '[.[] | select((.cwd // "") | startswith($root)) |
   {sessionId, title, cwd, state, live}]' <file>`. Outside the app there is no session list:
   every worktree but the main checkout counts as in use, and is removed only on the user's word.

## 2. Decide

A worktree is **removable** when all of these hold:

1. it is not the repository's main checkout;
2. no session that is not archived has its `cwd` at or under it, and it is not this session's;
3. it is clean;
4. nothing nested in it stays (step 1.2);
5. its HEAD is in the target or in a branch that stays.

A branch is **deletable** when it is not protected (see the opening rules), no worktree that
stays has it checked out, and its tip is in the target. A branch whose changes are in the target
under other hashes, or whose upstream is `[gone]`, is reported as probably merged and deleted only
on the user's word (`-D`). Every other branch stays.

Show one table per repository: ID, worktree, branch or HEAD, sessions that are not archived
(linked as `[title](#local_<id>)`), verdict and reason. Then a table of branches: ID, tip,
commits ahead of the target, where it is checked out, verdict and reason.

## 3. Apply

Invoking `/session:cleanup` authorizes removing what step 2 marked removable or deletable.
Anything else waits for the user's word in this session.

1. Remove worktrees deepest path first, so a nested worktree goes before the one holding it:
   `git -C <main checkout> worktree remove <path>`. When git refuses, leave it and report why.
2. `git -C <main checkout> worktree prune`.
3. Delete branches from a checkout of the target, so `-d` checks against it:
   `git -C <target checkout> branch -d <b>`. When the target is checked out nowhere, `-d` is no
   test: run elsewhere it checks against that checkout's HEAD or the branch's upstream, so it
   refuses a branch that is in the target and takes one that is not. Then, per branch:
   1. read its tip, `git rev-parse refs/heads/<b>`;
   2. prove it merged again, `git merge-base --is-ancestor <tip> refs/heads/<target>`, and that no
      worktree has it checked out (`git worktree list --porcelain`, its `branch` lines);
   3. `git -C <main checkout> update-ref -d refs/heads/<b> <tip>`: with the old tip given, git
      refuses when the branch moved since step 1, so the delete cannot race a new commit.

   When `-d`, the check or `update-ref` refuses, keep the branch and report why.
4. Run step 1 again and confirm the result matches the plan.

Archive no session and delete none. A session that is not archived, idle, and whose worktree is
clean and in the target is listed as one the user may archive; `/close-siblings` archives a
session's own sub-sessions. For disk space on sessions idle for 30 days or more, the app's
`mcp__ccd_host__clean_up_worktrees` serves, only on the user's ask.

## Report

Numbered lists: worktrees removed, branches deleted (name and tip), worktrees and branches kept
with the reason, stashes found, and suggestions (sessions to archive, branches that look merged
under other hashes). Say that nothing was pushed and no remote branch was touched.
