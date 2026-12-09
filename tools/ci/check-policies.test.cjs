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
const { checkFilename, checkLines, runEslint } = require('./check-policies.cjs');

test('policy checks accept typed code, linked tasks, narrow suppressions and exclusions', () => {
  assert.deepEqual(
    checkLines('frontend/src/components/example/Widget.tsx', [
      { number: 1, text: 'const value: string = "ok";' },
      {
        number: 2,
        text: '// eslint-disable-next-line no-warning -- Issue: https://github.com/kubernetes-sigs/headlamp/issues/1',
      },
      {
        number: 3,
        text: '// TODO Issue: https://github.com/kubernetes-sigs/headlamp/issues/2',
      },
    ]),
    []
  );
  assert.equal(
    checkLines('backend/example.go', [{ number: 1, text: '// TODO list #123' }]).length,
    1
  );
});

test('policy checks reject Go debug output, unlinked tasks and invalid suppressions', () => {
  const findings = checkLines('frontend/src/components/example/Widget.tsx', [
    { number: 1, text: '// FIXME: revisit later' },
    { number: 2, text: '/* eslint-disable no-console */' },
  ]);
  assert.equal(findings.length, 2);
  assert.match(
    checkLines('backend/pkg/example/example.go', [{ number: 1, text: 'fmt.Println("debug")' }])[0],
    /Go debug output/
  );
});

test('filename policy checks components, tests, extensions and directories', () => {
  assert.deepEqual(checkFilename('plugins/example/src/widgets/ClusterWidget.tsx'), []);
  assert.deepEqual(checkFilename('plugins/example/src/widgets/useCluster.tsx'), []);
  assert.equal(checkFilename('plugins/example/src/BadDirectory/clusterWidget.tsx').length, 2);
  assert.match(
    checkFilename('plugins/example/src/widgets/ClusterWidget.spec.tsx')[0],
    /<subject>\.test/
  );
  assert.deepEqual(checkFilename('tools/ci/check-policies.cjs'), []);
});

test('ESLint policy enforces JS and TypeScript rules on newly added lines only', t => {
  const file = 'plugins/headlamp-plugin/test/policy-fixture.tsx';
  fs.writeFileSync(file, 'export const unsafe: any = 1;\n');
  t.after(() => fs.rmSync(file, { force: true }));
  const result = runEslint([file], new Map([[file, new Set([1])]]), new Set(), false);
  assert.ok(result.some(finding => finding.includes('@typescript-eslint/no-explicit-any')));
  assert.deepEqual(runEslint([], new Map(), new Set(), false), []);
  assert.match(
    runEslint([file], new Map(), new Set(), false, () => ({
      status: 2,
      stdout: '',
      stderr: 'invalid ESLint config',
    }))[0],
    /invalid ESLint config/
  );
});
