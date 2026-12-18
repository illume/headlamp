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

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  compareAsset,
  evaluateReleaseTag,
  expectedReleaseName,
  getRelease,
  isMatchingTriggeredRun,
  optionalReleaseAssetNames,
  packageHasContainerTag,
  releaseWorkflowConfigs,
  releaseAssetIsReady,
  releasePublicationFields,
  releaseVersionFromRelease,
  requiredReleaseAssetNames,
} from './github.js';

it('verifies a pinned release by ID without falling back to a different release', async t => {
  const token = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = 'test';
  t.after(() => {
    if (token === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = token;
  });
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.ok(new URL(url).pathname.endsWith('/releases/42'));
    return Response.json({ id: 42, tag_name: 'v1.2.3-rc.1' });
  });
  assert.equal((await getRelease('1.2.3-rc.1', '42'))?.id, 42);
  assert.equal(await getRelease('1.2.3-rc.2', '42'), null);
});

describe('evaluateReleaseTag', () => {
  it('accepts a verified tag', () => {
    const result = evaluateReleaseTag('1.0.0', { verified: true, reason: 'valid' }, false);
    assert.equal(result.level, 'ok');
  });

  it('only reports a missing tag on a draft release', () => {
    assert.equal(evaluateReleaseTag('1.0.0', null, true).level, 'info');
  });

  it('rejects a missing tag on a published release', () => {
    assert.equal(evaluateReleaseTag('1.0.0', null, false).level, 'error');
  });

  it('rejects unsigned and lightweight tags', () => {
    for (const reason of ['unsigned', 'lightweight']) {
      const result = evaluateReleaseTag('1.0.0', { verified: false, reason }, false);
      assert.equal(result.level, 'error', reason);
    }
  });

  it('rejects tags whose signature is invalid, cannot be parsed, or comes from an unusable key', () => {
    const reasons = [
      'invalid',
      'malformed_signature',
      'unknown_signature_type',
      'bad_cert',
      'ocsp_revoked',
      'expired_key',
      'not_signing_key',
      'unknown'
    ];
    for (const reason of reasons) {
      const result = evaluateReleaseTag('1.0.0', { verified: false, reason }, false);
      assert.equal(result.level, 'error', reason);
      assert.match(result.message, new RegExp(reason));
    }
  });

  it('warns about signed tags that GitHub cannot attribute to the tagger', () => {
    for (const reason of ['unknown_key', 'no_user', 'unverified_email', 'bad_email']) {
      const result = evaluateReleaseTag('1.0.0', { verified: false, reason }, false);
      assert.equal(result.level, 'warn', reason);
      assert.match(result.message, new RegExp(reason));
    }
  });

  it('warns when GitHub could not check the signature right now', () => {
    for (const reason of ['gpgverify_error', 'gpgverify_unavailable', 'ocsp_pending', 'ocsp_error']) {
      const result = evaluateReleaseTag('1.0.0', { verified: false, reason }, false);
      assert.equal(result.level, 'warn', reason);
      assert.match(result.message, /again later/);
    }
  });
});

describe('compareAsset', () => {
  it('accepts an attached copy that matches the local file', () => {
    assert.equal(compareAsset(Buffer.from('signature'), Buffer.from('signature')), 'ok');
  });

  it('rejects a file that is not attached', () => {
    assert.equal(compareAsset(Buffer.from('signature'), null), 'missing');
  });

  it('rejects an attached copy that differs from the local file', () => {
    assert.equal(compareAsset(Buffer.from('signature'), Buffer.from('tampered')), 'mismatch');
  });
});

describe('prerelease assets', () => {
  for (const version of [
    '0.47.0-alpha.1',
    '0.47.0-beta.1',
    '0.47.0-rc.1',
  ]) {
    it(`keeps ${version} in required desktop, signature, and provenance assets`, () => {
      assert.deepEqual(requiredReleaseAssetNames(version), [
        `Headlamp-${version}-mac-x64.dmg`,
        `Headlamp-${version}-mac-arm64.dmg`,
        `Headlamp-${version}-linux-arm64.AppImage`,
        `Headlamp-${version}-linux-armv7l.AppImage`,
        `Headlamp-${version}-linux-x64.AppImage`,
        `Headlamp-${version}-linux-arm64.tar.gz`,
        `Headlamp-${version}-linux-armv7l.tar.gz`,
        `Headlamp-${version}-linux-x64.tar.gz`,
        `Headlamp-${version}-win-x64.exe`,
        `Headlamp-${version}-win-arm64.exe`,
        `headlamp_${version}-1_amd64.deb`,
        'checksums.txt',
        'checksums.txt.sigstore.json',
        `headlamp-${version}.intoto.jsonl`,
      ]);
      assert.deepEqual(optionalReleaseAssetNames(version), [
        `Headlamp-${version}-win-x64.msi`,
        `Headlamp-${version}-win-arm64.msi`,
      ]);
    });
  }
});

describe('container image tags', () => {
  it('requires the canonical v-prefixed version tag', () => {
    const version = '0.47.0-rc.1';
    assert.equal(
      packageHasContainerTag(
        { metadata: { container: { tags: [`v${version}`] } } },
        version
      ),
      true
    );
    assert.equal(
      packageHasContainerTag(
        { metadata: { container: { tags: [version, 'latest'] } } },
        version
      ),
      false
    );
  });
});

describe('release asset readiness', () => {
  it('requires an uploaded, nonempty payload', () => {
    const asset = {
      id: 1,
      name: 'Headlamp-0.47.0-rc.1-linux-x64.AppImage',
      size: 10,
      browser_download_url: 'https://example.com',
      state: 'uploaded',
      content_type: 'application/octet-stream',
    };
    assert.equal(releaseAssetIsReady(asset), true);
    assert.equal(releaseAssetIsReady({ ...asset, state: 'starter' }), false);
    assert.equal(releaseAssetIsReady({ ...asset, size: 0 }), false);
  });

  it('normalizes a prefixed prerelease display name', () => {
    assert.equal(
      releaseVersionFromRelease({
        id: 1,
        name: 'headlamp-0.47.0-rc.1',
        tag_name: '',
        draft: true,
        prerelease: true,
        created_at: '',
        published_at: null,
        assets: [],
      }),
      '0.47.0-rc.1'
    );
  });

  it('uses a legacy-client-safe display name for prereleases', () => {
    assert.equal(expectedReleaseName('0.47.0-alpha.1'), 'headlamp-0.47.0-alpha.1');
    assert.equal(expectedReleaseName('0.47.0-beta.1'), 'headlamp-0.47.0-beta.1');
    assert.equal(expectedReleaseName('0.47.0-rc.1'), 'headlamp-0.47.0-rc.1');
    assert.equal(expectedReleaseName('0.47.0'), '0.47.0');
  });
});

describe('release publication fields', () => {
  it('atomically retains prerelease classification and does not mark it latest', () => {
    assert.deepEqual(releasePublicationFields('0.47.0-rc.1'), {
      name: 'headlamp-0.47.0-rc.1',
      tag_name: 'v0.47.0-rc.1',
      draft: false,
      prerelease: true,
      make_latest: 'false',
    });
    assert.deepEqual(releasePublicationFields('0.47.0'), {
      name: '0.47.0',
      tag_name: 'v0.47.0',
      draft: false,
      prerelease: false,
      make_latest: 'true',
    });
  });
});

describe('workflow dispatch correlation', () => {
  it('only accepts a run created from the requested commit after dispatch', () => {
    const dispatchedAt = Date.parse('2026-12-18T14:00:00Z');
    const existingRunIds = new Set([24]);
    assert.equal(
      isMatchingTriggeredRun(
        { id: 27, head_sha: 'requested', created_at: '2026-12-18T14:00:01Z' },
        'requested',
        dispatchedAt,
        existingRunIds
      ),
      true
    );
    assert.equal(
      isMatchingTriggeredRun(
        { id: 28, head_sha: 'previous', created_at: '2026-12-18T14:00:01Z' },
        'requested',
        dispatchedAt,
        existingRunIds
      ),
      false
    );
    assert.equal(
      isMatchingTriggeredRun(
        { id: 29, head_sha: 'requested', created_at: '2026-12-18T13:59:00Z' },
        'requested',
        dispatchedAt,
        existingRunIds
      ),
      false
    );
    assert.equal(
      isMatchingTriggeredRun(
        { id: 24, head_sha: 'requested', created_at: '2026-12-18T13:59:59Z' },
        'requested',
        dispatchedAt,
        existingRunIds
      ),
      false
    );
  });

  it('uses the supported signing policy for release builds', () => {
    const workflows = releaseWorkflowConfigs('hl-rc-0.47.0-rc.1', 'all');
    assert.equal(
      workflows.find(workflow => workflow.name === 'Windows')?.inputs.signBinaries,
      'false'
    );
    assert.equal(
      workflows.find(workflow => workflow.name === 'Mac')?.inputs.signBinaries,
      'true'
    );
  });
});
