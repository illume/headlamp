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
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { ESLint } = require('eslint');
const { validatePluginManifest, validateSourcePolicy } = require('../bin/plugin-policy');

function fixture(t, manifest = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-policy-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.writeFileSync(path.join(folder, 'README.md'), '# Test plugin\n');
  fs.mkdirSync(path.join(folder, 'src'));
  fs.writeFileSync(
    path.join(folder, 'package.json'),
    JSON.stringify({
      name: 'test-plugin',
      version: '1.0.0',
      description: 'A test plugin',
      devDependencies: { '@kinvolk/headlamp-plugin': '^0.15.0' },
      headlamp: { i18n: ['en', 'de-DE'], extraDist: ['assets'], routes: ['/example'] },
      ...manifest,
    })
  );
  return folder;
}

test('plugin manifest validation accepts valid metadata and excludes optional ArtifactHub fields', t => {
  const folder = fixture(t);
  assert.deepEqual(validatePluginManifest(folder), []);
});

test('plugin manifest validation reports malformed metadata, paths, routes and ArtifactHub fields', t => {
  const folder = fixture(t, {
    version: 'latest',
    description: '',
    headlamp: {
      i18n: ['english'],
      extraDist: { '../secret': 'safe', safe: '../../secret' },
      routes: ['/ok', '/ok', 'bad'],
    },
    artifacthub: { title: 'Plugin', url: 'https://example.test/plugin' },
    engines: { headlamp: 'not-a-range' },
  });
  const errors = validatePluginManifest(folder);
  assert.ok(errors.some(error => error.includes('"version"')));
  assert.ok(errors.some(error => error.includes('description')));
  assert.ok(errors.some(error => error.includes('i18n')));
  assert.ok(errors.some(error => error.includes('extraDist')));
  assert.ok(errors.some(error => error.includes('duplicate')));
  assert.ok(errors.some(error => error.includes('artifacthub.repoName')));
  assert.ok(errors.some(error => error.includes('artifacthub.url')));
});

test('plugin manifest validation requires compatible SDK metadata and a useful README', t => {
  const folder = fixture(t, {
    devDependencies: { '@kinvolk/headlamp-plugin': 'latest' },
  });
  fs.writeFileSync(path.join(folder, 'README.md'), 'No title\n');
  const errors = validatePluginManifest(folder);
  assert.ok(errors.some(error => error.includes('valid version range')));
  assert.ok(errors.some(error => error.includes('README.md')));
});

test('plugin suppression policy accepts justified narrow suppressions and requires issue links', t => {
  const folder = fixture(t);
  const source = path.join(folder, 'src/index.tsx');
  fs.writeFileSync(
    source,
    '// eslint-disable-next-line no-unused-vars -- Issue: https://github.com/kubernetes-sigs/headlamp/issues/181\nexport {};\n'
  );
  assert.deepEqual(validateSourcePolicy(folder), []);
  fs.writeFileSync(
    source,
    '/* eslint-disable no-console */\n// @ts-ignore -- Issue: https://github.com/kubernetes-sigs/headlamp/issues/181\n'
  );
  assert.match(validateSourcePolicy(folder)[0], /@ts-ignore is not allowed/);
});

test('shared ESLint policy rejects debug output, any, casts, callbacks and spec filenames', async () => {
  const eslint = new ESLint({
    useEslintrc: false,
    overrideConfigFile: path.join(__dirname, '../config/eslint-policy.js'),
    resolvePluginsRelativeTo: path.join(__dirname, '..'),
  });
  const invalid = await eslint.lintText(
    'const value: any = input as unknown; values.map(function (item) { console.log(item); return item; }); debugger;',
    { filePath: path.join(__dirname, '../src/Thing.tsx') }
  );
  const specName = await eslint.lintText('export const value = 1;', {
    filePath: path.join(__dirname, '../src/Thing.spec.tsx'),
  });
  const rules = [
    ...invalid[0].messages.map(message => message.ruleId),
    ...specName[0].messages.map(message => message.ruleId),
  ];
  assert.ok(rules.includes('no-console'));
  assert.ok(rules.includes('no-debugger'));
  assert.ok(rules.includes('@typescript-eslint/no-explicit-any'));
  assert.ok(rules.includes('@typescript-eslint/consistent-type-assertions'));
  assert.ok(rules.includes('prefer-arrow-callback'));
  assert.ok(rules.includes('check-file/filename-blocklist'));

  const valid = await eslint.lintText('export const values = [1, 2].map(item => item);', {
    filePath: path.join(__dirname, '../src/Thing.tsx'),
  });
  assert.deepEqual(valid[0].messages, []);
});
