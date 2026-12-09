'use strict';
// Format-preserving TOML editor (the subset needed to flip one key).
//
// It scans the whole file once, finds every table header and every
// key = value pair with the exact offsets of the value, and changes one value
// by splicing text. Comments, blank lines, key order and every other key stay
// byte-for-byte as they were. If the key lives somewhere this editor will not
// touch safely (an inline table, an array of tables) it refuses instead of
// guessing.

class TomlEditError extends Error {}

const SEP = '\u0000';

function scan(text) {
  const n = text.length;
  let i = 0;
  const headers = []; // { path, array, start, lineEnd }
  const entries = []; // { table, tableArray, key, full, valueStart, valueEnd, lineEnd, raw }
  let table = [];
  let tableArray = false;
  let arrayCounts = new Map();

  function fail(msg) {
    const line = text.slice(0, i).split('\n').length;
    throw new TomlEditError(`${msg} (line ${line})`);
  }

  function skipInlineSpace() {
    while (i < n && (text[i] === ' ' || text[i] === '\t')) i++;
  }

  function toEol() {
    while (i < n && text[i] !== '\n') i++;
  }

  // Offset where the visible text of the current line ends (before "\r\n").
  function lineEndHere() {
    return i > 0 && text[i - 1] === '\r' ? i - 1 : i;
  }

  function skipString() {
    const q = text[i];
    if (text.startsWith(q + q + q, i)) {
      i += 3;
      for (;;) {
        if (i >= n) fail('Unterminated multi-line string');
        if (q === '"' && text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text.startsWith(q + q + q, i)) {
          i += 3;
          while (i < n && text[i] === q) i++; // up to two extra quotes belong to the string
          return;
        }
        i++;
      }
    }
    i++;
    for (;;) {
      if (i >= n || text[i] === '\n') fail('Unterminated string');
      if (q === '"' && text[i] === '\\') {
        i += 2;
        continue;
      }
      if (text[i] === q) {
        i++;
        return;
      }
      i++;
    }
  }

  function readKeyPath(terminator) {
    const parts = [];
    for (;;) {
      skipInlineSpace();
      const c = text[i];
      if (c === '"' || c === "'") {
        const s = i;
        skipString();
        const rawPart = text.slice(s, i);
        let part = rawPart.slice(1, -1);
        if (c === '"') {
          try {
            part = JSON.parse(rawPart);
          } catch (e) {
            // TOML-only escapes: keep the raw text, it is only used as an identity.
          }
        }
        parts.push(part);
      } else {
        const m = /^[A-Za-z0-9_-]+/.exec(text.slice(i, i + 256));
        if (!m) fail('Expected a key');
        parts.push(m[0]);
        i += m[0].length;
      }
      skipInlineSpace();
      if (text[i] === '.') {
        i++;
        continue;
      }
      if (text[i] === terminator) return parts;
      fail(`Expected "${terminator}"`);
    }
  }

  function scanValue() {
    const start = i;
    let depth = 0;
    let end = i;
    for (;;) {
      if (i >= n) break;
      const c = text[i];
      if (c === '"' || c === "'") {
        skipString();
        end = i;
      } else if (c === '#') {
        if (depth === 0) break;
        toEol();
      } else if (c === '[' || c === '{') {
        depth++;
        i++;
        end = i;
      } else if (c === ']' || c === '}') {
        depth--;
        if (depth < 0) fail('Unbalanced bracket');
        i++;
        end = i;
      } else if (c === '\n') {
        if (depth === 0) break;
        i++;
      } else {
        i++;
        if (c !== ' ' && c !== '\t' && c !== '\r') end = i;
      }
    }
    if (depth !== 0) fail('Unterminated array or inline table');
    if (end === start) fail('Missing value');
    return { start, end };
  }

  while (i < n) {
    skipInlineSpace();
    const c = text[i];
    if (i >= n) break;
    if (c === '\n' || c === '\r') {
      i++;
      continue;
    }
    if (c === '#') {
      toEol();
      continue;
    }
    if (c === '[') {
      const start = i;
      const array = text[i + 1] === '[';
      i += array ? 2 : 1;
      const path = readKeyPath(']');
      i += array ? 2 : 1;
      if (array && text[i - 1] !== ']') fail('Expected "]]"');
      skipInlineSpace();
      if (i < n && text[i] !== '\n' && text[i] !== '\r' && text[i] !== '#') fail('Unexpected text after table header');
      toEol();
      table = path;
      tableArray = array;
      if (array) {
        const k = path.join(SEP);
        arrayCounts.set(k, (arrayCounts.get(k) || 0) + 1);
        table = path.concat('[' + (arrayCounts.get(k) - 1) + ']');
      }
      headers.push({ path, array, start, lineEnd: lineEndHere() });
      continue;
    }
    const key = readKeyPath('=');
    i++; // "="
    skipInlineSpace();
    const v = scanValue();
    skipInlineSpace();
    if (i < n && text[i] !== '\n' && text[i] !== '#') fail('Unexpected text after value');
    toEol();
    entries.push({
      table,
      tableArray,
      key,
      full: table.concat(key),
      valueStart: v.start,
      valueEnd: v.end,
      lineEnd: lineEndHere(),
      raw: text.slice(v.start, v.end),
    });
  }
  return { headers, entries };
}

function parseScalar(raw) {
  const r = raw.trim();
  if (r === 'true') return { known: true, value: true };
  if (r === 'false') return { known: true, value: false };
  if (/^"(?:[^"\\\n]|\\.)*"$/.test(r)) {
    try {
      return { known: true, value: JSON.parse(r) };
    } catch (e) {
      return { known: false };
    }
  }
  if (/^'[^'\n]*'$/.test(r)) return { known: true, value: r.slice(1, -1) };
  if (/^[+-]?\d+$/.test(r)) return { known: true, value: Number(r) };
  return { known: false };
}

// Replace the commas that separate members of an inline table with line
// breaks, leaving commas inside strings, arrays and nested tables alone.
function splitTopLevel(inner) {
  let out = '';
  let depth = 0;
  let quote = null;
  for (let k = 0; k < inner.length; k++) {
    const c = inner[k];
    if (quote) {
      out += c;
      if (c === '\\' && quote === '"') {
        out += inner[++k] || '';
      } else if (c === quote) {
        quote = null;
      }
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') depth--;
    if (c === ',' && depth === 0) out += '\n';
    else out += c;
  }
  return out;
}

// Expand `a = { b = true, c = { d = 1 } }` into flat paths.
function expandInline(raw, prefix, out) {
  const inner = raw.trim().slice(1, -1);
  const sub = scan(splitTopLevel(inner));
  for (const e of sub.entries) {
    const full = prefix.concat(e.full);
    if (e.raw.trim().startsWith('{')) expandInline(e.raw, full, out);
    else out.push({ full, raw: e.raw, inline: true });
  }
}

// Every key in the file as a flat list of { full, raw, inline, entry }.
function flatten(text) {
  const { headers, entries } = scan(text);
  const flat = [];
  for (const e of entries) {
    if (e.raw.trim().startsWith('{')) {
      const before = flat.length;
      try {
        expandInline(e.raw, e.full, flat);
      } catch (err) {
        flat.length = before;
      }
      flat.push({ full: e.full, raw: e.raw, inline: false, entry: e, isInlineTable: true });
    } else {
      flat.push({ full: e.full, raw: e.raw, inline: false, entry: e });
    }
  }
  return { headers, entries, flat };
}

function samePath(a, b) {
  return a.length === b.length && a.every((x, k) => x === b[k]);
}

function startsWithPath(a, prefix) {
  return a.length >= prefix.length && prefix.every((x, k) => x === a[k]);
}

// Read the value at a dotted path such as ['analytics', 'enabled'].
function get(text, path) {
  const { flat } = flatten(text);
  let hit = null;
  for (const f of flat) if (samePath(f.full, path) && !f.isInlineTable) hit = f;
  if (!hit) return { found: false, value: undefined };
  const s = parseScalar(hit.raw);
  return { found: true, value: s.known ? s.value : undefined, raw: hit.raw, known: s.known };
}

function detectEol(text) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function literal(value) {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string') return JSON.stringify(value);
  throw new TomlEditError('Unsupported value type');
}

function keyText(key) {
  return /^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key);
}

// Return new text with `table`.`key` set to `value`.
function set(text, table, key, value) {
  const eol = detectEol(text);
  const lit = literal(value);
  const full = table.concat(key);
  const { headers, entries, flat } = flatten(text);

  // 1. The key already exists.
  let hit = null;
  for (const f of flat) if (samePath(f.full, full)) hit = f;
  if (hit) {
    if (hit.inline || hit.isInlineTable) {
      throw new TomlEditError(`${full.join('.')} is set inside an inline table; change it by hand`);
    }
    return text.slice(0, hit.entry.valueStart) + lit + text.slice(hit.entry.valueEnd);
  }

  if (headers.some((h) => h.array && startsWithPath(table, h.path) && table.length)) {
    throw new TomlEditError(`[${table.join('.')}] is an array of tables; change it by hand`);
  }
  for (const f of flat) {
    if (f.isInlineTable && table.length && startsWithPath(table, f.full)) {
      throw new TomlEditError(`${f.full.join('.')} is an inline table; change it by hand`);
    }
  }

  const line = (k) => `${k} = ${lit}`;
  const firstHeader = headers.length ? headers[0].start : text.length;
  const rootEntries = entries.filter((e) => e.valueStart < firstHeader);

  // 2. Root-level key.
  if (table.length === 0) {
    if (rootEntries.length) {
      const last = rootEntries[rootEntries.length - 1];
      return text.slice(0, last.lineEnd) + eol + line(keyText(key)) + text.slice(last.lineEnd);
    }
    if (text.trim() === '') return line(keyText(key)) + eol;
    return line(keyText(key)) + eol + eol + text;
  }

  // 3. The table has its own header: add the key right under it.
  const header = headers.find((h) => !h.array && samePath(h.path, table));
  if (header) {
    return text.slice(0, header.lineEnd) + eol + line(keyText(key)) + text.slice(header.lineEnd);
  }

  // 4. The table is already being built with dotted keys (analytics.x = 1):
  //    a [analytics] header would be a TOML error, so add another dotted key.
  const dotted = entries.filter((e) => !e.tableArray && e.key.length > 1 && startsWithPath(e.full, table) && e.table.length < table.length);
  if (dotted.length) {
    const last = dotted[dotted.length - 1];
    const rel = table.slice(last.table.length).concat(key).map(keyText).join('.');
    return text.slice(0, last.lineEnd) + eol + line(rel) + text.slice(last.lineEnd);
  }

  // 5. New table at the end of the file.
  let out = text;
  if (out.length && !out.endsWith('\n')) out += eol;
  if (out.trim() !== '') out += eol;
  return out + '[' + table.map(keyText).join('.') + ']' + eol + line(keyText(key)) + eol;
}

// Map of every flat path to its raw value text, used to prove an edit
// changed only what it was meant to.
function fingerprint(text) {
  const { flat } = flatten(text);
  const map = new Map();
  for (const f of flat) {
    if (f.isInlineTable) continue;
    map.set(f.full.join(SEP), f.raw.trim());
  }
  return map;
}

module.exports = { scan, get, set, fingerprint, TomlEditError, SEP };
