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
const { selectGenerators } = require('./check-generated.cjs');

test('generated-file checks select only the affected workspace generators', () => {
  assert.deepEqual(
    selectGenerators(['frontend/src/components/App.tsx']).map(item => item.name),
    ['frontend translations']
  );
  assert.deepEqual(
    selectGenerators(['app/electron/main.ts']).map(item => item.name),
    ['app translations']
  );
  assert.deepEqual(
    selectGenerators(['frontend/src/styles.css', 'docs/contributing.md']),
    []
  );
});

test('generated-file checks run both workspaces for shared changes', () => {
  assert.deepEqual(
    selectGenerators(['app/electron/main.ts', 'frontend/src/index.tsx']).map(item => item.name),
    ['frontend translations', 'app translations']
  );
});
