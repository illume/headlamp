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
import { addBackstageAuthHeaders } from './addBackstageAuthHeaders';

vi.mock('./backstageMessageReceiver', () => ({
  getBackstageToken: () => 'token',
}));

describe('addBackstageAuthHeaders', () => {
  it('preserves object headers through object spreading', () => {
    const headers = {
      ...addBackstageAuthHeaders({ 'Content-Type': 'application/json' }),
    };

    expect(headers).toEqual({
      'Content-Type': 'application/json',
      'X-BACKSTAGE-TOKEN': 'token',
    });
  });

  it('preserves every header when tuple-array HeadersInit is supplied', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.stringMatching(/^[A-Za-z][A-Za-z0-9-]{0,10}$/),
            fc.string({ minLength: 1, maxLength: 20 }).filter(value => !/[\r\n]/.test(value))
          ),
          { maxLength: 5 }
        ),
        entries => {
          const result = new Headers(addBackstageAuthHeaders(entries));
          const original = new Headers(entries);
          for (const [name] of entries) {
            expect(result.get(name)).toBe(original.get(name));
          }
          expect(result.get('X-BACKSTAGE-TOKEN')).toBe('token');
        }
      ),
      { seed: 7104, numRuns: 50, examples: [[[['X-Test', 'value']]]] }
    );
  });
});
