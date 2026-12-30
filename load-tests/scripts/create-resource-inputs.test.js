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
const { createClusters } = require('./create-clusters');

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
  [
    'create-clusters.js',
    ['1', '2147483.648'],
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

test('createClusters waits only between generated cluster operations', async () => {
  const maximumCases = 16;
  for (let count = 0; count < maximumCases; count++) {
    for (const sleepInterval of [0, 0.001, 1.25]) {
      const commands = [];
      const waits = [];
      await createClusters(count, sleepInterval, false, {
        execute: (command, options) => {
          commands.push({ command, options });
          return Buffer.alloc(0);
        },
        wait: async milliseconds => waits.push(milliseconds),
      });

      assert.equal(commands.length, count);
      assert.equal(waits.length, sleepInterval > 0 ? Math.max(0, count - 1) : 0);
      for (const index of commands.keys()) {
        assert.equal(commands[index].command, `kwokctl create cluster --name=meow-${index}`);
      }
      assert.ok(waits.every(milliseconds => milliseconds === sleepInterval * 1000));
    }
  }
});
