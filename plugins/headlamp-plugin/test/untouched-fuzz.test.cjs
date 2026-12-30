/*
 * Copyright 2026 The Kubernetes Authors
 * SPDX-License-Identifier: Apache-2.0
 */

const assert = require('node:assert/strict');
const fs = require('fs-extra');
const path = require('node:path');
const { test } = require('node:test');
const { load } = require('./helpers/source.cjs');

function fixture(t) {
  const cwd = process.cwd();
  const dir = fs.mkdtempSync(path.join(cwd, '.sdk-fuzz-'));
  const sdk = path.join(dir, 'plugins/headlamp-plugin');
  fs.mkdirSync(path.join(sdk, 'scripts'), { recursive: true });
  process.chdir(sdk);
  t.after(() => {
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, sdk };
}

function processWithExit() {
  return Object.defineProperties(Object.create(process), {
    exitCode: { value: undefined, writable: true },
  });
}

test('case-insensitive static assets, own manifest keys, and literal lock versions', t => {
  const { dir, sdk } = fixture(t);
  const components = path.join(dir, 'frontend/src/components');
  for (const extension of ['css', 'CSS', 'Css', 'svg', 'SVG', 'sVg']) {
    fs.outputFileSync(path.join(components, `nested/asset.${extension}`), extension);
  }
  load('scripts/copy-static-assets.js', {
    filename: path.join(sdk, 'scripts/copy-static-assets.js'),
  });
  assert.equal(fs.readdirSync(path.join(sdk, 'lib/components/nested')).length, 6);

  const sdkPackage = {
    dependencies: {
      constructor: '1.0.0',
      hasOwnProperty: '2.0.0',
      'ordinary-stale': '3.0.0',
    },
  };
  const proc = processWithExit();
  const yargs = () => {
    const api = {
      command: (name, _description, _builder, handler) => {
        if (name === 'update') handler();
        return api;
      },
      demandCommand: () => api,
      strict: () => api,
      help: () => api,
    };
    return api;
  };
  load('dependencies-sync.js', {
    process: proc,
    mocks: {
      'yargs/yargs': yargs,
      './package.json': structuredClone(sdkPackage),
      '../../frontend/package.json': { dependencies: {}, devDependencies: {} },
    },
  });
  assert.deepEqual(fs.readJsonSync('package.json').dependencies, {});

  const version = '1.2.3+metadata.4';
  const tarball = `kinvolk-headlamp-plugin-${version}.tgz`;
  fs.writeJsonSync('package.json', { version });
  fs.ensureDirSync('template');
  load('scripts/copy-package-lock.js', {
    mocks: {
      child_process: {
        spawnSync: (command, args) => {
          if (args[0] === 'pack') fs.writeFileSync(tarball, 'fixture');
          if (command === 'node') fs.mkdirSync('mypkgtmp');
          if (args[0] === 'install' || args[0] === 'ci') {
            fs.ensureDirSync('mypkgtmp/node_modules');
            fs.writeJsonSync('mypkgtmp/package-lock.json', {
              name: 'mypkgtmp',
              packages: {
                '': {
                  dependencies: {
                    '@kinvolk/headlamp-plugin': `file:../${tarball}`,
                  },
                },
                'node_modules/@kinvolk/headlamp-plugin': {
                  resolved: `file:../${tarball}`,
                  integrity: 'local-only',
                },
              },
            });
          }
          return { status: 0 };
        },
      },
    },
  });
  const dependency = fs.readJsonSync(path.join(sdk, 'template/package-lock.json')).packages[
    'node_modules/@kinvolk/headlamp-plugin'
  ];
  assert.equal(
    fs.readJsonSync(path.join(sdk, 'template/package-lock.json')).name,
    '$${name}'
  );
  assert.equal(
    dependency.resolved,
    `https://registry.npmjs.org/@kinvolk/headlamp-plugin/-/headlamp-plugin-${version}.tgz`
  );
  assert.equal(dependency.integrity, undefined);
});
