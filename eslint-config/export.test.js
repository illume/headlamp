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
const vm = require('node:vm');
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

test('ESLint YAML export preserves __proto__ keys as own properties', () => {
  for (const depth of [0, 1, 2, 4]) {
    let source = '__proto__: safe\n';
    for (let index = 0; index < depth; index++) {
      source = `level${index}:\n${source
        .split('\n')
        .map(line => (line ? `  ${line}` : line))
        .join('\n')}`;
    }

    const module = { exports: undefined };
    vm.runInNewContext(exportConfig(source), { module });
    let actual = module.exports;
    for (let index = depth - 1; index >= 0; index--) {
      actual = actual[`level${index}`];
    }

    assert.equal(Object.prototype.hasOwnProperty.call(actual, '__proto__'), true);
    assert.equal(actual.__proto__, 'safe');
  }
});

test('ESLint YAML export rejects tagged and non-finite values that JSON would corrupt', () => {
  for (const source of [
    'rules: !!set {eqeqeq: null}',
    'settings: !!omap [{name: value}]',
    'date: !!timestamp 2020-01-01',
    'limit: .inf',
  ]) {
    assert.throws(
      () => parseConfig(source),
      /only JSON-compatible YAML values/,
      `accepted ${source}`
    );
  }
});

test('ESLint YAML export rejects negative zero at generated nesting positions', () => {
  const values = ['-0', '-0.0', '-0e3'];
  for (const depth of [0, 1, 2, 8]) {
    for (const value of values) {
      let source = `value: ${value}\n`;
      for (let index = 0; index < depth; index++) {
        source = `level${index}:\n${source
          .split('\n')
          .map(line => (line ? `  ${line}` : line))
          .join('\n')}`;
      }
      assert.throws(() => parseConfig(source), /only JSON-compatible YAML values/);
    }
  }
});
