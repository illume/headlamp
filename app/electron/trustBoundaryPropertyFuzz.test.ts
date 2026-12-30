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
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const electronMocks = vi.hoisted(() => ({
  listeners: new Map<string, (...args: any[]) => void>(),
  on: vi.fn((event: string, listener: (...args: any[]) => void) => {
    electronMocks.listeners.set(event, listener);
  }),
  showErrorBox: vi.fn(),
}));

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => '/configuration'),
    on: electronMocks.on,
  },
  BrowserWindow: class {},
  dialog: {
    showErrorBox: electronMocks.showErrorBox,
    showMessageBoxSync: vi.fn(),
  },
  ipcMain: {},
  safeStorage: {},
}));

vi.mock('./i18next.config', () => ({
  default: { t: (value: string) => value },
}));

import {
  isAzureClusterRegistrationOptions,
  isClusterRegistrationRequest,
} from './cluster-registration';
import { createProtocolHandler } from './protocolHandler';
import { validateCommandData } from './runCmd';
import { getAdminSettingsPath } from './settings';

const require = createRequire(import.meta.url);
const { copyPlugins } = require('../scripts/copy-assets.js');
const fuzzDirectory = path.resolve('.trust-boundary-property-fuzz');

beforeEach(() => {
  electronMocks.listeners.clear();
  electronMocks.on.mockClear();
  electronMocks.showErrorBox.mockClear();
  fs.rmSync(fuzzDirectory, { recursive: true, force: true });
  fs.mkdirSync(fuzzDirectory, { recursive: true });
});

afterEach(() => {
  fs.rmSync(fuzzDirectory, { recursive: true, force: true });
});

describe('deterministic trust-boundary property fuzzing', () => {
  it('bounds protocol callbacks buffered before the renderer is ready', () => {
    const loadURL = vi.fn();
    const handler = createProtocolHandler({
      protocolScheme: 'headlamp',
      startUrl: 'file:///headlamp/index.html',
      getMainWindow: () =>
        ({
          focus: vi.fn(),
          isMinimized: () => false,
          loadURL,
          restore: vi.fn(),
        } as never),
    });

    for (let index = 0; index < 1024; index += 1) {
      handler.handle(`headlamp://route-${index}/item`);
    }
    handler.handle(`headlamp://oversized?value=${'x'.repeat(8 * 1024)}`);
    handler.setReady([]);

    expect(loadURL).toHaveBeenCalledTimes(128);
    expect(electronMocks.showErrorBox).not.toHaveBeenCalled();
  });

  it('rejects oversized renderer command structures without materializing processes', () => {
    const valid = {
      id: 'request',
      command: 'gh',
      args: [],
      options: {},
      permissionSecrets: {},
    };
    const invalidCommands = [
      { ...valid, id: 'x'.repeat(257) },
      { ...valid, command: 'x'.repeat(129) },
      { ...valid, args: Array.from({ length: 257 }, () => 'x') },
      { ...valid, args: ['x'.repeat(64 * 1024 + 1)] },
      { ...valid, args: Array.from({ length: 33 }, () => 'x'.repeat(32 * 1024)) },
      { ...valid, args: ['before\0after'] },
      { ...valid, permissionSecrets: { ['x'.repeat(257)]: 1 } },
      {
        ...valid,
        permissionSecrets: Object.fromEntries(
          Array.from({ length: 65 }, (_, index) => [`secret-${index}`, index])
        ),
      },
    ];

    for (const command of invalidCommands) {
      expect(validateCommandData(command)[0], JSON.stringify(command).slice(0, 80)).toBe(false);
    }
    expect(validateCommandData(valid)[0]).toBe(true);
  });

  it('never creates Windows managed-policy paths with device-name segments', () => {
    const reservedNames = [
      'con',
      'PRN.txt',
      'Aux',
      'NUL.json',
      'CON .txt',
      'lpt1  .managed',
      ...Array.from({ length: 9 }, (_, index) => `COM${index + 1}.managed`),
      ...Array.from({ length: 9 }, (_, index) => `lpt${index + 1}`),
    ];

    for (const productName of reservedNames) {
      const settingsPath = getAdminSettingsPath('win32', {}, productName);
      expect(settingsPath).toBeDefined();
      const segment = path.win32.basename(path.win32.dirname(settingsPath!));
      expect(segment).not.toMatch(/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i);
    }
  });

  it('bounds every renderer-provided cluster registration identifier', () => {
    const options = {
      subscriptionId: 'subscription',
      resourceGroup: 'resource-group',
      clusterName: 'cluster',
      isAzureRBACEnabled: true,
      managedNamespace: 'namespace',
      clusterType: 'aks' as const,
    };

    for (const field of [
      'subscriptionId',
      'resourceGroup',
      'clusterName',
      'managedNamespace',
    ] as const) {
      expect(
        isAzureClusterRegistrationOptions({
          ...options,
          [field]: 'x'.repeat(1025),
        }),
        field
      ).toBe(false);
    }
    expect(
      isClusterRegistrationRequest({
        provider: 'x'.repeat(129),
        options: {},
        capabilitySecret: 'a'.repeat(64),
      })
    ).toBe(false);
  });

  it('preserves existing plugin output when the source is not a real directory', () => {
    for (const kind of ['file', 'symlink']) {
      const caseDirectory = path.join(fuzzDirectory, kind);
      const source = path.join(caseDirectory, 'source');
      const destination = path.join(caseDirectory, 'destination');
      fs.mkdirSync(destination, { recursive: true });
      fs.writeFileSync(path.join(destination, 'previous.txt'), 'preserved');

      if (kind === 'file') {
        fs.writeFileSync(source, 'not a directory');
      } else {
        const target = path.join(caseDirectory, 'target');
        fs.mkdirSync(target);
        fs.symlinkSync(target, source, 'dir');
      }

      expect(() => copyPlugins({ sourceDir: source, destinationDir: destination })).toThrow();
      expect(fs.readFileSync(path.join(destination, 'previous.txt'), 'utf8')).toBe('preserved');
    }
  });

  it('rejects overlapping plugin source and destination paths before removing either', () => {
    for (const nested of ['destination', 'source']) {
      const root = path.join(fuzzDirectory, `overlap-${nested}`);
      const source = path.join(root, 'plugins');
      const destination =
        nested === 'destination'
          ? path.join(source, 'nested-output')
          : path.join(root, 'plugins-output');
      fs.mkdirSync(source, { recursive: true });
      fs.writeFileSync(path.join(source, 'plugin.js'), 'preserved');

      const overlappingSource = nested === 'source' ? path.join(destination, 'plugins') : source;
      if (nested === 'source') {
        fs.rmSync(source, { recursive: true, force: true });
        fs.mkdirSync(overlappingSource, { recursive: true });
        fs.writeFileSync(path.join(overlappingSource, 'plugin.js'), 'preserved');
      }

      expect(() =>
        copyPlugins({ sourceDir: overlappingSource, destinationDir: destination })
      ).toThrow();
      expect(fs.readFileSync(path.join(overlappingSource, 'plugin.js'), 'utf8')).toBe('preserved');
    }
  });
});
