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
import { asQuery, buildUrl, combinePath } from './formatUrl';

describe('formatUrl', () => {
  it('omits undefined query values', () => {
    expect(asQuery({ continue: undefined, limit: 5 })).toBe('?limit=5');
  });

  it('normalizes every slash at path boundaries', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10 }),
        fc.integer({ min: 1, max: 10 }),
        (left, right) => {
          expect(combinePath(`api${'/'.repeat(left)}`, `${'/'.repeat(right)}pods`)).toBe(
            'api/pods'
          );
        }
      ),
      { numRuns: 50 }
    );
  });

  it('appends generated query parameters to an existing query before the fragment', () => {
    fc.assert(
      fc.property(
        fc.dictionary(
          fc.stringMatching(/^[a-z][a-z0-9]{0,5}$/),
          fc.string({ maxLength: 12 }),
          { minKeys: 1, maxKeys: 4 }
        ),
        fc.stringMatching(/^[a-z0-9-]{1,12}$/),
        (query, fragment) => {
          const result = new URL(buildUrl(`/api?watch=1#${fragment}`, query), 'https://example.com');

          expect(result.searchParams.get('watch')).toBe('1');
          expect(Object.fromEntries(result.searchParams)).toMatchObject(query);
          expect(result.hash).toBe(`#${fragment}`);
        }
      ),
      { seed: 20261230, examples: [[{ limit: '5' }, 'details']] }
    );
  });
});
