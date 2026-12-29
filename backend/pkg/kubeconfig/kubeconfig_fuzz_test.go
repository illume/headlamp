/*
Copyright 2025 The Kubernetes Authors.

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

package kubeconfig_test

import (
	"encoding/base64"
	"net/url"
	"strings"
	"testing"

	"github.com/kubernetes-sigs/headlamp/backend/pkg/kubeconfig"
	"github.com/kubernetes-sigs/headlamp/backend/pkg/networkpolicy"
)

// FuzzUnmarshalKubeconfig tests UnmarshalKubeconfig with various inputs.
func FuzzUnmarshalKubeconfig(f *testing.F) {
	// Seed corpus with representative inputs.
	f.Add([]byte("apiVersion: v1\nkind: Config\n")) // minimal valid
	f.Add([]byte(""))                               // empty
	f.Add([]byte("contexts: [}"))                   // malformed YAML
	f.Add([]byte("not yaml at all: : :"))           // invalid YAML

	f.Fuzz(func(t *testing.T, data []byte) {
		_, _ = kubeconfig.UnmarshalKubeconfig(data)
	})
}

// FuzzValidateSharedDynamicKubeconfig checks that a document accepted by the
// shared upload validator is also accepted by the context-level shared check.
func FuzzValidateSharedDynamicKubeconfig(f *testing.F) {
	f.Add([]byte("apiVersion: v1\nkind: Config\nclusters:\n- name: c\n  cluster:\n    server: https://a.example\n" +
		"contexts:\n- name: x\n  context:\n    cluster: c\n    user: u\nusers:\n- name: u\n  user:\n    token: t\n"))
	f.Add([]byte("apiVersion: v1\nkind: Config\nusers:\n- name: u\n  user:\n    exec:\n      command: sh\n"))
	f.Add([]byte("apiVersion: v1\nkind: Config\nclusters:\n- name: c\n  cluster:\n    certificate-authority: /etc/ca\n"))

	f.Fuzz(func(t *testing.T, data []byte) {
		encoded := base64.StdEncoding.EncodeToString(data)
		if kubeconfig.ValidateSharedDynamicKubeconfig(encoded) != nil {
			return
		}

		contexts, _, err := kubeconfig.LoadContextsFromBase64String(encoded, kubeconfig.DynamicCluster)
		if err != nil {
			return
		}

		for i := range contexts {
			if err := contexts[i].ConfigureSharedDynamic(networkpolicy.Allowances{}); err != nil {
				t.Fatalf("upload validator accepted a context the shared check rejects: %v", err)
			}
		}
	})
}

// FuzzParseAPIProxyConfig checks that accepted proxy settings preserve the
// HTTP(S) host boundary and valid certificate constraints.
func FuzzParseAPIProxyConfig(f *testing.F) {
	f.Add("https://proxy.example.test/kubernetes", "", "false")
	f.Add("http://127.0.0.1:8443", "", "true")
	f.Add("file:///etc/kubernetes", "", "false")
	f.Add("https://proxy.example.test", "not-base64", "false")
	f.Add("", "ignored", "true")
	f.Add("https://user@/path", "", "false")

	f.Fuzz(func(t *testing.T, proxyURL, caData, skipTLS string) {
		if len(proxyURL)+len(caData)+len(skipTLS) > 4096 {
			t.Skip()
		}

		settings, err := kubeconfig.ParseAPIProxyConfig(map[string]string{
			"api-proxy":                 proxyURL,
			"api-proxy-ca-data":         caData,
			"api-proxy-skip-tls-verify": skipTLS,
		})
		if err != nil || settings == nil {
			return
		}

		parsed, err := url.Parse(settings.URL)
		if err != nil || parsed.Host == "" ||
			(parsed.Scheme != "http" && parsed.Scheme != "https") {
			t.Fatalf("accepted unsafe API proxy URL %q", settings.URL)
		}
		if strings.TrimSpace(proxyURL) == "" {
			t.Fatalf("accepted settings for blank API proxy %q", proxyURL)
		}
	})
}
