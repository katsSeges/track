#!/usr/bin/env node
'use strict';

const { createReporter, launch } = require('./launcher.cjs');

const report = createReporter();
launch(process.argv.slice(2), { report }).catch(error => {
  report.end();
  console.error(`track-tray: ${error.message}`);
  process.exitCode = 1;
});
