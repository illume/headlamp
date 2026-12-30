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

import * as fc from 'fast-check';
import reducer, { setPluginConfig, updatePluginConfig } from './pluginConfigSlice';

describe('pluginConfigSlice', () => {
  it.each([setPluginConfig, updatePluginConfig])(
    'stores prototype-like plugin keys as own properties',
    actionCreator => {
      fc.assert(
        fc.property(fc.constantFrom('__proto__', 'constructor', 'toString'), configKey => {
          const payload = { enabled: true };
          const state = reducer({}, actionCreator({ configKey, payload }));

          expect(Object.prototype.hasOwnProperty.call(state, configKey)).toBe(true);
          expect(state[configKey]).toEqual(payload);
        }),
        { seed: 1202, examples: [['__proto__']] },
      );
    },
  );
});
