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
import { addQuery } from './addQuery';

describe('addQuery', () => {
  it('serializes only own query entries', () => {
    fc.assert(
      fc.property(
        fc.dictionary(
          fc
            .string({ minLength: 1, maxLength: 8 })
            .filter(key => !['__proto__', 'tableName'].includes(key)),
          fc.string({ maxLength: 12 }),
          { minKeys: 0, maxKeys: 6 }
        ),
        own => {
          const query = Object.assign(Object.create({ inherited: 'secret' }), own);
          const pushed: string[] = [];
          addQuery(query, {}, { push: value => pushed.push(value) }, { pathname: '/', search: '' });
          const params = new URLSearchParams(pushed[0].slice(1));

          expect(params.has('inherited')).toBe(false);
          expect(Object.fromEntries(params)).toEqual(own);
        }
      ),
      { seed: 7107, numRuns: 60, examples: [[{ own: 'value' }]] }
    );
  });

  it('removes a stale table selector when the destination has no table', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 12 }), previousTable => {
        const pushed: string[] = [];
        addQuery(
          {},
          {},
          { push: value => pushed.push(value) },
          { pathname: '/', search: `?tableName=${encodeURIComponent(previousTable)}` }
        );

        const params = new URLSearchParams(pushed[0].slice(1));
        expect(params.has('tableName')).toBe(false);
      }),
      { seed: 7111, numRuns: 40, examples: [['a']] }
    );
  });
});
