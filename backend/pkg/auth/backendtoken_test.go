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

package auth_test

import (
	"context"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/gorilla/websocket"
	"github.com/kubernetes-sigs/headlamp/backend/pkg/auth"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	backendTokenHeader         = "X-HEADLAMP_BACKEND-TOKEN"                         // #nosec G101
	backendTokenProtocolPrefix = "base64url.headlamp.backend.authorization.k8s.io." // #nosec G101
)

//nolint:funlen // Table-driven test covers local and in-cluster direct checks.
func TestCheckBackendToken(t *testing.T) {
	tests := []struct {
		name         string
		useInCluster bool
		envToken     string
		headerToken  string
		wantStatus   int
		wantError    bool
	}{
		{
			name:        "valid token",
			envToken:    "desktop-token",
			headerToken: "desktop-token",
			wantStatus:  http.StatusOK,
		},
		{
			name:        "wrong token",
			envToken:    "desktop-token",
			headerToken: "desktop-tokem",
			wantStatus:  http.StatusForbidden,
			wantError:   true,
		},
		{
			name:        "standalone bypass",
			headerToken: "desktop-token",
			wantStatus:  http.StatusOK,
		},
		{
			name:         "in-cluster valid token",
			useInCluster: true,
			envToken:     "desktop-token",
			headerToken:  "desktop-token",
			wantStatus:   http.StatusOK,
		},
		{
			name:         "in-cluster wrong token",
			useInCluster: true,
			envToken:     "desktop-token",
			headerToken:  "wrong-token",
			wantStatus:   http.StatusForbidden,
			wantError:    true,
		},
		{
			name:         "in-cluster missing token",
			useInCluster: true,
			envToken:     "desktop-token",
			wantStatus:   http.StatusForbidden,
			wantError:    true,
		},
		{
			name:         "in-cluster bypass without configured token",
			useInCluster: true,
			headerToken:  "unvalidated-token",
			wantStatus:   http.StatusOK,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv("HEADLAMP_BACKEND_TOKEN", tt.envToken)

			req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil)
			req.Header.Set(backendTokenHeader, tt.headerToken)

			recorder := httptest.NewRecorder()

			err := auth.CheckBackendToken(tt.useInCluster, recorder, req)

			assert.Equal(t, tt.wantError, err != nil)
			assert.Equal(t, tt.wantStatus, recorder.Code)
		})
	}
}

func TestCheckBackendTokenRejectsDuplicateHeaders(t *testing.T) {
	const validToken = "desktop-token"

	t.Setenv("HEADLAMP_BACKEND_TOKEN", validToken)

	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil)
	req.Header.Add(backendTokenHeader, validToken)
	req.Header.Add(backendTokenHeader, validToken)

	recorder := httptest.NewRecorder()

	err := auth.CheckBackendToken(false, recorder, req)

	assert.Error(t, err)
	assert.Equal(t, http.StatusForbidden, recorder.Code)
	assert.NotContains(t, recorder.Body.String(), validToken)
}

func TestGeneratedBackendTokenRotation(t *testing.T) {
	t.Setenv("HEADLAMP_BACKEND_TOKEN", "")
	t.Cleanup(auth.ResetGeneratedBackendTokenForTesting)

	oldToken, generated, err := auth.InitializeGeneratedBackendToken()
	require.NoError(t, err)
	require.True(t, generated)
	require.NotEmpty(t, oldToken)
	require.Equal(t, oldToken, auth.CurrentBackendToken())

	newToken, err := auth.RotateGeneratedBackendToken()
	require.NoError(t, err)
	require.NotEqual(t, oldToken, newToken)
	require.Equal(t, newToken, auth.CurrentBackendToken())

	for _, token := range []string{oldToken, newToken} {
		request := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/", nil)
		request.Header.Set(backendTokenHeader, token)
		require.NoError(t, auth.VerifyBackendToken(true, request))
	}

	request := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/", nil)
	request.Header.Set(backendTokenHeader, "guessable-token")
	require.Error(t, auth.VerifyBackendToken(true, request))
}

//nolint:funlen // Table-driven test function covering token middleware validation scenarios.
func TestNewBackendTokenMiddleware(t *testing.T) {
	const validToken = "desktop-token"

	tokenProtocol := backendTokenProtocolPrefix + base64.RawURLEncoding.EncodeToString([]byte(validToken))

	tests := []struct {
		name                string
		useInCluster        bool
		configuredToken     string
		tokenHeader         string
		extraTokenHeaders   []string
		protocolHeaders     []string
		authorization       string
		wantStatus          int
		wantProtocol        string
		wantTokenDownstream string
		wantProtocolAuth    bool
	}{
		{
			name:            "valid header",
			configuredToken: validToken,
			tokenHeader:     validToken,
			wantStatus:      http.StatusNoContent,
		},
		{
			name:             "valid protocol",
			configuredToken:  validToken,
			protocolHeaders:  []string{"v4.channel.k8s.io, " + tokenProtocol},
			wantStatus:       http.StatusNoContent,
			wantProtocol:     "v4.channel.k8s.io",
			wantProtocolAuth: true,
		},
		{
			name:             "valid protocol across header values",
			configuredToken:  validToken,
			protocolHeaders:  []string{"v4.channel.k8s.io", tokenProtocol},
			wantStatus:       http.StatusNoContent,
			wantProtocol:     "v4.channel.k8s.io",
			wantProtocolAuth: true,
		},
		{
			name:            "malformed protocol",
			configuredToken: validToken,
			protocolHeaders: []string{backendTokenProtocolPrefix + "%"},
			wantStatus:      http.StatusForbidden,
		},
		{
			name:            "duplicate protocol",
			configuredToken: validToken,
			protocolHeaders: []string{tokenProtocol + ", " + tokenProtocol},
			wantStatus:      http.StatusForbidden,
		},
		{
			name:              "duplicate header with protocol",
			configuredToken:   validToken,
			tokenHeader:       validToken,
			extraTokenHeaders: []string{validToken},
			protocolHeaders:   []string{tokenProtocol},
			wantStatus:        http.StatusForbidden,
		},
		{
			name:            "conflicting header and protocol",
			configuredToken: validToken,
			tokenHeader:     "different-token",
			protocolHeaders: []string{tokenProtocol},
			wantStatus:      http.StatusForbidden,
		},
		{
			name:             "matching header and protocol",
			configuredToken:  validToken,
			tokenHeader:      validToken,
			protocolHeaders:  []string{tokenProtocol},
			wantStatus:       http.StatusNoContent,
			wantProtocolAuth: true,
		},
		{
			name:            "missing token",
			configuredToken: validToken,
			wantStatus:      http.StatusForbidden,
		},
		{
			name:                "standalone bypass preserves transports",
			tokenHeader:         "unvalidated-token",
			protocolHeaders:     []string{backendTokenProtocolPrefix + "%"},
			wantStatus:          http.StatusNoContent,
			wantProtocol:        backendTokenProtocolPrefix + "%",
			wantTokenDownstream: "unvalidated-token",
		},
		{
			name:             "in-cluster with token configured strips transports",
			useInCluster:     true,
			configuredToken:  validToken,
			tokenHeader:      validToken,
			protocolHeaders:  []string{tokenProtocol},
			wantStatus:       http.StatusNoContent,
			wantProtocolAuth: true,
		},
		{
			name:            "in-cluster missing token rejects bearer authorization",
			useInCluster:    true,
			configuredToken: validToken,
			authorization:   "Bearer " + "x",
			wantStatus:      http.StatusForbidden,
		},
		{
			name:            "in-cluster wrong token is rejected",
			useInCluster:    true,
			configuredToken: validToken,
			tokenHeader:     "wrong-token",
			wantStatus:      http.StatusForbidden,
		},
		{
			name:                "in-cluster without configured token preserves transports",
			useInCluster:        true,
			tokenHeader:         "unvalidated-token",
			protocolHeaders:     []string{backendTokenProtocolPrefix + "%"},
			wantStatus:          http.StatusNoContent,
			wantProtocol:        backendTokenProtocolPrefix + "%",
			wantTokenDownstream: "unvalidated-token",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv("HEADLAMP_BACKEND_TOKEN", tt.configuredToken)

			next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, tt.wantProtocol, r.Header.Get("Sec-WebSocket-Protocol"))
				assert.Equal(t, tt.wantTokenDownstream, r.Header.Get(backendTokenHeader))
				assert.Equal(t, tt.wantProtocolAuth, auth.IsBackendTokenProtocolAuthenticated(r))
				w.WriteHeader(http.StatusNoContent)
			})
			req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil)
			req.Header.Set("Authorization", tt.authorization)

			if tt.tokenHeader != "" {
				req.Header.Set(backendTokenHeader, tt.tokenHeader)
			}

			for _, tokenHeader := range tt.extraTokenHeaders {
				req.Header.Add(backendTokenHeader, tokenHeader)
			}

			for _, protocolHeader := range tt.protocolHeaders {
				req.Header.Add("Sec-WebSocket-Protocol", protocolHeader)
			}

			recorder := httptest.NewRecorder()
			auth.NewBackendTokenMiddleware(tt.useInCluster)(next).ServeHTTP(recorder, req)

			assert.Equal(t, tt.wantStatus, recorder.Code)

			if tt.wantStatus == http.StatusForbidden {
				assert.NotContains(t, recorder.Body.String(), validToken)
			}
		})
	}
}

func TestNewBackendTokenProxyOverwritesClientCredentials(t *testing.T) {
	const token = "proxy-token"

	receivedHeader := make(chan string, 1)
	receivedProtocol := make(chan []string, 1)
	receivedHost := make(chan string, 1)
	receivedProto := make(chan string, 1)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedHeader <- r.Header.Get(backendTokenHeader)

		receivedProtocol <- r.Header.Values("Sec-WebSocket-Protocol")

		receivedHost <- r.Host

		receivedProto <- r.Header.Get("X-Forwarded-Proto")

		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(upstream.Close)

	target, err := url.Parse(upstream.URL)
	require.NoError(t, err)

	proxy := httptest.NewServer(auth.NewBackendTokenProxy(target, func() string { return token }))
	t.Cleanup(proxy.Close)

	request, err := http.NewRequestWithContext(t.Context(), http.MethodGet, proxy.URL+"/resource", nil)
	require.NoError(t, err)
	request.Header.Add(backendTokenHeader, "attacker-one")
	request.Header.Add(backendTokenHeader, "attacker-two")
	request.Header.Add("Sec-WebSocket-Protocol",
		"v4.channel.k8s.io, "+backendTokenProtocolPrefix+"attacker")
	request.Header.Add("Sec-WebSocket-Protocol", "headlamp.user.identity")
	request.Header.Set("X-Forwarded-Proto", "https")
	request.Host = "headlamp.example.test"

	response, err := http.DefaultClient.Do(request)
	require.NoError(t, err)
	t.Cleanup(func() { _ = response.Body.Close() })

	require.Equal(t, http.StatusNoContent, response.StatusCode)
	require.Equal(t, token, <-receivedHeader)
	require.Equal(t, []string{"v4.channel.k8s.io, headlamp.user.identity"}, <-receivedProtocol)
	require.Equal(t, request.Host, <-receivedHost)
	require.Equal(t, "https", <-receivedProto)
}

func TestNewBackendTokenProxyPreservesWebSocketUpgrade(t *testing.T) {
	const (
		token          = "proxy-token"
		publicProtocol = "v4.channel.k8s.io"
	)

	receivedHeader := make(chan string, 1)
	receivedProtocol := make(chan string, 1)
	upgrader := websocket.Upgrader{Subprotocols: []string{publicProtocol}}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedHeader <- r.Header.Get(backendTokenHeader)

		receivedProtocol <- r.Header.Get("Sec-WebSocket-Protocol")

		connection, err := upgrader.Upgrade(w, r, nil)
		require.NoError(t, err)
		require.NoError(t, connection.Close())
	}))
	t.Cleanup(upstream.Close)

	target, err := url.Parse(upstream.URL)
	require.NoError(t, err)

	proxy := httptest.NewServer(auth.NewBackendTokenProxy(target, func() string { return token }))
	t.Cleanup(proxy.Close)

	dialer := websocket.Dialer{
		Subprotocols: []string{publicProtocol, backendTokenProtocolPrefix + "attacker"},
	}
	connection, response, err := dialer.Dial(strings.Replace(proxy.URL, "http", "ws", 1), nil)
	require.NoError(t, err)
	t.Cleanup(func() { _ = connection.Close() })
	t.Cleanup(func() { _ = response.Body.Close() })

	require.Equal(t, http.StatusSwitchingProtocols, response.StatusCode)
	assert.Equal(t, token, <-receivedHeader)
	assert.Equal(t, publicProtocol, strings.TrimSpace(<-receivedProtocol))
}

func TestNewBackendTokenProxyDerivesForwardedProtoFromTLS(t *testing.T) {
	receivedProto := make(chan string, 1)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedProto <- r.Header.Get("X-Forwarded-Proto")

		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(upstream.Close)

	target, err := url.Parse(upstream.URL)
	require.NoError(t, err)

	proxy := httptest.NewTLSServer(auth.NewBackendTokenProxy(target, func() string { return "proxy-token" }))
	t.Cleanup(proxy.Close)

	request, err := http.NewRequestWithContext(t.Context(), http.MethodGet, proxy.URL, nil)
	require.NoError(t, err)
	request.Header.Set("X-Forwarded-Proto", "http")

	response, err := proxy.Client().Do(request)
	require.NoError(t, err)
	t.Cleanup(func() { _ = response.Body.Close() })

	require.Equal(t, http.StatusNoContent, response.StatusCode)
	require.Equal(t, "https", <-receivedProto)
}

func TestNewBackendTokenProxyDoesNotTrustRemoteServiceRequests(t *testing.T) {
	receivedToken := make(chan string, 1)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedToken <- r.Header.Get(backendTokenHeader)

		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(upstream.Close)

	target, err := url.Parse(upstream.URL)
	require.NoError(t, err)

	proxy := auth.NewBackendTokenProxy(target, func() string { return "proxy-token" })
	request := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "http://headlamp.example/resource", nil)
	request.RemoteAddr = "198.51.100.20:1234"
	request.Header.Set(backendTokenHeader, "client-token")

	response := httptest.NewRecorder()
	proxy.ServeHTTP(response, request)

	require.Equal(t, http.StatusNoContent, response.Code)
	require.Empty(t, <-receivedToken)
}
