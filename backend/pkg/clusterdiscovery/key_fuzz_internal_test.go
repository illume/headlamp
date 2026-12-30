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
	"testing"

	"k8s.io/client-go/rest"
)

func FuzzMakeOwnerKeyPreservesComponentBoundaries(f *testing.F) {
	f.Add("a", "b/c", "a/b", "c")
	f.Add("root", "owner", "root", "owner")

	f.Fuzz(func(t *testing.T, root1, owner1, root2, owner2 string) {
		if len(root1)+len(owner1)+len(root2)+len(owner2) > 4096 {
			t.Skip()
		}

		key1 := makeOwnerKey(root1, owner1)
		key2 := makeOwnerKey(root2, owner2)
		if (root1 != root2 || owner1 != owner2) && key1 == key2 {
			t.Fatalf(
				"component boundary collision: (%q, %q) and (%q, %q) both map to %q",
				root1, owner1, root2, owner2, key1,
			)
		}
	})
}

func FuzzRootFingerprintPreservesFieldBoundaries(f *testing.F) {
	f.Add("a\x00b", "c", "a", "b\x00c")
	f.Add("user-a", "token-a", "user-b", "token-b")

	f.Fuzz(func(t *testing.T, username1, password1, username2, password2 string) {
		if len(username1)+len(password1)+len(username2)+len(password2) > 4096 {
			t.Skip()
		}

		first := rootFingerprint(rootConfig{
			restConfig: &rest.Config{
				Host:     "https://hub.example.test",
				Username: username1,
				Password: password1,
			},
		})
		second := rootFingerprint(rootConfig{
			restConfig: &rest.Config{
				Host:     "https://hub.example.test",
				Username: username2,
				Password: password2,
			},
		})

		if (username1 != username2 || password1 != password2) && first == second {
			t.Fatalf(
				"fingerprint field collision: (%q, %q) and (%q, %q) both map to %q",
				username1, password1, username2, password2, first,
			)
		}
	})
}
