<div align="center">

# offswitch

**See what your AI coding agents leave switched on. Then switch it off.**

A zero-dependency CLI that audits the default-on telemetry, error reports and background model calls
in Claude Code, Codex CLI and Gemini CLI, and turns them off with a backup and a one-command undo.

[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Node](https://img.shields.io/badge/node-20%2B-339933?logo=node.js&logoColor=white)](#requirements)
[![Dependencies](https://img.shields.io/badge/dependencies-0-blue)](package.json)
[![Network calls](https://img.shields.io/badge/network%20calls-0-6f42c1)](#trust)
[![Tests](https://img.shields.io/badge/tests-71%20passing-brightgreen)](VERIFICATION.md)

[Quick start](#quick-start) · [Features](#features) · [What it checks](#what-it-checks) · [How it works](#how-it-works) · [Trust](#trust) · [Limits](#limits) · [FAQ](#faq)

<br>

<img src="demo/demo.gif" width="760" alt="offswitch report card: grade F with 10 switches on, then grade A after apply">

</div>

---

With default settings, Claude Code 2.1.337, Codex CLI 0.149.1 and Gemini CLI 0.31.0 have **10 of these switches on** between them: grade **F**. `offswitch apply` turns all 10 off: grade **A**.

| Before | After |
|---|---|
| ![Before: grade F, 0 of 10 switches off](demo/before.png) | ![After: grade A, 10 of 10 switches off](demo/after.png) |

<sub>The count of 10 comes from an audit of one Mac on 2026-12-09. The recording and screenshots use a throwaway home folder with the same agent versions. What is real and what is staged: [VERIFICATION.md](VERIFICATION.md).</sub>

## Quick start

Needs Node 20 or newer. Nothing to install.

```bash
npx offswitch                    # read-only report card
npx offswitch apply --dry-run    # preview the exact diff
npx offswitch apply              # back up, then switch off
npx offswitch restore            # undo, byte for byte
```

## Features

### 📋 A report card per agent
Every switch is shown as `ON`, `OFF` or `CHECK`, with a grade from A to F. Also as JSON (`--json`) or markdown (`--md`).

### 🔌 One command to switch off
`apply` writes the setting the vendor documents, into each agent's own settings file. Your other keys, your comments, the key order and the file permissions stay exactly as they were.

### 🔍 The exact diff first
`apply --dry-run` prints the precise lines that would change and writes nothing. Values on neighbouring lines are hidden unless you pass `--no-redact`.

### ⏪ Backup and undo
Every file is backed up to `~/.offswitch/backups/` before it is touched. `restore` puts it back byte for byte, and refuses to overwrite a file you changed since, unless you pass `--force`.

### 🛡 Auto-update stays on
Updates carry security fixes. The three auto-update switches show as `ON *`, do not count in the grade, and are left alone unless you pass `--include-updates`.

### 🤖 Works as a check
The audit exits with code 1 while anything it can switch off is still on, and 0 when all of it is off. Use it in CI or in your dotfiles.

### 📚 Every switch has a source
All 17 switches live in [`data/switches.json`](data/switches.json), each with the vendor's documentation link, the date it was checked and the agent version it was checked against. List them with `npx offswitch switches`.

## What it checks

| Agent | Switch | What `apply` writes |
|---|---|---|
| Claude Code | Usage metrics | `DISABLE_TELEMETRY=1` in the `env` block of `~/.claude/settings.json` |
| Claude Code | Session quality surveys | nothing extra: off once usage metrics are off (else `CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY=1`) |
| Claude Code | Error reports | `DISABLE_ERROR_REPORTING=1` |
| Claude Code | `/feedback` and drafted bug reports | `DISABLE_FEEDBACK_COMMAND=1` |
| Claude Code | Prompt suggestions (background model call) | nothing extra: off once usage metrics are off (else `promptSuggestionEnabled: false`) |
| Claude Code | Session recap while away (background model call) | `awaySummaryEnabled: false` |
| Claude Code | Session-title generation (background model call) | `CLAUDE_CODE_DISABLE_TERMINAL_TITLE=1` |
| Claude Code | Background auto-update | left on unless you pass `--include-updates` |
| Codex CLI | Usage and health analytics | `[analytics] enabled = false` in `~/.codex/config.toml` |
| Codex CLI | `/feedback` uploads | `[feedback] enabled = false` |
| Codex CLI | Update check on startup | left on unless you pass `--include-updates` |
| Gemini CLI | Usage statistics | `privacy.usageStatisticsEnabled: false` in `~/.gemini/settings.json` |
| Gemini CLI | Automatic updates | left on unless you pass `--include-updates` |
| Claude Code, Codex CLI, Gemini CLI, Cursor | Training on your data, Privacy Mode | nothing: shown as `CHECK` with the official link |

A settings file it cannot parse is shown as `?` and left alone.

## How it works

```text
audit              read-only report card
  │
  ▼
apply --dry-run    the exact diff, nothing written
  │
  ▼
apply              1. plan the edit in memory
  │                2. check it changes only the intended keys
  │                3. back up each file
  │                4. write (temp file, then rename)
  │                5. read it back, record its hash
  ▼
restore            every file back, byte for byte
```

offswitch reads each agent's user settings file and your current shell environment. It writes only to the three settings files in the table above and to its own backup folder.

## Trust

A tool that edits your agent settings should prove its own claims. Each of these is a test in this repo:

- **No network calls.** A test traps every network API in Node, then runs every command.
- **It never opens your credential, token or session files.** A test records every file it opens.
- **It never edits your shell profile.** There is no flag for it.
- **Zero dependencies.** Nothing to audit except this repo.
- **Every switch has a source.** No source, no switch.

The test output, a real run, and the list of what was not verified are in [VERIFICATION.md](VERIFICATION.md).

## Limits

offswitch turns off the extras. It does not make an agent private.

1. **Prompts and code still go to the model provider.** That is the product.
2. **Training and privacy toggles live on the vendor's servers.** offswitch cannot read or change them. It shows them as `CHECK` with the official link, and never reports them as off.
3. **It writes the setting the vendor documents.** It does not capture traffic to prove the vendor honours it.
4. **It reads the user settings file and the current shell.** Managed, project and local settings files can override them, and are not checked.
5. **Cursor is a guide only.** offswitch finds it and points at the setting. It changes nothing there.

## FAQ

<details>
<summary><b>What stops working when I switch things off?</b></summary>
<br>

Three side effects. `apply` prints them before it asks to write.

1. Claude Code: turning off usage metrics also turns off feature-flag fetching, so `/ship`, `/steward`, `claude import`, synced skills and plugins, prompt suggestions and Claude-drafted feedback stop working.
2. Claude Code: turning off session-title generation stops the terminal tab title updating from the conversation, and turns off session status reports to the terminal.
3. Gemini CLI: needs a restart to pick up the change.
</details>

<details>
<summary><b>Will my agents still update?</b></summary>
<br>

Yes. Auto-update is left on by default, because updates carry security fixes. To turn it off as well:

```bash
npx offswitch apply --include-updates
```
</details>

<details>
<summary><b>Can I undo it?</b></summary>
<br>

Yes. `npx offswitch restore` puts every file back, byte for byte. `npx offswitch restore --list` shows the backups, and `--id <id>` picks one.
</details>

<details>
<summary><b>Can I limit it to one agent or one kind of switch?</b></summary>
<br>

```bash
npx offswitch --agent claude,codex --category telemetry,reports
```

Agents: `claude`, `codex`, `gemini`, `cursor`. Categories: `telemetry`, `reports`, `background`, `training`, `updates`.
</details>

<details>
<summary><b>Does it work on Linux or Windows?</b></summary>
<br>

Not tested yet. It is tested on macOS with Node 20, 22 and 25.
</details>

<details>
<summary><b>Was this built with AI?</b></summary>
<br>

Yes, with Claude Code: the tool that turns off Claude Code's telemetry was built with Claude Code. That is why every switch carries a source link, and why the safety claims are tests, not promises.
</details>

## Options

| Flag | What it does |
|---|---|
| `--dry-run` | `apply`, `restore`: show what would change, write nothing |
| `--yes`, `-y` | `apply`, `restore`: do not ask for confirmation |
| `--agent <names>` | `claude`, `codex`, `gemini`, `cursor` (comma separated) |
| `--category <names>` | `telemetry`, `reports`, `background`, `training`, `updates` |
| `--include-updates` | also count and turn off the auto-update switches |
| `--explain`, `-v` | audit: what each switch stops and does not stop |
| `--json` | machine-readable output |
| `--md` | audit: markdown report card |
| `--list`, `--id <id>` | `restore`: list backups, or pick one |
| `--force` | `restore`: overwrite files changed since the apply |
| `--no-redact` | `apply`: show full context lines in the diff |
| `--no-color`, `--color` | colour off / on |

## Contributing

These settings change often. Each switch is one entry in [`data/switches.json`](data/switches.json). To add or fix one, open a pull request with:

1. the exact key or variable, and the value
2. a link to the vendor's own documentation
3. the date you checked it, and the agent version you checked it against
4. one line on what it stops, and one line on what it does not stop

No source, no merge. Switches that could not be verified are listed in [DECISIONS.md](DECISIONS.md). Run the tests with `npm test`.

## Requirements

Node 20 or newer. Tested on macOS. Not yet tested on Linux or Windows.

## License

[MIT](LICENSE)
