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

package serviceproxy

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

func TestSameOriginAcceptsExplicitDefaultPort(t *testing.T) {
	t.Parallel()

	for _, test := range []struct {
		expected string
		actual   string
	}{
		{"http://a", "http://a:80"},
		{"http://a", "http://a:080"},
		{"https://a", "https://a:0443"},
	} {
		expected := mustParseOrigin(t, test.expected)
		actual := mustParseOrigin(t, test.actual)
		if !sameOrigin(expected, actual) {
			t.Fatalf("URLs %q and %q are not recognized as the same origin", expected, actual)
		}
	}
}

func FuzzSameOriginAcceptsExplicitDefaultPort(f *testing.F) {
	f.Fuzz(func(t *testing.T, host string, secure bool) {
		if len(host) == 0 || len(host) > 63 {
			t.Skip()
		}

		for _, r := range host {
			if r < 'a' || r > 'z' {
				t.Skip()
			}
		}

		scheme := "http"
		port := 80
		if secure {
			scheme = "https"
			port = 443
		}

		expected := mustParseOrigin(t, fmt.Sprintf("%s://%s", scheme, host))
		actual := mustParseOrigin(t, fmt.Sprintf("%s://%s:%d", scheme, host, port))

		if !sameOrigin(expected, actual) {
			t.Fatalf("%q and %q should have the same origin", expected.String(), actual.String())
		}
	})
}

func mustParseOrigin(t *testing.T, rawURL string) *url.URL {
	t.Helper()

	parsed, err := url.Parse(rawURL)
	if err != nil {
		t.Fatalf("url.Parse(%q): %v", rawURL, err)
	}

	return parsed
}

func FuzzGetAuthTokenRejectsAmbiguousHeaders(f *testing.F) {
	f.Add("")
	f.Add("token")
	f.Add("token-1,token-2")

	f.Fuzz(func(t *testing.T, value string) {
		req := httptest.NewRequest("GET", "https://headlamp.example/", nil)
		req.Header["Authorization"] = []string{"Bearer " + value, "Bearer " + value}
		req.AddCookie(&http.Cookie{Name: "headlamp-auth-cluster.0", Value: "cookie-token"})

		token, err := getAuthToken(req, "cluster")
		if err == nil {
			t.Fatalf("ambiguous Authorization headers returned token %q", token)
		}
	})
}
