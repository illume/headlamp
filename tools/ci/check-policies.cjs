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
const path = require('node:path');

const issueLink = /https:\/\/github\.com\/(?:kubernetes-sigs|illume)\/headlamp\/issues\/\d+/i;
const sourceExtensions = /\.(?:cjs|mjs|js|jsx|ts|tsx|go)$/;
const spellExtensions = /\.(?:md|mdx|cjs|mjs|js|jsx|ts|tsx)$/;
const sourceRoots = [
  'frontend/src/',
  'app/electron/',
  'app/scripts/',
  'backend/',
  'plugins/headlamp-plugin/bin/',
  'plugins/headlamp-plugin/config/',
  'plugins/headlamp-plugin/test/',
  'plugins/examples/',
];

const exceptions = {
  'eslint-disable-policy': new Set(),
  'debug-output': new Set(),
  'filename-path-convention': new Set(),
  'todo-fixme': new Set(),
};

function parseArgs(args) {
  const options = { base: null, files: [] };
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--base') options.base = args[++index];
    else if (args[index] === '--file') options.files.push(args[++index]);
    else if (args[index] === '--all') options.all = true;
    else throw new Error(`Unknown argument: ${args[index]}`);
  }
  return options;
}

function trackedFiles() {
  return execFileSync('git', ['ls-files'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
}

function changedFiles(base) {
  if (!base) {
    const output = execFileSync('git', ['status', '--short'], { encoding: 'utf8' });
    return output
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(line => line.slice(3).split(' -> ').at(-1));
  }
  const range = base.includes('..') ? base : `${base}...HEAD`;
  return execFileSync('git', ['diff', '--name-only', '--diff-filter=ACMR', range], {
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .filter(Boolean);
}

function addedFiles(base) {
  const range = base?.includes('..') ? base : base ? `${base}...HEAD` : null;
  const args = range
    ? ['diff', '--name-only', '--diff-filter=A', range]
    : ['ls-files', '--others', '--exclude-standard'];
  return execFileSync('git', args, { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
}

function addedLines(file, base) {
  const range = base ? (base.includes('..') ? base : `${base}...HEAD`) : null;
  const args = range
    ? ['diff', '--unified=0', range, '--', file]
    : ['diff', '--unified=0', '--', file];
  const patch = execFileSync('git', args, { encoding: 'utf8' });
  const lines = [];
  let lineNumber = 0;
  for (const line of patch.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      lineNumber = Number(hunk[1]);
      continue;
    }
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) {
      lines.push({ number: lineNumber++, text: line.slice(1) });
    } else if (line.startsWith(' ')) {
      lineNumber++;
    }
  }
  return lines;
}

function exception(rule, file) {
  return exceptions[rule]?.has(file);
}

function checkLines(file, lines) {
  const findings = [];
  const isTypeScript = /\.(?:ts|tsx)$/.test(file);
  const isSource = sourceRoots.some(root => file.startsWith(root)) && sourceExtensions.test(file);

  for (const { number, text } of lines) {
    const location = `${file}:${number}`;
    if (
      isSource &&
      !exception('debug-output', file) &&
      file.endsWith('.go') &&
      /\b(?:fmt|log)\.Print(?:f|ln)?\s*\(/.test(text)
    ) {
      findings.push(`${location}: remove Go debug output or use the approved logger`);
    }
    if (
      isSource &&
      !exception('todo-fixme', file) &&
      /\b(?:TODO|FIXME)\b/.test(text) &&
      !issueLink.test(text)
    ) {
      findings.push(`${location}: TODO/FIXME must include a Headlamp issue URL`);
    }
    if (
      isTypeScript &&
      !exception('eslint-disable-policy', file) &&
      /eslint-disable|@ts-(?:expect-error|ignore)/.test(text) &&
      (!/(?:eslint-disable-next-line|eslint-disable-line)\b/.test(text) ||
        !/--\s+[^]*Issue:/.test(text) ||
        !issueLink.test(text))
    ) {
      findings.push(
        `${location}: suppressions must be single-line and include "Issue: <Headlamp issue URL>"`
      );
    }
  }
  return findings;
}

function checkFilename(file, isNewDirectory = () => true) {
  if (
    exception('filename-path-convention', file) ||
    !/^(?:frontend\/src|app\/electron|plugins\/.+\/src)\//.test(file)
  )
    return [];
  if (!/\.(?:js|jsx|ts|tsx)$/.test(file)) return [];
  const parts = file.split('/');
  const name = parts.at(-1);
  const isTest = /\.test\.[jt]sx?$/.test(name);
  const isStory = /\.stories\.[jt]sx?$/.test(name);
  const base = name.replace(/\.(?:(?:test|stories)\.)?[jt]sx?$/, '');
  const findings = [];
  const badDirectory = parts
    .slice(0, -1)
    .map((part, index) => ({ part, directory: parts.slice(0, index + 1).join('/') }))
    .filter(({ part }) => !['src', 'components', 'electron'].includes(part))
    .find(
      ({ part, directory }) =>
        isNewDirectory(directory) && (/[A-Z]/.test(part) || /[^a-z0-9._-]/.test(part))
    )?.part;
  if (badDirectory)
    findings.push(`${file}: new directories must be lower kebab-case (${badDirectory})`);
  if (/\.(?:spec)\.[jt]sx?$/.test(name))
    findings.push(`${file}: name tests <subject>.test.ts or <subject>.test.tsx`);
  if (/\.[jt]sx$/.test(name) && !['index', 'main'].includes(base) && !isTest && !isStory) {
    if (!/^[A-Z][A-Za-z0-9]*$/.test(base) && !/^use[A-Z][A-Za-z0-9]*$/.test(base))
      findings.push(`${file}: JSX component files must use PascalCase (hooks start with "use")`);
  }
  return findings;
}

function runSpelling(files) {
  const relevant = files.filter(
    file =>
      spellExtensions.test(file) &&
      (sourceRoots.some(root => file.startsWith(root)) || file.startsWith('docs/'))
  );
  if (relevant.length === 0) return [];
  const result = spawnSync(
    process.execPath,
    [
      path.join(process.cwd(), 'node_modules/cspell/bin.mjs'),
      'lint',
      '--no-progress',
      '--no-summary',
      ...relevant,
    ],
    { encoding: 'utf8' }
  );
  if (result.status === 0) return [];
  const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
  return [output || 'Spell check failed'];
}

function runEslint(files, addedLinesByFile, newFiles, all, runner = spawnSync) {
  const relevant = files.filter(
    file => sourceRoots.some(root => file.startsWith(root)) && /\.(?:js|jsx|ts|tsx)$/.test(file)
  );
  if (relevant.length === 0) return [];
  const pluginRoot = path.join(process.cwd(), 'plugins/headlamp-plugin');
  const eslint = path.join(
    pluginRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'eslint.cmd' : 'eslint'
  );
  const config = path.join(pluginRoot, 'config', 'eslint-policy.js');
  const result = runner(
    eslint,
    [
      '--no-ignore',
      '--no-eslintrc',
      '--config',
      config,
      '--resolve-plugins-relative-to',
      pluginRoot,
      '--format',
      'json',
      ...relevant,
    ],
    { cwd: process.cwd(), encoding: 'utf8' }
  );
  if (result.error)
    return [
      `Unable to run ESLint policy checks: ${result.error.message}. Run npm ci in plugins/headlamp-plugin.`,
    ];
  if (result.status !== 0 && result.status !== 1)
    return [`ESLint policy checks failed to run:\n${result.stderr || result.stdout}`];
  let reports;
  try {
    reports = JSON.parse(result.stdout || '[]');
  } catch {
    return [`ESLint policy checks failed:\n${result.stderr || result.stdout}`];
  }
  const findings = [];
  for (const report of reports) {
    const file = path.relative(process.cwd(), report.filePath).split(path.sep).join('/');
    const changedLines = addedLinesByFile.get(file) || new Set();
    for (const message of report.messages) {
      if (
        all ||
        changedLines.has(message.line) ||
        (newFiles.has(file) && message.ruleId?.startsWith('check-file/'))
      ) {
        findings.push(
          `${file}:${message.line}:${message.column}: ${message.message} (${
            message.ruleId || 'parse'
          })`
        );
      }
    }
  }
  return findings;
}

function check(options = {}) {
  const files = options.all
    ? trackedFiles()
    : options.files?.length
    ? options.files
    : changedFiles(options.base);
  const newFiles = new Set(addedFiles(options.base));
  const isNewDirectory = directory => {
    if (!options.base) return true;
    const result = spawnSync('git', ['cat-file', '-e', `${options.base}:${directory}`], {
      stdio: 'ignore',
    });
    return result.status !== 0;
  };
  const findings = [];
  const addedLinesByFile = new Map();
  for (const file of files) {
    const lines = options.lineProvider
      ? options.lineProvider(file)
      : options.all
      ? require('node:fs')
          .readFileSync(file, 'utf8')
          .split('\n')
          .map((text, index) => ({ number: index + 1, text }))
      : addedLines(file, options.base);
    addedLinesByFile.set(file, new Set(lines.map(line => line.number)));
    findings.push(...checkLines(file, lines));
    if (newFiles.has(file) || options.checkFilenames)
      findings.push(...checkFilename(file, isNewDirectory));
  }
  findings.push(...runEslint(files, addedLinesByFile, newFiles, options.all));
  if (!options.skipSpelling) findings.push(...runSpelling(files));
  return [...new Set(findings)];
}

if (require.main === module) {
  try {
    const findings = check(parseArgs(process.argv.slice(2)));
    if (findings.length > 0) {
      console.error(findings.join('\n'));
      process.exitCode = 1;
    } else {
      console.log('Repository policy checks passed.');
    }
  } catch (error) {
    console.error(`Repository policy check failed: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { check, checkFilename, checkLines, parseArgs, runEslint };
