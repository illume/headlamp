/*
 * Copyright 2026 The Kubernetes Authors
 *
 * SPDX-License-Identifier: Apache-2.0
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { backendExecutable } = require('./run-backend');

test('Windows backend staging refreshes changed bytes with equal timestamps', t => {
  const directory = path.join('tools', `.run-backend-test-${process.pid}`);
  fs.rmSync(directory, { recursive: true, force: true });
  fs.mkdirSync(directory, { recursive: true });
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  const source = path.join(directory, 'headlamp-server');
  const executable = `${source}.exe`;
  fs.writeFileSync(source, 'new backend');
  fs.writeFileSync(executable, 'old backend');
  const timestamp = new Date('2026-01-01T00:00:00.000Z');
  fs.utimesSync(source, timestamp, timestamp);
  fs.utimesSync(executable, timestamp, timestamp);

  assert.equal(backendExecutable('win32', directory), executable);
  assert.equal(fs.readFileSync(executable, 'utf8'), 'new backend');
});
