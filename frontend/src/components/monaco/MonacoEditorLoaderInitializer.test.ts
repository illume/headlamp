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
import { getMonacoLanguage } from './MonacoEditorLoaderInitializer';

describe('getMonacoLanguage', () => {
  it('normalizes supported regional language tags', () => {
    const expected: Record<string, string> = {
      de_DE: 'de',
      'ES-es': 'es',
      ja_JP: 'ja',
      'zh-Hans': 'zh-cn',
      'zh-Hant': 'zh-tw',
    };
    fc.assert(
      fc.property(fc.constantFrom(...Object.keys(expected)), language => {
        expect(getMonacoLanguage(language)).toBe(expected[language]);
      }),
      { seed: 20261230, numRuns: 20 }
    );
  });
});
