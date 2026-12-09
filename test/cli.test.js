'use strict';
// End-to-end tests. Every test builds a throwaway home directory, points
// HOME at it and runs the real CLI in a child process.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PassThrough } = require('stream');
const { makeHome, snapshot, changedPaths, CLAUDE_SETTINGS, CODEX_CONFIG } = require('../testkit/fixture');
const jsonc = require('../src/jsonc');
const toml = require('../src/toml');
const { run } = require('../src/cli');

function states(data) {
  const out = {};
  for (const a of data.agents) for (const s of a.switches) out[s.id] = s.state;
  return out;
}

test('detection: only installed agents are reported', (t) => {
  const h = makeHome({ agents: ['codex'], secrets: false });
  t.after(h.cleanup);
  const { data } = h.json([]);
  const detected = data.agents.filter((a) => a.detected).map((a) => a.id);
  assert.deepEqual(detected, ['codex']);
  const text = h.run([]).stdout;
  assert.match(text, /Codex CLI/);
  assert.match(text, /Not found on this machine: Claude Code, Gemini CLI, Cursor/);
});

test('detection: nothing installed gives exit 0 and says so', (t) => {
  const h = makeHome({ agents: [], secrets: false });
  t.after(h.cleanup);
  const r = h.run([]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /No supported coding agent was found/);
});

test('detection: a config folder without a binary on PATH still counts', (t) => {
  const h = makeHome({ agents: [], secrets: false });
  t.after(h.cleanup);
  fs.mkdirSync(path.join(h.home, '.gemini'));
  const { data } = h.json([]);
  assert.deepEqual(data.agents.filter((a) => a.detected).map((a) => a.id), ['gemini-cli']);
});

test('detection: version is read from the install path, without running the agent', (t) => {
  const h = makeHome({ agents: [], secrets: false });
  t.after(h.cleanup);
  const real = path.join(h.root, 'share', 'claude', 'versions', '9.8.7');
  fs.mkdirSync(path.dirname(real), { recursive: true });
  fs.writeFileSync(real, '#!/bin/sh\nexit 99\n', { mode: 0o755 });
  fs.symlinkSync(real, path.join(h.binDir, 'claude'));
  const { data } = h.json([]);
  const claude = data.agents.find((a) => a.id === 'claude-code');
  assert.equal(claude.version, '9.8.7');
  assert.equal(claude.newerThanVerified, true);
});

test('audit: default install is grade F, exit code 1', (t) => {
  const h = makeHome();
  t.after(h.cleanup);
  const r = h.json([]);
  assert.equal(r.status, 1);
  assert.equal(r.data.grade, 'F');
  assert.deepEqual(r.data.summary, { on: 10, off: 0, unknown: 0, manual: 3, updatesOn: 3, updatesOff: 0 });
  const s = states(r.data);
  assert.equal(s['claude-code.telemetry'], 'on');
  assert.equal(s['codex.analytics'], 'on');
  assert.equal(s['gemini-cli.usage-statistics'], 'on');
  assert.equal(s['claude-code.training'], 'manual');
  const text = h.run([]).stdout;
  assert.match(text, /│\s+F\s+│\s+0 of 10 switches off · 10 still on/);
  assert.match(text, /npx offswitch apply/);
});

test('audit: reads switches that are already off', (t) => {
  const h = makeHome({
    claude: '{ "env": { "DISABLE_TELEMETRY": "1" }, "awaySummaryEnabled": false }',
    codex: '[analytics]\nenabled = false\n',
    gemini: '{ "privacy": { "usageStatisticsEnabled": false } }',
  });
  t.after(h.cleanup);
  const { data } = h.json([]);
  const s = states(data);
  assert.equal(s['claude-code.telemetry'], 'off');
  assert.equal(s['claude-code.surveys'], 'off', 'surveys are off when telemetry is off');
  assert.equal(s['claude-code.prompt-suggestions'], 'off', 'suggestions need telemetry');
  assert.equal(s['claude-code.session-recap'], 'off');
  assert.equal(s['claude-code.error-reports'], 'on');
  assert.equal(s['codex.analytics'], 'off');
  assert.equal(s['codex.feedback'], 'on');
  assert.equal(s['gemini-cli.usage-statistics'], 'off');
});

test('audit: environment variables follow each vendor rule', (t) => {
  const h = makeHome({ agents: ['claude'], claude: '{}' });
  t.after(h.cleanup);
  // "any non-empty value" variables: 0 still switches telemetry off.
  assert.equal(states(h.json([], { env: { DISABLE_TELEMETRY: '0' } }).data)['claude-code.telemetry'], 'off');
  // DO_NOT_TRACK is a normal boolean: 0 leaves telemetry on, 1 turns it off.
  assert.equal(states(h.json([], { env: { DO_NOT_TRACK: '0' } }).data)['claude-code.telemetry'], 'on');
  assert.equal(states(h.json([], { env: { DO_NOT_TRACK: '1' } }).data)['claude-code.telemetry'], 'off');
  // The umbrella variable covers telemetry, error reports, feedback and updates.
  const all = states(h.json([], { env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } }).data);
  assert.equal(all['claude-code.telemetry'], 'off');
  assert.equal(all['claude-code.error-reports'], 'off');
  assert.equal(all['claude-code.feedback'], 'off');
  assert.equal(all['claude-code.auto-update'], 'off');
  assert.equal(all['claude-code.session-recap'], 'on', 'recap is not network "traffic" and stays on');
  // A shell variable is labelled as such.
  const d = h.json([], { env: { DISABLE_ERROR_REPORTING: '1' } }).data;
  const row = d.agents[0].switches.find((x) => x.id === 'claude-code.error-reports');
  assert.equal(row.source, 'shell');
  assert.match(row.why, /this shell only/);
});

test('audit: the env block in settings.json wins over the shell', (t) => {
  const h = makeHome({ agents: ['claude'], claude: '{ "env": { "DISABLE_TELEMETRY": "" } }' });
  t.after(h.cleanup);
  // Empty string in settings cancels the shell export (per the settings reference).
  assert.equal(states(h.json([], { env: { DISABLE_TELEMETRY: '1' } }).data)['claude-code.telemetry'], 'on');
});

test('audit: a forced-on override is reported as on', (t) => {
  const h = makeHome({ agents: ['claude'], claude: '{ "promptSuggestionEnabled": false, "awaySummaryEnabled": false }' });
  t.after(h.cleanup);
  const s = states(h.json([], { env: { CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: '1', CLAUDE_CODE_ENABLE_AWAY_SUMMARY: '1' } }).data);
  assert.equal(s['claude-code.prompt-suggestions'], 'on');
  assert.equal(s['claude-code.session-recap'], 'on');
});

test('audit: --json, --md and --explain outputs', (t) => {
  const h = makeHome({ agents: ['claude', 'codex', 'gemini', 'cursor'] });
  t.after(h.cleanup);
  const { data } = h.json([]);
  assert.equal(data.tool, 'offswitch');
  for (const a of data.agents) {
    for (const s of a.switches) {
      assert.ok(['on', 'off', 'manual', 'unknown'].includes(s.state));
      assert.ok(s.docs.length >= 1 && s.docs.every((u) => u.startsWith('https://')));
    }
  }
  const md = h.run(['--md']).stdout;
  assert.match(md, /^# offswitch report: grade F/);
  assert.match(md, /\| ON \| Telemetry \| Usage metrics \|/);
  assert.match(md, /\| MANUAL \| Training \| Privacy Mode/);
  const explain = h.run(['--explain']).stdout;
  assert.match(explain, /Stops: Stops usage metrics/);
  assert.match(explain, /Does not: Does not stop your prompts/);
  assert.match(explain, /Source: https:\/\/code\.claude\.com/);
});

test('audit: Cursor is detect-and-guide only', (t) => {
  const h = makeHome({ agents: ['cursor'], secrets: false });
  t.after(h.cleanup);
  const r = h.json([]);
  assert.equal(r.status, 0, 'manual items never fail the audit');
  assert.deepEqual(states(r.data), { 'cursor.privacy-mode': 'manual' });
  const before = snapshot(h.home);
  const a = h.run(['apply', '--yes']);
  assert.equal(a.status, 0);
  assert.match(a.stdout, /Privacy Mode/);
  assert.match(a.stdout, /cursor\.com\/data-use/);
  assert.deepEqual(changedPaths(before, snapshot(h.home)), []);
});

test('audit: a settings file that cannot be parsed is UNKNOWN and is never edited', (t) => {
  const h = makeHome({ agents: ['claude', 'codex'], claude: '{ "env": { broken', codex: 'x = [1, 2\n' });
  t.after(h.cleanup);
  const r = h.json([]);
  assert.equal(r.status, 1);
  assert.equal(states(r.data)['claude-code.telemetry'], 'unknown');
  assert.equal(states(r.data)['codex.analytics'], 'unknown');
  const before = snapshot(h.home);
  const a = h.run(['apply', '--yes']);
  assert.equal(a.status, 1, 'apply reports failure when a file could not be handled');
  assert.match(a.stdout, /could not be parsed/);
  const changed = changedPaths(before, snapshot(h.home)).filter((p) => !p.startsWith('.offswitch'));
  // The fixture's ~/.gemini folder makes Gemini CLI count as installed, so its
  // (healthy) settings file is still switched off. The two broken files are not touched.
  assert.deepEqual(changed, ['.gemini/settings.json']);
  assert.equal(fs.readFileSync(h.files.claude, 'utf8'), '{ "env": { broken');
  assert.equal(fs.readFileSync(h.files.codex, 'utf8'), 'x = [1, 2\n');
});

test('apply --dry-run: prints the exact diff and writes nothing', (t) => {
  const h = makeHome();
  t.after(h.cleanup);
  const before = snapshot(h.home);
  const r = h.run(['apply', '--dry-run']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /dry run: nothing will be written/);
  assert.match(r.stdout, /^\s+--- ~\/\.claude\/settings\.json$/m);
  assert.match(r.stdout, /^\s+\+\s+"DISABLE_TELEMETRY": "1",$/m);
  assert.match(r.stdout, /^\s+\+\s+"awaySummaryEnabled": false$/m);
  assert.match(r.stdout, /^\s+\+\[analytics\]$/m);
  assert.match(r.stdout, /^\s+\+enabled = false$/m);
  assert.match(r.stdout, /^\s+\+\s+"usageStatisticsEnabled": false$/m);
  assert.match(r.stdout, /\(new file\)/);
  assert.deepEqual(changedPaths(before, snapshot(h.home)), [], 'dry run must not touch the disk');
  assert.equal(fs.existsSync(path.join(h.home, '.offswitch')), false, 'no backup folder on a dry run');
});

test('apply --dry-run: the diff is the real change', (t) => {
  const h = makeHome({ agents: ['claude'] });
  t.after(h.cleanup);
  const plan = h.json(['apply', '--dry-run']).data;
  const added = plan.files[0].diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1));
  const removed = plan.files[0].diff.split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---')).map((l) => l.slice(1));
  h.run(['apply', '--yes']);
  const after = fs.readFileSync(h.files.claude, 'utf8').split('\n');
  const beforeLines = CLAUDE_SETTINGS.split('\n');
  for (const l of added) assert.ok(after.includes(l), `added line is in the file: ${l}`);
  for (const l of removed) assert.ok(beforeLines.includes(l) && !after.includes(l), `removed line is gone: ${l}`);
  assert.equal(after.length - beforeLines.length, added.length - removed.length);
});

test('apply --dry-run: secrets next to the change are hidden unless --no-redact', (t) => {
  const h = makeHome();
  t.after(h.cleanup);
  const hidden = h.run(['apply', '--dry-run']).stdout;
  assert.doesNotMatch(hidden, /sk-ant-fake/);
  assert.doesNotMatch(hidden, /tok_fake/);
  assert.match(hidden, /"ANTHROPIC_AUTH_TOKEN": \[hidden\]/);
  const shown = h.run(['apply', '--dry-run', '--no-redact']).stdout;
  assert.match(shown, /sk-ant-fake/);
});

test('apply: turns everything off, audit then passes with grade A', (t) => {
  const h = makeHome();
  t.after(h.cleanup);
  const a = h.run(['apply', '--yes']);
  assert.equal(a.status, 0, a.stderr);
  assert.match(a.stdout, /Done\. 3 files changed/);
  assert.match(a.stdout, /│\s+A\s+│\s+10 of 10 switches off/);
  const r = h.json([]);
  assert.equal(r.status, 0);
  assert.equal(r.data.grade, 'A');
  assert.equal(r.data.summary.on, 0);
});

test('apply: unknown keys, order and comments are preserved', (t) => {
  const h = makeHome({ gemini: '{\n  // keep me\n  "ui": { "theme": "dark" },\n}\n' });
  t.after(h.cleanup);
  h.run(['apply', '--yes']);

  const claude = jsonc.readAll(fs.readFileSync(h.files.claude, 'utf8'));
  const original = JSON.parse(CLAUDE_SETTINGS);
  assert.deepEqual(claude.someFutureKey, original.someFutureKey);
  assert.equal(claude.model, 'opus');
  assert.equal(claude.env.ANTHROPIC_AUTH_TOKEN, original.env.ANTHROPIC_AUTH_TOKEN);
  assert.equal(claude.env.MY_FLAG, 'x');
  assert.deepEqual(Object.keys(claude).slice(0, 4), Object.keys(original), 'existing keys keep their order');
  // Only keys offswitch owns were added.
  const addedEnv = Object.keys(claude.env).filter((k) => !(k in original.env)).sort();
  assert.deepEqual(addedEnv, ['CLAUDE_CODE_DISABLE_TERMINAL_TITLE', 'DISABLE_ERROR_REPORTING', 'DISABLE_FEEDBACK_COMMAND', 'DISABLE_TELEMETRY']);
  assert.deepEqual(Object.keys(claude).filter((k) => !(k in original)), ['awaySummaryEnabled']);

  const codex = fs.readFileSync(h.files.codex, 'utf8');
  assert.ok(codex.startsWith(CODEX_CONFIG), 'the original TOML is still there, byte for byte, with the new tables after it');
  const fpBefore = toml.fingerprint(CODEX_CONFIG);
  const fpAfter = toml.fingerprint(codex);
  for (const [k, v] of fpBefore) assert.equal(fpAfter.get(k), v);
  assert.equal(fpAfter.size, fpBefore.size + 2);

  const gemini = fs.readFileSync(h.files.gemini, 'utf8');
  assert.match(gemini, /\/\/ keep me/);
  assert.deepEqual(jsonc.readAll(gemini), { ui: { theme: 'dark' }, privacy: { usageStatisticsEnabled: false } });
});

test('apply: makes a private backup first and keeps file permissions', (t) => {
  const h = makeHome();
  t.after(h.cleanup);
  h.run(['apply', '--yes']);
  const root = path.join(h.home, '.offswitch', 'backups');
  const ids = fs.readdirSync(root);
  assert.equal(ids.length, 1);
  const dir = path.join(root, ids[0]);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.files.length, 3);
  const claudeEntry = manifest.files.find((f) => f.agent === 'claude-code');
  assert.equal(fs.readFileSync(path.join(dir, claudeEntry.backup), 'utf8'), CLAUDE_SETTINGS);
  assert.equal(manifest.files.find((f) => f.agent === 'gemini-cli').existed, false);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(dir, claudeEntry.backup)).mode & 0o777, 0o600);
    assert.equal(fs.statSync(h.files.claude).mode & 0o777, 0o600, 'settings.json keeps its 0600 mode');
  }
  // No temp files left behind.
  assert.deepEqual(fs.readdirSync(path.join(h.home, '.claude')).filter((n) => n.includes('offswitch')), []);
});

test('restore: round trip gives byte-identical files', (t) => {
  const h = makeHome({ gemini: '{"ui":{"theme":"dark"}}' });
  t.after(h.cleanup);
  const before = snapshot(h.home);
  h.run(['apply', '--yes', '--include-updates']);
  const mid = snapshot(h.home);
  assert.deepEqual(
    changedPaths(before, mid).filter((p) => !p.startsWith('.offswitch')),
    ['.claude/settings.json', '.codex/config.toml', '.gemini/settings.json']
  );
  const r = h.run(['restore', '--yes']);
  assert.equal(r.status, 0, r.stderr);
  const after = snapshot(h.home);
  assert.deepEqual(changedPaths(before, after).filter((p) => !p.startsWith('.offswitch')), [], 'every file is back to its original bytes');
  assert.equal(h.json([]).data.grade, 'F');
});

test('restore: a file that did not exist before is removed again', (t) => {
  const h = makeHome();
  t.after(h.cleanup);
  assert.equal(fs.existsSync(h.files.gemini), false);
  h.run(['apply', '--yes']);
  assert.equal(fs.existsSync(h.files.gemini), true);
  h.run(['restore', '--yes']);
  assert.equal(fs.existsSync(h.files.gemini), false);
});

test('restore: refuses to overwrite a file changed after the apply, unless --force', (t) => {
  const h = makeHome({ agents: ['claude'] });
  t.after(h.cleanup);
  h.run(['apply', '--yes']);
  const edited = fs.readFileSync(h.files.claude, 'utf8').replace('"opus"', '"sonnet"');
  fs.writeFileSync(h.files.claude, edited);
  const r = h.run(['restore', '--yes']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /changed since the apply/);
  assert.equal(fs.readFileSync(h.files.claude, 'utf8'), edited, 'left alone');
  const forced = h.run(['restore', '--yes', '--force']);
  assert.equal(forced.status, 0);
  assert.equal(fs.readFileSync(h.files.claude, 'utf8'), CLAUDE_SETTINGS);
  // What was replaced is kept inside the backup folder.
  const dir = path.join(h.home, '.offswitch', 'backups', fs.readdirSync(path.join(h.home, '.offswitch', 'backups'))[0]);
  assert.equal(fs.readFileSync(path.join(dir, 'replaced-by-restore', '0-settings.json'), 'utf8'), edited);
});

test('restore: --list, --id and "nothing to restore"', (t) => {
  const h = makeHome({ agents: ['codex'] });
  t.after(h.cleanup);
  assert.equal(h.run(['restore', '--yes']).status, 2);
  h.run(['apply', '--yes', '--category', 'telemetry']);
  h.run(['apply', '--yes', '--category', 'reports']);
  const list = h.json(['restore', '--list']).data;
  assert.equal(list.length, 2);
  // Restoring the first backup would overwrite the second apply: refused without --force.
  assert.equal(h.run(['restore', '--yes', '--id', list[0].id]).status, 1);
  // Latest first, then the older one: back to the original bytes.
  assert.equal(h.run(['restore', '--yes']).status, 0);
  assert.equal(h.run(['restore', '--yes', '--id', list[0].id]).status, 0);
  assert.equal(fs.readFileSync(h.files.codex, 'utf8'), CODEX_CONFIG);
});

test('report card: no line runs past the terminal width', async (t) => {
  const h = makeHome();
  t.after(h.cleanup);
  const card = async (args, columns, extraEnv) => {
    const chunks = [];
    const out = { columns, isTTY: false, write: (s) => { chunks.push(String(s)); return true; } };
    await run(args, { env: h.env(extraEnv), home: h.home, stdout: out, stderr: out });
    return chunks.join('').split('\n');
  };
  const check = async (label, args, extraEnv) => {
    for (const columns of [72, 80, 100, 120]) {
      // A link is one word and is never broken or cut, so a line that holds
      // nothing but one word may run past the edge.
      const lines = (await card(args, columns, extraEnv)).filter((l) => /\s/.test(l.trim()));
      const longest = lines.reduce((a, b) => ([...b].length > [...a].length ? b : a), '');
      assert.ok([...longest].length <= columns, `${label} at ${columns} columns, ${[...longest].length} characters: ${longest}`);
    }
  };
  await check('everything on', ['audit', '--no-color']);
  await check('one switch off in the shell', ['audit', '--no-color'], { DISABLE_ERROR_REPORTING: '1' });
  await check('with --explain', ['audit', '--no-color', '--explain']);
  h.run(['apply', '--yes']);
  await check('after apply', ['audit', '--no-color']);
  // The reason auto-update stays on is printed at every width, never cut.
  for (const columns of [72, 80, 100]) {
    const text = (await card(['audit', '--no-color'], columns)).join(' ').replace(/\s+/g, ' ');
    assert.match(text, /updates carry security fixes/, `reason missing at ${columns} columns`);
  }
});

test('auto-update is left on by default and needs --include-updates', (t) => {
  const h = makeHome();
  t.after(h.cleanup);
  const a = h.run(['apply', '--yes']);
  assert.match(a.stdout, /Auto-update left on/);
  assert.match(a.stdout, /delays security fixes/);
  assert.match(a.stdout, /--include-updates/);
  assert.doesNotMatch(fs.readFileSync(h.files.claude, 'utf8'), /DISABLE_AUTOUPDATER/);
  assert.doesNotMatch(fs.readFileSync(h.files.codex, 'utf8'), /check_for_update_on_startup/);
  assert.doesNotMatch(fs.readFileSync(h.files.gemini, 'utf8'), /enableAutoUpdate/);
  let r = h.json([]);
  assert.equal(r.status, 0, 'update switches left on do not fail the audit');
  assert.equal(r.data.summary.updatesOn, 3);
  // --category updates alone is not enough.
  h.run(['apply', '--yes', '--category', 'updates']);
  assert.doesNotMatch(fs.readFileSync(h.files.claude, 'utf8'), /DISABLE_AUTOUPDATER/);
  // Counting them makes the audit fail until they are off.
  assert.equal(h.json(['--include-updates']).status, 1);
  const b = h.run(['apply', '--yes', '--include-updates']);
  assert.equal(b.status, 0);
  assert.match(b.stdout, /stop receiving security fixes/);
  assert.match(fs.readFileSync(h.files.claude, 'utf8'), /"DISABLE_AUTOUPDATER": "1"/);
  assert.equal(toml.get(fs.readFileSync(h.files.codex, 'utf8'), ['check_for_update_on_startup']).value, false);
  assert.equal(jsonc.get(fs.readFileSync(h.files.gemini, 'utf8'), ['general', 'enableAutoUpdate']).value, false);
  r = h.json(['--include-updates']);
  assert.equal(r.status, 0);
  assert.equal(r.data.grade, 'A');
});

test('selection: --agent limits which files are touched', (t) => {
  const h = makeHome();
  t.after(h.cleanup);
  const before = snapshot(h.home);
  h.run(['apply', '--yes', '--agent', 'codex']);
  assert.deepEqual(changedPaths(before, snapshot(h.home)).filter((p) => !p.startsWith('.offswitch')), ['.codex/config.toml']);
  assert.equal(h.json(['--agent', 'codex']).status, 0);
  assert.equal(h.json([]).status, 1);
});

test('selection: --category limits which switches are set', (t) => {
  const h = makeHome();
  t.after(h.cleanup);
  h.run(['apply', '--yes', '--category', 'telemetry', '--agent', 'claude,codex']);
  const claude = jsonc.readAll(fs.readFileSync(h.files.claude, 'utf8'));
  assert.equal(claude.env.DISABLE_TELEMETRY, '1');
  assert.equal(claude.env.DISABLE_ERROR_REPORTING, undefined);
  assert.equal(claude.awaySummaryEnabled, undefined);
  const codex = fs.readFileSync(h.files.codex, 'utf8');
  assert.equal(toml.get(codex, ['analytics', 'enabled']).value, false);
  assert.equal(toml.get(codex, ['feedback', 'enabled']).found, false);
  assert.equal(fs.existsSync(h.files.gemini), false);
  assert.equal(h.json(['--category', 'telemetry', '--agent', 'claude,codex']).status, 0);
});

test('apply is idempotent: a second run changes nothing and makes no new backup', (t) => {
  const h = makeHome();
  t.after(h.cleanup);
  h.run(['apply', '--yes']);
  const mid = snapshot(h.home);
  const again = h.run(['apply', '--yes']);
  assert.equal(again.status, 0);
  assert.match(again.stdout, /Nothing to change/);
  assert.deepEqual(changedPaths(mid, snapshot(h.home)), []);
});

test('apply refuses to write without --yes when there is no terminal', (t) => {
  const h = makeHome();
  t.after(h.cleanup);
  const before = snapshot(h.home);
  const r = h.run(['apply']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /not writing without confirmation/);
  assert.deepEqual(changedPaths(before, snapshot(h.home)), []);
});

test('apply asks before writing on a terminal: "n" writes nothing, "y" writes', async (t) => {
  const h = makeHome({ agents: ['codex'], secrets: false });
  t.after(h.cleanup);
  const before = snapshot(h.home);
  async function answer(reply) {
    const stdin = new PassThrough();
    stdin.isTTY = true;
    const stdout = new PassThrough();
    let text = '';
    stdout.on('data', (d) => (text += d));
    const p = run(['apply'], { env: h.env(), home: h.home, stdin, stdout, stderr: stdout });
    stdin.write(reply + '\n');
    const code = await p;
    return { code, text };
  }
  const no = await answer('n');
  assert.equal(no.code, 0);
  assert.match(no.text, /\[y\/N\]/);
  assert.match(no.text, /Nothing was written/);
  assert.deepEqual(changedPaths(before, snapshot(h.home)), []);
  const yes = await answer('y');
  assert.equal(yes.code, 0);
  assert.equal(toml.get(fs.readFileSync(h.files.codex, 'utf8'), ['analytics', 'enabled']).value, false);
});

test('apply keeps a symlinked settings file a symlink (dotfiles setups)', { skip: process.platform === 'win32' }, (t) => {
  const h = makeHome({ agents: ['claude'], claude: null });
  t.after(h.cleanup);
  const real = path.join(h.root, 'dotfiles', 'claude-settings.json');
  fs.mkdirSync(path.dirname(real), { recursive: true });
  fs.writeFileSync(real, CLAUDE_SETTINGS);
  fs.mkdirSync(path.dirname(h.files.claude), { recursive: true });
  fs.symlinkSync(real, h.files.claude);
  assert.equal(h.run(['apply', '--yes']).status, 0);
  assert.equal(fs.lstatSync(h.files.claude).isSymbolicLink(), true);
  assert.match(fs.readFileSync(real, 'utf8'), /DISABLE_TELEMETRY/);
  h.run(['restore', '--yes']);
  assert.equal(fs.lstatSync(h.files.claude).isSymbolicLink(), true);
  assert.equal(fs.readFileSync(real, 'utf8'), CLAUDE_SETTINGS);
});

test('config folder overrides are honoured: CLAUDE_CONFIG_DIR, CODEX_HOME, GEMINI_CLI_HOME', (t) => {
  const h = makeHome({ secrets: false });
  t.after(h.cleanup);
  const alt = path.join(h.root, 'alt');
  const env = { CLAUDE_CONFIG_DIR: path.join(alt, 'c'), CODEX_HOME: path.join(alt, 'x'), GEMINI_CLI_HOME: path.join(alt, 'g') };
  const before = snapshot(h.home);
  assert.equal(h.run(['apply', '--yes'], { env }).status, 0);
  assert.deepEqual(changedPaths(before, snapshot(h.home)).filter((p) => !p.startsWith('.offswitch')), [], 'default files untouched');
  assert.equal(JSON.parse(fs.readFileSync(path.join(alt, 'c', 'settings.json'), 'utf8')).env.DISABLE_TELEMETRY, '1');
  assert.equal(toml.get(fs.readFileSync(path.join(alt, 'x', 'config.toml'), 'utf8'), ['analytics', 'enabled']).value, false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(alt, 'g', '.gemini', 'settings.json'), 'utf8')).privacy.usageStatisticsEnabled, false);
  assert.equal(h.json([], { env }).status, 0);
});

test('an override that keeps a switch on is reported, not silently "fixed"', (t) => {
  const h = makeHome({ agents: ['claude'], claude: '{}' });
  t.after(h.cleanup);
  const env = { CLAUDE_CODE_ENABLE_AWAY_SUMMARY: '1' };
  const r = h.run(['apply', '--yes', '--category', 'background'], { env });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Could not change/);
  assert.match(r.stdout, /Session recap while away/);
  assert.equal(JSON.parse(fs.readFileSync(h.files.claude, 'utf8')).awaySummaryEnabled, undefined, 'no pointless write');
});

test('usage errors exit 2', (t) => {
  const h = makeHome({ agents: [], secrets: false });
  t.after(h.cleanup);
  assert.equal(h.run(['--nope']).status, 2);
  assert.equal(h.run(['--agent', 'nobody']).status, 2);
  assert.equal(h.run(['--category', 'nothing']).status, 2);
  assert.equal(h.run(['frobnicate']).status, 2);
  assert.equal(h.run(['--help']).status, 0);
  assert.match(h.run(['--version']).stdout, /^\d+\.\d+\.\d+\n$/);
});
