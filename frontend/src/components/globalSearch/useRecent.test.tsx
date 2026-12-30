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

import { act, renderHook } from '@testing-library/react';
import * as fc from 'fast-check';
import { useRecent } from './useRecent';

describe('useRecent', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('does not evict an item when bumping an existing entry at capacity', () => {
    localStorage.setItem(
      'recent-test',
      JSON.stringify({
        oldest: 1,
        newest: 2,
      })
    );

    const { result } = renderHook(() => useRecent('recent-test', 2));

    act(() => {
      result.current[1]('newest');
    });

    expect(Object.keys(result.current[0])).toHaveLength(2);
    expect(result.current[0]).toHaveProperty('oldest', 1);
    expect(result.current[0].newest).toBeGreaterThan(2);
  });

  it('evicts the oldest entry when adding a new item at capacity', () => {
    localStorage.setItem(
      'recent-test',
      JSON.stringify({
        oldest: 1,
        newest: 2,
      })
    );

    const { result } = renderHook(() => useRecent('recent-test', 2));

    act(() => {
      result.current[1]('new-item');
    });

    expect(Object.keys(result.current[0])).toHaveLength(2);
    expect(result.current[0]).not.toHaveProperty('oldest');
    expect(result.current[0]).toHaveProperty('newest', 2);
    expect(result.current[0]).toHaveProperty('new-item');
  });

  it('stores prototype-sensitive IDs as own entries', () => {
    const { result } = renderHook(() => useRecent('recent-special', 10));
    fc.assert(
      fc.property(fc.constantFrom('__proto__', 'constructor', 'toString'), id => {
        act(() => result.current[1](id));
        expect(Object.prototype.hasOwnProperty.call(result.current[0], id)).toBe(true);
        expect(typeof result.current[0][id]).toBe('number');
      }),
      { seed: 20261230, numRuns: 10 }
    );
  });

  it('uses the latest maxItems value after rerender', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 }), maxItems => {
        const key = `recent-limit-${maxItems}`;
        localStorage.setItem(key, JSON.stringify({ oldest: 1, newest: 2 }));
        const { result, rerender, unmount } = renderHook(({ max }) => useRecent(key, max), {
          initialProps: { max: 3 },
        });
        rerender({ max: maxItems });
        act(() => {
          result.current[1]('new');
        });
        expect(Object.keys(result.current[0]).length).toBeLessThanOrEqual(maxItems);
        expect(
          Object.keys(JSON.parse(localStorage.getItem(key) ?? '{}')).length
        ).toBeLessThanOrEqual(maxItems);
        unmount();
      }),
      { seed: 20261230, numRuns: 10 }
    );
  });

  describe('when maxItems is zero', () => {
    // The hook masks its return value for maxItems <= 0, so check what was persisted.
    const storedRecent = () => JSON.parse(localStorage.getItem('recent-test') ?? '{}');

    it('keeps the list empty and does not persist the item when storage is empty', () => {
      const { result } = renderHook(() => useRecent('recent-test', 0));

      expect(result.current[0]).toEqual({});

      act(() => {
        result.current[1]('new-item');
      });

      expect(result.current[0]).toEqual({});
      expect(storedRecent()).toEqual({});
    });

    it('hides stored entries and does not persist the item when storage has entries', () => {
      localStorage.setItem('recent-test', JSON.stringify({ existing: 123 }));

      const { result } = renderHook(() => useRecent('recent-test', 0));

      expect(result.current[0]).toEqual({});

      act(() => {
        result.current[1]('new-item');
      });

      expect(result.current[0]).toEqual({});
      expect(storedRecent()).not.toHaveProperty('new-item');
    });
  });
});
