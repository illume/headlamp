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

import { describe, expect, test } from 'vitest';
import { serverForCluster } from './dynamicClusterSecurityHelpers';

const credentialedServers = ['identity:credential', ':credential', 'identity@'].map(
  authority => 'https://' + authority + '@cluster.example'
);

describe('serverForCluster', () => {
  test.each([
    null,
    {},
    { clusters: null },
    { clusters: 'invalid' },
    { clusters: [null] },
    { clusters: [{ name: 'test', server: 42 }] },
    { clusters: [{ name: 'test', server: '' }] },
    { clusters: [{ name: 'test', server: ' ' }] },
    { clusters: [{ name: 'test', server: 'https://cluster.example ' }] },
    { clusters: [{ name: 'test', server: 'cluster.example' }] },
    { clusters: [{ name: 'test', server: 'file:///kubeconfig' }] },
    { clusters: [{ name: 'test', server: 'javascript:alert(1)' }] },
    { clusters: [{ name: 'test', server: 'https://cluster.example/#fragment' }] },
  ])(
    'reports missing clusters for malformed config %j',
    async body => {
      const request = { get: async () => ({ json: async () => body }) };
      await expect(serverForCluster(request, 'test')).rejects.toThrow(
        'Cluster test did not expose a server in /config'
      );
    }
  );

  test.each([
    'http://127.0.0.1:6443',
    'https://cluster.example',
    'https://[2001:db8::1]:6443/api',
    'https://cluster.example/base/path?watch=true',
  ])('accepts the absolute API server URL %s', async server => {
    const request = {
      get: async () => ({ json: async () => ({ clusters: [{ name: 'test', server }] }) }),
    };

    await expect(serverForCluster(request, 'test')).resolves.toBe(server);
  });

  test.each([...credentialedServers, 'https://cluster.example:6443/base#watch'])(
    'rejects credentials or fragments in API server URL %s',
    async server => {
      const request = {
        get: async () => ({ json: async () => ({ clusters: [{ name: 'test', server }] }) }),
      };
      await expect(serverForCluster(request, 'test')).rejects.toThrow(
        'Cluster test did not expose a server in /config'
      );
    }
  );

  test('rejects generated authority strings that URL normalizes', async () => {
    const malformed = [
      'http:cluster.example',
      'https:/cluster.example',
      'https:\\\\cluster.example',
    ];
    for (let code = 0; code <= 32; code++) {
      const character = String.fromCharCode(code);
      malformed.push(`https://clu${character}ster.example`);
    }
    malformed.push('https://clu\u007fster.example', 'https://cluster.example\\child');

    for (const server of malformed) {
      const request = {
        get: async () => ({ json: async () => ({ clusters: [{ name: 'test', server }] }) }),
      };
      await expect(
        serverForCluster(request, 'test'),
        `accepted ${JSON.stringify(server)}`
      ).rejects.toThrow('Cluster test did not expose a server in /config');
    }
  });
});
