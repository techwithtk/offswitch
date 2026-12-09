'use strict';
// Preloaded with `node --require` in the safety tests. It traps every way a
// Node process can open a network connection or start another program,
// records the attempt and throws, and it records every file that is opened
// for reading or writing. The log is written when the process exits.

const fs = require('fs');
const path = require('path');

const logFile = process.env.OFFSWITCH_GUARD_LOG;
const log = { network: [], processes: [], opened: [] };
const realWrite = fs.writeFileSync;

function trap(obj, name, bucket, label) {
  if (!obj || typeof obj[name] !== 'function') return;
  obj[name] = function trapped() {
    log[bucket].push(label);
    throw new Error(`blocked by test guard: ${label}`);
  };
}

const net = require('net');
const tls = require('tls');
const http = require('http');
const https = require('https');
const http2 = require('http2');
const dns = require('dns');
const dgram = require('dgram');
const cp = require('child_process');

trap(net.Socket.prototype, 'connect', 'network', 'net.Socket.connect');
trap(net, 'connect', 'network', 'net.connect');
trap(net, 'createConnection', 'network', 'net.createConnection');
trap(tls, 'connect', 'network', 'tls.connect');
for (const mod of [[http, 'http'], [https, 'https']]) {
  trap(mod[0], 'request', 'network', mod[1] + '.request');
  trap(mod[0], 'get', 'network', mod[1] + '.get');
}
trap(http2, 'connect', 'network', 'http2.connect');
for (const fn of ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveTxt', 'reverse']) {
  trap(dns, fn, 'network', 'dns.' + fn);
  trap(dns.promises, fn, 'network', 'dns.promises.' + fn);
}
trap(dgram, 'createSocket', 'network', 'dgram.createSocket');
trap(dgram.Socket.prototype, 'send', 'network', 'dgram.send');
if (typeof globalThis.fetch === 'function') trap(globalThis, 'fetch', 'network', 'fetch');
for (const name of ['WebSocket', 'EventSource']) {
  if (typeof globalThis[name] === 'function') {
    globalThis[name] = function trapped() {
      log.network.push(name);
      throw new Error(`blocked by test guard: ${name}`);
    };
  }
}
for (const fn of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
  trap(cp, fn, 'processes', 'child_process.' + fn);
}

// Record every path opened through fs (content access, not stat).
function note(p) {
  if (typeof p === 'string' || Buffer.isBuffer(p) || p instanceof URL) log.opened.push(path.resolve(String(p)));
}
function spy(obj, name) {
  if (!obj || typeof obj[name] !== 'function') return;
  const real = obj[name];
  obj[name] = function spied(p) {
    note(p);
    return real.apply(this, arguments);
  };
}
for (const fn of ['readFileSync', 'readFile', 'openSync', 'open', 'createReadStream', 'createWriteStream', 'writeFileSync', 'writeFile', 'appendFileSync', 'appendFile', 'copyFileSync', 'copyFile', 'readdirSync', 'readdir', 'readlinkSync', 'opendirSync', 'unlinkSync', 'rmSync', 'renameSync', 'truncateSync']) {
  spy(fs, fn);
}
for (const fn of ['readFile', 'open', 'writeFile', 'appendFile', 'copyFile', 'readdir', 'unlink', 'rm', 'rename']) {
  spy(fs.promises, fn);
}

process.on('exit', () => {
  if (logFile) realWrite(logFile, JSON.stringify(log));
});
