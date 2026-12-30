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
import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import type Job from '../../lib/k8s/job';
import { formatDuration, jobExtraInfo } from './extraInfo';

// Passthrough translator: returns the key so rows can be matched by name.
const t = ((key: string) => key) as TFunction;

function jobWithDuration(durationMs: number): Job {
  return { status: {}, spec: {}, getDuration: () => durationMs } as unknown as Job;
}

function durationRow(item: Job) {
  return jobExtraInfo(item, t).find(row => row && row.name === 'glossary|Duration');
}

describe('jobExtraInfo duration', () => {
  it('hides the Duration row for a running job (getDuration() === -1)', () => {
    expect(durationRow(jobWithDuration(-1))?.hide).toBe(true);
  });

  it('shows the Duration row once the job has a real duration', () => {
    // 0ms is a legitimate completed-job duration (startTime === completionTime).
    for (const durationMs of [0, 5000]) {
      const row = durationRow(jobWithDuration(durationMs));
      expect(row?.hide).toBeFalsy();
      expect(row?.value).toBeTruthy();
    }
  });

  it('never formats non-finite durations', () => {
    fc.assert(
      fc.property(fc.constantFrom(Number.NaN, Infinity, -Infinity), duration => {
        expect(formatDuration(duration)).toBe('');
      }),
      { seed: 20261230, numRuns: 10 }
    );
  });

  it('shows an explicit zero TTL', () => {
    const job = {
      status: {},
      spec: { ttlSecondsAfterFinished: 0 },
      getDuration: () => -1,
    } as unknown as Job;
    const ttl = jobExtraInfo(job, t).find(row => row.name === 'glossary|TTL After Finished');
    expect(ttl).toMatchObject({ value: '0s', hide: false });
  });
});
