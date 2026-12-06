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

test('plugin source policy accepts justified narrow suppressions and rejects debug code and broad rules', t => {
  const folder = fixture(t);
  const source = path.join(folder, 'src/index.tsx');
  fs.writeFileSync(
    source,
    '// eslint-disable-next-line no-unused-vars -- Issue: https://github.com/kubernetes-sigs/headlamp/issues/181\nexport {};\n'
  );
  assert.deepEqual(validateSourcePolicy(folder), []);
  fs.writeFileSync(source, 'console.log("debug");\n/* eslint-disable */\n// @ts-ignore\n');
  assert.equal(validateSourcePolicy(folder).length, 3);
  fs.writeFileSync(source, 'const value = source as unknown as Result;\n');
  assert.match(validateSourcePolicy(folder)[0], /unsafe casts/);
});
