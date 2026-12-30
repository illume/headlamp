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
import { isValidClusterNameFormat, isValidNamespaceFormat } from './util';

describe('Kubernetes name format', () => {
  it('rejects syntactically valid labels longer than 63 characters', () => {
    fc.assert(
      fc.property(fc.integer({ min: 64, max: 200 }), length => {
        const name = 'a'.repeat(length);
        expect(isValidNamespaceFormat(name)).toBe(false);
        expect(isValidClusterNameFormat(name)).toBe(false);
      }),
      { seed: 20261230, numRuns: 50 }
    );
  });
});
