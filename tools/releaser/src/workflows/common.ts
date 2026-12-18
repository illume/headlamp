// Copyright 2026 The Kubernetes Authors
// SPDX-License-Identifier: Apache-2.0

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { isValidVersion } from '../utils/version.js';

/** Require the named Actions input rather than propagating empty paths or API arguments. */
export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

export function releaseVersion(): string {
  const version = env('RELEASE_NAME');
  if (!isValidVersion(version)) throw new Error(`Invalid release version: ${version}`);
  return version;
}

/** Write a single-line workflow output or environment variable. */
export function output(key: string, value: string, target: 'GITHUB_OUTPUT' | 'GITHUB_ENV' = 'GITHUB_OUTPUT') {
  if (/[\r\n]/.test(value)) throw new Error(`Unexpected newline in ${key}`);
  appendFileSync(env(target), `${key}=${value}\n`);
}

/** Pass arguments directly to a tool; never interpolate workflow inputs into shell source. */
export function read(tool: string, ...args: string[]): string {
  return execFileSync(tool, args, {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 32 * 1024 * 1024
  }).trim();
}

export function run(tool: string, ...args: string[]): void {
  execFileSync(tool, args, { stdio: 'inherit' });
}

/** Run a named workflow step and report a failing Actions annotation on errors. */
export async function step(steps: Record<string, () => void | Promise<void>>): Promise<void> {
  try {
    const name = process.argv[2];
    if (!Object.prototype.hasOwnProperty.call(steps, name)) throw new Error(`Unexpected workflow step: ${name}`);
    await steps[name]();
  } catch (error) {
    console.log(`::error::${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
