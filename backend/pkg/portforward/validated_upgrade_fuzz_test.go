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

package portforward //nolint:testpackage // Fuzz target exercises the unexported round tripper.

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/url"
	"testing"
)

func FuzzValidatedWebSocketRoundTripPreservesRequest(f *testing.F) {
	f.Add(false, "")
	f.Add(true, "/portforward")

	f.Fuzz(func(t *testing.T, secure bool, path string) {
		scheme := "http"
		if secure {
			scheme = "https"
		}

		request := &http.Request{
			Method: http.MethodGet,
			URL:    &url.URL{Scheme: scheme, Host: "example.test", Path: path},
			Header: http.Header{"Sec-Websocket-Protocol": []string{"v4.channel.k8s.io"}},
		}
		originalURL := request.URL.String()
		originalHeaders := request.Header.Clone()
		roundTripper := &validatedWebSocketRoundTripper{
			dial: func(context.Context, string, string) (net.Conn, error) {
				return nil, errors.New("dial stopped")
			},
		}

		response, _ := roundTripper.RoundTrip(request.WithContext(context.Background()))
		if response != nil && response.Body != nil {
			_ = response.Body.Close()
		}

		if request.URL.String() != originalURL {
			t.Fatalf("RoundTrip changed request URL from %q to %q", originalURL, request.URL)
		}

		if got := request.Header.Values("Sec-Websocket-Protocol"); len(got) !=
			len(originalHeaders.Values("Sec-Websocket-Protocol")) {
			t.Fatalf("RoundTrip changed request protocol headers from %q to %q",
				originalHeaders.Values("Sec-Websocket-Protocol"), got)
		}
	})
}
