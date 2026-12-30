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

export const ANSI_BLUE = '\x1b[34m';
export const ANSI_GREEN = '\x1b[32m';
export const ANSI_RESET = '\x1b[0m';

/**
 * Colorizes a JSON log entry with ANSI color codes for better readability.
 * @param logEntry - The log entry to colorize
 * @returns The colorized log entry string
 */
export function colorizePrettifiedLog(logEntry: string): string {
  let result = '';
  let previousToken = '';

  for (let index = 0; index < logEntry.length; index++) {
    const character = logEntry[index];
    if (character === '"') {
      const start = index;
      index++;
      while (index < logEntry.length) {
        if (logEntry[index] === '\\') {
          index += 2;
          continue;
        }
        if (logEntry[index] === '"') {
          break;
        }
        index++;
      }
      const token = logEntry.slice(start, index + 1);
      let nextNonWhitespace = index + 1;
      while (/\s/.test(logEntry[nextNonWhitespace] ?? '')) nextNonWhitespace++;
      const isKey = logEntry[nextNonWhitespace] === ':';
      const color = isKey ? ANSI_BLUE : previousToken === ':' ? ANSI_GREEN : '';
      result += color ? `${color}${token}${ANSI_RESET}` : token;
      previousToken = 'string';
      continue;
    }

    if (previousToken === ':' && !/\s/.test(character)) {
      const primitive = logEntry
        .slice(index)
        .match(/^(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/)?.[0];
      if (primitive) {
        result += `${ANSI_GREEN}${primitive}${ANSI_RESET}`;
        index += primitive.length - 1;
        previousToken = 'primitive';
        continue;
      }
    }

    result += character;
    if (/\S/.test(character)) previousToken = character;
  }

  return result;
}
