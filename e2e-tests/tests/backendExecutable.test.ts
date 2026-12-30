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
import path from 'node:path';
import { configuredBackendExecutable } from './backendExecutable';

describe('configuredBackendExecutable', () => {
  test('prefers the shared process E2E backend', () => {
    expect(
      configuredBackendExecutable({
        HEADLAMP_E2E_BACKEND: ' /tmp/shared-backend ',
        HEADLAMP_HELM_E2E_BACKEND: '/tmp/legacy-backend',
      })
    ).toBe('/tmp/shared-backend');
  });

  test('accepts the legacy Helm E2E backend', () => {
    expect(
      configuredBackendExecutable({
        HEADLAMP_HELM_E2E_BACKEND: ' /tmp/legacy-backend ',
      })
    ).toBe('/tmp/legacy-backend');
  });

  test('resolves relative paths from the invocation directory', () => {
    const invocationDirectory = path.resolve('test-invocation');

    expect(
      configuredBackendExecutable(
        {
          HEADLAMP_E2E_BACKEND: '../backend/headlamp-server',
        },
        invocationDirectory
      )
    ).toBe(path.resolve(invocationDirectory, '../backend/headlamp-server'));
  });

  test.each(['.', '..'])('resolves the path segment %p from the invocation directory', segment => {
    const invocationDirectory = path.resolve('test-invocation');

    expect(
      configuredBackendExecutable(
        {
          HEADLAMP_E2E_BACKEND: segment,
        },
        invocationDirectory
      )
    ).toBe(path.resolve(invocationDirectory, segment));
  });

  test('preserves bare commands for PATH lookup', () => {
    expect(
      configuredBackendExecutable(
        {
          HEADLAMP_E2E_BACKEND: 'headlamp-server',
        },
        path.resolve('test-invocation')
      )
    ).toBe('headlamp-server');
  });

  test('expands the current-user home marker before resolving executable paths', () => {
    const home = path.resolve('test-home');
    for (const relative of ['', 'bin', 'nested/bin/headlamp-server']) {
      for (const separator of ['/', '\\']) {
        const configured = relative ? `~${separator}${relative}` : '~';
        expect(
          configuredBackendExecutable(
            { HEADLAMP_E2E_BACKEND: configured },
            path.resolve('test-invocation'),
            home
          )
        ).toBe(relative ? path.resolve(home, relative.replaceAll('/', path.sep)) : home);
      }
    }
    expect(() =>
      configuredBackendExecutable({ HEADLAMP_E2E_BACKEND: '~other/bin' })
    ).toThrow(/home directory marker/);
  });

  test('rejects NUL bytes before spawning a path', () => {
    for (let position = 0; position <= 8; position++) {
      const prefix = 'abcdefg h'.slice(0, position);
      const suffix = 'abcdefg h'.slice(position);
      expect(() =>
        configuredBackendExecutable({ HEADLAMP_E2E_BACKEND: `${prefix}\0${suffix}` })
      ).toThrow(/NUL/);
    }
  });

  test('requests a checkout build when neither variable has a value', () => {
    expect(
      configuredBackendExecutable({
        HEADLAMP_E2E_BACKEND: ' ',
        HEADLAMP_HELM_E2E_BACKEND: '',
      })
    ).toBeUndefined();
  });
});
