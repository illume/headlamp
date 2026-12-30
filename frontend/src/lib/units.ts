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

/*
 * This module was taken from the k8dash project.
 */

import _ from 'lodash';

const RAM_TYPES = ['Bi', 'Ki', 'Mi', 'Gi', 'Ti', 'Pi', 'Ei'];
const DECIMAL_UNITS = ['B', 'K', 'M', 'G', 'T', 'P', 'E'];
const BINARY_UNITS = ['Ki', 'Mi', 'Gi', 'Ti', 'Pi', 'Ei'];
const QUANTITY_RE =
  /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(Ki|Mi|Gi|Ti|Pi|Ei|[munBkKMGTPE]|[eE][+-]?\d+)?$/;

export const TO_GB = 1024 * 1024 * 1024;
export const TO_ONE_M_CPU = 1000000;
export const TO_ONE_CPU = 1000000000;

export function parseDiskSpace(value: string) {
  return parseUnitsOfBytes(value);
}

export function parseRam(value: string) {
  return parseUnitsOfBytes(value);
}

function parseUnitsOfBytes(value: string): number {
  if (!value) return 0;

  const match = value.match(QUANTITY_RE);
  if (!match) {
    return NaN;
  }

  const number = Number(match[1]);
  const suffix = match[2] ?? '';
  if (/^[eE][+-]?\d+$/.test(suffix)) {
    return number * 10 ** Number(suffix.slice(1));
  }

  if (suffix === 'm' || suffix === 'u' || suffix === 'n') {
    const divisor = suffix === 'm' ? 1000 : suffix === 'u' ? 1e6 : 1e9;
    return number / divisor;
  }

  const binaryIndex = BINARY_UNITS.indexOf(suffix);
  if (binaryIndex !== -1) {
    return number * 1024 ** (binaryIndex + 1);
  }

  const decimalUnit = suffix === '' ? 'B' : suffix === 'k' ? 'K' : suffix;
  const decimalIndex = DECIMAL_UNITS.indexOf(decimalUnit);
  return number * 1000 ** decimalIndex;
}

export function unparseRam(value: number) {
  let i = 0;
  while (value >= 1024 && i < RAM_TYPES.length - 1) {
    i++;
    value /= 1024; // eslint-disable-line no-param-reassign
  }

  return {
    value: _.round(value, 1),
    unit: RAM_TYPES[i],
  };
}

export function parseCpu(value: string) {
  if (!value) return 0;

  const match = value.match(QUANTITY_RE);
  if (!match) {
    return NaN;
  }

  const number = Number(match[1]);
  const suffix = match[2] ?? '';
  if (suffix === 'n') return number;
  if (suffix === 'u') return number * 1000;
  if (suffix === 'm') return number * 1000 * 1000;
  if (/^[eE][+-]?\d+$/.test(suffix)) {
    return number * 10 ** Number(suffix.slice(1)) * TO_ONE_CPU;
  }

  const binaryIndex = BINARY_UNITS.indexOf(suffix);
  if (binaryIndex !== -1) {
    return number * 1024 ** (binaryIndex + 1) * TO_ONE_CPU;
  }

  const decimalUnit = suffix === 'k' ? 'K' : suffix || 'B';
  return number * 1000 ** DECIMAL_UNITS.indexOf(decimalUnit) * TO_ONE_CPU;
}

export function unparseCpu(value: string) {
  const result = parseFloat(value);

  return {
    value: _.round(result / 1000000, 2),
    unit: 'm',
  };
}

/**
 * Divides two Kubernetes resource quantities.
 * Useful for computing resource field references with divisors.
 * @param a - The dividend resource string (e.g., "1Gi", "500m")
 * @param b - The divisor resource string (e.g., "1Mi", "1")
 * @param resourceType - The type of resource ('cpu' or 'memory'). Defaults to 'memory'.
 * @returns The result of dividing a by b
 */
export function divideK8sResources(
  a: string,
  b: string,
  resourceType: 'cpu' | 'memory' = 'memory'
): number {
  const divisor = resourceType === 'cpu' ? parseCpu(b) : parseUnitsOfBytes(b);
  if (divisor <= 0 || !Number.isFinite(divisor)) {
    throw new Error(`Divisor must be greater than 0: ${b}`);
  }

  const dividend = resourceType === 'cpu' ? parseCpu(a) : parseUnitsOfBytes(a);
  if (!Number.isFinite(dividend)) {
    throw new Error(`Dividend must be a finite quantity: ${a}`);
  }
  return dividend / divisor;
}
