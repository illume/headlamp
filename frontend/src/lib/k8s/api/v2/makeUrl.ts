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

/**
 * Formats URL path
 *
 * @example
 * ```ts
 * makeUrl(["my", "path", 5], { name: "hello" })
 * // returns "/my/path/5?name=hello"
 * ```
 *
 * @param urlParts - parts of the path, will be separated by /
 * @param query - query parameters object
 *
 * @returns Formatted URL path
 */
export function makeUrl(urlParts: any[] | string, query: Record<string, any> = {}) {
  const rawUrl =
    typeof urlParts === 'string'
      ? urlParts
      : urlParts
          .map(it => (typeof it === 'string' ? it : String(it)))
          .filter(Boolean)
          .join('/');
  const suffixIndex = rawUrl.search(/[?#]/);
  const path = suffixIndex === -1 ? rawUrl : rawUrl.slice(0, suffixIndex);
  const suffix = suffixIndex === -1 ? '' : rawUrl.slice(suffixIndex);
  const url = path.replace(/([^:]\/)\/+/g, '$1') + suffix;
  const queryString = new URLSearchParams(
    Object.entries(query)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, String(value)])
  ).toString();
  if (!queryString) {
    return url;
  }

  const hashIndex = url.indexOf('#');
  const base = hashIndex === -1 ? url : url.slice(0, hashIndex);
  const hash = hashIndex === -1 ? '' : url.slice(hashIndex);
  const separator = base.includes('?') ? (/[?&]$/.test(base) ? '' : '&') : '?';
  return `${base}${separator}${queryString}${hash}`;
}
