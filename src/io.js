'use strict';
// The only place this tool touches the file system for reading or writing
// content. Every read and write goes through a guard:
//   1. the path must have been explicitly allowed (an agent's settings file,
//      or offswitch's own backup folder), and
//   2. the file name must not look like a credential, token or session file,
//      whatever the caller says.
// There is no network code anywhere in this project.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FORBIDDEN_NAME = /^(auth\.json|\.?credentials(\.json)?|oauth_creds\.json|\.env(\..*)?|.*\.pem|.*\.key|id_[a-z0-9]+|.*token.*|.*session.*|.*secret.*|.*cookie.*|history\.jsonl|\.netrc)$/i;

class GuardError extends Error {}

function createIo() {
  const files = new Set();
  const dirs = [];

  function norm(p) {
    return path.resolve(p);
  }

  function allowFile(p) {
    files.add(norm(p));
  }

  function allowDir(p) {
    dirs.push(norm(p) + path.sep);
  }

  function check(p) {
    const full = norm(p);
    const base = path.basename(full);
    const inDir = dirs.some((d) => full.startsWith(d));
    // Files inside offswitch's own backup folder are copies it made itself;
    // the name rule applies to everything else.
    if (!inDir && FORBIDDEN_NAME.test(base)) {
      throw new GuardError(`Refusing to touch ${full}: it looks like a credential, token or session file`);
    }
    if (!files.has(full) && !inDir) {
      throw new GuardError(`Refusing to touch ${full}: not a known settings file`);
    }
    return full;
  }

  function exists(p) {
    return fs.existsSync(check(p));
  }

  function readText(p) {
    return fs.readFileSync(check(p), 'utf8');
  }

  function readBytes(p) {
    return fs.readFileSync(check(p));
  }

  function mode(p) {
    try {
      return fs.statSync(check(p)).mode & 0o777;
    } catch (e) {
      return null;
    }
  }

  // Write through a temp file in the same folder, then rename: the settings
  // file is either the old version or the new one, never half-written.
  // A symlinked settings file (dotfiles setups) keeps its link: the target is
  // replaced, not the link.
  function writeAtomic(p, data, fileMode) {
    const full = check(p);
    let target = full;
    try {
      target = fs.realpathSync(full);
    } catch (e) {
      // New file.
    }
    const dir = path.dirname(target);
    fs.mkdirSync(dir, { recursive: true });
    let m = fileMode;
    if (m === undefined || m === null) {
      try {
        m = fs.statSync(target).mode & 0o777;
      } catch (e) {
        m = 0o600;
      }
    }
    const tmp = path.join(dir, `.${path.basename(target)}.offswitch-${process.pid}-${Date.now()}.tmp`);
    const fd = fs.openSync(tmp, 'wx', m);
    try {
      fs.writeSync(fd, data);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.chmodSync(tmp, m);
      fs.renameSync(tmp, target);
    } catch (e) {
      try {
        fs.unlinkSync(tmp);
      } catch (e2) {
        // nothing to clean
      }
      throw e;
    }
  }

  function remove(p) {
    fs.unlinkSync(check(p));
  }

  function mkdirPrivate(p) {
    const full = norm(p);
    if (!dirs.some((d) => (full + path.sep).startsWith(d))) {
      throw new GuardError(`Refusing to create ${full}`);
    }
    fs.mkdirSync(full, { recursive: true, mode: 0o700 });
  }

  function listDir(p) {
    const full = norm(p);
    if (!dirs.some((d) => (full + path.sep).startsWith(d))) {
      throw new GuardError(`Refusing to list ${full}`);
    }
    try {
      return fs.readdirSync(full);
    } catch (e) {
      return [];
    }
  }

  return { allowFile, allowDir, exists, readText, readBytes, mode, writeAtomic, remove, mkdirPrivate, listDir };
}

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

module.exports = { createIo, sha256, GuardError, FORBIDDEN_NAME };
