// `git-branch-context`: the branch facts as JSON, for PR and commit prep. The one command on the
// Bash PATH; the fields and their meaning are in lib/git-branch-context.mjs (from shared/), which
// session's `/git` reads too.
import { printBranchContext } from "../lib/git-branch-context.mjs";

export function main() {
  return printBranchContext();
}
