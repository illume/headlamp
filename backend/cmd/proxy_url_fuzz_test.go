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

package main

import (
	"net/url"
	"strings"
	"testing"
)

// FuzzCompileProxyURLPatterns checks that bounded attacker-controlled
// allowlist input is either compiled or rejected without panicking.
func FuzzCompileProxyURLPatterns(f *testing.F) {
	f.Add("[")
	f.Add("https://example.com/api/*")
	f.Add("https://{a,b}.example.com/{api,admin}/**")
	f.Add("https://example.com/api?tenant={trusted,preview}")
	f.Add("https://[::1]/**/*")
	f.Add("//example.com/path")
	f.Add("")

	f.Fuzz(func(t *testing.T, pattern string) {
		if len(pattern) > 2048 {
			t.Skip()
		}

		matchers, err := compileProxyURLPatterns([]string{pattern})
		if err != nil {
			return
		}

		_, _ = proxyURLMatchersAllow(matchers, "https://example.com/api/resource?tenant=trusted")
	})
}

// FuzzProxyURLPolicyBoundary checks that URL parsing cannot make an accepted
// target escape an allowlist's expected authority and path boundaries.
func FuzzProxyURLPolicyBoundary(f *testing.F) {
	f.Add("https", "example.com", "/api/v1", "tenant=trusted")
	f.Add("https", "example.com.evil.invalid", "/api/v1", "tenant=trusted")
	f.Add("https", "example.com", "/api/private", "tenant=other")
	f.Add("http", "example.com", "/api/v1", "tenant=trusted")
	f.Add("https", "user@example.com", "/api/v1", "tenant=trusted")

	matchers, err := compileProxyURLPatterns([]string{
		"https://example.com/api/v1?tenant=trusted",
	})
	if err != nil {
		f.Fatalf("compile proxy URL policy: %v", err)
	}

	f.Fuzz(func(t *testing.T, scheme, host, path, query string) {
		const maxPartLength = 512
		if len(scheme)+len(host)+len(path)+len(query) > maxPartLength {
			t.Skip()
		}

		target := scheme + "://" + host + path
		if query != "" {
			target += "?" + query
		}

		allowed, err := proxyURLMatchersAllow(matchers, target)
		if err != nil || !allowed {
			return
		}

		parsed, err := url.Parse(target)
		if err != nil {
			t.Fatalf("accepted invalid URL %q: %v", target, err)
		}
		if parsed.Scheme != "https" || parsed.Hostname() != "example.com" ||
			!strings.HasPrefix(parsed.Path, "/api/v1") || parsed.RawQuery != "tenant=trusted" {
			t.Fatalf("accepted URL crossed policy boundary: %q", target)
		}
	})
}
