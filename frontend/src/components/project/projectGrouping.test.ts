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
import type { ProjectDefinition } from '../../redux/projectsSlice';
import { findProject } from './projectGrouping';

describe('findProject', () => {
  it('falls back to an available same-id project for an unknown opaque key', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 16 }),
        fc.string({ minLength: 1, maxLength: 16 }),
        (projectKey, unknownKey) => {
          fc.pre(projectKey !== unknownKey);
          const projects: ProjectDefinition[] = [
            { id: 'project', clusters: ['cluster'], namespaces: ['namespace'] },
            {
              id: 'project',
              key: projectKey,
              clusters: ['cluster'],
              namespaces: ['namespace-2'],
            },
          ];
          expect(findProject(projects, 'project', unknownKey)).toBe(projects[0]);
        },
      ),
      { seed: 1204, examples: [['known', 'unknown']] },
    );
  });
});
