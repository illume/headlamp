/*
 * Copyright 2025 The Kubernetes Authors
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
import { beforeEach, describe, expect, it } from 'vitest';
import { debugVerbose, isDebugVerbose, verboseModDebug } from './debugVerbose';

describe('isDebugVerbose', () => {
  beforeEach(() => {
    verboseModDebug.length = 0;
  });

  it('matches the module it was enabled for', () => {
    debugVerbose('k8s/apiProxy');

    expect(isDebugVerbose('k8s/apiProxy')).toBe(true);
  });

  it('matches a function inside the module it was enabled for', () => {
    debugVerbose('k8s/apiProxy');

    expect(isDebugVerbose('k8s/apiProxy@refreshToken')).toBe(true);
  });

  it('does not match an unrelated module', () => {
    debugVerbose('k8s/apiProxy');

    expect(isDebugVerbose('i18n/config')).toBe(false);
  });

  it('returns false when nothing was enabled', () => {
    expect(isDebugVerbose('k8s/apiProxy')).toBe(false);
  });

  it('matches enabled names as module tokens, never as arbitrary substrings', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 8 }).filter(value => !/[@\s]/.test(value)),
        suffix => {
          const prefix = 'module';
          debugVerbose(prefix);
          expect(isDebugVerbose(`${prefix}@${suffix}`)).toBe(true);
          expect(isDebugVerbose(`other${prefix}`)).toBe(false);
        }
      ),
      { seed: 7105, numRuns: 40, examples: [['symbol']] }
    );
  });
});
