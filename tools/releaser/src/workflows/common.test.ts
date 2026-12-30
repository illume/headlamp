// Copyright 2026 The Kubernetes Authors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { output } from './common.js';

test('workflow output rejects keys that can inject command-file records', () => {
  for (const key of ['', 'HAS SPACE', 'INJECT\rNEXT=value', '9INVALID']) {
    assert.throws(() => output(key, 'value'), /Unexpected output key/);
  }
  assert.throws(() => output('VALID', 'value\nINJECT=bad'), /Unexpected newline/);
});
