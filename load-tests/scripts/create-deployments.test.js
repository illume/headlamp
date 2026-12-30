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
const test = require('node:test');
const { deploymentYaml } = require('./create-deployments');

test('deploymentYaml keeps container ports valid across the accepted index range', () => {
  const indices = [0, 1, 65455, 65456, 65535, 1_000_000, Number.MAX_SAFE_INTEGER];

  for (const index of indices) {
    const yaml = deploymentYaml(index);
    const port = Number(yaml.match(/containerPort: (\d+)/)?.[1]);

    assert.ok(port >= 1 && port <= 65535, `index ${index} produced port ${port}`);
    assert.match(yaml, new RegExp(`name: nginx-deployment-${index}`));
  }
});
