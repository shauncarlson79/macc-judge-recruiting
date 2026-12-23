'use strict';
// The version shown at the bottom of every page (src/server/main.js APP_VERSION) matches package.json and its lockfile,
// so a release number and the deployed page always agree.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('APP_VERSION, package.json and package-lock.json agree', () => {
  const m = /var APP_VERSION = '(\d+\.\d+\.\d+)';/.exec(read('src/server/main.js'));
  assert.ok(m, 'src/server/main.js sets APP_VERSION');
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(JSON.parse(read('package.json')).version, m[1]);
  assert.equal(lock.version, m[1]);
  assert.equal(lock.packages[''].version, m[1]);
});
