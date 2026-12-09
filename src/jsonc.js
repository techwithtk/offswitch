'use strict';
// Format-preserving JSON editor.
//
// It parses JSON (tolerating // and /* */ comments and trailing commas, which
// Gemini CLI settings files may contain) into a tree that remembers the byte
// offsets of every value, then changes exactly one value by splicing text.
// Everything else in the file (key order, indentation, comments, unknown
// keys) stays byte-for-byte as it was.

class JsonEditError extends Error {}

function parse(text) {
  let i = 0;
  const n = text.length;

  function fail(msg) {
    const before = text.slice(0, i);
    const line = before.split('\n').length;
    const col = i - before.lastIndexOf('\n');
    throw new JsonEditError(`${msg} at line ${line}, column ${col}`);
  }

  function skip() {
    for (;;) {
      const c = text[i];
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '﻿') {
        i++;
      } else if (c === '/' && text[i + 1] === '/') {
        while (i < n && text[i] !== '\n') i++;
      } else if (c === '/' && text[i + 1] === '*') {
        const end = text.indexOf('*/', i + 2);
        if (end === -1) fail('Unterminated comment');
        i = end + 2;
      } else {
        return;
      }
    }
  }

  function readString() {
    const start = i;
    i++; // opening quote
    for (;;) {
      if (i >= n) fail('Unterminated string');
      const c = text[i];
      if (c === '\\') {
        i += 2;
      } else if (c === '"') {
        i++;
        break;
      } else if (c === '\n') {
        fail('Line break inside string');
      } else {
        i++;
      }
    }
    let value;
    try {
      value = JSON.parse(text.slice(start, i));
    } catch (e) {
      i = start;
      fail('Bad string');
    }
    return { type: 'string', start, end: i, value };
  }

  function readValue() {
    skip();
    if (i >= n) fail('Unexpected end of file');
    const c = text[i];
    if (c === '{') return readObject();
    if (c === '[') return readArray();
    if (c === '"') return readString();
    const start = i;
    const m = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i, i + 64));
    if (!m) fail('Unexpected character ' + JSON.stringify(c));
    i += m[0].length;
    return { type: 'primitive', start, end: i, value: JSON.parse(m[0]) };
  }

  function readObject() {
    const start = i;
    i++;
    const members = [];
    let trailingComma = false;
    for (;;) {
      skip();
      if (i >= n) fail('Unterminated object');
      if (text[i] === '}') {
        i++;
        break;
      }
      if (text[i] !== '"') fail('Expected a quoted key');
      const key = readString();
      skip();
      if (text[i] !== ':') fail('Expected ":"');
      i++;
      const value = readValue();
      members.push({ key: key.value, keyStart: key.start, value });
      skip();
      trailingComma = false;
      if (text[i] === ',') {
        i++;
        trailingComma = true;
        members[members.length - 1].commaEnd = i;
      } else if (text[i] !== '}') {
        fail('Expected "," or "}"');
      }
    }
    return { type: 'object', start, end: i, members, trailingComma };
  }

  function readArray() {
    const start = i;
    i++;
    const items = [];
    for (;;) {
      skip();
      if (i >= n) fail('Unterminated array');
      if (text[i] === ']') {
        i++;
        break;
      }
      items.push(readValue());
      skip();
      if (text[i] === ',') i++;
      else if (text[i] !== ']') fail('Expected "," or "]"');
    }
    return { type: 'array', start, end: i, items };
  }

  const root = readValue();
  skip();
  if (i < n) fail('Unexpected text after the end of the document');
  return root;
}

function toValue(node) {
  if (node.type === 'object') {
    const out = {};
    for (const m of node.members) out[m.key] = toValue(m.value);
    return out;
  }
  if (node.type === 'array') return node.items.map(toValue);
  return node.value;
}

function findMember(node, key) {
  // Last duplicate wins, as in JSON.parse.
  let found = null;
  for (const m of node.members) if (m.key === key) found = m;
  return found;
}

// Read the value at `path`. Returns { found, value }.
function get(text, path) {
  if (text.trim() === '') return { found: false, value: undefined };
  let node = parse(text);
  for (const key of path) {
    if (node.type !== 'object') return { found: false, value: undefined };
    const m = findMember(node, key);
    if (!m) return { found: false, value: undefined };
    node = m.value;
  }
  return { found: true, value: toValue(node) };
}

function detectEol(text) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function lineIndentAt(text, offset) {
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
  const m = /^[ \t]*/.exec(text.slice(lineStart, offset));
  // Only counts when the token is the first thing on its line.
  return m[0].length === offset - lineStart ? m[0] : null;
}

function detectIndentUnit(text, root) {
  if (root && root.type === 'object' && root.members.length) {
    const ind = lineIndentAt(text, root.members[0].keyStart);
    if (ind) return ind;
  }
  const m = /\n([ \t]+)"/.exec(text);
  return m ? m[1] : '  ';
}

function serialize(value, unit, baseIndent, eol) {
  const raw = JSON.stringify(value, null, unit);
  return raw.split('\n').join(eol + baseIndent);
}

function nest(path, value) {
  let v = value;
  for (let k = path.length - 1; k >= 0; k--) v = { [path[k]]: v };
  return v;
}

// Return new text with the value at `path` set to `value`.
function set(text, path, value) {
  if (!path.length) throw new JsonEditError('Empty path');
  const eol = detectEol(text);

  if (text.trim() === '') {
    return JSON.stringify(nest(path, value), null, 2).split('\n').join(eol) + eol;
  }

  const root = parse(text);
  if (root.type !== 'object') throw new JsonEditError('Top level of the file is not an object');
  const unit = detectIndentUnit(text, root);

  let node = root;
  let depth = 0;
  for (; depth < path.length; depth++) {
    const m = findMember(node, path[depth]);
    if (!m) break;
    if (depth === path.length - 1) {
      // The key exists: replace only its value.
      const baseIndent = lineIndentAt(text, m.keyStart) || '';
      const replacement = serialize(value, unit, baseIndent, eol);
      return text.slice(0, m.value.start) + replacement + text.slice(m.value.end);
    }
    if (m.value.type !== 'object') {
      throw new JsonEditError(`"${path.slice(0, depth + 1).join('.')}" exists but is not an object`);
    }
    node = m.value;
  }

  // Key missing in `node`: insert one new member holding the rest of the path.
  const key = path[depth];
  const newValue = nest(path.slice(depth + 1), value);
  return insertMember(text, node, key, newValue, unit, eol);
}

function insertMember(text, obj, key, value, unit, eol) {
  const keyText = JSON.stringify(key);

  if (obj.members.length === 0) {
    const inner = text.slice(obj.start + 1, obj.end - 1);
    if (inner.trim() !== '') {
      // Only comments inside. Put the member right before the closing brace.
      const ownIndent = lineIndentAt(text, obj.end - 1);
      const base = ownIndent === null ? '' : ownIndent;
      const memberIndent = base + unit;
      const body = keyText + ': ' + serialize(value, unit, memberIndent, eol);
      const closeLineStart = text.lastIndexOf('\n', obj.end - 2) + 1;
      if (ownIndent !== null) {
        return text.slice(0, closeLineStart) + memberIndent + body + eol + text.slice(closeLineStart);
      }
      return text.slice(0, obj.end - 1) + eol + memberIndent + body + eol + text.slice(obj.end - 1);
    }
    const startIndent = lineIndentAt(text, obj.start);
    let base = startIndent;
    if (base === null) {
      // "key": {}  -> use the indentation of the line the brace sits on.
      const lineStart = text.lastIndexOf('\n', obj.start - 1) + 1;
      base = /^[ \t]*/.exec(text.slice(lineStart))[0];
    }
    const memberIndent = base + unit;
    const body = keyText + ': ' + serialize(value, unit, memberIndent, eol);
    return text.slice(0, obj.start) + '{' + eol + memberIndent + body + eol + base + '}' + text.slice(obj.end);
  }

  const last = obj.members[obj.members.length - 1];
  const memberIndent = lineIndentAt(text, last.keyStart);

  if (memberIndent === null) {
    // Single-line object: { "a": 1 }
    const body = keyText + ': ' + JSON.stringify(value);
    if (obj.trailingComma) {
      return text.slice(0, last.commaEnd) + ' ' + body + ',' + text.slice(last.commaEnd);
    }
    return text.slice(0, last.value.end) + ', ' + body + text.slice(last.value.end);
  }

  const body = keyText + ': ' + serialize(value, unit, memberIndent, eol);
  if (obj.trailingComma) {
    // Keep the file's trailing-comma style.
    return text.slice(0, last.commaEnd) + eol + memberIndent + body + ',' + text.slice(last.commaEnd);
  }
  return text.slice(0, last.value.end) + ',' + eol + memberIndent + body + text.slice(last.value.end);
}

function readAll(text) {
  if (text.trim() === '') return {};
  return toValue(parse(text));
}

module.exports = { parse, get, set, readAll, JsonEditError };
