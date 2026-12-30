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

test('checksum parser rejects invalid UTF-8 and NUL filenames', () => {
  const prefix = Buffer.from(`${'c'.repeat(64)}  `);

  assert.throws(() => parseChecksums(Buffer.concat([prefix, Buffer.from([0xff])])), /Invalid UTF-8/);
  assert.throws(
    () => parseChecksums(Buffer.from(`${prefix.toString()}a\0b\n`)),
    /Invalid or duplicate/
  );
});

test('checksum parser rejects control characters instead of silently changing filenames', () => {
  const hash = 'd'.repeat(64);
  for (let code = 0; code < 32; code++) {
    const character = String.fromCharCode(code);
    assert.throws(
      () => parseChecksums(Buffer.from(`${hash}  before${character}after`)),
      /Invalid or duplicate/,
      `accepted control U+${code.toString(16).padStart(4, '0')}`
    );
  }
  assert.throws(
    () => parseChecksums(Buffer.from(`${hash}  before\u007fafter`)),
    /Invalid or duplicate/
  );
});

test('checksum parser rejects path-shaped filenames at generated positions', () => {
  const hash = 'e'.repeat(64);
  const stems = ['archive.tar.gz', 'Headlamp App.dmg', '.hidden', ' spaced name '];
  for (const stem of stems) {
    for (let position = 0; position <= stem.length; position++) {
      for (const separator of ['/', '\\', '\u2028', '\u2029']) {
        const name = stem.slice(0, position) + separator + stem.slice(position);
        assert.throws(
          () => parseChecksums(Buffer.from(`${hash}  ${name}\n`)),
          /Invalid or duplicate/,
          `accepted ${JSON.stringify(name)}`
        );
      }
    }
  }
  for (const name of ['.', '..']) {
    assert.throws(
      () => parseChecksums(Buffer.from(`${hash}  ${name}\n`)),
      /Invalid or duplicate/
    );
  }
});
