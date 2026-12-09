'use strict';
// Finds which agents are installed and where their settings file is.
// Detection never runs an agent: it only checks whether files exist.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createIo } = require('./io');

const DATA = require('../data/switches.json');

function makeContext(overrides) {
  const env = (overrides && overrides.env) || process.env;
  const ctx = {
    env,
    home: (overrides && overrides.home) || os.homedir(),
    platform: (overrides && overrides.platform) || process.platform,
    now: (overrides && overrides.now) || (() => new Date()),
    io: createIo(),
  };
  ctx.offswitchHome = env.OFFSWITCH_HOME || path.join(ctx.home, '.offswitch');
  ctx.io.allowDir(ctx.offswitchHome);
  for (const agent of DATA.agents) {
    const p = configPath(agent, ctx);
    if (p) ctx.io.allowFile(p);
  }
  return ctx;
}

function expand(p, ctx) {
  if (p === '~') return ctx.home;
  if (p.startsWith('~/')) return path.join(ctx.home, p.slice(2));
  return p;
}

function tilde(p, ctx) {
  if (p === ctx.home) return '~';
  if (p.startsWith(ctx.home + path.sep)) return '~' + p.slice(ctx.home.length);
  return p;
}

function configPath(agent, ctx) {
  if (!agent.config) return null;
  const override = agent.config.dirEnv && ctx.env[agent.config.dirEnv];
  const dir = override ? override : expand(agent.config.defaultDir, ctx);
  return path.join(dir, agent.config.file);
}

function which(bin, ctx) {
  const dirs = String(ctx.env.PATH || '').split(path.delimiter).filter(Boolean);
  const names = ctx.platform === 'win32' ? [bin + '.cmd', bin + '.exe', bin] : [bin];
  for (const dir of dirs) {
    for (const name of names) {
      const full = path.join(dir, name);
      try {
        if (fs.statSync(full).isFile()) return full;
      } catch (e) {
        // not here
      }
    }
  }
  return null;
}

// Best effort, read from the install path only (for example
// ~/.local/share/claude/versions/2.1.337). The agent is never executed.
function sniffVersion(binPath) {
  if (!binPath) return null;
  let real = binPath;
  try {
    real = fs.realpathSync(binPath);
  } catch (e) {
    // keep the path as given
  }
  const m = /(?:^|[\/\\@_-])v?(\d+\.\d+\.\d+)(?=$|[\/\\_-])/.exec(real);
  return m ? m[1] : null;
}

function detectAgent(agent, ctx) {
  let binPath = null;
  for (const bin of agent.detect.bins || []) {
    binPath = which(bin, ctx);
    if (binPath) break;
  }
  let foundPath = null;
  for (const p of agent.detect.paths || []) {
    const full = expand(p, ctx);
    if (fs.existsSync(full)) {
      foundPath = full;
      break;
    }
  }
  const cfg = configPath(agent, ctx);
  const cfgExists = cfg ? fs.existsSync(cfg) : false;
  return {
    detected: Boolean(binPath || foundPath || cfgExists),
    binPath,
    foundPath,
    version: sniffVersion(binPath),
    configPath: cfg,
    configExists: cfgExists,
  };
}

function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let k = 0; k < 3; k++) {
    if ((pa[k] || 0) !== (pb[k] || 0)) return (pa[k] || 0) < (pb[k] || 0) ? -1 : 1;
  }
  return 0;
}

module.exports = { DATA, makeContext, expand, tilde, configPath, which, detectAgent, sniffVersion, compareVersions };
