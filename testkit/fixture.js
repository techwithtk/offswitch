'use strict';
// Builds a throwaway home directory with fake agents in it, and runs the
// real CLI against it in a child process with HOME pointed there.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const BIN = path.join(__dirname, '..', 'bin', 'offswitch.js');
const GUARD = path.join(__dirname, 'guard.js');

const CLAUDE_SETTINGS = `{
  "cleanupPeriodDays": 30,
  "env": {
    "ANTHROPIC_AUTH_TOKEN": "sk-ant-fake-0123456789abcdefghijklmnop",
    "MY_FLAG": "x"
  },
  "someFutureKey": { "nested": [1, 2, 3], "keep": true },
  "model": "opus"
}
`;

const CODEX_CONFIG = `model = "gpt-5"
approval_policy = "on-request"   # keep this comment

# my plugins
[plugins."x@y"]
enabled = true

[projects."/Users/someone/New project"]
trust_level = "trusted"

[mcp_servers.demo]
args = [
  "one",   # first
  "two",
]

[mcp_servers.demo.env]
API_TOKEN = "tok_fake_0123456789abcdefghijklmnopqrstuv"
`;

function write(file, text, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: mode || 0o644 });
  if (mode) fs.chmodSync(file, mode);
}

function makeHome(opts) {
  opts = opts || {};
  const agents = opts.agents || ['claude', 'codex', 'gemini'];
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'offswitch-test-')));
  const home = path.join(root, 'home');
  const binDir = path.join(root, 'bin');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  for (const a of agents) write(path.join(binDir, a), '#!/bin/sh\nexit 0\n', 0o755);

  const files = {
    claude: path.join(home, '.claude', 'settings.json'),
    codex: path.join(home, '.codex', 'config.toml'),
    gemini: path.join(home, '.gemini', 'settings.json'),
  };
  if (agents.includes('claude') && opts.claude !== null) write(files.claude, opts.claude === undefined ? CLAUDE_SETTINGS : opts.claude, 0o600);
  if (agents.includes('codex') && opts.codex !== null) write(files.codex, opts.codex === undefined ? CODEX_CONFIG : opts.codex, 0o600);
  if (agents.includes('gemini') && opts.gemini) write(files.gemini, opts.gemini, 0o644);
  if (agents.includes('cursor')) fs.mkdirSync(path.join(home, '.cursor'), { recursive: true });

  // Things offswitch must never read or change.
  if (opts.secrets !== false) {
    write(path.join(home, '.claude', '.credentials.json'), '{"claudeAiOauth":{"accessToken":"SECRET-A"}}', 0o600);
    write(path.join(home, '.claude.json'), '{"oauthAccount":{"emailAddress":"x@example.com"}}', 0o600);
    write(path.join(home, '.claude', 'projects', 'p1', 'session-1.jsonl'), '{"type":"user","message":"SECRET-B"}\n');
    write(path.join(home, '.codex', 'auth.json'), '{"tokens":{"access_token":"SECRET-C"}}', 0o600);
    write(path.join(home, '.codex', 'history.jsonl'), '{"text":"SECRET-D"}\n');
    write(path.join(home, '.codex', 'sessions', '2026', 'rollout-1.jsonl'), '{"text":"SECRET-E"}\n');
    write(path.join(home, '.gemini', 'oauth_creds.json'), '{"access_token":"SECRET-F"}', 0o600);
    write(path.join(home, '.gemini', '.env'), 'GEMINI_API_KEY=SECRET-G\n', 0o600);
    write(path.join(home, '.zshrc'), 'export PATH="$HOME/bin:$PATH"\n');
    write(path.join(home, '.bashrc'), '# bashrc\n');
    write(path.join(home, '.profile'), '# profile\n');
    write(path.join(home, '.config', 'fish', 'config.fish'), '# fish\n');
  }

  function env(extra) {
    return Object.assign({ HOME: home, USERPROFILE: home, PATH: binDir }, extra || {});
  }

  // Run the real CLI in a child process.
  function run(args, o) {
    o = o || {};
    const nodeArgs = [];
    const childEnv = env(o.env);
    if (o.guardLog) {
      nodeArgs.push('--require', GUARD);
      childEnv.OFFSWITCH_GUARD_LOG = o.guardLog;
      childEnv.OFFSWITCH_GUARD_HOME = home;
    }
    const r = spawnSync(process.execPath, nodeArgs.concat([BIN], args), {
      env: childEnv,
      encoding: 'utf8',
      input: o.input === undefined ? '' : o.input,
      cwd: root,
    });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  }

  function json(args, o) {
    const r = run(args.concat('--json'), o);
    return { status: r.status, data: JSON.parse(r.stdout), stderr: r.stderr };
  }

  function cleanup() {
    fs.rmSync(root, { recursive: true, force: true });
  }

  return { root, home, binDir, files, env, run, json, cleanup };
}

// sha256 of every file under a folder, keyed by relative path.
function snapshot(dir) {
  const out = {};
  (function walk(d) {
    for (const name of fs.readdirSync(d)) {
      const full = path.join(d, name);
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) out[path.relative(dir, full)] = 'link:' + fs.readlinkSync(full);
      else if (st.isDirectory()) walk(full);
      else out[path.relative(dir, full)] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
    }
  })(dir);
  return out;
}

function changedPaths(before, after) {
  const all = new Set(Object.keys(before).concat(Object.keys(after)));
  return [...all].filter((k) => before[k] !== after[k]).sort();
}

module.exports = { makeHome, snapshot, changedPaths, BIN, GUARD, CLAUDE_SETTINGS, CODEX_CONFIG };
