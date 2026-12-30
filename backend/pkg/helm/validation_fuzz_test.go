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
	"strconv"
	"strings"
	"testing"
)

// FuzzAddUpdateRepoRequestValidate checks that accepted repository metadata
// stays within the HTTP(S), host-present, no-path-name boundary.
func FuzzAddUpdateRepoRequestValidate(f *testing.F) {
	f.Add("bitnami", "https://charts.example.test/bitnami")
	f.Add("../outside", "https://example.test")
	f.Add("repo", "file:///etc/passwd")
	f.Add("repo", "oci://registry.example.test/chart")
	f.Add("", "")
	f.Add("space name", "http://localhost:8080/charts")
	f.Add(`a\b`, "https://example.test")
	f.Add("repo", "https://example.test:65536/charts")
	f.Add("repo", "https://example.test:/charts")

	f.Fuzz(func(t *testing.T, name, repositoryURL string) {
		if len(name)+len(repositoryURL) > 2048 {
			t.Skip()
		}

		request := AddUpdateRepoRequest{Name: name, URL: repositoryURL}
		if err := request.Validate(); err != nil {
			return
		}

		if strings.TrimSpace(name) == "" ||
			strings.ContainsAny(name, `/\`) || strings.Contains(name, "..") {
			t.Fatalf("accepted unsafe repository name %q", name)
		}

		parsed, err := url.ParseRequestURI(repositoryURL)
		if err != nil {
			t.Fatalf("accepted unparsable repository URL %q: %v", repositoryURL, err)
		}
		if (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" {
			t.Fatalf("accepted repository URL outside HTTP(S) host boundary: %q", repositoryURL)
		}

		if strings.HasSuffix(parsed.Host, ":") {
			t.Fatalf("accepted repository URL with an empty explicit port: %q", repositoryURL)
		}

		if port := parsed.Port(); port != "" {
			number, err := strconv.Atoi(port)
			if err != nil || number < 1 || number > 65535 {
				t.Fatalf("accepted repository URL with invalid port %q: %q", port, repositoryURL)
			}
		}
	})
}
