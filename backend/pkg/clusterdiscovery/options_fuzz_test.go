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

package clusterdiscovery

import (
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"testing"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/labels"
	"k8s.io/apimachinery/pkg/util/validation"
	"k8s.io/client-go/tools/clientcmd/api"
)

// FuzzNormalizeLabelSelector checks that accepted user selectors can be
// serialized and parsed without changing their selection semantics.
func FuzzNormalizeLabelSelector(f *testing.F) {
	f.Add("app=web")
	f.Add("tier in (frontend,backend),!legacy")
	f.Add("")
	f.Add("app in (")
	f.Add("x>9223372036854775808")
	f.Add("app==web,,tier=api")

	f.Fuzz(func(t *testing.T, raw string) {
		if len(raw) > 2048 {
			t.Skip()
		}

		selector, err := normalizeLabelSelector(raw)
		if err != nil {
			return
		}
		if strings.TrimSpace(raw) == "" {
			if selector != nil {
				t.Fatalf("blank selector normalized to %v", selector)
			}

			return
		}
		if selector == nil {
			t.Fatalf("non-blank selector %q normalized to nil", raw)
		}

		reparsed, err := labels.Parse(selector.String())
		if err != nil {
			t.Fatalf("normalized selector %q cannot be reparsed: %v", selector.String(), err)
		}
		if reparsed.String() != selector.String() {
			t.Fatalf("selector serialization is unstable: %q then %q", selector.String(), reparsed.String())
		}
	})
}

// FuzzNormalizeNamespaces checks sorting, deduplication, wildcard semantics,
// and Kubernetes DNS-label validity for accepted namespace lists.
func FuzzNormalizeNamespaces(f *testing.F) {
	f.Add("default,kube-system")
	f.Add("b,a,a")
	f.Add("*")
	f.Add("*,default")
	f.Add("")
	f.Add("default,,kube-system")
	f.Add("UPPER")

	f.Fuzz(func(t *testing.T, raw string) {
		if len(raw) > 2048 {
			t.Skip()
		}

		namespaces, err := normalizeNamespaces(raw)
		if err != nil {
			return
		}
		if len(namespaces) == 1 && namespaces[0] == metav1.NamespaceAll {
			return
		}
		if !slices.IsSorted(namespaces) {
			t.Fatalf("namespaces are not sorted: %q", namespaces)
		}
		for i, namespace := range namespaces {
			if i > 0 && namespace == namespaces[i-1] {
				t.Fatalf("duplicate namespace %q in %q", namespace, namespaces)
			}
			if errs := validation.IsDNS1123Label(namespace); len(errs) != 0 {
				t.Fatalf("accepted invalid namespace %q: %v", namespace, errs)
			}
		}
	})
}

func FuzzConnectionClusterRejectsInvalidPorts(f *testing.F) {
	f.Add("0")
	f.Add("65536")
	f.Add("443")
	f.Add("")

	f.Fuzz(func(t *testing.T, rawPort string) {
		rawURL := "https://example.com"
		if rawPort != "" {
			rawURL = fmt.Sprintf("%s:%s", rawURL, rawPort)
		}

		parsed, err := url.Parse(rawURL)
		if err != nil {
			return
		}

		port := parsed.Port()
		if port == "" {
			return
		}

		number, parseErr := strconv.ParseUint(port, 10, 16)
		invalidPort := parseErr != nil || number == 0
		_, clusterErr := ConnectionCluster(&api.Cluster{Server: rawURL})
		if invalidPort && clusterErr == nil {
			t.Fatalf("ConnectionCluster accepted invalid server port %q", port)
		}
	})
}
