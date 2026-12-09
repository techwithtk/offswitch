# Verification

Run on 2026-12-08 on one machine: macOS 27.2.1 (Darwin, arm64).
Everything in a code block below is pasted program output, not retyped.

**Short version**

| Check | Result |
|---|---|
| Automated tests, Node 25.7.0 | 71 pass, 0 fail |
| Automated tests, Node 22.22.0 | 71 pass, 0 fail |
| Automated tests, Node 20.20.0 | 71 pass, 0 fail |
| Real audit on this Mac (read-only) | ran, exit code 1 (switches are on), grade F |
| Real `apply --dry-run` on this Mac | ran, exit code 0, wrote nothing |
| Real settings files before and after | sha256 identical |
| Real `apply` (writing) on this Mac | **not run**, on purpose |
| Whether the agents really stop sending data once a switch is set | **not verified** (see section 6) |

## 1. Automated tests

Command: `npm test` (which runs `node --test`). Every end-to-end test builds a throwaway
home directory under the system temp folder, points `HOME` at it and runs the real CLI
in a child process. No test touches the real home directory.

Where each required check lives:

| Required check | Test (file: name) |
|---|---|
| Detection | `test/cli.test.js`: the four `detection: ...` tests |
| Audit output | `test/cli.test.js`: the eight `audit: ...` tests |
| Apply | `apply: turns everything off, audit then passes with grade A` |
| Dry-run diff | `apply --dry-run: prints the exact diff and writes nothing`, `apply --dry-run: the diff is the real change` |
| Backup | `apply: makes a private backup first and keeps file permissions` |
| Restore round trip, byte-identical | `restore: round trip gives byte-identical files` (sha256 of every file in the home before and after) |
| Unknown keys preserved | `apply: unknown keys, order and comments are preserved` |
| No network | `test/safety.test.js`: `no network calls and no child processes, across every command`, plus the control test and the source scan below it |
| Never opens credential files | `credential, token, session and history files are never opened` |
| Never edits shell profiles | `only the three settings files and the backup folder ever change`, `there is no code path that edits a shell profile` |
| Auto-update needs an explicit flag | `auto-update is left on by default and needs --include-updates` |
| Report card fits the terminal | `report card: no line runs past the terminal width` (72, 80, 100 and 120 columns; a line that is only a link is exempt, because links are never broken) |

### How the no-network test works, and its limit

1. `testkit/guard.js` is preloaded into the CLI process. It replaces every Node entry point
   for network use (`net`, `tls`, `http`, `https`, `http2`, `dns`, `dgram`, `fetch`,
   `WebSocket`, `EventSource`) and for starting programs (`child_process`) with a function
   that records the attempt and throws.
2. The test runs all 20 command lines (audit in every format, apply, restore, switches, help) and
   asserts zero recorded attempts.
3. A control test makes nine real attempts under the same guard and asserts all nine are
   caught, so an empty log means something.
4. A scan asserts the source only loads `fs`, `path`, `os`, `crypto` and `readline`, and
   that `package.json` has zero dependencies and no install scripts.

Limit: this is a check inside Node, not a packet capture at the operating-system level.
With zero dependencies and no native code there is no other route out of the process that
I know of, but no packet capture was run.

### How the credential test works, and its limit

The same preload records every file the process opens, reads, writes, lists, renames or
deletes. The test asserts each one is the tool's own code, one of the three settings files
(or its temp file), or inside `~/.offswitch/`. The fixture home contains 12 decoys
(`.credentials.json`, `auth.json`, `oauth_creds.json`, `.env`, session and history files,
four shell profiles) and none may appear.

Limit: existence checks (`stat`, `exists`, `realpath`) are not recorded. Detection does use
those on `~/.claude`, `~/.codex`, `~/.gemini`, `~/.cursor`, the Cursor app paths and each
folder on `PATH`. It reads no content from them.

### Full output (Node 25.7.0)

```text
✔ detection: only installed agents are reported (120.552ms)
✔ detection: nothing installed gives exit 0 and says so (55.901583ms)
✔ detection: a config folder without a binary on PATH still counts (57.197541ms)
✔ detection: version is read from the install path, without running the agent (59.440333ms)
✔ audit: default install is grade F, exit code 1 (120.451ms)
✔ audit: reads switches that are already off (61.50625ms)
✔ audit: environment variables follow each vendor rule (290.645917ms)
✔ audit: the env block in settings.json wins over the shell (62.957792ms)
✔ audit: a forced-on override is reported as on (69.084792ms)
✔ audit: --json, --md and --explain outputs (189.842208ms)
✔ audit: Cursor is detect-and-guide only (115.753583ms)
✔ audit: a settings file that cannot be parsed is UNKNOWN and is never edited (133.034167ms)
✔ apply --dry-run: prints the exact diff and writes nothing (65.63775ms)
✔ apply --dry-run: the diff is the real change (156.426917ms)
✔ apply --dry-run: secrets next to the change are hidden unless --no-redact (124.786125ms)
✔ apply: turns everything off, audit then passes with grade A (159.052958ms)
✔ apply: unknown keys, order and comments are preserved (105.843375ms)
✔ apply: makes a private backup first and keeps file permissions (82.872375ms)
✔ restore: round trip gives byte-identical files (270.043042ms)
✔ restore: a file that did not exist before is removed again (180.023125ms)
✔ restore: refuses to overwrite a file changed after the apply, unless --force (264.346083ms)
✔ restore: --list, --id and "nothing to restore" (541.462708ms)
✔ report card: no line runs past the terminal width (125.274917ms)
✔ auto-update is left on by default and needs --include-updates (473.199541ms)
✔ selection: --agent limits which files are touched (201.339084ms)
✔ selection: --category limits which switches are set (155.817458ms)
✔ apply is idempotent: a second run changes nothing and makes no new backup (179.163958ms)
✔ apply refuses to write without --yes when there is no terminal (73.561ms)
✔ apply asks before writing on a terminal: "n" writes nothing, "y" writes (40.847083ms)
✔ apply keeps a symlinked settings file a symlink (dotfiles setups) (177.37725ms)
✔ config folder overrides are honoured: CLAUDE_CONFIG_DIR, CODEX_HOME, GEMINI_CLI_HOME (171.945791ms)
✔ an override that keeps a switch on is reported, not silently "fixed" (79.187667ms)
✔ usage errors exit 2 (343.096291ms)
✔ replaces only the value of an existing key (0.919584ms)
✔ adds a key to an existing nested object and keeps every other byte (0.127875ms)
✔ creates the missing parent objects (0.059292ms)
✔ handles an empty file, an empty object and an empty nested object (0.675166ms)
✔ keeps tabs, 4-space indentation and CRLF line endings (0.076167ms)
✔ edits single-line objects without reflowing them (0.063042ms)
✔ keeps comments and trailing commas (Gemini settings allow them) (0.134ms)
✔ does not confuse braces, quotes and slashes inside strings (0.068708ms)
✔ refuses when a parent exists but is not an object (0.215125ms)
✔ rejects broken JSON instead of guessing (0.125709ms)
✔ get reads nested values and reports missing ones (0.074209ms)
✔ no network calls and no child processes, across every command (1689.6635ms)
✔ control: the trap used above really does catch network and process use (75.3855ms)
✔ the source has no network or process code at all (1.318625ms)
✔ credential, token, session and history files are never opened (1831.197458ms)
✔ secret values never appear in any output (1340.323083ms)
✔ only the three settings files and the backup folder ever change (187.172958ms)
✔ there is no code path that edits a shell profile (61.877542ms)
✔ file guard: refuses credential-looking names even if someone allows them (2.600208ms)
✔ file guard: refuses any path that was not explicitly allowed (5.319709ms)
✔ data file: every switch is complete and sourced (0.36325ms)
✔ data file: each switch is ON by default and OFF after its own edit (1.463791ms)
✔ data file: manual switches are never reported as off or on (213.694041ms)
✔ appends a new table at the end and leaves the rest byte-identical (1.043834ms)
✔ adds a key under an existing table header (0.079583ms)
✔ replaces an existing value and keeps its trailing comment (0.054125ms)
✔ puts a root-level key before the first table, after the other root keys (0.674916ms)
✔ root-level key in a file that starts with a table (0.083375ms)
✔ does not mistake a key in another table for the root key (0.079084ms)
✔ reads and writes dotted keys (0.084167ms)
✔ reads inline tables but refuses to edit them (0.307167ms)
✔ refuses arrays of tables (0.083708ms)
✔ is not fooled by brackets, hashes and equals signs inside strings and arrays (0.137084ms)
✔ keeps CRLF line endings (0.062958ms)
✔ handles a file with no trailing newline and an empty file (0.051958ms)
✔ quoted table names with dots, slashes and spaces are kept apart (0.106125ms)
✔ fingerprint shows that an edit touched exactly one key (0.100292ms)
✔ rejects broken TOML instead of guessing (0.256167ms)
ℹ tests 71
ℹ suites 0
ℹ pass 71
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 5487.853125
```

### Node 22.22.0 (last lines)

```text
# tests 71
# suites 0
# pass 71
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 5082.456166
```

### Node 20.20.0 (last lines)

```text
# tests 71
# suites 0
# pass 71
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 3280.779208
```

## 2. Real run on this machine (read-only)

The two audits in 2a and 2b and the test output in section 1 were run again on 2026-12-09,
after the report-card layout was fixed for 80-column terminals. The dry run in 2c is from
2026-12-08; that code did not change. Both settings files had the same sha256 before and
after the 2026-12-09 runs.

Note for publishing: this section describes the author's own machine. Delete it before
publishing if you would rather not show that.

### 2a. Audit from a clean environment

Command: `env -i HOME="$HOME" PATH="$PATH" node bin/offswitch.js --no-color`
Exit code: 1 (non-zero because switches are still on).

```text

  offswitch 0.1.0                                        what your coding agents leave switched on

  ┌───────┐
  │   F   │   0 of 10 switches off · 10 still on
  └───────┘   4 to check by hand · 3 auto-update switches left on by design

  Claude Code 2.1.337                                                      ~/.claude/settings.json
  ────────────────────────────────────────────────────────────────────────────────────────────────
    ON     Telemetry  Usage metrics                    
    ON     Telemetry  Session quality surveys          
    ON     Reports    Error reports                    
    ON     Reports    /feedback and drafted bug reports
    ON     Background Prompt suggestions               
    ON     Background Session recap while away         
    ON     Background Session-title generation         
   CHECK   Training   Model training on your data        claude.ai/settings/data-privacy-controls
   ON *    Updates    Background auto-update             left on: updates carry security fixes

  Codex CLI 0.149.1                                                           ~/.codex/config.toml
  ────────────────────────────────────────────────────────────────────────────────────────────────
    ON     Telemetry  Usage and health analytics       
    ON     Reports    /feedback uploads                
   CHECK   Training   Model training on your data        ChatGPT > Settings > Data controls
   ON *    Updates    Update check on startup            left on: updates carry security fixes

  Gemini CLI 0.31.0                                                        ~/.gemini/settings.json
  ────────────────────────────────────────────────────────────────────────────────────────────────
    ON     Telemetry  Usage statistics                 
   CHECK   Training   Data use for service improvement   run /privacy inside gemini
   ON *    Updates    Automatic updates                  left on: updates carry security fixes

  Cursor                                                                                guide only
  ────────────────────────────────────────────────────────────────────────────────────────────────
   CHECK   Training   Privacy Mode (training on code)    Settings > General > Privacy Mode

  Turn them off:  npx offswitch apply      preview first: npx offswitch apply --dry-run
  CHECK = a setting on the vendor's side. See each with: npx offswitch --explain
  ON *  = auto-update, left on: updates carry security fixes. To include it: --include-updates
```

### 2b. Audit from inside the Claude desktop app session

Command: `node bin/offswitch.js --no-color`. Exit code: 1.
Two rows differ from 2a because the desktop app exports `DISABLE_AUTOUPDATER=1` and
`CLAUDE_CODE_DISABLE_TERMINAL_TITLE=1` into the sessions it starts. offswitch reports
them as coming from the shell, not from the settings file. A normal terminal gives 2a.

```text

  offswitch 0.1.0                                        what your coding agents leave switched on

  ┌───────┐
  │   F   │   1 of 10 switches off · 9 still on
  └───────┘   4 to check by hand · 2 auto-update switches left on by design

  Claude Code 2.1.337                                                      ~/.claude/settings.json
  ────────────────────────────────────────────────────────────────────────────────────────────────
    ON     Telemetry  Usage metrics                    
    ON     Telemetry  Session quality surveys          
    ON     Reports    Error reports                    
    ON     Reports    /feedback and drafted bug reports
    ON     Background Prompt suggestions               
    ON     Background Session recap while away         
    OFF    Background Session-title generation         
           CLAUDE_CODE_DISABLE_TERMINAL_TITLE=1 (this shell only)
   CHECK   Training   Model training on your data        claude.ai/settings/data-privacy-controls
    OFF    Updates    Background auto-update             DISABLE_AUTOUPDATER=1 (this shell only)

  Codex CLI 0.149.1                                                           ~/.codex/config.toml
  ────────────────────────────────────────────────────────────────────────────────────────────────
    ON     Telemetry  Usage and health analytics       
    ON     Reports    /feedback uploads                
   CHECK   Training   Model training on your data        ChatGPT > Settings > Data controls
   ON *    Updates    Update check on startup            left on: updates carry security fixes

  Gemini CLI 0.31.0                                                        ~/.gemini/settings.json
  ────────────────────────────────────────────────────────────────────────────────────────────────
    ON     Telemetry  Usage statistics                 
   CHECK   Training   Data use for service improvement   run /privacy inside gemini
   ON *    Updates    Automatic updates                  left on: updates carry security fixes

  Cursor                                                                                guide only
  ────────────────────────────────────────────────────────────────────────────────────────────────
   CHECK   Training   Privacy Mode (training on code)    Settings > General > Privacy Mode

  Turn them off:  npx offswitch apply      preview first: npx offswitch apply --dry-run
  CHECK = a setting on the vendor's side. See each with: npx offswitch --explain
  ON *  = auto-update, left on: updates carry security fixes. To include it: --include-updates
```

### 2c. Dry run (nothing written)

Command: `env -i HOME="$HOME" PATH="$PATH" node bin/offswitch.js apply --dry-run --no-color`
Exit code: 0. One real value next to the change was hidden by the
redaction (`[hidden]` below).

```text

  offswitch apply  (dry run: nothing will be written)

  ~/.claude/settings.json  5 switches to turn off
    ✓ Usage metrics  DISABLE_TELEMETRY=1 in the env block of settings.json
        Side effect: Also turns off feature-flag fetching, so /ship, /steward, claude import,
        synced skills and plugins, prompt suggestions and Claude-drafted feedback stop working.
        Remote Control still works on v2.1.283+ unless your organization requires Trusted Devices.
    ✓ Error reports  DISABLE_ERROR_REPORTING=1 in the env block of settings.json
    ✓ /feedback and drafted bug reports  DISABLE_FEEDBACK_COMMAND=1 in the env block of settings.json
    ✓ Session recap while away  awaySummaryEnabled: false in settings.json
    ✓ Session-title generation  CLAUDE_CODE_DISABLE_TERMINAL_TITLE=1 in the env block of settings.json
        Side effect: Your terminal tab title no longer updates from the conversation, and session
        status reports to the terminal turn off.

    --- ~/.claude/settings.json
    +++ ~/.claude/settings.json (after offswitch)
    @@ -106,4 +106,11 @@
         ]
       },
    -  "model": "opus"
    +  "model": "opus",
    +  "env": {
    +    "DISABLE_TELEMETRY": "1",
    +    "DISABLE_ERROR_REPORTING": "1",
    +    "DISABLE_FEEDBACK_COMMAND": "1",
    +    "CLAUDE_CODE_DISABLE_TERMINAL_TITLE": "1"
    +  },
    +  "awaySummaryEnabled": false
     }

  ~/.codex/config.toml  2 switches to turn off
    ✓ Usage and health analytics  [analytics] enabled = false in config.toml
    ✓ /feedback uploads  [feedback] enabled = false in config.toml

    --- ~/.codex/config.toml
    +++ ~/.codex/config.toml (after offswitch)
    @@ -193,2 +193,8 @@
     [shell_environment_policy.set]
     NODE_REPL_TRUSTED_BROWSER_CLIENT_SHA256S = [hidden]
    +
    +[analytics]
    +enabled = false
    +
    +[feedback]
    +enabled = false

  ~/.gemini/settings.json  (new file)  1 switch to turn off
    ✓ Usage statistics  privacy.usageStatisticsEnabled: false in settings.json
        Side effect: Needs a restart of Gemini CLI.

    --- ~/.gemini/settings.json
    +++ ~/.gemini/settings.json (after offswitch)
    @@ -0,0 +1,5 @@
    +{
    +  "privacy": {
    +    "usageStatisticsEnabled": false
    +  }
    +}

  Auto-update left on (Claude Code, Codex CLI, Gemini CLI)
    Turning off updates delays security fixes, so offswitch does not do it unless you ask. To
    include these switches, add --include-updates.

  Check by hand  (settings on the vendor's side; offswitch cannot read or change them)
    Claude Code: Model training on your data
      Open the link while signed in and turn off the model-improvement setting.
      https://claude.ai/settings/data-privacy-controls
    Codex CLI: Model training on your data
      In ChatGPT open Settings, then Data controls, and turn off "Improve the model for
      everyone".
      https://help.openai.com/en/articles/7730893-data-controls-in-chatgpt
    Gemini CLI: Data use for service improvement
      Start gemini, run /privacy, and choose not to consent to data collection for service
      improvement.
      https://github.com/google-gemini/gemini-cli/blob/main/docs/reference/commands.md
    Cursor: Privacy Mode (training on code)
      Open Settings with Cmd+Shift+J (Ctrl+Shift+J), click General, and turn Privacy Mode on.
      https://cursor.com/data-use

  Dry run: nothing was written. Run without --dry-run to apply.
```

### 2d. Proof that nothing changed

sha256, size and modification time of the three real settings files, taken before 2a and
after 2c. The two listings are identical (`diff` printed nothing).

Before:

```text
d0c39fc11646131d675e8a11919010af840b05da52fd8d5048d6942a2ea0aed6  4496 bytes, modified 2026-11-30 06:34:13  ~/.claude/settings.json
169c9207081c1fbb4bd4a52e15368ef7ccef9382bc270deccc2844becff823a9  6704 bytes, modified 2026-12-08 04:29:38  ~/.codex/config.toml
(does not exist)  ~/.gemini/settings.json
(does not exist)  ~/.offswitch
```

After:

```text
d0c39fc11646131d675e8a11919010af840b05da52fd8d5048d6942a2ea0aed6  4496 bytes, modified 2026-11-30 06:34:13  ~/.claude/settings.json
169c9207081c1fbb4bd4a52e15368ef7ccef9382bc270deccc2844becff823a9  6704 bytes, modified 2026-12-08 04:29:38  ~/.codex/config.toml
(does not exist)  ~/.gemini/settings.json
(does not exist)  ~/.offswitch
```

Disclosure: besides the dry run, I ran `apply` once **without** `--yes` and with no
terminal attached, to confirm the refusal on the real machine. It printed
`offswitch: not writing without confirmation` and exited 2. The hashes above were taken
after that run, so nothing was written. The test plan said dry-run only, so this is flagged
here rather than left out. A real, writing `apply` was never run on this machine.

## 3. Packaging check (local only)

`npm pack` built `offswitch-0.1.0.tgz` (27.6 kB, before the README existed). It was installed
with `npm install --offline` into a scratch folder with an empty `HOME`, and
`npx --offline offswitch` ran from there and printed a report card. With the README added,
`npm pack --dry-run` lists 15 files: `bin/`, `src/`, `data/`, `README.md`, `LICENSE` and
`package.json`. Tests, the demo and these notes are not in the package.
Nothing was published. `npx offswitch` from the public registry cannot work until the
package is published.

## 4. Demo asset

Files: `demo/demo.gif` (21 s), `demo/demo.mp4`, `demo/before.png`, `demo/after.png`.
Made with VHS 0.12.1 (free, open source). Rebuild with:

```bash
npm run demo
```

What is real: the output is the real output of this code. What is staged:

1. The home directory is a throwaway one built by `demo/build-demo.js`, with fake agent
   binaries at paths that carry the same version numbers as this machine's real installs
   (Claude Code 2.1.337, Codex CLI 0.149.1, Gemini CLI 0.31.0) and an empty `~/.cursor`.
2. `npx` in the recording is a two-line shim that runs this checkout, because the package
   is not on npm yet.
3. The recording starts from an empty environment, so nothing exported by the recording
   machine shows up.

## 5. Where each switch comes from

All 17 entries of `data/switches.json`, checked on 2026-12-08. "Found in the installed
binary" means the exact setting name was found as a string inside the installed program
on this machine. It does not mean the program was run with the setting.

| Switch | How it is set | Kind | Version checked | How it was checked | Source |
|---|---|---|---|---|---|
| `claude-code.telemetry` | DISABLE_TELEMETRY=1 in the env block of settings.json | apply sets it | 2.1.337 | official docs; name found in the installed 2.1.337 binary | https://code.claude.com/docs/en/data-usage#telemetry-services , https://code.claude.com/docs/en/env-vars#features-that-need-feature-flag-fetching |
| `claude-code.surveys` | CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY=1 in the env block of settings.json | apply sets it | 2.1.337 | official docs; name found in the installed 2.1.337 binary | https://code.claude.com/docs/en/data-usage#session-quality-surveys |
| `claude-code.error-reports` | DISABLE_ERROR_REPORTING=1 in the env block of settings.json | apply sets it | 2.1.337 | official docs; name found in the installed 2.1.337 binary | https://code.claude.com/docs/en/data-usage#telemetry-services |
| `claude-code.feedback` | DISABLE_FEEDBACK_COMMAND=1 in the env block of settings.json | apply sets it | 2.1.337 | official docs; name found in the installed 2.1.337 binary | https://code.claude.com/docs/en/env-vars , https://code.claude.com/docs/en/tools-reference#sendfeedback-tool-behavior |
| `claude-code.prompt-suggestions` | promptSuggestionEnabled: false in settings.json | apply sets it | 2.1.337 | official docs; key found in the installed 2.1.337 binary | https://code.claude.com/docs/en/settings-reference#promptsuggestionenabled , https://code.claude.com/docs/en/interactive-mode#prompt-suggestions |
| `claude-code.session-recap` | awaySummaryEnabled: false in settings.json | apply sets it | 2.1.337 | official docs; key found in the installed 2.1.337 binary | https://code.claude.com/docs/en/settings-reference#awaysummaryenabled , https://code.claude.com/docs/en/interactive-mode#session-recap |
| `claude-code.session-title` | CLAUDE_CODE_DISABLE_TERMINAL_TITLE=1 in the env block of settings.json | apply sets it | 2.1.337 | official docs; name found in the installed 2.1.337 binary | https://code.claude.com/docs/en/env-vars |
| `claude-code.training` | account setting on claude.ai (not a local file) | manual (vendor side) | n/a | official docs; the setting is on Anthropic's servers and cannot be read locally | https://code.claude.com/docs/en/data-usage#data-training-policy |
| `claude-code.auto-update` | DISABLE_AUTOUPDATER=1 in the env block of settings.json | apply sets it | 2.1.337 | official docs; name found in the installed 2.1.337 binary | https://code.claude.com/docs/en/setup#auto-updates , https://code.claude.com/docs/en/env-vars |
| `codex.analytics` | [analytics] enabled = false in config.toml | apply sets it | 0.149.1 | official docs; key found in the installed 0.149.1 binary | https://developers.openai.com/codex/config-advanced#metrics , https://developers.openai.com/codex/config-reference |
| `codex.feedback` | [feedback] enabled = false in config.toml | apply sets it | 0.149.1 | official docs; key found in the installed 0.149.1 binary | https://developers.openai.com/codex/config-advanced#feedback-controls , https://developers.openai.com/codex/config-reference |
| `codex.training` | account setting in ChatGPT (not a local file) | manual (vendor side) | n/a | official help-center article; the setting is on OpenAI's servers and cannot be read locally | https://help.openai.com/en/articles/5722486-how-your-data-is-used-to-improve-model-performance |
| `codex.update-check` | check_for_update_on_startup = false in config.toml | apply sets it | 0.149.1 | official docs; key found in the installed 0.149.1 binary | https://developers.openai.com/codex/config-reference |
| `gemini-cli.usage-statistics` | privacy.usageStatisticsEnabled: false in settings.json | apply sets it | 0.31.0 | official docs; key found in the settings schema of the installed 0.31.0 package | https://github.com/google-gemini/gemini-cli/blob/main/docs/reference/configuration.md#usage-statistics |
| `gemini-cli.training` | /privacy command inside Gemini CLI (not a local file) | manual (vendor side) | n/a | official docs; the choice is stored with your Google account and cannot be read locally | https://github.com/google-gemini/gemini-cli/blob/main/docs/resources/tos-privacy.md |
| `gemini-cli.auto-update` | general.enableAutoUpdate: false in settings.json | apply sets it | 0.31.0 | official docs; key and its use read in the installed 0.31.0 package (handleAutoUpdate.js) | https://github.com/google-gemini/gemini-cli/blob/main/docs/reference/configuration.md |
| `cursor.privacy-mode` | setting inside the app (not a local file offswitch reads) | manual (vendor side) | n/a | official data-use page and help page; not checked against an installed copy | https://cursor.com/data-use , https://docs.grok.com/build/agents-window/help/security-and-privacy/privacy |

## 6. Not verified

1. **That the agents stop sending anything.** offswitch sets the setting each vendor
   documents. No traffic was captured before or after. Whether the vendor's program
   honours its own setting is the vendor's claim, not something tested here.
2. **A real `apply` on real agents.** On purpose, `apply` only ran against fixture
   homes. No real Claude Code, Codex CLI or Gemini CLI session has been started with a
   settings file edited by offswitch. The setting names are confirmed in the docs and in
   the installed copies; the agents' reaction to the edited files is not.
3. **Anything set on the vendor's servers.** Training and privacy toggles (4 entries) are
   reported as CHECK with the official link. Their state cannot be read locally.
4. **Settings that override the user file.** Managed, project and local settings files,
   Codex profiles and the environment a desktop app builds can override what offswitch
   reads. They are not checked, so an ON or OFF is true for the user settings file and the
   current shell only.
5. **Cursor.** Guide only. No local Cursor switch was verified, and the guide was not
   checked against an installed copy. On 2026-12-08 cursor.com/docs redirected to
   docs.grok.com/build.
6. **Other platforms.** Not run on Linux or Windows, or on Node 18.
7. **Newer agent versions.** Each switch was checked against one version. offswitch prints
   a note when the installed version is newer, but cannot know if a setting was renamed.
8. **Known small inaccuracy.** If a settings file cannot be parsed, its auto-update switch
   is counted under "left on" in the summary line although its row shows `?`.
