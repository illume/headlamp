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
import childProcess from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it, TestContext } from 'node:test';
import {
  evaluateReleaseTag, getTagVerification, GitHubRelease, publishDraftRelease, TagVerification
} from '../utils/github.js';
import { verifyReleaseIntegrity } from '../utils/provenance.js';
import { releaseDraftError, shouldStopPublishing } from './publish.js';

function stops(verification: TagVerification | null, allowUnsigned: boolean): boolean {
  return shouldStopPublishing(verification, evaluateReleaseTag('1.0.0', verification, false), allowUnsigned);
}

describe('shouldStopPublishing', () => {
  it('continues with a verified tag', () => {
    assert.equal(stops({ verified: true, reason: 'valid' }, false), false);
  });

  it('stops when the signature is invalid', () => {
    for (const reason of ['invalid', 'malformed_signature', 'expired_key', 'not_signing_key']) {
      assert.equal(stops({ verified: false, reason }, false), true, reason);
    }
  });

  it('stops when the tag is unsigned', () => {
    assert.equal(stops({ verified: false, reason: 'unsigned' }, false), true);
    assert.equal(stops({ verified: false, reason: 'lightweight' }, false), true);
  });

  it('continues when GitHub only cannot attribute or check the signature', () => {
    for (const reason of ['unknown_key', 'no_user', 'gpgverify_unavailable', 'ocsp_pending']) {
      assert.equal(stops({ verified: false, reason }, false), false, reason);
    }
  });

  it('continues with an unsigned or invalid tag when --allow-unsigned is passed', () => {
    assert.equal(stops({ verified: false, reason: 'unsigned' }, true), false);
    assert.equal(stops({ verified: false, reason: 'invalid' }, true), false);
  });

  it('stops when the tag is not on GitHub, even with --allow-unsigned', () => {
    assert.equal(stops(null, false), true);
    assert.equal(stops(null, true), true);
  });
});

describe('release draft validation', () => {
  const release = {
    draft: true,
    name: 'headlamp-0.47.0-rc.1',
    tag_name: 'v0.47.0-rc.1',
    prerelease: true,
  };

  it('accepts a complete, correctly classified prerelease draft', () => {
    assert.equal(releaseDraftError('0.47.0-rc.1', release, true), null);
    assert.equal(
      releaseDraftError(
        '0.47.0',
        { draft: true, name: '0.47.0', tag_name: 'v0.47.0', prerelease: false },
        true
      ),
      null
    );
  });

  describe('verified release publication', () => {
    const commit = 'a'.repeat(40);
    const otherCommit = 'b'.repeat(40);
    const digest = '1'.repeat(64);
    const secondDigest = '2'.repeat(64);

    /** Model a signed build statement covering one or more release payloads. */
    function bundle(source: string, digests: string[]) {
      const statement = {
        subject: digests.map(sha256 => ({ digest: { sha256 } })),
        predicate: { buildDefinition: { resolvedDependencies: [{
          uri: 'git+https://github.com/kubernetes-sigs/headlamp@refs/heads/hl-rc-0.47.0',
          digest: { gitCommit: source }
        }] } }
      };
      return JSON.stringify({
        dsseEnvelope: { payload: Buffer.from(JSON.stringify(statement)).toString('base64') }
      });
    }

    /** Exercise the real Octokit downloads and publication request without contacting GitHub. */
    function draftFixture(t: TestContext, version: string, trustedBuild = true) {
      const previousToken = process.env.GITHUB_TOKEN;
      process.env.GITHUB_TOKEN = 'test';
      t.after(() => {
        if (previousToken === undefined) delete process.env.GITHUB_TOKEN;
        else process.env.GITHUB_TOKEN = previousToken;
      });
      const names = [
        'checksums.txt', 'checksums.txt.sigstore.json', `headlamp-${version}.intoto.jsonl`,
        `Headlamp-${version}-mac-x64.dmg`, `Headlamp-${version}-mac-arm64.dmg`
      ];
      const release: GitHubRelease = {
        id: 9, name: `headlamp-${version}`, tag_name: `v${version}`, draft: true,
        prerelease: true, created_at: '', published_at: null,
        assets: names.map((name, id) => ({
          id, name, size: 100, state: 'uploaded', content_type: 'application/octet-stream',
          browser_download_url: '', digest: `sha256:${id === 3 ? digest : secondDigest}`
        }))
      };
      const files = [
        `${digest}  ${names[3]}\n${secondDigest}  ${names[4]}\n`,
        'signature', bundle(commit, [digest, secondDigest])
      ];
      const current = structuredClone(release);
      const updates: unknown[] = [];
      t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
        const endpoint = decodeURIComponent(new URL(url).pathname);
        if (endpoint.endsWith('/releases/9')) {
          if (init.method === 'PATCH') updates.push(JSON.parse(String(init.body)));
          return Response.json(current);
        }
        if (endpoint.endsWith(`/git/ref/tags/v${version}`)) {
          return Response.json({ object: { sha: otherCommit, type: 'tag' } });
        }
        const asset = endpoint.match(/\/releases\/assets\/([012])$/);
        assert.ok(asset, `Unexpected request: ${endpoint}`);
        return new Response(files[Number(asset[1])], {
          headers: { 'Content-Type': 'application/octet-stream' }
        });
      });
      const checks: string[] = [];
      t.mock.method(childProcess, 'execFileSync', (program: string, args: string[]) => {
        assert.equal(program, 'cosign');
        checks.push(args[0]);
        const contents = readFileSync(args[args.indexOf('--bundle') + 1], 'utf8');
        if (args[0] === 'verify-blob') {
          assert.equal(readFileSync(args[1], 'utf8'), files[0]);
          assert.match(args[args.indexOf('--certificate-identity') + 1], /push-release-assets\.yml@refs\/heads\/main$/);
          if (contents !== 'signature') throw new Error('Invalid checksum signature');
        } else {
          assert.equal(args[0], 'verify-blob-attestation');
          assert.ok(args.includes('--certificate-identity-regexp'));
          assert.ok(files[2].split('\n').includes(contents));
          assert.equal(args[args.indexOf('--digest') + 1], digest);
          if (!trustedBuild) throw new Error('Untrusted build signature');
        }
      });
      return { release, files, current, updates, checks };
    }

    for (const channel of ['alpha', 'beta', 'rc']) {
      it(`verifies the ${channel} payloads and restores the protected name at publication`, async t => {
        const version = `0.47.0-${channel}.1`;
        const { release, current, updates, checks } = draftFixture(t, version);
        await verifyReleaseIntegrity(release, commit);
        assert.deepEqual(checks, ['verify-blob', 'verify-blob-attestation']);
        current.name = version;
        current.prerelease = false;
        await publishDraftRelease(release, version);
        assert.deepEqual(updates, [{
          name: `headlamp-${version}`, tag_name: `v${version}`,
          draft: false, prerelease: true, make_latest: 'false'
        }]);
      });
    }

    it('rejects a stale manifest or invalid signature after a partial replacement', async t => {
      const { release, files } = draftFixture(t, '0.47.0-rc.1');
      release.assets[3].digest = `sha256:${'3'.repeat(64)}`;
      await assert.rejects(verifyReleaseIntegrity(release, commit), /does not match signed checksums/);
      files[1] = 'invalid';
      await assert.rejects(verifyReleaseIntegrity(release, commit), /Invalid checksum signature/);
    });

    it('rejects missing or mixed-source provenance for the tagged commit', async t => {
      const { release, files } = draftFixture(t, '0.47.0-rc.1');
      await assert.rejects(verifyReleaseIntegrity(release, otherCommit), /Missing verified provenance/);
      files[2] = [bundle(commit, [digest]), bundle(otherCommit, [secondDigest])].join('\n');
      await assert.rejects(verifyReleaseIntegrity(release, commit), /Missing verified provenance/);
    });

    it('does not trust matching source and digest claims without a verified build signature', async t => {
      const { release } = draftFixture(t, '0.47.0-alpha.1', false);
      await assert.rejects(verifyReleaseIntegrity(release, commit), /Untrusted build signature/);
    });

    it('does not publish if the tag object or verified assets changed', async t => {
      const version = '0.47.0-beta.1';
      const { release, current, updates } = draftFixture(t, version);
      await assert.rejects(getTagVerification(version, commit), /differs from the tag/);
      current.assets[3].id = 42;
      await assert.rejects(publishDraftRelease(release, version), /changed during verification/);
      assert.deepEqual(updates, []);
    });
  });

  it('rejects prereleases without legacy-client protection', () => {
    assert.match(
      releaseDraftError('0.47.0-rc.1', { ...release, name: '0.47.0-rc.1' }, true) || '',
      /headlamp-0\.47\.0-rc\.1/
    );
  });

  it('rejects conflicting tags, classifications, and incomplete artifacts', () => {
    assert.match(
      releaseDraftError('0.47.0-rc.1', { ...release, tag_name: 'v0.47.0-beta.1' }, true) ||
        '',
      /expected v0\.47\.0-rc\.1/
    );
    assert.match(
      releaseDraftError('0.47.0-rc.1', { ...release, prerelease: false }, true) || '',
      /expected prerelease=true/
    );
    assert.match(
      releaseDraftError('0.47.0-rc.1', release, false) || '',
      /missing required artifacts/
    );
  });

  it('rejects publication of a non-draft release', () => {
    assert.match(
      releaseDraftError('0.47.0-rc.1', { ...release, draft: false }, true) || '',
      /not a draft/
    );
  });
});
