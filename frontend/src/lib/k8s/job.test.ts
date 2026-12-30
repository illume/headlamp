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
import { describe, expect, it } from 'vitest';
import App from '../../App';
import Job from './job';

// cyclic imports fix
// eslint-disable-next-line no-unused-vars
const _dont_delete_me = App;

describe('Job class', () => {
  describe('getHealth', () => {
    const makeJob = (status: any) =>
      new Job({
        apiVersion: 'batch/v1',
        kind: 'Job',
        metadata: { name: 'test-job', namespace: 'default' },
        spec: {},
        status,
      } as any);

    it('classifies a Complete job as healthy', () => {
      expect(makeJob({ conditions: [{ type: 'Complete', status: 'True' }] }).getHealth()).toBe(
        'healthy'
      );
    });

    it('classifies a Failed job as failed', () => {
      expect(makeJob({ conditions: [{ type: 'Failed', status: 'True' }] }).getHealth()).toBe(
        'failed'
      );
    });

    it('classifies a Suspended job as suspended', () => {
      expect(makeJob({ conditions: [{ type: 'Suspended', status: 'True' }] }).getHealth()).toBe(
        'suspended'
      );
    });

    it('classifies a running job with no terminal condition as transitional', () => {
      expect(makeJob({ active: 1 }).getHealth()).toBe('transitional');
      expect(makeJob({}).getHealth()).toBe('transitional');
    });

    it('ignores conditions whose status is not True', () => {
      expect(makeJob({ conditions: [{ type: 'Failed', status: 'False' }] }).getHealth()).toBe(
        'transitional'
      );
    });

    it('prioritizes Failed over Complete', () => {
      expect(
        makeJob({
          conditions: [
            { type: 'Complete', status: 'True' },
            { type: 'Failed', status: 'True' },
          ],
        }).getHealth()
      ).toBe('failed');
    });
  });

  describe('getDuration', () => {
    const makeJob = (startTime: string, completionTime: string) =>
      new Job({
        apiVersion: 'batch/v1',
        kind: 'Job',
        metadata: { name: 'test-job', namespace: 'default' },
        spec: {},
        status: { startTime, completionTime },
      } as any);

    it('returns -1 for invalid or backwards timestamps', () => {
      expect(makeJob('invalid', '2026-01-01T00:00:00Z').getDuration()).toBe(-1);
      expect(makeJob('2026-01-02T00:00:00Z', '2026-01-01T00:00:00Z').getDuration()).toBe(-1);
    });

    it('never returns a negative or non-finite duration for valid ordered dates', () => {
      fc.assert(
        fc.property(
          fc.date({
            min: new Date('2000-01-01T00:00:00Z'),
            max: new Date('2100-01-01T00:00:00Z'),
          }),
          fc.integer({ min: 0, max: 10_000_000 }),
          (start, elapsed) => {
            const duration = makeJob(
              start.toISOString(),
              new Date(start.getTime() + elapsed).toISOString()
            ).getDuration();
            expect(duration).toBe(elapsed);
          }
        ),
        { seed: 20261230, numRuns: 100 }
      );
    });
  });
});
