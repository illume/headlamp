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

/*
 * This module was taken from the k8dash project.
 */

import type { OpenAPIV2 } from 'openapi-types';
import { getCluster } from './cluster';
import { request } from './k8s/api/v1/clusterRequests';

const docsPromises = new Map<string, ReturnType<typeof getDocs>>();

async function getDocs(cluster: string) {
  // OpenAPI parsing is optional, so keep its module graph out of startup memory.
  const [docs, { default: Swagger }] = await Promise.all([
    request('/openapi/v2', { cluster }),
    import('@apidevtools/swagger-parser'),
  ]);
  return Swagger.dereference(docs);
}

export function resetDocsPromise(cluster?: string) {
  if (cluster === undefined) {
    docsPromises.clear();
  } else {
    docsPromises.delete(cluster);
  }
}

export default async function getDocDefinitions(
  apiVersion: string,
  kind: string,
  cluster?: string | null
) {
  const clusterName = cluster ?? getCluster() ?? '';
  let docsPromise = docsPromises.get(clusterName);
  if (!docsPromise) {
    docsPromise = getDocs(clusterName); // Don't wait here. Just kick off the request
    docsPromises.set(clusterName, docsPromise);
  }

  try {
    const { definitions = {} } = (await docsPromise) as OpenAPIV2.Document;

    let [group, version] = apiVersion.split('/');
    if (!version) {
      version = group;
      group = '';
    }

    return Object.values(definitions)
      .filter(x => !!x['x-kubernetes-group-version-kind'])
      .find(x => x['x-kubernetes-group-version-kind'].some(comparer));

    function comparer(info: OpenAPIV2.SchemaObject) {
      return info.group === group && info.version === version && info.kind === kind;
    }
  } catch (error) {
    // Reset docsPromise on error so subsequent requests can try again
    if (docsPromises.get(clusterName) === docsPromise) {
      resetDocsPromise(clusterName);
    }
    throw error;
  }
}
