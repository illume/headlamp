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

package kubeconfig //nolint:testpackage // Fuzz target exercises the value-copy semantics directly.

import (
	"encoding/json"
	"testing"
)

func FuzzConnectionPresentationCopyPreservesEncoding(f *testing.F) {
	f.Add("", "", "", false)
	f.Add("production", "provider", "oidc", true)

	f.Fuzz(func(t *testing.T, displayName, key, value string, fieldsPresent bool) {
		original := &ConnectionPresentation{DisplayName: displayName}
		if fieldsPresent {
			original.Fields = map[string]string{key: value}
		}

		originalJSON, err := json.Marshal(original)
		if err != nil {
			t.Fatal(err)
		}

		copiedJSON, err := json.Marshal(original.Copy())
		if err != nil {
			t.Fatal(err)
		}

		if string(copiedJSON) != string(originalJSON) {
			t.Fatalf("copy changed JSON from %s to %s", originalJSON, copiedJSON)
		}
	})
}
