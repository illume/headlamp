/*
Copyright 2026 The Kubernetes Authors.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

	http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

package clusterdiscovery //nolint:testpackage // Fuzz target exercises package-local validation.

import (
	"net/url"
	"testing"

	"k8s.io/client-go/tools/clientcmd/api"
)

func FuzzConnectionClusterRejectsProxyCredentials(f *testing.F) {
	f.Add("http://a@b")

	f.Fuzz(func(t *testing.T, rawProxy string) {
		parsed, err := url.Parse(rawProxy)
		if err != nil || parsed.User == nil {
			return
		}

		_, err = ConnectionCluster(&api.Cluster{
			Server:   "https://cluster.example",
			ProxyURL: rawProxy,
		})
		if err == nil {
			t.Fatalf("accepted proxy URL containing credentials %q", rawProxy)
		}
	})
}
