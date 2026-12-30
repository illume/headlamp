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
import { isValidCssColor } from './clusterAppearance';

describe('isValidCssColor', () => {
  it('accepts the alpha-bearing CSS hex forms', () => {
    fc.assert(
      fc.property(
        fc.string({
          unit: fc.constantFrom(...'0123456789abcdefABCDEF'),
          minLength: 1,
          maxLength: 2,
        }),
        digits => {
          const rgba = `#${'f'.repeat(digits.length * 3)}${digits}`;
          const argb = `#${digits}${'f'.repeat(digits.length * 3)}`;

          expect(isValidCssColor(rgba)).toBe(true);
          expect(isValidCssColor(argb)).toBe(true);
        }
      ),
      { seed: 7109, numRuns: 30, examples: [['0']] }
    );
  });

  it('accepts generated RGB and RGBA values in CSS ranges', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 255 }),
        fc.integer({ min: 0, max: 255 }),
        fc.integer({ min: 0, max: 255 }),
        fc.integer({ min: 0, max: 1000 }).map(value => value / 1000),
        (red, green, blue, alpha) => {
          expect(isValidCssColor(`rgb(${red},${green},${blue})`)).toBe(true);
          expect(isValidCssColor(`rgba(${red},${green},${blue},${alpha})`)).toBe(true);
        }
      )
    );
  });

  it('rejects generated out-of-range RGB components', () => {
    fc.assert(
      fc.property(fc.integer({ min: 256, max: 10000 }), component => {
        expect(isValidCssColor(`rgb(${component},0,0)`)).toBe(false);
        expect(isValidCssColor(`rgba(0,0,${component},1)`)).toBe(false);
      })
    );
  });
});
