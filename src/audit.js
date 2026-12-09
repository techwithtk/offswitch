'use strict';
// Read-only: works out, for every switch in data/switches.json, whether it is
// ON, OFF, MANUAL (lives on the vendor's servers) or UNKNOWN (settings file
// could not be parsed).

const jsonc = require('./jsonc');
const toml = require('./toml');
const { DATA, detectAgent, tilde, compareVersions } = require('./agents');

const TRUE = /^(1|true|yes|on)$/i;
const FALSE = /^(0|false|no|off)$/i;

function envIs(value, how) {
  if (value === undefined || value === null) return false;
  const v = String(value);
  if (how === 'set') return v !== '';
  if (how === 'true') return TRUE.test(v.trim());
  if (how === 'false') return FALSE.test(v.trim());
  return false;
}

// Parse a settings file once. Never throws: a broken file becomes `error`.
function loadConfig(agent, text) {
  const cfg = { format: agent.config ? agent.config.format : null, text, error: null, json: null };
  if (!agent.config || text === null) return cfg;
  try {
    if (cfg.format === 'json') {
      cfg.json = jsonc.readAll(text);
      if (cfg.json === null || typeof cfg.json !== 'object' || Array.isArray(cfg.json)) {
        throw new Error('top level is not an object');
      }
    } else if (cfg.format === 'toml') {
      toml.scan(text);
    }
  } catch (e) {
    cfg.error = e.message;
  }
  return cfg;
}

// Where an environment variable comes from, in the order the agent applies
// them. For Claude Code the env block of settings.json wins over the shell.
function lookupEnv(agent, cfg, ctx, name) {
  if (agent.envFromConfig && cfg.json && cfg.json[agent.envFromConfig] && typeof cfg.json[agent.envFromConfig] === 'object') {
    const block = cfg.json[agent.envFromConfig];
    if (Object.prototype.hasOwnProperty.call(block, name)) {
      return { present: true, value: String(block[name]), where: 'settings' };
    }
  }
  if (ctx.env[name] !== undefined) return { present: true, value: String(ctx.env[name]), where: 'shell' };
  return { present: false };
}

function lookupKey(cfg, keyPath) {
  if (cfg.text === null) return { found: false };
  if (cfg.format === 'json') {
    let node = cfg.json;
    for (const k of keyPath) {
      if (node === null || typeof node !== 'object' || Array.isArray(node) || !Object.prototype.hasOwnProperty.call(node, k)) {
        return { found: false };
      }
      node = node[k];
    }
    return { found: true, value: node };
  }
  if (cfg.format === 'toml') {
    const r = toml.get(cfg.text, keyPath);
    return r.found && r.known ? { found: true, value: r.value } : { found: false };
  }
  return { found: false };
}

function showValue(v) {
  return /^[\w.-]{1,12}$/.test(v) ? v : '(set)';
}

// Evaluate every switch of one agent against a settings text.
// `text` is null when the file does not exist.
function evaluateAgent(agent, text, ctx) {
  const cfg = loadConfig(agent, text);
  const fileLabel = agent.config ? agent.config.file.split('/').pop() : '';
  const results = {};
  for (const sw of DATA.switches) {
    if (sw.agent !== agent.id) continue;
    if (sw.manual) {
      results[sw.id] = { state: 'manual', why: sw.manual.url, source: 'manual' };
      continue;
    }
    if (cfg.error) {
      results[sw.id] = { state: 'unknown', why: `${fileLabel} could not be read: ${cfg.error}`, source: 'error' };
      continue;
    }
    let res = null;
    for (const rule of sw.detect || []) {
      if (rule.env) {
        const e = lookupEnv(agent, cfg, ctx, rule.env);
        if (e.present && envIs(e.value, rule.is)) {
          // A variable exported in the shell only reaches sessions started from that shell.
          const base = `${rule.env}=${showValue(e.value)}` + (e.where === 'shell' ? ' (this shell only)' : '');
          res = { state: rule.state, why: rule.why ? `${rule.why}: ${base}` : base, source: e.where };
        }
      } else if (rule.key) {
        const k = lookupKey(cfg, rule.key);
        if (k.found && k.value === rule.equals) {
          res = { state: rule.state, why: `${rule.key.join('.')}=${JSON.stringify(k.value)}`, source: 'settings' };
        }
      } else if (rule.ifOff) {
        const other = results[rule.ifOff];
        if (other && other.state === 'off') res = { state: rule.state, why: rule.why || `off because ${rule.ifOff} is off`, source: 'implied' };
      }
      if (res) break;
    }
    if (!res) {
      res = { state: sw.default === 'off' ? 'off' : 'on', why: sw.default === 'off' ? 'off by default' : 'on by default', source: 'default' };
    }
    results[sw.id] = res;
  }
  return { results, error: cfg.error };
}

function selected(sw, opts) {
  if (opts.agents && opts.agents.length && !opts.agents.includes(sw.agent)) return false;
  if (opts.categories && opts.categories.length && !opts.categories.includes(sw.category)) return false;
  return true;
}

function gradeFor(off, total) {
  if (total === 0) return '-';
  const pct = off / total;
  if (pct === 1) return 'A';
  if (pct >= 0.75) return 'B';
  if (pct >= 0.5) return 'C';
  if (pct >= 0.25) return 'D';
  return 'F';
}

// Full audit. `textFor` lets apply re-run the audit against planned text.
function audit(ctx, opts, textFor) {
  opts = opts || {};
  const agents = [];
  const summary = { on: 0, off: 0, unknown: 0, manual: 0, updatesOn: 0, updatesOff: 0 };
  for (const agent of DATA.agents) {
    if (opts.agents && opts.agents.length && !opts.agents.includes(agent.id)) continue;
    const det = detectAgent(agent, ctx);
    const entry = {
      id: agent.id,
      name: agent.name,
      vendor: agent.vendor,
      detected: det.detected,
      version: det.version,
      verifiedVersion: agent.verifiedVersion,
      newerThanVerified: Boolean(det.version && agent.verifiedVersion && compareVersions(det.version, agent.verifiedVersion) > 0),
      configPath: det.configPath,
      configLabel: det.configPath ? tilde(det.configPath, ctx) : null,
      configExists: det.configExists,
      configError: null,
      notes: agent.notes || [],
      switches: [],
    };
    if (det.detected) {
      let text = null;
      if (textFor && textFor(agent) !== undefined) text = textFor(agent);
      else if (det.configPath && det.configExists) text = ctx.io.readText(det.configPath);
      const { results, error } = evaluateAgent(agent, text, ctx);
      entry.configError = error;
      for (const sw of DATA.switches) {
        if (sw.agent !== agent.id || !selected(sw, opts)) continue;
        const r = results[sw.id];
        // Counted in the grade and the exit code: not manual items, and auto-update
        // switches only when the user asked for them.
        const counts = r.state !== 'manual' && (sw.category !== 'updates' || Boolean(opts.includeUpdates));
        entry.switches.push({
          id: sw.id,
          category: sw.category,
          title: sw.title,
          state: r.state,
          counts,
          why: r.why,
          source: r.source,
          mechanism: sw.mechanism,
          does: sw.does,
          doesNot: sw.doesNot,
          sideEffects: sw.sideEffects || null,
          defaultNote: sw.defaultNote || null,
          manual: sw.manual || null,
          docs: [sw.source, sw.source2].filter(Boolean),
          verified: sw.verified,
          verifiedVersion: sw.verifiedVersion,
        });
        if (r.state === 'manual') summary.manual++;
        else if (!counts) summary[r.state === 'off' ? 'updatesOff' : 'updatesOn']++;
        else if (r.state === 'on') summary.on++;
        else if (r.state === 'off') summary.off++;
        else summary.unknown++;
      }
    }
    agents.push(entry);
  }
  const total = summary.on + summary.off + summary.unknown;
  return {
    tool: 'offswitch',
    version: require('../package.json').version,
    dataVerifiedOn: DATA.verifiedOn,
    includeUpdates: Boolean(opts.includeUpdates),
    grade: gradeFor(summary.off, total),
    counted: total,
    summary,
    agents,
    exitCode: summary.on + summary.unknown > 0 ? 1 : 0,
  };
}

module.exports = { audit, evaluateAgent, loadConfig, selected, gradeFor, envIs };
