'use strict';
// Backups live in ~/.offswitch/backups/<id>/ (folder 0700, files 0600,
// because settings files can hold secrets). Each backup has a manifest that
// says which file each copy came from, whether the file existed before, and
// the hashes before and after, so restore can put back the exact bytes.

const path = require('path');
const { sha256 } = require('./io');

function root(ctx) {
  return path.join(ctx.offswitchHome, 'backups');
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function stamp(d) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function manifestPath(ctx, id) {
  return path.join(root(ctx), id, 'manifest.json');
}

function saveManifest(ctx, record) {
  ctx.io.writeAtomic(manifestPath(ctx, record.id), JSON.stringify(record, null, 2) + '\n', 0o600);
}

function create(ctx, files) {
  const now = ctx.now();
  let id = stamp(now);
  const existing = new Set(ctx.io.listDir(root(ctx)));
  for (let k = 2; existing.has(id); k++) id = `${stamp(now)}-${k}`;
  const dir = path.join(root(ctx), id);
  ctx.io.mkdirPrivate(path.join(dir, 'files'));
  const record = {
    id,
    createdAt: now.toISOString(),
    tool: 'offswitch',
    version: require('../package.json').version,
    files: [],
  };
  files.forEach((f, k) => {
    const entry = {
      agent: f.agent.id,
      path: f.path,
      existed: f.existed,
      backup: null,
      sha256Before: null,
      sha256After: null,
      switches: f.changes.map((sw) => sw.id),
    };
    if (f.existed) {
      const bytes = ctx.io.readBytes(f.path);
      entry.backup = path.join('files', `${k}-${path.basename(f.path)}`);
      entry.sha256Before = sha256(bytes);
      ctx.io.writeAtomic(path.join(dir, entry.backup), bytes, 0o600);
      if (sha256(ctx.io.readBytes(path.join(dir, entry.backup))) !== entry.sha256Before) {
        throw new Error(`Backup of ${f.path} does not match the original; nothing was changed`);
      }
    }
    record.files.push(entry);
  });
  saveManifest(ctx, record);
  return record;
}

function recordWritten(ctx, record, filePath, hash) {
  const entry = record.files.find((e) => e.path === filePath);
  if (entry) entry.sha256After = hash;
  saveManifest(ctx, record);
}

function list(ctx) {
  const out = [];
  for (const id of ctx.io.listDir(root(ctx)).sort()) {
    try {
      out.push(JSON.parse(ctx.io.readText(manifestPath(ctx, id))));
    } catch (e) {
      // not a backup folder
    }
  }
  return out;
}

// Put back every file of one backup. Returns one result per file.
function restore(ctx, id, opts) {
  opts = opts || {};
  const all = list(ctx);
  if (!all.length) throw new Error('No backups found');
  const record = id ? all.find((r) => r.id === id) : all[all.length - 1];
  if (!record) throw new Error(`No backup with id ${id}`);
  const dir = path.join(root(ctx), record.id);
  const results = [];
  record.files.forEach((entry, k) => {
    const exists = ctx.io.exists(entry.path);
    const current = exists ? ctx.io.readBytes(entry.path) : null;
    const currentHash = current ? sha256(current) : null;

    if (entry.existed && currentHash === entry.sha256Before) {
      results.push({ path: entry.path, status: 'already' });
      return;
    }
    if (!entry.existed && !exists) {
      results.push({ path: entry.path, status: 'already' });
      return;
    }
    // Something other than offswitch changed the file since the apply.
    if (entry.sha256After && currentHash !== entry.sha256After && !opts.force) {
      results.push({ path: entry.path, status: 'changed' });
      return;
    }
    if (opts.dryRun) {
      results.push({ path: entry.path, status: entry.existed ? 'would-restore' : 'would-remove' });
      return;
    }
    if (current) {
      // Keep what is being replaced, so a restore can itself be undone by hand.
      ctx.io.mkdirPrivate(path.join(dir, 'replaced-by-restore'));
      ctx.io.writeAtomic(path.join(dir, 'replaced-by-restore', `${k}-${path.basename(entry.path)}`), current, 0o600);
    }
    if (entry.existed) {
      const bytes = ctx.io.readBytes(path.join(dir, entry.backup));
      if (sha256(bytes) !== entry.sha256Before) throw new Error(`Backup copy of ${entry.path} is damaged; not restoring it`);
      ctx.io.writeAtomic(entry.path, bytes);
      if (sha256(ctx.io.readBytes(entry.path)) !== entry.sha256Before) throw new Error(`${entry.path} does not match the backup after restore`);
      results.push({ path: entry.path, status: 'restored' });
    } else {
      ctx.io.remove(entry.path);
      results.push({ path: entry.path, status: 'removed' });
    }
  });
  if (!opts.dryRun && results.some((r) => r.status === 'restored' || r.status === 'removed')) {
    record.restoredAt = ctx.now().toISOString();
    saveManifest(ctx, record);
  }
  return { record, results };
}

module.exports = { create, recordWritten, list, restore, root };
