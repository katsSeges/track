#!/usr/bin/env node
'use strict';

const { launch } = require('./launcher.cjs');

launch(process.argv.slice(2)).catch(error => {
  console.error(`track-tray: ${error.message}`);
  process.exitCode = 1;
});
