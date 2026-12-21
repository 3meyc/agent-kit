// A session command as the agent reads it when it loads: the file with each `session-ref` `!`
// line replaced by the shared procedures that line prints. Tests that pin a command's words read
// this, so a procedure moved into `references/closing.md` stays pinned for every command that
// loads it.
import { readFileSync } from "node:fs";
import { render } from "../../plugins/session/scripts/session-ref.mjs";

export const REF_LINE = /^!`node \$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/session-ref\.mjs ([^`]+)`$/gm;

/** @param {string} name a file of plugins/session/commands without `.md` */
export function loadedCommand(name) {
  const text = readFileSync(new URL(`../../plugins/session/commands/${name}.md`, import.meta.url), "utf8");
  return text.replace(REF_LINE, (_, names) => render(names.trim().split(/\s+/)).text);
}
