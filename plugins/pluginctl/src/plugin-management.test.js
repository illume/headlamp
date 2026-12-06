/*
 * Copyright 2025 The Kubernetes Authors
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

const pluginManagement = require('../dist/src/plugin-management');
const tmp = require('tmp');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PluginManager = pluginManagement.PluginManager;
const validateArchiveURL = pluginManagement.validateArchiveURL;


// Mocking progressCallback function for testing
// eslint-disable-next-line
const mockProgressCallback = jest.fn(args => {
  // console.log("Progress Callback:", args);  // Uncomment for debugging
});

const FLUX_URL = 'https://artifacthub.io/packages/headlamp/headlamp-plugins/headlamp_flux';

describe('PluginManager Test Cases', () => {
  let tempDir;

  beforeAll(async () => {
    // Create a temporary directory and install the plugin once for the entire suite.
    // Pass null so installation errors are thrown and fail test setup immediately.
    tempDir = tmp.dirSync({ unsafeCleanup: true }).name;
    await PluginManager.install(FLUX_URL, tempDir, '', null);
  }, 30000);

  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('Install Plugin', async () => {
    // Verify that installing to a fresh directory emits the success callback.
    const freshDir = tmp.dirSync({ unsafeCleanup: true }).name;
    try {
      await PluginManager.install(FLUX_URL, freshDir, '', mockProgressCallback);
      expect(mockProgressCallback).toHaveBeenCalledWith({
        type: 'success',
        message: 'Plugin Installed',
      });
    } finally {
      fs.rmSync(freshDir, { recursive: true, force: true });
    }
  }, 30000);

  describe('with installed plugin', () => {
    // Each test receives its own isolated copy of the pre-installed plugin so
    // tests are fully independent — no shared mutation, no order dependency.
    // The copy is cheap (local fs) so there are no extra network calls.
    let workDir;

    beforeEach(() => {
      workDir = tmp.dirSync({ unsafeCleanup: true }).name;
      for (const entry of fs.readdirSync(tempDir)) {
        fs.cpSync(path.join(tempDir, entry), path.join(workDir, entry), { recursive: true });
      }
    });

    afterEach(() => {
      fs.rmSync(workDir, { recursive: true, force: true });
    });

    test('List Plugins', () => {
      PluginManager.list(workDir, mockProgressCallback);
      expect(mockProgressCallback).toHaveBeenCalledWith({
        type: 'success',
        message: 'Plugins Listed',
        data: expect.any(Array),
      });
    });

    test('No Update available for Plugin', async () => {
      const packageJSONPath = `${workDir}/headlamp_flux/package.json`;
      const packageJSON = JSON.parse(fs.readFileSync(packageJSONPath));
      packageJSON.artifacthub.version = '9999.0.0';
      fs.writeFileSync(packageJSONPath, JSON.stringify(packageJSON, null, 2));

      await PluginManager.update('@headlamp-k8s/flux', workDir, '', mockProgressCallback);
      expect(mockProgressCallback).toHaveBeenCalledWith({
        type: 'error',
        message: 'No updates available',
      });
    }, 30000);

    test('Update Plugin', async () => {
      // Downgrade the recorded version so an update is detected.
      const packageJSONPath = `${workDir}/headlamp_flux/package.json`;
      const packageJSON = JSON.parse(fs.readFileSync(packageJSONPath));
      packageJSON.artifacthub.version = '0.0.0'; // Guarantee a strictly lower version
      fs.writeFileSync(packageJSONPath, JSON.stringify(packageJSON, null, 2));

      await PluginManager.update('@headlamp-k8s/flux', workDir, '', mockProgressCallback);
      expect(mockProgressCallback).toHaveBeenCalledWith({
        type: 'success',
        message: 'Plugin Updated',
      });
    }, 30000);

    test('Uninstall Plugin', () => {
      PluginManager.uninstall('@headlamp-k8s/flux', workDir, mockProgressCallback);
      expect(mockProgressCallback).toHaveBeenCalledWith({
        type: 'success',
        message: 'Plugin Uninstalled',
      });
    });
  });
});

describe('validateArchiveURL', () => {
  test('valid GitHub release URL', () => {
    expect(validateArchiveURL('https://github.com/kubernetes-sigs/headlamp/releases/download/v0.24.1/Headlamp-0.24.1-win-x64.exe')).toBe(true);
  });

  test('valid GitHub archive URL', () => {
    expect(validateArchiveURL('https://github.com/owner/repo/archive/refs/tags/v1.0.0.zip')).toBe(true);
  });

  test('valid Bitbucket download URL', () => {
    expect(validateArchiveURL('https://bitbucket.org/owner/repo/downloads/package-1.0.0.zip')).toBe(true);
  });

  test('valid Bitbucket get archive URL', () => {
    expect(validateArchiveURL('https://bitbucket.org/owner/repo/get/v1.0.0.tar.gz')).toBe(true);
  });

  test('valid GitLab release URL', () => {
    expect(validateArchiveURL('https://gitlab.com/gitlab-org/gitlab/-/archive/v17.2.0-ee/gitlab-v17.2.0-ee.tar.gz')).toBe(true);
  });

  test('invalid URL', () => {
    expect(validateArchiveURL('https://example.com/some/invalid/url')).toBe(false);
  });

  test('invalid GitHub URL', () => {
    expect(validateArchiveURL('https://github.com/owner/repo/invalid/path')).toBe(false);
  });

  test('invalid Bitbucket URL', () => {
    expect(validateArchiveURL('https://bitbucket.org/owner/repo/invalid/path')).toBe(false);
  });

  test('invalid GitLab URL', () => {
    expect(validateArchiveURL('https://gitlab.com/owner/repo/invalid/path')).toBe(false);
  });
});

describe('normalizeChecksum', () => {
  const hex = 'a3b4c5d6e7f8a3b4c5d6e7f8a3b4c5d6e7f8a3b4c5d6e7f8a3b4c5d6e7f80000';

  test('accepts lowercase and uppercase prefixes', () => {
    expect(pluginManagement.normalizeChecksum(`sha256:${hex}`)).toBe(hex);
    expect(pluginManagement.normalizeChecksum(`SHA256:${hex}`)).toBe(hex);
    expect(pluginManagement.normalizeChecksum(`Sha256:${hex}`)).toBe(hex);
  });

  test('accepts a digest without a prefix', () => {
    expect(pluginManagement.normalizeChecksum(hex)).toBe(hex);
  });

  test('lowercases uppercase hex, as printed by Get-FileHash', () => {
    expect(pluginManagement.normalizeChecksum(`SHA256:${hex.toUpperCase()}`)).toBe(hex);
  });

  test('trims surrounding whitespace', () => {
    expect(pluginManagement.normalizeChecksum(`  SHA256:${hex}\n`)).toBe(hex);
  });

  test('rejects values that are not a SHA-256 hex digest', () => {
    expect(() => pluginManagement.normalizeChecksum('sha256:dummy')).toThrow(
      'Invalid checksum'
    );
    expect(() => pluginManagement.normalizeChecksum(`sha256:${hex}00`)).toThrow(
      'Invalid checksum'
    );
    expect(() => pluginManagement.normalizeChecksum('md5:d41d8cd98f00b204e9800998ecf8427e')).toThrow(
      'Invalid checksum'
    );
  });
});

describe('shared pluginctl behavior', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  test('fetches a requested Artifact Hub plugin version', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          name: 'example-plugin',
          version: '2.0.0',
          available_versions: [{ version: '2.0.0' }, { version: '1.0.0' }],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          package_id: 'package-id',
          name: 'example-plugin',
          display_name: 'Example plugin',
          version: '1.0.0',
          repository: {
            repository_id: 'repository-id',
            name: 'example-repository',
            user_alias: 'publisher',
          },
          data: {
            'headlamp/plugin/archive-url':
              'https://github.com/example/plugin/releases/download/v1/plugin.tar.gz',
            'headlamp/plugin/archive-checksum': '0'.repeat(64),
            'headlamp/plugin/version-compat': '>=0.22',
            'headlamp/plugin/distro-compat': 'desktop',
          },
        }),
      });

    const plugin = await PluginManager.fetchPluginInfo(
      'https://artifacthub.io/packages/headlamp/example-repository/example-plugin',
      { pluginVersion: '1.0.0' }
    );

    expect(global.fetch).toHaveBeenLastCalledWith(
      'https://artifacthub.io/api/v1/packages/headlamp/example-repository/example-plugin/1.0.0',
      { redirect: 'follow', follow: 10, signal: null }
    );
    expect(plugin).toMatchObject({ version: '1.0.0', packageId: 'package-id' });
  });

  test('lists no plugins when the configured directory is absent', () => {
    const root = tmp.dirSync({ unsafeCleanup: true });
    const folder = path.join(root.name, 'missing-plugins-directory');
    expect(PluginManager.list(folder)).toEqual([]);
    root.removeCallback();
  });

  test('lists plugins from the default user-plugins directory', () => {
    const root = tmp.dirSync({ unsafeCleanup: true });
    const environment = [
      'HOME',
      'XDG_DATA_HOME',
      'XDG_CONFIG_HOME',
      'APPDATA',
      'LOCALAPPDATA',
    ];
    const originalEnvironment = Object.fromEntries(
      environment.map(name => [name, process.env[name]])
    );
    try {
      for (const name of environment) process.env[name] = root.name;
      const pluginDir = path.join(pluginManagement.defaultUserPluginsDir(), 'example-plugin');
      fs.mkdirSync(pluginDir, { recursive: true });
      fs.writeFileSync(path.join(pluginDir, 'main.js'), '// plugin');
      fs.writeFileSync(
        path.join(pluginDir, 'package.json'),
        JSON.stringify({
          name: 'example-plugin',
          artifacthub: {},
          isManagedByHeadlampPlugin: true,
        })
      );

      expect(PluginManager.list().map(plugin => plugin.folderName)).toEqual(['example-plugin']);
    } finally {
      for (const name of environment) {
        if (originalEnvironment[name] === undefined) delete process.env[name];
        else process.env[name] = originalEnvironment[name];
      }
      root.removeCallback();
    }
  });

  test('updates desktop-owned state path exports when configured', () => {
    const originalPath = pluginManagement.preparedPluginScriptsPath();
    const root = tmp.dirSync({ unsafeCleanup: true });
    try {
      pluginManagement.setPluginDataPath(root.name);
      expect(pluginManagement.PREPARED_PLUGIN_SCRIPTS_PATH).toBe(
        path.join(root.name, 'prepared-plugin-scripts')
      );
      expect(pluginManagement.PREPARED_PLUGIN_EXECUTABLES_PATH).toBe(
        path.join(root.name, 'prepared-plugin-executables')
      );
      expect(pluginManagement.PLUGIN_INSTALLATION_RECEIPTS_PATH).toBe(
        path.join(root.name, 'plugin-installation-receipts.json')
      );
    } finally {
      pluginManagement.setPluginDataPath(path.dirname(originalPath));
      root.removeCallback();
    }
  });

  test('uses the desktop entrypoint without loading bulk management', () => {
    const multiPluginManagement = require.resolve('../dist/src/multi-plugin-management');
    const desktopEntrypoint = require.resolve('@headlamp-k8s/pluginctl/plugin-management');
    delete require.cache[multiPluginManagement];
    delete require.cache[desktopEntrypoint];

    require('@headlamp-k8s/pluginctl/plugin-management');

    expect(require.cache[multiPluginManagement]).toBeUndefined();
  });
});

describe('install with an uppercase archive-checksum', () => {
  const crypto = require('crypto');
  const tar = require('tar');
  const archiveURL =
    'https://github.com/example/checksum-plugin/releases/download/v1.0.0/checksum-plugin-1.0.0.tar.gz';
  const originalFetch = global.fetch;
  let workDir;
  let tarball;

  beforeAll(async () => {
    workDir = tmp.dirSync({ unsafeCleanup: true }).name;
    const pkgDir = path.join(workDir, 'checksum-plugin');
    fs.mkdirSync(pkgDir);
    fs.writeFileSync(path.join(pkgDir, 'main.js'), 'console.log("checksum plugin");\n');
    fs.writeFileSync(
      path.join(pkgDir, 'package.json'),
      JSON.stringify({ name: 'checksum-plugin', version: '1.0.0' })
    );
    const tarballPath = path.join(workDir, 'checksum-plugin-1.0.0.tar.gz');
    await tar.c({ gzip: true, file: tarballPath, cwd: workDir }, ['checksum-plugin']);
    tarball = fs.readFileSync(tarballPath);
  });

  afterAll(() => {
    global.fetch = originalFetch;
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  function mockArtifactHub(checksumAnnotation) {
    global.fetch = jest.fn(async url => {
      if (url.startsWith('https://artifacthub.io/api/v1/packages/headlamp/')) {
        return new Response(
          JSON.stringify({
            name: 'checksum-plugin',
            display_name: 'Checksum Plugin',
            version: '1.0.0',
            repository: { name: 'checksum-repo' },
            data: {
              'headlamp/plugin/archive-url': archiveURL,
              'headlamp/plugin/archive-checksum': checksumAnnotation,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === archiveURL) {
        return new Response(tarball, { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
  }

  test('installs when the checksum is uppercase hex', async () => {
    const hex = crypto.createHash('sha256').update(tarball).digest('hex');
    mockArtifactHub(`SHA256:${hex.toUpperCase()}`);
    const destDir = tmp.dirSync({ unsafeCleanup: true }).name;
    try {
      await PluginManager.install(
        'https://artifacthub.io/packages/headlamp/checksum-repo/checksum-plugin',
        destDir,
        '',
        null
      );
      expect(fs.existsSync(path.join(destDir, 'checksum-plugin', 'main.js'))).toBe(true);
    } finally {
      fs.rmSync(destDir, { recursive: true, force: true });
    }
  });

  test('still rejects a checksum that does not match', async () => {
    mockArtifactHub(`SHA256:${'0'.repeat(64)}`);
    const destDir = tmp.dirSync({ unsafeCleanup: true }).name;
    try {
      await expect(
        PluginManager.install(
          'https://artifacthub.io/packages/headlamp/checksum-repo/checksum-plugin',
          destDir,
          '',
          null
        )
      ).rejects.toThrow('Checksum mismatch.');
    } finally {
      fs.rmSync(destDir, { recursive: true, force: true });
    }
  });
});

describe('installation receipts', () => {
  const crypto = require('crypto');
  const tar = require('tar');
  const pluginURL = 'https://artifacthub.io/packages/headlamp/example/plugin';
  const apiURL = 'https://artifacthub.io/api/v1/packages/headlamp/example/plugin';
  const packageId = '11111111-1111-4111-8111-111111111111';
  const repositoryId = '22222222-2222-4222-8222-222222222222';
  const identity = {
    repository: 'example',
    package: 'plugin',
    packageId,
    repositoryId,
  };
  const originalFetch = global.fetch;
  let root;
  let originalDataPath;
  let receiptFile;
  let destination;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pluginctl-receipts-'));
    originalDataPath = path.dirname(pluginManagement.PLUGIN_INSTALLATION_RECEIPTS_PATH);
    destination = path.join(root, 'user-plugins');
    receiptFile = path.join(root, 'app-state', 'plugin-installation-receipts.json');
  });

  afterEach(() => {
    global.fetch = originalFetch;
    pluginManagement.setInstallationIntegrityEnabled(false);
    pluginManagement.setPluginDataPath(originalDataPath);
    jest.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  async function mockPlugin(version) {
    const folderName = `archive-${version}`;
    const folder = path.join(root, folderName);
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'main.js'), `// plugin ${version}`);
    fs.writeFileSync(
      path.join(folder, 'package.json'),
      JSON.stringify({ name: 'plugin', version })
    );
    const archivePath = path.join(root, `${folderName}.tar.gz`);
    await tar.c({ gzip: true, cwd: root, file: archivePath }, [folderName]);
    const archive = fs.readFileSync(archivePath);
    const archiveURL = `https://github.com/example/plugin/releases/download/v${version}/plugin.tar.gz`;
    const checksum = crypto.createHash('sha256').update(archive).digest('hex');
    global.fetch = jest.fn(async url => {
      if (url === apiURL) {
        return new Response(
          JSON.stringify({
            package_id: packageId,
            name: 'plugin',
            version,
            repository: { repository_id: repositoryId, name: 'example', user_alias: 'publisher' },
            data: {
              'headlamp/plugin/archive-url': archiveURL,
              'headlamp/plugin/archive-checksum': checksum,
            },
          }),
          { status: 200 }
        );
      }
      if (url === archiveURL) return new Response(archive, { status: 200 });
      throw new Error(`Unexpected fetch: ${url}`);
    });
  }

  test('keeps installation receipts disabled by default', async () => {
    await mockPlugin('1.0.0');
    pluginManagement.setPluginDataPath(path.dirname(receiptFile));

    await PluginManager.install(pluginURL, destination);

    expect(fs.existsSync(path.join(destination, 'plugin'))).toBe(true);
    expect(fs.existsSync(receiptFile)).toBe(false);
  });

  test('records an enabled receipt in the configured app state directory', async () => {
    await mockPlugin('1.0.0');
    pluginManagement.setPluginDataPath(path.dirname(receiptFile));
    pluginManagement.setInstallationIntegrityEnabled(true);

    await PluginManager.install(pluginURL, destination);

    expect(fs.existsSync(receiptFile)).toBe(true);
    await expect(
      pluginManagement.verifyPluginInstallationIntegrity(
        path.join(destination, 'plugin'),
        identity,
        receiptFile
      )
    ).resolves.toBe(true);
  });

  test('removes a newly installed bundle when writing its receipt fails', async () => {
    await mockPlugin('1.0.0');
    pluginManagement.setPluginDataPath(path.dirname(receiptFile));
    pluginManagement.setInstallationIntegrityEnabled(true);
    const renameSync = fs.renameSync;
    jest.spyOn(fs, 'renameSync').mockImplementation((source, target) => {
      if (target === receiptFile) throw new Error('receipt write failed');
      return renameSync(source, target);
    });

    await expect(PluginManager.install(pluginURL, destination)).rejects.toThrow(
      'receipt write failed'
    );
    expect(fs.existsSync(path.join(destination, 'plugin'))).toBe(false);
  });

  test('restores the previous bundle and receipt when an update receipt write fails', async () => {
    const pluginDir = path.join(destination, 'plugin');
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.writeFileSync(path.join(pluginDir, 'main.js'), '// old plugin');
    fs.writeFileSync(
      path.join(pluginDir, 'package.json'),
      JSON.stringify({
        name: 'plugin',
        version: '1.0.0',
        isManagedByHeadlampPlugin: true,
        artifacthub: {
          name: 'plugin',
          title: 'Plugin',
          url: pluginURL,
          version: '1.0.0',
          repoName: 'example',
          author: 'publisher',
        },
      })
    );
    pluginManagement.setPluginDataPath(path.dirname(receiptFile));
    pluginManagement.setInstallationIntegrityEnabled(true);
    await pluginManagement.recordPluginInstallationIntegrity(pluginDir, identity, receiptFile);
    await mockPlugin('2.0.0');
    const renameSync = fs.renameSync;
    jest.spyOn(fs, 'renameSync').mockImplementation((source, target) => {
      if (target === receiptFile) throw new Error('receipt write failed');
      return renameSync(source, target);
    });

    await expect(PluginManager.update('plugin', destination)).rejects.toThrow(
      'receipt write failed'
    );

    expect(fs.readFileSync(path.join(pluginDir, 'main.js'), 'utf8')).toBe('// old plugin');
    expect(JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'))).version).toBe(
      '1.0.0'
    );
    await expect(
      pluginManagement.verifyPluginInstallationIntegrity(pluginDir, identity, receiptFile)
    ).resolves.toBe(true);
  });

  test('restores an existing bundle when a reinstall receipt write fails', async () => {
    const pluginDir = path.join(destination, 'plugin');
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.writeFileSync(path.join(pluginDir, 'main.js'), '// old plugin');
    fs.writeFileSync(
      path.join(pluginDir, 'package.json'),
      JSON.stringify({ name: 'plugin', version: '1.0.0' })
    );
    pluginManagement.setPluginDataPath(path.dirname(receiptFile));
    pluginManagement.setInstallationIntegrityEnabled(true);
    await pluginManagement.recordPluginInstallationIntegrity(pluginDir, identity, receiptFile);
    await mockPlugin('2.0.0');
    const renameSync = fs.renameSync;
    jest.spyOn(fs, 'renameSync').mockImplementation((source, target) => {
      if (target === receiptFile) throw new Error('receipt write failed');
      return renameSync(source, target);
    });

    await expect(PluginManager.install(pluginURL, destination)).rejects.toThrow(
      'receipt write failed'
    );

    expect(fs.readFileSync(path.join(pluginDir, 'main.js'), 'utf8')).toBe('// old plugin');
    expect(JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'))).version).toBe(
      '1.0.0'
    );
    await expect(
      pluginManagement.verifyPluginInstallationIntegrity(pluginDir, identity, receiptFile)
    ).resolves.toBe(true);
  });

  test('keeps the installed bundle and receipt when backup cleanup fails', async () => {
    const pluginDir = path.join(destination, 'plugin');
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.writeFileSync(path.join(pluginDir, 'main.js'), '// old plugin');
    fs.writeFileSync(
      path.join(pluginDir, 'package.json'),
      JSON.stringify({ name: 'plugin', version: '1.0.0' })
    );
    pluginManagement.setPluginDataPath(path.dirname(receiptFile));
    pluginManagement.setInstallationIntegrityEnabled(true);
    await pluginManagement.recordPluginInstallationIntegrity(pluginDir, identity, receiptFile);
    await mockPlugin('2.0.0');
    const rmSync = fs.rmSync;
    jest.spyOn(fs, 'rmSync').mockImplementation((target, options) => {
      if (String(target).includes('.plugin.') && String(target).endsWith('.backup')) {
        throw new Error('backup cleanup failed');
      }
      return rmSync(target, options);
    });

    await PluginManager.install(pluginURL, destination);

    expect(fs.readFileSync(path.join(pluginDir, 'main.js'), 'utf8')).toBe('// plugin 2.0.0');
    expect(fs.readdirSync(destination)).toEqual(['plugin']);
    await expect(
      pluginManagement.verifyPluginInstallationIntegrity(pluginDir, identity, receiptFile)
    ).resolves.toBe(true);
  });
});

const fetchWithRetry = pluginManagement.fetchWithRetry;

describe('fetchWithRetry', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = global.fetch;
    global.fetch = jest.fn();
    jest.spyOn(global, 'setTimeout').mockImplementation((cb) => cb());
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test('recovers after transient failures and network rejections', async () => {
    global.fetch
      .mockResolvedValueOnce({ ok: false, status: 500 }) // 1st try fails (HTTP error)
      .mockRejectedValueOnce(new Error('Network connection dropped')) // 2nd try fails (Network error)
      .mockResolvedValueOnce({ ok: true, status: 200 }); // 3rd try succeeds

    const response = await fetchWithRetry('https://example.com/api', {}, 3);

    expect(global.fetch).toHaveBeenCalledTimes(3);
    expect(response.ok).toBe(true);
    expect(response.status).toBe(200);
  });

  test('exhausts retry budget on network rejections and throws last error', async () => {
    global.fetch.mockRejectedValue(new Error('Persistent network failure'));

    await expect(fetchWithRetry('https://example.com/api', {}, 3)).rejects.toThrow('Persistent network failure');
    expect(global.fetch).toHaveBeenCalledTimes(4);
  });

  test('returns immediately on non-transient client errors', async () => {
    global.fetch.mockResolvedValueOnce({ ok: false, status: 404 }); // 1st try returns 404

    const response = await fetchWithRetry('https://example.com/api', {}, 3);

    expect(global.fetch).toHaveBeenCalledTimes(1); // Should not retry 404
    expect(response.ok).toBe(false);
    expect(response.status).toBe(404);
  });

  test('exhausts retry budget and returns last failed response for transient statuses', async () => {
    global.fetch.mockResolvedValue({ ok: false, status: 503 });

    const response = await fetchWithRetry('https://example.com/api', {}, 3);

    expect(global.fetch).toHaveBeenCalledTimes(4);
    expect(response.ok).toBe(false);
    expect(response.status).toBe(503);

    expect(global.setTimeout).toHaveBeenCalledTimes(3);
    expect(global.setTimeout).toHaveBeenNthCalledWith(1, expect.any(Function), 1000);
    expect(global.setTimeout).toHaveBeenNthCalledWith(2, expect.any(Function), 2000);
    expect(global.setTimeout).toHaveBeenNthCalledWith(3, expect.any(Function), 4000);
  });

  test('throws AbortError immediately during a request', async () => {
    const abortError = new Error('The operation was aborted');
    abortError.name = 'AbortError';
    global.fetch.mockRejectedValue(abortError);

    await expect(fetchWithRetry('https://example.com/api', {}, 3)).rejects.toThrow('The operation was aborted');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test('throws AbortError immediately during backoff', async () => {
    global.fetch.mockResolvedValueOnce({ ok: false, status: 500 });

    // For this test, we actually want setTimeout to block so we can abort it.
    // We'll restore setTimeout specifically for this test.
    jest.spyOn(global, 'setTimeout').mockImplementation((cb) => {
      // Don't call cb, let it hang so we can test cancellation.
      return 123; // fake timeout ID
    });
    jest.spyOn(global, 'clearTimeout').mockImplementation(() => {});

    const controller = new AbortController();
    const fetchPromise = fetchWithRetry('https://example.com/api', { signal: controller.signal }, 3);

    await Promise.resolve(); // flush fetch promise

    // Abort while it's "waiting" in the mocked setTimeout
    controller.abort();

    await expect(fetchPromise).rejects.toThrow('The operation was aborted');
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.clearTimeout).toHaveBeenCalled();
  });
});


describe('archive structure', () => {
  const os = require('os');
  const tar = require('tar');
  const crypto = require('crypto');
  let root;
  let destination;
  const metadata = { name: '@example/plugin', version: '1.0.0' };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pluginctl-structure-'));
    destination = path.join(root, 'installed');
  });
  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  async function archive(files, packageMode) {
    const folder = path.join(root, 'package');
    fs.mkdirSync(folder);
    for (const [name, contents] of Object.entries(files)) {
      if (contents && typeof contents === 'object') {
        fs.symlinkSync(contents.target, path.join(folder, name));
      } else if (contents === null) fs.mkdirSync(path.join(folder, name));
      else fs.writeFileSync(path.join(folder, name), contents);
    }
    if (packageMode !== undefined) {
      fs.chmodSync(path.join(folder, 'package.json'), packageMode);
    }
    const archivePath = path.join(root, 'plugin.tar.gz');
    await tar.c({ gzip: true, cwd: root, file: archivePath }, ['package']);
    const bytes = fs.readFileSync(archivePath);
    jest.spyOn(os, 'tmpdir').mockReturnValue(root);
    jest.spyOn(global, 'fetch').mockResolvedValueOnce({ ok: true, json: async () => ({
      name: 'plugin', version: '1.0.0', repository: { name: 'example' },
      data: {
        'headlamp/plugin/archive-url': 'https://github.com/example/plugin/releases/download/v1/plugin.tar.gz',
        'headlamp/plugin/archive-checksum': crypto.createHash('sha256').update(bytes).digest('hex'),
      },
    }) }).mockResolvedValueOnce({ ok: true, body: [bytes] });
  }

  const invalid = [
    ...['main.js', 'package.json'].flatMap(name => [false, true].map(dangling => [
      `${dangling ? 'dangling' : 'resolving'} symlink ${name}`,
      {
        'main.js': '// plugin',
        'package.json': JSON.stringify(metadata),
        ...(dangling ? {} : { 'target.txt': name === 'main.js' ? '// plugin' : JSON.stringify(metadata) }),
        [name]: { target: 'target.txt' },
      },
      new RegExp(name.replace('.', '\\.')),
    ])),
    ['missing main.js', { 'package.json': JSON.stringify(metadata) }, /main\.js/],
    ['directory main.js', { 'main.js': null, 'package.json': JSON.stringify(metadata) }, /main\.js/],
    ['missing package.json', { 'main.js': '// plugin' }, /package\.json/],
    ['invalid JSON', { 'main.js': '', 'package.json': '{' }, /package\.json/],
    ...[null, [], {}, { name: 'plugin' }, { name: '', version: '1.0.0' },
      { name: 'plugin', version: 'garbage' }].map(value => [
      `invalid metadata ${JSON.stringify(value)}`,
      { 'main.js': '', 'package.json': JSON.stringify(value) }, /package\.json/,
    ]),
  ];
  test.each(invalid)('rejects %s without replacing installed files', async (label, files, reason) => {
    const previous = path.join(destination, 'plugin');
    fs.mkdirSync(previous, { recursive: true });
    fs.writeFileSync(path.join(previous, 'main.js'), 'previous plugin');
    await archive(files);
    await expect(PluginManager.install(
      'https://artifacthub.io/packages/headlamp/example/plugin', destination
    )).rejects.toThrow(reason);
    expect(fs.readFileSync(path.join(previous, 'main.js'), 'utf8')).toBe('previous plugin');
    expect(fs.existsSync(path.join(previous, 'package.json'))).toBe(false);
    expect(fs.readdirSync(root).filter(name => name.startsWith('headlamp-plugin-temp-'))).toEqual([]);
  });

  test('reports an actionable error without success or destination creation', async () => {
    await archive({ 'package.json': JSON.stringify(metadata) });
    const progress = jest.fn();
    await PluginManager.install('https://artifacthub.io/packages/headlamp/example/plugin', destination, '', progress);
    expect(progress).toHaveBeenCalledWith({ type: 'error', message: expect.stringMatching(/Invalid plugin archive.*main\.js/) });
    expect(progress).not.toHaveBeenCalledWith({ type: 'success', message: 'Plugin Installed' });
    expect(fs.existsSync(destination)).toBe(false);
  });

  test('installs a valid package and adds managed metadata', async () => {
    await archive({ 'main.js': '// plugin', 'package.json': JSON.stringify(metadata) });
    const progress = jest.fn();
    await PluginManager.install('https://artifacthub.io/packages/headlamp/example/plugin', destination, '', progress);
    expect(fs.readFileSync(path.join(destination, 'plugin/main.js'), 'utf8')).toBe('// plugin');
    expect(JSON.parse(fs.readFileSync(path.join(destination, 'plugin/package.json'), 'utf8'))).toMatchObject({
      ...metadata, isManagedByHeadlampPlugin: true, artifacthub: { name: 'plugin', version: '1.0.0' },
    });
    expect(progress).toHaveBeenCalledWith({ type: 'success', message: 'Plugin Installed' });
  });

  test('preserves package.json permissions when adding managed metadata', async () => {
    await archive({ 'main.js': '// plugin', 'package.json': JSON.stringify(metadata) }, 0o640);
    await PluginManager.install(
      'https://artifacthub.io/packages/headlamp/example/plugin',
      destination
    );

    expect(fs.statSync(path.join(destination, 'plugin/package.json')).mode & 0o777).toBe(0o640);
  });
});

describe('extra-file installation', () => {
  const crypto = require('crypto');
  const tar = require('tar');
  const arch = `${os.platform()}/${process.arch}`;
  const pluginURL = 'https://artifacthub.io/packages/headlamp/example/plugin';
  const mainArchiveURL = 'https://github.com/example/plugin/releases/download/v1/plugin.tar.gz';
  const extraArchiveURL = 'http://localhost:3000/minikube.tar.gz';
  const originalFetch = global.fetch;
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pluginctl-extra-files-'));
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  async function createArchive(folderName, files, stripRoot = true) {
    const folder = path.join(root, folderName);
    fs.mkdirSync(folder, { recursive: true });
    for (const [name, contents] of Object.entries(files)) {
      const filePath = path.join(folder, name);
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, contents);
    }
    const archivePath = path.join(root, `${folderName}.tar.gz`);
    await tar.c(
      { gzip: true, cwd: stripRoot ? root : folder, file: archivePath },
      [stripRoot ? folderName : 'out']
    );
    const bytes = fs.readFileSync(archivePath);
    return {
      bytes,
      checksum: crypto.createHash('sha256').update(bytes).digest('hex'),
    };
  }

  function metadata(extraChecksum) {
    return {
      name: 'plugin',
      version: '1.0.0',
      repository: { name: 'example' },
      data: {
        'headlamp/plugin/archive-url': mainArchiveURL,
        'headlamp/plugin/extra-files/minikube/url': extraArchiveURL,
        'headlamp/plugin/extra-files/minikube/checksum': extraChecksum,
        'headlamp/plugin/extra-files/minikube/arch': arch,
        'headlamp/plugin/extra-files/minikube/output/minikube/output': 'minikube',
        'headlamp/plugin/extra-files/minikube/output/minikube/input':
          `out/minikube-${process.arch}`,
      },
    };
  }

  test('fails installation when an extra-file download fails despite a progress callback', async () => {
    const mainArchive = await createArchive('main', {
      'main.js': '// plugin',
      'package.json': JSON.stringify({ name: 'plugin', version: '1.0.0' }),
      [`bin/out/minikube-${process.arch}`]: 'unverified executable',
    });
    global.fetch = jest.fn(async url => {
      if (url === 'https://artifacthub.io/api/v1/packages/headlamp/example/plugin') {
        return new Response(
          JSON.stringify({
            ...metadata('0'.repeat(64)),
            data: {
              ...metadata('0'.repeat(64)).data,
              'headlamp/plugin/archive-checksum': mainArchive.checksum,
            },
          }),
          { status: 200 }
        );
      }
      if (url === mainArchiveURL) return new Response(mainArchive.bytes, { status: 200 });
      if (url === extraArchiveURL) return new Response(null, { status: 404 });
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const destination = path.join(root, 'installed');
    const progress = jest.fn();
    await PluginManager.install(pluginURL, destination, '', progress);

    expect(progress).toHaveBeenCalledWith({
      type: 'error',
      message: expect.stringContaining(`Failed to download extra file ${extraArchiveURL}`),
    });
    expect(progress).not.toHaveBeenCalledWith({
      type: 'success',
      message: 'Plugin Installed',
    });
    expect(fs.existsSync(path.join(destination, 'plugin'))).toBe(false);
    expect(fs.readdirSync(root).filter(name => name.startsWith('headlamp-plugin-temp-'))).toEqual(
      []
    );
  });

  test('removes nested extra-file input directories after extraction', async () => {
    const mainArchive = await createArchive('main', {
      'main.js': '// plugin',
      'package.json': JSON.stringify({ name: 'plugin', version: '1.0.0' }),
    });
    const extraArchive = await createArchive('extra', {
      [`out/minikube-${process.arch}`]: 'verified executable',
    }, false);
    global.fetch = jest.fn(async url => {
      if (url === 'https://artifacthub.io/api/v1/packages/headlamp/example/plugin') {
        const pluginMetadata = metadata(extraArchive.checksum);
        pluginMetadata.data['headlamp/plugin/archive-checksum'] = mainArchive.checksum;
        return new Response(JSON.stringify(pluginMetadata), { status: 200 });
      }
      if (url === mainArchiveURL) return new Response(mainArchive.bytes, { status: 200 });
      if (url === extraArchiveURL) return new Response(extraArchive.bytes, { status: 200 });
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const destination = path.join(root, 'installed');
    await PluginManager.install(pluginURL, destination);

    expect(fs.readFileSync(path.join(destination, 'plugin/bin/minikube'), 'utf8')).toBe(
      'verified executable'
    );
    expect(fs.existsSync(path.join(destination, 'plugin/bin/out'))).toBe(false);
  });

  test('rejects symlinks in extra-file archives before moving mapped files', async () => {
    const mainArchive = await createArchive('main', {
      'main.js': '// plugin',
      'package.json': JSON.stringify({ name: 'plugin', version: '1.0.0' }),
    });
    const extraFolder = path.join(root, 'extra-symlink');
    fs.mkdirSync(extraFolder);
    const outside = path.join(root, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(
      path.join(outside, `minikube-${process.arch}`),
      'outside executable'
    );
    fs.symlinkSync(outside, path.join(extraFolder, 'out'), 'dir');
    const extraArchivePath = path.join(root, 'extra-symlink.tar.gz');
    await tar.c({ gzip: true, cwd: extraFolder, file: extraArchivePath }, ['out']);
    const extraArchive = fs.readFileSync(extraArchivePath);
    const extraChecksum = crypto.createHash('sha256').update(extraArchive).digest('hex');
    global.fetch = jest.fn(async url => {
      if (url === 'https://artifacthub.io/api/v1/packages/headlamp/example/plugin') {
        const pluginMetadata = metadata(extraChecksum);
        pluginMetadata.data['headlamp/plugin/archive-checksum'] = mainArchive.checksum;
        return new Response(JSON.stringify(pluginMetadata), { status: 200 });
      }
      if (url === mainArchiveURL) return new Response(mainArchive.bytes, { status: 200 });
      if (url === extraArchiveURL) return new Response(extraArchive, { status: 200 });
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await expect(
      PluginManager.install(pluginURL, path.join(root, 'installed'))
    ).rejects.toThrow('Unsupported plugin archive entry: SymbolicLink');
  });
});

describe('extraction pipeline', () => {
  const { execFileSync } = require('child_process');
  for (const callback of [false, true]) {
    test.each(['invalid gzip', 'truncated gzip', 'invalid tar', 'valid archive'])(
      `%s settles without crashing or hanging (callback=${callback})`, kind => {
        const script = `
          const fs = require('fs');
          const os = require('os');
          const path = require('path');
          const tar = require('tar');
          const zlib = require('zlib');
          const crypto = require('crypto');
          const { PluginManager } = require('./dist/src/plugin-management');
          (async () => {
            const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pluginctl-pipeline-'));
            try {
              const pkg = path.join(root, 'package');
              fs.mkdirSync(pkg);
              fs.writeFileSync(path.join(pkg, 'main.js'), '// plugin');
              fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'plugin', version: '1.0.0' }));
              const file = path.join(root, 'archive.tgz');
              await tar.c({ gzip: true, file, cwd: root }, ['package']);
              let bytes = fs.readFileSync(file);
              const kind = ${JSON.stringify(kind)};
              if (kind === 'invalid gzip') bytes = Buffer.from('not gzip');
              if (kind === 'truncated gzip') bytes = bytes.subarray(0, bytes.length - 8);
              if (kind === 'invalid tar') bytes = zlib.gzipSync(Buffer.from('not a tar archive'));
              os.tmpdir = () => root;
              const checksum = crypto.createHash('sha256').update(bytes).digest('hex');
              global.fetch = async url => url.includes('api/v1')
                ? { ok: true, json: async () => ({ name: 'plugin', version: '1.0.0', repository: { name: 'example' }, data: {
                  'headlamp/plugin/archive-url': 'https://github.com/example/plugin/releases/download/v1/plugin.tar.gz',
                  'headlamp/plugin/archive-checksum': checksum,
                } }) } : { ok: true, body: [bytes] };
              const events = [];
              let error;
              const destination = path.join(root, 'installed');
              try {
                await PluginManager.install('https://artifacthub.io/packages/headlamp/example/plugin', destination, '',
                  ${callback} ? event => events.push(event) : null);
              } catch (e) { error = e.message; }
              console.log('RESULT:' + JSON.stringify({ error, events, installed: fs.existsSync(path.join(destination, 'plugin/main.js')),
                leftovers: fs.readdirSync(root).filter(name => name.startsWith('headlamp-plugin-temp-')).length }));
            } finally { fs.rmSync(root, { recursive: true, force: true }); }
          })().catch(error => { console.error(error); process.exitCode = 1; });
        `;
        const output = execFileSync(process.execPath, ['-e', script], {
          cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 5000,
        });
        const result = JSON.parse(output.split('RESULT:')[1].trim());
        if (kind === 'valid archive') {
          expect(result.installed).toBe(true);
          expect(result.error).toBeUndefined();
          if (callback) expect(result.events).toContainEqual({ type: 'success', message: 'Plugin Installed' });
        } else {
          expect(result.installed).toBe(false);
          expect(result.leftovers).toBe(0);
          if (callback) {
            expect(result.events).toContainEqual({ type: 'error', message: expect.any(String) });
            expect(result.events.some(event => event.type === 'success')).toBe(false);
          } else expect(result.error).toEqual(expect.any(String));
        }
      }
    );
  }
});
