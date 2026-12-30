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

import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import envPaths from './env-paths';

describe.runIf(process.platform === 'linux')('Linux environment paths', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('ignores relative XDG base directories', () => {
    vi.stubEnv('XDG_CONFIG_HOME', 'relative/config');
    vi.stubEnv('XDG_DATA_HOME', 'relative/data');
    vi.stubEnv('XDG_CACHE_HOME', 'relative/cache');
    vi.stubEnv('XDG_STATE_HOME', 'relative/state');

    const paths = envPaths('Headlamp');

    expect(paths.config).toBe(path.join(os.homedir(), '.config', 'Headlamp-nodejs'));
    expect(paths.data).toBe(path.join(os.homedir(), '.local', 'share', 'Headlamp-nodejs'));
    expect(paths.cache).toBe(path.join(os.homedir(), '.cache', 'Headlamp-nodejs'));
    expect(paths.log).toBe(path.join(os.homedir(), '.local', 'state', 'Headlamp-nodejs'));
  });

  it('rejects an application name that escapes the configured directories', () => {
    expect(() => envPaths('../escape')).toThrow('path-safe application name');
  });
});

describe('Windows environment paths', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('ignores relative application data directories', () => {
    const originalPlatform = process.platform;
    Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' });
    vi.stubEnv('APPDATA', '\\x');
    vi.stubEnv('LOCALAPPDATA', '\\y');

    try {
      const paths = envPaths('Headlamp');

      expect(paths.config.startsWith('relative')).toBe(false);
      expect(paths.data.startsWith('relative')).toBe(false);
    } finally {
      Object.defineProperty(process, 'platform', { configurable: true, value: originalPlatform });
    }
  });

  it('rejects every unsafe Windows application-name character deterministically', () => {
    const originalPlatform = process.platform;
    Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' });
    const unsafeNames = [
      'with:colon',
      'with|pipe',
      'with?query',
      'with*wildcard',
      'with"quote',
      'trailing.',
      'trailing ',
      'CON',
      'nul.txt',
      'LPT1',
      `control${String.fromCharCode(31)}`,
    ];

    try {
      for (const name of unsafeNames) {
        expect(() => envPaths(name, { suffix: '' }), name).toThrow('path-safe application name');
      }
    } finally {
      Object.defineProperty(process, 'platform', { configurable: true, value: originalPlatform });
    }
  });
});
