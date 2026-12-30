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
import { asQuery, combinePath } from './formatUrl';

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
});
