# styles

**English** · [Українська](README.uk.md)

Opt-in output styles. Enabling the plugin only makes its styles available: none of them switches
on by itself, so a project or a user picks one on purpose. Needs nothing else from the kit.

## Install

With the `agent-kit` marketplace added (see the [root README](../../README.md)):

```bash
claude plugin install styles@agent-kit --scope user
```

## Styles

| ID | Style | Select as | What it does |
| --- | --- | --- | --- |
| 1 | `discussion` | `styles:discussion` | A thinking partner for discussion. Discussion is the default unless the user names files to change or asks for the work; a discussion ends in keep, defer or drop; take a side first; detail only when it changes the decision; brevity in the reply, never in the checking; uncertainty in one line. Carries the chat markup convention: `_text_` is irony, `~~text~~` is a hint said between the lines. Keeps Claude Code's coding instructions (`keep-coding-instructions: true`) |

The style is [output-styles/discussion.md](output-styles/discussion.md); its section 7 holds six
worked examples, one per move.

## Turn it on

| ID | Who | Do |
| --- | --- | --- |
| 1 | One user, this session | `/output-style styles:discussion` |
| 2 | One user, every project | `"outputStyle": "styles:discussion"` in `~/.claude/settings.json` |
| 3 | A whole project | Enable the plugin and set the style in the committed `.claude/settings.json` (below). A project setting wins over the user's own `outputStyle` |

```json
{
  "enabledPlugins": { "styles@agent-kit": true },
  "outputStyle": "styles:discussion"
}
```

To turn it off, remove `outputStyle` or pick another style with `/output-style`. The plugin
sets no `force-for-plugin`, so enabling it never overrides anyone's chosen style.

## How plugin styles work

Researched for #60 on Claude Code 2.1.322.

| ID | Question | Answer | Source |
| --- | --- | --- | --- |
| 1 | Can a plugin ship an output style? | Yes: Markdown files with frontmatter in `output-styles/` at the plugin root, or the paths in the manifest's `outputStyles` field, which replaces that scan | [Plugins reference](https://code.claude.com/docs/en/plugins-reference), [Output styles](https://code.claude.com/docs/en/output-styles) |
| 2 | How is it named? | `<plugin>:<name>`, here `styles:discussion`, in `/output-style` and in the `outputStyle` setting | Docs above; a headless `claude -p --plugin-dir plugins/styles` run printed `# Output Style: styles:discussion` |
| 3 | Can a plugin turn its style on? | Yes, with `force-for-plugin: true` in the style's frontmatter, which overrides the user's `outputStyle`. Not used here: the plugin is opt-in | [Output styles](https://code.claude.com/docs/en/output-styles), Frontmatter reference |
| 4 | Does a project's `.claude/settings.json` select it? | Yes, and it wins over `outputStyle` in `~/.claude/settings.json` | Test: a folder whose `.claude/settings.json` sets `styles:discussion`, a user setting naming another style, and a headless run that printed `styles:discussion` |
| 5 | Does a custom style get the per-turn reminder the built-in ones get? | Yes, a plugin style included: after each tool result the model sees "styles:discussion output style is active. Remember to follow the specific guidelines for this style." So the plugin needs no UserPromptSubmit reminder hook. The docs do not mention the reminder, so a later Claude Code version may change it | Test: a headless run with `--settings '{"outputStyle":"styles:discussion"}'` that ran one shell command and quoted every reminder it saw |
| 6 | What does `keep-coding-instructions` do? | `false` by default for custom styles: the style then replaces Claude Code's software-engineering instructions. `true` keeps them and changes only how Claude talks | [Output styles](https://code.claude.com/docs/en/output-styles) |

_(unverified: whether the reminder also reaches forked sub-agents; the docs say a style applies to
the main conversation and forks, not to other sub-agents.)_
