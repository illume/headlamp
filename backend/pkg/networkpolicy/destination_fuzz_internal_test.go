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

package networkpolicy

import (
	"net/netip"
	"strings"
	"testing"
)

// FuzzDestinationPolicy checks that no operator allowance can reach a
// metadata endpoint and that the default API ports stay allowed.
func FuzzDestinationPolicy(f *testing.F) {
	f.Add("10.0.0.0/8", "8443", "10.1.2.3")
	f.Add("0.0.0.0/0,::/0", "1-65535", "169.254.169.254")
	f.Add("::/96", "", "::a9fe:a9fe")
	f.Add("fd00::/8", "30000-32767", "fd00:ec2::254")
	f.Add("", "", "::ffff:100.100.100.200")

	f.Fuzz(func(t *testing.T, networks, ports, address string) {
		allowances, err := ParseAllowances(networks, ports)
		if err != nil {
			return
		}

		policy := Policy{Allowed: allowances.Networks, Ports: allowances.Ports}
		for _, port := range DefaultAllowedPorts {
			if !policy.AllowsPort(port.First) {
				t.Fatalf("default port %d rejected", port.First)
			}
		}

		parsed, err := netip.ParseAddr(address)
		if err != nil {
			return
		}

		if (alwaysDenied(parsed.WithZone("")) || alwaysDenied(parsed.WithZone("").Unmap())) &&
			policy.Allows(parsed) {
			t.Fatalf("allowances %q reached always-denied address %s", networks, parsed)
		}
	})
}

// FuzzParseAllowances checks that accepted operator policy strings remain
// canonical, bounded, and preserve their denial invariants.
func FuzzParseAllowances(f *testing.F) {
	f.Add("10.0.0.0/8,10.1.2.3", "443,8443,30000-32767")
	f.Add("0.0.0.0/0,::/0", "1-65535")
	f.Add("fd00::/8", "")
	f.Add("10.0.0.0/7", "0,65536")
	f.Add("invalid", "80-79")
	f.Add("", ",,")

	f.Fuzz(func(t *testing.T, networks, ports string) {
		if len(networks)+len(ports) > 4096 {
			t.Skip()
		}

		allowances, err := ParseAllowances(networks, ports)
		if err != nil {
			return
		}

		for _, prefix := range allowances.Networks {
			if prefix != prefix.Masked() {
				t.Fatalf("network %s was not masked", prefix)
			}
			if prefix.Bits() < 8 {
				t.Fatalf("network %s is broader than /8", prefix)
			}
		}
		for _, port := range allowances.Ports {
			if port.First == 0 || port.Last == 0 || port.First > port.Last {
				t.Fatalf("invalid accepted port range: %+v", port)
			}
		}

		policy := Policy{Allowed: allowances.Networks, Ports: allowances.Ports}
		for _, port := range append(DefaultAllowedPorts, allowances.Ports...) {
			if !policy.AllowsPort(port.First) || !policy.AllowsPort(port.Last) {
				t.Fatalf("accepted port range %+v is not allowed", port)
			}
		}
	})
}

func FuzzParseAllowedPortsUsesUnsignedDecimal(f *testing.F) {
	f.Add("+1")
	f.Add("1")
	f.Add("1-2")

	f.Fuzz(func(t *testing.T, value string) {
		ports, err := ParseAllowedPorts(value)
		if err != nil {
			return
		}

		for _, part := range strings.Split(value, ",") {
			part = strings.TrimSpace(part)
			if part == "" {
				continue
			}

			first, last, ranged := strings.Cut(part, "-")
			if !ranged {
				last = first
			}

			for _, endpoint := range []string{strings.TrimSpace(first), strings.TrimSpace(last)} {
				for _, character := range endpoint {
					if character < '0' || character > '9' {
						t.Fatalf("accepted non-decimal port %q in %q as %+v", endpoint, value, ports)
					}
				}
			}
		}
	})
}
