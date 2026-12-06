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

import type { ErrorObject } from 'ajv';
import { describe, expect, it } from 'vitest';
import { createErrorsByField } from './PluginSettingsSchemaForm';

describe('createErrorsByField', () => {
  it('preserves errors for a field named __proto__', () => {
    const errors = createErrorsByField(
      [
        {
          keyword: 'type',
          instancePath: '/__proto__',
          schemaPath: '#/properties/__proto__/type',
          params: { type: 'string' },
          message: 'must be string',
        } as ErrorObject,
      ],
      {
        properties: JSON.parse('{"__proto__":{"errorMessage":{"type":"Invalid value"}}}'),
      },
      message => message
    );

    expect(Object.getPrototypeOf(errors)).toBeNull();
    expect(Object.hasOwn(errors, '__proto__')).toBe(true);
    expect(errors['__proto__']).toBe('Invalid value');
  });
});
