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

function commandResult(stdout: string | Buffer) {
  return Promise.resolve({ stdout, stderr: Buffer.alloc(0) });
}

function registryRun(
  value: string,
  kind = 'REG_SZ'
): any {
  return vi.fn(async (_file: string, args: string[]) => {
    if (args[1] === String.raw`HKLM\Software\Policies`) {
      return {
        stdout: Buffer.from(String.raw`HKEY_LOCAL_MACHINE\Software\Policies\headlamp`),
        stderr: Buffer.alloc(0),
      };
    }
    if (args.includes('/v')) {
      return { stdout: Buffer.from(`\r\n    PolicyJSON    ${kind}    ${value}\r\n`), stderr: Buffer.alloc(0) };
    }
    return { stdout: Buffer.from(`    PolicyJSON    ${kind}    ${value}`), stderr: Buffer.alloc(0) };
  });
}

function macOSPlist(value: string): string {
  const escaped = value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>PolicyJSON</key><string>${escaped}</string>
</dict></plist>`;
}

afterEach(() => {
  vi.restoreAllMocks();
  temporaryDirectories
    .splice(0)
    .forEach(directory => fs.rmSync(directory, { recursive: true, force: true }));
});

describe('managed desktop policy', () => {
  it('loads Windows registry policy and materializes admin settings', async () => {
    const run = registryRun('{"defaults":{"theme":"dark"},"backend":{"log-level":"warn"}}');
    const directory = temporaryDirectory();

    const policy = await loadManagedPolicy({
      platform: 'win32',
      env: {},
      userDataPath: directory,
      run,
    });

    expect(policy.source).toBe('windows-registry');
    expect(policy.backend).toEqual({ 'log-level': 'warn' });
    expect(run.mock.calls.every(([file]: [string]) => !file.toLowerCase().includes('powershell')))
      .toBe(true);
    expect(run).toHaveBeenLastCalledWith(
      String.raw`C:\Windows\System32\reg.exe`,
      ['query', String.raw`HKLM\Software\Policies\headlamp`, '/v', 'PolicyJSON', '/reg:64'],
      expect.objectContaining({ encoding: 'buffer', timeout: 5000 })
    );
    expect(JSON.parse(fs.readFileSync(policy.adminSettingsPath!, 'utf8'))).toEqual({
      defaults: { theme: 'dark' },
    });
  });

  it('uses the product name for the Windows policy location', async () => {
    const run = vi.fn(async (_file: string, args: string[]) => {
      const policyPath = String.raw`HKEY_LOCAL_MACHINE\Software\Policies\example-desktop`;
      if (args[1] === String.raw`HKLM\Software\Policies`) {
        return commandResult(policyPath);
      }
      if (args.includes('/v')) {
        return commandResult('    PolicyJSON    REG_SZ    {"defaults":{"theme":"dark"}}');
      }
      return commandResult('    PolicyJSON    REG_SZ    {}');
    });
    const directory = temporaryDirectory();

    const policy = await loadManagedPolicy({
      platform: 'win32',
      env: {},
      userDataPath: directory,
      run,
      productName: 'Example Desktop',
    });

    expect(policy.source).toBe('windows-registry');
    expect(run).toHaveBeenNthCalledWith(
      1,
      expect.any(String),
      expect.any(Array),
      expect.objectContaining({ timeout: 5000, encoding: 'buffer' })
    );
    expect(run.mock.calls[2][1]).toContain(
      String.raw`HKLM\Software\Policies\example-desktop`
    );
    expect(policy.adminSettingsPath).toBe(path.join(directory, 'managed-policy-settings.json'));
  });

  it('loads multiline JSON from a Windows registry value', async () => {
    const run = registryRun('{\n  "backend": {\n    "log-level": "warn"\n  }\n}');

    const policy = await loadManagedPolicy({
      platform: 'win32',
      env: {},
      userDataPath: temporaryDirectory(),
      run,
    });

    expect(policy.backend).toEqual({ 'log-level': 'warn' });
  });

  it('reads non-ASCII Windows policy values from Unicode output', async () => {
    const run = registryRun('{"defaults":{"plugins":{"example":{"label":"こんにちは 🌐"}}}}');
    run.mockImplementation(async (_file: string, args: string[]) => {
      const text = Buffer.from(
        args[1] === String.raw`HKLM\Software\Policies`
          ? String.raw`HKEY_LOCAL_MACHINE\Software\Policies\headlamp`
          : args.includes('/v')
            ? 'PolicyJSON    REG_SZ    {"defaults":{"plugins":{"example":{"label":"こんにちは 🌐"}}}}'
            : 'PolicyJSON    REG_SZ    {}'
      );
      return {
        stdout: Buffer.from('\ufeff' + text.toString(), 'utf16le'),
        stderr: Buffer.alloc(0),
      };
    });
    const policy = await loadManagedPolicy({
      platform: 'win32',
      env: {},
      userDataPath: temporaryDirectory(),
      run,
    });

    expect(JSON.parse(fs.readFileSync(policy.adminSettingsPath!, 'utf8'))).toEqual({
      defaults: { plugins: { example: { label: 'こんにちは 🌐' } } },
    });
  });

  it('propagates Windows registry access failures and falls back only when the value is absent', async () => {
    const accessError = Object.assign(new Error('registry access denied'), {
      status: 1,
      stderr: Buffer.from('Access is denied'),
    });
    await expect(
      loadManagedPolicy({
        platform: 'win32',
        env: {},
        userDataPath: temporaryDirectory(),
        run: vi.fn(() => {
          throw accessError;
        }),
      })
    ).rejects.toThrow(accessError);

    const policy = await loadManagedPolicy({
      platform: 'win32',
      env: {},
      userDataPath: temporaryDirectory(),
      run: vi.fn(async (_file: string) => {
        expect(_file).not.toContain('powershell');
        return commandResult(String.raw`HKEY_LOCAL_MACHINE\Software\Policies`);
      }) as any,
    });
    expect(policy).toEqual({ backend: {} });

    const missingValueRun = vi.fn(async (_file: string, args: string[]) =>
      commandResult(
        args[1] === String.raw`HKLM\Software\Policies`
          ? String.raw`HKEY_LOCAL_MACHINE\Software\Policies\headlamp`
          : '    OtherValue    REG_SZ    example'
      )
    );
    await expect(
      loadManagedPolicy({
        platform: 'win32',
        env: {},
        userDataPath: temporaryDirectory(),
        run: missingValueRun,
      })
    ).resolves.toEqual({ backend: {} });
    expect(missingValueRun).toHaveBeenCalledTimes(2);
  });

  it('rejects malformed enterprise policy instead of falling back', async () => {
    await expect(
      loadManagedPolicy({
        platform: 'win32',
        env: {},
        userDataPath: temporaryDirectory(),
        run: registryRun('[]'),
      })
    ).rejects.toThrow(/must contain a JSON object/);

    await expect(
      loadManagedPolicy({
        platform: 'darwin',
        env: {},
        userDataPath: temporaryDirectory(),
        run: vi.fn(async (_file: string, args: string[]) =>
          commandResult(args.includes('domains') ? 'com.microsoft.Headlamp' : 'not-json')
        ) as any,
      })
    ).rejects.toThrow(/could not be parsed/);
  });

  it('loads a macOS managed preference', async () => {
    const run = vi.fn(async (_file: string, args: string[]) =>
      commandResult(
        args[0] === 'domains'
          ? 'com.apple.WindowManager, com.microsoft.Headlamp'
          : macOSPlist('{"backend":{"cache-enabled":true}}')
      )
    );

    const policy = await loadManagedPolicy({
      platform: 'darwin',
      env: {},
      userDataPath: temporaryDirectory(),
      run,
    });

    expect(policy.source).toBe('macos-managed-preferences');
    expect(policy.backend).toEqual({ 'cache-enabled': true });
    expect(run).toHaveBeenCalledWith(
      '/usr/bin/defaults',
      ['export', 'com.microsoft.Headlamp', '-'],
      expect.objectContaining({
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    );
  });

  it('falls back only when a macOS managed preference is absent', async () => {
    const policy = await loadManagedPolicy({
      platform: 'darwin',
      env: {},
      userDataPath: temporaryDirectory(),
      run: vi.fn(async () => commandResult('com.apple.WindowManager')) as any,
    });
    expect(policy).toEqual({ backend: {} });

    const accessError = Object.assign(new Error('defaults read failed'), {
      status: 1,
      stderr: Buffer.from('Permission denied'),
    });
    await expect(
      loadManagedPolicy({
        platform: 'darwin',
        env: {},
        userDataPath: temporaryDirectory(),
        run: vi.fn(() => {
          throw accessError;
        }) as any,
      })
    ).rejects.toThrow(accessError);
  });

  it('passes an invalid explicit file to the backend for fail-closed validation', async () => {
    const directory = temporaryDirectory();
    const filename = path.join(directory, 'invalid.json');
    fs.writeFileSync(filename, 'not json');

    const policy = await loadManagedPolicy({
      platform: 'win32',
      env: { HEADLAMP_ADMIN_SETTINGS: filename },
      userDataPath: directory,
      run: vi.fn() as any,
    });

    expect(policy.source).toBe('managed-file');
    expect(policy.adminSettingsPath).toBe(filename);
  });

  it('does not double-decode a JSON string in a policy file', async () => {
    const directory = temporaryDirectory();
    const filename = path.join(directory, 'string.json');
    fs.writeFileSync(filename, '"{}"');

    const policy = await loadManagedPolicy({
      platform: 'linux',
      env: { HEADLAMP_ADMIN_SETTINGS: filename },
      userDataPath: directory,
    });

    expect(policy.adminSettingsPath).toBe(filename);
  });

  it('does not hide unexpected policy file access failures', async () => {
    const filename = path.join(temporaryDirectory(), 'policy.json');
    const error = Object.assign(new Error('access denied'), { code: 'EACCES' });
    vi.spyOn(fs, 'readFileSync').mockImplementation(() => {
      throw error;
    });

    await expect(
      loadManagedPolicy({
        platform: 'linux',
        env: { HEADLAMP_ADMIN_SETTINGS: filename },
        userDataPath: temporaryDirectory(),
      })
    ).rejects.toThrow('access denied');
  });

  it('keeps backend policy out of the browser admin settings document', async () => {
    const directory = temporaryDirectory();
    const filename = path.join(directory, 'policy.json');
    fs.writeFileSync(filename, '{"defaults":{"theme":"dark"},"backend":{"log-level":"warn"}}');

    const policy = await loadManagedPolicy({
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

  it('uses the app bundle identifier for macOS managed preferences', async () => {
    const run = vi.fn(async (_file: string, args: string[]) =>
      commandResult(
        args[0] === 'domains'
          ? 'io.example.desktop'
          : macOSPlist('{"backend":{"cache-enabled":true}}')
      )
    );

    await loadManagedPolicy({
      platform: 'darwin',
      env: {},
      userDataPath: temporaryDirectory(),
      run,
      productName: 'Example Desktop',
      appId: 'io.example.desktop',
    });

    expect(run).toHaveBeenCalledWith(
      '/usr/bin/defaults',
      ['export', 'io.example.desktop', '-'],
      expect.objectContaining({ timeout: 5000 })
    );
  });

  it('preserves Unicode in macOS managed preferences', async () => {
    const run = vi.fn(async (_file: string, args: string[]) =>
      commandResult(
        args[0] === 'domains'
          ? 'com.microsoft.Headlamp'
          : Buffer.from(macOSPlist('{"backend":{"log-level":"詳細"}}'))
      )
    );

    const policy = await loadManagedPolicy({
      platform: 'darwin',
      env: {},
      userDataPath: temporaryDirectory(),
      run,
    });

    expect(policy.backend).toEqual({ 'log-level': '詳細' });
  });

  it('applies command line, environment, policy, then default precedence', async () => {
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

  it('ignores backend options outside the allowlist or with the wrong type', async () => {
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

  it('treats a null backend policy as empty', async () => {
    const directory = temporaryDirectory();
    const filename = path.join(directory, 'policy.json');
    fs.writeFileSync(filename, '{"backend":null}');

    const policy = await loadManagedPolicy({
      platform: 'linux',
      env: { HEADLAMP_ADMIN_SETTINGS: filename },
      userDataPath: directory,
    });

    expect(policy.backend).toEqual({});
    expect(() => applyManagedBackendPolicy(policy, {}, [])).not.toThrow();
  });
});
