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

package spa

import (
	"path/filepath"
	"strings"
	"testing"
)

// FuzzURLToRel checks that every accepted URL path remains within the SPA root.
func FuzzURLToRel(f *testing.F) {
	f.Add("/headlamp/assets/main.js")
	f.Add("/../etc/passwd")
	f.Add(`/headlamp\..\outside`)
	f.Add("/C:/Windows/system32")
	f.Add("//server/share")
	f.Add("/a/b/../../../outside")
	f.Add("/bad\x00path")
	f.Add("")
	f.Add("/")

	f.Fuzz(func(t *testing.T, urlPath string) {
		rel, ok := urlToRel(urlPath)
		if !ok {
			return
		}

		if filepath.IsAbs(rel) || filepath.VolumeName(rel) != "" || hasWindowsDrivePrefix(rel) {
			t.Fatalf("urlToRel(%q) accepted non-relative path %q", urlPath, rel)
		}

		cleaned := filepath.Clean(rel)
		if cleaned == ".." || strings.HasPrefix(cleaned, ".."+string(filepath.Separator)) {
			t.Fatalf("urlToRel(%q) escaped root with %q", urlPath, rel)
		}
		if strings.ContainsRune(rel, '\\') {
			t.Fatalf("urlToRel(%q) retained a backslash in %q", urlPath, rel)
		}
		if strings.ContainsRune(rel, '\x00') {
			t.Fatalf("urlToRel(%q) retained a NUL byte in %q", urlPath, rel)
		}
	})
}
