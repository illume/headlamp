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

package auth //nolint:testpackage // Fuzz target exercises package-local encoding behavior.

import "testing"

func FuzzDecodeClusterFromURLCanonical(f *testing.F) {
	f.Add("Zg")
	f.Add("Zh")

	f.Fuzz(func(t *testing.T, segment string) {
		cluster, err := DecodeClusterFromURL(segment)
		if err != nil {
			return
		}

		if canonical := EncodeClusterForURL(cluster); segment != canonical {
			t.Fatalf("accepted non-canonical cluster segment %q for %q", segment, cluster)
		}
	})
}
