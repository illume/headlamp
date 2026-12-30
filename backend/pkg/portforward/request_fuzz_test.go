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

package portforward

import (
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"testing"

	authenticationv1 "k8s.io/api/authentication/v1"
	"k8s.io/apimachinery/pkg/util/validation"
	"k8s.io/client-go/tools/clientcmd/api"
)

// FuzzPortForwardRequestValidate checks every accepted request against the
// Kubernetes name and canonical port constraints enforced before forwarding.
func FuzzPortForwardRequestValidate(f *testing.F) {
	f.Add("default", "pod-1", "service-1", "default", "8080", "12345", "client.1")
	f.Add("", "", "", "", "", "", "")
	f.Add("../outside", "pod", "service/name", "ns", "0", "01", "bad/id")
	f.Add("UPPER", "bad_name", "svc", "other", "65536", "-1", strings.Repeat("a", 129))

	f.Fuzz(func(t *testing.T, namespace, pod, service, serviceNamespace, targetPort, port, id string) {
		if len(namespace)+len(pod)+len(service)+len(serviceNamespace)+
			len(targetPort)+len(port)+len(id) > 4096 {
			t.Skip()
		}

		request := portForwardRequest{
			ID:               id,
			Namespace:        namespace,
			Pod:              pod,
			Service:          service,
			ServiceNamespace: serviceNamespace,
			TargetPort:       targetPort,
			Port:             port,
		}
		if err := request.Validate(); err != nil {
			return
		}

		assertDNSLabel(t, "namespace", request.Namespace)
		assertDNSSubdomain(t, "pod", request.Pod)
		assertCanonicalPort(t, "targetPort", request.TargetPort)
		if request.Port != "" {
			assertCanonicalPort(t, "port", request.Port)
		}
		if request.Service != "" {
			assertDNSLabel(t, "service", request.Service)
		}
		if request.ServiceNamespace != "" {
			assertDNSLabel(t, "serviceNamespace", request.ServiceNamespace)
		}
		if request.ID != "" && validatePortForwardID(request.ID) != nil {
			t.Fatalf("accepted invalid request ID %q", request.ID)
		}
	})
}

// FuzzStopOrDeletePortForwardRequestValidate checks that stop/delete requests
// accept exactly the same bounded identifier alphabet as start requests.
func FuzzStopOrDeletePortForwardRequestValidate(f *testing.F) {
	f.Add("client.1")
	f.Add("")
	f.Add("a/b")
	f.Add(strings.Repeat("x", maxPortForwardIDLength))
	f.Add(strings.Repeat("x", maxPortForwardIDLength+1))

	f.Fuzz(func(t *testing.T, id string) {
		if len(id) > 2048 {
			t.Skip()
		}

		request := stopOrDeletePortForwardRequest{ID: id}
		err := request.Validate()
		wantErr := validatePortForwardID(id) != nil
		if id == "" {
			wantErr = true
		}
		if (err != nil) != wantErr {
			t.Fatalf("Validate() error = %v, want error %v for %q", err, wantErr, id)
		}
	})
}

func FuzzPortForwardOwnerKeyIncludesGroups(f *testing.F) {
	f.Add("x")

	f.Fuzz(func(t *testing.T, group string) {
		if group == "" || len(group) > 4096 {
			t.Skip()
		}

		cluster := &api.Cluster{Server: "https://a"}
		base := authenticationv1.UserInfo{Username: "user", UID: "uid"}
		grouped := base
		grouped.Groups = []string{group}

		if portForwardOwnerKey("context", cluster, base) ==
			portForwardOwnerKey("context", cluster, grouped) {
			t.Fatalf("group %q did not change port-forward owner key", group)
		}
	})
}

func assertDNSLabel(t *testing.T, field, value string) {
	t.Helper()
	if errs := validation.IsDNS1123Label(value); len(errs) != 0 {
		t.Fatalf("accepted invalid %s %q: %v", field, value, errs)
	}
}

func assertDNSSubdomain(t *testing.T, field, value string) {
	t.Helper()
	if errs := validation.IsDNS1123Subdomain(value); len(errs) != 0 {
		t.Fatalf("accepted invalid %s %q: %v", field, value, errs)
	}
}

func assertCanonicalPort(t *testing.T, field, value string) {
	t.Helper()
	port, err := strconv.Atoi(value)
	if err != nil || port < 1 || port > 65535 || strconv.Itoa(port) != value {
		t.Fatalf("accepted invalid %s %q", field, value)
	}
}

func FuzzBuildPortForwardURLRejectsInvalidPorts(f *testing.F) {
	f.Add("0")
	f.Add("65536")
	f.Add("443")
	f.Add("")

	f.Fuzz(func(t *testing.T, rawPort string) {
		host := "https://example.com"
		if rawPort != "" {
			host = fmt.Sprintf("%s:%s", host, rawPort)
		}

		parsed, err := url.Parse(host)
		if err != nil {
			return
		}

		port := parsed.Port()
		if port == "" {
			return
		}

		number, parseErr := strconv.ParseUint(port, 10, 16)
		invalidPort := parseErr != nil || number == 0
		_, buildErr := buildPortForwardURL(host, "default", "pod", "80")
		if invalidPort && buildErr == nil {
			t.Fatalf("buildPortForwardURL accepted invalid host port %q", port)
		}
	})
}
