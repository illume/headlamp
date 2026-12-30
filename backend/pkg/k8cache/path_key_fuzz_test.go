package k8cache_test

import (
	"net/url"
	"strings"
	"testing"

	"github.com/kubernetes-sigs/headlamp/backend/pkg/k8cache"
)

func FuzzRequestKeyKeepsEscapedPathDistinct(f *testing.F) {
	f.Add("a", "b")

	f.Fuzz(func(t *testing.T, left, right string) {
		if len(left)+len(right) > 1024 ||
			strings.ContainsAny(left+right, "/%") {
			return
		}

		escaped := &url.URL{
			Path: "/api/v1/namespaces/" + left + "/" + right + "/pods",
			RawPath: "/api/v1/namespaces/" + url.PathEscape(left) + "%2F" +
				url.PathEscape(right) + "/pods",
		}
		decoded := &url.URL{Path: escaped.Path}
		escapedKey, err := k8cache.GenerateKey(escaped, "connection")
		if err != nil {
			t.Fatal(err)
		}
		decodedKey, err := k8cache.GenerateKey(decoded, "connection")
		if err != nil {
			t.Fatal(err)
		}

		if escapedKey == decodedKey {
			t.Fatalf("escaped Kubernetes path %q collides with decoded path %q", escaped.RawPath, decoded.Path)
		}
	})
}
