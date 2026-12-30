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
import type VPA from '../../lib/k8s/vpa';
import { sortByCpuRecommendation, sortByMemoryRecommendation } from './sortByRecommendation';

function recommendation(cpu?: string, memory?: string): VPA {
  return { targetRecommendations: { cpu, memory } } as VPA;
}

describe('sortByRecommendation', () => {
  it('always returns valid CPU comparator results for malformed quantities', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 8 }).filter(value => Number.isNaN(Number.parseFloat(value))),
        fc.string({ maxLength: 8 }).filter(value => Number.isNaN(Number.parseFloat(value))),
        (left, right) => {
          expect(
            Number.isFinite(sortByCpuRecommendation(recommendation(left), recommendation(right)))
          ).toBe(true);
        }
      ),
      { seed: 7112, examples: [['!', '!']] }
    );
  });

  it('always returns valid memory comparator results for malformed quantities', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 8 }).filter(value => Number.isNaN(Number.parseFloat(value))),
        fc.string({ maxLength: 8 }).filter(value => Number.isNaN(Number.parseFloat(value))),
        (left, right) => {
          expect(
            Number.isFinite(
              sortByMemoryRecommendation(
                recommendation(undefined, left),
                recommendation(undefined, right)
              )
            )
          ).toBe(true);
        }
      ),
      { seed: 7113, examples: [['!', '!']] }
    );
  });
});
