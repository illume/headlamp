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

const { spawnSync } = require('child_process');
const path = require('path');

let typescript;
try {
  typescript = require.resolve('typescript/bin/tsc', { paths: [path.join(__dirname, '..')] });
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
  console.log('Skipping pluginctl build until TypeScript is installed.');
  process.exit(0);
}

const result = spawnSync(process.execPath, [typescript, '-p', 'tsconfig.json'], {
  cwd: path.join(__dirname, '..'),
  stdio: 'inherit',
});

if (result.error) throw result.error;
process.exit(result.status ?? 1);
