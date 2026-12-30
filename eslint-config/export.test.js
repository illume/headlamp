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
const { test } = require('node:test');
const { exportConfig, parseConfig } = require('./export');

test('ESLint YAML export requires an object configuration', () => {
  for (const source of ['null', '[]', 'true', 'rules']) {
    assert.throws(() => parseConfig(source), /must be a YAML object/);
  }
});

test('ESLint YAML export preserves nested configuration', () => {
  const output = exportConfig('rules:\n  eqeqeq: error\n');
  assert.equal(output, 'module.exports = {\n  "rules": {\n    "eqeqeq": "error"\n  }\n};');
});
