#!/usr/bin/env node
'use strict';

const { run } = require('../src/cli');

run(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    process.stderr.write(`offswitch: ${err && err.message ? err.message : err}\n`);
    process.exitCode = 2;
  }
);
