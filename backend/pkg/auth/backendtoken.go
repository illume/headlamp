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

package auth

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
)

const (
	backendTokenHeader         = "X-HEADLAMP_BACKEND-TOKEN"                         // #nosec G101
	backendTokenProtocolPrefix = "base64url.headlamp.backend.authorization.k8s.io." // #nosec G101
)

type (
	backendTokenProtocolContextKey      struct{}
	backendTokenAuthenticatedContextKey struct{}
)

const (
	backendTokenRotationInterval = 24 * time.Hour
	backendTokenGracePeriod      = time.Minute
)

var generatedBackendTokenState struct {
	sync.RWMutex
	current  string
	previous string
}

func generateBackendToken() (string, error) {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return "", fmt.Errorf("generating backend token: %w", err)
	}

	return base64.RawURLEncoding.EncodeToString(secret), nil
}

// InitializeGeneratedBackendToken prepares a process-local credential for the
// in-cluster trusted gateway. A configured environment token takes precedence.
func InitializeGeneratedBackendToken() (string, bool, error) {
	if token := os.Getenv("HEADLAMP_BACKEND_TOKEN"); token != "" {
		return token, false, nil
	}

	token, err := generateBackendToken()
	if err != nil {
		return "", false, err
	}

	generatedBackendTokenState.Lock()
	generatedBackendTokenState.current = token
	generatedBackendTokenState.previous = ""
	generatedBackendTokenState.Unlock()

	return token, true, nil
}

// RotateGeneratedBackendToken rotates the process-local credential and retains
// the old value temporarily for already-forwarded requests.
func RotateGeneratedBackendToken() (string, error) {
	token, err := generateBackendToken()
	if err != nil {
		return "", err
	}

	generatedBackendTokenState.Lock()
	generatedBackendTokenState.previous = generatedBackendTokenState.current
	generatedBackendTokenState.current = token
	generatedBackendTokenState.Unlock()

	return token, nil
}

// StartGeneratedBackendTokenRotation rotates an in-process token without
// requiring Secret updates or a pod restart. The verifier accepts the previous
// token for a short grace period so an in-flight proxy request cannot fail.
func StartGeneratedBackendTokenRotation(ctx context.Context) {
	ticker := time.NewTicker(backendTokenRotationInterval)
	go runGeneratedBackendTokenRotation(ctx, ticker.C, ticker.Stop, func() (<-chan time.Time, func()) {
		timer := time.NewTimer(backendTokenGracePeriod)

		return timer.C, func() { timer.Stop() }
	})
}

func runGeneratedBackendTokenRotation(
	ctx context.Context,
	rotations <-chan time.Time,
	stopTicker func(),
	startGraceTimer func() (<-chan time.Time, func()),
) {
	defer stopTicker()
	defer clearPreviousBackendToken()

	for {
		select {
		case <-ctx.Done():
			return
		case <-rotations:
			if _, err := RotateGeneratedBackendToken(); err != nil {
				continue
			}

			graceExpired, stopTimer := startGraceTimer()
			select {
			case <-ctx.Done():
				stopTimer()
				return
			case <-graceExpired:
			}

			stopTimer()
			clearPreviousBackendToken()
		}
	}
}

func clearPreviousBackendToken() {
	generatedBackendTokenState.Lock()
	generatedBackendTokenState.previous = ""
	generatedBackendTokenState.Unlock()
}

func backendTokenCandidates() []string {
	if token := os.Getenv("HEADLAMP_BACKEND_TOKEN"); token != "" {
		return []string{token}
	}

	generatedBackendTokenState.RLock()
	defer generatedBackendTokenState.RUnlock()

	tokens := []string{generatedBackendTokenState.current}
	if generatedBackendTokenState.previous != "" {
		tokens = append(tokens, generatedBackendTokenState.previous)
	}

	return tokens
}

// CurrentBackendToken returns the credential that the trusted gateway injects.
func CurrentBackendToken() string {
	if token := os.Getenv("HEADLAMP_BACKEND_TOKEN"); token != "" {
		return token
	}

	generatedBackendTokenState.RLock()
	defer generatedBackendTokenState.RUnlock()

	return generatedBackendTokenState.current
}

// ResetGeneratedBackendTokenForTesting clears process-local generated state.
func ResetGeneratedBackendTokenForTesting() {
	generatedBackendTokenState.Lock()
	generatedBackendTokenState.current = ""
	generatedBackendTokenState.previous = ""
	generatedBackendTokenState.Unlock()
}

func isBackendTokenAuthenticated(r *http.Request) bool {
	authenticated, _ := r.Context().Value(backendTokenAuthenticatedContextKey{}).(bool)
	return authenticated
}

// IsBackendTokenProtocolAuthenticated reports whether the desktop backend token
// in the WebSocket subprotocol was verified by NewBackendTokenMiddleware.
func IsBackendTokenProtocolAuthenticated(r *http.Request) bool {
	authenticated, _ := r.Context().Value(backendTokenProtocolContextKey{}).(bool)
	return authenticated
}

// VerifyBackendToken validates an optional configured credential without writing
// a response or mutating request state.
func VerifyBackendToken(_ bool, r *http.Request) error {
	if isBackendTokenAuthenticated(r) {
		return nil
	}

	backendTokensExpected := backendTokenCandidates()
	if len(backendTokensExpected) == 0 || backendTokensExpected[0] == "" {
		return nil
	}

	backendTokens := r.Header.Values(backendTokenHeader)
	if len(backendTokens) > 1 {
		return errors.New("multiple backend token headers")
	}

	protocolToken, hasProtocol, err := backendTokenProtocol(r)
	if err != nil {
		return err
	}

	var token string
	if len(backendTokens) == 1 {
		token = backendTokens[0]
		if hasProtocol && token != protocolToken {
			return errors.New("conflicting backend token transports")
		}
	} else if hasProtocol {
		token = protocolToken
	}

	for _, expected := range backendTokensExpected {
		if subtle.ConstantTimeCompare([]byte(token), []byte(expected)) == 1 {
			return nil
		}
	}

	return errors.New("X-HEADLAMP_BACKEND-TOKEN does not match the configured token")
}

// CheckBackendToken verifies that a request carries the configured backend token.
func CheckBackendToken(useInCluster bool, w http.ResponseWriter, r *http.Request) error {
	if err := VerifyBackendToken(useInCluster, r); err != nil {
		http.Error(w, "access denied", http.StatusForbidden)
		return err
	}

	return nil
}

// NewBackendTokenMiddleware protects API requests when a backend token is
// configured and removes the private credential before forwarding.
func NewBackendTokenMiddleware(useInCluster bool) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if CurrentBackendToken() == "" {
				next.ServeHTTP(w, r)
				return
			}

			if len(r.Header.Values(backendTokenHeader)) > 1 {
				http.Error(w, "access denied", http.StatusForbidden)
				return
			}

			usedProtocol := hasBackendTokenProtocol(r)

			if err := VerifyBackendToken(useInCluster, r); err != nil {
				http.Error(w, "access denied", http.StatusForbidden)

				return
			}

			if err := consumeBackendTokenProtocol(r); err != nil {
				http.Error(w, "access denied", http.StatusForbidden)
				return
			}

			if err := CheckBackendToken(useInCluster, w, r); err != nil {
				return
			}

			r.Header.Del(backendTokenHeader)
			r = r.WithContext(context.WithValue(
				r.Context(), backendTokenAuthenticatedContextKey{}, true))

			if usedProtocol {
				r = r.WithContext(context.WithValue(
					r.Context(), backendTokenProtocolContextKey{}, true))
			}

			next.ServeHTTP(w, r)
		})
	}
}

// NewBackendTokenProxy creates a trusted reverse proxy that overwrites
// client-supplied backend-token credentials before forwarding. The target is
// expected to be a loopback-only Headlamp listener.
func NewBackendTokenProxy(target *url.URL, token func() string) http.Handler {
	return &httputil.ReverseProxy{
		Rewrite: func(proxyRequest *httputil.ProxyRequest) {
			proxyRequest.SetURL(target)

			proxyRequest.Out.Host = proxyRequest.In.Host

			for _, header := range []string{
				"Forwarded",
				"X-Forwarded-For",
				"X-Forwarded-Host",
			} {
				proxyRequest.Out.Header[header] = proxyRequest.In.Header.Values(header)
			}

			forwardedProto := proxyRequest.In.Header.Get("X-Forwarded-Proto")
			if proxyRequest.In.TLS != nil {
				forwardedProto = "https"
			} else if forwardedProto == "" {
				forwardedProto = "http"
			}

			proxyRequest.Out.Header.Set("X-Forwarded-Proto", forwardedProto)
			proxyRequest.Out.Header.Del(backendTokenHeader)
			stripBackendTokenProtocols(proxyRequest.Out.Header)

			if isLoopbackRemoteAddress(proxyRequest.In.RemoteAddr) {
				proxyRequest.Out.Header.Set(backendTokenHeader, token())
			}
		},
	}
}

func isLoopbackRemoteAddress(remoteAddress string) bool {
	host, _, err := net.SplitHostPort(remoteAddress)
	if err != nil {
		return false
	}

	address := net.ParseIP(host)

	return address != nil && address.IsLoopback()
}

func stripBackendTokenProtocols(header http.Header) {
	protocolHeader := strings.Join(header.Values("Sec-WebSocket-Protocol"), ",")
	header.Del("Sec-WebSocket-Protocol")

	var protocols []string

	for _, protocol := range strings.Split(protocolHeader, ",") {
		protocol = strings.TrimSpace(protocol)
		if protocol != "" && !strings.HasPrefix(protocol, backendTokenProtocolPrefix) {
			protocols = append(protocols, protocol)
		}
	}

	if len(protocols) > 0 {
		header.Set("Sec-WebSocket-Protocol", strings.Join(protocols, ", "))
	}
}

func hasBackendTokenProtocol(r *http.Request) bool {
	_, found, _ := backendTokenProtocol(r)
	return found
}

func backendTokenProtocol(r *http.Request) (string, bool, error) {
	var token string

	for _, protocol := range strings.Split(
		strings.Join(r.Header.Values("Sec-WebSocket-Protocol"), ","), ",",
	) {
		protocol = strings.TrimSpace(protocol)
		if !strings.HasPrefix(protocol, backendTokenProtocolPrefix) {
			continue
		}

		if token != "" {
			return "", true, errors.New("multiple backend token protocols")
		}

		decoded, err := base64.RawURLEncoding.DecodeString(
			strings.TrimPrefix(protocol, backendTokenProtocolPrefix),
		)
		if err != nil || len(decoded) == 0 {
			return "", true, errors.New("invalid backend token protocol")
		}

		token = string(decoded)
	}

	return token, token != "", nil
}

// consumeBackendTokenProtocol extracts one base64url-encoded backend token from
// the private WebSocket subprotocol, rejects conflicting credential transports,
// and sets the decoded token header used by CheckBackendToken. It removes the
// private credential protocol while preserving public protocols for downstream
// WebSocket negotiation.
func consumeBackendTokenProtocol(r *http.Request) error {
	protocolHeader := strings.Join(r.Header.Values("Sec-WebSocket-Protocol"), ",")
	if protocolHeader == "" {
		return nil
	}

	var (
		backendToken string
		protocols    []string
	)

	for _, protocol := range strings.Split(protocolHeader, ",") {
		protocol = strings.TrimSpace(protocol)
		if !strings.HasPrefix(protocol, backendTokenProtocolPrefix) {
			protocols = append(protocols, protocol)
			continue
		}

		if backendToken != "" {
			return errors.New("multiple backend token protocols")
		}

		encodedToken := strings.TrimPrefix(protocol, backendTokenProtocolPrefix)

		decodedToken, err := base64.RawURLEncoding.DecodeString(encodedToken)
		if err != nil || len(decodedToken) == 0 {
			return errors.New("invalid backend token protocol")
		}

		backendToken = string(decodedToken)
	}

	if backendToken == "" {
		return nil
	}

	if headerToken := r.Header.Get(backendTokenHeader); headerToken != "" && headerToken != backendToken {
		return errors.New("conflicting backend token transports")
	}

	r.Header.Set(backendTokenHeader, backendToken)

	if len(protocols) == 0 {
		r.Header.Del("Sec-WebSocket-Protocol")
	} else {
		r.Header.Set("Sec-WebSocket-Protocol", strings.Join(protocols, ", "))
	}

	return nil
}
