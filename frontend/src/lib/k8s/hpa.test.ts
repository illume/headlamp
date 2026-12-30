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
import HPA from './hpa';

// cyclic imports fix
// eslint-disable-next-line no-unused-vars
const _dont_delete_me = App;

describe('HPA class', () => {
  const mockHpaData = {
    apiVersion: 'autoscaling/v2',
    kind: 'HorizontalPodAutoscaler',
    metadata: {
      name: 'test-hpa',
      namespace: 'default',
      resourceVersion: '123',
    },
    spec: {
      maxReplicas: 10,
      minReplicas: 1,
      scaleTargetRef: {
        apiVersion: 'apps/v1',
        kind: 'Deployment',
        name: 'test-deployment',
      },
      metrics: [
        {
          type: 'Resource',
          resource: {
            name: 'cpu',
            target: {
              type: 'Utilization',
              averageUtilization: 0,
            },
          },
        },
      ],
    },
    status: {
      currentReplicas: 1,
      desiredReplicas: 1,
      lastScaleTime: '2020-01-01T00:00:00Z',
      conditions: [],
      currentMetrics: [
        {
          type: 'Resource',
          resource: {
            name: 'cpu',
            current: {
              averageUtilization: 0,
              averageValue: '0m',
            },
          },
        },
      ],
    },
  };

  it('correctly handles averageUtilization of 0 in metrics', () => {
    const data = JSON.parse(JSON.stringify(mockHpaData));
    const hpa = new HPA(data);
    const mockT = (key: string) => {
      if (key.includes('translation|')) {
        return key.replace('translation|', '');
      }
      return key;
    };
    const metrics = hpa.metrics(mockT);
    expect(metrics).toHaveLength(1);
    expect(metrics[0].value).toBe('0% (0m)/0%');
    expect(metrics[0].shortValue).toBe('0% /0%');
  });

  const mockT = (key: string, opts?: Record<string, string>) => {
    let res = key.includes('translation|') ? key.replace('translation|', '') : key;
    if (opts) {
      for (const [k, v] of Object.entries(opts)) {
        res = res.replace(`{{${k}}}`, v);
      }
    }
    return res;
  };

  it('returns base object and status getter', () => {
    const base = HPA.getBaseObject();
    expect(base.spec).toEqual({
      maxReplicas: 10,
      minReplicas: 1,
      scaleTargetRef: { apiVersion: '', kind: '', name: '' },
      metrics: [],
    });
    // What the API server accepts: 1 <= minReplicas <= maxReplicas.
    expect(base.spec.minReplicas).toBeGreaterThanOrEqual(1);
    expect(base.spec.maxReplicas).toBeGreaterThanOrEqual(base.spec.minReplicas);

    const hpa = new HPA(JSON.parse(JSON.stringify(mockHpaData)));
    expect(hpa.status.currentReplicas).toBe(1);
  });

  it('formats External, Object, Pods, Resource, and ContainerResource metrics with and without status', () => {
    const hpaWithStatus = new HPA({
      ...mockHpaData,
      spec: {
        ...mockHpaData.spec,
        metrics: [
          {
            type: 'External',
            external: {
              metric: { name: 'queue_messages' } as any,
              target: { type: 'Value', value: '30' },
            },
          },
          {
            type: 'Object',
            object: {
              metric: { name: 'requests_per_second' } as any,
              describedObject: { apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', name: 'web' },
              target: { type: 'Value', value: '10k' },
            },
          },
          {
            type: 'Pods',
            pods: {
              metric: { name: 'packets_per_second' } as any,
              target: { type: 'AverageValue', averageValue: '1k' },
            },
          },
          {
            type: 'Resource',
            resource: {
              name: 'memory',
              target: { type: 'AverageValue', averageValue: '500Mi' },
            },
          },
          {
            type: 'ContainerResource',
            containerResource: {
              container: 'app',
              name: 'cpu',
              target: { type: 'Utilization', averageUtilization: 80 },
            },
          },
        ],
      },
      status: {
        ...mockHpaData.status,
        currentMetrics: [
          {
            type: 'External',
            external: { current: { value: '15' }, metric: { name: 'queue_messages' } as any },
          },
          {
            type: 'Object',
            object: {
              current: { averageValue: '5k' },
              metric: { name: 'requests_per_second' } as any,
              describedObject: {
                apiVersion: 'networking.k8s.io/v1',
                kind: 'Ingress',
                name: 'web',
              },
            },
          },
          {
            type: 'Pods',
            pods: {
              current: { averageUtilization: 42 },
              metric: { name: 'packets_per_second' } as any,
            },
          },
          { type: 'Resource', resource: { name: 'memory', current: {} } },
          {
            type: 'ContainerResource',
            containerResource: {
              container: 'app',
              name: 'cpu',
              current: { averageUtilization: 50 },
            },
          },
        ],
      },
    } as any);

    const metrics = hpaWithStatus.metrics(mockT);
    expect(metrics).toEqual([
      {
        name: 'queue_messages',
        definition: '"queue_messages" (target value)',
        value: '15/30',
        shortValue: '15/30',
      },
      {
        name: 'requests_per_second',
        definition: '"requests_per_second" on Ingress/web (target value)',
        value: '5k/10k',
        shortValue: '5k/10k',
      },
      {
        name: 'packets_per_second',
        definition: '"packets_per_second" on pods',
        value: '42%/1k',
        shortValue: '42%/1k',
      },
      {
        name: 'memory',
        definition: 'resource memory on pods',
        value: '<unknown>/500Mi',
        shortValue: '<unknown>/500Mi',
      },
      {
        name: 'cpu',
        definition: 'resource cpu of container app on pods',
        value: '50%/80%',
        shortValue: '50%/80%',
      },
    ]);
  });

  it('handles missing currentMetrics, unknown target types, and Resource Utilization edge cases', () => {
    const hpaNoStatus = new HPA({
      ...mockHpaData,
      spec: {
        ...mockHpaData.spec,
        metrics: [
          {
            type: 'External',
            external: { metric: {} as any, target: { type: 'Unknown' as any } },
          },
          {
            type: 'Object',
            object: {
              metric: {} as any,
              describedObject: {} as any,
              target: { type: 'Utilization' },
            },
          },
          {
            type: 'Pods',
            pods: { metric: {} as any, target: { type: 'AverageValue', averageValue: '10' } },
          },
          {
            type: 'Resource',
            resource: { name: 'memory', target: { type: 'AverageValue', averageValue: '1Gi' } },
          },
          {
            type: 'Resource',
            resource: { name: 'cpu', target: { type: 'Utilization', averageUtilization: 75 } },
          },
          {
            type: 'ContainerResource',
            containerResource: {
              container: 'app',
              name: 'memory',
              target: { type: 'AverageValue', averageValue: '256Mi' },
            },
          },
        ],
      },
      status: { ...mockHpaData.status, currentMetrics: null },
    } as any);

    const noStatusMetrics = hpaNoStatus.metrics(mockT);
    expect(noStatusMetrics[0]).toMatchObject({
      name: '<unknown>',
      definition: '"<unknown>" <auto>',
      value: '<unknown>/',
    });
    expect(noStatusMetrics[1].definition).toContain('<unknown>/<unknown>');
    expect(noStatusMetrics[2].value).toBe('<unknown>/10');
    expect(noStatusMetrics[3].value).toBe('<unknown>/1Gi');
    expect(noStatusMetrics[4]).toMatchObject({
      value: '<unknown>/75%',
      shortValue: '<unknown>/75%',
    });
    expect(noStatusMetrics[5].value).toBe('<unknown>/256Mi');

    // Resource Utilization when status entry exists but status.resource is missing
    const hpaPartialStatus = new HPA({
      ...mockHpaData,
      status: {
        ...mockHpaData.status,
        currentMetrics: [{ type: 'Resource' }],
      },
    } as any);
    const partialMetrics = hpaPartialStatus.metrics(mockT);
    expect(partialMetrics[0].value).toBe('<unknown>/0%');
    expect(partialMetrics[0].shortValue).toBe('<unknown>/0%');

    // ContainerResource Utilization with averageUtilization of 0 should show 0%, not <unknown>
    const hpaContainerZero = new HPA({
      ...mockHpaData,
      spec: {
        ...mockHpaData.spec,
        metrics: [
          {
            type: 'ContainerResource',
            containerResource: {
              container: 'app',
              name: 'cpu',
              target: { type: 'Utilization', averageUtilization: 50 },
            },
          },
        ],
      },
      status: {
        ...mockHpaData.status,
        currentMetrics: [
          {
            type: 'ContainerResource',
            containerResource: {
              container: 'app',
              name: 'cpu',
              current: { averageUtilization: 0 },
            },
          },
        ],
      },
    } as any);
    const containerZeroMetrics = hpaContainerZero.metrics(mockT);
    expect(containerZeroMetrics[0].value).toBe('0%/50%');
    expect(containerZeroMetrics[0].shortValue).toBe('0%/50%');
  });

  it('matches current metrics by identity instead of list position', () => {
    const hpa = new HPA({
      ...mockHpaData,
      spec: {
        ...mockHpaData.spec,
        metrics: [
          {
            type: 'Resource',
            resource: { name: 'cpu', target: { type: 'AverageValue', averageValue: '1' } },
          },
          {
            type: 'Resource',
            resource: { name: 'memory', target: { type: 'AverageValue', averageValue: '1Gi' } },
          },
        ],
      },
      status: {
        ...mockHpaData.status,
        currentMetrics: [
          {
            type: 'Resource',
            resource: { name: 'memory', current: { averageValue: '512Mi' } },
          },
          { type: 'Resource', resource: { name: 'cpu', current: { averageValue: '500m' } } },
        ],
      },
    } as any);

    expect(hpa.metrics(mockT).map(metric => metric.value)).toEqual(['500m/1', '512Mi/1Gi']);
  });

  it('ignores malformed partial current-metric identities without throwing', () => {
    fc.assert(
      fc.property(
        fc.option(fc.string({ minLength: 1, maxLength: 12 }), { nil: undefined }),
        metricName => {
          const hpa = new HPA({
            ...mockHpaData,
            spec: {
              ...mockHpaData.spec,
              metrics: [
                {
                  type: 'Object',
                  object: {
                    metric: { name: 'requests' },
                    describedObject: {
                      apiVersion: 'networking.k8s.io/v1',
                      kind: 'Ingress',
                      name: 'web',
                    },
                    target: { type: 'Value', value: '1' },
                  },
                },
              ],
            },
            status: {
              ...mockHpaData.status,
              currentMetrics: [
                {
                  type: 'Object',
                  object: metricName === undefined ? {} : { metric: { name: metricName } },
                },
              ],
            },
          } as any);

          expect(() => hpa.metrics(mockT)).not.toThrow();
          expect(hpa.metrics(mockT)[0].value).toBe('<unknown>/1');
        }
      ),
      { seed: 20261230, examples: [[undefined]] }
    );
  });

  it('is invariant to current metric ordering', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('cpu', 'memory', 'storage'), {
          minLength: 1,
          maxLength: 3,
        }),
        names => {
          const uniqueNames = [...new Set(names)];
          const specMetrics = uniqueNames.map(name => ({
            type: 'Resource',
            resource: { name, target: { type: 'AverageValue', averageValue: name } },
          }));
          const currentMetrics = uniqueNames.map(name => ({
            type: 'Resource',
            resource: { name, current: { averageValue: `current-${name}` } },
          }));
          const hpa = new HPA({
            ...mockHpaData,
            spec: { ...mockHpaData.spec, metrics: specMetrics },
            status: {
              ...mockHpaData.status,
              currentMetrics: [...currentMetrics].reverse(),
            },
          } as any);
          expect(hpa.metrics(mockT).map(metric => metric.value)).toEqual(
            uniqueNames.map(name => `current-${name}/${name}`)
          );
        }
      ),
      { seed: 20261230, numRuns: 100 }
    );
  });

  it('does not assign a status with a different identity to an earlier spec metric', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.stringMatching(/^[a-z][a-z0-9-]{0,10}$/), {
          minLength: 2,
          maxLength: 4,
        }),
        names => {
          const specMetrics = names.map(name => ({
            type: 'Resource',
            resource: {
              name,
              target: { type: 'AverageValue', averageValue: `target-${name}` },
            },
          }));
          const availableName = names[names.length - 1];
          const hpa = new HPA({
            ...mockHpaData,
            spec: { ...mockHpaData.spec, metrics: specMetrics },
            status: {
              ...mockHpaData.status,
              currentMetrics: [
                {
                  type: 'Resource',
                  resource: {
                    name: availableName,
                    current: { averageValue: `current-${availableName}` },
                  },
                },
              ],
            },
          } as any);

          expect(hpa.metrics(mockT).map(metric => metric.value)).toEqual([
            ...names.slice(0, -1).map(name => `<unknown>/target-${name}`),
            `current-${availableName}/target-${availableName}`,
          ]);
        }
      ),
      {
        seed: 20261230,
        numRuns: 50,
        examples: [[['missing', 'present']]],
      }
    );
  });

  it('matches external metrics by selector as well as name', () => {
    const metric = (tenant: string, value: string) => ({
      type: 'External',
      external: {
        metric: {
          name: 'queue_depth',
          selector: { matchLabels: { tenant } },
        },
        current: { value },
        target: { type: 'Value', value: '100' },
      },
    });
    const hpa = new HPA({
      ...mockHpaData,
      spec: { ...mockHpaData.spec, metrics: [metric('a', ''), metric('b', '')] },
      status: {
        ...mockHpaData.status,
        currentMetrics: [metric('b', '20'), metric('a', '10')],
      },
    } as any);

    expect(hpa.metrics(mockT).map(item => item.value)).toEqual(['10/100', '20/100']);
  });

  it('resolves referenceObject when target kind is known and returns null otherwise', () => {
    const hpaKnown = new HPA(JSON.parse(JSON.stringify(mockHpaData)), 'my-cluster');
    const ref = hpaKnown.referenceObject;
    expect(ref).not.toBeNull();
    expect(ref?.getName()).toBe('test-deployment');
    expect(ref?.getNamespace()).toBe('default');

    const hpaUnknown = new HPA({
      ...mockHpaData,
      spec: {
        ...mockHpaData.spec,
        scaleTargetRef: { apiVersion: 'v1', kind: 'UnknownKind', name: 'x' },
      },
    } as any);
    expect(hpaUnknown.referenceObject).toBeNull();

    const hpaGroupMismatch = new HPA({
      ...mockHpaData,
      spec: {
        ...mockHpaData.spec,
        scaleTargetRef: {
          apiVersion: 'example.com/v1',
          kind: 'Deployment',
          name: 'custom-deployment',
        },
      },
    } as any);
    expect(hpaGroupMismatch.referenceObject).toBeNull();

    const hpaNoRef = new HPA({
      ...mockHpaData,
      spec: { ...mockHpaData.spec, scaleTargetRef: undefined as any },
    } as any);
    expect(hpaNoRef.referenceObject).toBeNull();
  });
});
