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

import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyPlatformMetadata } from '../scripts/build-manifest.ts';
import { resolveLocalPluginArchive } from '../scripts/setup-plugins.ts';
import { loadManagedPolicy } from './managedPolicy';
import { isProtocolUrl } from './protocol';
import { getShellEnv } from './shellEnv';

const fuzzDirectory = path.resolve(`.property-fuzz-${process.pid}`);

beforeAll(() => {
  fs.mkdirSync(fuzzDirectory, { recursive: true });
});

afterAll(() => {
  fs.rmSync(fuzzDirectory, { force: true, recursive: true });
});

describe('deterministic property fuzzing', () => {
  it('preserves every syntactically valid environment key exactly once', async () => {
    const keys = ['__proto__', 'constructor', 'toString', 'hasOwnProperty'];
    const stdout = keys.map((key, index) => `${key}=value-${index}`).join('\0') + '\0';

    const environment = await getShellEnv({
      platform: 'linux',
      environment: {},
      getShell: async () => '/bin/sh',
      execute: async () => stdout,
    });

    for (const [index, key] of keys.entries()) {
      expect(Object.hasOwn(environment, key)).toBe(true);
      expect(environment[key]).toBe(`value-${index}`);
    }
  });

  it('ignores relative managed-policy fallbacks regardless of spelling', async () => {
    const relativePolicy = path.relative(
      process.cwd(),
      path.join(fuzzDirectory, 'managed-policy.json')
    );
    const traversalRoot = path.relative(process.cwd(), path.join(fuzzDirectory, 'nested'));
    fs.mkdirSync(path.resolve(traversalRoot), { recursive: true });
    fs.writeFileSync(relativePolicy, JSON.stringify({ backend: { 'log-level': 'debug' } }));
    const spellings = [
      relativePolicy,
      `./${relativePolicy}`,
      `${traversalRoot}/../${relativePolicy}`,
    ];

    for (const settingsPath of spellings) {
      const result = await loadManagedPolicy({
        platform: 'aix',
        env: { HEADLAMP_ADMIN_SETTINGS: settingsPath },
        userDataPath: fuzzDirectory,
      });
      expect(result).toEqual({ backend: {} });
    }
  });

  it('rejects unsupported platform metadata keys', () => {
    const unknownPlatforms = ['darwin', 'windows', 'linux2', 'constructor', ''];

    for (const platform of unknownPlatforms) {
      expect(() => applyPlatformMetadata({}, { platforms: { [platform]: {} } })).toThrow(
        `Unsupported build manifest platform: ${platform}`
      );
    }
  });

  it('accepts safe local archives whose names begin with path dots', () => {
    const manifestPath = path.join(fuzzDirectory, 'plugins', 'manifest.json');
    const archives = ['..plugin.tar.gz', '...plugin.tar.gz', '.plugin.tar.gz'];
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    fs.writeFileSync(manifestPath, '{}');
    for (const archive of archives) {
      fs.writeFileSync(path.join(path.dirname(manifestPath), archive), archive);
    }

    for (const archive of archives) {
      expect(resolveLocalPluginArchive(manifestPath, archive)).toBe(
        path.resolve(path.dirname(manifestPath), archive)
      );
    }
  });

  it('rejects protocol hosts that cannot name one stable app route', () => {
    const unsafeHosts = ['.', '..', '%00', '%0a', '%2e', '%2f', '%5c', '%25', '%zz'];

    for (const host of unsafeHosts) {
      const value = `headlamp://${host}/route`;
      expect(isProtocolUrl(value, 'headlamp'), value).toBe(false);
    }
    expect(isProtocolUrl('headlamp://oauth.example/callback', 'headlamp')).toBe(true);
  });
});
