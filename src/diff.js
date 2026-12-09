'use strict';
// Small unified diff (line based) for --dry-run, with secret redaction on
// the unchanged context lines so a pasted diff or screenshot does not leak
// whatever sits next to the lines offswitch changes.

function lcsOps(a, b) {
  const n = a.length;
  const m = b.length;
  const dp = [];
  for (let i = 0; i <= n; i++) dp.push(new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push([' ', a[i]]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push(['-', a[i++]]);
    } else {
      ops.push(['+', b[j++]]);
    }
  }
  while (i < n) ops.push(['-', a[i++]]);
  while (j < m) ops.push(['+', b[j++]]);
  return ops;
}

function splitLines(text) {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((l) => l.replace(/\r$/, ''));
}

const SECRET_KEY = /(key|token|secret|passw|auth|credential|bearer|cookie|private|signature)/i;
const LONG_OPAQUE = /["']?[A-Za-z0-9+\/_=-]{28,}["']?/;

// Hide the value on an unchanged line when the key name or the value looks
// like a secret.
function redactLine(line) {
  const m = /^(\s*(?:"[^"]*"|'[^']*'|[A-Za-z0-9_.-]+)\s*[:=]\s*)(.+?)(,?\s*)$/.exec(line);
  if (!m) return LONG_OPAQUE.test(line) ? line.replace(LONG_OPAQUE, '[hidden]') : line;
  const [, left, value, tail] = m;
  if (/^[{\[]\s*$/.test(value)) return line;
  if (SECRET_KEY.test(left) || LONG_OPAQUE.test(value)) return left + '[hidden]' + tail;
  return line;
}

// Returns an array of { kind: 'meta' | 'hunk' | ' ' | '+' | '-', text }.
function unifiedDiff(before, after, label, opts) {
  const context = (opts && opts.context) || 2;
  const redact = !(opts && opts.redact === false);
  const a = splitLines(before);
  const b = splitLines(after);

  // Trim what both sides share so the quadratic part only sees the middle.
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const mid = lcsOps(a.slice(pre, a.length - suf), b.slice(pre, b.length - suf));
  const ops = [];
  for (let k = 0; k < pre; k++) ops.push([' ', a[k]]);
  for (const op of mid) ops.push(op);
  for (let k = a.length - suf; k < a.length; k++) ops.push([' ', a[k]]);

  const out = [];
  out.push({ kind: 'meta', text: `--- ${label}` });
  out.push({ kind: 'meta', text: `+++ ${label} (after offswitch)` });

  // Line numbers for every op.
  let la = 1;
  let lb = 1;
  const rows = ops.map(([kind, text]) => {
    const row = { kind, text, la, lb };
    if (kind !== '+') la++;
    if (kind !== '-') lb++;
    return row;
  });

  // Group changed rows that sit close together into one hunk.
  const groups = [];
  rows.forEach((r, k) => {
    if (r.kind === ' ') return;
    const g = groups[groups.length - 1];
    if (g && k - g.last <= context * 2) g.last = k;
    else groups.push({ first: k, last: k });
  });

  for (const g of groups) {
    const start = Math.max(0, g.first - context);
    const end = Math.min(rows.length, g.last + context + 1);
    const slice = rows.slice(start, end);
    const countA = slice.filter((r) => r.kind !== '+').length;
    const countB = slice.filter((r) => r.kind !== '-').length;
    out.push({ kind: 'hunk', text: `@@ -${countA ? slice[0].la : slice[0].la - 1},${countA} +${countB ? slice[0].lb : slice[0].lb - 1},${countB} @@` });
    for (const r of slice) {
      out.push({ kind: r.kind, text: r.kind === ' ' && redact ? redactLine(r.text) : r.text });
    }
  }
  return out;
}

function formatDiff(rows, paint) {
  const p = paint || ((kind, s) => s);
  return rows
    .map((r) => {
      if (r.kind === 'meta' || r.kind === 'hunk') return p(r.kind, r.text);
      return p(r.kind, r.kind + r.text);
    })
    .join('\n');
}

module.exports = { unifiedDiff, formatDiff, redactLine };
