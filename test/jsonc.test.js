'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const jsonc = require('../src/jsonc');

test('replaces only the value of an existing key', () => {
  const src = '{\n  "a": 1,\n  "privacy": { "usageStatisticsEnabled": true },\n  "z": "keep"\n}\n';
  const out = jsonc.set(src, ['privacy', 'usageStatisticsEnabled'], false);
  assert.equal(out, src.replace('true', 'false'));
});

test('adds a key to an existing nested object and keeps every other byte', () => {
  const src = '{\n  "env": {\n    "KEEP": "x"\n  },\n  "model": "opus"\n}\n';
  const out = jsonc.set(src, ['env', 'DISABLE_TELEMETRY'], '1');
  assert.equal(out, '{\n  "env": {\n    "KEEP": "x",\n    "DISABLE_TELEMETRY": "1"\n  },\n  "model": "opus"\n}\n');
});

test('creates the missing parent objects', () => {
  const src = '{\n  "model": "opus"\n}\n';
  const out = jsonc.set(src, ['privacy', 'usageStatisticsEnabled'], false);
  assert.equal(out, '{\n  "model": "opus",\n  "privacy": {\n    "usageStatisticsEnabled": false\n  }\n}\n');
});

test('handles an empty file, an empty object and an empty nested object', () => {
  assert.deepEqual(JSON.parse(jsonc.set('', ['a', 'b'], false)), { a: { b: false } });
  assert.equal(jsonc.set('{}\n', ['a'], 1), '{\n  "a": 1\n}\n');
  assert.equal(jsonc.set('{\n  "env": {}\n}\n', ['env', 'X'], '1'), '{\n  "env": {\n    "X": "1"\n  }\n}\n');
});

test('keeps tabs, 4-space indentation and CRLF line endings', () => {
  assert.equal(jsonc.set('{\n\t"a": 1\n}\n', ['b'], true), '{\n\t"a": 1,\n\t"b": true\n}\n');
  assert.equal(jsonc.set('{\n    "a": 1\n}\n', ['b', 'c'], true), '{\n    "a": 1,\n    "b": {\n        "c": true\n    }\n}\n');
  assert.equal(jsonc.set('{\r\n  "a": 1\r\n}\r\n', ['b'], true), '{\r\n  "a": 1,\r\n  "b": true\r\n}\r\n');
});

test('edits single-line objects without reflowing them', () => {
  assert.equal(jsonc.set('{ "a": 1 }', ['b'], false), '{ "a": 1, "b": false }');
});

test('keeps comments and trailing commas (Gemini settings allow them)', () => {
  const src = '{\n  // my note\n  "a": 1, /* inline */\n  "general": {\n    "vimMode": true,\n  },\n}\n';
  const out = jsonc.set(src, ['general', 'enableAutoUpdate'], false);
  assert.ok(out.includes('// my note'));
  assert.ok(out.includes('/* inline */'));
  assert.deepEqual(jsonc.readAll(out), { a: 1, general: { vimMode: true, enableAutoUpdate: false } });
  for (const line of src.split('\n')) assert.ok(out.includes(line), `line kept: ${line}`);
});

test('does not confuse braces, quotes and slashes inside strings', () => {
  const src = '{\n  "weird": "} \\" // not a comment {",\n  "url": "https://example.com/a",\n  "env": {}\n}\n';
  const out = jsonc.set(src, ['env', 'A'], '1');
  assert.deepEqual(jsonc.readAll(out), { weird: '} " // not a comment {', url: 'https://example.com/a', env: { A: '1' } });
});

test('refuses when a parent exists but is not an object', () => {
  assert.throws(() => jsonc.set('{ "env": "oops" }', ['env', 'A'], '1'), /not an object/);
  assert.throws(() => jsonc.set('[1, 2]', ['a'], 1), /not an object/);
});

test('rejects broken JSON instead of guessing', () => {
  assert.throws(() => jsonc.set('{ "a": 1', ['b'], 1));
  assert.throws(() => jsonc.set('{ "a": 1 } trailing', ['b'], 1));
  assert.throws(() => jsonc.set('{ a: 1 }', ['b'], 1));
});

test('get reads nested values and reports missing ones', () => {
  assert.deepEqual(jsonc.get('{ "a": { "b": false } }', ['a', 'b']), { found: true, value: false });
  assert.equal(jsonc.get('{ "a": {} }', ['a', 'b']).found, false);
  assert.equal(jsonc.get('', ['a']).found, false);
});
