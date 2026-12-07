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
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func requestWithBackendToken(token string) *http.Request {
	request := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil)
	request.Header.Set(backendTokenHeader, token)

	return request
}

func TestGeneratedBackendTokenRotationLoop(t *testing.T) {
	t.Setenv("HEADLAMP_BACKEND_TOKEN", "")
	t.Cleanup(ResetGeneratedBackendTokenForTesting)

	oldToken, generated, err := InitializeGeneratedBackendToken()
	require.NoError(t, err)
	require.True(t, generated)

	rotations := make(chan time.Time)
	graceExpired := make(chan time.Time)
	rotated := make(chan struct{})
	stopped := make(chan struct{})
	ctx, cancel := context.WithCancel(t.Context())
	t.Cleanup(cancel)

	go func() {
		defer close(stopped)

		runGeneratedBackendTokenRotation(ctx, rotations, func() {}, func() (<-chan time.Time, func()) {
			close(rotated)

			return graceExpired, func() {}
		})
	}()

	rotations <- time.Now()

	<-rotated

	newToken := CurrentBackendToken()
	require.NotEqual(t, oldToken, newToken)
	require.NoError(t, VerifyBackendToken(true, requestWithBackendToken(newToken)))
	require.NoError(t, VerifyBackendToken(true, requestWithBackendToken(oldToken)))

	graceExpired <- time.Now()

	require.Eventually(t, func() bool {
		return VerifyBackendToken(true, requestWithBackendToken(oldToken)) != nil
	}, time.Second, 5*time.Millisecond)
	require.NoError(t, VerifyBackendToken(true, requestWithBackendToken(newToken)))

	cancel()
	require.Eventually(t, func() bool {
		select {
		case <-stopped:
			return true
		default:
			return false
		}
	}, time.Second, 5*time.Millisecond)
}

func TestGeneratedBackendTokenRotationCancellationClearsGraceToken(t *testing.T) {
	t.Setenv("HEADLAMP_BACKEND_TOKEN", "")
	t.Cleanup(ResetGeneratedBackendTokenForTesting)

	oldToken, _, err := InitializeGeneratedBackendToken()
	require.NoError(t, err)

	rotations := make(chan time.Time)
	rotated := make(chan struct{})
	stopped := make(chan struct{})
	ctx, cancel := context.WithCancel(t.Context())
	t.Cleanup(cancel)

	go func() {
		defer close(stopped)

		runGeneratedBackendTokenRotation(ctx, rotations, func() {}, func() (<-chan time.Time, func()) {
			close(rotated)

			return nil, func() {}
		})
	}()

	rotations <- time.Now()

	<-rotated

	require.NoError(t, VerifyBackendToken(true, requestWithBackendToken(oldToken)))

	cancel()
	<-stopped
	require.Error(t, VerifyBackendToken(true, requestWithBackendToken(oldToken)))
}
