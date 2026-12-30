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

package helm

import (
	"net/url"
	"testing"
)

func FuzzRepositoryURLsEqualCanonicalOrigins(f *testing.F) {
	f.Add("")
	f.Add("charts")
	f.Add("a/b")
	f.Add("space here")

	f.Fuzz(func(t *testing.T, path string) {
		if len(path) > 2048 {
			t.Skip()
		}

		escapedPath := url.PathEscape(path)
		withDefaultPort := "http://a:80/" + escapedPath
		normalized := "HTTP://A/" + escapedPath

		if !repositoryURLsEqual(withDefaultPort, normalized) {
			t.Fatalf("equivalent repository URLs differ: %q and %q", withDefaultPort, normalized)
		}
	})
}
