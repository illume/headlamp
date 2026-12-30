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

import nock from 'nock';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAppUrl } from '../helpers/getAppUrl';
import { establishDynamicOwnerSession, requiresDynamicOwnerSession } from './dynamicOwnerSession';

const baseURL = getAppUrl();
const ownerSessionPath = (cluster: string) =>
  `/clusters/${cluster.replaceAll('?', '%3F').replaceAll('#', '%23')}/dynamic-owner-session`;

describe('dynamicOwnerSession', () => {
  afterEach(() => {
    nock.cleanAll();
  });

  it('only treats a marked 401 as an owner session request', () => {
    const marked = new Headers({ 'X-Headlamp-Dynamic-Owner': 'required' });

    expect(requiresDynamicOwnerSession({ status: 401, headers: marked })).toBe(true);
    expect(requiresDynamicOwnerSession({ status: 401, headers: new Headers() })).toBe(false);
    expect(requiresDynamicOwnerSession({ status: 403, headers: marked })).toBe(false);
  });

  it('tries server clusters in order and shares one attempt between callers', async () => {
    const credentialChange = vi.fn();
    const ownerChange = vi.fn();
    window.addEventListener('headlamp-credentials-changed', credentialChange);
    window.addEventListener('headlamp-dynamic-owner-changed', ownerChange);
    const scope = nock(baseURL)
      .get('/config')
      .once()
      .reply(200, {
        clusters: [
          { name: 'stateless', meta_data: { isStateless: true } },
          { name: 'logged-out', meta_data: {} },
          { name: 'main', meta_data: {} },
        ],
      })
      .post(ownerSessionPath('logged-out'))
      .once()
      .reply(401)
      .post(ownerSessionPath('main'))
      .once()
      .reply(204);

    await expect(
      Promise.all([establishDynamicOwnerSession(), establishDynamicOwnerSession()])
    ).resolves.toEqual([true, true]);
    expect(scope.isDone()).toBe(true);
    expect(credentialChange).not.toHaveBeenCalled();
    expect(ownerChange).toHaveBeenCalledTimes(1);
    window.removeEventListener('headlamp-credentials-changed', credentialChange);
    window.removeEventListener('headlamp-dynamic-owner-changed', ownerChange);
  });

  it('reports failure when no server cluster accepts the login', async () => {
    nock(baseURL)
      .get('/config')
      .reply(200, { clusters: [{ name: 'main', meta_data: {} }] })
      .post(ownerSessionPath('main'))
      .reply(503);

    await expect(establishDynamicOwnerSession()).resolves.toBe(false);
  });

  it('encodes cluster names as one route segment', async () => {
    const cluster = 'team/prod?region=west';
    const scope = nock(baseURL)
      .get('/config')
      .reply(200, { clusters: [{ name: cluster, meta_data: {} }] })
      .post(ownerSessionPath(cluster))
      .reply(204);

    await expect(establishDynamicOwnerSession()).resolves.toBe(true);
    expect(scope.isDone()).toBe(true);
  });

  it('retries once when the backend establishes a browser generation', async () => {
    nock(baseURL)
      .get('/config')
      .reply(200, { clusters: [{ name: 'main', meta_data: {} }] })
      .post(ownerSessionPath('main'))
      .reply(409, '', { 'X-Headlamp-Dynamic-Owner-Retry': 'required' })
      .post(ownerSessionPath('main'))
      .reply(204);

    await expect(establishDynamicOwnerSession()).resolves.toBe(true);
  });

  it('drops an owner exchange completed after credentials changed', async () => {
    nock(baseURL)
      .get('/config')
      .reply(200, { clusters: [{ name: 'main', meta_data: {} }] })
      .post(ownerSessionPath('main'))
      .delay(50)
      .reply(204);

    const stale = establishDynamicOwnerSession();
    window.dispatchEvent(new CustomEvent('headlamp-credentials-changed', { detail: {} }));

    await expect(stale).resolves.toBe(false);
  });
});
