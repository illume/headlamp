/*
 * Copyright 2026 The Kubernetes Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

for (const [script, args, message] of [
  ['create-pods.js', ['-1'], /numPods must be a non-negative integer/],
  ['create-nodes.js', ['0.5'], /numNodes must be a non-negative integer/],
  ['create-deployments.js', ['Infinity'], /numDeployments must be a non-negative integer/],
  ['create-events.js', ['NaN'], /numEvents must be a non-negative integer/],
  [
    'create-clusters.js',
    ['1', 'Infinity'],
    /sleepInterval must be a non-negative number/,
  ],
]) {
  test(`${script} rejects invalid numeric arguments before doing work`, () => {
    const result = spawnSync(process.execPath, [path.join(__dirname, script), ...args], {
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, message);
  });
}
