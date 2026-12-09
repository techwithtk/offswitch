'use strict';
// The promises offswitch makes about itself, each one tested:
//   1. it makes no network calls and starts no other program
//   2. it never opens a credential, token, session or history file
//   3. it never touches a shell profile or any file other than the three
//      settings files and its own backup folder
//   4. every switch in the data file is complete and really does what the
//      audit then reports

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { makeHome, snapshot, changedPaths, GUARD } = require('../testkit/fixture');
const { createIo, GuardError } = require('../src/io');
const { DATA } = require('../src/agents');
const { evaluateAgent } = require('../src/audit');
const { editText } = require('../src/apply');

const PROJECT = path.join(__dirname, '..');

// Every command a user can run, in an order that exercises real writes.
const EVERY_COMMAND = [
  [[], 1],
  [['audit', '--json'], 1],
  [['audit', '--md'], 1],
  [['audit', '--explain'], 1],
  [['audit', '--include-updates'], 1],
  [['switches'], 0],
  [['help'], 0],
  [['--version'], 0],
  [['apply', '--dry-run'], 0],
  [['apply', '--dry-run', '--json'], 0],
  [['apply', '--yes'], 0],
  [['audit'], 0],
  [['restore', '--yes'], 0], // back to the original files
  [['apply', '--yes', '--include-updates'], 0],
  [['audit', '--include-updates'], 0],
  [['restore', '--list'], 0],
  [['restore', '--dry-run'], 0],
  [['restore', '--yes'], 0], // back to the original files again
  [['restore', '--yes'], 0], // nothing left to do
  [['audit'], 1],
];

function runAll(h) {
  const logs = [];
  EVERY_COMMAND.forEach(([args, want], i) => {
    const guardLog = path.join(h.root, `guard-${i}.json`);
    const r = h.run(args, { guardLog });
    assert.equal(r.status, want, `offswitch ${args.join(' ')} -> exit ${r.status}\n${r.stderr}`);
    assert.doesNotMatch(r.stderr + r.stdout, /blocked by test guard/);
    logs.push({ args, log: JSON.parse(fs.readFileSync(guardLog, 'utf8')) });
  });
  return logs;
}

test('no network calls and no child processes, across every command', (t) => {
  const h = makeHome({ agents: ['claude', 'codex', 'gemini', 'cursor'] });
  t.after(h.cleanup);
  const logs = runAll(h);
  assert.equal(logs.length, EVERY_COMMAND.length);
  for (const { args, log } of logs) {
    assert.deepEqual(log.network, [], `network attempt during: offswitch ${args.join(' ')}`);
    assert.deepEqual(log.processes, [], `child process during: offswitch ${args.join(' ')}`);
  }
});

test('control: the trap used above really does catch network and process use', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offswitch-guard-'));
  const guardLog = path.join(dir, 'log.json');
  const code = `
    const tries = [
      () => require('https').get('https://example.invalid/'),
      () => require('http').request('http://example.invalid/'),
      () => require('net').connect(80, '127.0.0.1'),
      () => require('tls').connect(443, '127.0.0.1'),
      () => require('dns').lookup('example.invalid', () => {}),
      () => require('dgram').createSocket('udp4'),
      () => fetch('https://example.invalid/'),
      () => require('child_process').execSync('echo hi'),
      () => require('child_process').spawn('curl', ['https://example.invalid/']),
    ];
    let blocked = 0;
    for (const t of tries) { try { t(); } catch (e) { if (/blocked by test guard/.test(e.message)) blocked++; } }
    process.stdout.write(String(blocked));
  `;
  const r = spawnSync(process.execPath, ['--require', GUARD, '-e', code], {
    env: { PATH: process.env.PATH, OFFSWITCH_GUARD_LOG: guardLog },
    encoding: 'utf8',
  });
  const log = JSON.parse(fs.readFileSync(guardLog, 'utf8'));
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.stdout, '9', 'all nine attempts were blocked before anything left the process');
  assert.deepEqual(log.network, ['https.get', 'http.request', 'net.connect', 'tls.connect', 'dns.lookup', 'dgram.createSocket', 'fetch']);
  assert.deepEqual(log.processes, ['child_process.execSync', 'child_process.spawn']);
});

test('the source has no network or process code at all', () => {
  const files = [];
  (function walk(d) {
    for (const n of fs.readdirSync(d)) {
      const f = path.join(d, n);
      if (fs.statSync(f).isDirectory()) walk(f);
      else if (f.endsWith('.js')) files.push(f);
    }
  })(path.join(PROJECT, 'src'));
  files.push(path.join(PROJECT, 'bin', 'offswitch.js'));
  assert.ok(files.length >= 11);
  const allowedModules = new Set(['fs', 'path', 'os', 'crypto', 'readline']);
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const name = m[1].replace(/^node:/, '');
      assert.ok(name.startsWith('.') || allowedModules.has(name), `${path.relative(PROJECT, f)} requires "${m[1]}"`);
    }
    assert.doesNotMatch(src, /\bimport\s*\(|\bimport\s.+\sfrom\s/, `${f}: no dynamic or ES imports`);
    assert.doesNotMatch(src, /\bfetch\s*\(|WebSocket|XMLHttpRequest|EventSource|process\.binding|child_process|\beval\s*\(|new Function/, `${f}: no network, process or eval calls`);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(PROJECT, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(pkg.dependencies || {}), [], 'zero runtime dependencies');
  assert.deepEqual(Object.keys(pkg.optionalDependencies || {}), []);
  assert.equal(pkg.scripts.postinstall, undefined);
  assert.equal(pkg.scripts.preinstall, undefined);
  assert.equal(pkg.scripts.install, undefined);
});

test('credential, token, session and history files are never opened', (t) => {
  const h = makeHome({ agents: ['claude', 'codex', 'gemini', 'cursor'] });
  t.after(h.cleanup);
  const logs = runAll(h);
  const settings = new Set([h.files.claude, h.files.codex, h.files.gemini]);
  const ownDir = path.join(h.home, '.offswitch') + path.sep;
  const tempFile = /^\.(settings\.json|config\.toml)\.offswitch-\d+-\d+\.tmp$/;
  const seenInHome = new Set();
  for (const { args, log } of logs) {
    for (const p of log.opened) {
      if (p.startsWith(PROJECT + path.sep)) continue; // offswitch's own code and data file
      assert.ok(p.startsWith(h.home + path.sep), `opened a path outside the home folder and outside the project: ${p} (offswitch ${args.join(' ')})`);
      const isSettings = settings.has(p);
      const isTemp = settings.has(path.join(path.dirname(p), path.basename(p).replace(/^\.(.+)\.offswitch-\d+-\d+\.tmp$/, '$1'))) && tempFile.test(path.basename(p));
      const isOwn = (p + path.sep).startsWith(ownDir);
      assert.ok(isSettings || isTemp || isOwn, `opened something it should not: ${path.relative(h.home, p)} (offswitch ${args.join(' ')})`);
      seenInHome.add(path.relative(h.home, p).split(path.sep).slice(0, 2).join('/'));
    }
  }
  // The check above is not vacuous: the three settings files were really opened.
  for (const want of ['.claude/settings.json', '.codex/config.toml', '.gemini/settings.json', '.offswitch/backups']) {
    assert.ok(seenInHome.has(want), `expected ${want} to be opened`);
  }
  // And none of the decoys, by name.
  const all = logs.flatMap((l) => l.log.opened).join('\n');
  for (const decoy of ['.credentials.json', '.claude.json', 'session-1.jsonl', 'auth.json', 'history.jsonl', 'rollout-1.jsonl', 'oauth_creds.json', '.env', '.zshrc', '.bashrc', '.profile', 'config.fish']) {
    assert.ok(!all.split('\n').some((p) => path.basename(p) === decoy), `${decoy} was opened`);
  }
});

test('secret values never appear in any output', (t) => {
  const h = makeHome({ agents: ['claude', 'codex', 'gemini', 'cursor'] });
  t.after(h.cleanup);
  let out = '';
  for (const [args] of EVERY_COMMAND) {
    const r = h.run(args);
    out += r.stdout + r.stderr;
  }
  assert.doesNotMatch(out, /SECRET-[A-G]/);
  assert.doesNotMatch(out, /sk-ant-fake|tok_fake/);
  assert.doesNotMatch(out, /x@example\.com/);
});

test('only the three settings files and the backup folder ever change', (t) => {
  const h = makeHome();
  t.after(h.cleanup);
  const before = snapshot(h.home);
  // A shell export that keeps a switch on must not make offswitch edit a profile.
  const env = { CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: '1' };
  h.run(['apply', '--yes', '--include-updates'], { env });
  const mid = snapshot(h.home);
  const changed = changedPaths(before, mid);
  assert.deepEqual(changed.filter((p) => !p.startsWith('.offswitch/')), ['.claude/settings.json', '.codex/config.toml', '.gemini/settings.json']);
  for (const p of changed.filter((x) => x.startsWith('.offswitch/'))) assert.match(p, /^\.offswitch\/backups\/\d{8}-\d{6}(-\d+)?\//);
  for (const profile of ['.zshrc', '.bashrc', '.profile', '.config/fish/config.fish']) {
    assert.equal(mid[profile], before[profile], `${profile} is unchanged`);
  }
  h.run(['restore', '--yes']);
  assert.deepEqual(changedPaths(before, snapshot(h.home)).filter((p) => !p.startsWith('.offswitch/')), []);
});

test('there is no code path that edits a shell profile', () => {
  for (const f of fs.readdirSync(path.join(PROJECT, 'src'))) {
    const src = fs.readFileSync(path.join(PROJECT, 'src', f), 'utf8');
    assert.doesNotMatch(src, /\.zshrc|\.bashrc|\.bash_profile|\.zprofile|\.zshenv|config\.fish|launchctl|setx\b/, `${f} names a shell profile`);
  }
  const h = makeHome({ agents: [], secrets: false });
  const help = h.run(['help']).stdout;
  h.cleanup();
  assert.match(help, /never edits shell profiles/);
});

test('file guard: refuses credential-looking names even if someone allows them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offswitch-io-'));
  const io = createIo();
  const names = ['auth.json', '.credentials.json', 'oauth_creds.json', '.env', '.env.local', 'id_ed25519', 'server.pem', 'private.key', 'access_token.json', 'session-1.jsonl', 'client_secret.json', 'cookies.sqlite', 'history.jsonl', '.netrc'];
  for (const n of names) {
    const p = path.join(dir, n);
    fs.writeFileSync(p, 'x');
    io.allowFile(p);
    assert.throws(() => io.readText(p), GuardError, n);
    assert.throws(() => io.readBytes(p), GuardError, n);
    assert.throws(() => io.writeAtomic(p, 'y'), GuardError, n);
    assert.throws(() => io.remove(p), GuardError, n);
    assert.equal(fs.readFileSync(p, 'utf8'), 'x');
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('file guard: refuses any path that was not explicitly allowed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offswitch-io-'));
  const io = createIo();
  const ok = path.join(dir, 'settings.json');
  const other = path.join(dir, 'other.json');
  fs.writeFileSync(ok, '{}');
  fs.writeFileSync(other, '{}');
  io.allowFile(ok);
  assert.equal(io.readText(ok), '{}');
  assert.throws(() => io.readText(other), GuardError);
  assert.throws(() => io.writeAtomic(other, '{"a":1}'), GuardError);
  assert.throws(() => io.remove(other), GuardError);
  assert.throws(() => io.listDir(dir), GuardError);
  assert.throws(() => io.mkdirPrivate(path.join(dir, 'new')), GuardError);
  assert.throws(() => io.readText(path.join(dir, '..', path.basename(dir), 'other.json')), GuardError, 'path tricks do not help');
  assert.equal(fs.readFileSync(other, 'utf8'), '{}');
  io.writeAtomic(ok, '{"a":1}');
  assert.equal(fs.readFileSync(ok, 'utf8'), '{"a":1}');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['other.json', 'settings.json'], 'no temp file left behind');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('data file: every switch is complete and sourced', () => {
  const cats = new Set(DATA.categories.map((c) => c.id));
  const agents = new Map(DATA.agents.map((a) => [a.id, a]));
  const ids = new Set();
  assert.match(DATA.verifiedOn, /^\d{4}-\d\d-\d\d$/);
  for (const s of DATA.switches) {
    assert.ok(!ids.has(s.id), `duplicate id ${s.id}`);
    ids.add(s.id);
    assert.ok(agents.has(s.agent), `${s.id}: unknown agent`);
    assert.ok(cats.has(s.category), `${s.id}: unknown category`);
    for (const field of ['title', 'mechanism', 'does', 'doesNot', 'source', 'verified', 'verifiedHow']) {
      assert.ok(typeof s[field] === 'string' && s[field].length > 3, `${s.id}: missing ${field}`);
    }
    assert.match(s.source, /^https:\/\//, `${s.id}: source must be an https link`);
    if (s.source2) assert.match(s.source2, /^https:\/\//);
    assert.match(s.verified, /^\d{4}-\d\d-\d\d$/, `${s.id}: verified date`);
    assert.ok(Boolean(s.apply) !== Boolean(s.manual), `${s.id}: exactly one of apply or manual`);
    if (s.apply) {
      assert.ok(s.verifiedVersion, `${s.id}: a switch that is set locally needs the version it was checked against`);
      assert.ok(Array.isArray(s.detect) && s.detect.length > 0, `${s.id}: detect rules`);
      assert.ok(agents.get(s.agent).config, `${s.id}: agent has no settings file`);
    } else {
      assert.ok(s.manual.url ? /^https:\/\//.test(s.manual.url) : s.manual.command, `${s.id}: manual switch needs an official link or a command`);
      assert.ok(s.manual.steps && s.manual.short, `${s.id}: manual steps`);
    }
  }
  assert.equal(DATA.switches.length, 17);
  // The task's floor: switches apply can set for Claude Code, Codex CLI and Gemini CLI; Cursor at least as a guide.
  for (const a of ['claude-code', 'codex', 'gemini-cli']) {
    assert.ok(DATA.switches.some((s) => s.agent === a && s.apply && s.category !== 'updates'), `${a} has a switch apply can set`);
  }
  assert.ok(DATA.switches.some((s) => s.agent === 'cursor' && s.manual));
  assert.ok(!DATA.switches.some((s) => s.agent === 'cursor' && s.apply), 'Cursor is guide-only');
});

test('data file: each switch is ON by default and OFF after its own edit', () => {
  const ctx = { env: {} };
  for (const agent of DATA.agents) {
    if (!agent.config) continue;
    const empty = '';
    const base = evaluateAgent(agent, empty, ctx);
    assert.equal(base.error, null);
    for (const s of DATA.switches.filter((x) => x.agent === agent.id && x.apply)) {
      assert.ok(['on', 'off'].includes(base.results[s.id].state));
      if (!s.detect.some((d) => d.ifOff)) assert.equal(base.results[s.id].state, 'on', `${s.id} is on in a default install`);
      const start = agent.config.format === 'json' ? '{}\n' : '';
      const edited = editText(agent.config.format, start, s.apply);
      const after = evaluateAgent(agent, edited, ctx);
      assert.equal(after.error, null, s.id);
      assert.equal(after.results[s.id].state, 'off', `${s.id}: its own edit turns it off`);
      assert.equal(after.results[s.id].source, 'settings', `${s.id}: read from the settings file, not from the shell`);
    }
  }
});

test('data file: manual switches are never reported as off or on', (t) => {
  const h = makeHome({ agents: ['claude', 'codex', 'gemini', 'cursor'] });
  t.after(h.cleanup);
  h.run(['apply', '--yes', '--include-updates']);
  const { data } = h.json(['--include-updates']);
  const manual = data.agents.flatMap((a) => a.switches).filter((s) => s.manual);
  assert.equal(manual.length, 4);
  for (const s of manual) {
    assert.equal(s.state, 'manual');
    assert.equal(s.counts, false, 'manual items are not counted in the grade');
  }
  const text = h.run([]).stdout;
  assert.match(text, /CHECK/);
});
