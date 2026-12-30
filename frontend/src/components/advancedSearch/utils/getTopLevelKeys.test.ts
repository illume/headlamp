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
import { describe, expect, it } from 'vitest';
import { getTopLevelKeys } from './getTopLevelKeys';

describe('getTopLevelKeys', () => {
  it('ignores null and primitive entries instead of throwing or indexing strings', () => {
    expect(getTopLevelKeys([{ name: 'one' }, null, 'abc', 1, { age: 2 }] as any[])).toEqual([
      'name',
      'age',
    ]);
  });

  it('returns each own key once for arbitrary object collections', () => {
    fc.assert(
      fc.property(
        fc.array(fc.dictionary(fc.string({ minLength: 1 }), fc.jsonValue()), { maxLength: 20 }),
        items => {
          expect(getTopLevelKeys(items)).toEqual([
            ...new Set(items.flatMap(item => Object.keys(item))),
          ]);
        }
      ),
      { seed: 20261230, numRuns: 100 }
    );
  });

  it('ignores array entries while collecting object keys', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.dictionary(fc.string({ minLength: 1, maxLength: 6 }), fc.jsonValue()),
            fc.array(fc.jsonValue(), { maxLength: 4 }),
            fc.constant(null)
          ),
          { maxLength: 8 }
        ),
        items => {
          const expected = [
            ...new Set(
              items.flatMap(item =>
                item !== null && typeof item === 'object' && !Array.isArray(item)
                  ? Object.keys(item)
                  : []
              )
            ),
          ];
          expect(getTopLevelKeys(items)).toEqual(expected);
        }
      ),
      { seed: 20261230 }
    );
  });
});
