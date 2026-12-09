'use strict';
// Works out the smallest set of edits that turns the selected switches off,
// proves each edit changed only what it was meant to, and writes the result.

const jsonc = require('./jsonc');
const toml = require('./toml');
const { DATA, detectAgent, tilde } = require('./agents');
const { evaluateAgent, selected } = require('./audit');
const backup = require('./backup');
const { sha256 } = require('./io');

class VerifyError extends Error {}

function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
}

function setIn(obj, path, value) {
  let node = obj;
  for (let k = 0; k < path.length - 1; k++) {
    if (node[path[k]] === undefined) node[path[k]] = {};
    node = node[path[k]];
  }
  node[path[path.length - 1]] = value;
  return obj;
}

// Apply one action to a settings text and prove nothing else changed.
function editText(format, text, action) {
  if (action.type === 'json-set' && format === 'json') {
    const next = jsonc.set(text, action.path, action.value);
    const expected = setIn(jsonc.readAll(text), action.path, action.value);
    if (!deepEqual(jsonc.readAll(next), expected)) {
      throw new VerifyError('edit check failed: the change would have altered other settings');
    }
    return next;
  }
  if (action.type === 'toml-set' && format === 'toml') {
    const next = toml.set(text, action.table, action.key, action.value);
    const before = toml.fingerprint(text);
    const after = toml.fingerprint(next);
    const target = action.table.concat(action.key).join(toml.SEP);
    before.set(target, String(action.value));
    if (before.size !== after.size) throw new VerifyError('edit check failed: the change would have added or removed other keys');
    for (const [k, v] of before) {
      if (after.get(k) !== v) throw new VerifyError('edit check failed: the change would have altered other settings');
    }
    return next;
  }
  throw new VerifyError(`no editor for ${action.type} on a ${format} file`);
}

// Build the plan without writing anything.
function plan(ctx, opts) {
  opts = opts || {};
  const files = [];
  const blocked = [];
  const skippedUpdates = [];
  const manual = [];
  for (const agent of DATA.agents) {
    if (opts.agents && opts.agents.length && !opts.agents.includes(agent.id)) continue;
    const det = detectAgent(agent, ctx);
    if (!det.detected) continue;
    const mine = DATA.switches.filter((sw) => sw.agent === agent.id && selected(sw, opts));
    for (const sw of mine) if (sw.manual) manual.push({ agent, sw });
    if (!agent.config) continue;

    const original = det.configExists ? ctx.io.readText(det.configPath) : null;
    let text = original === null ? '' : original;
    const first = evaluateAgent(agent, original, ctx);
    if (first.error) {
      for (const sw of mine) {
        if (sw.apply) blocked.push({ agent, sw, reason: `${tilde(det.configPath, ctx)} could not be parsed (${first.error}); it was left untouched` });
      }
      continue;
    }

    const changes = [];
    for (const sw of mine) {
      if (!sw.apply) continue;
      const now = evaluateAgent(agent, text === '' && original === null ? null : text, ctx).results[sw.id];
      if (now.state !== 'on') continue; // already off, nothing to write
      if (sw.category === 'updates' && !opts.includeUpdates) {
        skippedUpdates.push({ agent, sw });
        continue;
      }
      let next;
      try {
        next = editText(agent.config.format, text, sw.apply);
      } catch (e) {
        blocked.push({ agent, sw, reason: e.message });
        continue;
      }
      const after = evaluateAgent(agent, next, ctx).results[sw.id];
      if (after.state !== 'off') {
        blocked.push({ agent, sw, reason: `it would still be on after the change: ${after.why}` });
        continue;
      }
      text = next;
      changes.push(sw);
    }
    if (changes.length) {
      files.push({
        agent,
        path: det.configPath,
        label: tilde(det.configPath, ctx),
        existed: original !== null,
        before: original === null ? '' : original,
        after: text,
        changes,
      });
    }
  }
  return { files, blocked, skippedUpdates, manual };
}

// Back up, then write. Returns the backup record.
function execute(ctx, thePlan) {
  if (!thePlan.files.length) return null;
  const record = backup.create(ctx, thePlan.files);
  for (const f of thePlan.files) {
    // The file must still be what the plan was computed from.
    const current = ctx.io.exists(f.path) ? ctx.io.readText(f.path) : null;
    if ((current === null ? '' : current) !== f.before || (current !== null) !== f.existed) {
      throw new VerifyError(`${f.label} changed while offswitch was running; nothing more was written. Run it again.`);
    }
    ctx.io.writeAtomic(f.path, f.after);
    if (ctx.io.readText(f.path) !== f.after) throw new VerifyError(`${f.label} does not match what was written`);
    backup.recordWritten(ctx, record, f.path, sha256(Buffer.from(f.after, 'utf8')));
  }
  return record;
}

module.exports = { plan, execute, editText, VerifyError };
