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
const fs = require('node:fs');
const { test } = require('node:test');
const { load } = require('./helpers/source.cjs');

test('translation configuration rejects path-like locales and removes duplicates', t => {
  const cwd = process.cwd();
  const directory = fs.mkdtempSync(`.i18next-config-test-${process.pid}-`);
  process.chdir(directory);
  t.after(() => {
    process.chdir(cwd);
    fs.rmSync(directory, { recursive: true, force: true });
  });

  fs.writeFileSync(
    'package.json',
    JSON.stringify({ headlamp: { i18n: ['de', 'de', '../outside'] } })
  );
  assert.throws(
    () => load('config/i18next.config.cjs'),
    /locales must be single path segments/
  );
  fs.writeFileSync('package.json', JSON.stringify({ headlamp: { i18n: ['de', 'de'] } }));
  assert.equal(load('config/i18next.config.cjs').locales.join(','), 'de');
});
