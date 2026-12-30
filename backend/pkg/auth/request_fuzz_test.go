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

package auth_test

import (
	"net/http"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/kubernetes-sigs/headlamp/backend/pkg/auth"
)

// FuzzClusterURLRoundTrip checks that URL-safe cluster identifiers preserve
// arbitrary non-empty UTF-8 values.
func FuzzClusterURLRoundTrip(f *testing.F) {
	f.Add("cluster")
	f.Add("team+prod")
	f.Add("50%off")
	f.Add("日本語/集群")
	f.Add("line\nbreak")
	f.Add("\x00binary-like")

	f.Fuzz(func(t *testing.T, cluster string) {
		if len(cluster) > 1024 || !utf8.ValidString(cluster) {
			t.Skip()
		}

		encoded := auth.EncodeClusterForURL(cluster)
		decoded, err := auth.DecodeClusterFromURL(encoded)

		if cluster == "" {
			if err == nil {
				t.Fatalf("empty cluster decoded from %q", encoded)
			}

			return
		}

		if err != nil {
			t.Fatalf("DecodeClusterFromURL(%q): %v", encoded, err)
		}
		if decoded != cluster {
			t.Fatalf("cluster round trip changed %q to %q", cluster, decoded)
		}
		if strings.ContainsAny(encoded, "/+ =") {
			t.Fatalf("cluster encoding %q is not URL path-safe", encoded)
		}
	})
}

// FuzzForwardedProto verifies that untrusted proxy headers can only select the
// two supported cookie-security protocols.
func FuzzForwardedProto(f *testing.F) {
	f.Add("")
	f.Add("https")
	f.Add(" HTTPS , http")
	f.Add("javascript,https")
	f.Add("https,http")
	f.Add("unknown")

	f.Fuzz(func(t *testing.T, value string) {
		if len(value) > 512 {
			t.Skip()
		}

		request, err := http.NewRequest(http.MethodGet, "http://example.test", nil)
		if err != nil {
			t.Fatal(err)
		}
		request.Header.Set("X-Forwarded-Proto", value)

		proto := auth.GetForwardedProto(request)
		switch proto {
		case "", "http", "https":
		default:
			t.Fatalf("GetForwardedProto(%q) returned unsafe protocol %q", value, proto)
		}

		first, _, _ := strings.Cut(value, ",")
		expected := strings.ToLower(strings.TrimSpace(first))
		if expected != "http" && expected != "https" {
			expected = ""
		}
		if proto != expected {
			t.Fatalf("GetForwardedProto(%q) = %q, want %q", value, proto, expected)
		}
	})
}

// FuzzBearerTokenValue checks the Authorization-header normalization boundary.
func FuzzBearerTokenValue(f *testing.F) {
	f.Add("******")
	f.Add("bearer\ttoken")
	f.Add("  Basic token  ")
	f.Add("Bearer")
	f.Add("******")
	f.Add("")

	f.Fuzz(func(t *testing.T, header string) {
		if len(header) > 1024 {
			t.Skip()
		}

		token := auth.BearerTokenValue(header)
		if strings.TrimSpace(token) != token {
			t.Fatalf("BearerTokenValue(%q) retained surrounding whitespace as %q", header, token)
		}

		trimmedLeft := strings.TrimLeft(header, " \t")
		want := strings.TrimSpace(header)
		const scheme = "Bearer"
		if len(trimmedLeft) > len(scheme) &&
			strings.EqualFold(trimmedLeft[:len(scheme)], scheme) {
			credentials := trimmedLeft[len(scheme):]
			if credentials[0] == ' ' || credentials[0] == '\t' {
				want = strings.TrimSpace(credentials)
			}
		}
		if token != want {
			t.Fatalf("BearerTokenValue(%q) = %q, want %q", header, token, want)
		}
	})
}

func FuzzParseClusterAndTokenRejectsRepeatedAuthorization(f *testing.F) {
	f.Add("******", "******")
	f.Add("token", "")

	f.Fuzz(func(t *testing.T, first, second string) {
		if len(first) > 1024 || len(second) > 1024 {
			t.Skip()
		}

		request, err := http.NewRequest(
			http.MethodGet, "http://example.test/clusters/test/api/v1/pods", nil)
		if err != nil {
			t.Fatal(err)
		}
		request.Header.Add("Authorization", first)
		request.Header.Add("Authorization", second)

		cluster, token := auth.ParseClusterAndToken(request)
		if cluster != "test" {
			t.Fatalf("cluster = %q, want test", cluster)
		}
		if token != "" {
			t.Fatalf("repeated Authorization headers authenticated as %q", token)
		}
	})
}
