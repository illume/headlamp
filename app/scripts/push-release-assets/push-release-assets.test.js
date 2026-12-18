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
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('a partial replacement cannot leave the old checksum signature on the draft', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'headlamp-upload-'));
  const argv = process.argv;
  const token = process.env.GITHUB_TOKEN;
  t.after(() => {
    process.argv = argv;
    if (token === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = token;
    fs.rmSync(temp, { recursive: true, force: true });
  });

  const names = ['checksums.txt.sigstore.json', 'first.dmg', 'second.dmg', 'checksums.txt'];
  const assets = names.map((name, id) => ({ id, name }));
  const files = names.slice(1, 3).map(name => path.join(temp, name));
  files.forEach(file => fs.writeFileSync(file, 'replacement'));
  const changes = [];
  t.mock.method(globalThis, 'fetch', async (url, { method }) => {
    const { pathname, searchParams } = new URL(url);
    if (method === 'GET' && pathname.endsWith('/headlamp')) return Response.json({});
    if (method === 'GET' && pathname.endsWith('/releases')) {
      return Response.json([
        { id: 41, draft: true, name: 'headlamp-0.47.0-rc.1', tag_name: 'v0.47.0-rc.2', assets },
        { id: 42, draft: true, name: 'headlamp-0.47.0-rc.1', tag_name: 'v0.47.0-rc.1', assets },
      ]);
    }
    if (method === 'DELETE') {
      const { name } = assets[Number(pathname.split('/').pop())];
      changes.push(`delete ${name}`);
      if (name === 'second.dmg') {
        return Response.json({ message: 'replacement failed' }, { status: 422 });
      }
      return new Response(null, { status: 204 });
    }
    if (method === 'POST') {
      assert.ok(pathname.endsWith('/releases/42/assets'));
      changes.push(`upload ${searchParams.get('name')}`);
      return Response.json({}, { status: 201 });
    }
    assert.fail(`Unexpected request: ${method} ${pathname}`);
  });

  process.env.GITHUB_TOKEN = 'test';
  process.argv = [process.execPath, 'push-release-assets.js', '0.47.0-rc.1', ...files];
  await assert.rejects(import('./push-release-assets.js'), /replacement failed/);
  assert.deepEqual(changes, [
    'delete checksums.txt.sigstore.json',
    'delete first.dmg',
    'upload first.dmg',
    'delete second.dmg',
  ]);
});

test('a forced repair refuses a retagged release before deleting any assets', async t => {
  const argv = process.argv;
  const token = process.env.GITHUB_TOKEN;
  t.after(() => {
    process.argv = argv;
    if (token === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = token;
  });
  t.mock.method(globalThis, 'fetch', async (url, { method }) => {
    assert.equal(method, 'GET');
    const { pathname } = new URL(url);
    if (pathname.endsWith('/headlamp')) return Response.json({});
    assert.ok(pathname.endsWith('/releases/42'));
    return Response.json({
      id: 42,
      draft: false,
      name: 'headlamp-0.47.0-rc.1',
      tag_name: 'v0.47.0-rc.2',
      assets: [{ id: 1, name: 'checksums.txt.sigstore.json' }],
    });
  });
  process.env.GITHUB_TOKEN = 'test';
  process.argv = [
    process.execPath,
    'push-release-assets.js',
    '--force',
    '--release-id',
    '42',
    '0.47.0-rc.1',
    'first.dmg',
  ];
  await assert.rejects(import('./push-release-assets.js?repair'), /expected v0\.47\.0-rc\.1/);
});
