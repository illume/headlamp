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

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Command } from 'commander';
import inquirer from 'inquirer';
import { registerReleaseWorkflows } from './release-workflows.js';

function run(...args: string[]) {
  const program = new Command().exitOverride().configureOutput({ writeErr: () => {} });
  registerReleaseWorkflows(program);
  return program.parseAsync(args, { from: 'user' });
}

test('draft and upload dispatch the main workflows with the requested version and tested IDs', async t => {
  const token = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = 'test';
  t.after(() => {
    if (token === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = token;
  });
  const log = t.mock.method(console, 'log', () => {});
  const requests: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push([init.method, new URL(url).pathname, JSON.parse(String(init.body))]);
    return Response.json({ workflow_run_id: 987 });
  });
  await run('draft', 'v0.47.0-rc.1', '--force');
  await run('upload', '0.47.0-rc.1', '--run-ids', '101, 202,303', '--force');
  const base = '/repos/kubernetes-sigs/headlamp/actions/workflows';
  assert.deepEqual(requests, [
    ['POST', `${base}/draft-release.yml/dispatches`, {
      ref: 'main', inputs: { releaseName: '0.47.0-rc.1' }, return_run_details: true
    }],
    ['POST', `${base}/push-release-assets.yml/dispatches`, {
      ref: 'main', inputs: { release_name: '0.47.0-rc.1', run_ids: '101,202,303' }, return_run_details: true
    }]
  ]);
  assert.ok(log.mock.calls.some(call => String(call.arguments[0]).includes('/actions/runs/987')));
});

test('invalid inputs and declined confirmations never dispatch a release workflow', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected request'));
  t.mock.method(inquirer, 'prompt', async () => ({ confirmed: false }));
  await assert.rejects(run('draft', '0.47.0rc1'), /Invalid release version/);
  await assert.rejects(run('upload', '0.47.0'), /required option/);
  for (const ids of ['0', '12,12', '12,', '12,mac', '1,2,3,4']) {
    await assert.rejects(run('upload', '0.47.0', '--run-ids', ids), /distinct positive/);
  }
  await run('draft', '0.47.0');
  await run('upload', '0.47.0', '--run-ids', '101');
  assert.equal(fetch.mock.callCount(), 0);
});
