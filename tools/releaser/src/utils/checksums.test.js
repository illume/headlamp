// Copyright 2026 The Kubernetes Authors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseChecksums } from './checksums.js';

test('checksum parser preserves filenames including trailing spaces', () => {
  const hash = 'a'.repeat(64);
  const name = 'Headlamp archive.tar.gz ';
  const parsed = parseChecksums(Buffer.from(`${hash}  ${name}\n`));

  assert.equal(parsed.get(name), hash);
  assert.equal(parsed.has(name.trimEnd()), false);
});

test('checksum parser rejects an extra blank line', () => {
  const line = `${'b'.repeat(64)}  archive.tar.gz`;
  assert.throws(() => parseChecksums(Buffer.from(`${line}\n\n`)), /Invalid or duplicate/);
});
