// Copyright 2026 The Kubernetes Authors
// SPDX-License-Identifier: Apache-2.0
// @ts-check

import { TextDecoder } from 'node:util';

/**
 * Parse a release manifest before replacement, signing or publication. Keep
 * this module usable by the standalone Node uploader without building the CLI.
 *
 * @param {Buffer} manifest UTF-8 checksum entries with LF or CRLF endings.
 * @returns {Map<string, string>} Exact filenames mapped to lowercase SHA-256 hex digests.
 * @throws If a line is malformed or a filename appears more than once.
 */
export function parseChecksums(manifest) {
  const checksums = new Map();
  if (!manifest.length) return checksums;
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(manifest);
    if (!Buffer.from(text, 'utf8').equals(manifest)) throw new Error('invalid UTF-8');
  } catch {
    throw new Error('Invalid UTF-8 in checksums.txt');
  }
  for (const line of text.replace(/\r?\n$/, '').split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
    const name = match?.[2];
    if (
      !match ||
      !name ||
      /[\u0000-\u001f\u007f\u2028\u2029/\\]/.test(name) ||
      name === '.' ||
      name === '..' ||
      checksums.has(name)
    ) {
      throw new Error(`Invalid or duplicate entry in checksums.txt: ${line}`);
    }
    checksums.set(name, match[1]);
  }
  return checksums;
}
