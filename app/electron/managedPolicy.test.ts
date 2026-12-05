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
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyManagedBackendPolicy, loadManagedPolicy } from './managedPolicy';

const temporaryDirectories: string[] = [];

function temporaryDirectory(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'headlamp-policy-'));
  temporaryDirectories.push(directory);
  return directory;
}

function registryResult(value: string, kind = 'String'): string {
  return JSON.stringify({ found: true, kind, value });
}

afterEach(() => {
  vi.restoreAllMocks();
  temporaryDirectories
    .splice(0)
    .forEach(directory => fs.rmSync(directory, { recursive: true, force: true }));
});

describe('managed desktop policy', () => {
  it('loads Windows registry policy and materializes admin settings', () => {
    const run = vi.fn(() =>
      registryResult('{"defaults":{"theme":"dark"},"backend":{"log-level":"warn"}}')
    ) as any;
    const directory = temporaryDirectory();

    const policy = loadManagedPolicy({
      platform: 'win32',
      env: {},
      userDataPath: directory,
      run,
    });

    expect(policy.source).toBe('windows-registry');
    expect(policy.backend).toEqual({ 'log-level': 'warn' });
    expect(run).toHaveBeenCalledWith(
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', expect.stringContaining('OutputEncoding')],
      expect.objectContaining({
        encoding: 'utf8',
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    );
    expect(JSON.parse(fs.readFileSync(policy.adminSettingsPath!, 'utf8'))).toEqual({
      defaults: { theme: 'dark' },
    });
  });

  it('uses the product name for the Windows policy location', () => {
    const run = vi.fn(() => registryResult('{"defaults":{"theme":"dark"}}')) as any;
    const directory = temporaryDirectory();

    const policy = loadManagedPolicy({
      platform: 'win32',
      env: {},
      userDataPath: directory,
      run,
      productName: 'Example Desktop',
    });

    expect(policy.source).toBe('windows-registry');
    expect(run.mock.calls[0][2]).toMatchObject({ timeout: 5000, encoding: 'utf8' });
    expect(run.mock.calls[0][1][3]).toContain(String.raw`Software\Policies\example-desktop`);
    expect(policy.adminSettingsPath).toBe(path.join(directory, 'managed-policy-settings.json'));
  });

  it('loads multiline JSON from a Windows registry value', () => {
    const run = vi.fn(() =>
      registryResult('{\n  "backend": {\n    "log-level": "warn"\n  }\n}')
    ) as any;

    const policy = loadManagedPolicy({
      platform: 'win32',
      env: {},
      userDataPath: temporaryDirectory(),
      run,
    });

    expect(policy.backend).toEqual({ 'log-level': 'warn' });
  });

  it('reads non-ASCII Windows policy values using UTF-8 output', () => {
    const policy = loadManagedPolicy({
      platform: 'win32',
      env: {},
      userDataPath: temporaryDirectory(),
      run: vi.fn(() =>
        registryResult('{"defaults":{"plugins":{"example":{"label":"こんにちは 🌐"}}}}')
      ) as any,
    });

    expect(JSON.parse(fs.readFileSync(policy.adminSettingsPath!, 'utf8'))).toEqual({
      defaults: { plugins: { example: { label: 'こんにちは 🌐' } } },
    });
  });

  it('propagates Windows registry access failures and falls back only when the value is absent', () => {
    const accessError = Object.assign(new Error('registry access denied'), {
      status: 1,
      stderr: Buffer.from('Access is denied'),
    });
    expect(() =>
      loadManagedPolicy({
        platform: 'win32',
        env: {},
        userDataPath: temporaryDirectory(),
        run: vi.fn(() => {
          throw accessError;
        }) as any,
      })
    ).toThrow(accessError);

    const policy = loadManagedPolicy({
      platform: 'win32',
      env: {},
      userDataPath: temporaryDirectory(),
      run: vi.fn(() => '{"found":false}') as any,
    });
    expect(policy).toEqual({ backend: {} });
  });

  it('rejects malformed enterprise policy instead of falling back', () => {
    expect(() =>
      loadManagedPolicy({
        platform: 'win32',
        env: {},
        userDataPath: temporaryDirectory(),
        run: vi.fn(() => registryResult('[]')) as any,
      })
    ).toThrow(/must contain a JSON object/);

    expect(() =>
      loadManagedPolicy({
        platform: 'darwin',
        env: {},
        userDataPath: temporaryDirectory(),
        run: vi.fn(() => 'not-json') as any,
      })
    ).toThrow(/must contain a JSON object/);
  });

  it('loads a macOS managed preference', () => {
    const run = vi.fn(() => '{"backend":{"cache-enabled":true}}') as any;

    const policy = loadManagedPolicy({
      platform: 'darwin',
      env: {},
      userDataPath: temporaryDirectory(),
      run,
    });

    expect(policy.source).toBe('macos-managed-preferences');
    expect(policy.backend).toEqual({ 'cache-enabled': true });
    expect(run).toHaveBeenCalledWith(
      '/usr/bin/defaults',
      ['read', '/Library/Managed Preferences/com.microsoft.Headlamp', 'PolicyJSON'],
      expect.objectContaining({
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    );
  });

  it('falls back only when a macOS managed preference is absent', () => {
    const domain = '/Library/Managed Preferences/com.microsoft.Headlamp';
    const missingError = Object.assign(new Error('defaults read failed'), {
      status: 1,
      stderr: Buffer.from(`The domain/default pair of (${domain}, PolicyJSON) does not exist`),
    });
    const policy = loadManagedPolicy({
      platform: 'darwin',
      env: {},
      userDataPath: temporaryDirectory(),
      run: vi.fn(() => {
        throw missingError;
      }) as any,
    });
    expect(policy).toEqual({ backend: {} });

    const accessError = Object.assign(new Error('defaults read failed'), {
      status: 1,
      stderr: Buffer.from('Permission denied'),
    });
    expect(() =>
      loadManagedPolicy({
        platform: 'darwin',
        env: {},
        userDataPath: temporaryDirectory(),
        run: vi.fn(() => {
          throw accessError;
        }) as any,
      })
    ).toThrow(accessError);
  });

  it('passes an invalid explicit file to the backend for fail-closed validation', () => {
    const directory = temporaryDirectory();
    const filename = path.join(directory, 'invalid.json');
    fs.writeFileSync(filename, 'not json');

    const policy = loadManagedPolicy({
      platform: 'win32',
      env: { HEADLAMP_ADMIN_SETTINGS: filename },
      userDataPath: directory,
      run: vi.fn() as any,
    });

    expect(policy.source).toBe('managed-file');
    expect(policy.adminSettingsPath).toBe(filename);
  });

  it('does not double-decode a JSON string in a policy file', () => {
    const directory = temporaryDirectory();
    const filename = path.join(directory, 'string.json');
    fs.writeFileSync(filename, '"{}"');

    const policy = loadManagedPolicy({
      platform: 'linux',
      env: { HEADLAMP_ADMIN_SETTINGS: filename },
      userDataPath: directory,
    });

    expect(policy.adminSettingsPath).toBe(filename);
  });

  it('does not hide unexpected policy file access failures', () => {
    const filename = path.join(temporaryDirectory(), 'policy.json');
    const error = Object.assign(new Error('access denied'), { code: 'EACCES' });
    vi.spyOn(fs, 'readFileSync').mockImplementation(() => {
      throw error;
    });

    expect(() =>
      loadManagedPolicy({
        platform: 'linux',
        env: { HEADLAMP_ADMIN_SETTINGS: filename },
        userDataPath: temporaryDirectory(),
      })
    ).toThrow('access denied');
  });

  it('keeps backend policy out of the browser admin settings document', () => {
    const directory = temporaryDirectory();
    const filename = path.join(directory, 'policy.json');
    fs.writeFileSync(filename, '{"defaults":{"theme":"dark"},"backend":{"log-level":"warn"}}');

    const policy = loadManagedPolicy({
      platform: 'linux',
      env: { HEADLAMP_ADMIN_SETTINGS: filename },
      userDataPath: directory,
    });

    expect(JSON.parse(fs.readFileSync(policy.adminSettingsPath!, 'utf8'))).toEqual({
      defaults: { theme: 'dark' },
    });
    expect(applyManagedBackendPolicy(policy, {}, []).diagnostics).toEqual(
      expect.arrayContaining([
        { key: 'settings', source: 'managed-file' },
        { key: 'backend.log-level', source: 'managed-file' },
      ])
    );
    expect(
      applyManagedBackendPolicy(policy, { HEADLAMP_CONFIG_LOG_LEVEL: 'debug' }, []).diagnostics
    ).toContainEqual({ key: 'backend.log-level', source: 'environment' });
  });

  it('uses the app bundle identifier for macOS managed preferences', () => {
    const run = vi.fn(() => '{"backend":{"cache-enabled":true}}') as any;

    loadManagedPolicy({
      platform: 'darwin',
      env: {},
      userDataPath: temporaryDirectory(),
      run,
      productName: 'Example Desktop',
      appId: 'io.example.desktop',
    });

    expect(run).toHaveBeenCalledWith(
      '/usr/bin/defaults',
      ['read', '/Library/Managed Preferences/io.example.desktop', 'PolicyJSON'],
      expect.objectContaining({ timeout: 5000 })
    );
  });

  it('applies command line, environment, policy, then default precedence', () => {
    const result = applyManagedBackendPolicy(
      {
        source: 'windows-registry',
        backend: {
          'log-level': 'warn',
          'cache-enabled': true,
          'watch-plugins-changes': false,
        },
      },
      { HEADLAMP_CONFIG_CACHE_ENABLED: 'false' },
      ['--log-level=debug']
    );

    expect(result.environment.HEADLAMP_CONFIG_CACHE_ENABLED).toBe('false');
    expect(result.environment.HEADLAMP_CONFIG_WATCH_PLUGINS_CHANGES).toBe('false');
    expect(result.environment.HEADLAMP_CONFIG_LOG_LEVEL).toBeUndefined();
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        { key: 'backend.log-level', source: 'command-line' },
        { key: 'backend.cache-enabled', source: 'environment' },
        { key: 'backend.watch-plugins-changes', source: 'windows-registry' },
        { key: 'backend.pod-debug-image', source: 'default' },
      ])
    );
  });

  it('ignores backend options outside the allowlist or with the wrong type', () => {
    const result = applyManagedBackendPolicy(
      {
        source: 'managed-file',
        backend: { 'listen-addr': '0.0.0.0', 'cache-enabled': 'yes' },
      },
      {},
      []
    );

    expect(result.environment).toEqual({});
  });

  it('treats a null backend policy as empty', () => {
    const directory = temporaryDirectory();
    const filename = path.join(directory, 'policy.json');
    fs.writeFileSync(filename, '{"backend":null}');

    const policy = loadManagedPolicy({
      platform: 'linux',
      env: { HEADLAMP_ADMIN_SETTINGS: filename },
      userDataPath: directory,
    });

    expect(policy.backend).toEqual({});
    expect(() => applyManagedBackendPolicy(policy, {}, [])).not.toThrow();
  });
});
