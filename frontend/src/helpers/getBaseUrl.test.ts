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
import { afterEach, vi } from 'vitest';
import { getBaseUrl } from './getBaseUrl';

vi.mock('./isElectron', () => ({ isElectron: () => false }));

afterEach(() => {
  delete window.headlampBaseUrl;
});

describe('getBaseUrl', () => {
  it('normalizes trailing slashes without changing the base path', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z][a-z0-9-]{0,16}$/),
        fc.integer({ min: 0, max: 8 }),
        (segment, slashCount) => {
          const expected = `/${segment}`;
          window.headlampBaseUrl = `${expected}${'/'.repeat(slashCount)}`;
          expect(getBaseUrl()).toBe(expected);
        }
      ),
      { seed: 20261230, examples: [['headlamp', 1]] }
    );
  });
});
