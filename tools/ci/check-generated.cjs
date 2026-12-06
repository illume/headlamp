#!/usr/bin/env node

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

const { execFileSync, spawnSync } = require('node:child_process');

const generators = [
  {
    name: 'frontend translations',
    matches: file => file.startsWith('frontend/src/') && /\.(?:ts|tsx)$/.test(file),
    command: ['npm', ['run', 'i18n', '--', '--fail-on-update'], 'frontend'],
  },
  {
    name: 'app translations',
    matches: file => file.startsWith('app/electron/') && /\.(?:ts|tsx)$/.test(file),
    command: ['npm', ['run', 'i18n-check'], 'app'],
  },
];

function parseArgs(args) {
  const baseIndex = args.indexOf('--base');
  if (baseIndex !== -1) return args[baseIndex + 1];
  if (args.length) throw new Error(`Unknown argument: ${args[0]}`);
  return null;
}

function changedFiles(base) {
  if (!base) return execFileSync('git', ['diff', '--name-only'], { encoding: 'utf8' });
  const range = base.includes('..') ? base : `${base}...HEAD`;
  return execFileSync('git', ['diff', '--name-only', range], { encoding: 'utf8' });
}

function selectGenerators(files) {
  return generators.filter(generator => files.some(generator.matches));
}

function run(base, runner = spawnSync) {
  const files = changedFiles(base).trim().split('\n').filter(Boolean);
  const selected = selectGenerators(files);
  const before = execFileSync('git', ['diff', '--name-only'], { encoding: 'utf8' }).trim();
  for (const generator of selected) {
    const [command, args, cwd] = generator.command;
    const result = runner(command, args, { cwd, stdio: 'inherit' });
    if (result.status !== 0) {
      throw new Error(
        `${generator.name} changed generated files. Run the generator locally and commit the result.`
      );
    }
  }
  const after = execFileSync('git', ['diff', '--name-only'], { encoding: 'utf8' }).trim();
  if (selected.length && after !== before) {
    throw new Error(
      `Generator produced uncommitted changes:\n${after}\nRun the relevant generator and commit the result.`
    );
  }
  return selected.map(generator => generator.name);
}

if (require.main === module) {
  try {
    const selected = run(parseArgs(process.argv.slice(2)));
    console.log(
      selected.length
        ? `Generated files are current: ${selected.join(', ')}`
        : 'No generators apply.'
    );
  } catch (error) {
    console.error(`Generated-file check failed: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { run, selectGenerators };
