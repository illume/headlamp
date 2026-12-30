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

describe('serverForCluster', () => {
  test.each([
    null,
    {},
    { clusters: null },
    { clusters: 'invalid' },
    { clusters: [null] },
    { clusters: [{ name: 'test', server: 42 }] },
  ])(
    'reports missing clusters for malformed config %j',
    async body => {
      const request = { get: async () => ({ json: async () => body }) };
      await expect(serverForCluster(request, 'test')).rejects.toThrow(
        'Cluster test did not expose a server in /config'
      );
    }
  );
});
