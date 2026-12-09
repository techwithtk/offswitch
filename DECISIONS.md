# Decisions

Written 2026-12-08 for v0.1. Three parts: the name, what was cut, and what was left out
because it could not be verified.

## 1. Name: `offswitch` (fallback: `agent-offswitch`)

**Decided 2026-12-09: `offswitch`.** `package.json`, the CLI text, the README and the demo
already use it, so nothing had to change. The name was free on npm on that day.

Checked on 2026-12-08:

| Check | Command | Result |
|---|---|---|
| npm name | `npm view offswitch` | E404, not found: the name is free |
| npm look-alikes | `npm view off-switch`, `off_switch`, `off.switch`, `offswitch-cli` | all E404 |
| npm fallback | `npm view agent-offswitch` | E404: free |
| Your GitHub | `gh repo view techwithtk/offswitch`, `techwithtk/agent-offswitch` | neither exists: both free |
| Same name, other accounts | `gh search repos offswitch` | 12 results, highest 2 stars |

The other `offswitch` repositories are unrelated (a Raspberry Pi power script, an Android
game, a white-noise app). One is adjacent in wording: `fitzyracing1/offswitch`, 1 star,
"a latching AI off switch: the agent can only read it, a human resets it". Different job,
but someone searching may land on it.

Why `offswitch`: short, says what it does, and `npx offswitch` reads well. Risk: it is a
common word, so the GitHub search page for it is crowded with small repos. `agent-offswitch`
is unique everywhere and is the fallback. The folder is still called `agent-offswitch`.

If you ever switch to the fallback, change: `name` and `bin` in `package.json`, the `npx offswitch`
strings in `src/cli.js` and `src/render.js`, the README, and re-record the demo
(`npm run demo`).

## 2. Existing projects in this space

Searched on 2026-12-08. npm: `disable telemetry claude code`, `coding agent telemetry opt out`,
`ai agent telemetry audit`. GitHub: `claude telemetry`, `claude code privacy`,
`codex telemetry`, `agent telemetry disable` (and three longer queries that returned nothing).

No tool was found that audits several agents and switches the settings off. The closest:

| Project | Stars (2026-12-08) | What it is |
|---|---|---|
| [B1anYu/claude-telemetry-audit](https://github.com/B1anYu/claude-telemetry-audit) | 106 | A written reverse-engineering report (in Chinese) on what Claude Desktop, Claude Code 2.1.283 and Claude Android send. Not a tool. Last pushed 2026-10-06. |
| [datumbrain/claude-code-privacy-guard](https://github.com/datumbrain/claude-code-privacy-guard) | 28 | Claude Code plugin that blocks prompts containing secrets. Different job. |
| [Grenghis-Khan/claude-code-privacy-config](https://github.com/Grenghis-Khan/claude-code-privacy-config) | 5 | A setup guide for Claude Code privacy settings. Not a tool. |
| [foofork/claude-code-privacy-tools](https://github.com/foofork/claude-code-privacy-tools) | 0 | Shell scripts that set Claude Code privacy settings. Claude Code only, last pushed 2025-07-03. |

Two things to take from the first one. It shows the topic has an audience. And its README
says that switching telemetry off does not remove identifiers from the model requests
themselves. That claim was not checked here, but it is the reason the README and the card
say "switches left on", not "everything your agent sends".

No npm result was a competitor (the results were framework telemetry packages).

## 3. Scope decisions

1. **Zero runtime dependencies.** The JSON-with-comments editor and the TOML editor are
   written here (about 670 lines) so edits keep comments, order and formatting. The TOML
   editor handles the subset it needs and refuses to edit inline tables and arrays of
   tables rather than guess.
2. **Every edit is checked before it is written.** After an edit the file is parsed again
   and must equal the old content plus exactly the one change. If not, nothing is written.
3. **Auto-update is excluded by default.** Shown as `ON *`, not counted in the grade or
   the exit code, untouched by `apply`. `--include-updates` counts and changes it, and the
   output says that updates carry security fixes. `--category updates` alone is not enough.
4. **Shell profiles are never edited. There is no flag for it.** The first design allowed it
   behind a flag. It was not needed: every switch that `apply` sets has a home in the
   agent's own settings file.
5. **`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is detected but never written.** It also
   turns off auto-update, which would break decision 3.
6. **`apply` asks before writing.** It prints the plan, the side effects and the diff,
   then asks. `--yes` skips the question. With no terminal and no `--yes` it refuses.
7. **Dry-run diffs hide secret-looking values** on unchanged context lines (`[hidden]`).
   `--no-redact` shows them.
8. **Backups** live in `~/.offswitch/backups/<timestamp>/`, folder mode 0700, files 0600.
   `restore` refuses to overwrite a file that changed after the apply unless `--force`,
   and keeps what it replaced.
9. **Grade:** A when all counted switches are off, then B from 75%, C from 50%, D from 25%,
   F below. Manual (vendor-side) items are never counted.
10. **Exit codes:** 0 clean, 1 something still on or unknown, 2 usage or error.
11. **Only the user-level settings file and the current shell are read.** Managed,
    project and local settings, Codex profiles and desktop-app environments can override
    them. Reading those is left for a later version. `offswitch --explain` prints this limit
    under each agent.
12. **Version numbers come from the install path only.** No agent is ever executed.
13. **Node 20 or newer.** Tested on 20.20.0, 22.22.0 and 25.7.0. Node 18 was not available
    to test, so it is not claimed.
14. **macOS only is tested.** The code has Windows path handling for binaries, but nothing
    was run on Windows or Linux.

## 4. Left out because it could not be verified

1. **`DISABLE_NON_ESSENTIAL_MODEL_CALLS` (Claude Code).** Widely repeated online. It is not
   in the current Claude Code documentation and the name does not appear in the installed
   2.1.337 binary. Left out.
2. **A switch for background model calls in Codex CLI.** None found in the docs.
3. **A switch for error or crash reports in Gemini CLI,** and one for its background model
   calls. None found in the docs or the 0.31.0 settings schema.
4. **Other updaters for Codex CLI.** `check_for_update_on_startup` is documented. Whether
   Homebrew, npm or the desktop app update Codex separately was not checked.
5. **Any local Cursor switch,** including a telemetry toggle. Cursor is guide-only.
6. **Grok Build terminal settings** (`GROK_DISABLE_AUTOUPDATER`, `[cli] auto_update`). They
   appear in the documentation that cursor.com/docs redirected to on 2026-12-08, but there
   was no installed copy to check them against.
7. **opencode, Aider, GitHub Copilot CLI and others.** Not researched for v0.1.

## 5. Left out on purpose

1. **OpenTelemetry export settings** (Claude Code, Codex `[otel]`, Gemini `telemetry.*`).
   They are off unless you turn them on, and they send to a collector you choose.
2. **`skipWebFetchPreflight` (Claude Code).** It removes a safety check rather than a
   report. Not a privacy switch.
3. **Plugin and marketplace auto-install.** A different subject from telemetry.
