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
	"helm.sh/helm/v3/pkg/action"
	"strings"
	"testing"
)

func FuzzChartDownloadCredentialsKeepEquivalentHTTPSOrigin(f *testing.F) {
	f.Add("repo")

	f.Fuzz(func(t *testing.T, host string) {
		if host == "" || len(host) > 63 {
			t.Skip()
		}

		for _, r := range host {
			if r < 'a' || r > 'z' {
				t.Skip()
			}
		}

		options := action.ChartPathOptions{
			RepoURL: "https://" + host + "/charts",
		}
		chartURL := "https://" + strings.ToUpper(host) + ":0443/chart.tgz"

		allowed, err := chartDownloadCredentialsAreAllowed(options, chartURL)
		if err != nil {
			t.Fatal(err)
		}

		if !allowed {
			t.Fatalf("origin %q was not treated as equivalent to %q", chartURL, options.RepoURL)
		}
	})
}
