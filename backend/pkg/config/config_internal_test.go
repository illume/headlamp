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

package config

import (
	"flag"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"unicode"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestConfigParseAndDirHelpers(t *testing.T) {
	t.Run("parseFlags returns error on unknown flag", func(t *testing.T) {
		fs := flag.NewFlagSet("test", flag.ContinueOnError)
		require.Error(t, parseFlags(fs, []string{"--nonexistent-flag"}))
	})

	t.Run("defaultPluginDir, defaultUserPluginDir, and GetDefaultKubeConfigPath", func(t *testing.T) {
		home := t.TempDir()
		t.Setenv("HOME", home)
		t.Setenv("USERPROFILE", home)
		t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))
		t.Setenv("APPDATA", filepath.Join(home, "AppData", "Roaming"))

		assert.NotEmpty(t, defaultPluginDir())
		assert.NotEmpty(t, defaultUserPluginDir())

		kcPath, err := GetDefaultKubeConfigPath()
		require.NoError(t, err)
		assert.Contains(t, kcPath, ".kube")
	})

	t.Run("MakeKubeConfigsDir errors when parent is a file", func(t *testing.T) {
		tmpFile := filepath.Join(t.TempDir(), "not-a-dir")
		require.NoError(t, os.WriteFile(tmpFile, []byte("x"), 0o600))

		_, err := MakeKubeConfigsDir(filepath.Join(tmpFile, "kubeconfigs"))
		require.Error(t, err)
	})

	t.Run("setKubeConfigPath sets default when empty and not in-cluster", func(t *testing.T) {
		t.Setenv("HOME", t.TempDir())

		cfg := &Config{InCluster: false, KubeConfigPath: ""}
		require.NoError(t, setKubeConfigPath(cfg))
		assert.NotEmpty(t, cfg.KubeConfigPath)
	})
}

func TestValidateBaseURL(t *testing.T) {
	tests := []struct {
		name      string
		baseURL   string
		wantError bool
	}{
		{name: "empty"},
		{name: "path", baseURL: "/headlamp"},
		{name: "relative", baseURL: "headlamp", wantError: true},
		{name: "protocol relative URL", baseURL: "//evil.example", wantError: true},
		{name: "absolute URL", baseURL: "https://evil.example", wantError: true},
		{name: "query", baseURL: "/headlamp?next=/", wantError: true},
		{name: "empty query", baseURL: "/headlamp?", wantError: true},
		{name: "fragment", baseURL: "/headlamp#section", wantError: true},
		{name: "JavaScript quote", baseURL: "/headlamp';alert(1)//", wantError: true},
		{name: "CSS terminator", baseURL: "/headlamp)url(javascript:alert(1)", wantError: true},
		{name: "encoded path", baseURL: "/headlamp%2Fadmin", wantError: true},
		{name: "parent segment", baseURL: "/headlamp/../admin", wantError: true},
		{name: "current segment", baseURL: "/headlamp/./admin", wantError: true},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			err := validateBaseURL(tc.baseURL)
			assert.Equal(t, tc.wantError, err != nil)
		})
	}
}

func FuzzValidateBaseURL(f *testing.F) {
	for _, value := range []string{
		"",
		"/headlamp",
		"//evil.example",
		"/headlamp?next=/",
		"/headlamp#section",
		"/headlamp';alert(1)//",
		"/headlamp)url(javascript:alert(1)",
		"/headlamp%2Fadmin",
		"/headlamp/../admin",
		"/headlamp/./admin",
		"\u2028evil",
	} {
		f.Add(value)
	}

	f.Fuzz(func(t *testing.T, value string) {
		if validateBaseURL(value) != nil {
			return
		}

		parsed, err := url.Parse(value)
		if err != nil {
			t.Fatalf("accepted base URL %q does not parse: %v", value, err)
		}

		if value != "" &&
			(!strings.HasPrefix(value, "/") || strings.HasPrefix(value, "//") ||
				parsed.Scheme != "" || parsed.Host != "" || parsed.User != nil ||
				parsed.RawQuery != "" || parsed.ForceQuery || parsed.Fragment != "" ||
				parsed.Path != value) {
			t.Fatalf("accepted base URL %q is not an absolute path", value)
		}

		for _, character := range value {
			if unicode.IsControl(character) || character == '\u2028' || character == '\u2029' ||
				strings.ContainsRune(`"'<>\\() `, character) {
				t.Fatalf("accepted base URL %q contains unsafe character %q", value, character)
			}
		}

		for _, segment := range strings.Split(value, "/") {
			if segment == "." || segment == ".." {
				t.Fatalf("accepted base URL %q with dot segment %q", value, segment)
			}
		}
	})
}

func FuzzValidateAPIProxyURL(f *testing.F) {
	f.Add("http://@h")
	f.Add("http://h?q")
	f.Add("http://h#")
	f.Add("http://h:")
	f.Add("http://h:0")
	f.Add("http://h:65536")
	f.Add("https://proxy.example.com/kubernetes")

	f.Fuzz(func(t *testing.T, value string) {
		config := Config{
			OidcAPIProxy:     value,
			OidcClientID:     "client",
			OidcIdpIssuerURL: "https://issuer.example.com",
		}
		if config.validateAPIProxy() != nil {
			return
		}

		parsed, err := url.Parse(value)
		if err != nil {
			t.Fatalf("accepted proxy URL %q does not parse: %v", value, err)
		}

		if parsed.User != nil || parsed.RawQuery != "" || parsed.ForceQuery ||
			strings.Contains(value, "#") || parsed.Opaque != "" || strings.HasSuffix(parsed.Host, ":") {
			t.Fatalf("accepted proxy URL %q contains an unsafe authority component", value)
		}

		if port := parsed.Port(); port != "" {
			number, err := strconv.ParseUint(port, 10, 16)
			if err != nil || number == 0 {
				t.Fatalf("accepted proxy URL %q with invalid port %q", value, port)
			}
		}
	})
}
