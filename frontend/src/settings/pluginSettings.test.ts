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

import { afterEach, describe, expect, it, vi } from 'vitest';
import store from '../redux/stores/store';
import { initialAdminSettingsState } from './adminSettingsSlice';
import { PluginSettingsAPI } from './pluginSettings';

describe('PluginSettingsAPI', () => {
  afterEach(() => vi.restoreAllMocks());

  it('does not read inherited plugin or cluster settings', () => {
    vi.spyOn(store, 'getState').mockReturnValue({
      pluginConfigs: Object.create({
        constructor: { secret: 'inherited-user-value' },
      }),
      adminSettings: {
        ...initialAdminSettingsState,
        defaults: {},
        clusterDefinedSettings: ['*'],
        clusterSettings: Object.create({
          constructor: {
            plugins: { constructor: { secret: 'inherited-cluster-value' } },
          },
        }),
      },
    } as ReturnType<typeof store.getState>);

    expect(PluginSettingsAPI.get('constructor', 'secret')).toBeUndefined();
    expect(PluginSettingsAPI.getSource('constructor', 'secret')).toBe('built-in');
    expect(
      PluginSettingsAPI.getClusterSetting('constructor', 'secret', 'constructor')
    ).toBeUndefined();
  });

  it('does not read inherited display modes', () => {
    vi.spyOn(store, 'getState').mockReturnValue({
      adminSettings: {
        ...initialAdminSettingsState,
        display: Object.create({ 'plugins.constructor.secret': 'hidden' }),
      },
    } as ReturnType<typeof store.getState>);

    expect(PluginSettingsAPI.isHidden('constructor', 'secret')).toBe(false);
    expect(PluginSettingsAPI.isDisabled('constructor', 'secret')).toBe(false);
  });
});
