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

import { describe, expect, it, vi } from 'vitest';
import { applyBuildResources, validateBuildManifest } from '../scripts/build-manifest';
import { readProductMetadata } from '../scripts/product-metadata';
import { resolveBackendToken } from './backendToken';
import { getLegalDocuments } from './legal-documents';
import { makeMcpServersFromSettings } from './mcp/MCPSettings';
import { loadSettings } from './settings';

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '/configuration') },
  dialog: {},
}));

vi.mock('./settings', () => ({
  loadSettings: vi.fn(),
  saveSettings: vi.fn(),
  SETTINGS_PATH: '/configuration/settings.json',
}));

describe('deterministic trust-boundary properties for untouched modules', () => {
  it('rejects every drive-relative packaged path spelling', () => {
    const drivePaths = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ').flatMap(drive => [
      `${drive}:tool`,
      `${drive.toLowerCase()}:directory\\tool`,
      `${drive}:`,
    ]);

    for (const unsafePath of drivePaths) {
      expect(() =>
        validateBuildManifest({
          'external-tools': [
            {
              id: 'tool',
              platforms: { win32: { path: unsafePath, sha256: 'a'.repeat(64) } },
            },
          ],
        })
      ).toThrow('external-tools');
      expect(() =>
        applyBuildResources(
          {},
          { resources: { common: [{ from: 'assets', to: unsafePath }] } },
          '/product/app-build-manifest.json'
        )
      ).toThrow('Invalid build manifest resources.common[0]');
    }
  });

  it('rejects control, blank, and edge-whitespace product metadata', () => {
    const fields = ['name', 'companyName', 'version', 'appId', 'artifactName', 'trayIcon'] as const;
    const invalidValues = [
      '',
      ' ',
      '\ttext',
      'text\n',
      'text\rvalue',
      'text\0value',
      'text\u001fvalue',
      'text\u007fvalue',
    ];

    for (const field of fields) {
      for (const value of invalidValues) {
        expect(() => readProductMetadata({ product: { [field]: value } })).toThrow(
          `Build manifest product.${field}`
        );
      }
    }
  });

  it('accepts only portable legal-document filename segments', () => {
    const reservedNames = ['con', 'PRN.txt', 'aux.json', 'NUL', 'COM1', 'lpt9.md'];
    const punctuation = ['<', '>', ':', '"', '|', '?', '*'];
    const unsafeNames = [
      ...reservedNames,
      ...reservedNames.map(name => name.toUpperCase()),
      ...punctuation.map(character => `notice${character}file`),
      'notice.',
      'notice ',
    ];

    for (const file of unsafeNames) {
      expect(
        getLegalDocuments({
          legalDocuments: [{ id: 'notice', title: 'Notice', file }],
        }),
        file
      ).toEqual([]);
    }

    for (const file of ['NOTICE', '..NOTICE', '.NOTICE', 'notice (final).txt']) {
      expect(
        getLegalDocuments({
          legalDocuments: [{ id: 'notice', title: 'Notice', file }],
        }),
        file
      ).toEqual([{ id: 'notice', title: 'Notice', file }]);
    }
  });

  it('removes every environment entry Node cannot pass to a child process', () => {
    const invalidEntries = [
      ['', 'value'],
      ['NAME=VALUE', 'value'],
      ['NUL\0KEY', 'value'],
      ['NUL_VALUE', 'before\0after'],
    ] as const;

    for (const [key, value] of invalidEntries) {
      vi.mocked(loadSettings).mockReturnValue({
        mcp: {
          enabled: true,
          servers: [
            {
              name: 'fuzz',
              command: 'command',
              args: [],
              enabled: true,
              env: { VALID: 'kept', [key]: value },
            },
          ],
        },
      });

      const server = makeMcpServersFromSettings('/configuration/settings.json', []);
      expect(server.fuzz).toHaveProperty('env', { VALID: 'kept' });
    }
  });

  it('rejects every non-header external backend token', () => {
    const controls = Array.from({ length: 0x20 }, (_, code) => String.fromCharCode(code));
    const invalidTokens = [
      ...controls.map(control => `token${control}value`),
      ' leading',
      'trailing ',
      'non-ascii-\u0080',
      'x'.repeat(8_193),
    ];

    for (const token of invalidTokens) {
      expect(() => resolveBackendToken(true, true, token, () => 'generated')).toThrow(
        'HEADLAMP_BACKEND_TOKEN'
      );
    }
    expect(resolveBackendToken(true, true, undefined, () => 'generated')).toBe('generated');
    expect(resolveBackendToken(true, true, 'valid-token_1', () => 'generated')).toBe(
      'valid-token_1'
    );
  });
});
