'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const toml = require('../src/toml');
const { CODEX_CONFIG } = require('../testkit/fixture');

test('appends a new table at the end and leaves the rest byte-identical', () => {
  const out = toml.set(CODEX_CONFIG, ['analytics'], 'enabled', false);
  assert.equal(out, CODEX_CONFIG + '\n[analytics]\nenabled = false\n');
});

test('adds a key under an existing table header', () => {
  const src = 'a = 1\n\n[analytics]\n# note\nother = "x"\n\n[z]\nk = 1\n';
  assert.equal(toml.set(src, ['analytics'], 'enabled', false), 'a = 1\n\n[analytics]\nenabled = false\n# note\nother = "x"\n\n[z]\nk = 1\n');
});

test('replaces an existing value and keeps its trailing comment', () => {
  const src = '[analytics]\nenabled = true   # was on\n';
  assert.equal(toml.set(src, ['analytics'], 'enabled', false), '[analytics]\nenabled = false   # was on\n');
});

test('puts a root-level key before the first table, after the other root keys', () => {
  const out = toml.set(CODEX_CONFIG, [], 'check_for_update_on_startup', false);
  const lines = out.split('\n');
  assert.equal(lines[2], 'check_for_update_on_startup = false');
  assert.equal(toml.get(out, ['check_for_update_on_startup']).value, false);
  assert.equal(out.replace('check_for_update_on_startup = false\n', ''), CODEX_CONFIG);
});

test('root-level key in a file that starts with a table', () => {
  const out = toml.set('[a]\nb = 1\n', [], 'check_for_update_on_startup', false);
  assert.equal(out, 'check_for_update_on_startup = false\n\n[a]\nb = 1\n');
});

test('does not mistake a key in another table for the root key', () => {
  const src = '[other]\ncheck_for_update_on_startup = true\n';
  assert.equal(toml.get(src, ['check_for_update_on_startup']).found, false);
  const out = toml.set(src, [], 'check_for_update_on_startup', false);
  assert.equal(toml.get(out, ['check_for_update_on_startup']).value, false);
  assert.equal(toml.get(out, ['other', 'check_for_update_on_startup']).value, true);
});

test('reads and writes dotted keys', () => {
  const src = 'analytics.other = 1\n[x]\ny = 2\n';
  const out = toml.set(src, ['analytics'], 'enabled', false);
  assert.equal(out, 'analytics.other = 1\nanalytics.enabled = false\n[x]\ny = 2\n');
  assert.equal(toml.get('analytics.enabled = false\n', ['analytics', 'enabled']).value, false);
  assert.equal(toml.set('analytics.enabled = true\n', ['analytics'], 'enabled', false), 'analytics.enabled = false\n');
});

test('reads inline tables but refuses to edit them', () => {
  const src = 'analytics = { enabled = true, other = "a,b" }\n';
  assert.equal(toml.get(src, ['analytics', 'enabled']).value, true);
  assert.throws(() => toml.set(src, ['analytics'], 'enabled', false), /inline table/);
  assert.throws(() => toml.set('analytics = { other = 1 }\n', ['analytics'], 'enabled', false), /inline table/);
});

test('refuses arrays of tables', () => {
  assert.throws(() => toml.set('[[analytics]]\nx = 1\n', ['analytics'], 'enabled', false), /array of tables/);
});

test('is not fooled by brackets, hashes and equals signs inside strings and arrays', () => {
  const src = [
    'title = "a # not a comment [analytics] enabled = true"',
    "path = 'C:\\Users\\[analytics]'",
    'multi = """',
    '[analytics]',
    'enabled = true',
    '"""',
    'list = [',
    '  "[feedback]",  # comment with ] bracket',
    '  "x = 1",',
    ']',
    '',
    '[real]',
    'k = 1',
    '',
  ].join('\n');
  assert.equal(toml.get(src, ['analytics', 'enabled']).found, false);
  const out = toml.set(src, ['analytics'], 'enabled', false);
  assert.equal(out, src + '\n[analytics]\nenabled = false\n');
});

test('keeps CRLF line endings', () => {
  assert.equal(toml.set('a = 1\r\n[analytics]\r\nfoo = 2\r\n', ['analytics'], 'enabled', false), 'a = 1\r\n[analytics]\r\nenabled = false\r\nfoo = 2\r\n');
});

test('handles a file with no trailing newline and an empty file', () => {
  assert.equal(toml.set('a = 1', ['analytics'], 'enabled', false), 'a = 1\n\n[analytics]\nenabled = false\n');
  assert.equal(toml.set('', ['analytics'], 'enabled', false), '[analytics]\nenabled = false\n');
});

test('quoted table names with dots, slashes and spaces are kept apart', () => {
  const src = '[projects."/Users/a.b/New project"]\ntrust_level = "trusted"\n';
  assert.equal(toml.get(src, ['projects', '/Users/a.b/New project', 'trust_level']).value, 'trusted');
  const fp = toml.fingerprint(toml.set(src, ['feedback'], 'enabled', false));
  assert.equal(fp.size, 2);
});

test('fingerprint shows that an edit touched exactly one key', () => {
  const before = toml.fingerprint(CODEX_CONFIG);
  const after = toml.fingerprint(toml.set(CODEX_CONFIG, ['feedback'], 'enabled', false));
  assert.equal(after.size, before.size + 1);
  for (const [k, v] of before) assert.equal(after.get(k), v);
});

test('rejects broken TOML instead of guessing', () => {
  assert.throws(() => toml.set('a = "unterminated\n', ['analytics'], 'enabled', false));
  assert.throws(() => toml.set('a = [1, 2\n', ['analytics'], 'enabled', false));
  assert.throws(() => toml.set('[broken\nx = 1\n', ['analytics'], 'enabled', false));
});
