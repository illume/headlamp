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

import path from 'node:path';
import os from 'node:os';

/**
 * Returns a configured backend executable shared by process E2E suites.
 *
 * @param environment - Environment variables to inspect.
 * @param invocationDirectory - Directory from which the configured path was provided.
 * @param homeDirectory - Home directory used to expand the `~` marker.
 * @returns The configured executable path, or undefined when a suite should build one.
 */
export function configuredBackendExecutable(
  environment: NodeJS.ProcessEnv = process.env,
  invocationDirectory = process.cwd(),
  homeDirectory = os.homedir()
): string | undefined {
  const configured =
    environment.HEADLAMP_E2E_BACKEND?.trim() ||
    environment.HEADLAMP_HELM_E2E_BACKEND?.trim() ||
    undefined;

  if (configured?.includes('\0')) {
    throw new Error('Configured backend executable path must not contain a NUL byte');
  }

  if (configured?.startsWith('~')) {
    if (!/^~(?:[\\/]|$)/.test(configured)) {
      throw new Error('Configured backend executable uses an unsupported home directory marker');
    }
    const remainder = configured.slice(2).replace(/[\\/]/g, path.sep);
    return configured.length === 1 ? path.resolve(homeDirectory) : path.resolve(homeDirectory, remainder);
  }

  if (
    !configured ||
    path.isAbsolute(configured) ||
    (path.basename(configured) === configured && configured !== '.' && configured !== '..')
  ) {
    return configured;
  }

  return path.resolve(invocationDirectory, configured);
}
