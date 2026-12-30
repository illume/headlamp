#! /usr/bin/env node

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

const fs = require('fs');
const YAML = require('yaml');

function parseConfig(source) {
  const config = YAML.parse(source);
  if (!isPlainObject(config)) {
    throw new Error('ESLint configuration must be a YAML object');
  }
  const ancestors = new Set();
  function validateJson(value) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') {
      return;
    }
    if (typeof value === 'number') {
      if (Number.isFinite(value) && !Object.is(value, -0)) {
        return;
      }
    } else if (Array.isArray(value) || isPlainObject(value)) {
      if (ancestors.has(value)) {
        throw new Error('ESLint configuration cannot contain cyclic YAML aliases');
      }
      ancestors.add(value);
      for (const child of Object.values(value)) {
        validateJson(child);
      }
      ancestors.delete(value);
      return;
    }
    throw new Error('ESLint configuration must contain only JSON-compatible YAML values');
  }
  validateJson(config);
  return config;
}

function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function exportConfig(config) {
  const serialized = JSON.stringify(parseConfig(config), null, '  ').replace(
    /"__proto__":/g,
    '["__proto__"]:'
  );
  return `module.exports = ${serialized};`;
}

if (require.main === module) {
  const file = fs.readFileSync('.eslintrc.yml', 'utf8');
  console.log(exportConfig(file));
}

module.exports = { exportConfig, parseConfig };
